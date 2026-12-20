// 多分类交付的静态契约探针：校验 app.js / styles.css / index.html 的关键接线。
// 纯文本断言，不依赖浏览器；配合 cargo test 一起构成可复现证据。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const js = readFileSync(join(root, 'web/app.js'), 'utf8');
const css = readFileSync(join(root, 'web/styles.css'), 'utf8');
const html = readFileSync(join(root, 'web/index.html'), 'utf8');

const checks = [
  ['app.js 定义多分类候选列表 CATEGORIES', /const CATEGORIES = \[[^\]]*"AI"[^\]]*"影视制作"/.test(js)],
  ['app.js 定义 appCategories 兼容函数', /function appCategories\(app\)/.test(js)],
  ['卡片角标用 appCategories 渲染多标签', /appCategories\(app\)\.map\(catLabel\)\.join/.test(js)],
  ['搜索匹配全部分类', /appCategories\(app\)\.map\(catLabel\)\.join\(" "\)/.test(js)],
  ['详情弹层含分类 chip 区块', /id="detailCats"/.test(js) && /id="detailSpaces"/.test(js)],
  ['分类 chip 点击写入 categories 与 category', /target\.categories = list;[\s\S]*target\.category = list\[0\]/.test(js)],
  ['空间 chip 点击走 toggleMembership', /toggleMembership\(key, appId\)/.test(js)],
  ['中文翻译含 catAi / catFilm', /catAi: "AI"[\s\S]*catFilm: "影视制作"/.test(js)],
  ['英文翻译含 catAi / catFilm', /catAi: "AI"[\s\S]*catFilm: "Film"/.test(js)],
  ['styles.css 定义 chip 样式', /\.chip\.is-on \{/.test(css) && /\.chip-list \{/.test(css)],
  ['index.html DOM 契约登记 chip', /chip-section[\s\S]*chip\(\.is-on\)/.test(html)],
  ['安装态：state 含 installingIds', /installingIds: new Set\(\)/.test(js)],
  ['安装态：卡片加 is-installing 与进度环', /installing \? " is-installing"/.test(js) && /class="install-ring"/.test(js)],
  ['安装态：drop 导入标记开始、补全后结束', /markInstalling\(fresh\)/.test(js) && /finishInstallingAll\(fresh\)/.test(js)],
  ['安装态：8 秒超时兜底', /finishInstalling\(id\), 8000/.test(js)],
  ['安装态：CSS 进度环旋转与模糊占位', /@keyframes install-spin/.test(css) && /\.card\.is-installing \.card-icon/.test(css)],
  ['安装态：中英文案 installing', /installing: "安装中…"/.test(js) && /installing: "Installing…"/.test(js)],
  ['安装态：DOM 契约登记', /is-installing[\s\S]*install-ring/.test(html)],
];

let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
