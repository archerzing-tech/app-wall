//! 命令层：前端只通过这里碰系统（规格 §2 —— 外壳负责读文件系统、取图标、启动进程）。
//!
//! 一条原则：每个命令要么返回可直接渲染的数据，要么返回人话错误字符串。
//! 前端不做路径拼接、不做大小计算，避免两套逻辑各说各话。

pub mod icons;
pub mod kind;
pub mod model;
pub mod scan;
pub mod snap;
pub mod store;
pub mod sys;

use kind::AppKindFilter;
use model::{App, Wall};
use scan::ScanHit;
use serde::Serialize;
use snap::{set_snap_enabled, snap_hide, snap_reveal, snap_state};
use std::io::Write;
use std::sync::Mutex;
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::UpdaterExt;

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
        scan::scan_defaults(limit, &cache)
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
    let default_scan = path.as_deref().unwrap_or("").trim().is_empty();
    let roots = scan::target_roots(path.as_deref().unwrap_or(""));
    if !default_scan && roots.is_empty() {
        return Err("路径不存在或不是文件夹".to_string());
    }
    let hits = tauri::async_runtime::spawn_blocking(move || {
        if default_scan {
            scan::scan_defaults(scan::SCAN_LIMIT, &cache)
        } else {
            scan::scan_roots(&roots, scan::SCAN_LIMIT, &cache)
        }
    })
    .await
    .map_err(|err| format!("扫描线程失败：{}", err))?;
    Ok(hits)
}

/// 拖放进来的文件 / 文件夹 → 候选应用（快速模式）。
/// 只解路径与名字，不碰 PowerShell / 图标 / 目录大小，毫秒级返回让卡片先上墙；
/// 真正的名字、图标、大小由随后异步的 resolve_dropped 补全。
#[tauri::command]
async fn scan_dropped(paths: Vec<String>) -> Result<Vec<ScanHit>, String> {
    let hits = tauri::async_runtime::spawn_blocking(move || {
        scan::scan_paths_fast(&paths, scan::SCAN_LIMIT)
    })
    .await
    .map_err(|err| format!("读取拖入内容失败：{}", err))?;
    Ok(hits)
}

/// 后台补全 drop 进来的卡片：解析快捷方式、读版本、量大小、提图标，然后按 id 写回。
/// 用原始路径的 id 定位卡片（快速扫描时就是这个 id），解析后即使 id 要变也直接覆盖同一条。
#[tauri::command]
async fn resolve_dropped(app: tauri::AppHandle, hits: Vec<ScanHit>) -> Result<Wall, String> {
    let cache = store::icon_cache_dir(&app)?;
    let enriched = tauri::async_runtime::spawn_blocking(move || {
        let now = sys::now_secs();
        hits
            .into_iter()
            .map(|hit| {
                let path = std::path::PathBuf::from(&hit.path);
                let full = scan::describe(&path, now);
                // 图标缓存 key 用原始 id（fast 扫描给的），跟卡片身份一致，
                // 这样 refresh_icons 后续用 app.id 取图标时能命中同一份缓存。
                let icon = icons::icon_data_url(
                    std::path::Path::new(&full.path), &cache, &hit.id,
                );
                (hit.id, full, icon)
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|err| format!("补全拖入内容失败：{}", err))?;

    let mut wall = store::load(&app)?;
    wall.normalize(sys::now_secs());
    let changed = apply_enriched(&mut wall, enriched);
    if changed {
        store::save(&app, &wall)?;
    }
    Ok(wall)
}

/// 把后台补全结果写回墙：按原始 id 定位卡片，只更新展示字段，绝不改 id。
/// id 是空间 membership 的引用键，换 id 会让卡片从空间里消失（真机踩过）。
fn apply_enriched(wall: &mut Wall, enriched: Vec<(String, ScanHit, Option<String>)>) -> bool {
    let mut changed = false;
    for (orig_id, hit, icon) in enriched {
        if let Some(entry) = wall.apps.iter_mut().find(|a| a.id == orig_id) {
            entry.name = hit.name;
            entry.path = hit.path;
            entry.exec = hit.exec;
            entry.kind = hit.kind;
            entry.size = hit.size;
            entry.version = hit.version;
            entry.used_at = hit.used_at;
            if let Some(icon) = icon {
                entry.icon = icon;
            }
            changed = true;
        }
    }
    changed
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
    sys::launch(&entry.path, &entry.exec, &entry.name, entry.kind)?;
    if let Some(item) = wall.apps.iter_mut().find(|item| item.id == id) {
        item.used_at = now;
        item.refresh_usage(now);
    }
    store::save(&app, &wall)?;
    Ok(wall)
}

/// 给旧卡片补真实图标：导入时没取到图标（或后来换了平台实现）的，按路径重新提取。
#[tauri::command]
async fn refresh_icons(app: tauri::AppHandle) -> Result<Wall, String> {
    let cache = store::icon_cache_dir(&app)?;
    let mut wall = store::load(&app)?;
    wall.normalize(sys::now_secs());
    let missing: Vec<(String, String)> = wall
        .apps
        .iter()
        // 图标实现升级后，旧 data URL 也要按新缓存键重取；命中缓存时开销很小。
        .filter(|app| !app.path.is_empty())
        .map(|app| (app.id.clone(), app.path.clone()))
        .collect();
    // 老卡片没有版本号：顺手补一次，卡片上就能显示版本了。
    let version_missing: Vec<(String, String)> = wall
        .apps
        .iter()
        .filter(|app| app.version.is_empty() && !app.path.is_empty())
        .map(|app| (app.id.clone(), app.path.clone()))
        .collect();
    if missing.is_empty() && version_missing.is_empty() {
        return Ok(wall);
    }
    let refreshed = tauri::async_runtime::spawn_blocking(move || {
        let icons: Vec<(String, String)> = missing
            .into_iter()
            .filter_map(|(id, path)| {
                icons::icon_data_url(std::path::Path::new(&path), &cache, &id)
                    .map(|icon| (id, icon))
            })
            .collect();
        let versions: Vec<(String, String)> = version_missing
            .into_iter()
            .filter_map(|(id, path)| {
                icons::bundle_version(std::path::Path::new(&path))
                    .map(|version| (id, version))
            })
            .collect();
        (icons, versions)
    })
    .await
    .map_err(|err| format!("图标提取线程失败：{}", err))?;

    let mut changed = false;
    for (id, icon) in refreshed.0 {
        if let Some(entry) = wall.apps.iter_mut().find(|entry| entry.id == id) {
            entry.icon = icon;
            changed = true;
        }
    }
    for (id, version) in refreshed.1 {
        if let Some(entry) = wall.apps.iter_mut().find(|entry| entry.id == id) {
            entry.version = version;
            changed = true;
        }
    }
    if changed {
        store::save(&app, &wall)?;
    }
    Ok(wall)
}

/// 在文件管理器中显示。
#[tauri::command]
fn reveal_app(path: String) -> Result<(), String> {
    sys::reveal(&path)
}

/// 读取偏好（吸顶开关 + 墙上显示哪类应用）。
#[tauri::command]
fn settings_state(app: tauri::AppHandle) -> store::Settings {
    store::load_settings(&app)
}

/// 改显示过滤，不影响吸顶开关。
#[tauri::command]
fn set_app_kind_filter(
    app: tauri::AppHandle,
    filter: AppKindFilter,
) -> Result<store::Settings, String> {
    store::update_settings(&app, |settings| settings.app_kind_filter = filter)
}

/// 导入候选：已存在的按 id 去重；新应用带上自动生成的描述，从未打开。
/// 返回 (加入后的墙, 实际新增数量)，前端据此提示「已在墙上」。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportResult {
    wall: Wall,
    added: usize,
    skipped: usize,
    /// 真正新加入的卡片 id，前端据此高亮 / 滚动定位。
    fresh_ids: Vec<String>,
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
            for id in &fresh {
                if !items.contains(id) {
                    items.push(id.clone());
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
        fresh_ids: fresh,
    })
}

/// 同路径重复导入时保留已有卡片：已有 desc 是用户资产，只允许填空。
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
        if existing.version.is_empty() {
            existing.version = entry.version;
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
    /// 应用自身版本，取 Cargo.toml 的 package.version。前端 footer 与设置页
    /// 都读这个字段，保证版本号只有一个来源、不会和发布配置漂移。
    version: &'static str,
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
        version: env!("CARGO_PKG_VERSION"),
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

/// 原生拖放：Rust 直接收窗口事件，再把路径发给界面。
/// 比前端 onDragDropEvent 少一层，空路径也能看见并给出人话提示。
///
/// 注意事件来源：窗口自带的 webview（WebviewKind::WindowContent）拖放事件被合成成
/// WindowEvent 派发，挂在 on_webview_event 上收不到任何东西（Windows 上实测为空）。
fn start_drag_drop(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let handle = app.clone();
    let log_file = store::data_dir(app)
        .map(|dir| dir.join("dragdrop.log"))
        .ok();
    // 落盘日志：Windows 的 GUI 进程不一定有 stderr，光靠 eprintln! 看不到事件。
    let write_log = move |line: String| {
        if let Some(file) = &log_file {
            use std::fs::OpenOptions;
            if let Ok(mut handle) = OpenOptions::new().create(true).append(true).open(file) {
                let _ = writeln!(handle, "{}", line);
            }
        }
    };
    write_log("启动：原生拖放监听已注册".to_string());
    window.on_window_event(move |event| {
        let WindowEvent::DragDrop(event) = event else {
            return;
        };
        match event {
            DragDropEvent::Enter { paths, .. } => {
                write_log(format!("Enter：{} 个路径", paths.len()));
                let _ = handle.emit("appwall://drag-enter", paths.len());
            }
            DragDropEvent::Drop { paths, .. } => {
                write_log(format!(
                    "Drop：{} 个路径 {:?}",
                    paths.len(),
                    paths.iter().take(3).collect::<Vec<_>>()
                ));
                let paths: Vec<String> = paths
                    .iter()
                    .map(|path| path.to_string_lossy().to_string())
                    .collect();
                let _ = handle.emit("appwall://drag-drop", paths);
            }
            DragDropEvent::Leave => {
                write_log("Leave".to_string());
                let _ = handle.emit("appwall://drag-leave", ());
            }
            DragDropEvent::Over { .. } => {}
            _ => {}
        }
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInfo {
    version: String,
    body: Option<String>,
}

/// 把 check 出来的更新先存起来（Update 不是可序列化对象，前端装不起来，
/// 只能由后端持有并在 install 时取回）。
struct PendingUpdate(Mutex<Option<tauri_plugin_updater::Update>>);

#[tauri::command]
async fn check_for_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let pending = app.try_state::<PendingUpdate>().ok_or_else(|| "更新状态未初始化".to_string())?;
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => {
            let info = UpdateInfo {
                version: update.version.clone(),
                body: update.body.clone(),
            };
            *pending.0.lock().map_err(|_| "更新状态已损坏".to_string())? = Some(update);
            Ok(Some(info))
        }
        Ok(None) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
async fn install_pending_update(app: AppHandle) -> Result<(), String> {
    let pending = app.try_state::<PendingUpdate>().ok_or_else(|| "更新状态未初始化".to_string())?;
    let update = pending.0.lock().map_err(|_| "更新状态已损坏".to_string())?.take();
    let update = update.ok_or_else(|| "没有可安装的更新，请先检查更新".to_string())?;
    let handle = app.clone();
    let finish_handle = app.clone();
    update
        .download_and_install(
            move |downloaded, total| {
                let pct = match total {
                    Some(total) if total > 0 => (downloaded as f64 / total as f64 * 100.0) as u64,
                    _ => 0,
                };
                let _ = handle.emit(
                    "appwall://update-progress",
                    serde_json::json!({ "downloaded": downloaded, "total": total, "percent": pct }),
                );
            },
            move || {
                let _ = finish_handle.emit(
                    "appwall://update-progress",
                    serde_json::json!({ "downloaded": 0, "total": 0, "percent": 100, "phase": "installing" }),
                );
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn restart_after_update(app: AppHandle) -> Result<(), String> {
    app.request_restart();
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(PendingUpdate(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            load_wall,
            save_wall,
            seed_first_run,
            scan_folder,
            scan_dropped,
            resolve_dropped,
            pick_folder,
            launch_app,
            refresh_icons,
            reveal_app,
            import_apps,
            snap_state,
            set_snap_enabled,
            snap_reveal,
            snap_hide,
            settings_state,
            set_app_kind_filter,
            probe_report,
            probe_dom,
            check_for_update,
            install_pending_update,
            restart_after_update,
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
            eprintln!("[appwall] 启动：原生拖放监听已注册");
            start_drag_drop(app.handle());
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Space;

    fn hit(id: &str, path: &str, name: &str) -> ScanHit {
        ScanHit {
            id: id.into(), name: name.into(), path: path.into(), version: "1.0".into(),
            exec: path.into(), kind: kind::AppKind::Desktop, size: "1 MB".into(),
            icon: String::new(), category: "工具".into(),
            categories: vec!["工具".into()], desc: String::new(), color: String::new(), used_at: 0,
        }
    }

    #[test]
    fn drop_enrich_keeps_id_and_space_membership() {
        let mut wall = Wall::empty();
        wall.apps.push(App {
            id: "orig-lnk-id".into(), name: "Neat Download Manager.lnk".into(),
            icon: "🧰".into(), category: "工具".into(), categories: vec!["工具".into()],
            desc: String::new(), path: "C:/Desktop/Neat Download Manager.lnk".into(),
            version: String::new(), exec: String::new(), kind: kind::AppKind::Desktop,
            color: "#fff".into(), last_used: String::new(), days: 0,
            size: String::new(), used_at: 0,
        });
        wall.spaces.push(Space {
            id: "network".into(), name: "网络".into(), color: "#fff".into(),
            items: Some(vec!["orig-lnk-id".into()]),
        });

        // 后台补全拿到解析后的 exe 路径与真实图标，但 id 换成了 exe 的 id。
        let full = hit("exe-id", "C:/Program Files/Neat/Neat.exe", "Neat Download Manager");
        let changed = apply_enriched(&mut wall, vec![("orig-lnk-id".into(), full, Some("data:image/png;base64,AA".into()))]);
        assert!(changed);

        let entry = wall.apps.iter().find(|a| a.id == "orig-lnk-id").expect("id 必须保留");
        assert_eq!(entry.name, "Neat Download Manager");
        assert_eq!(entry.path, "C:/Program Files/Neat/Neat.exe");
        assert_eq!(entry.icon, "data:image/png;base64,AA");
        assert_eq!(entry.version, "1.0");

        // normalize 后空间引用仍然有效，卡片没被当成悬空引用清掉。
        wall.normalize(1_700_000_000);
        let space = wall.spaces.iter().find(|s| s.id == "network").unwrap();
        assert!(space.items.as_ref().unwrap().contains(&"orig-lnk-id".to_string()));
        assert!(wall.apps.iter().any(|a| a.id == "orig-lnk-id"));
    }
}
