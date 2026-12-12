//! 系统交互：启动应用、在文件管理器中显示、读取真实最近使用时间。

use crate::kind::AppKind;
use std::process::Command;

#[cfg(target_os = "windows")]
#[link(name = "shell32")]
extern "system" {
    #[link_name = "ShellExecuteW"]
    fn shell_execute_w(
        hwnd: *mut std::ffi::c_void,
        operation: *const u16,
        file: *const u16,
        parameters: *const u16,
        directory: *const u16,
        show_cmd: i32,
    ) -> *mut std::ffi::c_void;
}

#[cfg(target_os = "windows")]
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 快捷方式 / URL 链接要用 ShellExecute 打开：CreateProcess 不认 .lnk。
#[cfg(target_os = "windows")]
fn shell_open(target: &str) -> Result<(), String> {
    let operation = wide("open");
    let file = wide(target);
    // ShellExecute 的返回值 > 32 表示成功，否则是错误码。
    let result = unsafe {
        shell_execute_w(
            std::ptr::null_mut(),
            operation.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1, // SW_SHOWNORMAL
        )
    };
    if result as usize > 32 {
        Ok(())
    } else {
        Err(format!("系统拒绝打开快捷方式「{}」", target))
    }
}

pub fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 按类型启动：桌面应用正常打开；CLI 工具在终端窗口里运行，能看到输出。
pub fn launch(app_path: &str, exec: &str, fallback_name: &str, kind: AppKind) -> Result<(), String> {
    match kind {
        AppKind::Desktop => launch_desktop(app_path, exec, fallback_name),
        AppKind::Cli => launch_cli(app_path, exec, fallback_name),
    }
}

/// 桌面应用：macOS 走 `open`，让它以正常的前台应用身份起来，
/// 而不是从我们的进程里 fork 一个孤儿子进程。
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
fn launch_desktop(app_path: &str, exec: &str, fallback_name: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let target = if !app_path.is_empty() && app_path.ends_with(".app") {
            app_path
        } else if !exec.is_empty() {
            exec
        } else {
            app_path
        };
        if target.is_empty() {
            return Err(format!("没有找到「{}」的可执行文件", fallback_name));
        }
        run(&["open", target])
    }
    #[cfg(target_os = "windows")]
    {
        let target = if !exec.is_empty() { exec } else { app_path };
        let lower = target.to_ascii_lowercase();
        if lower.ends_with(".lnk") || lower.ends_with(".url") {
            return shell_open(target);
        }
        Command::new(target)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("启动失败：{}", e))
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let target = if !exec.is_empty() { exec } else { app_path };
        Command::new(target)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("启动失败：{}", e))
    }
}

#[cfg(target_os = "macos")]
fn escape_applescript(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

/// 命令行工具：开一个终端窗口执行，而不是在后台静默 spawn（那样用户以为没反应）。
fn launch_cli(app_path: &str, exec: &str, fallback_name: &str) -> Result<(), String> {
    let target = if !exec.is_empty() { exec } else { app_path };
    if target.is_empty() {
        return Err(format!("没有找到「{}」的可执行文件", fallback_name));
    }
    #[cfg(target_os = "macos")]
    {
        // 路径用单引号包住，空格和引号都要在 shell 层转义；AppleScript 字符串再转义一层。
        let shell_command = format!("'{}'", target.replace('\'', "'\\''"));
        let script = format!(
            "tell application \"Terminal\" to do script \"{}\"",
            escape_applescript(&shell_command)
        );
        run(&["osascript", "-e", &script, "-e", "tell application \"Terminal\" to activate"])
    }
    #[cfg(target_os = "windows")]
    {
        if target.to_ascii_lowercase().ends_with(".ps1") {
            let command = format!("& '{}'", target.replace('\'', "''"));
            Command::new("powershell")
                .args(["-NoExit", "-Command", &command])
                .spawn()
                .map(|_| ())
                .map_err(|e| format!("打开终端失败：{}", e))
        } else {
            Command::new("cmd")
                .args(["/K", &format!("\"{}\"", target)])
                .spawn()
                .map(|_| ())
                .map_err(|e| format!("打开终端失败：{}", e))
        }
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        for terminal in ["x-terminal-emulator", "gnome-terminal", "konsole", "xfce4-terminal"] {
            let flag = if terminal == "gnome-terminal" { "--" } else { "-e" };
            if Command::new(terminal).arg(flag).arg(target).spawn().is_ok() {
                return Ok(());
            }
        }
        Err("找不到可用的终端模拟器".to_string())
    }
}

/// 在文件管理器中显示并选中该文件。目录则直接打开。
pub fn reveal(path: &str) -> Result<(), String> {
    if path.is_empty() {
        return Err("没有可显示的路径".into());
    }
    #[cfg(target_os = "macos")]
    {
        run(&["open", "-R", path])
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(format!("/select,{}", path))
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("打开文件管理器失败：{}", e))
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        run(&["xdg-open", path])
    }
}

#[cfg(target_os = "macos")]
fn run(args: &[&str]) -> Result<(), String> {
    let status = Command::new(args[0])
        .args(&args[1..])
        .status()
        .map_err(|e| format!("调用 {} 失败：{}", args[0], e))?;
    if status.success() {
        Ok(())
    } else {
        Err("系统拒绝了这次操作".to_string())
    }
}

/// macOS 的真实最近使用时间来自 Spotlight 元数据（kMDItemLastUsedDate）。
/// 这是本机能拿到的最接近「真的用过」的记录，比写死的演示值有意义。
#[cfg(target_os = "macos")]
pub fn spotlight_usage(path: &str) -> (Option<i64>, Option<u64>) {
    let output = Command::new("/usr/bin/mdls")
        .args([
            "-name",
            "kMDItemLastUsedDate",
            "-name",
            "kMDItemFSSize",
            path,
        ])
        .output();
    let Ok(output) = output else {
        return (None, None);
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let mut used = None;
    let mut size = None;
    for line in text.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("kMDItemLastUsedDate") {
            let value = rest.trim_start_matches([' ', '=', '\t']);
            used = parse_spotlight_date(value);
        }
        if let Some(rest) = line.strip_prefix("kMDItemFSSize") {
            let value = rest.trim_start_matches([' ', '=', '\t']);
            size = value.parse::<u64>().ok();
        }
    }
    (used, size)
}

#[cfg(not(target_os = "macos"))]
pub fn spotlight_usage(_path: &str) -> (Option<i64>, Option<u64>) {
    (None, None)
}

/// 解析 `2026-11-07 12:54:04 +0000`（mdls 会附带显式时区偏移）。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_spotlight_date(value: &str) -> Option<i64> {
    let mut parts = value.split_whitespace();
    let date = parts.next()?;
    let time = parts.next()?;
    // 第三段是可选的 ±HHMM：它表示第一、二段所用的时区，不能直接丢掉，
    // 否则机器不在 UTC 时「上次使用」会整体错开一个时区。
    let offset = parts.next().map(parse_offset_secs).unwrap_or(0);
    let mut d = date.split('-');
    let year: i64 = d.next()?.parse().ok()?;
    let month: i64 = d.next()?.parse().ok()?;
    let day: i64 = d.next()?.parse().ok()?;
    let mut t = time.split(':');
    let hour: i64 = t.next()?.parse().ok()?;
    let minute: i64 = t.next()?.parse().ok()?;
    let second: i64 = t.next()?.parse().ok()?;
    Some(days_from_civil(year, month, day) * 86_400 + hour * 3_600 + minute * 60 + second - offset)
}

/// `+0800` → 28800 秒；`-0500` → -18000。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_offset_secs(token: &str) -> i64 {
    let bytes = token.as_bytes();
    if bytes.len() != 5 || (bytes[0] != b'+' && bytes[0] != b'-') {
        return 0;
    }
    let digits = &token[1..];
    let Ok(minutes) = digits.parse::<i64>() else {
        return 0;
    };
    let seconds = (minutes / 100) * 3_600 + (minutes % 100) * 60;
    if bytes[0] == b'-' {
        -seconds
    } else {
        seconds
    }
}

/// Howard Hinnant 的 days_from_civil：不引入日期库也能算 Unix 日。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_spotlight_date() {
        // 2026-11-07T12:54:04Z
        assert_eq!(
            parse_spotlight_date("2026-11-07 12:54:04 +0000"),
            Some(1_794_056_044)
        );
        // 同一时刻用东八区表示，必须算出同一个时间戳
        assert_eq!(
            parse_spotlight_date("2026-11-07 20:54:04 +0800"),
            Some(1_794_056_044)
        );
        assert_eq!(parse_spotlight_date("(null)"), None);
    }

    #[test]
    fn offset_tokens_are_signed() {
        assert_eq!(parse_offset_secs("+0800"), 28_800);
        assert_eq!(parse_offset_secs("-0530"), -19_800);
        assert_eq!(parse_offset_secs("nope"), 0);
    }
}
