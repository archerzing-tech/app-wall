//! 吸顶隐藏：窗口被拖到屏幕顶部附近时收起，只留一条细边；鼠标靠近后展开。
//!
//! 窗口操作全部留在 Rust，前端不需要任何窗口权限。判定逻辑抽成纯函数，
//! 便于在没有真实窗口的机器上单测：阈值、回位防抖、收起后的 y 坐标。

use crate::store;
use serde::Serialize;
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Manager, PhysicalPosition, State, WebviewWindow};

/// 窗口顶端离所在显示器顶端多近就收起（逻辑像素，运行时按缩放换算）。
pub const SNAP_DISTANCE: i32 = 48;
/// 收起后留在屏幕顶端的触发条高度（逻辑像素）。鼠标进入这条就展开。
pub const STRIP_HEIGHT: i32 = 6;
/// 展开后必须先离开顶部这么远，才允许下一次自动收起，避免反复抖动（逻辑像素）。
pub const REARM_DISTANCE: i32 = 160;
/// 位置轮询间隔。
pub const POLL_MS: u64 = 120;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapStatus {
    pub enabled: bool,
    pub hidden: bool,
}

#[derive(Debug)]
pub struct SnapState {
    pub enabled: bool,
    pub hidden: bool,
    pub armed: bool,
    pub saved_position: Option<PhysicalPosition<i32>>,
}

impl SnapState {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            hidden: false,
            armed: true,
            saved_position: None,
        }
    }

    fn status(&self) -> SnapStatus {
        SnapStatus {
            enabled: self.enabled,
            hidden: self.hidden,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum WatchAction {
    None,
    Hide,
}

/// 逻辑像素按显示器缩放换算成物理像素，至少 1 px。
pub fn physical(logical: i32, scale: f64) -> i32 {
    ((logical as f64 * scale).round() as i32).max(1)
}

/// dy = 窗口顶端相对所在显示器顶端的距离（物理像素）。
/// 关闭、已收起、或离开顶部足够远时都不动作；armed 只在重新远离顶部后恢复。
pub fn watch_decision(
    dy: i32,
    armed: bool,
    hidden: bool,
    enabled: bool,
    snap_distance: i32,
    rearm_distance: i32,
) -> (WatchAction, bool) {
    if !enabled || hidden {
        return (WatchAction::None, armed);
    }
    if dy > rearm_distance {
        return (WatchAction::None, true);
    }
    if armed && (0..=snap_distance).contains(&dy) {
        return (WatchAction::Hide, false);
    }
    (WatchAction::None, armed)
}

/// 收起后窗口的 y：整扇窗移出屏幕上方，只在显示器顶端留一条触发边。
pub fn tucked_y(monitor_y: i32, window_height: i32, strip: i32) -> i32 {
    monitor_y - window_height + strip.max(1)
}

fn lock(state: &Mutex<SnapState>) -> MutexGuard<'_, SnapState> {
    state.lock().unwrap_or_else(|err| err.into_inner())
}

fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())
}

fn hide(window: &WebviewWindow, state: &mut SnapState) -> Result<(), String> {
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "拿不到当前显示器".to_string())?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let tucked = PhysicalPosition::new(
        pos.x,
        tucked_y(
            monitor.position().y,
            size.height as i32,
            physical(STRIP_HEIGHT, scale),
        ),
    );
    // set_position 成功才记状态：失败时窗口还在原位，不能让鼠标逻辑以为它藏起来了。
    window.set_position(tucked).map_err(|e| e.to_string())?;
    state.saved_position = Some(pos);
    state.hidden = true;
    state.armed = false;
    Ok(())
}

fn reveal(window: &WebviewWindow, state: &mut SnapState) -> Result<(), String> {
    let target = match state.saved_position.take() {
        Some(pos) => pos,
        None => {
            // 状态缺失时的兜底：放回当前显示器靠上一点的位置，而不是留在屏幕外。
            let monitor = window
                .current_monitor()
                .map_err(|e| e.to_string())?
                .ok_or_else(|| "拿不到当前显示器".to_string())?;
            let size = window.outer_size().map_err(|e| e.to_string())?;
            let origin = monitor.position();
            let screen = monitor.size();
            PhysicalPosition::new(
                origin.x + (screen.width as i32 - size.width as i32) / 2,
                origin.y + 80,
            )
        }
    };
    window.set_position(target).map_err(|e| e.to_string())?;
    state.hidden = false;
    // 不在这里重新武装：展开后若恰好停在顶部附近，不能被立刻再次吸走。
    Ok(())
}

#[tauri::command]
pub fn snap_state(state: State<'_, Mutex<SnapState>>) -> SnapStatus {
    lock(&state).status()
}

#[tauri::command]
pub fn set_snap_enabled(
    app: AppHandle,
    state: State<'_, Mutex<SnapState>>,
    enabled: bool,
) -> Result<SnapStatus, String> {
    store::save_settings(&app, &store::Settings {
        snap_to_top: enabled,
    })?;
    let mut held = lock(&state);
    held.enabled = enabled;
    if !enabled && held.hidden {
        let _ = reveal(&main_window(&app)?, &mut held);
    }
    Ok(held.status())
}

/// 鼠标进入触发条时调用；返回是否真的展开了，前端据此决定是否进入「离开再收起」状态。
#[tauri::command]
pub fn snap_reveal(
    app: AppHandle,
    state: State<'_, Mutex<SnapState>>,
) -> Result<bool, String> {
    let mut held = lock(&state);
    if !held.hidden {
        return Ok(false);
    }
    reveal(&main_window(&app)?, &mut held)?;
    Ok(true)
}

/// 展开后鼠标离开窗口时调用，把窗口重新收进顶部。
#[tauri::command]
pub fn snap_hide(app: AppHandle, state: State<'_, Mutex<SnapState>>) -> Result<bool, String> {
    let mut held = lock(&state);
    if !held.enabled || held.hidden {
        return Ok(false);
    }
    hide(&main_window(&app)?, &mut held)?;
    Ok(true)
}

/// 后台轮询窗口位置：用户用标题栏把窗口拖到顶部时自动收起。
pub fn start_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(POLL_MS));
        let state = app.state::<Mutex<SnapState>>();
        let mut held = lock(&state);
        if !held.enabled || held.hidden {
            continue;
        }
        let Ok(window) = main_window(&app) else {
            continue;
        };
        let Ok(pos) = window.outer_position() else {
            continue;
        };
        let Ok(Some(monitor)) = window.current_monitor() else {
            continue;
        };
        let scale = window.scale_factor().unwrap_or(1.0);
        let dy = pos.y - monitor.position().y;
        let (action, armed) = watch_decision(
            dy,
            held.armed,
            held.hidden,
            held.enabled,
            physical(SNAP_DISTANCE, scale),
            physical(REARM_DISTANCE, scale),
        );
        held.armed = armed;
        if action == WatchAction::Hide {
            if let Err(err) = hide(&window, &mut held) {
                eprintln!("吸顶收起失败：{}", err);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snaps_near_top_only_and_rearms_after_moving_away() {
        use WatchAction::{Hide, None as Idle};
        let decide = |dy, armed, hidden, enabled| watch_decision(dy, armed, hidden, enabled, 96, 320);
        assert_eq!(decide(400, true, false, true), (Idle, true));
        assert_eq!(decide(60, true, false, true), (Hide, false));
        // 已经不 armed：停在顶部也不会反复收起。
        assert_eq!(decide(60, false, false, true), (Idle, false));
        // 离开顶部后才重新武装。
        assert_eq!(decide(400, false, false, true), (Idle, true));
        assert_eq!(decide(60, true, false, false), (Idle, true));
        assert_eq!(decide(10, true, true, true), (Idle, true));
        assert_eq!(decide(-5, true, false, true), (Idle, true));
    }

    #[test]
    fn thresholds_scale_with_the_monitor() {
        assert_eq!(physical(6, 2.0), 12);
        assert_eq!(physical(6, 1.0), 6);
        assert_eq!(physical(1, 0.5), 1);
    }

    #[test]
    fn tucked_y_leaves_exactly_one_strip() {
        assert_eq!(tucked_y(0, 860, 12), -848);
        assert_eq!(tucked_y(-1080, 900, 12), -1968);
    }
}
