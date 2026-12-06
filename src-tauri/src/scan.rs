//! 扫描层（规格 §5.4 / §5.5）：从目录或拖入的路径里找出已安装的应用。
//!
//! 只读文件系统，不做任何写操作；图标转换交给 icons 模块。扫描结果是
//! `ScanHit`，前端勾选后才转成 `App` 入库——「导入什么」由用户决定。

use crate::model::{palette_color, stable_id, App, NEVER_OPENED_DAYS};
use crate::{
    icons,
    sys::{self, now_secs},
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// 单次扫描上限（规格 §5.4）：大目录不至于把界面拖死。
pub const SCAN_LIMIT: usize = 60;

/// 系统目录 / 依赖目录不进扫描，扫了也只会产生噪音。
const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    "System",
    "System32",
    "Windows",
    "Library",
    ".Trash",
    "Caches",
    "Frameworks",
    "Contents",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanHit {
    pub id: String,
    pub name: String,
    pub path: String,
    pub exec: String,
    pub size: String,
    /// 图标 DataURL；提取失败时是分类 emoji。
    pub icon: String,
    pub category: String,
    pub color: String,
    pub used_at: i64,
}

impl ScanHit {
    /// 导入时的语义（规格 §5.4）：描述为空、从未打开。
    pub fn into_app(self) -> App {
        App {
            id: self.id,
            name: self.name,
            icon: self.icon,
            category: self.category,
            desc: String::new(),
            path: self.path,
            exec: self.exec,
            color: self.color,
            last_used: "从未打开".to_string(),
            days: NEVER_OPENED_DAYS,
            size: self.size,
            used_at: self.used_at,
        }
    }
}

/// 默认扫描根（规格 §5.4 的 macOS 规则）。
pub fn default_roots() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        roots.push(PathBuf::from("/Applications"));
        if let Some(home) = dirs_home() {
            roots.push(home.join("Applications"));
        }
    }
    #[cfg(target_os = "windows")]
    {
        for key in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Ok(value) = std::env::var(key) {
                roots.push(PathBuf::from(value));
            }
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            roots.push(PathBuf::from(local).join("Programs"));
        }
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        roots.push(PathBuf::from("/usr/share/applications"));
        roots.push(PathBuf::from("/usr/local/share/applications"));
        if let Some(home) = dirs_home() {
            roots.push(home.join(".local/share/applications"));
        }
    }
    roots.retain(|p| p.is_dir());
    roots
}

fn dirs_home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

/// 拖放 / 手填路径 → 扫描根。本身就是应用包时直接返回它。
pub fn target_roots(input: &str) -> Vec<PathBuf> {
    let path = PathBuf::from(expand_tilde(input.trim()));
    // .app 包本身就是目录，两种合法输入最后都只是一个根。
    if is_app_package(&path) || is_launchable_file(&path) || path.is_dir() {
        vec![path]
    } else {
        Vec::new()
    }
}

fn expand_tilde(raw: &str) -> String {
    if let Some(rest) = raw.strip_prefix("~/") {
        if let Some(home) = dirs_home() {
            return home.join(rest).to_string_lossy().to_string();
        }
    }
    raw.to_string()
}

fn is_app_package(path: &Path) -> bool {
    path.extension().map(|ext| ext == "app").unwrap_or(false)
}

fn is_launchable_file(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|ext| ext.to_str()),
        Some("exe") | Some("lnk") | Some("desktop")
    )
}

/// 扫描一批根目录。`icon_cache` 是磁盘图标缓存目录。
pub fn scan_roots(roots: &[PathBuf], limit: usize, icon_cache: &Path) -> Vec<ScanHit> {
    let mut found: Vec<PathBuf> = Vec::new();
    for root in roots {
        if is_app_package(root) || is_launchable_file(root) {
            found.push(root.clone());
        } else {
            collect(root, 0, &mut found, limit);
        }
        if found.len() >= limit {
            break;
        }
    }
    found.truncate(limit);
    found.sort();
    found.dedup();
    finish(found, icon_cache)
}

/// 拖放出来的一批路径，逐个展开后去重、限量。
pub fn scan_paths(paths: &[String], limit: usize, icon_cache: &Path) -> Vec<ScanHit> {
    let mut found: Vec<PathBuf> = Vec::new();
    for raw in paths {
        let path = PathBuf::from(expand_tilde(raw));
        if is_app_package(&path) || is_launchable_file(&path) {
            found.push(path);
        } else if path.is_dir() {
            collect(&path, 0, &mut found, limit);
        }
    }
    found.sort();
    found.dedup();
    found.truncate(limit);
    finish(found, icon_cache)
}

fn collect(dir: &Path, depth: usize, out: &mut Vec<PathBuf>, limit: usize) {
    if depth > 2 || out.len() >= limit {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).collect();
    items.sort();
    for path in items {
        if out.len() >= limit {
            return;
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if name.starts_with('.') || SKIP_DIRS.contains(&name) {
            continue;
        }
        if is_app_package(&path) || is_launchable_file(&path) {
            // 符号链接指向同一安装时按路径去重即可，链接本身也是合法入口。
            out.push(path);
        } else if path.is_dir() {
            collect(&path, depth + 1, out, limit);
        }
    }
}

/// 把安装包变成扫描结果，最后并行补图标。
fn finish(found: Vec<PathBuf>, icon_cache: &Path) -> Vec<ScanHit> {
    let now = now_secs();
    let mut hits: Vec<ScanHit> = found.iter().map(|path| describe(path, now)).collect();
    fill_icons(&mut hits, icon_cache);
    hits
}

fn describe(path: &Path, _now: i64) -> ScanHit {
    let raw_name = path
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("未知应用")
        .to_string();
    let (used_at, spot_size) = sys::spotlight_usage(&path.to_string_lossy());
    let bytes = spot_size.unwrap_or_else(|| dir_bytes(path, 0));
    ScanHit {
        id: stable_id(&path.to_string_lossy()),
        name: raw_name.clone(),
        path: path.to_string_lossy().to_string(),
        exec: executable_for(path),
        size: format_size(bytes),
        icon: String::new(),
        category: guess_category(&raw_name),
        color: palette_color(&raw_name),
        used_at: used_at.unwrap_or(0),
    }
}

fn executable_for(path: &Path) -> String {
    if is_app_package(path) {
        return icons::bundle_executable(path).unwrap_or_default();
    }
    if is_launchable_file(path) {
        return path.to_string_lossy().to_string();
    }
    String::new()
}

/// 图标提取要调 sips（每个几十毫秒），串行扫 60 个会明显卡顿，按 4 个线程分摊。
fn fill_icons(hits: &mut [ScanHit], icon_cache: &Path) {
    if hits.is_empty() {
        return;
    }
    let workers = 4usize;
    let chunk = hits.len().div_ceil(workers).max(1);
    std::thread::scope(|scope| {
        for part in hits.chunks_mut(chunk) {
            scope.spawn(move || {
                for hit in part.iter_mut() {
                    let icon = icons::icon_data_url(Path::new(&hit.path), icon_cache, &hit.id);
                    hit.icon = icon.unwrap_or_else(|| emoji_for(&hit.category).to_string());
                }
            });
        }
    });
}

/// 目录占用空间兜底：mdls 拿不到时（非 Spotlight 索引 / 非 macOS）自己数。
fn dir_bytes(path: &Path, depth: usize) -> u64 {
    if depth > 12 {
        return 0;
    }
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return 0;
    };
    if meta.is_file() {
        return meta.len();
    }
    if !meta.is_dir() {
        return 0;
    }
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| dir_bytes(&entry.path(), depth + 1))
        .sum()
}

fn format_size(bytes: u64) -> String {
    if bytes == 0 {
        return "—".to_string();
    }
    const MB: f64 = 1024.0 * 1024.0;
    let mb = bytes as f64 / MB;
    if mb >= 1024.0 {
        format!("{:.1} GB", mb / 1024.0)
    } else if mb >= 1.0 {
        format!("{} MB", mb.round() as u64)
    } else {
        format!("{} KB", (bytes as f64 / 1024.0).round().max(1.0) as u64)
    }
}

/// 分类只做关键词猜测（规格 §3.1 的 开发 / 设计 / 影音 / 工具），
/// 用户可以在详情里自己改，所以不必追求精确。
pub fn guess_category(name: &str) -> String {
    let lower = name.to_lowercase();
    const DEV: &[&str] = &[
        "code", "xcode", "studio", "term", "warp", "iterm", "git", "docker", "postman", "insomnia",
        "sublime", "vim", "neovim", "zed", "cursor", "opencode", "sdk", "python", "node", "java",
        "android", "swift", "rust", "ide", "dev", "ssh", "shell",
    ];
    const DESIGN: &[&str] = &[
        "figma",
        "sketch",
        "pixelmator",
        "affinity",
        "photoshop",
        "illustrator",
        "craft",
        "art",
        "design",
        "paint",
        "blender",
        "canva",
        "procreate",
        "color",
        "font",
    ];
    const MEDIA: &[&str] = &[
        "music",
        "video",
        "player",
        "cinema",
        "audio",
        "downie",
        "imovie",
        "screen",
        "photo",
        "podcast",
        "vlc",
        "iina",
        "spotify",
        "record",
        "convert",
        "omniplayer",
        "网易云",
        "抖音",
        "影",
        "音",
    ];
    if DEV.iter().any(|k| lower.contains(k)) {
        "开发".to_string()
    } else if DESIGN.iter().any(|k| lower.contains(k)) {
        "设计".to_string()
    } else if MEDIA.iter().any(|k| lower.contains(k)) {
        "影音".to_string()
    } else {
        "工具".to_string()
    }
}

fn emoji_for(category: &str) -> &'static str {
    match category {
        "开发" => "⌨️",
        "设计" => "🎨",
        "影音" => "🎬",
        _ => "📦",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_are_human_readable() {
        assert_eq!(format_size(0), "—");
        assert_eq!(format_size(432 * 1024 * 1024), "432 MB");
        assert_eq!(format_size(2 * 1024 * 1024 * 1024), "2.0 GB");
        assert_eq!(format_size(2048), "2 KB");
    }

    #[test]
    fn categories_follow_keywords() {
        assert_eq!(guess_category("Visual Studio Code"), "开发");
        assert_eq!(guess_category("Figma"), "设计");
        assert_eq!(guess_category("IINA Player"), "影音");
        assert_eq!(guess_category("Keka"), "工具");
    }

    #[test]
    fn system_dirs_are_skipped() {
        let dir = std::env::temp_dir().join(format!("wall2-scan-{}", now_secs()));
        let nested = dir.join("node_modules").join("foo.app");
        let real = dir.join("RealApp.app");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::create_dir_all(&real).unwrap();
        let mut out = Vec::new();
        collect(&dir, 0, &mut out, 60);
        assert_eq!(out, vec![real]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn imported_app_has_empty_desc_and_never_opened() {
        let hit = ScanHit {
            id: "a1".into(),
            name: "Demo".into(),
            path: "/Applications/Demo.app".into(),
            exec: String::new(),
            size: "1 MB".into(),
            icon: String::new(),
            category: "工具".into(),
            color: "#fff".into(),
            used_at: 0,
        };
        let app = hit.into_app();
        assert_eq!(app.desc, "");
        assert_eq!(app.days, NEVER_OPENED_DAYS);
    }
}
