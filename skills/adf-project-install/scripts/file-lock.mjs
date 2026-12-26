// 跨程序的檔案鎖與不留半成品的寫檔，供 autopilot.mjs 使用（多個子代理會同時執行 decide）。
// 鎖定檔以「不存在才能建立」取得；持有者已結束時由下一個程序接手。全部同步執行，不需外部套件。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Windows 上檔案正被其他程序開啟或刪除時，會短暫回傳這些錯誤
const BUSY = process.platform === 'win32' ? ['EPERM', 'EACCES', 'EBUSY'] : [];
const held = new Map(); // 本程序持有的鎖（可重入）

function readLock(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } // 不存在，或對方正在寫入
}
function ownerGone(lock) {
  if (!lock?.token || lock.host !== os.hostname()) return false; // 其他電腦的程序無法判斷，不接手
  try { process.kill(lock.pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
}
/** 清除已結束程序留下的鎖。同一個 token 只有一個程序能取得清除權，刪除前再確認一次，不會誤刪新的鎖 */
function clearStale(file, lock) {
  const claim = `${file}.${lock.token}`;
  try { fs.mkdirSync(claim); } catch { return; }
  try { if (readLock(file)?.token === lock.token) fs.unlinkSync(file); }
  finally { fs.rmdirSync(claim); }
}

/** 取得鎖後執行 fn 並釋放；同一程序內可巢狀呼叫。逾時丟出錯誤，不強制取得 */
export function withFileLock(file, fn, {timeout = 30000} = {}) {
  const key = path.resolve(file);
  if (held.has(key)) return fn();
  const token = crypto.randomUUID(), until = Date.now() + timeout;
  for (;;) {
    let fd;
    try { fd = fs.openSync(key, 'wx'); } catch (e) {
      if (e.code !== 'EEXIST' && !BUSY.includes(e.code)) throw e;
      const lock = readLock(key);
      if (ownerGone(lock)) clearStale(key, lock);
      if (Date.now() > until) throw new Error(`等待 ${path.basename(key)} 超過 ${timeout / 1000} 秒（${lock ? `程序 ${lock.pid}，${lock.at}` : e.code}）；確認沒有其他工具在執行後，刪除 ${key} 再試`);
      sleep(15 + Math.random() * 25);
      continue;
    }
    try { fs.writeSync(fd, JSON.stringify({token, pid: process.pid, host: os.hostname(), at: new Date().toISOString()})); } finally { fs.closeSync(fd); }
    break;
  }
  held.set(key, token);
  try { return fn(); } finally {
    held.delete(key);
    if (readLock(key)?.token === token) fs.rmSync(key, {force: true, maxRetries: 5, retryDelay: 20});
  }
}

/** 先寫暫存檔再改名，讀取的一方不會看到寫到一半的內容 */
export function writeFileAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      if (!BUSY.includes(e.code) || i >= 50) { fs.rmSync(tmp, {force: true}); throw e; }
      sleep(20);
    }
  }
}
