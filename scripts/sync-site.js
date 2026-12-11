// 把操作台網站（docs/workbench/ 的 index.html、flows.html，唯一來源）複製到 adf-tech Skill 的 assets/site/，
// 讓 /adf-tech 開啟與安裝版本相同的本地網頁。修改 docs/workbench/ 後執行 npm run sync-site；validate 會檢查兩邊一致。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SITE_FILES = ['index.html', 'flows.html'];
const src = path.join(root, 'docs/workbench'), dst = path.join(root, 'skills/adf-tech/assets/site');
fs.mkdirSync(dst, {recursive: true});
for (const f of SITE_FILES) fs.copyFileSync(path.join(src, f), path.join(dst, f));
console.log(`已同步 ${SITE_FILES.join('、')} → skills/adf-tech/assets/site/`);
