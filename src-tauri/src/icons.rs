//! 系统图标提取（规格 §7.3：原型用 emoji 占位，正式实现必须换成真实图标）。
//!
//! macOS 的应用图标在 `.app/Contents/Resources/*.icns` 里，WebView 不能直接显示
//! icns，所以统一用系统自带的 `sips` 转成 80px PNG，再以 DataURL 存进模型。
//! 转换结果按安装路径散列缓存到磁盘，重复扫描不再调 sips。

use base64::Engine;
use std::path::{Path, PathBuf};
use std::process::Command;

/// `Info.plist` 的 CFBundleExecutable → 真正可执行文件。
pub fn bundle_executable(app_path: &Path) -> Option<String> {
    let info = app_path.join("Contents/Info.plist");
    let value = plist::Value::from_file(&info).ok()?;
    let dict = value.as_dictionary()?;
    let name = dict.get("CFBundleExecutable").and_then(|v| v.as_string())?;
    let candidate = app_path.join("Contents/MacOS").join(name);
    if candidate.is_file() {
        Some(candidate.to_string_lossy().to_string())
    } else {
        None
    }
}

/// 定位 .app 的图标文件：先信 Info.plist，再按常见命名，最后扫 Resources。
pub fn icns_path(app_path: &Path) -> Option<PathBuf> {
    let resources = app_path.join("Contents/Resources");
    if let Ok(value) = plist::Value::from_file(app_path.join("Contents/Info.plist")) {
        if let Some(dict) = value.as_dictionary() {
            if let Some(name) = dict.get("CFBundleIconFile").and_then(|v| v.as_string()) {
                let base = name.trim_end_matches(".icns").to_string();
                for candidate in [format!("{}.icns", base), base] {
                    let path = resources.join(candidate);
                    if path.is_file() {
                        return Some(path);
                    }
                }
            }
        }
    }
    for name in ["AppIcon.icns", "app.icns", "icon.icns"] {
        let path = resources.join(name);
        if path.is_file() {
            return Some(path);
        }
    }
    let mut candidates: Vec<PathBuf> = std::fs::read_dir(&resources)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().map(|ext| ext == "icns").unwrap_or(false))
        .collect();
    candidates.sort();
    candidates.into_iter().next()
}

/// 返回图标 DataURL；失败返回 None，调用方用 emoji 兜底。
pub fn icon_data_url(app_path: &Path, cache_dir: &Path, key: &str) -> Option<String> {
    let cached = cache_dir.join(format!("{}.png", key));
    if cached.is_file() {
        return png_to_data_url(&cached);
    }
    let icns = icns_path(app_path)?;
    std::fs::create_dir_all(cache_dir).ok()?;
    let status = Command::new("/usr/bin/sips")
        .args(["-Z", "80", "-s", "format", "png"])
        .arg(&icns)
        .arg("--out")
        .arg(&cached)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .ok()?;
    if !status.success() || !cached.is_file() {
        return None;
    }
    png_to_data_url(&cached)
}

pub fn png_to_data_url(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}
