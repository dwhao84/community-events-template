import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=new URL('..',import.meta.url);
test('腳本與測試不把 file URL 的 pathname 當檔案路徑（資料夾名稱有空白會變成 %20）',()=>{
 const bad=[];
 for(const dir of ['scripts','tests'])for(const f of readdirSync(new URL(dir+'/',root)).filter(n=>n.endsWith('.mjs'))){
  if(f==='path-safety.test.mjs')continue;
  const src=readFileSync(new URL(`${dir}/${f}`,root),'utf8');
  if(/import\.meta\.url\)\.pathname/.test(src)||/file:\/\/\$\{process\.argv\[1\]\}/.test(src))bad.push(`${dir}/${f}`);
 }
 assert.deepEqual(bad,[],'改用 fileURLToPath：'+bad.join(', '));
});
test('後台自訂頁面名稱放進 innerHTML 前一定先轉義',()=>{
 const src=readFileSync(new URL('public/admin/tools.js',root),'utf8');
 assert.match(src,/\$\{esc\(P\.meta\?meta\.title\|\|P\.name:P\.name\)\}/);
 assert.doesNotMatch(src,/「\$\{P\.meta/);
});
