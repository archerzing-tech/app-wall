//! 应用类型判定：桌面应用 / 命令行应用。
//!
//! 判定以文件内容为准，而不是只看扩展名：`.app` 包和 `.desktop`/`.lnk`
//! 快捷方式是桌面应用；`#!` 脚本、Mach-O / ELF、控制台 PE 是命令行应用；
//! 图形界面的 PE（subsystem = GUI）仍是桌面应用。

use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Read;
use std::path::Path;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AppKind {
    #[default]
    Desktop,
    Cli,
}

/// 设置项：墙上显示哪一类应用。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AppKindFilter {
    Desktop,
    Cli,
    #[default]
    All,
}

impl AppKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Desktop => "desktop",
            Self::Cli => "cli",
        }
    }
}

fn read_head(path: &Path, len: usize) -> Vec<u8> {
    let mut buf = vec![0u8; len];
    let Ok(mut file) = File::open(path) else {
        return Vec::new();
    };
    let n = file.read(&mut buf).unwrap_or(0);
    buf.truncate(n);
    buf
}

/// `.app` 包本身是目录；快捷方式 / desktop entry 指向的是桌面应用。
fn is_desktop_shell(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    if path.is_dir() {
        return ext.eq_ignore_ascii_case("app");
    }
    matches!(ext.to_ascii_lowercase().as_str(), "desktop" | "lnk" | "url")
}

fn is_script_file(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "sh" | "bash" | "zsh" | "fish" | "py" | "rb" | "pl" | "js" | "ts" | "php" | "lua"
            | "cmd" | "bat" | "ps1"
    )
}

fn is_macho(head: &[u8]) -> bool {
    if head.len() < 4 {
        return false;
    }
    let magic = &head[..4];
    matches!(
        magic,
        b"\xfe\xed\xfa\xce"
            | b"\xfe\xed\xfa\xcf"
            | b"\xce\xfa\xed\xfe"
            | b"\xcf\xfa\xed\xfe"
            | b"\xca\xfe\xba\xbe"
            | b"\xbe\xba\xfe\xca"
    )
}

/// PE 可选头里的 Subsystem：2 = GUI（桌面），3 = CUI（命令行）。
fn pe_subsystem(path: &Path) -> Option<u16> {
    let head = read_head(path, 4096);
    if head.len() < 64 || &head[..2] != b"MZ" {
        return None;
    }
    let pe = u32::from_le_bytes(head[0x3c..0x40].try_into().ok()?) as usize;
    if pe.checked_add(24 + 70)? > head.len() || &head[pe..pe + 4] != b"PE\0\0" {
        return None;
    }
    // PE signature(4) + COFF header(20) = optional header 起点。
    let optional = pe + 24;
    let subsystem = optional + 68;
    Some(u16::from_le_bytes([head[subsystem], head[subsystem + 1]]))
}

/// 可执行的普通文件：Unix 看执行位，Windows 看可执行文件 / 脚本扩展名，
/// 另外带 shebang 的脚本也算（哪怕没有执行位，终端也能显式跑它）。
pub fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(path) {
            if meta.permissions().mode() & 0o111 != 0 {
                return true;
            }
        }
    }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    if matches!(
        ext.to_ascii_lowercase().as_str(),
        "exe" | "com" | "cmd" | "bat" | "ps1"
    ) {
        return true;
    }
    read_head(path, 2).starts_with(b"#!")
}

/// 自带卸载程序不是「应用」：它是应用的一部分，不该成为墙上的卡片。
/// 覆盖 macOS 的「卸载 X.app」「X Uninstaller.app」、Windows 的
/// `unins000.exe` / `uninstall.exe`，以及名字里带中文「卸载」的条目。
/// 放在纯判定层，扫描入口与已入库数据的 normalize 共用同一把尺子。
/// 按名字或路径字符串判断是否为卸载程序（卡片数据里名字和路径可能不一致，
/// 例如名字叫「Uninstall CompressO」但路径是 .lnk，两个都要查）。
pub fn is_uninstaller_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    if lower.is_empty() {
        return false;
    }
    const MARKS: &[&str] = &["uninstall", "unins", "卸载"];
    MARKS.iter().any(|mark| lower.contains(mark))
}

pub fn is_uninstaller(path: &Path) -> bool {
    let name = path
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("");
    is_uninstaller_name(name)
}

/// 类型判定。调用方只传应用候选路径（`.app` 包、可执行文件或快捷方式）。
pub fn detect(path: &Path) -> AppKind {
    if is_desktop_shell(path) {
        return AppKind::Desktop;
    }
    let head = read_head(path, 16);
    if head.starts_with(b"#!") || head.starts_with(b"\x7fELF") || is_macho(&head) {
        return AppKind::Cli;
    }
    if head.starts_with(b"MZ") {
        // 看不出子系统时按桌面处理，避免把普通 .exe 误标成 CLI。
        return match pe_subsystem(path) {
            Some(subsystem) if subsystem != 2 && subsystem != 0 => AppKind::Cli,
            _ => AppKind::Desktop,
        };
    }
    if is_script_file(path) || is_executable_file(path) {
        return AppKind::Cli;
    }
    AppKind::Desktop
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("wall2-kind-{}-{}", tag, std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn fake_pe(path: &Path, subsystem: u16) {
        let mut bytes = vec![0u8; 256];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[0x3c..0x40].copy_from_slice(&64u32.to_le_bytes());
        bytes[64..68].copy_from_slice(b"PE\0\0");
        bytes[88..90].copy_from_slice(&0x10bu16.to_le_bytes());
        bytes[156..158].copy_from_slice(&subsystem.to_le_bytes());
        std::fs::write(path, bytes).unwrap();
    }

    #[test]
    fn shebang_and_binary_headers_mean_cli() {
        let dir = temp_dir("headers");
        let script = dir.join("tool");
        std::fs::write(&script, b"#!/bin/sh\necho hi\n").unwrap();
        assert_eq!(detect(&script), AppKind::Cli);

        let elf = dir.join("elf");
        std::fs::write(&elf, b"\x7fELF\x02\x01\x01\0").unwrap();
        assert_eq!(detect(&elf), AppKind::Cli);

        let macho = dir.join("macho");
        std::fs::write(&macho, b"\xcf\xfa\xed\xfe\x07\0\0\0").unwrap();
        assert_eq!(detect(&macho), AppKind::Cli);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn pe_subsystem_separates_gui_and_console() {
        let dir = temp_dir("pe");
        let gui = dir.join("gui.exe");
        let cui = dir.join("cui.exe");
        fake_pe(&gui, 2);
        fake_pe(&cui, 3);
        assert_eq!(detect(&gui), AppKind::Desktop);
        assert_eq!(detect(&cui), AppKind::Cli);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn shells_are_desktop_and_unknown_is_desktop() {
        let dir = temp_dir("shells");
        let bundle = dir.join("Demo.app");
        std::fs::create_dir_all(&bundle).unwrap();
        assert_eq!(detect(&bundle), AppKind::Desktop);

        let desktop = dir.join("demo.desktop");
        std::fs::write(&desktop, b"[Desktop Entry]\n").unwrap();
        assert_eq!(detect(&desktop), AppKind::Desktop);

        let unknown = dir.join("notes.txt");
        std::fs::write(&unknown, b"plain text").unwrap();
        assert_eq!(detect(&unknown), AppKind::Desktop);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn kind_serializes_as_plain_strings() {
        assert_eq!(AppKind::Cli.as_str(), "cli");
        assert_eq!(AppKind::Desktop.as_str(), "desktop");
    }
}
