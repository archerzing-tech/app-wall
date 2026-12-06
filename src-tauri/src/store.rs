//! 持久化（规格 §3.4）：一个 JSON 文件，写入走「临时文件 + 原子重命名」。
//!
//! 位置由 Tauri 的 app_data_dir 决定：macOS 是
//! `~/Library/Application Support/<identifier>/apps.json`，
//! Windows 是 `%APPDATA%/<identifier>/apps.json`。
//! 原子重命名保证崩溃 / 断电时不会留下半个 JSON 把用户数据整个吃掉。

use crate::model::Wall;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

pub fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|err| format!("取应用数据目录失败：{}", err))
}

pub fn wall_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("apps.json"))
}

/// 图标 PNG 缓存（不是用户资产，坏了能重建）。
pub fn icon_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("icons"))
}

/// 文件不存在 → 空墙；文件损坏 → 报错而不是静默覆盖。
/// 用户手改坏了文件时，至少要能看见「哪儿坏了」，而不是数据悄悄消失。
pub fn load(app: &AppHandle) -> Result<Wall, String> {
    read_wall(&wall_file(app)?)
}

/// 按路径读，不依赖 AppHandle：集成测试要走真实落盘往返，不能造一个假窗口。
pub fn read_wall(file: &std::path::Path) -> Result<Wall, String> {
    if !file.is_file() {
        return Ok(Wall::empty());
    }
    let text =
        std::fs::read_to_string(file).map_err(|err| format!("读取 apps.json 失败：{}", err))?;
    if text.trim().is_empty() {
        return Ok(Wall::empty());
    }
    serde_json::from_str::<Wall>(&text)
        .map_err(|err| format!("apps.json 解析失败（未改动原文件）：{}", err))
}

pub fn save(app: &AppHandle, wall: &Wall) -> Result<(), String> {
    let file = wall_file(app)?;
    write_wall(&file, wall)
}

/// 原子写入：临时文件 + fsync + rename。按路径暴露，供集成测试验证往返。
pub fn write_wall(file: &std::path::Path, wall: &Wall) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|err| format!("创建数据目录失败：{}", err))?;
    }
    let json = serde_json::to_vec_pretty(wall).map_err(|err| format!("序列化失败：{}", err))?;
    let tmp = file.with_extension("json.tmp");
    {
        use std::io::Write;
        let mut handle =
            std::fs::File::create(&tmp).map_err(|err| format!("写入临时文件失败：{}", err))?;
        handle
            .write_all(&json)
            .map_err(|err| format!("写入临时文件失败：{}", err))?;
        handle
            .sync_all()
            .map_err(|err| format!("落盘失败：{}", err))?;
    }
    std::fs::rename(&tmp, file).map_err(|err| format!("替换 apps.json 失败：{}", err))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Space;

    #[test]
    fn writes_atomically_and_round_trips() {
        let dir = std::env::temp_dir().join(format!("wall2-store-{}", std::process::id()));
        let file = dir.join("apps.json");
        let mut wall = Wall::empty();
        wall.spaces.push(Space {
            id: "s1".into(),
            name: "工作台".into(),
            color: "#6366f1".into(),
            items: Some(Vec::new()),
        });
        write_wall(&file, &wall).unwrap();
        let text = std::fs::read_to_string(&file).unwrap();
        let parsed: Wall = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed.spaces.len(), 2);
        assert!(!file.with_extension("json.tmp").exists());
        std::fs::remove_dir_all(&dir).ok();
    }
}
