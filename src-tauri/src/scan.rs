//! 扫描层（规格 §5.4 / §5.5）：从目录或拖入的路径里找出已安装的应用。
//!
//! 只读文件系统，不做任何写操作；图标转换交给 icons 模块。扫描结果是
//! `ScanHit`，前端勾选后才转成 `App` 入库——「导入什么」由用户决定。

use crate::kind::{self, AppKind};
use crate::model::{palette_color, stable_id, App, NEVER_OPENED_DAYS};
use crate::{
    icons,
    sys::{self, now_secs},
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
#[cfg(target_os = "windows")]
use std::process::Command;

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
    /// 应用版本号，读不到就是空串。
    pub version: String,
    pub exec: String,
    /// 按文件头判定的类型：桌面应用 / 命令行应用。
    pub kind: AppKind,
    pub size: String,
    /// 图标 DataURL；提取失败时是分类 emoji。
    pub icon: String,
    /// 导入时自动代写的用途说明，用户可以随时改。
    pub desc: String,
    pub category: String,
    /// 扫描时按关键词命中的多个分类，例如同时命中 AI 与影视制作。
    #[serde(default)]
    pub categories: Vec<String>,
    pub color: String,
    pub used_at: i64,
}

impl ScanHit {
    /// 导入时的语义：带上自动生成的描述（不空着手），从未打开。
    pub fn into_app(self) -> App {
        App {
            id: self.id,
            name: self.name,
            icon: self.icon,
            category: self.category.clone(),
            categories: if self.categories.is_empty() {
                vec![self.category]
            } else {
                self.categories
            },
            desc: self.desc,
            path: self.path,
            version: self.version,
            exec: self.exec,
            kind: self.kind,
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

/// 命令行工具的默认扫描根。单独列出来，免得 GUI 应用目录先把 60 个名额占满。
pub fn default_cli_roots() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        roots.push(PathBuf::from("/opt/homebrew/bin"));
        roots.push(PathBuf::from("/usr/local/bin"));
        if let Some(home) = dirs_home() {
            roots.push(home.join("bin"));
            roots.push(home.join(".local/bin"));
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            roots.push(PathBuf::from(local).join("Microsoft/WindowsApps"));
        }
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        roots.push(PathBuf::from("/usr/local/bin"));
        if let Some(home) = dirs_home() {
            roots.push(home.join(".local/bin"));
        }
    }
    roots.retain(|p| p.is_dir());
    roots
}

/// 默认扫描：桌面应用优先，但给 CLI 留出固定名额，保证「只看 CLI」时也有东西看。
pub fn scan_defaults(limit: usize, icon_cache: &Path) -> Vec<ScanHit> {
    let cli_quota = (limit / 3).max(1);
    let desktop = scan_roots(&default_roots(), limit.saturating_sub(cli_quota), icon_cache);
    let cli = scan_roots(&default_cli_roots(), cli_quota, icon_cache);
    merge_hits(desktop, cli, limit)
}

fn merge_hits(desktop: Vec<ScanHit>, cli: Vec<ScanHit>, limit: usize) -> Vec<ScanHit> {
    let mut hits = desktop;
    for hit in cli {
        if hits.len() >= limit {
            break;
        }
        if hits.iter().any(|item| item.id == hit.id) {
            continue;
        }
        hits.push(hit);
    }
    hits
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
    if path.extension().map(|ext| ext == "app").unwrap_or(false) {
        return true;
    }
    // Finder 里拖出来的 alias / 符号链接本身可能叫别的名字，跟着链接看一眼目标。
    std::fs::read_link(path)
        .map(|target| target.extension().map(|ext| ext == "app").unwrap_or(false))
        .unwrap_or(false)
}

/// 复用 kind 层的判定：卸载程序不上墙。放这里 re-export 是为了不改动既有调用点。
pub use crate::kind::is_uninstaller;

fn is_launchable_file(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|ext| ext.to_str()),
        Some("exe") | Some("lnk") | Some("url") | Some("desktop")
    ) || kind::is_executable_file(path)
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
        // 卸载程序先跳过，免得白占 60 个扫描名额。
        if is_uninstaller(&path) {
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
    // 直接拖进来的路径绕过了 collect，这里再兜一次：卸载程序不上墙。
    let found: Vec<PathBuf> = found
        .into_iter()
        .filter(|path| !is_uninstaller(path))
        .collect();
    let mut hits: Vec<ScanHit> = found.iter().map(|path| describe(path, now)).collect();
    fill_icons(&mut hits, icon_cache);
    hits
}

/// 拖放专用的快速描述：只取名字与类型，不解析 .lnk、不提图标、不算大小、不读版本。
/// 这几样都要起 PowerShell / 递归目录，串行起来要好几秒——先让卡片上墙，再后台补。
fn describe_fast(path: &Path) -> ScanHit {
    let raw_name = path
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("未知应用")
        .to_string();
    ScanHit {
        id: stable_id(&path.to_string_lossy()),
        name: raw_name.clone(),
        path: path.to_string_lossy().to_string(),
        version: String::new(),
        exec: if is_launchable_file(path) {
            path.to_string_lossy().to_string()
        } else {
            String::new()
        },
        kind: kind::detect(path),
        size: String::new(),
        icon: emoji_for(&guess_category(&raw_name)).to_string(),
        desc: guess_desc(&raw_name, kind::detect(path)),
        category: guess_category(&raw_name),
        categories: guess_categories(&raw_name),
        color: palette_color(&raw_name),
        used_at: 0,
    }
}

/// 拖放的快速扫描：展开路径后立刻返回占位卡片，重活交给后台补全命令。
pub fn scan_paths_fast(paths: &[String], limit: usize) -> Vec<ScanHit> {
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
    found
        .into_iter()
        .filter(|path| !is_uninstaller(path))
        .map(|path| describe_fast(&path))
        .collect()
}

/// Windows：把桌面快捷方式解析成它指向的真实 exe。
/// 拖进来的 .lnk 只是指针，卡片要显示目标应用的名字/版本/图标，而不是 *.lnk 自身。
#[cfg(target_os = "windows")]
fn resolve_shortcut(path: &Path) -> Option<PathBuf> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    if !path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("lnk"))
        .unwrap_or(false)
    {
        return None;
    }
    // PowerShell 单引号字符串里的单引号用 '' 转义。
    let quoted = path.to_string_lossy().replace('\'', "''");
    // 中文路径在 stdout 上会被 PowerShell 按系统 ANSI(GBK) 输出，Rust 用 UTF-8 解就乱码。
    // 写入临时 UTF-8 文件再读回，彻底绕开控制台编码。
    let tmp = std::env::temp_dir().join(format!("appwall-lnk-{}.txt", std::process::id()));
    let tmp_q = tmp.to_string_lossy().replace('\'', "''");
    let script = format!(
        "$sh = New-Object -ComObject WScript.Shell; $sc = $sh.CreateShortcut('{}'); \
         $t = $sc.TargetPath; if ($t -and (Test-Path -LiteralPath $t)) {{ \
         [IO.File]::WriteAllText('{}', $t, (New-Object Text.UTF8Encoding($false))) }}",
        quoted, tmp_q
    );
    // 清理上次崩溃/失败留下的临时结果，避免本次解析失败时误读成旧目标。
    let _ = std::fs::remove_file(&tmp);
    let Ok(output) = Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
    else {
        return None;
    };
    if !output.status.success() {
        return None;
    }
    let text = std::fs::read_to_string(&tmp).ok()?;
    let _ = std::fs::remove_file(&tmp);
    let text = text.trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(PathBuf::from(text))
    }
}

#[cfg(not(target_os = "windows"))]
fn resolve_shortcut(_path: &Path) -> Option<PathBuf> {
    None
}

pub fn describe(path: &Path, _now: i64) -> ScanHit {
    // 快捷方式解析成目标 exe 后再描述：名字、版本、大小、类型都取自真实应用。
    // 解析不到（目标已删除 / 非 Windows）就退回原路径，行为不变。
    let app_path = resolve_shortcut(path).unwrap_or_else(|| path.to_path_buf());
    let raw_name = app_path
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("未知应用")
        .to_string();
    let (used_at, spot_size) = sys::spotlight_usage(&app_path.to_string_lossy());
    let bytes = spot_size.unwrap_or_else(|| dir_bytes(&app_path, 0));
    ScanHit {
        id: stable_id(&app_path.to_string_lossy()),
        name: raw_name.clone(),
        path: app_path.to_string_lossy().to_string(),
        version: icons::bundle_version(&app_path).unwrap_or_default(),
        exec: executable_for(&app_path),
        kind: kind::detect(&app_path),
        size: format_size(bytes),
        icon: String::new(),
        category: guess_category(&raw_name),
        categories: guess_categories(&raw_name),
        desc: guess_desc(&raw_name, kind::detect(&app_path)),
        color: palette_color(&raw_name),
        used_at: used_at.unwrap_or(0),
    }
}

/// 常见应用的一句话说明。按名称子串匹配，先具体后笼统，命中就返回。
/// 这只是给卡片一个起点：用户看到不再空白的描述，随手改两个字也比重写轻松。
const KNOWN_DESCS: &[(&str, &str)] = &[
    ("visual studio code", "微软的代码编辑器，写代码、改配置都用它。"),
    ("xcode", "苹果官方 IDE，写和调试 iOS / macOS 应用。"),
    ("cursor", "带 AI 补全的代码编辑器，基于 VS Code。"),
    ("sublime text", "轻量文本编辑器，打开大文件很快。"),
    ("zed", "用 Rust 写的高性能代码编辑器。"),
    ("neovim", "终端里的文本编辑器，靠键盘操作。"),
    ("iterm", "macOS 上常用的终端模拟器。"),
    ("warp", "带自动补全的现代终端。"),
    ("terminal", "系统终端，跑命令行的地方。"),
    ("docker", "容器运行环境，打包和跑服务用。"),
    ("postman", "调接口的工具，发请求、看返回。"),
    ("insomnia", "接口调试工具，轻量版 Postman。"),
    ("figma", "画界面稿和设计系统，团队协作设计用。"),
    ("sketch", "macOS 上的界面设计工具，做 App / 网页稿。"),
    ("photoshop", "位图修图和合成，处理照片、做图。"),
    ("illustrator", "矢量绘图，做 logo、图标和插画。"),
    ("affinity", "专业设计套件，修图 / 排版 / 矢量都有。"),
    ("blender", "3D 建模、动画和渲染。"),
    ("spotify", "在线音乐播放器。"),
    ("iina", "macOS 上的现代视频播放器，基于 mpv。"),
    ("vlc", "万能视频播放器，什么格式都能放。"),
    ("quicktime", "系统自带播放器，也能录屏。"),
    ("obs studio", "录屏和直播推流。"),
    ("chrome", "谷歌浏览器，网页调试也常用。"),
    ("safari", "苹果自带浏览器。"),
    ("firefox", "火狐浏览器。"),
    ("slack", "团队聊天，按频道组织消息。"),
    ("discord", "语音和文字聊天，社区常用。"),
    ("notion", "笔记、文档和数据库一体的协作工具。"),
    ("obsidian", "本地 Markdown 笔记库，靠双向链接串起来。"),
    ("1password", "密码管理器，存账号和密钥。"),
    ("bitwarden", "开源密码管理器。"),
    ("alfred", "启动器和快捷动作，替代 Spotlight。"),
    ("raycast", "启动器和效率工具，插件很多。"),
    ("appcleaner", "卸载应用时顺手清掉配置文件。"),
    ("cleanmymac", "系统清理和卸载工具。"),
    ("steam", "游戏平台，买游戏和启动游戏。"),
    ("zoom", "视频会议。"),
    ("telegram", "跨平台聊天工具。"),
    ("whatsapp", "聊天和通话。"),
    ("微信", "聊天和收发文件，工作生活都用。"),
    ("wechat", "聊天和收发文件，工作生活都用。"),
    ("qq", "聊天工具，也能传文件和开群。"),
    ("钉钉", "企业办公协作，打卡审批开会。"),
    ("飞书", "团队协作：聊天、文档、会议。"),
    ("网易云音乐", "在线音乐播放器，评论区比歌还热闹。"),
    ("百度网盘", "网盘同步和下载。"),
    ("迅雷", "下载工具。"),
    ("抖音", "短视频浏览。"),
    ("git", "版本控制，提交和回滚代码都靠它。"),
    ("python", "Python 解释器与运行环境。"),
    ("node", "Node.js 运行时。"),
    ("ffmpeg", "音视频转码命令行工具。"),
    ("htop", "终端里的进程监视器。"),
    ("ripgrep", "快速文本搜索工具，类 grep 但更快。"),
    ("jq", "命令行 JSON 处理器。"),
    ("curl", "命令行 HTTP 客户端。"),
    ("zsh", "命令行 shell，交互式终端环境。"),
];

/// 生成一句「它大概是干什么的」。已知应用用固定文案，其余按类型兜底——
/// 卡片上永远不是空白，用户想改随时改。
pub fn guess_desc(name: &str, kind: AppKind) -> String {
    let lower = name.to_lowercase();
    if let Some((_, desc)) = KNOWN_DESCS
        .iter()
        .find(|(key, _)| lower.contains(key))
    {
        return (*desc).to_string();
    }
    let category = guess_category(name);
    if kind == AppKind::Cli {
        format!(
            "{}类命令行工具，在终端里运行；具体怎么用可以自己补一句。",
            category
        )
    } else {
        format!(
            "{}类桌面应用，双击就能打开；具体用途可以自己补一句。",
            category
        )
    }
}

fn executable_for(path: &Path) -> String {
    if is_app_package(path) {
        return icons::bundle_executable(path).unwrap_or_default();
    }
    if is_launchable_file(path) {
        // CLI 工具本身就是可执行文件，不需要再从包里找 CFBundleExecutable。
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

/// 与 guess_category 不同：这里返回所有命中的分类，允许一张卡同时是 AI 与影视制作。
/// 没命中任何扩展关键词时退回 guess_category 的单值结果，保证卡片永远有标签。
pub fn guess_categories(name: &str) -> Vec<String> {
    let lower = name.to_lowercase();
    const AI: &[&str] = &[
        "ai", "gpt", "chatgpt", "openai", "claude", "copilot", "midjourney", "stable diffusion",
        "sd", "llama", "ollama", "gemini", "sora", "runway", "pika", "heygen", "elevenlabs",
        "cursor", "windsurf", "通义", "文心", "智谱", "deepseek", "kimi", "即梦", "可灵",
    ];
    const FILM: &[&str] = &[
        "premiere", "after effects", "ae", "final cut", "resolve", "davinci", "edius",
        "video", "cinema", "film", "imovie", "剪映", "capcut", "影视", "剪辑", "特效",
        "blender", "c4d", "maya", "nuke", "达芬奇", "pr",
    ];
    let mut out: Vec<String> = Vec::new();
    if AI.iter().any(|k| lower.contains(k)) {
        out.push("AI".to_string());
    }
    if FILM.iter().any(|k| lower.contains(k)) {
        out.push("影视制作".to_string());
    }
    if out.is_empty() {
        out.push(guess_category(name));
    }
    out
}

fn emoji_for(category: &str) -> &'static str {
    match category {
        "开发" => "⌨️",
        "设计" => "🎨",
        "影音" => "🎬",
        "AI" => "🤖",
        "影视制作" => "🎞️",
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
    fn fast_scan_returns_placeholder_without_powershell() {
        let dir = std::env::temp_dir().join(format!("wall2-fast-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let lnk = dir.join("Demo.lnk");
        std::fs::write(&lnk, b"shortcut bytes").unwrap();
        let hits = scan_paths_fast(&[lnk.to_string_lossy().to_string()], 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "Demo");
        assert!(hits[0].version.is_empty());
        assert!(hits[0].size.is_empty());
        assert!(!hits[0].icon.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn categories_allow_ai_and_film_at_once() {
        // 一张卡可以同时命中 AI 与影视制作两类。
        assert_eq!(
            guess_categories("Runway AI Video Studio"),
            vec!["AI".to_string(), "影视制作".to_string()]
        );
        assert_eq!(
            guess_categories("剪映 AI"),
            vec!["AI".to_string(), "影视制作".to_string()]
        );
        // 只命中一类时正常返回单标签。
        assert_eq!(guess_categories("ChatGPT"), vec!["AI".to_string()]);
        assert_eq!(guess_categories("Premiere Pro"), vec!["影视制作".to_string()]);
        // 都没命中时退回旧的单值猜测，卡片不空着。
        assert_eq!(guess_categories("Keka"), vec!["工具".to_string()]);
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
    fn shortcuts_are_accepted_as_app_candidates() {
        let dir = std::env::temp_dir().join(format!("wall2-scan-link-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let lnk = dir.join("Demo.lnk");
        let url = dir.join("Demo.url");
        std::fs::write(&lnk, b"shortcut bytes").unwrap();
        std::fs::write(&url, b"[InternetShortcut]\n").unwrap();
        assert!(is_launchable_file(&lnk));
        assert!(is_launchable_file(&url));
        assert_eq!(kind::detect(&lnk), AppKind::Desktop);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn symlink_to_app_package_is_recognized() {
        let dir = std::env::temp_dir().join(format!("wall2-scan-alias-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let app = dir.join("Real.app");
        let alias = dir.join("Alias");
        std::fs::create_dir_all(&app).unwrap();
        std::os::unix::fs::symlink(&app, &alias).unwrap();
        assert!(is_app_package(&alias));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn uninstallers_are_recognized() {
        assert!(is_uninstaller(Path::new("/Applications/Foo/卸载 Foo.app")));
        assert!(is_uninstaller(Path::new("/Applications/Foo Uninstaller.app")));
        assert!(is_uninstaller(Path::new(
            "C:/Program Files/Foo/unins000.exe"
        )));
        assert!(!is_uninstaller(Path::new("/Applications/Foo.app")));
        assert!(!is_uninstaller(Path::new("/usr/local/bin/install-tool")));
    }

    #[test]
    fn scan_skips_bundled_uninstaller() {
        let dir = std::env::temp_dir().join(format!("wall2-scan-unins-{}", std::process::id()));
        let icons = dir.join("icons");
        std::fs::create_dir_all(dir.join("Demo.app")).unwrap();
        std::fs::create_dir_all(dir.join("卸载 Demo.app")).unwrap();
        let hits = scan_paths(&[dir.to_string_lossy().to_string()], 10, &icons);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "Demo");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn scan_labels_cli_by_file_header() {
        let dir = std::env::temp_dir().join(format!("wall2-scan-kind-{}", std::process::id()));
        let icons = dir.join("icons");
        let script = dir.join("mytool");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&script, b"#!/bin/sh\necho hi\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        std::fs::create_dir_all(dir.join("Demo.app")).unwrap();
        let hits = scan_paths(&[dir.to_string_lossy().to_string()], 10, &icons);
        assert!(hits.iter().any(|hit| hit.kind == AppKind::Cli && hit.exec == script.to_string_lossy()));
        assert!(hits.iter().any(|hit| hit.kind == AppKind::Desktop));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn imported_app_gets_a_starter_desc_and_never_opened() {
        let hit = ScanHit {
            id: "a1".into(),
            name: "Demo".into(),
            path: "/Applications/Demo.app".into(),
            version: "1.0".into(),
            exec: String::new(),
            kind: AppKind::Desktop,
            size: "1 MB".into(),
            icon: String::new(),
            desc: "工具类桌面应用，双击就能打开。".into(),
            category: "工具".into(),
            categories: vec!["工具".into()],
            color: "#fff".into(),
            used_at: 0,
        };
        let app = hit.into_app();
        assert!(!app.desc.is_empty());
        assert_eq!(app.days, NEVER_OPENED_DAYS);
    }

    #[test]
    fn known_apps_get_specific_descriptions() {
        assert!(guess_desc("Figma", AppKind::Desktop).contains("界面稿"));
        assert!(guess_desc("Visual Studio Code", AppKind::Desktop).contains("编辑器"));
        // 未知应用不空着手：至少给一句能直接改的草稿。
        let fallback = guess_desc("Zebra Tool", AppKind::Cli);
        assert!(fallback.contains("命令行"));
        assert!(fallback.len() < 120);
    }
}
