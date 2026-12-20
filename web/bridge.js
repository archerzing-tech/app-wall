//! 前端 ↔ 后端桥接。
//!
//! 两个运行环境共用同一套界面：
//!   1. Tauri 窗口里 —— `window.__TAURI__` 存在，所有命令走原生。
//!   2. 浏览器预览 —— 没有原生层，退化为 localStorage + 演示数据，
//!      这样设计稿 / 截图检查也能在 http:// 下跑。
//!
//! 约定：bridge 暴露的每个方法都返回 Promise，错误以 string reject，
//! 界面层不需要知道自己在哪个环境里。

(function () {
  const tauri = window.__TAURI__;
  const hasTauri = Boolean(tauri && tauri.core && tauri.core.invoke);
  const invoke = hasTauri ? tauri.core.invoke : null;

  // 桌面端必须打上 data-tauri：styles.css 靠它把「浏览器预览的假窗口外壳」
  // （56px 留白 + 16px 圆角 + 外阴影）换成满视口。漏了这一句，原生窗口里会再
  // 套一层假窗口，用户看到的就是「内外两层 UI」。
  if (hasTauri) document.documentElement.setAttribute("data-tauri", "");

  const STORAGE_KEY = "appwall.wall.v1";
  const SETTINGS_KEY = "appwall.settings.v1";
  const DEMO = [
    ["Visual Studio Code", "开发", "/Applications/Visual Studio Code.app", "写代码的主战场，插件和终端都在里面", "#3b82f6", 0, "412 MB"],
    ["Figma", "设计", "/Applications/Figma.app", "画界面稿、做设计系统，和团队一起改", "#ec4899", 2, "186 MB"],
    ["IINA", "影音", "/Applications/IINA.app", "看视频用，字幕拖进去就行", "#22c55e", 5, "98 MB"],
    ["Postman", "开发", "/Applications/Postman.app", "调接口、存请求集合", "#f97316", 26, "620 MB"],
    ["Typora", "工具", "/Applications/Typora.app", "写 Markdown 笔记，所见即所得", "#8b5cf6", 47, "88 MB"],
    ["OBS Studio", "影音", "/Applications/OBS.app", "录屏和直播推流，之前配过场景", "#ef4444", 88, "540 MB"],
    ["Krita", "设计", "/Applications/Krita.app", "画插图和上色，笔刷很多", "#14b8a6", 140, "1.2 GB"],
    ["Alfred", "工具", "/Applications/Alfred.app", "快捷启动器，用 Cmd+Space 调出来", "#6366f1", 1, "24 MB"],
  ];

  function demoWall() {
    const apps = DEMO.map(([name, category, path, desc, color, days, size], index) => ({
      id: "demo" + index,
      name,
      icon: "",
      category,
      desc,
      path,
      exec: path,
      kind: "desktop",
      color,
      lastUsed: days === 0 ? "今天" : days + " 天前",
      days,
      size,
      usedAt: Math.floor(Date.now() / 1000) - days * 86400,
    }));
    return {
      wall: {
        version: 1,
        theme: "dark",
        apps,
        spaces: [
          { id: "all", name: "全部应用", color: "#818cf8", items: null },
          { id: "demo-work", name: "工作台", color: "#6366f1", items: ["demo0", "demo1", "demo3", "demo7"] },
          { id: "demo-design", name: "设计稿", color: "#ec4899", items: ["demo1", "demo6"] },
          { id: "demo-av", name: "影音", color: "#22c55e", items: ["demo2", "demo5"] },
        ],
      },
      firstRun: false,
    };
  }

  // ---------- 浏览器预览层 ----------
  function readLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return demoWall();
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.wall) return demoWall();
      return { wall: parsed.wall, firstRun: false };
    } catch (err) {
      return demoWall();
    }
  }

  function writeLocal(wall) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ wall }));
    } catch (err) {
      /* 预览环境写不进去就算了 */
    }
    return wall;
  }

  function defaultSettings() {
    return { snapToTop: true, appKindFilter: "all" };
  }

  function readSettings() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      return {
        snapToTop: typeof parsed.snapToTop === "boolean" ? parsed.snapToTop : true,
        appKindFilter: ["all", "desktop", "cli"].indexOf(parsed.appKindFilter) >= 0 ? parsed.appKindFilter : "all",
      };
    } catch (err) {
      return defaultSettings();
    }
  }

  function writeSettings(settings) {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (err) { /* 预览写不进去就算了 */ }
    return settings;
  }

  function recompute(wall) {
    const now = Math.floor(Date.now() / 1000);
    wall.apps.forEach((app) => {
      if (!app.usedAt) {
        app.days = 999;
        app.lastUsed = "从未打开";
        return;
      }
      const days = Math.max(0, Math.floor((now - app.usedAt) / 86400));
      app.days = days;
      app.lastUsed =
        days === 0 ? "今天" : days === 1 ? "昨天" : days < 30 ? days + " 天前" : days < 365 ? Math.floor(days / 30) + " 个月前" : Math.floor(days / 365) + " 年前";
    });
    return wall;
  }

  const api = {
    isTauri: hasTauri,

    async loadWall() {
      if (hasTauri) return invoke("load_wall");
      return readLocal();
    },

    async saveWall(wall) {
      if (hasTauri) return invoke("save_wall", { wall });
      return recompute(writeLocal(wall));
    },

    async refreshIcons() {
      if (hasTauri) return invoke("refresh_icons");
      return readLocal().wall;
    },

    async seedFirstRun() {
      if (hasTauri) return invoke("seed_first_run", { limit: 24 });
      return readLocal().wall;
    },

    async scanFolder(path) {
      if (hasTauri) return invoke("scan_folder", { path: path || null });
      throw new Error("浏览器预览无法扫描本机目录，请在桌面应用里试。");
    },

    async scanDropped(paths) {
      if (hasTauri) return invoke("scan_dropped", { paths });
      throw new Error("浏览器预览拿不到拖入文件的真实路径。");
    },

    async resolveDropped(hits) {
      if (hasTauri) return invoke("resolve_dropped", { hits });
      return null;
    },

    async pickFolder() {
      if (hasTauri) return invoke("pick_folder");
      return null;
    },

    async importApps(hits, spaceId) {
      if (hasTauri) return invoke("import_apps", { hits, spaceId: spaceId || null });
      const wall = recompute(readLocal().wall);
      let added = 0;
      let skipped = 0;
      const fresh = [];
      hits.forEach((hit) => {
        const known = wall.apps.some((a) => a.id === hit.id || a.name.toLowerCase() === hit.name.toLowerCase());
        if (known) {
          skipped += 1;
          return;
        }
        wall.apps.push({
          id: hit.id,
          name: hit.name,
          icon: hit.icon || "",
          category: hit.category || "工具",
          desc: hit.desc || "",
          path: hit.path,
          version: hit.version || "",
          exec: hit.exec,
          kind: hit.kind === "cli" ? "cli" : "desktop",
          color: hit.color || "#6366f1",
          lastUsed: "从未打开",
          days: 999,
          size: hit.size || "—",
          usedAt: hit.usedAt || 0,
        });
        fresh.push(hit.id);
        added += 1;
      });
      const target = wall.spaces.find((s) => s.id === spaceId && s.id !== "all");
      if (target) target.items = (target.items || []).concat(fresh.filter((id) => !(target.items || []).includes(id)));
      return { wall: writeLocal(wall), added, skipped, freshIds: fresh };
    },

    async launchApp(id) {
      if (hasTauri) return invoke("launch_app", { id });
      const wall = recompute(readLocal().wall);
      const app = wall.apps.find((a) => a.id === id);
      if (app) app.usedAt = Math.floor(Date.now() / 1000);
      recompute(wall);
      return writeLocal(wall);
    },

    async revealApp(path) {
      if (hasTauri) return invoke("reveal_app", { path });
      throw new Error("浏览器预览无法打开访达。");
    },

    async probeReport() {
      if (hasTauri) return invoke("probe_report");
      return null;
    },

    /// 应用版本。桌面端走 probe_report（后端 env!("CARGO_PKG_VERSION")，单一来源）；
    /// 浏览器预览没有原生探针，返回与 Cargo.toml 一致的常量仅供看版式。
    async appVersion() {
      if (hasTauri) {
        try {
          const probe = await invoke("probe_report");
          return (probe && probe.version) || "";
        } catch (err) { return ""; }
      }
      return "0.2.3";
    },

    /// 偏好。浏览器预览也存一份，方便调界面；吸顶对预览没有实际意义。
    async settingsState() {
      if (hasTauri) return invoke("settings_state");
      return readSettings();
    },

    async setAppKindFilter(filter) {
      if (hasTauri) return invoke("set_app_kind_filter", { filter });
      const next = writeSettings({ ...readSettings(), appKindFilter: filter });
      return { appKindFilter: next.appKindFilter };
    },

    /// 吸顶状态。浏览器预览没有原生窗口，一律返回关闭。
    async snapState() {
      if (hasTauri) return invoke("snap_state");
      return { enabled: false, hidden: false };
    },

    async setSnapEnabled(enabled) {
      if (hasTauri) return invoke("set_snap_enabled", { enabled });
      writeSettings({ ...readSettings(), snapToTop: enabled });
      return { enabled: false, hidden: false };
    },

    /// 鼠标进入顶部触发条；返回是否真的展开了。
    async snapReveal() {
      if (hasTauri) return invoke("snap_reveal");
      return false;
    },

    /// 展开后鼠标离开窗口；返回是否真的收起了。
    async snapHide() {
      if (hasTauri) return invoke("snap_hide");
      return false;
    },

    /// 自动更新：桌面端由后端持有 Update 并在安装命令里完成下载/验签/安装。
    async checkForUpdate() {
      if (hasTauri && invoke) return invoke("check_for_update");
      return null;
    },

    async installUpdate() {
      if (hasTauri && invoke) return invoke("install_pending_update");
      throw new Error("浏览器预览不能安装更新");
    },

    async restartAfterUpdate() {
      if (hasTauri && invoke) return invoke("restart_after_update");
    },

    onUpdateProgress(handler) {
      if (hasTauri && tauri && tauri.event && tauri.event.listen) {
        let unlisten = null;
        let cancelled = false;
        const tryListen = () => {
          tauri.event.listen("appwall://update-progress", (event) => {
            if (!cancelled && handler) handler(event.payload || {});
          }).then((fn) => {
            unlisten = fn;
            if (cancelled && unlisten) unlisten();
          }).catch(() => {});
        };
        tryListen();
        return () => { cancelled = true; if (unlisten) unlisten(); };
      }
      return () => {};
    },

    /// 原生拖放事件：Rust 端收 WebviewEvent 后发这三个事件。
    /// 浏览器预览拿不到真实路径，只做视觉反馈。
    onDragDrop(handlers) {
      if (hasTauri && tauri.event && tauri.event.listen) {
        Promise.all([
          tauri.event.listen("appwall://drag-enter", () => handlers.enter && handlers.enter()),
          tauri.event.listen("appwall://drag-leave", () => handlers.leave && handlers.leave()),
          tauri.event.listen("appwall://drag-drop", (event) => handlers.drop && handlers.drop(event.payload || [])),
        ]).catch(() => {});
      }
      return () => {};
    },
  };

  window.bridge = api;
})();
