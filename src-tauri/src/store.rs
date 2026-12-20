//! 持久化（规格 §3.4）：一个 JSON 文件，写入走「临时文件 + 原子重命名」。
//!
//! 位置由 Tauri 的 app_data_dir 决定：macOS 是
//! `~/Library/Application Support/<identifier>/apps.json`，
//! Windows 是 `%APPDATA%/<identifier>/apps.json`。
//! 原子重命名保证崩溃 / 断电时不会留下半个 JSON 把用户数据整个吃掉。

use crate::model::Wall;
use crate::kind::AppKindFilter;
use serde::{Deserialize, Serialize};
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

/// 偏好设置（吸顶开关 + 显示过滤）：不是用户数据，读坏了回默认值，不能让它把应用卡死。
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub snap_to_top: bool,
    /// 老 settings.json 没有这个字段时按 all 处理。
    #[serde(default)]
    pub app_kind_filter: AppKindFilter,
}

impl Default for Settings {
    fn default() -> Self {
        Self { snap_to_top: true, app_kind_filter: AppKindFilter::All }
    }
}

/// 读-改-写：两个设置项各改各的，不能互相把对方覆盖回默认值。
pub fn update_settings<F>(app: &AppHandle, mutate: F) -> Result<Settings, String>
where
    F: FnOnce(&mut Settings),
{
    let mut settings = load_settings(app);
    mutate(&mut settings);
    save_settings(app, &settings)?;
    Ok(settings)
}

pub fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("settings.json"))
}

pub fn load_settings(app: &AppHandle) -> Settings {
    let file = match settings_file(app) {
        Ok(file) => file,
        Err(_) => return Settings::default(),
    };
    if !file.is_file() {
        return Settings::default();
    }
    match std::fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str::<Settings>(&text).unwrap_or_default(),
        Err(_) => Settings::default(),
    }
}

pub fn save_settings(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    write_json_atomic(&settings_file(app)?, settings)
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
    write_json_atomic(file, wall)
}

fn write_json_atomic<T: Serialize>(file: &std::path::Path, value: &T) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|err| format!("创建数据目录失败：{}", err))?;
    }
    let json = serde_json::to_vec_pretty(value).map_err(|err| format!("序列化失败：{}", err))?;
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
    use crate::model::{App, Space};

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

    #[test]
    fn multi_categories_round_trip_and_legacy_backfill() {
        let dir = std::env::temp_dir().join(format!("wall2-cats-{}", std::process::id()));
        let file = dir.join("apps.json");
        let mut wall = Wall::empty();
        let a = App {
            id: "a1".into(), name: "Demo".into(), icon: String::new(),
            category: "AI".into(), categories: vec!["AI".into(), "影视制作".into()],
            desc: String::new(), path: "/A.app".into(), version: String::new(),
            exec: String::new(), kind: crate::kind::AppKind::Desktop,
            color: "#fff".into(), last_used: String::new(), days: 0,
            size: "1 MB".into(), used_at: 0,
        };
        wall.apps.push(a);
        write_wall(&file, &wall).unwrap();
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.contains("categories"));
        let parsed: Wall = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed.apps[0].categories, vec!["AI".to_string(), "影视制作".to_string()]);

        // 老 apps.json 只有 category，没有 categories：读进来后 normalize 回填。
        let legacy = r##"{"version":1,"theme":"dark","apps":[{"id":"a1","name":"Demo","icon":"","category":"影音","desc":"","path":"/A.app","version":"","exec":"","color":"#fff","lastUsed":"","days":0,"size":"1 MB","usedAt":0}],"spaces":[]}"##;
        let mut old: Wall = serde_json::from_str(legacy).unwrap();
        old.normalize(1_700_000_000);
        assert_eq!(old.apps[0].categories, vec!["影音".to_string()]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn settings_default_and_round_trip() {
        let dir = std::env::temp_dir().join(format!("wall2-settings-{}", std::process::id()));
        let file = dir.join("settings.json");
        write_json_atomic(&file, &Settings {
            snap_to_top: false,
            app_kind_filter: AppKindFilter::Cli,
        }).unwrap();
        let text = std::fs::read_to_string(&file).unwrap();
        let parsed: Settings = serde_json::from_str(&text).unwrap();
        assert!(!parsed.snap_to_top);
        assert_eq!(parsed.app_kind_filter, AppKindFilter::Cli);
        assert!(Settings::default().snap_to_top);
        assert_eq!(Settings::default().app_kind_filter, AppKindFilter::All);

        // 老版本只有 snapToTop，必须能读出来并补上默认过滤。
        std::fs::write(&file, r#"{"snapToTop":false}"#).unwrap();
        let legacy: Settings = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert!(!legacy.snap_to_top);
        assert_eq!(legacy.app_kind_filter, AppKindFilter::All);
        std::fs::remove_dir_all(&dir).ok();
    }
}
