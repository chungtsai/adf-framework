// 進度報表的文件閱讀（core/module-format.md 10.12）：文件清單與 Markdown 轉換。只讀檔案、不做檢查、不寫檔。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// 專案根目錄額外開放的檔案；其他根目錄檔案一律不提供
export const ROOT_DOCS = ['glossary.md', 'module-map.md', 'srs.md'];
// 有 ID 詳細頁的識別碼（10.13）；放在這裡避免 spec-items／knowledge 與 report 循環引用時尚未初始化
export const ITEM_TYPES = ['REQ', 'LB', 'BR', 'VAL', 'Q', 'UI', 'MIG', 'FS', 'TC'];
export const DOC_EXT = /\.(md|ya?ml)$/i;

// Module 內的顯示順序與名稱；沒有列出的檔案接在後面，以文件標題顯示
const MODULE_DOCS = [
  [/^specification\.md$/, '規格書'], [/^srs\.md$/, '規格書（SRS）'], [/^manifest\.yaml$/, 'Manifest'],
  [/^analysis\/legacy-behavior\.md$/, 'Legacy 行為清單'], [/^spec\/requirements\.md$/, '需求'], [/^spec\/rules\.md$/, '規則'],
  [/^spec\/standards\.md$/, '規範適用性'], [/^design\/design\.md$/, '設計'], [/^design\/model\.yaml$/, '功能模型'],
  [/^decisions\/(.+)\.md$/, '決策紀錄'], [/^verification\/functional-scenarios\.md$/, '功能情境'], [/^verification\/test-cases\.md$/, '測試案例'],
  [/^verification\/test-report-(.+)\.md$/, '測試報告'], [/^verification\/test-history\.md$/, '測試報告封存紀錄'],
  [/^verification\/comparison\.md$/, '結果比對'], [/^verification\/traceability\.md$/, '追溯表'],
  [/^verification\/acceptance-(.+)\.md$/, '驗收清單'], [/^verification\/hooks\.md$/, 'Hook 紀錄'],
  [/^verification\/guidance\.md$/, '導引回應紀錄'], [/^verification\/alm-mapping\.md$/, 'ALM 對照表'],
];
const ROOT_LABEL = {'glossary.md': '專案通用語言', 'module-map.md': '模組地圖', 'srs.md': '系統需求規格書（SRS）'};
const unquote = v => v.replace(/\s+#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2');

function head(text) {
  const src = text.replace(/^\uFEFF/, ''), fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(src);
  const field = k => { const m = fm && new RegExp(`^${k}:[ \\t]*(.+)$`, 'm').exec(fm[1]); return m ? unquote(m[1]) || null : null; };
  const h = /^#[ \t]+(.+)$/m.exec(fm ? src.slice(fm[0].length) : src);
  return {title: h ? h[1].replace(/[`*]/g, '').trim() : null, id: field('id'), status: field('status'), version: field('version')};
}

/** 可閱讀的文件：專案根目錄（ROOT_DOCS）、modules/<id>/**、standards/**；略過 symlink 與隱藏檔。headOf(rel, st)：選填，沿用已讀過的標題（createDocStore） */
export function listDocs(projectDir, headOf = null) {
  const project = path.resolve(projectDir), out = [];
  // kind：全文搜尋依文件類型篩選用
  const add = (rel, group, module, label, order, kind) => {
    const abs = path.join(project, rel);
    let st, h = {title: null, id: null, status: null, version: null};
    try { st = fs.lstatSync(abs); if (!st.isFile()) return; if (headOf) h = headOf(rel, st); else if (/\.md$/i.test(rel)) h = head(fs.readFileSync(abs, 'utf8')); } catch { return; }
    out.push({path: rel, group, module, kind, label: label || h.title || path.basename(rel), ...h, size: st.size, mtime: st.mtime.toISOString(), order});
  };
  const walk = (rel, visit) => {
    let ents;
    try { ents = fs.readdirSync(path.join(project, rel), {withFileTypes: true}); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.isSymbolicLink()) continue;
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r, visit); else if (DOC_EXT.test(e.name)) visit(r);
    }
  };
  ROOT_DOCS.forEach((f, i) => add(f, 'project', null, ROOT_LABEL[f], i, '專案共用'));
  walk('modules', rel => {
    const [, id, ...rest] = rel.split('/');
    if (!rest.length) return add(rel, 'project', null, null, ROOT_DOCS.length, '專案共用');
    const inner = rest.join('/'), i = MODULE_DOCS.findIndex(([re]) => re.test(inner));
    const wi = i >= 0 ? MODULE_DOCS[i][0].exec(inner)[1] : null;
    add(rel, 'module', id, i >= 0 ? MODULE_DOCS[i][1] + (wi ? ` ${wi}` : '') : null, i >= 0 ? i : MODULE_DOCS.length, i >= 0 ? MODULE_DOCS[i][1] : '其他文件');
  });
  walk('standards', rel => add(rel, 'standards', null, null, 0, '規範'));
  const G = {project: 0, module: 1, standards: 2}, cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return out.sort((a, b) => G[a.group] - G[b.group] || cmp(a.module ?? '', b.module ?? '') || a.order - b.order || cmp(a.path, b.path))
    .map(({order, ...d}) => d);
}

const TEXT_LIMIT = 64 * 1024 * 1024; // 記憶體中保留的內文上限（字元）；超過的檔案用到時再讀
const NO_HEAD = {title: null, id: null, status: null, version: null};

/**
 * 本機伺服器共用的文件內容（只存在記憶體）：每次 list() 只列目錄與比對檔案的大小、修改與變更時間，內容有變才重讀。
 * list() 回傳 {docs, sig}，sig 為全部文件的特徵；text(rel) 為 list() 當時版本的內文；warm() 並行預讀（磁碟或防毒掃描較慢時差異明顯）
 */
export function createDocStore(projectDir) {
  const project = path.resolve(projectDir), files = new Map();
  let used = 0;
  const forget = rel => { used -= files.get(rel)?.text?.length ?? 0; files.delete(rel); };
  const keep = (f, raw) => {
    const text = raw.replace(/^\uFEFF/, '');
    if (f.text === null && used + text.length <= TEXT_LIMIT) { f.text = text; used += text.length; }
    if (!f.head) f.head = f.md ? head(text) : NO_HEAD;
    return text;
  };
  const entry = (rel, st) => {
    const sig = `${st.size}:${st.mtimeMs}:${st.ctimeMs}`, old = files.get(rel);
    if (old?.sig === sig) return old;
    if (old) forget(rel);
    const f = {sig, text: null, head: null, md: /\.md$/i.test(rel)};
    files.set(rel, f);
    return f;
  };
  const read = (rel, f) => f?.text ?? keep(f ?? {text: null, head: NO_HEAD}, fs.readFileSync(path.join(project, rel), 'utf8'));
  return {
    project,
    list() {
      const seen = new Set(), hash = crypto.createHash('sha1');
      const docs = listDocs(project, (rel, st) => {
        const f = entry(rel, st);
        if (!f.head) { if (f.md) read(rel, f); else f.head = NO_HEAD; }
        seen.add(rel);
        return f.head;
      });
      for (const rel of [...files.keys()]) if (!seen.has(rel)) forget(rel);
      for (const d of docs) hash.update(`${d.path}\0${files.get(d.path).sig}\n`);
      return {docs, sig: hash.digest('hex')};
    },
    sigOf: rel => files.get(rel)?.sig ?? null,
    text(rel) { try { return read(rel, files.get(rel)); } catch { return null; } },
    async warm(parallel = 8) {
      const todo = [];
      listDocs(project, (rel, st) => { const f = entry(rel, st); if (f.text === null) todo.push([rel, f]); return NO_HEAD; });
      await Promise.all(Array.from({length: parallel}, async () => {
        for (let x; (x = todo.pop());) {
          const [rel, f] = x;
          try { const raw = await fs.promises.readFile(path.join(project, rel), 'utf8'); if (files.get(rel) === f && f.text === null) keep(f, raw); } catch { /* 用到時再讀 */ }
        }
      }));
    },
  };
}

/**
 * Markdown → HTML。由 renderViewer 注入畫面，必須自足（只能使用內建物件）。
 * 文件內容一律跳脫，文件內的 HTML 不會成為標籤（只有 <br> 轉成換行、註解不顯示）。
 * opts：fileRe（檔名樣式字串）與 fileHref(path, 起行, 迄行)、plain（YAML 等，逐行顯示）、idHref(id, {module, row, col, def})、linkHref(url)、imgSrc(url)、codeHref(text)；回傳 null 表示不加連結。
 * 回傳 {html, toc: [{level, text, slug, line}]}
 */
export function renderMarkdown(text, opts) {
  opts = opts || {};
  const E = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
  const esc = s => String(s).replace(/[&<>"']/g, c => E[c]);
  const ID = '(?:REV-Q|REQ|LB|BR|VAL|Q|UI|FS|TC|AC|TR|DEC|DEV|MIG)(?:-[A-Z0-9]+)+';
  const ID_ONLY = new RegExp('^' + ID + '$');
  const ID_TEXT = new RegExp('(^|[^A-Za-z0-9-])(?:([A-Za-z0-9][A-Za-z0-9_-]*):)?(' + ID + ')(?![A-Za-z0-9])', 'g');
  const COMMENT = '<!' + '--'; // 不直接寫出註解開頭，避免影響注入後的 script 解析
  const NUL = String.fromCharCode(0); // 代號的分隔字元；文件本身的 NUL 一開始就移除
  const TOKEN = new RegExp(NUL + '(\\d+)' + NUL, 'g');
  const FILE = opts.fileRe && opts.fileHref ? new RegExp(opts.fileRe, 'gi') : null;
  const BARE_URL = new RegExp('<?(https?://[^\\s<>"\'`，。、；）】」|' + NUL + ']+)>?', 'gi');
  const emphasis = h => h.replace(/\*\*([^\s*](?:[^\n]*?[^\s])??)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*\w])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?![*\w])/g, '$1<em>$2</em>');
  const toc = [], slugs = Object.create(null);
  const anchor = (href, inner) => '<a href="' + esc(href) + '"' + (href.charAt(0) === '#' ? '' : ' target="_blank" rel="noopener noreferrer"') + '>' + inner + '</a>';
  const linkIds = (html, scope) => (opts.idHref ? html.replace(ID_TEXT, (all, pre, mod, id) => {
    const href = opts.idHref(id, Object.assign({module: mod || null}, scope));
    return href ? pre + anchor(href, (mod ? mod + ':' : '') + id) : all;
  }) : html);
  const safeHref = url => {
    const u = url.trim();
    if (/^(https?:\/\/|mailto:)/i.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u) || /^[\\/]{2}/.test(u)) return null;
    return opts.linkHref ? opts.linkHref(u) : null;
  };

  // 行內：先把程式碼、圖片、連結換成代號，跳脫其餘文字後再換回
  function inline(src, scope, noLink) {
    const stash = [], keep = h => NUL + (stash.push(h) - 1) + NUL;
    let s = src;
    s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (all, q, code) => {
      const c = code.trim(), href = !noLink && opts.codeHref && !ID_ONLY.test(c) ? opts.codeHref(c) : null;
      const body = '<code>' + (noLink || !/^[\w:-]+$/.test(c) ? esc(c) : linkIds(esc(c), scope)) + '</code>';
      return keep(href ? anchor(href, body) : body);
    });
    s = s.replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, (all, c) => keep(esc(c)));
    s = s.replace(/<br\s*\/?>/gi, () => keep('<br>'));
    s = s.replace(/!\[([^\]\n]*)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g, (all, alt, url) => {
      const p = opts.imgSrc && !/^[a-z][a-z0-9+.-]*:|^[\\/]{2}/i.test(url) ? opts.imgSrc(url) : null;
      return keep(p ? '<img src="' + esc(p) + '" alt="' + esc(alt) + '" loading="lazy">' : '<span class="muted">［圖片：' + esc(alt || url) + '］</span>');
    });
    if (!noLink) {
      s = s.replace(/\[([^\]\n]+)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g, (all, label, url) => {
        const href = safeHref(url.replace(TOKEN, ''));
        if (!href) return all;
        // 連結文字內不可再有連結
        label.replace(TOKEN, (x, n) => { stash[n] = stash[n].replace(/<\/?a\b[^>]*>/g, ''); return x; });
        return keep(anchor(href, emphasis(esc(label))));
      });
      s = s.replace(BARE_URL, (all, url) => {
        const m = /^(.*?)([.,;:!?)]*)$/.exec(url);
        return keep(anchor(m[1], esc(m[1]))) + m[2];
      });
    }
    if (!noLink && FILE) s = s.replace(FILE, (all, p, from, to) => {
      const href = opts.fileHref(p, from, to);
      return href ? keep(anchor(href, esc(all))) : all;
    });
    s = emphasis(esc(s));
    if (!noLink) s = linkIds(s, scope);
    for (let i = 0; i < 5 && s.indexOf(NUL) >= 0; i++) s = s.replace(TOKEN, (x, n) => stash[n]);
    return s;
  }

  function cells(line) {
    let s = line.trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (/\|$/.test(s) && !/\\\|$/.test(s)) s = s.slice(0, -1);
    return s.replace(/\\\|/g, NUL).split('|').map(c => c.split(NUL).join('|').trim());
  }
  const plainText = s => s.replace(/<br\s*\/?>/gi, ' ').replace(/[`*]/g, '').trim();
  const SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const LIST = /^( {0,3})([-*+]|\d{1,9}[.)])(\s+|$)(.*)$/;
  const HEAD = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  const FENCE = /^ {0,3}(`{3,}|~{3,})\s*(.*)$/;
  const HR = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
  const isTable = (L, i) => L[i].t.trim().charAt(0) === '|' && i + 1 < L.length && SEP.test(L[i + 1].t);
  const starts = (L, i) => HEAD.test(L[i].t) || FENCE.test(L[i].t) || HR.test(L[i].t) || LIST.test(L[i].t) || /^ {0,3}>/.test(L[i].t) || isTable(L, i);
  const at = n => ' data-line="' + n + '"';

  function table(L, i, out) {
    const names = cells(L[i].t), heads = names.map(plainText), n0 = L[i].n;
    const align = cells(L[i + 1].t).map(c => (/^:.*:$/.test(c) ? 'center' : /:$/.test(c) ? 'right' : ''));
    let h = '<div class="scroll"><table class="table mdt" data-cols="' + heads.length + '"' + at(n0) + '><thead><tr>' + names.map(c => '<th>' + inline(c, null, true) + '</th>').join('') + '</tr></thead><tbody>';
    for (i += 2; i < L.length && L[i].t.trim().charAt(0) === '|'; i++) {
      const c = cells(L[i].t), row = Object.create(null), first = plainText(c[0] || '');
      while (c.length < heads.length) c.push('');
      heads.forEach((k, j) => { row[k] = plainText(c[j]); });
      const def = ID_ONLY.test(first) ? first : null;
      h += '<tr' + at(L[i].n) + (def ? ' data-def="' + def + '"' : '') + '>' + c.map((v, j) => '<td data-l="' + esc(heads[j] || '') + '"' + (align[j] ? ' style="text-align:' + align[j] + '"' : '') + (v ? '' : ' class="blank"') + '>' +
        inline(v, {row, col: heads[j] || '', def: !!def && j === 0}) + '</td>').join('') + '</tr>';
    }
    out.push(h + '</tbody></table></div>');
    return i;
  }

  function list(L, i, out, depth) {
    const first = LIST.exec(L[i].t), ordered = /\d/.test(first[2]), items = [], n0 = L[i].n;
    while (i < L.length) {
      const m = LIST.exec(L[i].t);
      if (!m || /\d/.test(m[2]) !== ordered || HR.test(L[i].t)) break;
      const pad = m[1].length + m[2].length + Math.min(m[3].length || 1, 4), base = m[1].length;
      const body = [{t: m[4], n: L[i].n}], n = L[i].n;
      let loose = false;
      for (i++; i < L.length; i++) {
        const t = L[i].t, ind = /^ */.exec(t)[0].length;
        if (!t.trim()) {
          let k = i + 1;
          while (k < L.length && !L[k].t.trim()) k++;
          if (k < L.length && /^ */.exec(L[k].t)[0].length >= base + 2) { loose = true; body.push(L[i]); continue; }
          break;
        }
        if (ind >= base + 2) body.push({t: t.slice(Math.min(ind, pad)), n: L[i].n});
        else if (!starts(L, i) && !loose) body.push(L[i]);
        else break;
      }
      const task = /^\[([ xX])\]\s+(.*)$/.exec(body[0].t);
      if (task) body[0] = {t: task[2], n: body[0].n};
      items.push('<li' + at(n) + (task ? ' class="task">' + (task[1] === ' ' ? '☐ ' : '☑ ') : '>') + blocks(body, depth + 1, !loose) + '</li>');
      let k = i;
      while (k < L.length && !L[k].t.trim()) k++;
      if (k < L.length && k > i && LIST.test(L[k].t)) i = k;
    }
    const start = ordered ? parseInt(first[2], 10) : 1;
    out.push((ordered ? '<ol' + (start !== 1 ? ' start="' + start + '"' : '') : '<ul') + at(n0) + '>' + items.join('') + (ordered ? '</ol>' : '</ul>'));
    return i;
  }

  function blocks(L, depth, tight) {
    const out = [];
    for (let i = 0; i < L.length;) {
      const t = L[i].t, n = L[i].n;
      let m;
      if (!t.trim()) { i++; continue; }
      if ((m = FENCE.exec(t))) {
        const mark = m[1], lang = m[2].trim().split(/\s+/)[0], code = [];
        for (i++; i < L.length; i++) {
          const c = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(L[i].t);
          if (c && c[1].charAt(0) === mark.charAt(0) && c[1].length >= mark.length) { i++; break; }
          code.push(L[i].t);
        }
        const src = '><code>' + esc(code.join('\n')) + '</code></pre>';
        // Mermaid：先輸出原始碼，由畫面的 mmDraw 畫成圖；沒有畫出來時就維持原始碼
        if (/^mermaid$/i.test(lang)) out.push('<div class="mm"' + at(n) + '><div class="lang">Mermaid 圖表<span class="mmb"></span></div><div class="mmg"></div><pre' + src + '</div>');
        else out.push((lang ? '<div class="lang">' + esc(lang) + '</div>' : '') + '<pre' + at(n) + src);
        continue;
      }
      if ((m = HEAD.exec(t))) {
        const label = plainText(m[2]).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
        let slug = label.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
        if (slugs[slug] === undefined) slugs[slug] = 0; else slug += '-' + (++slugs[slug]);
        const def = new RegExp('^(' + ID + ')(?![A-Za-z0-9-])').exec(label);
        toc.push({level: m[1].length, text: label, slug, line: n});
        out.push('<h' + m[1].length + at(n) + ' data-slug="' + esc(slug) + '"' + (def ? ' data-def="' + def[1] + '"' : '') + '>' + inline(m[2], {def: !!def}) + '</h' + m[1].length + '>');
        i++; continue;
      }
      if (HR.test(t)) { out.push('<hr>'); i++; continue; }
      if (isTable(L, i)) { i = table(L, i, out); continue; }
      if (/^ {0,3}>/.test(t) && depth < 12) {
        const q = [];
        for (; i < L.length && L[i].t.trim() && (/^ {0,3}>/.test(L[i].t) || !starts(L, i)); i++) q.push({t: L[i].t.replace(/^ {0,3}> ?/, ''), n: L[i].n});
        out.push('<blockquote' + at(n) + '>' + blocks(q, depth + 1) + '</blockquote>');
        continue;
      }
      if (LIST.test(t) && depth < 12) { i = list(L, i, out, depth); continue; }
      // 行尾兩個空白為換行
      const p = [t];
      for (i++; i < L.length && L[i].t.trim() && !starts(L, i); i++) p.push(L[i].t);
      const body = inline(p.map((x, k) => x.trim() + (k < p.length - 1 && / {2}$/.test(x) ? '<br>' : '')).join('\n'), null);
      out.push(tight ? '<span' + at(n) + '>' + body + '</span>' : '<p' + at(n) + '>' + body + '</p>');
    }
    return out.join('');
  }

  const raw = String(text == null ? '' : text).split(NUL).join('').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  if (opts.plain) {
    return {toc, html: '<pre class="lines">' + raw.map((t, i) => '<span' + at(i + 1) + '>' + (linkIds(esc(t), null) || ' ') + '</span>').join('\n') + '</pre>'};
  }
  let html = '', from = 0;
  if (raw[0] === '---') {
    const end = raw.indexOf('---', 1);
    if (end > 0) {
      const kv = raw.slice(1, end).map((t, i) => ({m: /^([\w.-]+):\s*(.*)$/.exec(t), n: i + 2, t}));
      html = kv.every(x => x.m || !x.t.trim())
        ? '<table class="table fm">' + kv.filter(x => x.m).map(x => '<tr' + at(x.n) + '><th>' + esc(x.m[1]) + '</th><td>' + esc(x.m[2]) + '</td></tr>').join('') + '</table>'
        : '<pre><code>' + esc(raw.slice(1, end).join('\n')) + '</code></pre>';
      from = end + 1;
    }
  }
  // 註解不顯示（程式碼區塊內照原樣）；保留行號
  const lines = [];
  let fence = null, comment = false;
  for (let i = from; i < raw.length; i++) {
    let t = raw[i].replace(/\t/g, '    ');
    const f = !comment && FENCE.exec(t);
    if (f && (!fence || (f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length && !f[2]))) fence = fence ? null : f[1];
    else if (!fence) {
      let s = '', rest = t;
      while (rest) {
        const k = rest.indexOf(comment ? '--' + '>' : COMMENT);
        // 行內程式碼中的註解寫法照原樣顯示
        if (!comment && k >= 0 && (rest.slice(0, k).split('`').length - 1) % 2) { s += rest.slice(0, k + 4); rest = rest.slice(k + 4); continue; }
        if (k < 0) { if (!comment) s += rest; break; }
        if (!comment) s += rest.slice(0, k);
        rest = rest.slice(k + (comment ? 3 : 4)); comment = !comment;
      }
      t = s;
    }
    lines.push({t, n: i + 1});
  }
  return {html: html + blocks(lines, 0), toc};
}
