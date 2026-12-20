/* 应用墙 · 界面层
 *
 * 经典脚本（IIFE，非 ESM）：桌面端 CSP 不允许模块脚本，所以所有逻辑收在一个作用域里。
 * 与后端的唯一边界是 window.bridge：前端不拼路径、不猜 days、不造图标，
 * 只负责把 wall 渲染出来，再把用户意图变成 wall 的改动存回去。
 * DOM 类名严格照 index.html 顶部的「动态 DOM 契约」生成，这里不发明新类名。
 */
(function () {
  "use strict";
  // ---------- 常量 ----------
  const ALL = "all";              // 虚拟空间「全部应用」的保留 ID
  const LIMIT = 120;              // 用途说明字数上限
  const VIEW_KEY = "appwall.view";
  const THEME_CYCLE = ["dark", "light", "system"];
  const PALETTE = ["#6366f1", "#ec4899", "#14b8a6", "#f59e0b", "#3b82f6", "#8b5cf6", "#22c55e", "#f97316"];
  const EMOJI = { "开发": "🧩", "设计": "🎨", "影音": "▶", "工具": "🧰", "其他": "📦", "AI": "🤖", "影视制作": "🎞️" };
  // 卡片上可勾选的分类候选；一个应用可以同时属于多个。
  const CATEGORIES = ["开发", "设计", "影音", "工具", "AI", "影视制作", "其他"];
  // 智能分组：纯运行时判定，绝不写进 wall（写进去第二天就是过期数据）。
  const SMART = [
    { id: "recent", labelKey: "smartRecent", hintKey: "smartRecentHint", color: "#22c55e" },
    { id: "cold", labelKey: "smartCold", hintKey: "smartColdHint", color: "#f59e0b" },
    { id: "frozen", labelKey: "smartFrozen", hintKey: "smartFrozenHint", color: "#ef4444" }
  ];
  // ---------- 语言 ----------
  // 界面中英双语：默认跟随系统语言，设置里可切。用户数据（应用名 / 自建空间名）不翻译。
  const LANG_KEY = "appwall.lang";
  const MESSAGES = {
    zh: {
      brand: "应用墙",
      tagline: "记得每个应用是干什么的",
      scanBtn: "扫描文件夹",
      scanSideBtn: "＋ 扫描文件夹导入",
      organize: "整理",
      organizeDone: "✓ 完成",
      themeSwitch: "切换主题",
      themeTitle: "主题：{name}",
      themeDark: "深色",
      themeLight: "浅色",
      themeSystem: "跟随系统",
      settingsBtn: "设置",
      spacesTitle: "空间",
      smartTitle: "智能分组",
      newSpace: "新建空间",
      groupSpace: "组合成空间",
      spaceAll: "全部应用",
      searchPlaceholder: "搜索应用、用途或路径…",
      viewGrid: "网格",
      viewList: "列表",
      viewToggle: "视图切换",
      viewCount: "{n} 个应用",
      hintMain: "拖拽排序 · 拖到另一张卡片中间可组合成空间",
      hintOrganize: "整理模式 · 点卡片可多选，右上角 ✕ 移除",
      statusDefault: "单击查看详情 · 双击打开 · 拖入应用或文件夹即可添加",
      statusOrganize: "整理模式 · 勾选卡片后批量删除，再点「✓ 完成」退出",
      statusDragging: "松手放到这里",
      statusMerging: "松手把这两张卡片组合成一个空间",
      statusCount: "已选 {title} {n} 个",
      statusCountSelected: "已选 {title} {n} 个 · 勾选 {picked} 个",
      stats: "共 {n} 个应用 · 占用 {size}",
      selectAll: "全选",
      selectNone: "取消全选",
      deleteSelected: "删除选中（{n}）",
            clearAll: "清空全部",
      spaceCleared: "已清空「{name}」",
      clearAllConfirm: "确认清空 {n} 个？",
            settingsUpdate: "应用更新",
      updateChecking: "正在检查更新…",
      updateLatest: "已是最新版本",
      updateFound: "发现新版本 v{version}，正在下载…",
      updateDownloading: "正在下载更新… {pct}%",
      updateInstalling: "正在安装更新，安装完成后将重启…",
      updateDone: "更新已安装，正在重启…",
      updateFailed: "更新检查失败，请稍后再试。",
      updateToast: "发现新版本 v{version}，到设置里安装",
      emptyBlankTitle: "墙上还什么都没有",
      emptyBlankText: "扫描一个文件夹，把装过的应用摆上来。",
      emptyQueryTitle: "没有找到匹配的应用",
      emptyQueryText: "换个关键词试试，或者清空搜索看全部。",
      emptySmartTitle: "这个分组里还没有应用",
      emptySmartText: "先去用一用它，或者换个分组看看。",
      emptyKindTitle: "这一类应用被设置过滤了",
      emptyKindText: "到设置里把「墙上显示」改成「两者都要」就能看到。",
      emptySpaceTitle: "这个空间还是空的",
      emptySpaceText: "右键任意卡片 →「加入空间」，把它放进来。",
      seedStart: "扫描本机应用目录",
      seedAgain: "重新扫描本机应用目录",
      scanning: "扫描中…",
      dropTitle: "松手即可加入应用墙",
      dropSub: "新卡片会高亮，告诉你它落在哪",
      dropHint: "应用或整个文件夹都行",
      cardNoDesc: "还没有写用途说明",
      cardEdit: "编辑用途说明",
      cardRemove: "移除",
      cardVersion: "版本 {version}",
      cardMergeHint: "组合成空间",
      dropHereHint: "松手即可把应用加入这里",
      descPlaceholder: "这个应用是干什么用的？",
      descHintInline: "Enter 保存 · Shift+Enter 换行 · Esc 取消",
      descHintDetail: "一句话说清用途，下次别忘",
      kindDesktop: "桌面",
      kindCli: "CLI",
      kindDesktopApp: "桌面应用",
      kindCliApp: "命令行应用",
      launchDesktop: "打开应用",
      launchCli: "在终端运行",
      reveal: "在文件夹中显示",
      save: "保存",
      cancel: "取消",
      create: "创建",
      close: "关闭",
      detailType: "类型",
      detailPath: "安装位置",
      detailExec: "可执行文件",
      detailUsed: "最近使用",
      detailVersion: "版本",
      notInstalledNote: "已安装",
      ctxEdit: "编辑用途说明",
      ctxReveal: "在文件夹中显示",
      ctxAddSpace: "加入空间",
      ctxMoveSpace: "移动到空间",
      ctxMoveNoTarget: "没有其他空间可移动",
      memberMoved: "已从「{from}」移到「{to}」",
      ctxNoSpaces: "还没有空间，先点左栏 ＋",
      ctxRemoveSpace: "从当前空间移除",
      ctxDelete: "从墙上移除",
      ctxDeleteConfirm: "确认从墙上移除 {name}？（不会删系统文件）",
      ctxAllSpaceLocked: "「全部应用」里不能移除，先建一个空间",
      spaceNeedName: "空间得有个名字",
      spacePlaceholder: "比如：设计战场",
      spaceNote: "空间只是一组引用，删空间不会删应用。",
      spaceCreated: "空间「{name}」建好了，右键卡片往里面加",
      spaceSeeded: "已把 {n} 个应用收进空间「{name}」",
      memberAdded: "已加入「{name}」",
      memberRemoved: "已从「{name}」移出",
      spaceRemoved: "已从「{name}」移除",
      spaceDel: "删除空间「{name}」",
      spaceDelConfirm: "确认删除空间「{name}」？其中的应用不会被删除。",
      spaceDeleted: "已删除空间「{name}」；其中的应用没有删除。",
      delete: "删除",
      deletedOne: "已从墙上移除「{name}」；系统里的应用没有删",
      deletedMany: "已从墙上移除 {n} 个应用；系统里的文件没有删",
      wallEmpty: "墙上已经没有应用了",
      wallCleared: "已清空墙上所有应用（系统文件没有删）",
      noChange: "没有要保存的改动",
      descSaved: "用途说明已保存",
      launched: "已启动 {name}",
      launchedCli: "已在终端运行 {name}",
      noLocation: "这个应用没有记录安装位置",
      saveFailed: "保存失败：{msg}",
      readFailed: "读取失败：{msg}",
      unknownError: "未知错误",
      noBridge: "桥接脚本没加载，界面用不了",
      dropNoPath: "系统没给出拖入文件的路径，请从资源管理器 / 访达里拖文件进来",
      dropNothing: "这里没找到应用",
      imported: "已加入 {added} 个，跳过 {skipped} 个已在墙上的 · 新卡片已高亮",
      importedHidden: "；有卡片被当前显示过滤隐藏，去设置切换即可见",
      dropPreviewOnly: "拖入导入要在桌面应用里用，浏览器预览拿不到真实路径",
      scanTitle: "扫描文件夹",
      scanIntro: "填一个目录扫描其中的应用；留空则扫系统默认的应用目录。",
      scanSkipNote: "自带卸载程序会被自动跳过，不会成为卡片。",
      scanPlaceholder: "/Applications（留空 = 系统默认目录）",
      scanPick: "选择文件夹…",
      scanRun: "扫描",
      scanSummary: "找到 {found} 个应用，已选 {picked} 个",
      scanEmpty: "还没有结果",
      scanEmptyHint: "填个路径或点「选择文件夹…」，然后点扫描",
      scanKnown: "已在墙上",
      scanImport: "加入应用墙（{n}）",
      scanImporting: "加入中…",
      pickerPreviewOnly: "浏览器预览没有目录选择器，请在桌面应用里用",
      settingsTitle: "设置",
      settingsDataFile: "数据文件",
      appVersionLabel: "应用版本",
      emptyClearSearch: "清空搜索",
      emptyViewAll: "查看全部应用",
      emptyScanImport: "扫描文件夹导入",
      settingsApps: "墙上应用",
      settingsCount: "{visible} 个可见 / {total} 个总计",
      settingsTheme: "主题",
      settingsShow: "墙上显示",
      settingsDesktop: "桌面应用",
      settingsCli: "命令行",
      settingsBoth: "两者都要",
      settingsShowNote: "只影响显示，卡片仍保存在墙上",
      settingsSnap: "吸顶隐藏",
      settingsOn: "开启",
      settingsOff: "关闭",
      settingsSnapNote: "拖到屏幕上边自动收起；鼠标回到收起的位置，从那里滑出来",
      settingsLanguage: "语言",
      settingsLoading: "读取中…",
      settingsPreviewPath: "浏览器预览：localStorage",
      settingsDesktopOnly: "桌面端（探针不可用）",
      settingsDesktopNoPath: "桌面端（未返回路径）",
      settingsDesktopError: "桌面端（读取失败）",
      kindAll: "显示全部应用",
      kindOnlyDesktop: "只显示桌面应用",
      kindOnlyCli: "只显示命令行应用",
      seeded: "已导入 {n} 个应用，给它们写一句用途吧",
      usageToday: "今天",
      usageYesterday: "昨天",
      usageDaysAgo: "{n} 天前",
      usageMonthsAgo: "{n} 个月前",
      usageYearsAgo: "{n} 年前",
      usageNever: "从未打开",
      smartRecent: "最近在用",
      smartRecentHint: "7 天内打开过",
      smartCold: "很久没用",
      smartColdHint: "20–60 天没打开",
      smartFrozen: "忘了是啥",
      smartFrozenHint: "超过 60 天没打开",
      catDev: "开发",
      catDesign: "设计",
      catMedia: "影音",
      catTools: "工具",
      catAi: "AI",
      catFilm: "影视制作",
      catOther: "其他",
      detailCats: "分类（可多选）",
      detailSpaces: "所属空间（可多选）",
      catLeastOne: "至少保留一个分类",
      installing: "安装中…",
      installed: "安装完成"
    },
    en: {
      brand: "App Wall",
      tagline: "Remember what each app is for",
      scanBtn: "Scan folder",
      scanSideBtn: "＋ Scan a folder",
      organize: "Organize",
      organizeDone: "✓ Done",
      themeSwitch: "Switch theme",
      themeTitle: "Theme: {name}",
      themeDark: "Dark",
      themeLight: "Light",
      themeSystem: "System",
      settingsBtn: "Settings",
      spacesTitle: "Spaces",
      smartTitle: "Smart groups",
      newSpace: "New space",
      groupSpace: "Group into a space",
      spaceAll: "All apps",
      searchPlaceholder: "Search apps, notes or paths…",
      viewGrid: "Grid",
      viewList: "List",
      viewToggle: "Switch view",
      viewCount: "{n} apps",
      hintMain: "Drag to reorder · drop onto a card's middle to group",
      hintOrganize: "Organize mode · click cards to select, ✕ removes one",
      statusDefault: "Click for details · double-click to open · drag apps or folders in to add",
      statusOrganize: "Organize mode · select cards to delete them together, then hit ✓ Done",
      statusDragging: "Drop it here",
      statusMerging: "Drop to group these two cards",
      statusCount: "{title}: {n} selected",
      statusCountSelected: "{title}: {n} apps · {picked} selected",
      stats: "{n} apps · {size} used",
      selectAll: "Select all",
      selectNone: "Deselect all",
      deleteSelected: "Delete selected ({n})",
            clearAll: "Clear all",
      spaceCleared: "Cleared \"{name}\"",
      clearAllConfirm: "Clear all {n}?",
            settingsUpdate: "App update",
      updateChecking: "Checking for updates…",
      updateLatest: "You are up to date",
      updateFound: "Update v{version} found, downloading…",
      updateDownloading: "Downloading update… {pct}%",
      updateInstalling: "Installing update, the app will restart when done…",
      updateDone: "Update installed, restarting…",
      updateFailed: "Update check failed, please try again later.",
      updateToast: "Update v{version} available — install it in Settings",
      emptyBlankTitle: "Nothing on the wall yet",
      emptyBlankText: "Scan a folder to put the apps you've installed up here.",
      emptyQueryTitle: "No matching apps",
      emptyQueryText: "Try another keyword, or clear the search to see everything.",
      emptySmartTitle: "Nothing in this group",
      emptySmartText: "Use it a few times, or pick another group.",
      emptyKindTitle: "This kind of app is filtered out",
      emptyKindText: "Set “Show on wall” to “Both” in Settings to see them.",
      emptySpaceTitle: "This space is still empty",
      emptySpaceText: "Right-click any card → “Add to space” to put it here.",
      seedStart: "Scan my Applications folder",
      seedAgain: "Scan my Applications folder again",
      scanning: "Scanning…",
      dropTitle: "Drop to add to the wall",
      dropSub: "New cards flash so you can see where they landed",
      dropHint: "Apps or whole folders are fine",
      cardNoDesc: "No purpose note yet",
      cardEdit: "Edit purpose note",
      cardRemove: "Remove",
      cardVersion: "Version {version}",
      cardMergeHint: "Group into a space",
      dropHereHint: "Drop to add apps here",
      descPlaceholder: "What do you use this app for?",
      descHintInline: "Enter saves · Shift+Enter for a new line · Esc cancels",
      descHintDetail: "One line about what it's for, so future you knows",
      kindDesktop: "Desktop",
      kindCli: "CLI",
      kindDesktopApp: "Desktop app",
      kindCliApp: "CLI app",
      launchDesktop: "Open app",
      launchCli: "Run in Terminal",
      reveal: "Show in folder",
      save: "Save",
      cancel: "Cancel",
      create: "Create",
      close: "Close",
      detailType: "Type",
      detailPath: "Install location",
      detailExec: "Executable",
      detailUsed: "Last used",
      detailVersion: "Version",
      notInstalledNote: "Installed",
      ctxEdit: "Edit purpose note",
      ctxReveal: "Show in folder",
      ctxAddSpace: "Add to space",
      ctxMoveSpace: "Move to space",
      ctxMoveNoTarget: "No other space to move to",
      memberMoved: "Moved from “{from}” to “{to}”",
      ctxNoSpaces: "No spaces yet — create one from the sidebar",
      ctxRemoveSpace: "Remove from this space",
      ctxDelete: "Remove from wall",
      ctxDeleteConfirm: "Remove {name} from the wall? (system files stay)",
      ctxAllSpaceLocked: "Can't remove from “All apps” — create a space first",
      spaceNeedName: "Give the space a name",
      spacePlaceholder: "e.g. Design work",
      spaceNote: "A space is just a list of references — deleting it won't delete apps.",
      spaceCreated: "Space “{name}” created — right-click cards to add them",
      spaceSeeded: "Moved {n} apps into “{name}”",
      memberAdded: "Added to “{name}”",
      memberRemoved: "Removed from “{name}”",
      spaceRemoved: "Removed from “{name}”",
      spaceDel: "Delete space “{name}”",
      spaceDelConfirm: "Delete space “{name}”? The apps inside it won't be deleted.",
      spaceDeleted: "Deleted space “{name}”; the apps inside were not deleted.",
      delete: "Delete",
      deletedOne: "Removed “{name}” from the wall; nothing on disk was deleted",
      deletedMany: "Removed {n} apps from the wall; files on disk were not touched",
      wallEmpty: "The wall is already empty",
      wallCleared: "Cleared the wall (system files untouched)",
      noChange: "Nothing to save",
      descSaved: "Purpose note saved",
      launched: "Launched {name}",
      launchedCli: "Running {name} in Terminal",
      noLocation: "No install location recorded for this app",
      saveFailed: "Save failed: {msg}",
      readFailed: "Couldn't load: {msg}",
      unknownError: "Unknown error",
      noBridge: "Bridge script missing — the UI can't work",
      dropNoPath: "The system didn't hand over a path — drag files in from Finder / Explorer",
      dropNothing: "No apps found here",
      imported: "Added {added}, skipped {skipped} already on the wall · new cards highlighted",
      importedHidden: "; some cards are hidden by the current filter — change it in Settings",
      dropPreviewOnly: "Dropping needs the desktop app; the browser preview can't read paths",
      scanTitle: "Scan folder",
      scanIntro: "Point at a folder to scan its apps; leave it empty to scan the system app folders.",
      scanSkipNote: "Bundled uninstallers are skipped automatically.",
      scanPlaceholder: "/Applications (empty = system folders)",
      scanPick: "Choose folder…",
      scanRun: "Scan",
      scanSummary: "{found} apps found, {picked} selected",
      scanEmpty: "No results yet",
      scanEmptyHint: "Enter a path or choose a folder, then hit Scan",
      scanKnown: "Already on the wall",
      scanImport: "Add to wall ({n})",
      scanImporting: "Adding…",
      pickerPreviewOnly: "The folder picker only exists in the desktop app",
      settingsTitle: "Settings",
      settingsDataFile: "Data file",
      appVersionLabel: "Version",
      emptyClearSearch: "Clear search",
      emptyViewAll: "View all apps",
      emptyScanImport: "Scan a folder to import",
      settingsApps: "Apps on wall",
      settingsCount: "{visible} visible / {total} total",
      settingsTheme: "Theme",
      settingsShow: "Show on wall",
      settingsDesktop: "Desktop",
      settingsCli: "CLI",
      settingsBoth: "Both",
      settingsShowNote: "Display only — cards stay on the wall",
      settingsSnap: "Snap to top",
      settingsOn: "On",
      settingsOff: "Off",
      settingsSnapNote: "Collapses at the top edge; move the pointer back to where it went up to slide it out",
      settingsLanguage: "Language",
      settingsLoading: "Loading…",
      settingsPreviewPath: "Browser preview: localStorage",
      settingsDesktopOnly: "Desktop (probe unavailable)",
      settingsDesktopNoPath: "Desktop (no path returned)",
      settingsDesktopError: "Desktop (read failed)",
      kindAll: "Showing all apps",
      kindOnlyDesktop: "Showing desktop apps only",
      kindOnlyCli: "Showing CLI apps only",
      seeded: "Imported {n} apps — give each one a purpose note",
      usageToday: "Today",
      usageYesterday: "Yesterday",
      usageDaysAgo: "{n} days ago",
      usageMonthsAgo: "{n} months ago",
      usageYearsAgo: "{n} years ago",
      usageNever: "Never opened",
      smartRecent: "Recently used",
      smartRecentHint: "opened in the last 7 days",
      smartCold: "Stale",
      smartColdHint: "not opened for 20–60 days",
      smartFrozen: "Forgotten",
      smartFrozenHint: "not opened for 60+ days",
      catDev: "Dev",
      catDesign: "Design",
      catMedia: "Media",
      catTools: "Tools",
      catAi: "AI",
      catFilm: "Film",
      catOther: "Other",
      detailCats: "Categories (multi-select)",
      detailSpaces: "Spaces (multi-select)",
      catLeastOne: "Keep at least one category",
      installing: "Installing…",
      installed: "Installed"
    }
  };
  let lang = "zh";
  function detectLang() {
    let saved = null;
    try { saved = localStorage.getItem(LANG_KEY); } catch (err) { saved = null; }
    if (saved === "zh" || saved === "en") return saved;
    return /^zh/i.test(navigator.language || "") ? "zh" : "en";
  }
  function t(key, vars) {
    const table = MESSAGES[lang] || MESSAGES.zh;
    let text = table[key] == null ? MESSAGES.zh[key] : table[key];
    if (text == null) return key;
    if (vars) {
      text = text.replace(/\{(\w+)\}/g, (all, name) => (vars[name] == null ? all : String(vars[name])));
    }
    return text;
  }

  // ---------- 状态 ----------
  const state = {
    wall: null, currentSpaceId: ALL, smartFilter: null, query: "",
    view: "grid", organize: false, firstRun: false,
    snapEnabled: true,
    kindFilter: "all", // all / desktop / cli，来自设置，全局过滤
    selection: new Set(), // 整理模式下多选的卡片 id
    installingIds: new Set() // 刚加入、正在后台取图标/名字的卡片 id
  };
  let dragId = null;      // 正在拖的卡片 id
  let dragRects = new Map(); // dragstart 时缓存各卡 rect，dragover 里不再逐帧量布局
  let dropHint = null;    // 当前落点意图 { id, place }，place 为 before / after / merge
  let justDragged = false; // 刚结束拖拽，吞掉随之而来的 click
  let scanState = null;   // 扫描面板临时数据 { hits, selected:Set, busy }
  let modalEl = null;     // 当前弹层根（.modal-backdrop）
  let menuEl = null;      // 当前右键菜单
  let seedBtn = null;     // 空态里的「扫描本机应用目录」
  let dragDepth = 0;      // 浏览器预览的 HTML5 拖拽进出计数，防子元素抖动
  let frame = 0;          // rAF 合并重绘
  let toastTimer = 0;
  let singleClickTimer = 0; // 单击延后到确认不是双击，避免详情弹层抢在启动前闪一下
  let newCardTimer = 0;     // 新加入卡片的高亮计时
  let clearAllArmed = false; // 清空全部：第一次点先问，第二次才真清
  let clearAllTimer = 0;    // 清空确认态复位计时：4 秒没点第二次自动取消
  let appVersionText = "";  // 后端版本，如 v0.1.0；footer 与设置共用同一份
  let emptyStateKey = "";   // 当前空态类型，恢复按钮按它动作
  const dom = {};
  function cacheDom() {
    ["grid", "empty", "emptyTitle", "emptyText", "scroll", "search", "searchKbd", "btnGrid", "btnList",
      "viewTitle", "viewCount", "mainHint", "btnClearAll", "crumb", "spaceList", "smartList", "sideStats", "btnNewSpace",
      "btnOrganize", "organizeIcon", "organizeLabel", "btnTheme", "btnSettings", "btnScan", "btnScanSide",
      "dropOverlay", "statusLeft", "statusRight", "modalRoot", "menuRoot", "toast", "sideBrandSub",
      "brandTitle", "sideBrandTitle", "sideSpacesTitle", "sideSmartTitle", "dropTitle", "dropSub", "dropHint",
      "btnSelectAll", "btnDeleteSelected", "appVersion", "btnEmptyQuery", "btnEmptyReset", "btnEmptyScan"]
      .forEach((id) => { dom[id] = document.getElementById(id); });
  }

  // ---------- 工具 ----------
  // 所有用户文本都过这个函数：宁可多转一次，也不让一个应用名把 DOM 撕开。
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
    ));
  }
  // 高亮：先在原文上找位置，再对每段单独转义后拼 <mark>。
  // 反过来（先转义再找）会把 &amp; 之类实体切开，所以顺序不能换。
  function mark(text, query) {
    const raw = String(text == null ? "" : text);
    const needle = String(query || "").trim().toLowerCase();
    if (!needle) return esc(raw);
    const lower = raw.toLowerCase();
    let out = "", from = 0;
    for (;;) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      out += esc(raw.slice(from, at)) + "<mark>" + esc(raw.slice(at, at + needle.length)) + "</mark>";
      from = at + needle.length;
    }
    return out + esc(raw.slice(from));
  }
  function errText(err) {
    if (!err) return t("unknownError");
    return typeof err === "string" ? err : err.message || String(err);
  }

  // 分类 / 智能分组 / 最近使用都是展示层文案：数据里存中文，屏幕上看当前语言。
  function catLabel(category) {
    const raw = String(category || "").trim() || "工具";
    const table = MESSAGES[lang] || {};
    const key = { "开发": "catDev", "设计": "catDesign", "影音": "catMedia", "工具": "catTools", "其他": "catOther", "AI": "catAi", "影视制作": "catFilm" }[raw];
    return (key && table[key]) || raw;
  }
  // 一张卡的全部分类：优先多值字段，老数据退回单值 category。
  function appCategories(app) {
    if (!app) return [];
    const list = Array.isArray(app.categories) ? app.categories.filter((c) => typeof c === "string" && c.trim()) : [];
    if (list.length) return list;
    return app.category ? [String(app.category)] : ["工具"];
  }
  function usageLabel(app) {
    const d = daysOf(app);
    if (d >= 999) return t("usageNever");
    if (d === 0) return t("usageToday");
    if (d === 1) return t("usageYesterday");
    if (d < 30) return t("usageDaysAgo", { n: d });
    if (d < 365) return t("usageMonthsAgo", { n: Math.floor(d / 30) });
    return t("usageYearsAgo", { n: Math.floor(d / 365) });
  }

  // 颜色来自后端，进 style 前白名单化，否则又是一个注入面。
  function safeColor(value) {
    const v = String(value || "").trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : "#6366f1";
  }
  const emojiFor = (category) => EMOJI[String(category || "").trim()] || "📦";
  const dotStyle = (color) => { const c = safeColor(color); return "--c:" + c + ";background:" + c; };
  const daysOf = (app) => (isFinite(Number(app && app.days)) ? Number(app.days) : 999);

  // 图标：data:image URL 用 <img>，其余（emoji 占位或空）退回分类 emoji。
  const hasRealIcon = (app) => /^data:image\//i.test(String((app && app.icon) || ""));
  const iconClass = (app) => (hasRealIcon(app) ? " has-img" : "");
  function iconInner(app) {
    const icon = app && app.icon ? String(app.icon) : "";
    // has-img 让外层容器去掉按分类生成的彩色底，免得盖住真实应用图标本身的颜色。
    if (/^data:image\//i.test(icon)) return '<img class="app-icon" src="' + esc(icon) + '" alt="">';
    return '<span class="emoji" aria-hidden="true">' + esc(emojiFor(app && app.category)) + "</span>";
  }
  function hash32(text) {
    let h = 0x811c9dc5;
    const str = String(text || "");
    for (let i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  const paletteColor = (seed) => PALETTE[hash32(seed) % PALETTE.length];
  function parseSize(text) {
    const m = String(text || "").trim().match(/^([\d.]+)\s*(B|KB|MB|GB|TB)$/i);
    if (!m) return 0;
    const n = parseFloat(m[1]);
    if (!isFinite(n) || n <= 0) return 0;
    const factor = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824, TB: 1099511627776 }[m[2].toUpperCase()] || 0;
    return n * factor;
  }
  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "—";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = bytes, i = 0;
    while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
    return (i === 0 ? String(Math.round(value)) : value.toFixed(value < 10 ? 1 : 0)) + " " + units[i];
  }

  // ---------- Toast ----------
  function toast(message, isError) {
    const el = dom.toast;
    if (!el) return;
    el.textContent = String(message == null ? "" : message);
    el.classList.toggle("is-error", Boolean(isError));
    el.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    // 错误多留一会儿：用户得看清后端到底说了什么。
    toastTimer = window.setTimeout(() => { el.hidden = true; toastTimer = 0; }, isError ? 4600 : 2600);
  }

  // ---------- 渲染调度 ----------
  // 一次改动常连着好几处（卡片、计数、状态栏），统一 rAF 合并成一次重绘。
  function scheduleRender() {
    if (frame) return;
    frame = window.requestAnimationFrame(() => { frame = 0; render(); });
  }

  // ---------- 数据派生 ----------
  function findApp(id) {
    if (!state.wall) return null;
    return state.wall.apps.find((app) => app.id === id) || null;
  }
  const isCli = (app) => Boolean(app && app.kind === "cli");
  function allVisibleSelected() {
    const ids = visibleApps().map((app) => app.id);
    return ids.length > 0 && ids.every((id) => state.selection.has(id));
  }
  function toggleSelection(appId) {
    if (state.selection.has(appId)) state.selection.delete(appId);
    else state.selection.add(appId);
    scheduleRender();
  }
  function toggleSelectAll() {
    if (allVisibleSelected()) state.selection.clear();
    else visibleApps().forEach((app) => state.selection.add(app.id));
    scheduleRender();
  }
  const kindAllows = (app) => state.kindFilter === "all" || (isCli(app) ? "cli" : "desktop") === state.kindFilter;
  const launchLabel = (app) => t(isCli(app) ? "launchCli" : "launchDesktop");
  function findSpace(id) { return state.wall ? state.wall.spaces.find((s) => s.id === id) || null : null; }
  const allSpace = () => findSpace(ALL);
  const currentSpace = () => findSpace(state.currentSpaceId) || allSpace();
  function spaceLabel(space) {
    if (!space) return t("spaceAll");
    return space.id === ALL ? t("spaceAll") : space.name;
  }
  const spaceName = (id) => spaceLabel(findSpace(id));
  const smartLabel = (id) => {
    const item = SMART.find((s) => s.id === id);
    return item ? t(item.labelKey) : "";
  };

  // 空间成员：'all' 是虚拟空间（items 为 null），按 apps 顺序；其余按 items 顺序。
  function spaceApps(space) {
    if (!state.wall) return [];
    if (!space || space.id === ALL) return state.wall.apps.filter(kindAllows).slice();
    const items = Array.isArray(space.items) ? space.items : [];
    return items.map(findApp).filter((app) => app && kindAllows(app));
  }
  function inSmart(app, key) {
    const d = daysOf(app);
    if (key === "recent") return d <= 7;
    if (key === "cold") return d > 20 && d <= 60;
    if (key === "frozen") return d > 60;
    return true;
  }
  function matchesQuery(app, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return true;
    const cats = appCategories(app).map(catLabel).join(" ");
    return [app.name, app.desc, app.path, app.category, cats]
      .some((field) => String(field == null ? "" : field).toLowerCase().indexOf(q) >= 0);
  }

  // 可见列表 = 空间成员 ∩ 智能分组 ∩ 搜索命中
  function visibleApps() {
    return spaceApps(currentSpace()).filter((app) => (
      (!state.smartFilter || inSmart(app, state.smartFilter)) && matchesQuery(app, state.query)
    ));
  }

  // 后端 normalize 是权威，但前端也兜一层：文件被手改坏时界面不能崩。
  function normalizeWall(wall) {
    const next = wall && typeof wall === "object" ? wall : {};
    if (!Array.isArray(next.apps)) next.apps = [];
    if (!Array.isArray(next.spaces)) next.spaces = [];
    if (THEME_CYCLE.indexOf(next.theme) < 0) next.theme = "dark";
    const seen = {};
    next.apps = next.apps.filter((app) => {
      if (!app || !app.id || seen[app.id]) return false;
      seen[app.id] = true;
      if (app.kind !== "cli" && app.kind !== "desktop") app.kind = "desktop";
      return true;
    });
    if (!next.spaces.some((s) => s && s.id === ALL)) {
      next.spaces.unshift({ id: ALL, name: "全部应用", color: "#818cf8", items: null });
    }
    next.spaces.forEach((space) => {
      if (space.id === ALL) { space.name = "全部应用"; space.items = null; return; }
      if (!Array.isArray(space.items)) space.items = [];
    });
    return next;
  }
  function emptyWall() {
    return {
      version: 1, theme: "dark", apps: [],
      spaces: [{ id: ALL, name: "全部应用", color: "#818cf8", items: null }]
    };
  }

  // ---------- 版本与清空确认 ----------
  // 版本只认后端 probe_report 的 version（env! CARGO_PKG_VERSION）；读不到就显示 v—，
  // 不在前端硬编码一个迟早会过期的假版本。成功后缓存，footer 与设置同源同值。
  async function loadAppVersion() {
    if (appVersionText) return appVersionText;
    let raw = "";
    try {
      if (window.bridge && typeof window.bridge.appVersion === "function") {
        raw = await window.bridge.appVersion();
      } else if (window.bridge && typeof window.bridge.probeReport === "function") {
        const probe = await window.bridge.probeReport();
        raw = probe && probe.version;
      }
    } catch (err) { raw = ""; }
    appVersionText = raw ? "v" + String(raw).replace(/^v/i, "") : "";
    if (dom.appVersion) {
      dom.appVersion.textContent = appVersionText || "v—";
      dom.appVersion.title = appVersionText
        ? t("appVersionLabel") + " " + appVersionText
        : t("appVersionLabel");
    }
    return appVersionText;
  }
  // 清空是「当前这个列表」的动作，不是设置项：按钮就挂在列表标题旁边，
  // 列表为空或只剩一张卡时不出现——只剩一张时直接删那张更方便，不需要二次确认。
  function currentListCount() {
    return spaceApps(currentSpace()).length;
  }
  function disarmClearAll(rerender) {
    clearAllArmed = false;
    if (clearAllTimer) { window.clearTimeout(clearAllTimer); clearAllTimer = 0; }
    if (dom.btnClearAll) {
      dom.btnClearAll.classList.remove("is-armed");
      dom.btnClearAll.textContent = t("clearAll");
    }
    if (rerender !== false) scheduleRender();
  }
  function syncClearAllBtn() {
    const btn = dom.btnClearAll;
    if (!btn) return;
    const count = currentListCount();
    btn.hidden = count < 2;
    if (count < 2) { if (clearAllArmed) disarmClearAll(false); return; }
    btn.classList.toggle("is-armed", clearAllArmed);
    btn.textContent = clearAllArmed ? t("clearAllConfirm", { n: count }) : t("clearAll");
  }
  function handleClearAll() {
    const count = currentListCount();
    if (count < 2) { toast(t("wallEmpty"), true); return; }
    if (!clearAllArmed) {
      clearAllArmed = true;
      syncClearAllBtn();
      if (clearAllTimer) window.clearTimeout(clearAllTimer);
      clearAllTimer = window.setTimeout(() => { clearAllTimer = 0; disarmClearAll(); }, 4000);
      return;
    }
    disarmClearAll(false);
    clearCurrentSpace();
  }

  // ---------- 渲染 ----------
  function render() {
    if (!state.wall) return;
    applyTheme();
    const list = visibleApps();
    renderSpaces();
    renderSmart();
    renderStats();
    renderHead(list);
    renderGrid(list);
    renderEmpty(list);
    renderStatus(list);
    renderChrome();
  }

  // 左栏两种条目长得一模一样（只有 data 属性和是否加 .smart 不同），
  // 抽一个模板函数，省得两份 HTML 各改一半。
  function sideItem(attrs, color, label, count, isOn, del) {
    return '<button type="button" class="side-item' + attrs.extra + (isOn ? " is-active" : "") +
      '" ' + attrs.name + '="' + esc(attrs.value) + '" aria-pressed="' + (isOn ? "true" : "false") +
      '"' + (attrs.title ? ' title="' + esc(attrs.title) + '"' : "") + ">" +
      '<span class="dot" aria-hidden="true" style="' + dotStyle(color) + '"></span>' +
      '<span class="side-label">' + esc(label) + "</span>" +
      '<span class="side-count">' + count + "</span>" +
      (del ? '<span class="space-del" role="button" tabindex="0" data-space-del="' + esc(del.id) +
        '" title="' + esc(del.title) + '" aria-label="' + esc(del.title) + '">✕</span>' : "") + "</button>";
  }
  function renderSpaces() {
    dom.spaceList.innerHTML = state.wall.spaces.map((space) => sideItem(
      { extra: "", name: "data-space", value: space.id },
      space.color,
      spaceLabel(space),
      spaceApps(space).length,
      state.currentSpaceId === space.id,
      space.id !== ALL ? { id: space.id, title: t("spaceDel", { name: spaceLabel(space) }) } : null
    )).join("");
  }
  function renderSmart() {
    const list = spaceApps(currentSpace());
    dom.smartList.innerHTML = SMART.map((item) => sideItem(
      { extra: " smart", name: "data-smart", value: item.id, title: t(item.hintKey) },
      item.color,
      t(item.labelKey),
      list.filter((app) => inSmart(app, item.id)).length,
      state.smartFilter === item.id
    )).join("");
  }
  function renderStats() {
    // 过滤是全局的：统计也只算当前看得见的应用。
    const apps = spaceApps(allSpace());
    let total = 0;
    apps.forEach((app) => { total += parseSize(app.size); });
    dom.sideStats.textContent = t("stats", { n: apps.length, size: formatBytes(total) });
  }
  const currentTitle = () => (state.smartFilter ? smartLabel(state.smartFilter) : spaceName(state.currentSpaceId));
  function renderHead(list) {
    const title = currentTitle();
    dom.viewTitle.textContent = title;
    dom.crumb.textContent = title;
    dom.viewCount.textContent = t("viewCount", { n: list.length });
    if (state.selection.size) {
      const known = {};
      state.wall.apps.forEach((app) => { known[app.id] = true; });
      Array.from(state.selection).forEach((id) => { if (!known[id]) state.selection.delete(id); });
    }
    if (state.organize) dom.mainHint.textContent = t("hintOrganize");
    else dom.mainHint.textContent = t("hintMain");
    syncClearAllBtn();
  }
  function cardHtml(app) {
    const desc = app.desc ? String(app.desc) : "";
    const selected = state.organize && state.selection.has(app.id);
    const installing = state.installingIds.has(app.id);
    const cats = appCategories(app).map(catLabel).join(" · ");
    let html = '<div class="card' + (selected ? " is-selected" : "") + (installing ? " is-installing" : "") + '" data-id="' + esc(app.id) +
      '" tabindex="0" draggable="true" role="button" aria-pressed="' + (selected ? "true" : "false") +
      '" aria-label="' + esc(app.name) + '" style="--c:' + safeColor(app.color) + '">' +
      '<span class="badge' + (isCli(app) ? " is-cli" : "") + '">' +
      esc(cats) + " · " + (isCli(app) ? t("kindCli") : t("kindDesktop")) + "</span>";
    // 整理模式才挂删除钮，平时避免误触。
    if (state.organize) html += '<button type="button" class="del-btn" data-act="del" title="' + t("cardRemove") + '" aria-label="' + t("cardRemove") + '">✕</button>';
    html += '<button type="button" class="edit-btn" data-act="edit" title="' + t("cardEdit") + '" aria-label="' + t("cardEdit") + '">✎</button>' +
      '<div class="card-icon' + iconClass(app) + '">' + iconInner(app) +
      (installing ? '<span class="install-ring" aria-hidden="true"></span>' : "") + "</div>" +
      '<div class="card-name"><span class="card-name-text">' +
      (installing ? '<span class="installing-label">' + t("installing") + "</span>" : mark(app.name, state.query)) + "</span>" +
      (app.version && !installing ? '<span class="card-version" title="' + esc(t("cardVersion", { version: app.version })) + '">v' + esc(app.version) + "</span>" : "") +
      "</div>" +
      '<div class="card-desc' + (desc ? "" : " is-empty") + '">' +
      (installing ? "" : desc ? mark(desc, state.query) : t("cardNoDesc")) + "</div>" +
      '<div class="card-path">' + (installing ? "" : mark(app.path || "", state.query)) + "</div></div>";
    return html;
  }
  function usedClass(app) {
    const d = daysOf(app);
    if (d > 60) return "is-cold";
    return d > 20 ? "is-warm" : "is-fresh";
  }
  function rowHtml(app) {
    const selected = state.organize && state.selection.has(app.id);
    const installing = state.installingIds.has(app.id);
    return '<div class="row' + (app.desc ? "" : " is-empty") + (selected ? " is-selected" : "") + (installing ? " is-installing" : "") + '" data-id="' + esc(app.id) +
      '" tabindex="0" draggable="true" role="button" aria-label="' + esc(app.name) +
      '" style="--c:' + safeColor(app.color) + '">' +
      '<div class="row-icon' + iconClass(app) + '">' + iconInner(app) +
      (installing ? '<span class="install-ring" aria-hidden="true"></span>' : "") + "</div>" +
      '<div class="row-main"><div class="row-name">' +
      (installing ? '<span class="installing-label">' + t("installing") + "</span>" : mark(app.name, state.query)) +
      '<span class="kind-tag' + (isCli(app) ? " is-cli" : "") + '">' + (isCli(app) ? t("kindCli") : t("kindDesktop")) + "</span>" +
      (app.version ? '<span class="kind-tag">v' + esc(app.version) + "</span>" : "") + "</div>" +
      '<div class="row-desc">' + (app.desc ? mark(app.desc, state.query) : t("cardNoDesc")) + "</div></div>" +
      '<div class="row-path">' + mark(app.path || "", state.query) + "</div>" +
      '<div class="row-used ' + usedClass(app) + '">' + esc(usageLabel(app)) + "</div></div>";
  }
  function renderGrid(list) {
    dom.grid.classList.toggle("is-list", state.view === "list");
    // 退出整理必须把 class 摘掉，否则删除钮的过渡动画会残留。
    dom.grid.classList.toggle("is-organize", state.organize);
    const builder = state.view === "list" ? rowHtml : cardHtml;
    dom.grid.innerHTML = list.map(builder).join("");
  }
  function renderEmpty(list) {
    const hasVisible = spaceApps(allSpace()).length > 0;
    const hasAny = state.wall.apps.length > 0;
    const key = String(state.query || "").trim() ? "query" : state.smartFilter ? "smart" :
      !hasAny ? "blank" : !hasVisible ? "kind" : "space";
    const copy = {
      query: [t("emptyQueryTitle"), t("emptyQueryText")],
      smart: [t("emptySmartTitle"), t("emptySmartText")],
      blank: [t("emptyBlankTitle"), t("emptyBlankText")],
      kind: [t("emptyKindTitle"), t("emptyKindText")],
      space: [t("emptySpaceTitle"), t("emptySpaceText")]
    }[key];
    dom.empty.hidden = list.length > 0;
    dom.emptyTitle.textContent = copy[0];
    dom.emptyText.textContent = copy[1];
    emptyStateKey = key;
    if (dom.btnEmptyQuery) {
      dom.btnEmptyQuery.hidden = key !== "query";
      dom.btnEmptyQuery.textContent = t("emptyClearSearch");
    }
    if (dom.btnEmptyReset) {
      dom.btnEmptyReset.hidden = !(key === "smart" || key === "space" || key === "kind");
      dom.btnEmptyReset.textContent = t("emptyViewAll");
    }
    if (dom.btnEmptyScan) {
      dom.btnEmptyScan.hidden = key !== "space";
      dom.btnEmptyScan.textContent = t("emptyScanImport");
    }
    const emptyActions = dom.empty ? dom.empty.querySelector(".empty-actions") : null;
    if (emptyActions) {
      emptyActions.hidden = !(key === "query" || key === "smart" || key === "space" || key === "kind");
    }
    syncSeedButton();
  }
  function renderStatus(list) {
    if (state.organize) dom.statusLeft.textContent = t("statusOrganize");
    else if (dragId) dom.statusLeft.textContent = dropHint && dropHint.place === "merge"
      ? t("statusMerging") : t("statusDragging");
    else dom.statusLeft.textContent = t("statusDefault");
    const count = list ? list.length : visibleApps().length;
    const picked = state.organize ? state.selection.size : 0;
    dom.statusRight.textContent = picked
      ? t("statusCountSelected", { title: currentTitle(), n: count, picked: picked })
      : t("statusCount", { title: currentTitle(), n: count });
  }
  function renderChrome() {
    applyLangChrome();
    const isGrid = state.view === "grid";
    dom.btnGrid.classList.toggle("is-active", isGrid);
    dom.btnGrid.setAttribute("aria-pressed", isGrid ? "true" : "false");
    dom.btnList.classList.toggle("is-active", !isGrid);
    dom.btnList.setAttribute("aria-pressed", isGrid ? "false" : "true");
    dom.btnOrganize.classList.toggle("is-active", state.organize);
    dom.organizeLabel.textContent = state.organize ? t("organizeDone") : t("organize");
    dom.organizeIcon.textContent = state.organize ? "" : "✎";
    if (dom.btnSelectAll) {
      dom.btnSelectAll.hidden = !state.organize;
      dom.btnSelectAll.textContent = allVisibleSelected() ? t("selectNone") : t("selectAll");
    }
    if (dom.btnDeleteSelected) {
      dom.btnDeleteSelected.hidden = !state.organize;
      dom.btnDeleteSelected.textContent = t("deleteSelected", { n: state.selection.size });
      dom.btnDeleteSelected.disabled = state.selection.size === 0;
    }
    if (dom.search.value !== state.query) dom.search.value = state.query;
  }

  // 静态骨架的文案统一在这里刷：index.html 里写中文当默认值，切英文时被覆盖。
  function applyLangChrome() {
    document.documentElement.setAttribute("lang", lang === "zh" ? "zh-CN" : "en");
    if (document.title !== t("brand")) document.title = t("brand");
    if (dom.brandTitle) dom.brandTitle.textContent = t("brand");
    if (dom.sideBrandTitle) dom.sideBrandTitle.textContent = t("brand");
    if (dom.sideBrandSub) dom.sideBrandSub.textContent = t("tagline");
    const scanLabel = '<span aria-hidden="true">📁</span> ' + esc(t("scanBtn"));
    if (dom.btnScan && dom.btnScan.innerHTML !== scanLabel) dom.btnScan.innerHTML = scanLabel;
    if (dom.btnScanSide) dom.btnScanSide.textContent = t("scanSideBtn");
    if (dom.btnTheme) {
      dom.btnTheme.title = t("themeSwitch");
      dom.btnTheme.setAttribute("aria-label", t("themeSwitch"));
    }
    if (dom.btnSettings) {
      dom.btnSettings.title = t("settingsBtn");
      dom.btnSettings.setAttribute("aria-label", t("settingsBtn"));
    }
    if (dom.sideSpacesTitle) dom.sideSpacesTitle.textContent = t("spacesTitle");
    if (dom.sideSmartTitle) dom.sideSmartTitle.textContent = t("smartTitle");
    if (dom.btnNewSpace) {
      dom.btnNewSpace.title = t("newSpace");
      dom.btnNewSpace.setAttribute("aria-label", t("newSpace"));
    }
    if (dom.search) {
      dom.search.placeholder = t("searchPlaceholder");
      dom.search.setAttribute("aria-label", t("searchPlaceholder"));
    }
    if (dom.btnGrid) dom.btnGrid.textContent = t("viewGrid");
    if (dom.btnList) dom.btnList.textContent = t("viewList");
    const viewGroup = document.querySelector(".toolbar .view-toggle");
    if (viewGroup) viewGroup.setAttribute("aria-label", t("viewToggle"));
    if (dom.dropTitle) dom.dropTitle.textContent = t("dropTitle");
    if (dom.dropSub) dom.dropSub.textContent = t("dropSub");
    if (dom.dropHint) dom.dropHint.textContent = t("dropHint");
    // CSS 里用 content 画的提示文案没法直接翻译，通过自定义属性把当前语言传过去。
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--merge-hint", JSON.stringify(t("cardMergeHint")));
    rootStyle.setProperty("--drop-hint", JSON.stringify(t("dropHereHint")));
  }
  function setLang(next) {
    lang = next === "en" ? "en" : "zh";
    try { localStorage.setItem(LANG_KEY, lang); } catch (err) { /* 隐私模式下不持久化，不影响使用 */ }
    applyTheme();
    applyLangChrome();
    if (modalEl) openSettings();
    else scheduleRender();
  }

  // ---------- 主题 ----------
  const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
  const wallTheme = () => (state.wall && state.wall.theme) || "dark";
  function resolvedTheme() {
    const theme = wallTheme();
    if (theme === "system") return media && media.matches ? "light" : "dark";
    return theme;
  }
  function applyTheme() {
    const theme = wallTheme();
    const actual = resolvedTheme();
    if (document.documentElement.getAttribute("data-theme") !== actual) {
      document.documentElement.setAttribute("data-theme", actual);
    }
    const icon = theme === "dark" ? "🌙" : theme === "light" ? "☀️" : "🖥";
    if (dom.btnTheme.textContent !== icon) dom.btnTheme.textContent = icon;
    const name = t({ dark: "themeDark", light: "themeLight", system: "themeSystem" }[theme] || "themeSystem");
    dom.btnTheme.title = t("themeTitle", { name: name });
  }
  function syncLangPicks() {
    if (!modalEl) return;
    modalEl.querySelectorAll("[data-lang-pick]").forEach((btn) => {
      const on = btn.getAttribute("data-lang-pick") === lang;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  function syncThemePicks() {
    if (!modalEl) return;
    modalEl.querySelectorAll("[data-theme-pick]").forEach((btn) => {
      const on = btn.getAttribute("data-theme-pick") === wallTheme();
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  function syncSnapToggle() {
    if (!modalEl) return;
    const btn = modalEl.querySelector("[data-snap-toggle]");
    if (!btn) return;
    btn.textContent = state.snapEnabled ? t("settingsOn") : t("settingsOff");
    btn.classList.toggle("is-active", state.snapEnabled);
    btn.setAttribute("aria-pressed", state.snapEnabled ? "true" : "false");
  }
  function syncKindPicks() {
    if (!modalEl) return;
    modalEl.querySelectorAll("[data-kind-filter]").forEach((btn) => {
      const on = btn.getAttribute("data-kind-filter") === state.kindFilter;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  function setKindFilter(value) {
    if (["all", "desktop", "cli"].indexOf(value) < 0) return;
    Promise.resolve(window.bridge.setAppKindFilter(value))
      .then((settings) => {
        state.kindFilter = (settings && settings.appKindFilter) || value;
        syncKindPicks();
        scheduleRender();
        const label = { all: "kindAll", desktop: "kindOnlyDesktop", cli: "kindOnlyCli" }[state.kindFilter];
        toast(t(label));
      })
      .catch((err) => toast(errText(err), true));
  }
  function setTheme(theme) {
    if (!state.wall) return;
    // commit 会同步执行 mutate（到第一个 await 前），所以紧接着 applyTheme 拿到的是新值。
    commit((wall) => { wall.theme = theme; });
    applyTheme();
    syncThemePicks();
  }

  // ---------- 保存管线 ----------
  function snapshot() {
    try { return JSON.parse(JSON.stringify(state.wall)); } catch (err) { return null; }
  }

  // 乐观更新：先改本地 + 立即重绘，后端失败就整块回滚并红字播报。
  // 绝不静默吞错误——用户以为写进去了、其实没写，是最坏的一种体验。
  async function commit(mutate, options) {
    if (!state.wall || !window.bridge) return false;
    const opts = options || {};
    const before = snapshot();
    try {
      mutate(state.wall);
    } catch (err) {
      toast(errText(err), true);
      return false;
    }
    scheduleRender();
    try {
      const saved = await window.bridge.saveWall(state.wall);
      if (saved && Array.isArray(saved.apps)) state.wall = normalizeWall(saved);
      if (opts.toast) toast(opts.toast);
      scheduleRender();
      return true;
    } catch (err) {
      if (before) state.wall = before;
      scheduleRender();
      toast(t("saveFailed", { msg: errText(err) }), true);
      return false;
    }
  }

  // 描述写回：定位卡片改字段即可，乐观更新与失败回滚都在 commit 里。
  function patchDesc(app, value) {
    commit((wall) => {
      const target = wall.apps.find((item) => item.id === app.id);
      if (target) target.desc = value;
    });
  }
  async function launchApp(app) {
    if (!app || !window.bridge) return;
    try {
      const wall = await window.bridge.launchApp(app.id);
      if (wall && Array.isArray(wall.apps)) state.wall = normalizeWall(wall);
      scheduleRender();
      toast(t(isCli(app) ? "launchedCli" : "launched", { name: app.name }));
    } catch (err) {
      toast(errText(err), true);
    }
  }
  async function revealApp(app) {
    if (!app || !window.bridge) return;
    if (!app.path) { toast(t("noLocation"), true); return; }
    try {
      await window.bridge.revealApp(app.path);
    } catch (err) {
      toast(errText(err), true);
    }
  }

  // ---------- 成员与删除 ----------
  async function toggleMembership(spaceId, appId) {
    const space = findSpace(spaceId);
    if (!space || space.id === ALL) return;
    const wasIn = Array.isArray(space.items) && space.items.indexOf(appId) >= 0;
    await commit((wall) => {
      const target = wall.spaces.find((s) => s.id === spaceId);
      if (!target) return;
      if (!Array.isArray(target.items)) target.items = [];
      const idx = target.items.indexOf(appId);
      if (idx >= 0) target.items.splice(idx, 1);
      else target.items.push(appId);
    });
    toast(wasIn
      ? t("memberRemoved", { name: spaceLabel(space) })
      : t("memberAdded", { name: spaceLabel(space) }));
  }
  /*
   * 把当前空间里的卡片原子地搬到另一个空间：一次 commit 里同时「从当前移出 + 加入目标」。
   * 当前在「全部应用」或智能分组里时没有源空间，退化成纯加入（目标已有则不重复加）。
   */
  async function moveMembership(toSpaceId, appId) {
    const to = findSpace(toSpaceId);
    if (!to || to.id === ALL) return;
    const from = currentSpace();
    const fromCustom = Boolean(from && from.id !== ALL && from.id !== toSpaceId);
    const wasInFrom = fromCustom && Array.isArray(from.items) && from.items.indexOf(appId) >= 0;
    await commit((wall) => {
      if (fromCustom) {
        const src = wall.spaces.find((s) => s.id === from.id);
        if (src && Array.isArray(src.items)) src.items = src.items.filter((id) => id !== appId);
      }
      const dst = wall.spaces.find((s) => s.id === toSpaceId);
      if (dst) {
        if (!Array.isArray(dst.items)) dst.items = [];
        if (dst.items.indexOf(appId) < 0) dst.items.push(appId);
      }
    });
    toast(wasInFrom
      ? t("memberMoved", { from: spaceLabel(from), to: spaceLabel(to) })
      : t("memberAdded", { name: spaceLabel(to) }));
  }
  async function removeFromSpace(spaceId, appId) {
    const space = findSpace(spaceId);
    if (!space) return;
    await commit((wall) => {
      const target = wall.spaces.find((s) => s.id === spaceId);
      if (target && Array.isArray(target.items)) target.items = target.items.filter((id) => id !== appId);
    }, { toast: t("spaceRemoved", { name: spaceLabel(space) }) });
  }
  async function deleteApp(appId) {
    const app = findApp(appId);
    if (!app) return;
    const name = app.name;
    // 真删要顺手清掉所有空间里的引用，否则本地回滚后 items 里会留幽灵 id。
    await commit((wall) => {
      wall.apps = wall.apps.filter((item) => item.id !== appId);
      wall.spaces.forEach((space) => {
        if (Array.isArray(space.items)) space.items = space.items.filter((id) => id !== appId);
      });
    }, { toast: t("deletedOne", { name: name }) });
    state.selection.delete(appId);
  }

  // 整理模式的全选 + 批量删除：一次只写一次盘，只动墙上的记录。
  async function deleteSelected() {
    const ids = Array.from(state.selection);
    if (!ids.length) return;
    await commit((wall) => {
      wall.apps = wall.apps.filter((app) => ids.indexOf(app.id) < 0);
      wall.spaces.forEach((space) => {
        if (Array.isArray(space.items)) space.items = space.items.filter((id) => ids.indexOf(id) < 0);
      });
    }, { toast: t("deletedMany", { n: ids.length }) });
    state.selection.clear();
    scheduleRender();
  }

  // 清空当前空间：「全部应用」= 清整面墙，自定义空间 = 把卡片从列表里移除。
  function clearCurrentSpace() {
    const space = currentSpace();
    if (!space || space.id === ALL) return clearWall();
    const count = spaceApps(space).length;
    if (!count) { toast(t("wallEmpty"), true); return Promise.resolve(false); }
    state.selection.clear();
    return commit((wall) => {
      const target = wall.spaces.find((s) => s.id === space.id);
      if (target) target.items = [];
    }, { toast: t("spaceCleared", { name: spaceLabel(space) }) });
  }

  // 一次清掉墙上所有卡片：只改 apps.json，不动系统里的应用或文件。
  function clearWall() {
    if (!state.wall || !state.wall.apps.length) {
      toast(t("wallEmpty"), true);
      return Promise.resolve(false);
    }
    state.selection.clear();
    return commit((wall) => {
      wall.apps = [];
      wall.spaces.forEach((space) => { if (Array.isArray(space.items)) space.items = []; });
    }, { toast: t("wallCleared") });
  }

  // 删除语义统一在这里：自定义空间 = 移出空间；「全部应用」= 真删卡片。
  function removeSmart(appId) {
    if (!state.wall) return;
    return state.currentSpaceId === ALL ? deleteApp(appId) : removeFromSpace(state.currentSpaceId, appId);
  }

  // ---------- 行内编辑 ----------
  // 输入时就截断：maxlength 会挡住粘贴导致内容悄悄丢失，所以自己在 input 里裁，
  // 超限瞬间给 .is-over 反馈（裁完就变短了，用户得知道发生过截断）。
  function bindLimit(input, counter) {
    const sync = () => {
      const over = input.value.length > LIMIT;
      if (over) input.value = input.value.slice(0, LIMIT);
      counter.textContent = input.value.length + "/" + LIMIT;
      counter.classList.toggle("is-over", over);
      input.classList.toggle("is-over", over);
    };
    input.addEventListener("input", sync);
    input.addEventListener("paste", () => window.setTimeout(sync, 0)); // 粘贴时 value 还没更新
    sync();
  }
  function beginInline(cardEl, app) {
    if (!cardEl || !app || cardEl.querySelector(".desc-edit")) return;
    const oldDesc = cardEl.querySelector(".card-desc");
    if (!oldDesc) return;
    const wrap = document.createElement("div");
    wrap.className = "desc-edit";
    wrap.innerHTML = '<textarea class="desc-input" rows="2" maxlength="' + LIMIT +
      '" placeholder="' + esc(t("descPlaceholder")) + '"></textarea>' +
      '<div class="desc-meta"><span class="desc-hint">' + esc(t("descHintInline")) + "</span>" +
      '<span class="desc-count">0/' + LIMIT + "</span></div>";
    const input = wrap.querySelector(".desc-input");
    input.value = app.desc || "";
    oldDesc.replaceWith(wrap);
    bindLimit(input, wrap.querySelector(".desc-count"));
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const value = save ? input.value.slice(0, LIMIT).trim() : app.desc || "";
      const descEl = document.createElement("div");
      descEl.className = "card-desc" + (value ? "" : " is-empty");
      descEl.innerHTML = value ? mark(value, state.query) : esc(t("cardNoDesc"));
      wrap.replaceWith(descEl);
      if (!save || value === (app.desc || "")) return;
      // 交给 commit：乐观更新 + 失败回滚，重绘会把真实状态显示出来。
      patchDesc(app, value);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener("blur", () => finish(true));
  }

  // ---------- 弹层 ----------
  function openModal(inner) {
    closeModal();
    dom.modalRoot.innerHTML = '<div class="modal-backdrop">' + inner + "</div>";
    modalEl = dom.modalRoot.firstElementChild;
    // 点遮罩关闭；点 .modal 内部不关。
    modalEl.addEventListener("click", (e) => { if (e.target === modalEl) closeModal(); });
    return modalEl;
  }
  function closeModal() {
    if (dom.modalRoot.firstChild) dom.modalRoot.innerHTML = "";
    modalEl = null;
  }
  function wireClose(el) {
    const x = el.querySelector(".modal-x");
    if (x) x.addEventListener("click", closeModal);
  }
  // 详情里的多选 chip：data-key 是分类名或空间 id，data-group 区分两组。
  function chipHtml(label, on, key, group) {
    return '<button type="button" class="chip' + (on ? " is-on" : "") + '" data-chip="' + esc(key) +
      '" data-group="' + group + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(label) + "</button>";
  }
  function toggleChipClass(btn) {
    const on = btn.classList.toggle("is-on");
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    return on;
  }

  // ---------- 详情弹层 ----------
  function openDetail(appId) {
    const app = findApp(appId);
    if (!app) return;
    const facts = [[t("detailType"), isCli(app) ? t("kindCliApp") : t("kindDesktopApp")],
      [t("detailPath"), app.path], [t("detailExec"), app.exec],
      [t("detailVersion"), app.version ? "v" + app.version : ""],
      [t("detailUsed"), usageLabel(app)]]
      .map(([label, value]) => "<div><span>" + esc(label) + "</span><code>" + esc(value || "—") + "</code></div>").join("");
    const el = openModal('<div class="modal"><div class="modal-head"><div class="detail-head">' +
      '<div class="detail-icon' + iconClass(app) + '">' + iconInner(app) + "</div>" +
      '<div class="detail-meta"><strong>' + esc(app.name) + "</strong><span>" + esc(appCategories(app).map(catLabel).join(" · ")) +
      " · " + esc(t("notInstalledNote")) + " · " + esc(app.size || "—") + "</span></div></div>" +
      '<button type="button" class="modal-x" aria-label="' + esc(t("close")) + '">✕</button></div><div class="modal-body">' +
      '<div class="detail-desc"><textarea class="desc-input" rows="3" maxlength="' + LIMIT +
      '" placeholder="' + esc(t("descPlaceholder")) + '"></textarea>' +
      '<div class="desc-meta"><span class="desc-hint">' + esc(t("descHintDetail")) + "</span>" +
      '<span class="desc-count">0/' + LIMIT + '</span></div></div>' +
      '<div class="chip-section"><div class="chip-title">' + esc(t("detailCats")) + '</div><div class="chip-list" id="detailCats">' +
      CATEGORIES.map((c) => chipHtml(c, appCategories(app).indexOf(c) >= 0, c, "cat")).join("") +
      '</div></div><div class="chip-section"><div class="chip-title">' + esc(t("detailSpaces")) + '</div><div class="chip-list" id="detailSpaces">' +
      state.wall.spaces.filter((s) => s.id !== ALL).map((s) =>
        chipHtml(s.name, Array.isArray(s.items) && s.items.indexOf(appId) >= 0, s.id, "space")).join("") +
      "</div></div>" +
      '<div class="detail-facts">' + facts + "</div></div>" +
      '<div class="modal-foot"><button type="button" class="btn primary" data-act="launch">' + esc(launchLabel(app)) + '</button>' +
      '<button type="button" class="btn ghost" data-act="reveal">' + esc(t("reveal")) + '</button>' +
      '<button type="button" class="btn ghost" data-act="save">' + esc(t("save")) + "</button></div>");
    wireClose(el);
    const input = el.querySelector(".desc-input");
    input.value = app.desc || "";
    bindLimit(input, el.querySelector(".desc-count"));
    const saveDesc = () => {
      const value = input.value.slice(0, LIMIT).trim();
      if (value === (app.desc || "")) { toast(t("noChange")); return; }
      // 先同步本地再落盘：连着点两次「保存」时，第二次的比对才拿得到新值。
      app.desc = value;
      patchDesc(app, value);
      toast(t("descSaved"));
    };
    el.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-chip]");
      if (chip) {
        const key = chip.getAttribute("data-chip");
        const group = chip.getAttribute("data-group");
        const on = toggleChipClass(chip);
        if (group === "cat") {
          // 至少保留一个分类：取消最后一个时回滚并提示。
          if (!on && el.querySelectorAll('#detailCats .chip.is-on').length === 0) {
            toggleChipClass(chip);
            toast(t("catLeastOne"), true);
            return;
          }
          commit((wall) => {
            const target = wall.apps.find((item) => item.id === appId);
            if (!target) return;
            const list = appCategories(target).slice();
            const idx = list.indexOf(key);
            if (on && idx < 0) list.push(key);
            else if (!on && idx >= 0) list.splice(idx, 1);
            target.categories = list;
            if (list.length) target.category = list[0];
          });
        } else {
          toggleMembership(key, appId);
        }
        return;
      }
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.getAttribute("data-act");
      if (act === "launch") launchApp(app);
      else if (act === "reveal") revealApp(app);
      else if (act === "save") saveDesc();
    });
    // ⌘/Ctrl+Enter 保存，手不用离开键盘。
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); saveDesc(); }
    });
    window.setTimeout(() => { if (document.activeElement !== input) input.focus(); }, 30);
  }

  // ---------- 右键菜单 ----------
  function closeMenu() {
    if (dom.menuRoot.firstChild) dom.menuRoot.innerHTML = "";
    menuEl = null;
  }
  function openMenu(x, y, appId) {
    const app = findApp(appId);
    if (!app) return;
    closeMenu();
    const space = currentSpace();
    const inCustom = Boolean(space && space.id !== ALL);
    const customs = state.wall.spaces.filter((s) => s.id !== ALL);
    let sub = "";
    if (!customs.length) {
      sub = '<div class="ctx-item" aria-disabled="true" style="opacity:.5">' + esc(t("ctxNoSpaces")) + "</div>";
    } else {
      customs.forEach((s) => {
        const has = Array.isArray(s.items) && s.items.indexOf(appId) >= 0;
        sub += '<div class="ctx-item' + (has ? " is-on" : "") + '" data-toggle="' + esc(s.id) + '">' +
          esc(s.name) + (has ? " ✓" : "") + "</div>";
      });
    }
    let moveSub = "";
    {
      const targets = customs.filter((s) => s.id !== state.currentSpaceId &&
        (inCustom || !(Array.isArray(s.items) && s.items.indexOf(appId) >= 0)));
      if (!targets.length) {
        moveSub = '<div class="ctx-item" aria-disabled="true" style="opacity:.5">' +
          esc(customs.length ? t("ctxMoveNoTarget") : t("ctxNoSpaces")) + "</div>";
      } else {
        targets.forEach((s) => {
          moveSub += '<div class="ctx-item" data-move="' + esc(s.id) + '">' + esc(s.name) + "</div>";
        });
      }
    }
    dom.menuRoot.innerHTML = '<div class="ctx" role="menu">' +
      '<div class="ctx-item" data-act="edit">' + esc(t("ctxEdit")) + "</div>" +
      '<div class="ctx-item" data-act="launch">' + esc(launchLabel(app)) + "</div>" +
      '<div class="ctx-item" data-act="reveal">' + esc(t("ctxReveal")) + '</div>' +
      '<div class="ctx-item has-sub" data-act="sub">' + esc(t("ctxAddSpace")) + '<span class="ctx-arrow" aria-hidden="true">▸</span>' +
      '<div class="ctx-sub">' + sub + "</div></div>" +
      '<div class="ctx-item has-sub" data-act="move">' + esc(t("ctxMoveSpace")) + '<span class="ctx-arrow" aria-hidden="true">▸</span>' +
      '<div class="ctx-sub">' + moveSub + "</div></div>" +
      '<div class="ctx-item" data-act="unlink"' + (inCustom ? "" : ' aria-disabled="true" style="opacity:.45"') +
      ">" + esc(t("ctxRemoveSpace")) + "</div>" +
      '<div class="ctx-item danger" data-act="delete">' + esc(t("ctxDelete")) + "</div></div>";
    menuEl = dom.menuRoot.firstElementChild;
    // 定位钳制：菜单贴边会溢出窗口，量一次尺寸再夹回可视区。
    menuEl.style.position = "fixed";
    menuEl.style.left = "0px";
    menuEl.style.top = "0px";
    const rect = menuEl.getBoundingClientRect();
    const pad = 8;
    menuEl.style.left = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad)) + "px";
    menuEl.style.top = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad)) + "px";
    // 子菜单默认往右弹，靠右边缘时整块被窗口裁掉；先量一次，超出就整菜单改往左弹，
    // 纵向超出下边时把子菜单往上挪（量的是实际高度，CSS 上限 280px）。
    const subs = menuEl.querySelectorAll(".ctx-sub");
    subs.forEach((sub) => { sub.style.display = "block"; });
    let flipSub = false;
    subs.forEach((sub) => {
      if (sub.getBoundingClientRect().right > window.innerWidth - pad) flipSub = true;
    });
    if (flipSub) menuEl.classList.add("is-sub-left");
    subs.forEach((sub) => {
      let subRect = sub.getBoundingClientRect();
      if (subRect.left < pad) {
        sub.style.right = "auto";
        sub.style.marginRight = "0";
        sub.style.left = (sub.offsetLeft + (pad - subRect.left)) + "px";
        subRect = sub.getBoundingClientRect();
      }
      const overflow = subRect.bottom - (window.innerHeight - pad);
      if (overflow > 0) {
        const shift = Math.min(overflow, Math.max(0, subRect.top - pad));
        if (shift > 0) sub.style.top = (sub.offsetTop - shift) + "px";
      }
      sub.style.display = "";
    });
    menuEl.addEventListener("click", (e) => {
      const move = e.target.closest("[data-move]");
      if (move) {
        e.stopPropagation();
        const spaceId = move.getAttribute("data-move");
        closeMenu();
        moveMembership(spaceId, appId);
        return;
      }
      const toggle = e.target.closest("[data-toggle]");
      if (toggle) {
        e.stopPropagation();
        const spaceId = toggle.getAttribute("data-toggle");
        closeMenu();
        toggleMembership(spaceId, appId);
        return;
      }
      const item = e.target.closest(".ctx-item");
      if (!item || item.getAttribute("data-act") === "sub" || item.getAttribute("data-act") === "move") return;
      const act = item.getAttribute("data-act");
      if (act === "edit") { closeMenu(); openDetail(appId); }
      else if (act === "launch") { closeMenu(); launchApp(app); }
      else if (act === "reveal") { closeMenu(); revealApp(app); }
      else if (act === "unlink") {
        closeMenu();
        if (inCustom) removeFromSpace(space.id, appId);
        else toast(t("ctxAllSpaceLocked"), true);
      } else if (act === "delete") {
        // 内联二次确认：第一次点击把文案换成问句，第二次才真删。
        if (item.getAttribute("data-confirm") === "1") { closeMenu(); removeSmart(appId); }
        else {
          item.setAttribute("data-confirm", "1");
          item.textContent = t("ctxDeleteConfirm", { name: app.name });
        }
      }
    });
  }

  // ---------- 空间 ----------
  // preset 用于「拖两张卡片组合」：预填名称并直接带上成员。
  function openNewSpace(preset) {
    const seed = preset || {};
    const seedItems = Array.isArray(seed.items) ? seed.items.slice() : [];
    const title = seedItems.length ? t("groupSpace") : t("newSpace");
    const el = openModal('<div class="modal"><div class="modal-head"><strong>' + esc(title) + '</strong>' +
      '<button type="button" class="modal-x" aria-label="' + esc(t("close")) + '">✕</button></div>' +
      '<div class="modal-body">' +
      '<input class="input" id="spaceNameInput" type="text" maxlength="24" placeholder="' + esc(t("spacePlaceholder")) + '" spellcheck="false">' +
      '<p style="margin:10px 0 0;opacity:.65;font-size:12px">' + esc(t("spaceNote")) + '</p></div>' +
      '<div class="modal-foot"><button type="button" class="btn ghost" data-act="cancel">' + esc(t("cancel")) + '</button>' +
      '<button type="button" class="btn primary" data-act="create">' + esc(t("create")) + '</button></div></div>');
    wireClose(el);
    const input = el.querySelector("#spaceNameInput");
    input.value = seed.name ? String(seed.name).slice(0, 24) : "";
    input.focus();
    input.select();
    const create = async () => {
      const name = input.value.trim();
      if (!name) { toast(t("spaceNeedName"), true); input.focus(); return; }
      // 老 webview 没有 randomUUID 也得能建空间。
      const id = window.crypto && typeof window.crypto.randomUUID === "function"
        ? "sp-" + window.crypto.randomUUID() : "sp-" + Date.now();
      const color = paletteColor(name);
      closeModal();
      const ok = await commit((wall) => { wall.spaces.push({ id: id, name: name, color: color, items: seedItems.slice() }); });
      if (!ok) return;
      state.currentSpaceId = id;
      state.smartFilter = null;
      scheduleRender();
      toast(seedItems.length
        ? t("spaceSeeded", { n: seedItems.length, name: name })
        : t("spaceCreated", { name: name }));
    };
    el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      if (btn.getAttribute("data-act") === "cancel") closeModal();
      else create();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); create(); }
    });
  }
  // 删除空间只动 wall.spaces：卡片只是被引用，留在墙上；后端 normalize 也会清悬空引用。
  async function deleteSpace(spaceId) {
    const space = findSpace(spaceId);
    if (!space || space.id === ALL) return;
    const name = spaceLabel(space);
    const el = openModal('<div class="modal"><div class="modal-head"><strong>' + esc(t("spaceDel", { name: name })) + '</strong>' +
      '<button type="button" class="modal-x" aria-label="' + esc(t("close")) + '">✕</button></div>' +
      '<div class="modal-body"><p style="margin:0;opacity:.75;font-size:13px">' + esc(t("spaceDelConfirm", { name: name })) + '</p></div>' +
      '<div class="modal-foot"><button type="button" class="btn ghost" data-act="cancel">' + esc(t("cancel")) + '</button>' +
      '<button type="button" class="btn danger" data-act="confirm">' + esc(t("delete")) + '</button></div></div>');
    wireClose(el);
    el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.getAttribute("data-act");
      if (act === "cancel") { closeModal(); return; }
      closeModal();
      commit((wall) => {
        wall.spaces = wall.spaces.filter((s) => s.id !== spaceId);
      }).then((ok) => {
        if (!ok) return;
        if (state.currentSpaceId === spaceId) state.currentSpaceId = ALL;
        state.smartFilter = null;
        scheduleRender();
        toast(t("spaceDeleted", { name: name }));
      });
    });
  }
  function switchSpace(spaceId) {
    state.currentSpaceId = spaceId;
    // 换空间就清掉智能分组，否则「工作台 ∩ 几乎忘了」可能空得莫名其妙。
    state.smartFilter = null;
    // 跨空间的多选没有意义，顺手清掉，免得删到别处看不见的卡片。
    state.selection.clear();
    // 确认态属于上一个列表，换列表就收回，别让一张卡被清空。
    if (clearAllArmed) disarmClearAll(false);
    scheduleRender();
  }
  function toggleSmart(key) {
    // 再点一次已选中的分组 = 取消，回到全部。
    state.smartFilter = state.smartFilter === key ? null : key;
    state.selection.clear();
    scheduleRender();
  }

  // ---------- 排序拖拽 ----------
  // 把 list 里的 source 移到 target 的前面/后面；list 的元素可以是 App 也可以是 id 字符串。
  function moveInList(list, sourceId, targetId, place, idOf) {
    const from = list.findIndex((item) => idOf(item) === sourceId);
    if (from < 0) return;
    const moved = list.splice(from, 1)[0];
    let to = list.findIndex((item) => idOf(item) === targetId);
    if (to < 0) {
      list.splice(from, 0, moved); // 目标不见了：原样放回，别把卡片吞掉
      return;
    }
    if (place === "after") to += 1;
    list.splice(to, 0, moved);
  }
  // 任意空间都能排序：「全部应用」按 wall.apps 的顺序，自建空间按 items 的顺序。
  function reorder(sourceId, targetId, place) {
    const space = currentSpace();
    if (!space) return;
    commit((wall) => {
      if (space.id === ALL) {
        moveInList(wall.apps, sourceId, targetId, place, (app) => app.id);
        return;
      }
      const target = wall.spaces.find((s) => s.id === space.id);
      if (!target) return;
      if (!Array.isArray(target.items)) target.items = [];
      moveInList(target.items, sourceId, targetId, place, (id) => id);
    });
  }
  // 拖到另一张卡片中间 = 组合成一个新空间（像手机上把两个图标拖到一起成文件夹）。
  // 名称交给用户填，默认用被压住那张卡片的名字，回车即可。
  function groupApps(sourceId, targetId) {
    const source = findApp(sourceId);
    const target = findApp(targetId);
    if (!source || !target) return;
    openNewSpace({ name: target.name, items: [targetId, sourceId] });
  }
  function clearDropTargets() {
    dom.grid.querySelectorAll(".drop-target, .is-merge").forEach((el) => {
      el.classList.remove("drop-target", "is-merge", "is-before", "is-after");
    });
  }
  function clearDragging() {
    dom.grid.querySelectorAll(".is-dragging").forEach((el) => el.classList.remove("is-dragging"));
    dom.grid.classList.remove("is-dragging");
    if (dragId) {
      // dragend 之后浏览器可能补发一次 click，用短标记吞掉它，免得拖完弹详情。
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 250);
    }
    dragId = null;
    dropHint = null;
    dragRects.clear();
    clearDropTargets();
    renderStatus();
  }

  // ---------- 拖放导入 ----------
  const showOverlay = () => { if (dom.dropOverlay) dom.dropOverlay.hidden = false; };
  const hideOverlay = () => { if (dom.dropOverlay) dom.dropOverlay.hidden = true; };
  // 新卡片像手机上刚装好的 App 一样闪一下，并滚到第一张，用户立刻知道它落在哪。
  function flashNewCards(ids) {
    if (!Array.isArray(ids) || !ids.length) return;
    if (newCardTimer) window.clearTimeout(newCardTimer);
    window.requestAnimationFrame(() => {
      const nodes = ids
        .map((id) => dom.grid.querySelector('[data-id="' + id + '"]'))
        .filter(Boolean);
      if (!nodes.length) return;
      nodes.forEach((node) => node.classList.add("is-new"));
      try { nodes[0].scrollIntoView({ behavior: "smooth", block: "center" }); } catch (err) { /* 旧 webview 不支持 */ }
      newCardTimer = window.setTimeout(() => {
        nodes.forEach((node) => node.classList.remove("is-new"));
        newCardTimer = 0;
      }, 3200);
    });
  }
  const spaceTargetId = () => (state.currentSpaceId === ALL ? null : state.currentSpaceId);
  // 新卡片进入「安装中」：图标区转圈、文案显示进度，直到后台补全完成或超时。
  const installTimers = new Map();
  function markInstalling(ids) {
    if (!Array.isArray(ids)) return;
    ids.forEach((id) => {
      state.installingIds.add(id);
      // 兜底：补全失败也不能一直转圈，8 秒后强制结束。
      if (installTimers.has(id)) window.clearTimeout(installTimers.get(id));
      installTimers.set(id, window.setTimeout(() => finishInstalling(id), 8000));
    });
  }
  function finishInstalling(id) {
    if (!state.installingIds.delete(id)) return;
    if (installTimers.has(id)) { window.clearTimeout(installTimers.get(id)); installTimers.delete(id); }
    scheduleRender();
  }
  function finishInstallingAll(ids) {
    if (!Array.isArray(ids)) return;
    ids.forEach(finishInstalling);
  }
  function hasFiles(e) {
    const dt = e && e.dataTransfer;
    if (!dt || !dt.types) return false;
    for (let i = 0; i < dt.types.length; i += 1) if (dt.types[i] === "Files") return true;
    return false;
  }
  async function importDropped(paths) {
    if (!paths || !paths.length) {
      toast(t("dropNoPath"), true);
      return;
    }
    try {
      const hits = await window.bridge.scanDropped(paths);
      if (!hits || !hits.length) { toast(t("dropNothing"), true); return; }
      const result = await window.bridge.importApps(hits, spaceTargetId());
      if (result && result.wall && Array.isArray(result.wall.apps)) state.wall = normalizeWall(result.wall);
      const fresh = result && Array.isArray(result.freshIds) ? result.freshIds : [];
      markInstalling(fresh);
      scheduleRender();
      const hidden = state.kindFilter !== "all" && hits.some((hit) =>
        (hit.kind === "cli" ? "cli" : "desktop") !== state.kindFilter);
      flashNewCards(fresh);
      toast(t("imported", {
        added: result ? result.added : hits.length,
        skipped: result ? result.skipped : 0
      }) + (hidden ? t("importedHidden") : ""));
      // 卡片已经上墙，慢活（解析快捷方式/图标/大小）挪到后台，拿到结果再收起安装态。
      if (typeof window.bridge.resolveDropped === "function") {
        try {
          const enriched = await window.bridge.resolveDropped(hits);
          if (enriched && Array.isArray(enriched.apps)) {
            state.wall = normalizeWall(enriched);
            finishInstallingAll(fresh);
            scheduleRender();
          }
        } catch (err) { /* 补全失败由超时兜底收起安装态，卡片已可用 */ }
      }
    } catch (err) {
      toast(errText(err), true);
    }
  }
  function bindDrop() {
    // 拖到窗口时主区高亮成落点，松手后落点上的新卡片再闪一下。
    const setDropHover = (on) => {
      if (on) showOverlay(); else hideOverlay();
      if (dom.grid) dom.grid.classList.toggle("is-drop-target", on);
    };
    // 原生（Tauri）：能拿真实路径，走 scanDropped → importApps。
    if (window.bridge && typeof window.bridge.onDragDrop === "function") {
      window.bridge.onDragDrop({
        enter: () => setDropHover(true),
        leave: () => setDropHover(false),
        drop: (paths) => { setDropHover(false); importDropped(paths); }
      });
    }
    // 浏览器预览只有 HTML5 DnD，拿不到路径，只能做视觉反馈 + 一句提示。
    // 用 dragDepth 计数，否则掠过子元素会疯狂 enter/leave 闪屏。
    if (window.bridge && window.bridge.isTauri) return;
    document.addEventListener("dragenter", (e) => {
      if (!hasFiles(e)) return;
      dragDepth += 1;
      setDropHover(true);
    });
    document.addEventListener("dragover", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // 不阻止默认行为，drop 事件根本不会来
    });
    document.addEventListener("dragleave", (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDropHover(false);
    });
    document.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      setDropHover(false);
      if (!window.bridge.isTauri) toast(t("dropPreviewOnly"), true);
    });
  }

  // ---------- 扫描面板 ----------
  function isKnownName(hit) {
    const name = String(hit.name || "").toLowerCase();
    return state.wall.apps.some((app) => String(app.name || "").toLowerCase() === name || app.id === hit.id);
  }
  function updateScanSummary() {
    if (!scanState || !modalEl) return;
    const summary = modalEl.querySelector("#scanSummary");
    const importBtn = modalEl.querySelector('[data-act="import"]');
    const picked = scanState.selected.size;
    if (summary) summary.textContent = t("scanSummary", { found: scanState.hits.length, picked: picked });
    if (importBtn) {
      importBtn.textContent = t("scanImport", { n: picked });
      importBtn.disabled = picked === 0 || scanState.busy;
    }
  }
  function renderScanList() {
    if (!scanState || !modalEl) return;
    const listEl = modalEl.querySelector("#scanList");
    if (!listEl) return;
    // 空/加载态也复用 .scan-row，不发明新类名。
    if (scanState.busy && !scanState.hits.length) {
      listEl.innerHTML = '<div class="scan-row"><span class="scan-main">' +
        '<span class="scan-name">' + esc(t("scanning")) + '</span></span></div>';
      return;
    }
    if (!scanState.hits.length) {
      listEl.innerHTML = '<div class="scan-row"><span class="scan-main"><span class="scan-name">' + esc(t("scanEmpty")) + "</span>" +
        '<span class="scan-path">' + esc(t("scanEmptyHint")) + '</span></span></div>';
      return;
    }
    listEl.innerHTML = scanState.hits.map((hit, index) => {
      const known = isKnownName(hit);
      const checked = scanState.selected.has(index);
      return '<label class="scan-row' + (known ? " is-known" : "") + '">' +
        '<input type="checkbox" class="scan-check" data-idx="' + index + '"' +
        (checked ? " checked" : "") + (known ? " disabled" : "") + ">" +
        '<span class="scan-icon' + iconClass(hit) + '">' + iconInner(hit) + "</span>" +
        '<span class="scan-main"><span class="scan-name">' + esc(hit.name) +
        '<span class="kind-tag' + (hit.kind === "cli" ? " is-cli" : "") + '">' +
        esc(hit.kind === "cli" ? t("kindCli") : t("kindDesktop")) + "</span>" +
        (hit.version ? '<span class="kind-tag">v' + esc(hit.version) + "</span>" : "") + "</span>" +
        '<span class="scan-path">' + esc(hit.path || "") + "</span></span>" +
        '<span class="scan-size">' + esc(hit.size || "—") + "</span>" +
        (known ? '<span class="scan-known">' + esc(t("scanKnown")) + "</span>" : "") + "</label>";
    }).join("");
    updateScanSummary();
  }
  function openScan() {
    scanState = { hits: [], selected: new Set(), busy: false };
    const el = openModal('<div class="modal wide"><div class="modal-head"><strong>' + esc(t("scanTitle")) + '</strong>' +
      '<button type="button" class="modal-x" aria-label="' + esc(t("close")) + '">✕</button></div><div class="modal-body">' +
      '<p style="margin:0 0 6px;opacity:.7;font-size:13px">' + esc(t("scanIntro")) + "</p>" +
      '<p style="margin:0 0 12px;opacity:.5;font-size:11.5px">' + esc(t("scanSkipNote")) + "</p>" +
      '<div class="scan-form"><input class="input" id="scanPath" type="text" spellcheck="false" ' +
      'placeholder="' + esc(t("scanPlaceholder")) + '">' +
      '<button type="button" class="btn ghost" data-act="pick">' + esc(t("scanPick")) + '</button>' +
      '<button type="button" class="btn primary" data-act="scan">' + esc(t("scanRun")) + '</button></div>' +
      '<div class="scan-list" id="scanList"></div></div><div class="modal-foot">' +
      '<div class="scan-summary" id="scanSummary">' + esc(t("scanSummary", { found: 0, picked: 0 })) + '</div>' +
      '<button type="button" class="btn ghost" data-act="cancel">' + esc(t("cancel")) + '</button>' +
      '<button type="button" class="btn primary" data-act="import" disabled>' + esc(t("scanImport", { n: 0 })) + '</button></div></div>');
    wireClose(el);
    const pathInput = el.querySelector("#scanPath");
    const scanBtn = el.querySelector('[data-act="scan"]');
    renderScanList();

    const runScan = async () => {
      if (scanState.busy) return;
      scanState.busy = true;
      scanBtn.disabled = true;
      scanBtn.textContent = t("scanning");
      renderScanList();
      try {
        // 空路径交给后端走默认目录（scan_folder 的 path:null 分支）。
        const hits = await window.bridge.scanFolder(pathInput.value.trim() || null);
        scanState.hits = Array.isArray(hits) ? hits : [];
        scanState.selected = new Set();
        // 已在墙上的默认不勾选，省得用户以为会重复导入。
        scanState.hits.forEach((hit, index) => { if (!isKnownName(hit)) scanState.selected.add(index); });
      } catch (err) {
        scanState.hits = [];
        scanState.selected = new Set();
        toast(errText(err), true);
      } finally {
        scanState.busy = false;
        scanBtn.disabled = false;
        scanBtn.textContent = t("scanRun");
        renderScanList();
      }
    };

    const runImport = async () => {
      if (!scanState.selected.size) return;
      const picked = [];
      scanState.selected.forEach((index) => { if (scanState.hits[index]) picked.push(scanState.hits[index]); });
      const importBtn = el.querySelector('[data-act="import"]');
      importBtn.disabled = true;
      importBtn.textContent = t("scanImporting");
      try {
        const result = await window.bridge.importApps(picked, spaceTargetId());
        if (result && result.wall && Array.isArray(result.wall.apps)) state.wall = normalizeWall(result.wall);
        scheduleRender();
        closeModal();
        flashNewCards(result && result.freshIds);
        toast(t("imported", {
          added: result ? result.added : 0,
          skipped: result ? result.skipped : 0
        }));
      } catch (err) {
        importBtn.disabled = false;
        updateScanSummary();
        toast(errText(err), true);
      }
    };

    el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.getAttribute("data-act");
      if (act === "pick") {
        if (!window.bridge.isTauri) { toast(t("pickerPreviewOnly"), true); return; }
        window.bridge.pickFolder()
          .then((folder) => { if (folder) pathInput.value = folder; })
          .catch((err) => toast(errText(err), true));
      } else if (act === "scan") runScan();
      else if (act === "cancel") closeModal();
      else if (act === "import") runImport();
    });
    // 结果行的勾选是委托的：列表每次重绘都会重建 DOM。
    el.addEventListener("change", (e) => {
      const box = e.target.closest(".scan-check");
      if (!box || !scanState) return;
      const index = Number(box.getAttribute("data-idx"));
      if (box.checked) scanState.selected.add(index);
      else scanState.selected.delete(index);
      updateScanSummary();
    });
    pathInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); runScan(); }
    });
    pathInput.focus();
  }

  // ---------- 设置 ----------
  function openSettings() {
    const el = openModal('<div class="modal"><div class="modal-head"><strong>' + esc(t("settingsTitle")) + '</strong>' +
      '<button type="button" class="modal-x" aria-label="' + esc(t("close")) + '">✕</button></div>' +
      '<div class="modal-body"><div class="detail-facts">' +
      '<div><span>' + esc(t("settingsDataFile")) + '</span><code id="setDataPath">' + esc(t("settingsLoading")) + '</code></div>' +
      '<div><span>' + esc(t("settingsApps")) + '</span><code>' +
      esc(t("settingsCount", { visible: spaceApps(allSpace()).length, total: state.wall.apps.length })) +
      '</code></div>' +
      '<div><span>' + esc(t("appVersionLabel")) + '</span><code id="setAppVersion">' +
      esc(appVersionText || t("settingsLoading")) + '</code></div></div>' +
      '<div style="display:flex;gap:12px;align-items:center;margin-top:16px">' +
      '<span style="font-size:12px;opacity:.65">' + esc(t("settingsLanguage")) + '</span>' +
      '<div class="view-toggle" role="group" aria-label="' + esc(t("settingsLanguage")) + '">' +
      '<button type="button" class="seg" data-lang-pick="zh">中文</button>' +
      '<button type="button" class="seg" data-lang-pick="en">English</button></div></div>' +
      '<div style="display:flex;gap:12px;align-items:center;margin-top:12px">' +
      '<span style="font-size:12px;opacity:.65">' + esc(t("settingsTheme")) + '</span>' +
      '<div class="view-toggle" role="group" aria-label="' + esc(t("settingsTheme")) + '">' +
      '<button type="button" class="seg" data-theme-pick="dark">' + esc(t("themeDark")) + '</button>' +
      '<button type="button" class="seg" data-theme-pick="light">' + esc(t("themeLight")) + '</button>' +
      '<button type="button" class="seg" data-theme-pick="system">' + esc(t("themeSystem")) + '</button></div></div>' +
      '<div style="display:flex;gap:12px;align-items:center;margin-top:12px;flex-wrap:wrap">' +
      '<span style="font-size:12px;opacity:.65">' + esc(t("settingsShow")) + '</span>' +
      '<div class="view-toggle" role="group" aria-label="' + esc(t("settingsShow")) + '">' +
      '<button type="button" class="seg" data-kind-filter="desktop">' + esc(t("settingsDesktop")) + '</button>' +
      '<button type="button" class="seg" data-kind-filter="cli">' + esc(t("settingsCli")) + '</button>' +
      '<button type="button" class="seg" data-kind-filter="all">' + esc(t("settingsBoth")) + '</button></div>' +
      '<span style="font-size:11px;opacity:.55">' + esc(t("settingsShowNote")) + '</span></div>' +
      // 浏览器预览没有真实窗口，这个开关对预览没意义，直接不显示。
      (window.bridge && window.bridge.isTauri ?
        '<div style="display:flex;gap:12px;align-items:center;margin-top:12px">' +
        '<span style="font-size:12px;opacity:.65">' + esc(t("settingsSnap")) + '</span>' +
        '<button type="button" class="seg" data-snap-toggle></button>' +
        '<span style="font-size:11px;opacity:.55">' + esc(t("settingsSnapNote")) + '</span></div>' : '') +
      (window.bridge && window.bridge.isTauri && typeof window.bridge.checkForUpdate === "function" ?
        '<div style="display:flex;gap:12px;align-items:center;margin-top:12px;flex-wrap:wrap">' +
        '<span style="font-size:12px;opacity:.65">' + esc(t("settingsUpdate")) + '</span>' +
        '<button type="button" class="btn primary" data-update-check>' + esc(t("settingsUpdate")) + '</button>' +
        '<span id="updateStatus" class="update-status" aria-live="polite"></span></div>' : '') +
      '</div>' +
      '<div class="modal-foot"><button type="button" class="btn ghost" data-act="close">' +
      esc(t("close")) + '</button></div></div>');
    wireClose(el);
    syncLangPicks();
    syncThemePicks();
    syncKindPicks();
    syncSnapToggle();
    const pathEl = el.querySelector("#setDataPath");
    if (!window.bridge || !window.bridge.isTauri) {
      pathEl.textContent = t("settingsPreviewPath");
    } else if (typeof window.bridge.probeReport !== "function") {
      pathEl.textContent = t("settingsDesktopOnly");
    } else {
      // 探针可能不存在或失败，失败别让「读取中…」永远挂着。
      Promise.resolve().then(() => window.bridge.probeReport())
        .then((probe) => { pathEl.textContent = (probe && probe.dataFile) || t("settingsDesktopNoPath"); })
        .catch(() => { pathEl.textContent = t("settingsDesktopError"); });
    }
    const verEl = el.querySelector("#setAppVersion");
    if (verEl && !appVersionText) {
      loadAppVersion().then(() => { if (verEl) verEl.textContent = appVersionText || "—"; });
    }
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-update-check]")) { runUpdateCheck(el); return; }
      const snapToggle = e.target.closest("[data-snap-toggle]");
      if (snapToggle) {
        const next = !state.snapEnabled;
        Promise.resolve(window.bridge.setSnapEnabled(next))
          .then((status) => {
            state.snapEnabled = Boolean(status && status.enabled);
            syncSnapToggle();
          })
          .catch((err) => toast(errText(err), true));
        return;
      }
      const langPick = e.target.closest("[data-lang-pick]");
      if (langPick) { setLang(langPick.getAttribute("data-lang-pick")); return; }
      const kindPick = e.target.closest("[data-kind-filter]");
      if (kindPick) { setKindFilter(kindPick.getAttribute("data-kind-filter")); return; }
      const pick = e.target.closest("[data-theme-pick]");
      if (pick) { setTheme(pick.getAttribute("data-theme-pick")); return; }
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.getAttribute("data-act");
      if (act === "close") closeModal();
    });
  }

  // ---------- 首启 ----------
  function mountSeedButton() {
    seedBtn = document.createElement("button");
    seedBtn.type = "button";
    seedBtn.className = "btn primary";
    seedBtn.addEventListener("click", seedFirstRun);
    dom.empty.appendChild(seedBtn);
    syncSeedButton();
  }

  function setUpdateStatus(el, text, isError) {
    const node = el ? el.querySelector("#updateStatus") : null;
    if (!node) return;
    node.textContent = text || "";
    node.classList.toggle("is-error", Boolean(isError));
  }

  async function runUpdateCheck(root) {
    const el = root && root.querySelector ? root : modalEl;
    if (!window.bridge || typeof window.bridge.checkForUpdate !== "function") return;
    const btn = el ? el.querySelector("[data-update-check]") : null;
    setUpdateStatus(el, t("updateChecking"));
    if (btn) btn.disabled = true;
    try {
      const update = await window.bridge.checkForUpdate();
      if (!update) {
        setUpdateStatus(el, t("updateLatest"));
        if (btn) btn.disabled = false;
        return;
      }
      setUpdateStatus(el, t("updateFound", { version: update.version }));
      const offProgress = window.bridge.onUpdateProgress && window.bridge.onUpdateProgress((p) => {
        if (!p) return;
        if (p.phase === "installing") setUpdateStatus(el, t("updateInstalling"));
        else if (p.total) setUpdateStatus(el, t("updateDownloading", { pct: p.percent || 0 }));
      });
      try {
        await window.bridge.installUpdate();
      } finally {
        if (offProgress) offProgress();
      }
      setUpdateStatus(el, t("updateDone"));
      await window.bridge.restartAfterUpdate();
    } catch (err) {
      setUpdateStatus(el, t("updateFailed"), true);
      if (btn) btn.disabled = false;
    }
  }

  let silentUpdateChecked = false;

  function silentUpdateCheck() {
    if (silentUpdateChecked) return;
    silentUpdateChecked = true;
    if (!window.bridge || typeof window.bridge.checkForUpdate !== "function") return;
    Promise.resolve(window.bridge.checkForUpdate())
      .then((update) => {
        if (update && update.version) toast(t("updateToast", { version: update.version }));
      })
      .catch(() => {});
  }

  // 首启是「引导」，清空之后是「补救」——同一个按钮，两种说法。
  // 只有墙上真的没有应用时才出现，别的空态别误导用户。
  function syncSeedButton() {
    if (!seedBtn || !state.wall) return;
    const empty = state.wall.apps.length === 0;
    seedBtn.hidden = !empty;
    seedBtn.textContent = state.firstRun ? t("seedStart") : t("seedAgain");
  }
  async function seedFirstRun() {
    if (!window.bridge || !seedBtn) return;
    seedBtn.disabled = true;
    seedBtn.textContent = t("scanning");
    try {
      const wall = await window.bridge.seedFirstRun();
      if (wall && Array.isArray(wall.apps)) {
        state.wall = normalizeWall(wall);
        state.firstRun = false;
      }
      scheduleRender();
      toast(t("seeded", { n: state.wall.apps.length }));
    } catch (err) {
      toast(errText(err), true);
    } finally {
      seedBtn.disabled = false;
      seedBtn.textContent = t("seedStart");
      scheduleRender();
    }
  }

  // ---------- 事件绑定 ----------
  // 空态恢复：查询态清搜索，分组/空间/类型态回全部，空空间还能顺手扫描导入。
  function bindEmpty() {
    if (dom.btnEmptyQuery) dom.btnEmptyQuery.addEventListener("click", () => {
      state.query = "";
      if (dom.search) dom.search.value = "";
      scheduleRender();
      if (dom.search) dom.search.focus();
    });
    if (dom.btnEmptyReset) dom.btnEmptyReset.addEventListener("click", () => {
      if (emptyStateKey === "smart") { state.smartFilter = null; scheduleRender(); }
      else if (emptyStateKey === "space") switchSpace(ALL);
      else if (emptyStateKey === "kind") setKindFilter("all");
    });
    if (dom.btnEmptyScan) dom.btnEmptyScan.addEventListener("click", openScan);
  }
  function bindTopbar() {
    dom.btnScan.addEventListener("click", openScan);
    dom.btnScanSide.addEventListener("click", openScan);
    dom.btnSettings.addEventListener("click", openSettings);
    dom.btnTheme.addEventListener("click", () => {
      const now = wallTheme();
      setTheme(THEME_CYCLE[(THEME_CYCLE.indexOf(now) + 1) % THEME_CYCLE.length]);
    });
    dom.btnOrganize.addEventListener("click", () => {
      state.organize = !state.organize;
      if (!state.organize) state.selection.clear();
      scheduleRender();
    });
    dom.btnNewSpace.addEventListener("click", () => openNewSpace());
    if (dom.btnSelectAll) dom.btnSelectAll.addEventListener("click", toggleSelectAll);
    if (dom.btnDeleteSelected) dom.btnDeleteSelected.addEventListener("click", deleteSelected);
    if (dom.btnClearAll) dom.btnClearAll.addEventListener("click", handleClearAll);
  }
  function bindSearch() {
    const isMac = /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || "");
    dom.searchKbd.textContent = isMac ? "⌘K" : "Ctrl K";
    dom.search.addEventListener("input", () => {
      state.query = dom.search.value;
      scheduleRender();
    });
  }
  function setView(view) {
    state.view = view === "list" ? "list" : "grid";
    try { localStorage.setItem(VIEW_KEY, state.view); } catch (err) { /* 隐私模式写不进去，不影响使用 */ }
    scheduleRender();
  }
  function bindView() {
    dom.btnGrid.addEventListener("click", () => setView("grid"));
    dom.btnList.addEventListener("click", () => setView("list"));
  }
  function bindSidebar() {
    dom.spaceList.addEventListener("click", (e) => {
      const del = e.target.closest("[data-space-del]");
      if (del) {
        e.stopPropagation();
        deleteSpace(del.getAttribute("data-space-del"));
        return;
      }
      const item = e.target.closest("[data-space]");
      if (item) switchSpace(item.getAttribute("data-space"));
    });
    dom.spaceList.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const del = e.target.closest("[data-space-del]");
      if (del) { e.preventDefault(); e.stopPropagation(); deleteSpace(del.getAttribute("data-space-del")); }
    });
    dom.smartList.addEventListener("click", (e) => {
      const item = e.target.closest("[data-smart]");
      if (item) toggleSmart(item.getAttribute("data-smart"));
    });
  }
  function bindGrid() {
    const grid = dom.grid;
    // 单击：延迟打开详情；双击：取消延迟并启动；.edit-btn / .del-btn 各自吃掉事件。
    // 刚拖完的那一下不当作点击（拖拽在部分 webview 里会补发 click）。
    grid.addEventListener("click", (e) => {
      const edit = e.target.closest(".edit-btn");
      if (edit) {
        e.stopPropagation();
        const card = edit.closest("[data-id]");
        const app = card ? findApp(card.getAttribute("data-id")) : null;
        if (card && app) beginInline(card, app);
        return;
      }
      const del = e.target.closest(".del-btn");
      if (del) {
        e.stopPropagation();
        const owner = del.closest("[data-id]");
        if (owner) removeSmart(owner.getAttribute("data-id"));
        return;
      }
      if (justDragged) return;
      if (state.organize) {
        // 整理模式下整张卡片就是选择开关，和手机桌面长按后勾选一个意思。
        const holderOrg = e.target.closest("[data-id]");
        if (holderOrg) toggleSelection(holderOrg.getAttribute("data-id"));
        return;
      }
      const holder = e.target.closest("[data-id]");
      if (!holder) return;
      const id = holder.getAttribute("data-id");
      // 单击先等一下：双击时取消这次详情，不让弹层闪一下。
      if (singleClickTimer) window.clearTimeout(singleClickTimer);
      singleClickTimer = window.setTimeout(() => {
        singleClickTimer = 0;
        openDetail(id);
      }, 240);
    });
    grid.addEventListener("dblclick", (e) => {
      if (state.organize || justDragged) return;
      if (e.target.closest(".edit-btn") || e.target.closest(".del-btn")) return;
      if (singleClickTimer) { window.clearTimeout(singleClickTimer); singleClickTimer = 0; }
      const holder = e.target.closest("[data-id]");
      if (!holder) return;
      e.preventDefault();
      const app = findApp(holder.getAttribute("data-id"));
      if (app) launchApp(app);
    });
    grid.addEventListener("contextmenu", (e) => {
      const holder = e.target.closest("[data-id]");
      if (!holder) return;
      e.preventDefault();
      openMenu(e.clientX, e.clientY, holder.getAttribute("data-id"));
    });
    // 键盘可达：卡片是 tabindex=0 的 role=button，Enter / 空格打开详情。
    grid.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.target.closest(".edit-btn") || e.target.closest(".del-btn")) return;
      const holder = e.target.closest("[data-id]");
      if (!holder) return;
      e.preventDefault();
      if (state.organize) toggleSelection(holder.getAttribute("data-id"));
      else openDetail(holder.getAttribute("data-id"));
    });
    grid.addEventListener("dragstart", (e) => {
      const holder = e.target.closest("[data-id]");
      if (!holder) { e.preventDefault(); return; }
      dragId = holder.getAttribute("data-id");
      holder.classList.add("is-dragging");
      dom.grid.classList.add("is-dragging");
      dragRects = new Map();
      dom.grid.querySelectorAll("[data-id]").forEach((el) => {
        dragRects.set(el.getAttribute("data-id"), el.getBoundingClientRect());
      });
      try {
        e.dataTransfer.setData("text/plain", dragId);
        e.dataTransfer.effectAllowed = "move";
      } catch (err) { /* 某些 webview 拒绝 setData，拖拽视觉仍然可用 */ }
      renderStatus();
    });
    grid.addEventListener("dragend", clearDragging);
    // 落点判定：卡片上 / 下 30% 是「插到前面 / 后面」，中间 40% 是「组合成空间」。
    // 和手机上拖图标一个道理：压在别的图标上是成组，落在缝里是排序。
    const intentAt = (holder, clientY) => {
      const rect = dragRects.get(holder.getAttribute("data-id")) || holder.getBoundingClientRect();
      const ratio = rect.height ? (clientY - rect.top) / rect.height : 0.5;
      if (ratio < 0.3) return "before";
      if (ratio > 0.7) return "after";
      return "merge";
    };
    grid.addEventListener("dragover", (e) => {
      if (!dragId) return;
      const holder = e.target.closest("[data-id]");
      if (!holder || holder.getAttribute("data-id") === dragId) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = "move"; } catch (err) { /* 忽略 */ }
      const id = holder.getAttribute("data-id");
      const place = intentAt(holder, e.clientY);
      // 落点没变就直接返回：逐帧清样式 + 重加 class 会让指示滞后，看起来像拖拽延迟。
      if (dropHint && dropHint.id === id && dropHint.place === place &&
        (place === "merge" ? holder.classList.contains("is-merge") : holder.classList.contains("drop-target"))) return;
      dropHint = { id: id, place: place };
      clearDropTargets();
      if (place === "merge") holder.classList.add("is-merge");
      else holder.classList.add("drop-target", place === "after" ? "is-after" : "is-before");
      renderStatus();
    });
    grid.addEventListener("dragleave", (e) => {
      const holder = e.target.closest("[data-id]");
      if (!holder) return;
      // 只是掠过子元素时别清：清了又要等下一次 dragover 才补回来，指示会闪。
      if (e.relatedTarget && holder.contains(e.relatedTarget)) return;
      holder.classList.remove("drop-target", "is-merge", "is-before", "is-after");
      if (dropHint && dropHint.id === holder.getAttribute("data-id")) { dropHint = null; renderStatus(); }
    });
    grid.addEventListener("drop", (e) => {
      if (!dragId) return;
      e.preventDefault();
      const holder = e.target.closest("[data-id]");
      const source = dragId;
      const target = holder ? holder.getAttribute("data-id") : null;
      const place = holder ? intentAt(holder, e.clientY) : "before";
      clearDragging();
      if (!target || target === source) return;
      if (place === "merge") groupApps(source, target);
      else reorder(source, target, place);
    });
  }
  function bindGlobalKeys() {
    document.addEventListener("keydown", (e) => {
      // 整理模式下 ⌘A / Ctrl+A 全选当前可见卡片。
      if ((e.metaKey || e.ctrlKey) && (e.key === "a" || e.key === "A") && state.organize && !modalEl) {
        e.preventDefault();
        toggleSelectAll();
        return;
      }
      if (e.key === "Escape") {
        // 优先级：菜单 > 弹层 > 搜索词。用户心里的「上一层」就是这个顺序。
        if (menuEl) { e.preventDefault(); closeMenu(); return; }
        if (modalEl) { e.preventDefault(); closeModal(); return; }
        if (state.query) {
          e.preventDefault();
          state.query = "";
          dom.search.value = "";
          scheduleRender();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        dom.search.focus();
        dom.search.select();
      }
    });
    // 点空白关菜单；点菜单内部交给菜单自己的处理器。
    document.addEventListener("pointerdown", (e) => {
      if (!menuEl || e.target.closest(".ctx")) return;
      closeMenu();
    }, true);
    window.addEventListener("resize", closeMenu);
    dom.scroll.addEventListener("scroll", closeMenu, { passive: true });
    if (media) {
      const onChange = () => { if (wallTheme() === "system") applyTheme(); };
      if (typeof media.addEventListener === "function") media.addEventListener("change", onChange);
      else if (typeof media.addListener === "function") media.addListener(onChange);
    }
  }

  // 吸顶的窗口收放全部在 Rust 里完成（贴顶收起、光标回到原位置展开、离开再收起），
  // 前端不需要监听鼠标进出，避免和后台轮询各管一半导致抖动。

  // ---------- 启动 ----------
  async function boot() {
    lang = detectLang();
    if (!window.bridge) { toast(t("noBridge"), true); return; }
    try {
      lang = detectLang();
      let view = null;
      try { view = localStorage.getItem(VIEW_KEY); } catch (err) { view = null; }
      if (view === "list" || view === "grid") state.view = view;
      // 偏好读失败就按默认值处理，别把整块界面带崩。
      if (typeof window.bridge.settingsState === "function") {
        try {
          const settings = await window.bridge.settingsState();
          state.snapEnabled = Boolean(settings && settings.snapToTop);
          const filter = settings && settings.appKindFilter;
          state.kindFilter = ["all", "desktop", "cli"].indexOf(filter) >= 0 ? filter : "all";
        } catch (err) {
          state.snapEnabled = false;
          state.kindFilter = "all";
        }
      }
      const result = await window.bridge.loadWall();
      state.wall = normalizeWall(result && result.wall);
      state.firstRun = Boolean(result && result.firstRun);
      // 首启且为空：停留在空态，主按钮就是「扫描本机应用目录」。
      if (state.wall.apps.length) state.firstRun = false;
      applyTheme();
      render();
      // 旧卡片可能只存了 emoji 兜底；后台补一次真实图标，拿到就刷新。
      if (typeof window.bridge.refreshIcons === "function") {
        try {
          const refreshed = await window.bridge.refreshIcons();
          if (refreshed && Array.isArray(refreshed.apps)) {
            state.wall = normalizeWall(refreshed);
            render();
          }
        } catch (err) { /* 图标是可有可无的增强，失败不打扰用户 */ }
      }
    } catch (err) {
      // 读档失败也不能白屏：给一块空墙，用户至少还能继续操作。
      state.wall = emptyWall();
      applyTheme();
      render();
      toast(t("readFailed", { msg: errText(err) }), true);
    }
  }
  function init() {
    cacheDom();
    loadAppVersion();
    mountSeedButton();
    bindTopbar();
    bindEmpty();
    bindSearch();
    bindView();
    bindSidebar();
    bindGrid();
    bindGlobalKeys();
    bindDrop();
    applyTheme();
    silentUpdateCheck();
    boot();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
