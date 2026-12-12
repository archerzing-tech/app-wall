//! 系统图标提取（规格 §7.3：原型用 emoji 占位，正式实现必须换成真实图标）。
//!
//! macOS 的应用图标在 `.app/Contents/Resources/*.icns` 里，WebView 不能直接显示
//! icns，所以统一用系统自带的 `sips` 转成 80px PNG，再以 DataURL 存进模型。
//! 转换结果按安装路径散列缓存到磁盘，重复扫描不再调 sips。

use base64::Engine;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
/// 不让 PowerShell 从 GUI 进程里闪出控制台窗口。
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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

/// 应用版本号：macOS 读 Info.plist 的短版本号，Windows 读 exe / 快捷方式的文件版本。
/// 读不到就返回 None——卡片上不显示版本，而不是编一个。
pub fn bundle_version(app_path: &Path) -> Option<String> {
    if let Some(version) = plist_version(app_path) {
        return Some(version);
    }
    #[cfg(target_os = "windows")]
    {
        return windows_version(app_path);
    }
    #[allow(unreachable_code)]
    None
}

fn plist_version(app_path: &Path) -> Option<String> {
    let info = app_path.join("Contents/Info.plist");
    if !info.is_file() {
        return None;
    }
    let value = plist::Value::from_file(&info).ok()?;
    let dict = value.as_dictionary()?;
    for key in ["CFBundleShortVersionString", "CFBundleVersion"] {
        if let Some(text) = dict.get(key).and_then(|value| value.as_string()) {
            let text = text.trim();
            if !text.is_empty() {
                return Some(text.to_string());
            }
        }
    }
    None
}

/// Windows：文件属性里的版本号（ProductVersion 优先，没有再用 FileVersion）。
/// 只对 exe / 快捷方式跑 PowerShell，命令行工具直接放弃。
#[cfg(target_os = "windows")]
fn windows_version(path: &Path) -> Option<String> {
    let ext = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "exe" && ext != "lnk" {
        return None;
    }
    let script = format!(
        "$v = (Get-Item -LiteralPath {}).VersionInfo; \
         if ($v.ProductVersion) {{ $v.ProductVersion }} elseif ($v.FileVersion) {{ $v.FileVersion }}",
        ps_quote(&path.to_string_lossy())
    );
    let output = Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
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

#[cfg(target_os = "windows")]
fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

#[cfg(target_os = "windows")]
fn encoded_command(script: &str) -> String {
    let wide: Vec<u8> = script.encode_utf16().flat_map(|unit| unit.to_le_bytes()).collect();
    base64::engine::general_purpose::STANDARD.encode(wide)
}

/// Windows：直接从 .exe / .lnk 取系统图标，转成 PNG 缓存。
/// 用 PowerShell + .NET 自带 System.Drawing，不引入额外的 Rust 图形依赖。
#[cfg(target_os = "windows")]
fn extract_windows_icon(app_path: &Path, out: &Path) -> Option<()> {
    let path = ps_quote(&app_path.to_string_lossy());
    let output = ps_quote(&out.to_string_lossy());
    let script = r#"
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ShellIconHelper {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct SHFILEINFO {
    public IntPtr hIcon; public int iIcon; public uint dwAttributes;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string szDisplayName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=80)] public string szTypeName;
  }
  [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
  public static extern IntPtr SHGetFileInfo(string path, uint attrs, out SHFILEINFO info, uint size, uint flags);
  [DllImport("user32.dll")]
  public static extern bool DestroyIcon(IntPtr icon);
}
'@
$target = __PATH__
$ext = [IO.Path]::GetExtension($target).ToLowerInvariant()
if ($ext -eq '.lnk') {
  $sh = New-Object -ComObject WScript.Shell
  $sc = $sh.CreateShortcut($target)
  $loc = $sc.IconLocation
  if (-not [string]::IsNullOrEmpty($loc)) {
    $parts = $loc -split ','
    if (Test-Path $parts[0]) { $target = $parts[0] }
  } elseif (-not [string]::IsNullOrEmpty($sc.TargetPath)) {
    $target = $sc.TargetPath
  }
} elseif ($ext -eq '.url') {
  $line = Get-Content $target | Where-Object { $_ -match '^IconFile=(.+)$' } | Select-Object -First 1
  if ($line) {
    $candidate = $line.Substring(9).Trim()
    if (Test-Path $candidate) { $target = $candidate }
  }
}
if (-not (Test-Path $target)) { exit 1 }
$info = New-Object ShellIconHelper+SHFILEINFO
$size = [Runtime.InteropServices.Marshal]::SizeOf($info)
# SHGFI_ICON(0x100) | SHGFI_LARGEICON(0x0)
$result = [ShellIconHelper]::SHGetFileInfo($target, 0, [ref]$info, $size, 0x100)
if ($result -eq [IntPtr]::Zero -or $info.hIcon -eq [IntPtr]::Zero) { exit 1 }
$icon = [System.Drawing.Icon]::FromHandle($info.hIcon)
$bitmap = $icon.ToBitmap()
$bitmap.Save(__OUT__, [System.Drawing.Imaging.ImageFormat]::Png)
[ShellIconHelper]::DestroyIcon($info.hIcon)
"#.replace("__PATH__", &path).replace("__OUT__", &output);
    let status = Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
            &encoded_command(&script),
        ])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .ok()?;
    if status.success() && out.is_file() {
        Some(())
    } else {
        None
    }
}

/// 提取失败也记一笔，免得每次启动都重试（还会反复弹 PowerShell）。
fn mark_failed(cache_dir: &Path, key: &str) {
    let _ = std::fs::write(cache_dir.join(format!("{}.failed", key)), b"1");
}

/// 返回图标 DataURL；失败返回 None，调用方用 emoji 兜底。
pub fn icon_data_url(app_path: &Path, cache_dir: &Path, key: &str) -> Option<String> {
    // v2：图标提取实现变了，旧缓存（16px / 通用快捷方式图标）不再复用。
    let cached = cache_dir.join(format!("{}.v2.png", key));
    if cached.is_file() {
        return png_to_data_url(&cached);
    }
    // 上次已经确认取不到图标，不再重复尝试。
    if cache_dir.join(format!("{}.failed", key)).is_file() {
        return None;
    }
    std::fs::create_dir_all(cache_dir).ok()?;

    #[cfg(target_os = "macos")]
    {
        let icns = icns_path(app_path)?;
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
            mark_failed(cache_dir, key);
            return None;
        }
    }

    #[cfg(target_os = "windows")]
    {
        if extract_windows_icon(app_path, &cached).is_none() {
            mark_failed(cache_dir, key);
            return None;
        }
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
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
