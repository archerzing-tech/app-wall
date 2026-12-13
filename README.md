# 应用墙 · App Wall

[![CI](https://github.com/archerzing-tech/app-wall/actions/workflows/ci.yml/badge.svg)](https://github.com/archerzing-tech/app-wall/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/archerzing-tech/app-wall)](https://github.com/archerzing-tech/app-wall/releases/latest)

> 装过的应用，过一段时间就忘了是干什么的。
> 每张卡片上永远有一句人话的用途说明和安装位置；应用可以自由组合成自己的「空间」；整个文件夹一次扫描导入。

![应用墙 · 网格视图](docs/screenshots/01-grid.jpg)

macOS / Windows 桌面应用 · Tauri 2（Rust 外壳）+ 原生 JS 前端（无框架、无构建、无 npm 依赖）。
体积约 5 MB，内存占用是 Electron 方案的零头。

## 它解决什么

- **忘了装来干嘛**：卡片上永远有一句自己写的用途说明，空着时明确提示「还没有写用途说明」。
- **系统分类不合用**：自己建「工作台」「设计稿」「影音」这类空间，一个应用可以同时在多个空间里。
- **懒得一个个加**：扫描 `/Applications` 或任意目录，勾选批量导入，图标、大小、最近使用时间都是真的。
- **很久没碰的应用藏在角落**：智能分组按真实使用记录分出「最近在用 / 很久没用 / 忘了是啥」。

## 截图

| 列表视图 | 详情与描述编辑 |
| --- | --- |
| ![列表视图](docs/screenshots/02-list.jpg) | ![详情](docs/screenshots/03-detail.jpg) |

| 卡片内联编辑 | 空间 + 智能分组交集 |
| --- | --- |
| ![内联编辑](docs/screenshots/04-inline-edit.jpg) | ![空间过滤](docs/screenshots/05-space-filter.jpg) |

| 整理模式（点右上角 ✕ 从空间移除） | 右键菜单：加入空间 / 编辑说明 |
| --- | --- |
| ![整理模式](docs/screenshots/06-organize.jpg) | ![右键菜单](docs/screenshots/07-context-menu.jpg) |

| 扫描文件夹导入 | 浅色主题 |
| --- | --- |
| ![扫描](docs/screenshots/08-scan.jpg) | ![浅色主题](docs/screenshots/09-light.jpg) |

空状态会直接给一个「扫描本机应用目录」的入口，不用先看文档：

![空状态](docs/screenshots/10-empty.jpg)

## 功能

- **卡片**：emoji / 真实 `.app` 图标、分类与类型角标（桌面 / CLI）、名称与版本号、两行用途说明、安装路径。悬停出现 ✎ 就地编辑；单击看详情，**双击直接打开**（CLI 会在终端窗口里运行）。
- **描述编辑**三个入口（卡片 ✎、详情弹层、右键「编辑用途说明」），上限 120 字，`Enter` 保存、`Shift+Enter` 换行、`Esc` 取消、失焦保存。导入时不会让说明空着：常见应用直接给一句固定介绍，其余按分类写一句草稿，随时可改。
- **版本号**：macOS 读 `.app` 的 `Info.plist`，Windows 读 `.exe` / 快捷方式的文件版本；读不到就不显示，不编一个。老卡片启动时会自动补一次。
- **空间**：自建空间、右键加入 / 移除；「全部应用」是虚拟空间，不能移除成员。
- **拖拽**：任何空间里都能拖着卡片排序（「全部应用」按墙上的顺序）；把卡片拖到另一张卡片的**中间**松手，会新建一个空间并把两张卡片收进去，像手机桌面把图标拖到一起成文件夹。拖到卡片上 / 下边缘则是插到前面 / 后面。
- **智能分组**：`≤7 天` 最近在用、`20–60 天` 很久没用、`>60 天` 忘了是啥；与空间、搜索都是交集关系，再点一次取消。
- **搜索**：匹配名称 / 用途 / 路径 / 分类，命中片段高亮，`⌘K` 聚焦、`Esc` 清空。
- **扫描导入**：手填路径或系统目录选择器，列出候选（图标 / 路径 / 占用 / 类型 / 版本），已在墙上的标灰且默认不勾选。默认扫描同时覆盖桌面应用目录和常见 CLI `bin` 目录。应用自带的卸载程序（`卸载 App.app`、`uninstall.exe`、`unins000.exe` …）会被自动跳过，不会成为卡片。
- **拖放导入**：把 `.app`、应用可执行文件、Windows 快捷方式（`.lnk` / `.url`）、 Finder alias / 符号链接或整个文件夹拖进主区，松开即成为卡片；已有同名 / 同路径的会跳过。
- **移除卡片**：整理模式右上角 ✕ 或右键「从墙上移除」只会把记录从 `apps.json` 去掉，**不会删除系统里的应用或文件**。在自定义空间里则是「移出空间」，卡片还在墙上。整理模式下点卡片即勾选，底部「全选」可一次选完当前视图（也支持 `⌘/Ctrl + A`），再点「删除选中」一次性从墙上删掉；底栏常驻「清空全部」按钮（不必先进整理模式）：点第一次显示「确认清空 N 个？」（N 为墙上真实总数），4 秒内再点一次才执行；超时不点自动取消确认态。这些都只清墙上的记录、不动系统文件，设置里不放这类破坏性入口。
- **详情弹层**：查看安装位置与可执行文件路径，一键打开应用 / 在访达中显示。
- **底栏版本**：底部状态栏常驻显示应用版本（`vX.Y.Z`），与设置页「应用版本」同源，都读后端探针返回的 Cargo 版本，不在前端硬编码。
- **深浅双主题**，跟随系统。
- **中英双语**：默认跟随系统语言，设置里可切中文 / English；应用名和自建空间名保持原样，不翻译用户数据。
- **吸顶隐藏默认开启**：拖到屏幕顶部自动收起，鼠标靠近再展开；设置里可关。
- **应用类型过滤**：设置里选「桌面应用 / 命令行 / 两者都要」，全局生效——空间、智能分组、搜索和侧栏统计都只算看得见的类型；卡片数据仍留在墙上，切换设置即可恢复。CLI 是按文件头判定的（`#!`、Mach-O / ELF、控制台 PE），偏好存在 `settings.json`。
- **吸顶隐藏**：窗口拖到屏幕顶部附近就自动收起，只在屏幕顶端留一条细边；鼠标移到顶部即展开，移开后再收起。默认开启，设置里可关闭（偏好存在 `settings.json`）。

## 安装

从 [Releases](https://github.com/archerzing-tech/app-wall/releases) 下载对应平台的安装包：

- **macOS**：`应用墙_<版本>_x64.dmg`（或 `.app` 压缩包），拖进「应用程序」即可。
- **Windows**：`应用墙_<版本>_x64-setup.exe`，双击安装，默认装到当前用户目录，不需要管理员权限。

> macOS 包未做 Apple 公证。首次打开若提示「无法验证开发者」，右键 →「打开」，或在终端执行
> `xattr -dr com.apple.quarantine /Applications/应用墙.app`。

源码构建：

```bash
cd src-tauri
cargo run --release                    # 开发运行
cargo tauri build --bundles app,dmg    # macOS：产出 target/release/bundle/macos/
cargo tauri build --bundles nsis       # Windows：产出 target/release/bundle/nsis/*-setup.exe
```

Windows 打包需要 NSIS（`windows-latest` runner 自带；本机可用 `choco install nsis`）。

只改前端（`web/`）不需要重编 Rust；但正式包里前端是**编译期内嵌**的，改完必须重新 `tauri build`。

## 开发

浏览器里看界面，不需要 Rust（走 localStorage + 8 条演示数据）：

```bash
python3 -m http.server 8791 --directory web

# 打开 http://127.0.0.1:8791/index.html
```

### 检查与测试

一条命令跑完 check / clippy / test / build 与前端语法检查：

```bash
sh scripts/test.sh
```

分开跑：

```bash
cd src-tauri
cargo check                      # 编译检查
cargo test                       # 单元测试 + 集成测试（扫描 / 落盘 / 使用记录）
cargo clippy --all-targets -- -D warnings
```

集成测试 `src-tauri/tests/wall_flow.rs` 走主流程：造真实 `.app` 结构 → 扫描 → 导入 → 原子落盘 → 重新读回，
并锁住「扫描不得覆盖用户已有描述」这条不变量。

界面侧的自动化断言（需要先起上面的 8791 预览服务，以及本机 Chrome）：

```bash
node tools/interact-check.mjs                          # 24 项交互断言
node tools/preview-check.mjs http://127.0.0.1:8791/index.html /tmp/aw   # 渲染快照
node tools/make-screenshots.mjs                        # 重新生成本 README 的截图
```

真机探针（本机 screencapture 无屏幕录制权限时，用它核对原生窗口里到底画了什么）：

```bash
APPWALL_PROBE=1 ./target/release/bundle/macos/应用墙.app/Contents/MacOS/appwall
cat ~/Library/Application\ Support/com.appwall.wall2/probe-dom.json
```

## 目录

```
src-tauri/src/
  lib.rs     命令层：load/save/scan/import/launch/reveal + 吸顶命令 + 探针
  kind.rs    桌面 / CLI 的文件头判定 + 显示过滤枚举
  model.rs   App / Space / Wall，及落盘前的 normalize（不变量都在这）
  scan.rs    目录扫描、类型判定、分类猜测、大小统计
  icons.rs   图标提取：macOS 用 sips 读 .app 的 icns，Windows 用 PowerShell/.NET 读 exe / 快捷方式图标，转 PNG DataURL 并按路径散列缓存
  sys.rs     启动应用（CLI 走终端）、访达显示、Spotlight 最近使用时间
  snap.rs    吸顶：位置轮询、收起/展开的几何判定与命令
  store.rs   apps.json / settings.json 原子写入（临时文件 + fsync + rename）
web/
  index.html 静态骨架 + 动态 DOM 类名契约（写在文件顶部注释里）
  bridge.js  Tauri 命令 ↔ 浏览器预览降级层
  app.js     全部界面逻辑（经典脚本 IIFE，CSP 不允许 ESM）
  styles.css 深/浅双主题，颜色全走 CSS 变量
```

数据文件：`~/Library/Application Support/com.appwall.wall2/apps.json`（墙）与同目录的 `settings.json`（偏好），
App 的 `id` 是安装路径的 FNV-1a 散列，所以删除、排序都不会错位。

## 发布流水线

两个工作流分工：`ci.yml` 回答「这棵树值不值得发布」，`release.yml` 负责把发布做出来。

```bash
git tag v0.1.1 && git push origin v0.1.1      # 推标签即发布
gh workflow run release.yml -f tag=v0.1.1     # 或对已存在的标签手动重跑
```

`release.yml` 四个阶段，半成品不会被人看见：

1. `create-release` —— 先建一条**草稿**。重跑会复用同一个草稿，不会给同一个标签建第二个。
2. `build-macos` —— 在 `macos-15-intel` 上依次过 `cargo check` / `clippy -D warnings` / `test`，
   然后 `cargo tauri build --bundles app,dmg`，把 dmg 与 `.app` 的 zip 传进草稿。
   一次什么都没产出的构建算失败，而不是给一个绿灯的空发布。
3. `build-windows` —— 在 `windows-latest` 上跑同样的 check / clippy / test，
   然后 `cargo tauri build --bundles nsis`，把 NSIS 安装包以 `应用墙_<TAG>_x64-setup.exe`
   传进**同一个**草稿。两个平台互不阻塞，但缺哪个产物都不会发布。
4. `publish-release` —— 两个构建都落地后才把草稿转正。

`ci.yml` 在每次 push 与 PR 上跑同一套门禁（`macos-15-intel` + `windows-latest`，与发布同一系统，
避免「CI 绿、发布红」），外加一个 ubuntu job 做前端 `node --check`。

> runner 为什么是 `macos-15-intel`：`macos-14` 在本账户下被判成不支持的 arm64 配置、秒取消，
> `macos-13` 已退役、任务永远停在 queued。这两条是实测结论，不是猜的。

## 已知限制

- macOS 与 Windows 都有发布产物；Linux 分支写了但没在真机上验证。
- Windows 没有 Spotlight 那样的「最近使用」数据源，所以卡片上的使用时间始终是「从未打开」；版本号与图标从 `.exe` / `.lnk` 读取。
- 图标提取依赖系统 `sips`，个别空壳 `.app` 没有 `Resources` 目录时退回 emoji 兜底图标。
- 「最近使用」的时间来自 Spotlight 元数据（`kMDItemLastUsedDate`）；未索引的卷上会是「从未打开」。

## 许可

MIT
