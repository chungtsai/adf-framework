// 進度報表的檔案連結（core/module-format.md 10.15）：找出文件中提到的圖片與文字檔（證據、log、程式碼位置）對應到專案中的哪個檔案。
// 只讀目錄與檔名、不讀檔案內容、不寫檔。只有這裡對應得到的檔案，才會由本機伺服器額外開放。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
const TEXT_EXT = ['log', 'txt', 'json', 'ndjson', 'jsonl', 'xml', 'xsd', 'xsl', 'csv', 'tsv', 'tap', 'html', 'htm', 'svg', 'md', 'yaml', 'yml', 'properties', 'ini', 'conf', 'toml', 'gradle',
  'java', 'kt', 'groovy', 'jsp', 'jspf', 'tag', 'tld', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'vue', 'css', 'scss', 'less', 'sql', 'pls', 'pks', 'pkb', 'prc', 'trg', 'ddl',
  'cs', 'vb', 'aspx', 'ascx', 'cshtml', 'asp', 'php', 'py', 'rb', 'go', 'c', 'h', 'cpp', 'cbl', 'pas', 'dfm', 'sh', 'bat', 'cmd', 'ps1', 'diff', 'patch', 'http'];
const EXT = [...IMAGE_EXT, ...TEXT_EXT].sort((a, b) => b.length - a.length).join('|');
/** 一般文字中的檔名或路徑，可接 :行號 或 :起-迄；第 1 組路徑、第 2 組起行、第 3 組迄行。畫面使用同一個樣式（隨 /api/refs 送出） */
export const REF_PATTERN = `(?<![\\w./\\\\@:-])((?:[\\w.@$-]+/)*[\\w.@$-]+\\.(?:${EXT}))(?::(\\d+)(?:[-~～](\\d+))?)?(?![\\w/]|\\.\\w)`;
/** 行內程式碼整段是一個檔案（可含空白與中文檔名） */
export const CODE_PATTERN = `^([^\`*<>|?:"]+\\.(?:${EXT}))(?::(\\d+)(?:[-~～](\\d+))?)?$`;
const REF = new RegExp(REF_PATTERN, 'gi'), CODE = new RegExp(CODE_PATTERN, 'i'), HAS_EXT = new RegExp(`\\.(?:${EXT})$`, 'i');
// 專案程式的產出與相依套件不列入；modules/ 內全部列入（證據資料夾可能使用任何名稱）
const SKIP_DIRS = new Set(['node_modules', 'target', 'dist', 'build', 'out', 'bin', 'obj', 'coverage', 'vendor', '__pycache__']);
const SENSITIVE = /^(?:secrets?|credentials?)(?:[._-]|$)|^id_[rd]sa/i;
export const FILE_LIMIT = 100000, CANDIDATES = 10, INDEX_TTL = 10000;

/** 文件中提到的檔案（不含行號、不重複） */
export function refsIn(text) {
  const out = new Set();
  for (const m of text.matchAll(REF)) out.add(m[1]);
  for (const m of text.matchAll(/`([^`\n]+)`/g)) { const c = CODE.exec(m[1].trim()); if (c) out.add(c[1]); }
  return [...out].filter(p => !p.startsWith('/') && !p.split('/').some(x => x === '..' || x === ''));
}

/** 專案中可以連結的檔案；略過隱藏檔、symlink、相依套件與產出資料夾、名稱像機密的檔案 */
export async function projectFiles(projectDir, limit = FILE_LIMIT) {
  const project = path.resolve(projectDir), out = [];
  let level = [''];
  while (level.length && out.length < limit) {
    const next = [];
    for (let i = 0; i < level.length; i += 32) {
      const part = level.slice(i, i + 32);
      const lists = await Promise.all(part.map(d => fs.promises.readdir(path.join(project, d), {withFileTypes: true}).catch(() => [])));
      lists.forEach((ents, k) => {
        for (const e of ents) {
          if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
          const rel = part[k] ? `${part[k]}/${e.name}` : e.name;
          if (e.isDirectory()) { if (e.name !== 'node_modules' && (rel.startsWith('modules/') || !SKIP_DIRS.has(e.name))) next.push(rel); }
          else if (e.isFile() && HAS_EXT.test(e.name) && !SENSITIVE.test(e.name)) out.push(rel);
        }
      });
    }
    level = next;
  }
  return out.slice(0, limit).sort();
}

/**
 * 對應一個檔名：完整路徑 → 所屬 Module 內的相對路徑 → 文件所在資料夾 → 所屬 Module 內結尾相同的檔案 → modules/ 以外結尾相同的檔案。
 * 其他 Module 的檔案不猜測。回傳候選路徑（可能多個，由使用者選擇）
 */
export function resolveRef(index, ref, module, dir) {
  const p = ref.replace(/^\.\//, ''), own = module ? `modules/${module}/` : null;
  for (const x of [p, own && own + p, dir && `${dir}/${p}`]) if (x && index.set.has(x)) return [x];
  const same = (index.byName.get(p.slice(p.lastIndexOf('/') + 1)) || []).filter(f => f === p || f.endsWith(`/${p}`));
  const mine = own ? same.filter(f => f.startsWith(own)) : [];
  return (mine.length ? mine : same.filter(f => !f.startsWith('modules/'))).slice(0, CANDIDATES);
}

/** 本機伺服器用：全部文件提到的檔案。load() 回傳 {sig, refs: {<module 或空字串>: {<檔名>: 路徑 | 1（Module 內的相對路徑）| [候選]}}} */
export function createFileRefs(projectDir, store) {
  const project = path.resolve(projectDir), cache = new Map(), granted = new Set();
  let index = null, at = 0, pending = null, last = null;
  const refresh = () => (pending ||= projectFiles(project).then(files => {
    const sig = crypto.createHash('sha1').update(files.join('\n')).digest('hex');
    if (index?.sig !== sig) {
      const byName = new Map();
      for (const f of files) { const n = f.slice(f.lastIndexOf('/') + 1); if (!byName.has(n)) byName.set(n, []); byName.get(n).push(f); }
      index = {sig, set: new Set(files), byName};
    }
    at = Date.now();
  }).finally(() => { pending = null; }));
  return {
    /** 文件提到而且存在的檔案才開放 */
    allows: rel => granted.has(rel),
    async load() {
      if (!index || Date.now() - at > INDEX_TTL) await refresh();
      const {docs, sig: docSig} = store.list(), sig = `${docSig}-${index.sig}`;
      if (last?.sig === sig) return last;
      const refs = {};
      granted.clear();
      for (const p of cache.keys()) if (!store.sigOf(p)) cache.delete(p);
      for (const d of docs) {
        const s = store.sigOf(d.path);
        if (cache.get(d.path)?.s !== s) cache.set(d.path, {s, names: refsIn(store.text(d.path) ?? '')});
        const map = refs[d.module ?? ''] ||= Object.create(null);
        for (const name of cache.get(d.path).names) {
          if (map[name]) continue;
          const hit = resolveRef(index, name, d.module, path.posix.dirname(d.path));
          if (!hit.length) continue;
          for (const h of hit) granted.add(h);
          map[name] = hit.length > 1 ? hit : hit[0] === `modules/${d.module}/${name}` ? 1 : hit[0];
        }
      }
      return last = {sig, refs};
    },
  };
}

/** 文字內容：UTF-8 不合法時以 Big5 讀取（舊系統常見）；含 NUL 視為二進位檔，回傳 null */
export function decodeText(buf) {
  if (buf.subarray(0, 8192).includes(0)) return null;
  for (const encoding of ['utf-8', 'big5']) try { return {text: new TextDecoder(encoding, {fatal: true}).decode(buf), encoding}; } catch { /* 試下一個 */ }
  return {text: buf.toString('utf8'), encoding: 'utf-8'};
}
