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
  const EMOJI = { "开发": "🧩", "设计": "🎨", "影音": "▶", "工具": "🧰", "其他": "📦" };
  // 智能分组：纯运行时判定，绝不写进 wall（写进去第二天就是过期数据）。
  const SMART = [
    { id: "recent", label: "最近在用", hint: "7 天内打开过", color: "#22c55e" },
    { id: "cold", label: "很久没用", hint: "20–60 天没打开", color: "#f59e0b" },
    { id: "frozen", label: "忘了是啥", hint: "超过 60 天没打开", color: "#ef4444" }
  ];
  // ---------- 状态 ----------
  const state = {
    wall: null, currentSpaceId: ALL, smartFilter: null, query: "",
    view: "grid", organize: false, firstRun: false,
    snapEnabled: false, snapEngaged: false
  };
  let dragId = null;      // 正在拖的卡片 id
  let justDragged = false; // 刚结束拖拽，吞掉随之而来的 click
  let scanState = null;   // 扫描面板临时数据 { hits, selected:Set, busy }
  let modalEl = null;     // 当前弹层根（.modal-backdrop）
  let menuEl = null;      // 当前右键菜单
  let seedBtn = null;     // 空态里的「扫描本机应用目录」
  let dragDepth = 0;      // 浏览器预览的 HTML5 拖拽进出计数，防子元素抖动
  let frame = 0;          // rAF 合并重绘
  let toastTimer = 0;
  let snapHideTimer = 0;  // 鼠标离开后延迟收起，防止划过就抖
  let snapRevealLocked = false; // 收起后先等鼠标真的离开触发边，防止悬停顶部时反复展开/收起
  let snapMovedInside = false;  // 展开后鼠标是否真的进过窗口：没进过才需要在收起后上锁
  const dom = {};
  function cacheDom() {
    ["grid", "empty", "emptyTitle", "emptyText", "scroll", "search", "searchKbd", "btnGrid", "btnList",
      "viewTitle", "viewCount", "mainHint", "crumb", "spaceList", "smartList", "sideStats", "btnNewSpace",
      "btnOrganize", "organizeIcon", "organizeLabel", "btnTheme", "btnSettings", "btnScan", "btnScanSide",
      "dropOverlay", "statusLeft", "statusRight", "modalRoot", "menuRoot", "toast", "sideBrandSub"]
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
    if (!err) return "未知错误";
    return typeof err === "string" ? err : err.message || String(err);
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
  function iconInner(app) {
    const icon = app && app.icon ? String(app.icon) : "";
    if (/^data:image\//i.test(icon)) return '<img src="' + esc(icon) + '" alt="">';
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
  function findSpace(id) { return state.wall ? state.wall.spaces.find((s) => s.id === id) || null : null; }
  const allSpace = () => findSpace(ALL);
  const currentSpace = () => findSpace(state.currentSpaceId) || allSpace();
  const spaceName = (id) => (findSpace(id) || { name: "全部应用" }).name;
  const smartLabel = (id) => (SMART.find((s) => s.id === id) || { label: "" }).label;

  // 空间成员：'all' 是虚拟空间（items 为 null），按 apps 顺序；其余按 items 顺序。
  function spaceApps(space) {
    if (!state.wall) return [];
    if (!space || space.id === ALL) return state.wall.apps.slice();
    const items = Array.isArray(space.items) ? space.items : [];
    return items.map(findApp).filter(Boolean);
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
    return [app.name, app.desc, app.path, app.category]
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
    if (THEME_CYCLE.indexOf(next.theme) < 0) next.theme = "system";
    const seen = {};
    next.apps = next.apps.filter((app) => {
      if (!app || !app.id || seen[app.id]) return false;
      seen[app.id] = true;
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
      version: 1, theme: "system", apps: [],
      spaces: [{ id: ALL, name: "全部应用", color: "#818cf8", items: null }]
    };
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
  function sideItem(attrs, color, label, count, isOn) {
    return '<button type="button" class="side-item' + attrs.extra + (isOn ? " is-active" : "") +
      '" ' + attrs.name + '="' + esc(attrs.value) + '" aria-pressed="' + (isOn ? "true" : "false") +
      '"' + (attrs.title ? ' title="' + esc(attrs.title) + '"' : "") + ">" +
      '<span class="dot" aria-hidden="true" style="' + dotStyle(color) + '"></span>' +
      '<span class="side-label">' + esc(label) + "</span>" +
      '<span class="side-count">' + count + "</span></button>";
  }
  function renderSpaces() {
    dom.spaceList.innerHTML = state.wall.spaces.map((space) => sideItem(
      { extra: "", name: "data-space", value: space.id },
      space.color,
      space.name,
      space.id === ALL ? state.wall.apps.length : spaceApps(space).length,
      state.currentSpaceId === space.id
    )).join("");
  }
  function renderSmart() {
    const list = spaceApps(currentSpace());
    dom.smartList.innerHTML = SMART.map((item) => sideItem(
      { extra: " smart", name: "data-smart", value: item.id, title: item.hint },
      item.color,
      item.label,
      list.filter((app) => inSmart(app, item.id)).length,
      state.smartFilter === item.id
    )).join("");
  }
  function renderStats() {
    let total = 0;
    state.wall.apps.forEach((app) => { total += parseSize(app.size); });
    dom.sideStats.textContent = "共 " + state.wall.apps.length + " 个应用 · 占用 " + formatBytes(total);
  }
  const currentTitle = () => (state.smartFilter ? smartLabel(state.smartFilter) : spaceName(state.currentSpaceId));
  function renderHead(list) {
    const title = currentTitle();
    dom.viewTitle.textContent = title;
    dom.crumb.textContent = title;
    dom.viewCount.textContent = list.length + " 个应用";
    if (state.organize) dom.mainHint.textContent = "整理模式 · 点卡片右上角 ✕ 移除";
    else if (state.currentSpaceId === ALL) dom.mainHint.textContent = "右键更多操作 · 建个空间才能拖拽排序";
    else dom.mainHint.textContent = "拖拽排序 · 右键更多操作";
  }
  function cardHtml(app) {
    const desc = app.desc ? String(app.desc) : "";
    let html = '<div class="card" data-id="' + esc(app.id) + '" tabindex="0" draggable="true" role="button"' +
      ' aria-label="' + esc(app.name) + '" style="--c:' + safeColor(app.color) + '">' +
      '<span class="badge">' + esc(app.category || "工具") + "</span>";
    // 整理模式才挂删除钮，平时避免误触。
    if (state.organize) html += '<button type="button" class="del-btn" data-act="del" title="移除" aria-label="移除">✕</button>';
    html += '<button type="button" class="edit-btn" data-act="edit" title="编辑用途说明" aria-label="编辑用途说明">✎</button>' +
      '<div class="card-icon">' + iconInner(app) + "</div>" +
      '<div class="card-name">' + mark(app.name, state.query) + "</div>" +
      '<div class="card-desc' + (desc ? "" : " is-empty") + '">' +
      (desc ? mark(desc, state.query) : "还没有写用途说明") + "</div>" +
      '<div class="card-path">' + mark(app.path || "", state.query) + "</div></div>";
    return html;
  }
  function usedClass(app) {
    const d = daysOf(app);
    if (d > 60) return "is-cold";
    return d > 20 ? "is-warm" : "is-fresh";
  }
  function rowHtml(app) {
    return '<div class="row' + (app.desc ? "" : " is-empty") + '" data-id="' + esc(app.id) +
      '" tabindex="0" draggable="true" role="button" aria-label="' + esc(app.name) +
      '" style="--c:' + safeColor(app.color) + '">' +
      '<div class="row-icon">' + iconInner(app) + "</div>" +
      '<div class="row-main"><div class="row-name">' + mark(app.name, state.query) + "</div>" +
      '<div class="row-desc">' + (app.desc ? mark(app.desc, state.query) : "还没有写用途说明") + "</div></div>" +
      '<div class="row-path">' + mark(app.path || "", state.query) + "</div>" +
      '<div class="row-used ' + usedClass(app) + '">' + esc(app.lastUsed || "从未打开") + "</div></div>";
  }
  function renderGrid(list) {
    dom.grid.classList.toggle("is-list", state.view === "list");
    // 退出整理必须把 class 摘掉，否则删除钮的过渡动画会残留。
    dom.grid.classList.toggle("is-organize", state.organize);
    const builder = state.view === "list" ? rowHtml : cardHtml;
    dom.grid.innerHTML = list.map(builder).join("");
  }
  function renderEmpty(list) {
    const hasApps = state.wall.apps.length > 0;
    const key = String(state.query || "").trim() ? "query" : state.smartFilter ? "smart" : hasApps ? "space" : "blank";
    const copy = {
      query: ["没有找到匹配的应用", "换个关键词试试，或者清空搜索看全部。"],
      smart: ["这个分组里还没有应用", "先去用一用它，或者换个分组看看。"],
      blank: ["墙上还什么都没有", "扫描一个文件夹，把装过的应用摆上来。"],
      space: ["这个空间还是空的", "右键任意卡片 →「加入空间」，把它放进来。"]
    }[key];
    dom.empty.hidden = list.length > 0;
    dom.emptyTitle.textContent = copy[0];
    dom.emptyText.textContent = copy[1];
    syncSeedButton();
  }
  function renderStatus(list) {
    if (state.organize) dom.statusLeft.textContent = "整理模式 · 点卡片右上角 ✕ 移除，再点「✓ 完成」退出";
    else if (dragId) dom.statusLeft.textContent = "松手放到目标位置";
    else dom.statusLeft.textContent = "拖入应用或文件夹即可添加 · 单击卡片查看详情";
    dom.statusRight.textContent = "已选" + currentTitle() + " " + (list ? list.length : visibleApps().length) + " 个";
  }
  function renderChrome() {
    const isGrid = state.view === "grid";
    dom.btnGrid.classList.toggle("is-active", isGrid);
    dom.btnGrid.setAttribute("aria-pressed", isGrid ? "true" : "false");
    dom.btnList.classList.toggle("is-active", !isGrid);
    dom.btnList.setAttribute("aria-pressed", isGrid ? "false" : "true");
    dom.btnOrganize.classList.toggle("is-active", state.organize);
    dom.organizeLabel.textContent = state.organize ? "✓ 完成" : "整理";
    dom.organizeIcon.textContent = state.organize ? "" : "✎";
    if (dom.search.value !== state.query) dom.search.value = state.query;
  }

  // ---------- 主题 ----------
  const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
  const wallTheme = () => (state.wall && state.wall.theme) || "system";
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
    dom.btnTheme.title = "主题：" + (theme === "dark" ? "深色" : theme === "light" ? "浅色" : "跟随系统");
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
    btn.textContent = state.snapEnabled ? "开启" : "关闭";
    btn.classList.toggle("is-active", state.snapEnabled);
    btn.setAttribute("aria-pressed", state.snapEnabled ? "true" : "false");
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
      toast("保存失败：" + errText(err), true);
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
      toast("已启动 " + app.name);
    } catch (err) {
      toast(errText(err), true);
    }
  }
  async function revealApp(app) {
    if (!app || !window.bridge) return;
    if (!app.path) { toast("这个应用没有记录安装位置", true); return; }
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
    toast(wasIn ? "已从「" + space.name + "」移出" : "已加入「" + space.name + "」");
  }
  async function removeFromSpace(spaceId, appId) {
    const space = findSpace(spaceId);
    if (!space) return;
    await commit((wall) => {
      const target = wall.spaces.find((s) => s.id === spaceId);
      if (target && Array.isArray(target.items)) target.items = target.items.filter((id) => id !== appId);
    }, { toast: "已从「" + space.name + "」移除" });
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
    }, { toast: "已从墙上删除「" + name + "」" });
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
      '" placeholder="这个应用是干什么用的？"></textarea>' +
      '<div class="desc-meta"><span class="desc-hint">Enter 保存 · Shift+Enter 换行 · Esc 取消</span>' +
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
      descEl.innerHTML = value ? mark(value, state.query) : "还没有写用途说明";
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

  // ---------- 详情弹层 ----------
  function openDetail(appId) {
    const app = findApp(appId);
    if (!app) return;
    const facts = [["安装位置", app.path], ["可执行文件", app.exec], ["最近使用", app.lastUsed || "从未打开"]]
      .map(([label, value]) => "<div><span>" + label + "</span><code>" + esc(value || "—") + "</code></div>").join("");
    const el = openModal('<div class="modal"><div class="modal-head"><div class="detail-head">' +
      '<div class="detail-icon">' + iconInner(app) + "</div>" +
      '<div class="detail-meta"><strong>' + esc(app.name) + "</strong><span>" + esc(app.category || "工具") +
      " · 已安装 · " + esc(app.size || "—") + "</span></div></div>" +
      '<button type="button" class="modal-x" aria-label="关闭">✕</button></div><div class="modal-body">' +
      '<div class="detail-desc"><textarea class="desc-input" rows="3" maxlength="' + LIMIT +
      '" placeholder="这个应用是干什么用的？"></textarea>' +
      '<div class="desc-meta"><span class="desc-hint">一句话说清用途，下次别忘</span>' +
      '<span class="desc-count">0/' + LIMIT + '</span></div></div><div class="detail-facts">' + facts + "</div></div>" +
      '<div class="modal-foot"><button type="button" class="btn primary" data-act="launch">打开应用</button>' +
      '<button type="button" class="btn ghost" data-act="reveal">在文件夹中显示</button>' +
      '<button type="button" class="btn ghost" data-act="save">保存</button></div></div>');
    wireClose(el);
    const input = el.querySelector(".desc-input");
    input.value = app.desc || "";
    bindLimit(input, el.querySelector(".desc-count"));
    const saveDesc = () => {
      const value = input.value.slice(0, LIMIT).trim();
      if (value === (app.desc || "")) { toast("没有要保存的改动"); return; }
      // 先同步本地再落盘：连着点两次「保存」时，第二次的比对才拿得到新值。
      app.desc = value;
      patchDesc(app, value);
      toast("用途说明已保存");
    };
    el.addEventListener("click", (e) => {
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
      sub = '<div class="ctx-item" aria-disabled="true" style="opacity:.5">还没有空间，先点左栏 ＋</div>';
    } else {
      customs.forEach((s) => {
        const has = Array.isArray(s.items) && s.items.indexOf(appId) >= 0;
        sub += '<div class="ctx-item' + (has ? " is-on" : "") + '" data-toggle="' + esc(s.id) + '">' +
          esc(s.name) + (has ? " ✓" : "") + "</div>";
      });
    }
    dom.menuRoot.innerHTML = '<div class="ctx" role="menu">' +
      '<div class="ctx-item" data-act="edit">编辑用途说明</div>' +
      '<div class="ctx-item" data-act="launch">打开应用</div>' +
      '<div class="ctx-item" data-act="reveal">在文件夹中显示</div>' +
      '<div class="ctx-item has-sub" data-act="sub">加入空间<span class="ctx-arrow" aria-hidden="true">▸</span>' +
      '<div class="ctx-sub">' + sub + "</div></div>" +
      '<div class="ctx-item" data-act="unlink"' + (inCustom ? "" : ' aria-disabled="true" style="opacity:.45"') +
      ">从当前空间移除</div>" +
      '<div class="ctx-item danger" data-act="delete">删除</div></div>';
    menuEl = dom.menuRoot.firstElementChild;
    // 定位钳制：菜单贴边会溢出窗口，量一次尺寸再夹回可视区。
    menuEl.style.position = "fixed";
    menuEl.style.left = "0px";
    menuEl.style.top = "0px";
    const rect = menuEl.getBoundingClientRect();
    const pad = 8;
    menuEl.style.left = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad)) + "px";
    menuEl.style.top = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad)) + "px";
    menuEl.addEventListener("click", (e) => {
      const toggle = e.target.closest("[data-toggle]");
      if (toggle) {
        e.stopPropagation();
        const spaceId = toggle.getAttribute("data-toggle");
        closeMenu();
        toggleMembership(spaceId, appId);
        return;
      }
      const item = e.target.closest(".ctx-item");
      if (!item || item.getAttribute("data-act") === "sub") return;
      const act = item.getAttribute("data-act");
      if (act === "edit") { closeMenu(); openDetail(appId); }
      else if (act === "launch") { closeMenu(); launchApp(app); }
      else if (act === "reveal") { closeMenu(); revealApp(app); }
      else if (act === "unlink") {
        closeMenu();
        if (inCustom) removeFromSpace(space.id, appId);
        else toast("「全部应用」里不能移除，先建一个空间", true);
      } else if (act === "delete") {
        // 内联二次确认：第一次点击把文案换成问句，第二次才真删。
        if (item.getAttribute("data-confirm") === "1") { closeMenu(); removeSmart(appId); }
        else {
          item.setAttribute("data-confirm", "1");
          item.textContent = "确认删除 " + app.name + "？";
        }
      }
    });
  }

  // ---------- 空间 ----------
  function openNewSpace() {
    const el = openModal('<div class="modal"><div class="modal-head"><strong>新建空间</strong>' +
      '<button type="button" class="modal-x" aria-label="关闭">✕</button></div>' +
      '<div class="modal-body">' +
      '<input class="input" id="spaceNameInput" type="text" maxlength="24" placeholder="比如：设计战场" spellcheck="false">' +
      '<p style="margin:10px 0 0;opacity:.65;font-size:12px">空间只是一组引用，删空间不会删应用。</p></div>' +
      '<div class="modal-foot"><button type="button" class="btn ghost" data-act="cancel">取消</button>' +
      '<button type="button" class="btn primary" data-act="create">创建</button></div></div>');
    wireClose(el);
    const input = el.querySelector("#spaceNameInput");
    input.focus();
    const create = async () => {
      const name = input.value.trim();
      if (!name) { toast("空间得有个名字", true); input.focus(); return; }
      // 老 webview 没有 randomUUID 也得能建空间。
      const id = window.crypto && typeof window.crypto.randomUUID === "function"
        ? "sp-" + window.crypto.randomUUID() : "sp-" + Date.now();
      const color = paletteColor(name);
      closeModal();
      const ok = await commit((wall) => { wall.spaces.push({ id: id, name: name, color: color, items: [] }); });
      if (!ok) return;
      state.currentSpaceId = id;
      state.smartFilter = null;
      scheduleRender();
      toast("空间「" + name + "」建好了，右键卡片往里面加");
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
  function switchSpace(spaceId) {
    state.currentSpaceId = spaceId;
    // 换空间就清掉智能分组，否则「工作台 ∩ 几乎忘了」可能空得莫名其妙。
    state.smartFilter = null;
    scheduleRender();
  }
  function toggleSmart(key) {
    // 再点一次已选中的分组 = 取消，回到全部。
    state.smartFilter = state.smartFilter === key ? null : key;
    scheduleRender();
  }

  // ---------- 排序拖拽 ----------
  function reorder(sourceId, targetId) {
    if (state.currentSpaceId === ALL) {
      // 「全部应用」没有 items，本来就没顺序可调。
      toast("「全部应用」不能排序，建一个空间再拖");
      return;
    }
    const space = currentSpace();
    if (!space) return;
    commit((wall) => {
      const target = wall.spaces.find((s) => s.id === space.id);
      if (!target) return;
      if (!Array.isArray(target.items)) target.items = [];
      const from = target.items.indexOf(sourceId);
      const to = target.items.indexOf(targetId);
      if (from < 0 || to < 0 || from === to) return;
      target.items.splice(from, 1);
      target.items.splice(to, 0, sourceId);
    });
  }
  function clearDropTargets() {
    dom.grid.querySelectorAll(".drop-target").forEach((el) => el.classList.remove("drop-target"));
  }
  function clearDragging() {
    dom.grid.querySelectorAll(".is-dragging").forEach((el) => el.classList.remove("is-dragging"));
    if (dragId) {
      // dragend 之后浏览器可能补发一次 click，用短标记吞掉它，免得拖完弹详情。
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 250);
    }
    dragId = null;
    clearDropTargets();
    renderStatus();
  }

  // ---------- 拖放导入 ----------
  const showOverlay = () => { if (dom.dropOverlay) dom.dropOverlay.hidden = false; };
  const hideOverlay = () => { if (dom.dropOverlay) dom.dropOverlay.hidden = true; };
  const spaceTargetId = () => (state.currentSpaceId === ALL ? null : state.currentSpaceId);
  function hasFiles(e) {
    const dt = e && e.dataTransfer;
    if (!dt || !dt.types) return false;
    for (let i = 0; i < dt.types.length; i += 1) if (dt.types[i] === "Files") return true;
    return false;
  }
  async function importDropped(paths) {
    if (!paths || !paths.length) return;
    try {
      const hits = await window.bridge.scanDropped(paths);
      if (!hits || !hits.length) { toast("这里没找到应用", true); return; }
      const result = await window.bridge.importApps(hits, spaceTargetId());
      if (result && result.wall && Array.isArray(result.wall.apps)) state.wall = normalizeWall(result.wall);
      scheduleRender();
      toast("已加入 " + (result ? result.added : hits.length) + " 个，跳过 " +
        (result ? result.skipped : 0) + " 个已在墙上的");
    } catch (err) {
      toast(errText(err), true);
    }
  }
  function bindDrop() {
    // 原生（Tauri）：能拿真实路径，走 scanDropped → importApps。
    if (window.bridge && typeof window.bridge.onDragDrop === "function") {
      window.bridge.onDragDrop({
        enter: showOverlay,
        leave: hideOverlay,
        drop: (paths) => { hideOverlay(); importDropped(paths); }
      });
    }
    // 浏览器预览只有 HTML5 DnD，拿不到路径，只能做视觉反馈 + 一句提示。
    // 用 dragDepth 计数，否则掠过子元素会疯狂 enter/leave 闪屏。
    if (window.bridge && window.bridge.isTauri) return;
    document.addEventListener("dragenter", (e) => {
      if (!hasFiles(e)) return;
      dragDepth += 1;
      showOverlay();
    });
    document.addEventListener("dragover", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // 不阻止默认行为，drop 事件根本不会来
    });
    document.addEventListener("dragleave", (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) hideOverlay();
    });
    document.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      hideOverlay();
      if (!window.bridge.isTauri) toast("拖入导入要在桌面应用里用，浏览器预览拿不到真实路径", true);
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
    if (summary) summary.textContent = "找到 " + scanState.hits.length + " 个应用，已选 " + picked + " 个";
    if (importBtn) {
      importBtn.textContent = "加入应用墙（" + picked + "）";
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
        '<span class="scan-name">扫描中…</span></span></div>';
      return;
    }
    if (!scanState.hits.length) {
      listEl.innerHTML = '<div class="scan-row"><span class="scan-main"><span class="scan-name">还没有结果</span>' +
        '<span class="scan-path">填个路径或点「选择文件夹…」，然后点扫描</span></span></div>';
      return;
    }
    listEl.innerHTML = scanState.hits.map((hit, index) => {
      const known = isKnownName(hit);
      const checked = scanState.selected.has(index);
      return '<label class="scan-row' + (known ? " is-known" : "") + '">' +
        '<input type="checkbox" class="scan-check" data-idx="' + index + '"' +
        (checked ? " checked" : "") + (known ? " disabled" : "") + ">" +
        '<span class="scan-icon">' + iconInner(hit) + "</span>" +
        '<span class="scan-main"><span class="scan-name">' + esc(hit.name) + "</span>" +
        '<span class="scan-path">' + esc(hit.path || "") + "</span></span>" +
        '<span class="scan-size">' + esc(hit.size || "—") + "</span>" +
        (known ? '<span class="scan-known">已在墙上</span>' : "") + "</label>";
    }).join("");
    updateScanSummary();
  }
  function openScan() {
    scanState = { hits: [], selected: new Set(), busy: false };
    const el = openModal('<div class="modal wide"><div class="modal-head"><strong>扫描文件夹</strong>' +
      '<button type="button" class="modal-x" aria-label="关闭">✕</button></div><div class="modal-body">' +
      '<p style="margin:0 0 12px;opacity:.7;font-size:13px">填一个目录扫描其中的应用；留空则扫系统默认的应用目录。</p>' +
      '<div class="scan-form"><input class="input" id="scanPath" type="text" spellcheck="false" ' +
      'placeholder="/Applications（留空 = 系统默认目录）">' +
      '<button type="button" class="btn ghost" data-act="pick">选择文件夹…</button>' +
      '<button type="button" class="btn primary" data-act="scan">扫描</button></div>' +
      '<div class="scan-list" id="scanList"></div></div><div class="modal-foot">' +
      '<div class="scan-summary" id="scanSummary">找到 0 个应用，已选 0 个</div>' +
      '<button type="button" class="btn ghost" data-act="cancel">取消</button>' +
      '<button type="button" class="btn primary" data-act="import" disabled>加入应用墙（0）</button></div></div>');
    wireClose(el);
    const pathInput = el.querySelector("#scanPath");
    const scanBtn = el.querySelector('[data-act="scan"]');
    renderScanList();

    const runScan = async () => {
      if (scanState.busy) return;
      scanState.busy = true;
      scanBtn.disabled = true;
      scanBtn.textContent = "扫描中…";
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
        scanBtn.textContent = "扫描";
        renderScanList();
      }
    };

    const runImport = async () => {
      if (!scanState.selected.size) return;
      const picked = [];
      scanState.selected.forEach((index) => { if (scanState.hits[index]) picked.push(scanState.hits[index]); });
      const importBtn = el.querySelector('[data-act="import"]');
      importBtn.disabled = true;
      importBtn.textContent = "加入中…";
      try {
        const result = await window.bridge.importApps(picked, spaceTargetId());
        if (result && result.wall && Array.isArray(result.wall.apps)) state.wall = normalizeWall(result.wall);
        scheduleRender();
        closeModal();
        toast("已加入 " + (result ? result.added : 0) + " 个，跳过 " +
          (result ? result.skipped : 0) + " 个已在墙上的");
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
        if (!window.bridge.isTauri) { toast("浏览器预览没有目录选择器，请在桌面应用里用", true); return; }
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
    const el = openModal('<div class="modal"><div class="modal-head"><strong>设置</strong>' +
      '<button type="button" class="modal-x" aria-label="关闭">✕</button></div>' +
      '<div class="modal-body"><div class="detail-facts">' +
      '<div><span>数据文件</span><code id="setDataPath">读取中…</code></div>' +
      "<div><span>应用总数</span><code>" + state.wall.apps.length + " 个</code></div></div>" +
      '<div style="display:flex;gap:12px;align-items:center;margin-top:16px">' +
      '<span style="font-size:12px;opacity:.65">主题</span>' +
      '<div class="view-toggle" role="group" aria-label="主题选择">' +
      '<button type="button" class="seg" data-theme-pick="dark">深色</button>' +
      '<button type="button" class="seg" data-theme-pick="light">浅色</button>' +
      '<button type="button" class="seg" data-theme-pick="system">跟随系统</button></div></div>' +
      // 浏览器预览没有真实窗口，这个开关对预览没意义，直接不显示。
      (window.bridge && window.bridge.isTauri ?
        '<div style="display:flex;gap:12px;align-items:center;margin-top:12px">' +
        '<span style="font-size:12px;opacity:.65">吸顶隐藏</span>' +
        '<button type="button" class="seg" data-snap-toggle></button>' +
        '<span style="font-size:11px;opacity:.55">拖到屏幕顶部自动收起，鼠标靠近再出现</span></div>' : '') +
      '</div>' +
      '<div class="modal-foot"><button type="button" class="btn danger" data-act="clear">清空墙面</button>' +
      '<button type="button" class="btn ghost" data-act="close">关闭</button></div></div>');
    wireClose(el);
    syncThemePicks();
    syncSnapToggle();
    const pathEl = el.querySelector("#setDataPath");
    if (!window.bridge || !window.bridge.isTauri) {
      pathEl.textContent = "浏览器预览：localStorage";
    } else if (typeof window.bridge.probeReport !== "function") {
      pathEl.textContent = "桌面端（探针不可用）";
    } else {
      // 探针可能不存在或失败，失败别让「读取中…」永远挂着。
      Promise.resolve().then(() => window.bridge.probeReport())
        .then((probe) => { pathEl.textContent = (probe && probe.dataFile) || "桌面端（未返回路径）"; })
        .catch(() => { pathEl.textContent = "桌面端（读取失败）"; });
    }
    const clearBtn = el.querySelector('[data-act="clear"]');
    el.addEventListener("click", (e) => {
      const snapToggle = e.target.closest("[data-snap-toggle]");
      if (snapToggle) {
        const next = !state.snapEnabled;
        Promise.resolve(window.bridge.setSnapEnabled(next))
          .then((status) => {
            state.snapEnabled = Boolean(status && status.enabled);
            if (!state.snapEnabled) {
              state.snapEngaged = false;
              snapRevealLocked = false;
              snapMovedInside = false;
              if (snapHideTimer) { window.clearTimeout(snapHideTimer); snapHideTimer = 0; }
            }
            syncSnapToggle();
          })
          .catch((err) => toast(errText(err), true));
        return;
      }
      const pick = e.target.closest("[data-theme-pick]");
      if (pick) { setTheme(pick.getAttribute("data-theme-pick")); return; }
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.getAttribute("data-act");
      if (act === "close") closeModal();
      else if (act === "clear") {
        // 二次点击才生效：清空不可逆，按钮先变问句。
        if (clearBtn.getAttribute("data-confirm") !== "1") {
          clearBtn.setAttribute("data-confirm", "1");
          clearBtn.textContent = "确认清空？再点一次";
          return;
        }
        commit((wall) => {
          wall.apps = [];
          wall.spaces.forEach((space) => { if (Array.isArray(space.items)) space.items = []; });
        }, { toast: "墙面已清空" });
        closeModal();
      }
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

  // 首启是「引导」，清空之后是「补救」——同一个按钮，两种说法。
  // 只有墙上真的没有应用时才出现，别的空态别误导用户。
  function syncSeedButton() {
    if (!seedBtn || !state.wall) return;
    const empty = state.wall.apps.length === 0;
    seedBtn.hidden = !empty;
    seedBtn.textContent = state.firstRun ? "扫描本机应用目录" : "重新扫描本机应用目录";
  }
  async function seedFirstRun() {
    if (!window.bridge || !seedBtn) return;
    seedBtn.disabled = true;
    seedBtn.textContent = "扫描中…";
    try {
      const wall = await window.bridge.seedFirstRun();
      if (wall && Array.isArray(wall.apps)) {
        state.wall = normalizeWall(wall);
        state.firstRun = false;
      }
      scheduleRender();
      toast("已导入 " + state.wall.apps.length + " 个应用，给它们写一句用途吧");
    } catch (err) {
      toast(errText(err), true);
    } finally {
      seedBtn.disabled = false;
      seedBtn.textContent = "扫描本机应用目录";
      scheduleRender();
    }
  }

  // ---------- 事件绑定 ----------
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
      scheduleRender();
    });
    dom.btnNewSpace.addEventListener("click", openNewSpace);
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
      const item = e.target.closest("[data-space]");
      if (item) switchSpace(item.getAttribute("data-space"));
    });
    dom.smartList.addEventListener("click", (e) => {
      const item = e.target.closest("[data-smart]");
      if (item) toggleSmart(item.getAttribute("data-smart"));
    });
  }
  function bindGrid() {
    const grid = dom.grid;
    // 单击：卡片正文打开详情；.edit-btn / .del-btn 有各自的语义先吃掉事件。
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
      if (state.organize || justDragged) return;
      const holder = e.target.closest("[data-id]");
      if (holder) openDetail(holder.getAttribute("data-id"));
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
      if (!holder || state.organize) return;
      e.preventDefault();
      openDetail(holder.getAttribute("data-id"));
    });
    grid.addEventListener("dragstart", (e) => {
      const holder = e.target.closest("[data-id]");
      if (!holder) { e.preventDefault(); return; }
      dragId = holder.getAttribute("data-id");
      holder.classList.add("is-dragging");
      try {
        e.dataTransfer.setData("text/plain", dragId);
        e.dataTransfer.effectAllowed = "move";
      } catch (err) { /* 某些 webview 拒绝 setData，拖拽视觉仍然可用 */ }
      renderStatus();
    });
    grid.addEventListener("dragend", clearDragging);
    grid.addEventListener("dragover", (e) => {
      if (!dragId) return;
      const holder = e.target.closest("[data-id]");
      if (!holder || holder.getAttribute("data-id") === dragId) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = "move"; } catch (err) { /* 忽略 */ }
      clearDropTargets();
      holder.classList.add("drop-target");
    });
    grid.addEventListener("dragleave", (e) => {
      const holder = e.target.closest("[data-id]");
      if (holder) holder.classList.remove("drop-target");
    });
    grid.addEventListener("drop", (e) => {
      if (!dragId) return;
      e.preventDefault();
      const holder = e.target.closest("[data-id]");
      const source = dragId;
      const target = holder ? holder.getAttribute("data-id") : null;
      clearDragging();
      if (target && target !== source) reorder(source, target);
    });
  }
  function bindGlobalKeys() {
    document.addEventListener("keydown", (e) => {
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

  // ---------- 吸顶 ----------
  // 窗口被 Rust 收进顶部后只剩一条触发边：鼠标进入展开，离开再收起。
  // snapEngaged 只在真正展开过之后才置位，普通窗口的鼠标进出不会误触发。
  function scheduleSnapHide() {
    if (snapHideTimer) window.clearTimeout(snapHideTimer);
    snapHideTimer = window.setTimeout(() => {
      snapHideTimer = 0;
      if (!state.snapEngaged) return;
      state.snapEngaged = false;
      // 只有鼠标从没进过展开后的窗口时才上锁：那种情况下收起后它仍压在触发边上，
      // 立刻再来一次 mouseenter 会陷入「展开→离开→收起→进入→展开」的抖动。
      // 真正进过窗口再离开的，收起后鼠标已在窗口外，不能上锁，否则下次靠近就打不开。
      snapRevealLocked = !snapMovedInside;
      Promise.resolve(window.bridge.snapHide())
        .then((hidden) => { if (!hidden) { snapRevealLocked = false; state.snapEngaged = true; } })
        .catch(() => { snapRevealLocked = false; state.snapEngaged = true; });
    }, 420);
  }
  function bindSnap() {
    if (!window.bridge || !window.bridge.isTauri) return;
    const root = document.documentElement;
    root.addEventListener("mouseenter", () => {
      if (snapHideTimer) { window.clearTimeout(snapHideTimer); snapHideTimer = 0; }
      if (snapRevealLocked) return;
      Promise.resolve(window.bridge.snapReveal())
        .then((revealed) => {
          if (revealed) { state.snapEngaged = true; snapMovedInside = false; }
        })
        .catch(() => {});
    });
    root.addEventListener("mousemove", () => {
      if (state.snapEngaged) snapMovedInside = true;
    });
    root.addEventListener("mouseleave", () => {
      // 收起后鼠标终于离开那条细边，才解锁下一次「靠近展开」。
      if (snapRevealLocked) { snapRevealLocked = false; return; }
      if (state.snapEnabled && state.snapEngaged) scheduleSnapHide();
    });
  }

  // ---------- 启动 ----------
  async function boot() {
    if (!window.bridge) { toast("桥接脚本没加载，界面用不了", true); return; }
    try {
      let view = null;
      try { view = localStorage.getItem(VIEW_KEY); } catch (err) { view = null; }
      if (view === "list" || view === "grid") state.view = view;
      // 吸顶开关是偏好，读失败就按关闭处理，别把整块界面带崩。
      if (window.bridge.isTauri) {
        try {
          const snap = await window.bridge.snapState();
          state.snapEnabled = Boolean(snap && snap.enabled);
        } catch (err) {
          state.snapEnabled = false;
        }
      }
      const result = await window.bridge.loadWall();
      state.wall = normalizeWall(result && result.wall);
      state.firstRun = Boolean(result && result.firstRun);
      // 首启且为空：停留在空态，主按钮就是「扫描本机应用目录」。
      if (state.wall.apps.length) state.firstRun = false;
      applyTheme();
      render();
    } catch (err) {
      // 读档失败也不能白屏：给一块空墙，用户至少还能继续操作。
      state.wall = emptyWall();
      applyTheme();
      render();
      toast("读取失败：" + errText(err), true);
    }
  }
  function init() {
    cacheDom();
    mountSeedButton();
    bindTopbar();
    bindSearch();
    bindView();
    bindSidebar();
    bindGrid();
    bindGlobalKeys();
    bindSnap();
    bindDrop();
    applyTheme();
    boot();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
