// README 截图生成器：用无头 Chrome 打开浏览器预览，截出 README 需要的几张状态图。
// 为什么不用原生窗口截图：本机 TCC 不给屏幕录制权限，screencapture 只能拿到壁纸。
// 预览层跑的是同一份 web/，视觉与桌面端一致（data-tauri 只影响外壳铺满/圆角）。
//
// 用法：node tools/make-screenshots.mjs [输出目录]
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";

const OUT = path.resolve(process.argv[2] || "docs/screenshots");
const PORT = 9477;
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const URL = "http://127.0.0.1:8791/index.html";

fs.mkdirSync(OUT, { recursive: true });

const chrome = spawn(
  CHROME,
  [
    `--remote-debugging-port=${PORT}`,
    "--headless=new",
    "--hide-scrollbars",
    "--force-device-scale-factor=2",
    `--user-data-dir=/tmp/appwall-shots-${process.pid}`,
    "--window-size=1440,900",
    "about:blank",
  ],
  { stdio: "ignore" }
);

await sleep(1800);
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));

let seq = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });

const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  const file = path.join(OUT, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(r.result.data, "base64"));
  console.log("  →", file);
};

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: 1440,
  height: 900,
  deviceScaleFactor: 2,
  mobile: false,
});
await send("Page.navigate", { url: URL });
await sleep(2400);

// 每次都从干净的演示数据开始，截图要可复现。
await evaluate(`localStorage.removeItem('appwall.wall.v1'); location.reload(); 1`);
await sleep(2200);

console.log("grid");
await shot("01-grid");

console.log("list");
await evaluate(`document.querySelector('#btnList').click()`);
await sleep(500);
await shot("02-list");
await evaluate(`document.querySelector('#btnGrid').click()`);
await sleep(400);

console.log("detail");
await evaluate(`document.querySelectorAll('#grid .card')[1].click()`);
await sleep(600);
await shot("03-detail");
await evaluate(`document.querySelector('.modal-x').click()`);
await sleep(400);

console.log("edit");
await evaluate(`document.querySelectorAll('#grid .card')[0].querySelector('.edit-btn').click()`);
await evaluate(`(()=>{const t=document.querySelector('.desc-input');t.value='写代码的主战场，插件和终端都在里面';t.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`);
await sleep(500);
await shot("04-inline-edit");
await evaluate(`document.querySelector('.desc-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
await sleep(300);

console.log("space + smart");
await evaluate(`document.querySelectorAll('#spaceList .side-item')[1].click()`);
await sleep(400);
await evaluate(`document.querySelectorAll('#smartList .side-item')[1].click()`);
await sleep(500);
await shot("05-space-filter");
await evaluate(`document.querySelectorAll('#smartList .side-item')[1].click()`);
await evaluate(`document.querySelectorAll('#spaceList .side-item')[0].click()`);
await sleep(400);

console.log("organize");
await evaluate(`document.querySelector('#btnOrganize').click()`);
await sleep(900);
await shot("06-organize");
await evaluate(`document.querySelector('#btnOrganize').click()`);
await sleep(400);

console.log("context menu");
await evaluate(
  `document.querySelectorAll('#grid .card')[3].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:560,clientY:420}))`
);
await sleep(700);
await shot("07-context-menu");
await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
await sleep(300);

console.log("scan panel");
await evaluate(`document.querySelector('#btnScan').click()`);
await sleep(500);
await evaluate(`(()=>{const i=document.querySelector('#modalRoot input');i.value='/Applications';return 1})()`);
await sleep(300);
await shot("08-scan");
await evaluate(`document.querySelector('.modal-x')?.click()`);
await sleep(400);

console.log("light theme");
await evaluate(`document.querySelector('#btnTheme').click()`);
await sleep(700);
await shot("09-light");
await evaluate(`document.querySelector('#btnTheme').click()`);
await sleep(500);

console.log("empty state");
await evaluate(`(()=>{localStorage.setItem('appwall.wall.v1',JSON.stringify({wall:{version:1,theme:'dark',apps:[],spaces:[{id:'all',name:'全部应用',color:'#818cf8',items:null}]}}));location.reload();return 1})()`);
await sleep(2200);
await shot("10-empty");

ws.close();
chrome.kill();
console.log("done");
