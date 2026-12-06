// 无头 Chrome 驱动：打开应用墙的浏览器预览，收集控制台报错、做几次交互、截图。
// 用法：node tools/preview-check.mjs [url] [outPrefix]
// 依赖：本机 Chrome（CDP over WebSocket），不引第三方包。
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import net from "node:net";

const URL_ARG = process.argv[2] || "http://127.0.0.1:8791/index.html";
const PREFIX = process.argv[3] || "/tmp/appwall";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9333;

function waitPort(port, tries = 40) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const attempt = () => {
      const sock = net.connect(port, "127.0.0.1");
      sock.once("connect", () => {
        sock.destroy();
        resolve();
      });
      sock.once("error", () => {
        sock.destroy();
        if (++n > tries) reject(new Error("CDP 端口没起来"));
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

const chrome = spawn(
  CHROME,
  [
    `--remote-debugging-port=${PORT}`,
    "--headless=new",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=2",
    "--user-data-dir=/tmp/appwall-cdp-profile",
    "--window-size=1440,900",
    URL_ARG,
  ],
  { stdio: "ignore" }
);

const result = { consoleErrors: [], steps: [] };
try {
  await waitPort(PORT);
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("没有页面 target");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });

  let id = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    if (data.id && pending.has(data.id)) {
      pending.get(data.id)(data);
      pending.delete(data.id);
    } else if (data.method) {
      events.push(data);
    }
  };
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const mid = ++id;
      pending.set(mid, (data) => (data.error ? rej(new Error(JSON.stringify(data.error))) : res(data.result)));
      ws.send(JSON.stringify({ id: mid, method, params }));
    });

  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Page.navigate", { url: URL_ARG });
  await sleep(1800);

  const evaluate = async (expr) => {
    const out = await send("Runtime.evaluate", {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.text + " " + (out.exceptionDetails.exception?.description || ""));
    return out.result.value;
  };

  const consoleErrors = events
    .filter((e) => e.method === "Runtime.exceptionThrown" || (e.method === "Log.entryAdded" && e.params.entry.level === "error"))
    .map((e) =>
      e.method === "Runtime.exceptionThrown"
        ? e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text
        : `${e.params.entry.text} ${e.params.entry.url || ""}`
    );

  const shot = async (name) => {
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    const { writeFile } = await import("node:fs/promises");
    const path = `${PREFIX}-${name}.png`;
    await writeFile(path, Buffer.from(data, "base64"));
    return path;
  };

  const snap = async (label) => ({
    label,
    title: await evaluate(`document.querySelector('#viewTitle')?.textContent || ''`),
    count: await evaluate(`document.querySelector('#viewCount')?.textContent || ''`),
    cards: await evaluate(`document.querySelectorAll('#grid .card').length`),
    rows: await evaluate(`document.querySelectorAll('#grid .row').length`),
    spaces: await evaluate(`[...document.querySelectorAll('#spaceList .side-item')].map(e=>e.textContent.trim())`),
    smart: await evaluate(`[...document.querySelectorAll('#smartList .side-item')].map(e=>e.textContent.trim())`),
    stats: await evaluate(`document.querySelector('#sideStats')?.textContent || ''`),
    crumb: await evaluate(`document.querySelector('#crumb')?.textContent || ''`),
    errors: consoleErrors.slice(),
  });

  result.steps.push(await snap("initial"));
  result.shots = [await shot("01-initial")];

  // 搜索 + 高亮
  await evaluate(`(()=>{const s=document.querySelector('#search');s.value='fig';s.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`);
  await sleep(400);
  result.steps.push({ ...(await snap("search-fig")), marks: await evaluate(`document.querySelectorAll('mark').length`) });
  result.shots.push(await shot("02-search"));

  // Esc 清空
  await evaluate(`document.querySelector('#search').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await sleep(300);
  result.steps.push(await snap("after-esc"));

  // 智能分组
  await evaluate(`document.querySelectorAll('#smartList .side-item')[2].click()`);
  await sleep(400);
  result.steps.push(await snap("smart-frozen"));
  result.shots.push(await shot("03-smart"));

  // 空间切换
  await evaluate(`document.querySelectorAll('#spaceList .side-item')[1].click()`);
  await sleep(400);
  result.steps.push(await snap("space-2"));

  // 列表视图
  await evaluate(`document.querySelector('#btnList').click()`);
  await sleep(400);
  result.shots.push(await shot("04-list"));
  result.steps.push({ ...(await snap("list")), listClass: await evaluate(`document.querySelector('#grid').className`) });
  await evaluate(`document.querySelector('#btnGrid').click()`);
  await sleep(300);

  // 详情弹层：单击卡片正文即打开
  await evaluate(`(()=>{const c=document.querySelector('#grid .card');c.dispatchEvent(new MouseEvent('click',{bubbles:true}));return 1})()`);
  await sleep(500);
  result.steps.push({ label: "detail", modal: await evaluate(`document.querySelector('#modalRoot .modal-backdrop') ? document.querySelector('#modalRoot').innerText.slice(0,220) : null`) });
  result.shots.push(await shot("05-detail"));
  await evaluate(`document.querySelector('#modalRoot .modal-x')?.click()`);
  await sleep(300);

  // 整理模式
  await evaluate(`document.querySelector('#btnOrganize').click()`);
  await sleep(600);
  result.steps.push({
    label: "organize",
    gridClass: await evaluate(`document.querySelector('#grid').className`),
    delButtons: await evaluate(`document.querySelectorAll('#grid .del-btn').length`),
    label: await evaluate(`document.querySelector('#organizeLabel').textContent`),
  });
  result.shots.push(await shot("06-organize"));
  await evaluate(`document.querySelector('#btnOrganize').click()`);
  await sleep(300);

  // 扫描面板
  await evaluate(`document.querySelector('#btnScan').click()`);
  await sleep(500);
  result.shots.push(await shot("07-scan"));
  result.steps.push({ label: "scan", text: await evaluate(`document.querySelector('#modalRoot').innerText.slice(0,300)`) });
  await evaluate(`document.querySelector('#modalRoot .modal-x')?.click()`);
  await sleep(300);

  // 空态 / 主题
  await evaluate(`document.querySelector('#btnTheme').click()`);
  await sleep(400);
  result.steps.push({
    label: "theme",
    theme: await evaluate(`document.documentElement.dataset.theme`),
    icon: await evaluate(`document.querySelector('#btnTheme').textContent.trim()`),
  });
  result.shots.push(await shot("08-light"));
  await evaluate(`document.querySelector('#btnTheme').click()`);
  await evaluate(`document.querySelector('#btnTheme').click()`);
  await sleep(200);

  result.steps.at(-1).consoleErrors = consoleErrors.slice();
  result.consoleErrors = consoleErrors;
  ws.close();
} catch (err) {
  result.fatal = String(err && err.stack ? err.stack : err);
} finally {
  chrome.kill("SIGTERM");
  console.log(JSON.stringify(result, null, 2));
}
