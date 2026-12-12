//! 命令层：前端只通过这里碰系统（规格 §2 —— 外壳负责读文件系统、取图标、启动进程）。
//!
//! 一条原则：每个命令要么返回可直接渲染的数据，要么返回人话错误字符串。
//! 前端不做路径拼接、不做大小计算，避免两套逻辑各说各话。

pub mod icons;
pub mod model;
pub mod scan;
pub mod snap;
pub mod store;
pub mod sys;

use model::{App, Wall};
use scan::ScanHit;
use serde::Serialize;
use snap::{set_snap_enabled, snap_hide, snap_reveal, snap_state};
use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LoadResult {
    wall: Wall,
    /// 首次运行（还没有 apps.json）：前端据此提示「先扫一遍」。
    first_run: bool,
}

/// 读墙。文件损坏时把错误抛给前端显示，绝不静默覆盖用户数据。
#[tauri::command]
fn load_wall(app: tauri::AppHandle) -> Result<LoadResult, String> {
    let first_run = !store::wall_file(&app)?.is_file();
    let mut wall = store::load(&app)?;
    wall.normalize(sys::now_secs());
    Ok(LoadResult { wall, first_run })
}

/// 保存整面墙。normalize 在落盘前跑一遍，脏数据进不了文件。
#[tauri::command]
fn save_wall(app: tauri::AppHandle, wall: Wall) -> Result<Wall, String> {
    let mut wall = wall;
    wall.normalize(sys::now_secs());
    store::save(&app, &wall)?;
    Ok(wall)
}

/// 首次运行播种：扫默认目录，把找到的应用直接摆上墙。
/// 没有描述的应用天然符合「desc 不得被覆盖」约束——它们本来就是空的。
#[tauri::command]
async fn seed_first_run(app: tauri::AppHandle, limit: Option<usize>) -> Result<Wall, String> {
    let cache = store::icon_cache_dir(&app)?;
    let limit = limit.unwrap_or(24).min(scan::SCAN_LIMIT);
    let now = sys::now_secs();
    let mut wall = store::load(&app)?;
    if !wall.apps.is_empty() {
        wall.normalize(now);
        return Ok(wall);
    }
    let hits = tauri::async_runtime::spawn_blocking(move || {
        scan::scan_roots(&scan::default_roots(), limit, &cache)
    })
    .await
    .map_err(|err| format!("扫描线程失败：{}", err))?;

    for hit in hits {
        let app_entry = hit.into_app();
        merge_app(&mut wall, app_entry);
    }
    wall.normalize(now);
    store::save(&app, &wall)?;
    Ok(wall)
}

/// 扫描目录。路径为空 → 扫系统默认应用目录。
#[tauri::command]
async fn scan_folder(app: tauri::AppHandle, path: Option<String>) -> Result<Vec<ScanHit>, String> {
    let cache = store::icon_cache_dir(&app)?;
    let roots = scan::target_roots(path.as_deref().unwrap_or(""));
    if roots.is_empty() {
        return Err("路径不存在或不是文件夹".to_string());
    }
    let hits = tauri::async_runtime::spawn_blocking(move || {
        scan::scan_roots(&roots, scan::SCAN_LIMIT, &cache)
    })
    .await
    .map_err(|err| format!("扫描线程失败：{}", err))?;
    Ok(hits)
}

/// 拖放进来的文件 / 文件夹 → 候选应用。
#[tauri::command]
async fn scan_dropped(app: tauri::AppHandle, paths: Vec<String>) -> Result<Vec<ScanHit>, String> {
    let cache = store::icon_cache_dir(&app)?;
    let hits = tauri::async_runtime::spawn_blocking(move || {
        scan::scan_paths(&paths, scan::SCAN_LIMIT, &cache)
    })
    .await
    .map_err(|err| format!("读取拖入内容失败：{}", err))?;
    Ok(hits)
}

/// 原生目录选择器。
#[tauri::command]
fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .set_title("选择要扫描的文件夹")
        .blocking_pick_folder()
        .and_then(|path| path.into_path().ok())
        .map(|path| path.to_string_lossy().to_string())
}

/// 启动应用并把这次使用记进真实记录（规格 §7.4：days 必须来自真实使用）。
#[tauri::command]
fn launch_app(app: tauri::AppHandle, id: String) -> Result<Wall, String> {
    let mut wall = store::load(&app)?;
    let now = sys::now_secs();
    wall.normalize(now);
    let entry = wall
        .apps
        .iter()
        .find(|item| item.id == id)
        .cloned()
        .ok_or_else(|| "应用已不在墙上".to_string())?;
    sys::launch(&entry.path, &entry.exec, &entry.name)?;
    if let Some(item) = wall.apps.iter_mut().find(|item| item.id == id) {
        item.used_at = now;
        item.refresh_usage(now);
    }
    store::save(&app, &wall)?;
    Ok(wall)
}

/// 在文件管理器中显示。
#[tauri::command]
fn reveal_app(path: String) -> Result<(), String> {
    sys::reveal(&path)
}

/// 导入候选：已存在的按 id 去重，新应用 desc 为空、从未打开（规格 §5.4）。
/// 返回 (加入后的墙, 实际新增数量)，前端据此提示「已在墙上」。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportResult {
    wall: Wall,
    added: usize,
    skipped: usize,
}

#[tauri::command]
fn import_apps(
    app: tauri::AppHandle,
    hits: Vec<ScanHit>,
    space_id: Option<String>,
) -> Result<ImportResult, String> {
    let mut wall = store::load(&app)?;
    let now = sys::now_secs();
    wall.normalize(now);
    let mut added = 0usize;
    let mut skipped = 0usize;
    let target_space = space_id.filter(|id| id != model::SPACE_ALL);
    let mut fresh: Vec<String> = Vec::new();

    for hit in hits {
        let entry = hit.into_app();
        let known = wall.apps.iter().any(|a| a.id == entry.id)
            || wall
                .apps
                .iter()
                .any(|a| a.name.eq_ignore_ascii_case(&entry.name));
        if known {
            skipped += 1;
            continue;
        }
        let id = entry.id.clone();
        merge_app(&mut wall, entry);
        fresh.push(id);
        added += 1;
    }

    if let Some(space_id) = target_space {
        if let Some(space) = wall.spaces.iter_mut().find(|s| s.id == space_id) {
            let items = space.items.get_or_insert_with(Vec::new);
            for id in fresh {
                if !items.contains(&id) {
                    items.push(id);
                }
            }
        }
    }

    wall.normalize(now);
    store::save(&app, &wall)?;
    Ok(ImportResult {
        wall,
        added,
        skipped,
    })
}

/// 同路径重复导入时保留已有卡片：已有 desc 是用户资产，新来的 desc 必然是空的。
fn merge_app(wall: &mut Wall, entry: App) {
    if let Some(existing) = wall.apps.iter_mut().find(|a| a.id == entry.id) {
        if existing.desc.trim().is_empty() {
            existing.desc = entry.desc;
        }
        if existing.icon.is_empty() {
            existing.icon = entry.icon;
        }
        if existing.exec.is_empty() {
            existing.exec = entry.exec;
        }
        return;
    }
    wall.apps.push(entry);
}

/// 真机验证探针：把窗口几何与数据路径交出来，供无截屏权限时核对原生窗口
/// 是否真的开在了正确尺寸上。只读，release 里留着也无风险。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Probe {
    window_width: f64,
    window_height: f64,
    scale_factor: f64,
    inner_size: (u32, u32),
    title: String,
    data_file: String,
    app_count: usize,
    /// 墙上应用的占用合计（字节）。左栏汇总在桌面端由后端算，避免前端
    /// 再写一套 "412 MB" → 字节的解析。
    total_bytes: u64,
}

#[tauri::command]
fn probe_report(app: tauri::AppHandle) -> Result<Probe, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let inner = window.inner_size().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let wall = store::load(&app).unwrap_or_else(|_| Wall::empty());
    Ok(Probe {
        window_width: size.width as f64 / scale,
        window_height: size.height as f64 / scale,
        scale_factor: scale,
        inner_size: (inner.width, inner.height),
        title: window.title().unwrap_or_default(),
        data_file: store::wall_file(&app)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default(),
        app_count: wall.apps.len(),
        total_bytes: wall.total_bytes(),
    })
}

/// 真机验证探针：把 WebView 里真实渲染出来的 DOM 度量写进数据目录，
/// 供「没有截屏权限」的机器核对界面是否真的画出来了（卡片数、列数、图标是
/// <img> 还是 emoji 兜底）。只写自己的数据目录，且必须显式开 APPWALL_PROBE。
#[tauri::command]
fn probe_dom(app: tauri::AppHandle, payload: serde_json::Value) -> Result<(), String> {
    if std::env::var("APPWALL_PROBE").is_err() {
        return Err("探针未启用".to_string());
    }
    let file = store::data_dir(&app)?.join("probe-dom.json");
    let text = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    std::fs::write(&file, text).map_err(|e| e.to_string())
}

/// 探针驱动 JS：先按首启流程播种真实应用，重载后把渲染度量交回来。
const PROBE_SEED_JS: &str = r#"
(function(){ if(!window.bridge) return; window.bridge.seedFirstRun()
  .then(function(w){ if (w && w.apps && w.apps.length) location.reload(); })
  .catch(function(e){ window.__probeErr = String(e); }); })();
"#;

const PROBE_DOM_JS: &str = r#"
(function(){
  var T = window.__TAURI__.core;
  function metrics(extra){
    var cards = Array.prototype.slice.call(document.querySelectorAll('#grid .card'));
    var pick = cards[0];
    var img = pick && pick.querySelector('.card-icon img');
    var data = {
      cards: cards.length,
      spaces: document.querySelectorAll('#spaceList .side-item').length,
      smart: document.querySelectorAll('#smartList .side-item').length,
      cols: getComputedStyle(document.querySelector('#grid')).gridTemplateColumns.split(' ').length,
      cardWidth: pick ? Math.round(pick.getBoundingClientRect().width) : 0,
      cardHeight: pick ? Math.round(pick.getBoundingClientRect().height) : 0,
      descHeight: pick && pick.querySelector('.card-desc') ? Math.round(pick.querySelector('.card-desc').getBoundingClientRect().height) : 0,
      iconIsImg: !!img,
      iconBytes: img && img.getAttribute('src') ? img.getAttribute('src').length : 0,
      firstName: pick ? pick.querySelector('.card-name').textContent : '',
      count: document.querySelector('#viewCount').textContent,
      stats: document.querySelector('#sideStats').textContent,
      theme: document.documentElement.dataset.theme,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      sidebarWidth: Math.round(document.querySelector('.sidebar').getBoundingClientRect().width),
      titlebarHeight: Math.round(document.querySelector('.titlebar').getBoundingClientRect().height),
      statusbarHeight: Math.round(document.querySelector('.statusbar').getBoundingClientRect().height),
      probeErr: window.__probeErr || null,
      // 「内外两层 UI」的回归检查：桌面端 .shell 必须铺满视口、圆角为 0。
      shell: (function(){
        var s = document.querySelector('.shell');
        if (!s) return null;
        var r = s.getBoundingClientRect();
        var cs = getComputedStyle(s);
        return {
          w: Math.round(r.width), h: Math.round(r.height),
          left: Math.round(r.left), top: Math.round(r.top),
          radius: cs.borderTopLeftRadius, shadow: cs.boxShadow === 'none' ? 'none' : 'has',
          dataTauri: document.documentElement.getAttribute('data-tauri') !== null,
          titlebarPadLeft: getComputedStyle(document.querySelector('.titlebar')).paddingLeft
        };
      })()
    };
    for (var k in extra) data[k] = extra[k];
    return data;
  }
  // 原生扫描与窗口探针走真实命令路径：这一步验证的是 Rust 侧，不是界面。
  Promise.all([
    T.invoke('probe_report'),
    T.invoke('scan_folder', { path: '/Applications' }).catch(function(e){ return { error: String(e) }; })
  ]).then(function(res){
    var report = res[0] || {};
    var hits = res[1] || [];
    var extra = {
      window: report,
      scanCount: Array.isArray(hits) ? hits.length : -1,
      scanError: Array.isArray(hits) ? null : (hits && hits.error) || 'unknown',
      scanWithIcon: Array.isArray(hits) ? hits.filter(function(h){ return h.icon && h.icon.indexOf('data:') === 0; }).length : 0,
      scanWithExec: Array.isArray(hits) ? hits.filter(function(h){ return !!h.exec; }).length : 0,
      scanSample: Array.isArray(hits) ? hits.slice(0, 3).map(function(h){ return h.name + ' · ' + h.category + ' · ' + h.size; }) : []
    };
    T.invoke('probe_dom', { payload: metrics(extra) });
  }).catch(function(e){
    T.invoke('probe_dom', { payload: metrics({ fatal: String(e) }) });
  });
})();
"#;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            load_wall,
            save_wall,
            seed_first_run,
            scan_folder,
            scan_dropped,
            pick_folder,
            launch_app,
            reveal_app,
            import_apps,
            snap_state,
            set_snap_enabled,
            snap_reveal,
            snap_hide,
            probe_report,
            probe_dom,
        ]);

    builder
        .setup(|app| {
            // 首次运行把窗口底色刷成深色，避免白闪。
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(dir) = store::data_dir(app.handle()) {
                    let _ = std::fs::create_dir_all(dir);
                }
                let _ = window.show();
            }
            // 吸顶：开关持久化在 settings.json，watcher 负责拖到顶部时自动收起。
            let snap_enabled = store::load_settings(app.handle()).snap_to_top;
            app.manage(Mutex::new(snap::SnapState::new(snap_enabled)));
            snap::start_watcher(app.handle().clone());
            if std::env::var("APPWALL_PROBE").is_ok() {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(2500));
                    if let Some(window) = handle.get_webview_window("main") {
                        let _ = window.eval(PROBE_SEED_JS);
                    }
                    std::thread::sleep(std::time::Duration::from_millis(4000));
                    if let Some(window) = handle.get_webview_window("main") {
                        let _ = window.eval(PROBE_DOM_JS);
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("应用墙启动失败");
}
