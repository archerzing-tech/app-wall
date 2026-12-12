//! 吸顶隐藏：窗口被拖到屏幕顶边时收起，在原位置留一条细边；光标回到这条边上再滑出。
//!
//! 窗口操作全部留在 Rust，前端不需要任何窗口权限。判定逻辑抽成纯函数，便于在没有
//! 真实窗口的机器上单测。收起和展开都用短动画，位置锚定在收起前的那个点：
//! 收起时记下窗口 x / 宽度 / 顶端，展开时原样滑回，不会跳到屏幕中间。

use crate::store;
use serde::Serialize;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow};

/// 窗口顶端离所在显示器顶端多近才收起（逻辑像素，运行时按缩放换算）。
pub const SNAP_DISTANCE: i32 = 32;
/// 收起后留在屏幕顶端的细边高度（逻辑像素），也是「它藏在这」的视觉提示。
pub const STRIP_HEIGHT: i32 = 4;
/// 光标进入屏幕顶端这个高度、且落在窗口原来的横向范围内，就算「靠近那个点」。
pub const TRIGGER_HEIGHT: i32 = 14;
/// 离开顶部这么远之后，才允许下一次自动收起，避免展开后立刻又被吸走（逻辑像素）。
pub const REARM_DISTANCE: i32 = 140;
/// 位置 / 光标轮询间隔。
pub const POLL_MS: u64 = 80;
/// 贴顶后停留这么久才收起：拖动时从顶部划过不会被瞬间吸走。
pub const DWELL_MS: u64 = 260;
/// 展开后光标离开窗口，宽限这么久再滑回顶部，避免贴着边缘抖。
pub const LEAVE_GRACE_MS: u64 = 320;

const SLIDE_STEPS: i32 = 9;
const SLIDE_STEP_MS: u64 = 11;
/// 光标离开窗口的判定容差（物理像素）：压在边框上不算离开。
const LEAVE_MARGIN: f64 = 8.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapStatus {
    pub enabled: bool,
    pub hidden: bool,
}

/// 收起前的位置。展开时原样滑回，保证「从哪个点收进去，就从哪个点滑出来」。
#[derive(Debug, Clone, Copy)]
struct Anchor {
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    monitor_top: i32,
}

#[derive(Debug)]
pub struct SnapState {
    pub enabled: bool,
    pub hidden: bool,
    /// 贴顶收起是否就绪；离开顶部足够远后重新就绪。
    pub armed: bool,
    /// 收起后光标是否已经离开触发边；没离开前不展开，防止收起瞬间又弹出来。
    pub reveal_armed: bool,
    /// 当前这扇窗是「悬停展开」状态：光标离开窗口就滑回顶部。
    pub peek: bool,
    anchor: Option<Anchor>,
}

impl SnapState {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            hidden: false,
            armed: true,
            reveal_armed: false,
            peek: false,
            anchor: None,
        }
    }

    fn status(&self) -> SnapStatus {
        SnapStatus {
            enabled: self.enabled,
            hidden: self.hidden,
        }
    }
}

/// 逻辑像素按显示器缩放换算成物理像素，至少 1 px。
pub fn physical(logical: i32, scale: f64) -> i32 {
    ((logical as f64 * scale).round() as i32).max(1)
}

/// 窗口顶端是否贴到了屏幕上边；最大化不算，否则一最大化就被吸走。
pub fn hide_zone(dy: i32, snap_distance: i32, maximized: bool) -> bool {
    !maximized && (0..=snap_distance).contains(&dy)
}

/// 收起后窗口的 y：整扇窗移出屏幕上方，只在显示器顶端留一条触发边。
pub fn tucked_y(monitor_y: i32, window_height: i32, strip: i32) -> i32 {
    monitor_y - window_height + strip.max(1)
}

/// 光标是否回到收起前的那个点：屏幕顶端 band 内，且横向仍在窗口原来的范围里。
pub fn on_strip(cursor_x: f64, cursor_y: f64, monitor_top: f64, band: f64, left: f64, right: f64) -> bool {
    cursor_x >= left && cursor_x <= right && cursor_y >= monitor_top - 2.0 && cursor_y <= monitor_top + band
}

/// 光标是否已经离开窗口（带 margin 容差）。
pub fn outside_window(
    cursor_x: f64,
    cursor_y: f64,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    margin: f64,
) -> bool {
    cursor_x < left - margin
        || cursor_x > right + margin
        || cursor_y < top - margin
        || cursor_y > bottom + margin
}

fn lock(state: &Mutex<SnapState>) -> MutexGuard<'_, SnapState> {
    state.lock().unwrap_or_else(|err| err.into_inner())
}

fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())
}

/// 逐步移动窗口，做出滑入 / 滑出的效果；中途失败也把终点补上。
fn slide_to(window: &WebviewWindow, from: PhysicalPosition<i32>, to: PhysicalPosition<i32>) {
    if from == to {
        return;
    }
    for step in 1..=SLIDE_STEPS {
        let x = from.x + (to.x - from.x) * step / SLIDE_STEPS;
        let y = from.y + (to.y - from.y) * step / SLIDE_STEPS;
        let _ = window.set_position(PhysicalPosition::new(x, y));
        std::thread::sleep(Duration::from_millis(SLIDE_STEP_MS));
    }
    let _ = window.set_position(to);
}

/// 收起。只有窗口真的贴着屏幕上边时才动作；返回是否真的收起了。
fn hide(window: &WebviewWindow, state: &mut SnapState) -> Result<bool, String> {
    if state.hidden || window.is_minimized().unwrap_or(false) {
        return Ok(false);
    }
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "拿不到当前显示器".to_string())?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let dy = pos.y - monitor.position().y;
    if !hide_zone(
        dy,
        physical(SNAP_DISTANCE, scale),
        window.is_maximized().unwrap_or(false),
    ) {
        return Ok(false);
    }
    let tucked = PhysicalPosition::new(
        pos.x,
        tucked_y(
            monitor.position().y,
            size.height as i32,
            physical(STRIP_HEIGHT, scale),
        ),
    );
    // 先记状态再动画：动画期间位置会经过顶部，别让其它逻辑以为它还正常显示着。
    state.hidden = true;
    state.armed = false;
    state.peek = false;
    state.reveal_armed = false;
    state.anchor = Some(Anchor {
        position: pos,
        size,
        monitor_top: monitor.position().y,
    });
    slide_to(window, pos, tucked);
    Ok(true)
}

/// 展开：滑回收起前的那个位置。
fn reveal(window: &WebviewWindow, state: &mut SnapState) -> Result<bool, String> {
    if !state.hidden {
        return Ok(false);
    }
    let current = window.outer_position().map_err(|e| e.to_string())?;
    let target = match state.anchor {
        Some(anchor) => anchor.position,
        None => {
            // 状态缺失时的兜底：横向留在原处，纵向放到屏幕顶部附近。
            let monitor = window
                .current_monitor()
                .map_err(|e| e.to_string())?
                .ok_or_else(|| "拿不到当前显示器".to_string())?;
            PhysicalPosition::new(current.x, monitor.position().y + 80)
        }
    };
    state.hidden = false;
    state.peek = true;
    state.reveal_armed = false;
    // 不重新武装：展开后若恰好停在顶部附近，不能被立刻再次吸走。
    state.armed = false;
    slide_to(window, current, target);
    Ok(true)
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
    let settings = store::update_settings(&app, |settings| settings.snap_to_top = enabled)?;
    let mut held = lock(&state);
    held.enabled = settings.snap_to_top;
    if !enabled {
        held.peek = false;
        held.reveal_armed = false;
        held.armed = true;
        if held.hidden {
            let _ = reveal(&main_window(&app)?, &mut held);
            held.peek = false;
        }
    }
    Ok(held.status())
}

/// 前端鼠标进入那条边时调用；返回是否真的展开了。
#[tauri::command]
pub fn snap_reveal(
    app: AppHandle,
    state: State<'_, Mutex<SnapState>>,
) -> Result<bool, String> {
    let mut held = lock(&state);
    if !held.hidden {
        return Ok(false);
    }
    reveal(&main_window(&app)?, &mut held)
}

/// 前端鼠标离开展开后的窗口时调用；只有仍在顶部附近才会收起。
#[tauri::command]
pub fn snap_hide(app: AppHandle, state: State<'_, Mutex<SnapState>>) -> Result<bool, String> {
    let mut held = lock(&state);
    if !held.enabled || held.hidden {
        return Ok(false);
    }
    hide(&main_window(&app)?, &mut held)
}

/// 后台轮询窗口位置和光标：贴顶收起、回到原位置展开、离开窗口再收起。
pub fn start_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let mut near_since: Option<Instant> = None;
        let mut away_since: Option<Instant> = None;
        loop {
            std::thread::sleep(Duration::from_millis(POLL_MS));
            let state = app.state::<Mutex<SnapState>>();
            let mut held = lock(&state);
            if !held.enabled {
                near_since = None;
                away_since = None;
                continue;
            }
            let Ok(window) = main_window(&app) else {
                continue;
            };
            if window.is_minimized().unwrap_or(false) {
                near_since = None;
                away_since = None;
                continue;
            }
            let scale = window.scale_factor().unwrap_or(1.0);

            if held.hidden {
                near_since = None;
                let Some(anchor) = held.anchor else { continue };
                let Ok(cursor) = window.cursor_position() else {
                    continue;
                };
                let band = physical(TRIGGER_HEIGHT, scale) as f64;
                let left = anchor.position.x as f64;
                let right = left + anchor.size.width as f64;
                if !on_strip(
                    cursor.x,
                    cursor.y,
                    anchor.monitor_top as f64,
                    band,
                    left,
                    right,
                ) {
                    // 光标已经离开那条边，下一次靠近才允许展开。
                    held.reveal_armed = true;
                    continue;
                }
                if !held.reveal_armed {
                    continue;
                }
                if let Err(err) = reveal(&window, &mut held) {
                    eprintln!("吸顶展开失败：{}", err);
                }
                away_since = None;
                continue;
            }

            let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) else {
                continue;
            };
            let Ok(Some(monitor)) = window.current_monitor() else {
                continue;
            };
            let maximized = window.is_maximized().unwrap_or(false);
            let dy = pos.y - monitor.position().y;
            let near = hide_zone(dy, physical(SNAP_DISTANCE, scale), maximized);
            if maximized || dy > physical(REARM_DISTANCE, scale) {
                held.armed = true;
                near_since = None;
            } else if near && held.armed {
                // 贴顶停留一小会儿再收：拖动时从顶部划过不会被瞬间吸走。
                let started = *near_since.get_or_insert_with(Instant::now);
                if started.elapsed() >= Duration::from_millis(DWELL_MS) {
                    near_since = None;
                    if matches!(hide(&window, &mut held), Ok(true)) {
                        away_since = None;
                        continue;
                    }
                }
            } else if !near {
                near_since = None;
            }

            // 悬停展开后光标离开窗口，滑回顶部。
            if held.peek {
                let Ok(cursor) = window.cursor_position() else {
                    continue;
                };
                let left = pos.x as f64;
                let right = (pos.x + size.width as i32) as f64;
                // 光标停在顶部触发边（窗口上方的那条带）也算还在窗口上：
                // 窗口收得比屏幕顶端低一点时，光标会悬在窗口上沿之外，不能因此就收起。
                let on_band = on_strip(
                    cursor.x,
                    cursor.y,
                    monitor.position().y as f64,
                    physical(TRIGGER_HEIGHT, scale) as f64,
                    left,
                    right,
                );
                let outside = !on_band
                    && outside_window(
                        cursor.x,
                        cursor.y,
                        left,
                        pos.y as f64,
                        right,
                        (pos.y + size.height as i32) as f64,
                        LEAVE_MARGIN,
                    );
                if !outside {
                    away_since = None;
                } else if away_since
                    .get_or_insert_with(Instant::now)
                    .elapsed()
                    >= Duration::from_millis(LEAVE_GRACE_MS)
                    && !matches!(hide(&window, &mut held), Ok(true))
                {
                    // 窗口已经被挪离顶部，就不再是悬停展开状态了。
                    held.peek = false;
                    away_since = None;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_snaps_when_flush_with_the_top() {
        assert!(hide_zone(0, 64, false));
        assert!(hide_zone(64, 64, false));
        assert!(!hide_zone(65, 64, false));
        // 最大化时顶端也在 0，但不能吸走。
        assert!(!hide_zone(0, 64, true));
        // 跑到屏幕上方（多显示器）不会触发。
        assert!(!hide_zone(-10, 64, false));
    }

    #[test]
    fn strip_is_anchored_to_the_original_x_range() {
        let band = 30.0;
        let left = 400.0;
        let right = 1600.0;
        assert!(on_strip(1000.0, 2.0, 0.0, band, left, right));
        assert!(on_strip(400.0, 0.0, 0.0, band, left, right));
        assert!(!on_strip(399.0, 2.0, 0.0, band, left, right));
        assert!(!on_strip(1601.0, 2.0, 0.0, band, left, right));
        assert!(!on_strip(1000.0, 40.0, 0.0, band, left, right));
        // 副屏在 y 为负时，按那块显示器自己的顶端算。
        assert!(on_strip(1000.0, -1080.0, -1080.0, band, left, right));
    }

    #[test]
    fn leaving_the_window_is_tolerant_near_edges() {
        let (l, t, r, b) = (100.0, 100.0, 900.0, 700.0);
        assert!(!outside_window(500.0, 400.0, l, t, r, b, 8.0));
        assert!(!outside_window(904.0, 400.0, l, t, r, b, 8.0));
        assert!(outside_window(920.0, 400.0, l, t, r, b, 8.0));
        assert!(outside_window(500.0, 720.0, l, t, r, b, 8.0));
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
