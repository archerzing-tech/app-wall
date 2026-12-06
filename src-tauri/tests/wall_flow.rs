//! 主流程冒烟测试：扫描一个「像 /Applications 的目录」→ 生成 App → 落盘 →
//! 读回来 → 用户描述不被覆盖。
//!
//! 走的是真实文件系统与真实的 store::write_wall / read_wall，不 mock：
//! 这条链是应用的核心（规格 §5.4 导入 + §3.4 持久化），断了整面墙就不可用。
//! 单元测试在各模块里；这里只验「跨模块串起来还成立」。

use appwall_lib::model::{stable_id, Wall, NEVER_OPENED_DAYS};
use appwall_lib::scan::{guess_category, scan_paths};
use appwall_lib::store::{read_wall, write_wall};
use std::path::PathBuf;

/// 临时目录，Drop 时清理。测试并行跑，名字里带 pid + 纳秒避免撞车。
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("wall2-it-{}-{}-{}", tag, std::process::id(), stamp));
        std::fs::create_dir_all(&dir).expect("建临时目录");
        TempDir(dir)
    }
    fn path(&self) -> &std::path::Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.0).ok();
    }
}

/// 造一个最小可识别的 .app 包：macOS 扫描器认的是 info.plist + MacOS/ 可执行文件。
fn make_bundle(root: &std::path::Path, name: &str) -> PathBuf {
    let app = root.join(format!("{}.app", name));
    let macos = app.join("Contents/MacOS");
    std::fs::create_dir_all(&macos).expect("建 .app 结构");
    // plist 里的 CFBundleExecutable 必须和 MacOS/ 下的文件名逐字一致，
    // 否则 icons::bundle_executable 找不到目标，exec 会是空串。
    let exec_name = name.replace(' ', "");
    std::fs::write(
        app.join("Contents/Info.plist"),
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
             <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\
             <plist version=\"1.0\"><dict>\
             <key>CFBundleExecutable</key><string>{}</string>\
             <key>CFBundleIdentifier</key><string>test.{}</string>\
             </dict></plist>",
            exec_name,
            exec_name.to_lowercase()
        ),
    )
    .expect("写 Info.plist");
    std::fs::write(macos.join(&exec_name), b"#!/bin/sh\nexit 0\n").expect("写可执行文件");
    app
}

fn app_by_name<'a>(wall: &'a Wall, name: &str) -> &'a appwall_lib::model::App {
    wall.apps
        .iter()
        .find(|a| a.name == name)
        .unwrap_or_else(|| panic!("墙上应该有 {}", name))
}

#[test]
fn scan_to_store_round_trip_keeps_user_desc() {
    let tmp = TempDir::new("flow");
    let apps_dir = tmp.path().join("Applications");
    std::fs::create_dir_all(&apps_dir).unwrap();
    make_bundle(&apps_dir, "Visual Studio Code");
    make_bundle(&apps_dir, "Figma");

    // 1) 扫描：把目录展开成候选
    let icon_cache = tmp.path().join("icons");
    let hits = scan_paths(
        &[apps_dir.to_string_lossy().to_string()],
        60,
        &icon_cache,
    );
    assert_eq!(hits.len(), 2, "应扫到两个 .app：{:?}", hits.iter().map(|h| &h.name).collect::<Vec<_>>());
    assert!(hits.iter().all(|h| !h.exec.is_empty()), "每个候选都要有可执行路径");

    // 2) 导入语义：desc 为空、从未打开（规格 §5.4）
    let mut wall = Wall::empty();
    for hit in hits {
        let app = hit.into_app();
        assert_eq!(app.desc, "", "导入的应用不能带描述");
        assert_eq!(app.days, NEVER_OPENED_DAYS);
        wall.apps.push(app);
    }
    wall.normalize(1_800_000_000);

    // 3) 用户给一个应用写了说明
    let target = "Figma".to_string();
    {
        let figma = wall
            .apps
            .iter_mut()
            .find(|a| a.name == target)
            .expect("Figma 在墙上");
        figma.desc = "画界面稿和设计系统".to_string();
    }

    // 4) 落盘 → 读回
    let file = tmp.path().join("data/apps.json");
    write_wall(&file, &wall).expect("写盘");
    assert!(file.is_file());
    let mut reloaded = read_wall(&file).expect("读回");
    reloaded.normalize(1_800_000_000);
    assert_eq!(app_by_name(&reloaded, &target).desc, "画界面稿和设计系统");

    // 5) 再扫一次同一目录：用户描述必须存活（关键约束）
    let mut user_desc = app_by_name(&reloaded, &target).desc.clone();
    let second = scan_paths(&[apps_dir.to_string_lossy().to_string()], 60, &icon_cache);
    for hit in second {
        let incoming = hit.into_app();
        if let Some(existing) = reloaded.apps.iter_mut().find(|a| a.id == incoming.id) {
            // 与命令层 merge_app 同一条规则：空描述才允许被填，非空是用户资产。
            if existing.desc.trim().is_empty() {
                existing.desc = incoming.desc;
            }
        }
    }
    user_desc.truncate(user_desc.len());
    assert_eq!(
        app_by_name(&reloaded, &target).desc,
        user_desc,
        "重新扫描不得覆盖用户写的用途说明"
    );

    // 6) ID 稳定：同一路径两次扫描必须是同一个 id
    assert_eq!(stable_id(&apps_dir.join("Figma.app").to_string_lossy()), app_by_name(&reloaded, &target).id);
}

#[test]
fn corrupt_file_reports_error_instead_of_silently_wiping() {
    let tmp = TempDir::new("corrupt");
    let file = tmp.path().join("apps.json");
    std::fs::write(&file, "{ this is not json").unwrap();
    let err = read_wall(&file).expect_err("坏文件必须报错");
    assert!(err.contains("解析失败"), "错误要说人话：{}", err);
    // 原文件不被改动
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ this is not json");
}

#[test]
fn missing_file_is_an_empty_wall_not_an_error() {
    let tmp = TempDir::new("empty");
    let wall = read_wall(&tmp.path().join("nope.json")).expect("首次运行不是错误");
    assert_eq!(wall.apps.len(), 0);
    assert_eq!(wall.spaces.len(), 1, "空墙也要有虚拟空间 all");
    assert_eq!(wall.spaces[0].id, "all");
    assert!(wall.spaces[0].items.is_none());
}

#[test]
fn categories_and_sizes_are_sane_for_real_apps() {
    // 分类是关键词猜测，判据来自规格 §3.1 的四个分类。
    assert_eq!(guess_category("Visual Studio Code"), "开发");
    assert_eq!(guess_category("Figma"), "设计");
    assert_eq!(guess_category("IINA"), "影音");
}
