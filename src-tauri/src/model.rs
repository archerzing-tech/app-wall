//! 数据模型与落盘前的不变量。
//!
//! 模型直接对应规格 §3：App / Space / 持久化信封。这里刻意不做 IO，
//! 只负责「什么算合法数据」——存储层与扫描层都依赖同一套 normalize。

use crate::kind::AppKind;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// 从未打开过的应用在 `days` 上的哨兵值（规格 §3.1）。
pub const NEVER_OPENED_DAYS: i64 = 999;
/// 虚拟空间「全部应用」的保留 ID（规格 §3.2）。
pub const SPACE_ALL: &str = "all";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct App {
    pub id: String,
    pub name: String,
    /// emoji 占位或图标 DataURL。扫描导入时总是尽力填真实图标。
    pub icon: String,
    /// 主分类（兼容旧数据）；多分类以 categories 为准，这个字段保留为兼容快照。
    pub category: String,
    /// 一张卡片可同时属于多个分类，例如「AI」与「影视制作」。
    /// 老数据缺字段时由 category 回填。
    #[serde(default)]
    pub categories: Vec<String>,
    /// 用户资产：任何扫描都不得覆盖非空描述（规格 §3.1 关键约束）。
    pub desc: String,
    /// 安装位置：.app 包路径或 .exe 所在目录。
    pub path: String,
    /// 应用版本号；读不到就是空串（卡片上不显示）。老数据缺字段按空处理。
    #[serde(default)]
    pub version: String,
    /// 可执行文件完整路径，用于启动。
    pub exec: String,
    /// 桌面应用 / 命令行应用。老数据缺字段时按桌面处理。
    #[serde(default)]
    pub kind: AppKind,
    /// 卡片图标底色。
    pub color: String,
    /// 人类可读的最近使用，由 `used_at` 实时推导。
    pub last_used: String,
    /// 距上次打开的天数。
    pub days: i64,
    pub size: String,
    /// 真实使用记录（Unix 秒，0 表示从未记录）。规格 §3.1 的 `days`
    /// 必须来自真实使用记录，所以原始时间戳要存下来，不能只存字符串。
    #[serde(default)]
    pub used_at: i64,
}

impl App {
    /// 按当前时间重算 lastUsed / days，避免把「3 天前」冻结在文件里。
    pub fn refresh_usage(&mut self, now: i64) {
        if self.used_at <= 0 {
            self.days = NEVER_OPENED_DAYS;
            self.last_used = "从未打开".to_string();
            return;
        }
        let days = (now - self.used_at).max(0) / 86_400;
        self.days = days;
        self.last_used = humanize_days(days);
    }
}

fn humanize_days(days: i64) -> String {
    match days {
        0 => "今天".to_string(),
        1 => "昨天".to_string(),
        d if d < 30 => format!("{} 天前", d),
        d if d < 365 => format!("{} 个月前", d / 30),
        d => format!("{} 年前", d / 365),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Space {
    pub id: String,
    pub name: String,
    pub color: String,
    /// `None` 只允许出现在 `all` 上：虚拟空间永远显示全部应用。
    pub items: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wall {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub apps: Vec<App>,
    #[serde(default)]
    pub spaces: Vec<Space>,
}

fn default_version() -> u32 {
    1
}
fn default_theme() -> String {
    "dark".to_string()
}

impl Wall {
    pub fn empty() -> Self {
        Wall {
            version: 1,
            theme: "dark".to_string(),
            apps: Vec::new(),
            spaces: vec![Space {
                id: SPACE_ALL.to_string(),
                name: "全部应用".to_string(),
                color: "#818cf8".to_string(),
                items: None,
            }],
        }
    }

    /// 把任意来源的数据收拾成合法状态：
    /// - 保证存在虚拟空间 `all`，且它一定是 `items: None`；
    /// - 清掉空间里指向已删除应用的 ID，并去掉重复 ID；
    /// - 补全 id / 颜色等展示兜底，按当前时间重算使用记录。
    pub fn normalize(&mut self, now: i64) {
        if self.version == 0 {
            self.version = 1;
        }
        if !matches!(self.theme.as_str(), "dark" | "light" | "system") {
            self.theme = "dark".to_string();
        }

        let mut seen: Vec<String> = Vec::new();
        for app in self.apps.iter_mut() {
            if app.id.trim().is_empty() {
                app.id = crate::model::stable_id(&app.path);
            }
            if app.color.trim().is_empty() {
                app.color = palette_color(&app.name);
            }
            if app.category.trim().is_empty() {
                app.category = "工具".to_string();
            }
            // 老数据只有单值 category：回填到多值列表；反过来若 categories 为空也补一次。
            if app.categories.is_empty() {
                app.categories.push(app.category.clone());
            }
            // categories 非空时同步主分类为第一个，保持两个字段一致。
            app.category = app.categories[0].clone();
            // 老数据没有 kind，或者文件后来被换掉了：路径还在时按文件头重新判定。
            // 路径已经不存在就尊重现有值，不能把用户手动标过的 CLI 又改回桌面。
            let path = Path::new(&app.path);
            if path.exists() {
                app.kind = crate::kind::detect(path);
            }
            app.refresh_usage(now);
        }
        // 同一安装路径重复导入时保留第一条，避免出现两张一样的卡片；
        // 同时清掉已入库的卸载程序卡片（扫描入口虽已过滤，老数据里可能残留）。
        self.apps.retain(|app| {
            if crate::kind::is_uninstaller_name(&app.name)
                || crate::kind::is_uninstaller_name(Path::new(&app.path)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or(""))
            {
                return false;
            }
            if seen.iter().any(|id| id == &app.id) {
                return false;
            }
            seen.push(app.id.clone());
            true
        });

        let known = seen.clone();
        let mut all_space: Option<Space> = None;
        let mut custom: Vec<Space> = Vec::new();
        for mut space in self.spaces.drain(..) {
            if space.id == SPACE_ALL {
                space.name = "全部应用".to_string();
                space.items = None;
                all_space = Some(space);
                continue;
            }
            if space.id.trim().is_empty() {
                space.id = stable_id(&format!("space:{}", space.name));
            }
            if space.color.trim().is_empty() {
                space.color = "#818cf8".to_string();
            }
            let mut items = space.items.unwrap_or_default();
            items.retain(|id| known.iter().any(|k| k == id));
            let mut deduped: Vec<String> = Vec::new();
            for id in items {
                if !deduped.iter().any(|d| d == &id) {
                    deduped.push(id);
                }
            }
            space.items = Some(deduped);
            // 首启自带的空空间没有意义，但保留用户建的空空间（他可能正在往里加东西）。
            custom.push(space);
        }
        let all = all_space.unwrap_or_else(|| Space {
            id: SPACE_ALL.to_string(),
            name: "全部应用".to_string(),
            color: "#818cf8".to_string(),
            items: None,
        });
        self.spaces = std::iter::once(all).chain(custom).collect();
    }

    /// 全部应用占用空间的人类可读汇总（左栏底部）。
    pub fn total_bytes(&self) -> u64 {
        self.apps.iter().map(|a| parse_size(&a.size)).sum()
    }
}

/// `"412 MB"` → 字节。只用于粗略汇总，未知返回 0。
fn parse_size(text: &str) -> u64 {
    let cleaned = text.trim();
    let (num, unit) = match cleaned.split_once(' ') {
        Some((n, u)) => (n, u),
        None => return 0,
    };
    let value: f64 = num.parse().unwrap_or(0.0);
    let factor = match unit {
        "B" => 1.0,
        "KB" => 1024.0,
        "MB" => 1024.0 * 1024.0,
        "GB" => 1024.0 * 1024.0 * 1024.0,
        _ => 0.0,
    };
    (value * factor) as u64
}

/// 稳定 ID：安装路径的 FNV-1a 64 位散列。
/// 用下标做 ID 会在删除 / 排序后错位，规格明确禁止。
pub fn stable_id(seed: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in seed.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100_0000_01b3);
    }
    format!("a{:016x}", hash)
}

/// 名称散列挑一个底色，同一应用每次导入颜色一致。
pub fn palette_color(name: &str) -> String {
    const PALETTE: [&str; 8] = [
        "#6366f1", "#ec4899", "#14b8a6", "#f59e0b", "#3b82f6", "#8b5cf6", "#22c55e", "#f97316",
    ];
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in name.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100_0000_01b3);
    }
    PALETTE[(hash % PALETTE.len() as u64) as usize].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(id: &str, path: &str, desc: &str) -> App {
        App {
            id: id.into(),
            name: "Demo".into(),
            icon: String::new(),
            category: "工具".into(),
            categories: vec!["工具".into()],
            desc: desc.into(),
            path: path.into(),
            version: String::new(),
            exec: String::new(),
            kind: AppKind::Desktop,
            color: "#6366f1".into(),
            last_used: String::new(),
            days: 0,
            size: "1 MB".into(),
            used_at: 0,
        }
    }

    #[test]
    fn id_is_stable_and_path_sensitive() {
        assert_eq!(
            stable_id("/Applications/A.app"),
            stable_id("/Applications/A.app")
        );
        assert_ne!(
            stable_id("/Applications/A.app"),
            stable_id("/Applications/B.app")
        );
    }

    #[test]
    fn normalize_backfills_and_preserves_multi_categories() {
        let now = 1_700_000_000;
        let mut wall = Wall::empty();
        // 老数据：只有单值 category。
        let mut old = app("a1", "/A.app", "");
        old.category = "影音".into();
        old.categories = vec![];
        wall.apps.push(old);
        // 新数据：一张卡同时属于 AI 与影视制作。
        let mut multi = app("a2", "/B.app", "");
        multi.categories = vec!["AI".into(), "影视制作".into()];
        multi.category = "AI".into();
        wall.apps.push(multi);
        wall.normalize(now);
        let a1 = wall.apps.iter().find(|a| a.id == "a1").unwrap();
        assert_eq!(a1.categories, vec!["影音".to_string()]);
        let a2 = wall.apps.iter().find(|a| a.id == "a2").unwrap();
        assert_eq!(a2.categories, vec!["AI".to_string(), "影视制作".to_string()]);
        assert_eq!(a2.category, "AI");
    }

    #[test]
    fn normalize_drops_dangling_space_items() {
        let mut wall = Wall::empty();
        wall.apps.push(app("a1", "/Applications/A.app", "写代码的"));
        wall.spaces.push(Space {
            id: "s1".into(),
            name: "工作台".into(),
            color: "#fff".into(),
            items: Some(vec!["a1".into(), "ghost".into(), "a1".into()]),
        });
        wall.normalize(1_700_000_000);
        assert_eq!(
            wall.spaces[1].items.as_ref().unwrap(),
            &vec!["a1".to_string()]
        );
        assert!(wall.spaces[0].items.is_none());
    }

    #[test]
    fn normalize_removes_uninstaller_cards_from_existing_wall() {
        let mut wall = Wall::empty();
        wall.apps.push(app("a1", "/Applications/Argus/argus.app", "正常应用"));
        wall.apps.push(app("u1", "/Applications/Argus/uninstall.exe", "卸载"));
        wall.apps.push(app("u2", "/Applications/CompressO/Uninstall CompressO.lnk", "卸载"));
        wall.apps.push(app("u3", "/Applications/FlClash/unins000.exe", "卸载"));
        wall.apps.push(app("u4", "/Applications/Foo/卸载 Foo.app", "卸载"));
        wall.normalize(1_700_000_000);
        assert_eq!(wall.apps.len(), 1);
        assert_eq!(wall.apps[0].id, "a1");
    }

    #[test]
    fn normalize_keeps_user_desc_and_recomputes_days() {
        let now = 1_700_000_000;
        let mut wall = Wall::empty();
        let mut a = app("a1", "/Applications/A.app", "我的说明");
        a.used_at = now - 3 * 86_400;
        wall.apps.push(a);
        wall.normalize(now);
        assert_eq!(wall.apps[0].desc, "我的说明");
        assert_eq!(wall.apps[0].days, 3);
        assert_eq!(wall.apps[0].last_used, "3 天前");
    }

    #[test]
    fn normalize_infers_kind_from_file_header() {
        let dir = std::env::temp_dir().join(format!("wall2-model-kind-{}", std::process::id()));
        let script = dir.join("tool");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&script, b"#!/bin/sh\necho hi\n").unwrap();
        let mut wall = Wall::empty();
        let mut a = app("a1", &script.to_string_lossy(), "");
        a.kind = AppKind::Desktop; // 老数据：缺字段 / 写错
        wall.apps.push(a);
        wall.normalize(1_700_000_000);
        assert_eq!(wall.apps[0].kind, AppKind::Cli);

        // 文件已经不在了就别改用户手里的值。
        let missing = dir.join("gone");
        let mut b = app("a2", &missing.to_string_lossy(), "");
        b.kind = AppKind::Cli;
        wall.apps.push(b);
        wall.normalize(1_700_000_000);
        assert_eq!(wall.apps.iter().find(|a| a.id == "a2").unwrap().kind, AppKind::Cli);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn total_size_sums_known_sizes() {
        let mut wall = Wall::empty();
        wall.apps.push(app("a1", "/A", ""));
        wall.apps.push(app("a2", "/B", ""));
        assert_eq!(wall.total_bytes(), 2 * 1024 * 1024);
    }
}
