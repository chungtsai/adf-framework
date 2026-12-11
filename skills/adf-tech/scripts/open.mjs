#!/usr/bin/env node
// ADF 教學網站（操作台）：以系統預設瀏覽器開啟 Skill 內附的本地靜態網頁，不連 GitHub、不啟動伺服器、不寫入任何檔案。
// 網頁是 repo docs/workbench/ 的副本（validate 檢查內容一致），與已安裝的 ADF 版本相同，內網或沒有網路也能開。
// 用法：node open.mjs [--page index|flows] [--no-open] [--json]
//   --page   index（操作台，預設）或 flows（情境流程動畫）
//   --no-open 只印出檔案路徑與 file:// 網址（ADF_NO_OPEN=1 或 CI 環境相同）
// exit code：0 完成（含無法開啟瀏覽器、只印出網址）；2 參數錯誤或找不到網頁檔
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const SITE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'site');
export const PAGES = {index: 'index.html', flows: 'flows.html'};

export function pagePath(page = 'index') {
  if (!Object.hasOwn(PAGES, page)) throw new Error(`--page 只接受 ${Object.keys(PAGES).join('、')}：${page}`);
  const file = path.join(SITE_DIR, PAGES[page]);
  if (!fs.existsSync(file)) throw new Error(`找不到教學網站檔案：${file}（請重新安裝 ADF）`);
  return file;
}

// 不經 shell 字串；Windows 以 explorer.exe 交給 .html 的預設程式（瀏覽器）
export function openCommand(file, platform = process.platform) {
  if (platform === 'win32') return ['explorer.exe', [file]];
  if (platform === 'darwin') return ['open', [file]];
  return ['xdg-open', [file]];
}

export function openInBrowser(file, {platform = process.platform, spawnImpl = spawn} = {}) {
  const [cmd, args] = openCommand(file, platform);
  return new Promise(resolve => {
    let child;
    try { child = spawnImpl(cmd, args, {detached: true, stdio: 'ignore', windowsHide: true}); } catch { return resolve(false); }
    child.once('error', () => resolve(false));
    child.once('spawn', () => { child.unref(); resolve(true); });
  });
}

export function parseArgs(argv) {
  const o = {page: 'index', open: true, json: false};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--page') { o.page = argv[++i]; if (!o.page) throw new Error('--page 需要值（index 或 flows）'); }
    else if (a === '--no-open') o.open = false;
    else if (a === '--json') o.json = true;
    else throw new Error(`不認得的參數：${a}`);
  }
  return o;
}

async function main() {
  let o, file;
  try { o = parseArgs(process.argv.slice(2)); file = pagePath(o.page); }
  catch (e) { console.error(e.message); process.exit(2); }
  const url = pathToFileURL(file).href;
  const skip = !o.open || process.env.ADF_NO_OPEN === '1' || !!process.env.CI;
  const opened = skip ? false : await openInBrowser(file);
  if (o.json) { console.log(JSON.stringify({tool: 'adf-tech', page: o.page, file, url, opened})); return; }
  console.log(`ADF 教學網站（本地檔案，不需網路）：${url}`);
  if (!opened) console.log(skip ? '未開啟瀏覽器（--no-open、ADF_NO_OPEN 或 CI），請手動開啟上面的網址或檔案。' : '無法自動開啟瀏覽器，請手動開啟上面的網址或檔案。');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
