// 深度交互自测（浏览器预览层）：新建空间、行内编辑 + 持久化、右键菜单、
// 拖拽排序、整理模式删除、扫描面板报错。断言失败直接 exit 1。
// 用法：node tools/interact-check.mjs
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 9335;
const URL_ARG = "http://127.0.0.1:8791/index.html";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const checks = [];
const ok = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, "--headless=new", "--disable-gpu", "--no-first-run",
  "--user-data-dir=/tmp/appwall-interact", "--window-size=1440,900", URL_ARG,
], { stdio: "ignore" });

let ws;
try {
  for (let i = 0; i < 60; i++) {
    try { await fetch(`http://127.0.0.1:${PORT}/json/list`); break; } catch { await sleep(200); }
  }
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pend = new Map();
  const logs = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
    else if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Runtime.enable"); await send("Page.enable");
  await send("Page.navigate", { url: URL_ARG });
  await sleep(2000);

  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };

  // 重置到已知状态
  await ev(`localStorage.removeItem('appwall.wall.v1'); location.reload(); 1`);
  await sleep(2000);
  ok("初始加载 8 张卡片", (await ev(`document.querySelectorAll('#grid .card').length`)) === 8);

  // 1) 新建空间
  await ev(`document.querySelector('#btnNewSpace').click()`);
  await sleep(400);
  const inputSel = await ev(`(()=>{const i=document.querySelector('#modalRoot input, #modalRoot textarea');return i?i.id||i.className:null})()`);
  ok("新建空间弹层出现输入框", !!inputSel, inputSel);
  await ev(`(()=>{const i=document.querySelector('#modalRoot input, #modalRoot textarea');i.value='写作台';i.dispatchEvent(new Event('input',{bubbles:true}));
     document.querySelector('#modalRoot form, #modalRoot').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
     const b=[...document.querySelectorAll('#modalRoot button')].find(x=>/确定|创建|好|保存/.test(x.textContent));if(b)b.click();return 1})()`);
  await sleep(600);
  const spaces = await ev(`[...document.querySelectorAll('#spaceList .side-item .side-label')].map(e=>e.textContent)`);
  ok("空间创建成功并可切换", spaces.includes("写作台"), JSON.stringify(spaces));
  ok("新空间自动选中", (await ev(`document.querySelector('#crumb').textContent`)).includes("写作台") ||
     (await ev(`document.querySelector('#viewTitle').textContent`)) === "写作台");
  ok("新空间为空态", (await ev(`!document.querySelector('#empty').hidden`)) === true);

  // 2) 行内编辑：写描述 → Enter 保存 → 重载后仍在
  await ev(`document.querySelectorAll('#spaceList .side-item')[0].click()`);
  await sleep(400);
  await ev(`document.querySelector('#grid .card .edit-btn').click()`);
  await sleep(400);
  await ev(`(()=>{const t=document.querySelector('.desc-input');t.focus();t.value='这是我的用途说明';t.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`);
  await sleep(300);
  const over = await ev(`(()=>{const c=document.querySelector('.desc-count');return c?c.textContent.trim():'(无计数)'})()`);
  ok("编辑态有字数计数", /\d+\/120/.test(over), over);
  await ev(`(()=>{const t=document.querySelector('.desc-input');t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));return 1})()`);
  await sleep(700);
  const shown = await ev(`document.querySelector('#grid .card .card-desc').textContent`);
  ok("行内编辑保存并回显", shown.includes("这是我的用途说明"), shown);
  await ev(`location.reload();1`);
  await sleep(2200);
  ok("描述持久化（重载后仍在）", (await ev(`document.querySelector('#grid .card .card-desc').textContent`)).includes("这是我的用途说明"));

  // 3) 120 字上限
  await ev(`document.querySelector('#grid .card .edit-btn').click()`);
  await sleep(300);
  const truncated = await ev(`(()=>{const t=document.querySelector('.desc-input');t.value='字'.repeat(160);t.dispatchEvent(new Event('input',{bubbles:true}));
     const n=t.value.length;t.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return n})()`);
  ok("描述截断到 120 字", truncated === 120, String(truncated));
  await sleep(300);

  // 4) 右键菜单 + 加入空间
  await ev(`document.querySelector('#grid .card').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:300,clientY:300}))`);
  await sleep(400);
  const ctxItems = await ev(`[...document.querySelectorAll('.ctx .ctx-item')].map(e=>e.textContent.trim())`);
  ok("右键菜单有多项", ctxItems.length >= 5, JSON.stringify(ctxItems));
  const subOk = await ev(`(()=>{const it=[...document.querySelectorAll('.ctx .ctx-item')].find(e=>e.textContent.includes('加入空间'));if(!it)return 'no-item';it.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));it.click();return !!document.querySelector('.ctx-sub')})()`);
  ok("「加入空间」子菜单展开", subOk === true, String(subOk));
  const targetSpace = await ev(`(()=>{const s=document.querySelector('.ctx-sub');if(!s)return 'no-sub';const it=[...s.querySelectorAll('*')].find(e=>e.textContent.trim()==='写作台');if(!it)return 'no-space';it.click();return 'clicked'})()`);
  await sleep(700);
  const counts = await ev(`[...document.querySelectorAll('#spaceList .side-item')].map(e=>e.textContent.trim())`);
  ok("加入空间后计数变化", targetSpace === "clicked" && counts.some((c) => /写作台1/.test(c)), JSON.stringify(counts));

  // 5) 拖拽排序（走到自定义空间里做）
  await ev(`document.querySelectorAll('#spaceList .side-item')[1].click()`);
  await sleep(400);
  const before = await ev(`[...document.querySelectorAll('#grid .card')].map(c=>c.dataset.id)`);
  if (before.length >= 2) {
    const swapped = await ev(`(()=>{
      const cs=[...document.querySelectorAll('#grid .card')];
      const a=cs[0],b=cs[1];
      const dt=new DataTransfer();
      a.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));
      b.dispatchEvent(new DragEvent('dragover',{bubbles:true,dataTransfer:dt}));
      b.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt}));
      a.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:dt}));
      return [a.dataset.id,b.dataset.id].join(',');
    })()`);
    await sleep(700);
    const after = await ev(`[...document.querySelectorAll('#grid .card')].map(c=>c.dataset.id)`);
    ok("拖拽改变了顺序", before.join() !== after.join(), `${before.join()} -> ${after.join()} (拖动 ${swapped})`);
  } else {
    ok("拖拽改变了顺序", false, "空间内卡片不足 2 张");
  }

  // 6) 单击打开详情（双改单之后的核心交互）；拖拽后那一下不能弹详情
  ok("拖拽后不误弹详情", (await ev(`!document.querySelector('#modalRoot .modal-backdrop')`)) === true);
  await ev(`(()=>{const c=document.querySelector('#grid .card');c.dispatchEvent(new MouseEvent('click',{bubbles:true}));return 1})()`);
  await sleep(600);
  const modalOpen = await ev(`(()=>{const m=document.querySelector('#modalRoot .modal-backdrop');return m?m.innerText:'(没有弹层)'})()`);
  ok("单击卡片打开详情", /安装位置|可执行文件/.test(modalOpen), modalOpen.replace(/\n/g, " / "));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));1`);
  await sleep(400);
  ok("Esc 关闭详情", (await ev(`!document.querySelector('#modalRoot .modal-backdrop')`)) === true);
  // 7) 整理模式删除
  await ev(`document.querySelector('#btnOrganize').click()`);
  await sleep(700);
  const orgClick = await ev(`(()=>{const c=document.querySelector('#grid .card');c.dispatchEvent(new MouseEvent('click',{bubbles:true}));return !document.querySelector('#modalRoot .modal-backdrop')})()`);
  ok("整理模式下单击不弹详情", orgClick === true);
  const delCount = await ev(`document.querySelectorAll('#grid .del-btn').length`);
  ok("整理模式出现删除按钮", delCount > 0, String(delCount));
  const countBefore = await ev(`document.querySelectorAll('#grid .card').length`);
  await ev(`document.querySelector('#grid .card .del-btn').click()`);
  await sleep(800);
  const countAfter = await ev(`document.querySelectorAll('#grid .card').length`);
  ok("删除一个成员", countAfter === countBefore - 1, `${countBefore} -> ${countAfter}`);
  await ev(`document.querySelector('#btnOrganize').click()`);
  await sleep(400);
  ok("退出整理模式清掉 class", !(await ev(`document.querySelector('#grid').className`)).includes("is-organize"));

  // 7) 扫描面板：浏览器预览点扫描要报人话错误
  await ev(`document.querySelector('#btnScan').click()`);
  await sleep(500);
  await ev(`(()=>{const b=[...document.querySelectorAll('#modalRoot button')].find(x=>x.textContent.trim()==='扫描');if(b)b.click();return 1})()`);
  await sleep(900);
  const toastText = await ev(`(()=>{const t=document.querySelector('#toast');return t&&!t.hidden?t.textContent:'(无 toast)'})()`);
  ok("扫描失败给出可读提示", /桌面|无法|不能|路径/.test(toastText), toastText);
  ok("toast 标红", (await ev(`document.querySelector('#toast').className`)).includes("is-error"));
  await ev(`document.querySelector('#modalRoot .modal-x')?.click()`);
  await sleep(300);

  // 8) ⌘K 聚焦搜索
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true}))`);
  await sleep(300);
  ok("⌘K 聚焦搜索框", (await ev(`document.activeElement === document.querySelector('#search')`)) === true);

  ok("无未捕获异常", logs.length === 0, logs.join(" | "));
} catch (err) {
  ok("脚本执行", false, String(err && err.message ? err.message : err));
} finally {
  if (ws) ws.close();
  chrome.kill("SIGTERM");
  const failed = checks.filter((c) => !c.pass);
  for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${c.detail ? "  — " + c.detail : ""}`);
  console.log(failed.length ? `\n${failed.length} 项失败` : `\n全部 ${checks.length} 项通过`);
  process.exit(failed.length ? 1 : 0);
}
