import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {handle} from '../src/worker.js';

// Regression tests for the first code-review fixes: media visibility, feedback error mapping, logged-out redirect.
const migrations=new URL('../migrations/',import.meta.url);
const files=[...readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort(),'../tests/fixtures/sample-event.sql'];
const ORIGIN='https://events.example.org';
function env(){
 const sqlite=new DatabaseSync(':memory:');for(const f of files)sqlite.exec(readFileSync(new URL(f,migrations),'utf8'));
 const objects=new Map();
 return {sqlite,objects,APP_ENV:'production',SITE_URL:ORIGIN,ACCESS_TEAM_DOMAIN:'',ACCESS_AUD:'',
  ASSETS:{fetch:async r=>new Response(`static ${new URL(r.url).pathname}`,{headers:{'Content-Type':'text/html'}})},
  PHOTOS:{async get(k){const v=objects.get(k);return v?{body:v,httpMetadata:{contentType:'image/png'}}:null;}},
  DB:{prepare:sql=>({args:[],bind(...args){this.args=args;return this;},async first(){return sqlite.prepare(sql).get(...this.args)??null;},async all(){return {results:sqlite.prepare(sql).all(...this.args)};},async run(){const r=sqlite.prepare(sql).run(...this.args);return {meta:{changes:Number(r.changes)}};}}),
   async batch(list){const out=[];for(const s of list)out.push(await s.run());return out;}}};
}
const get=(e,path)=>handle(new Request(ORIGIN+path),e);

test('公開照片：隱藏或已刪除的活動，照片不能再用網址直接看',async()=>{
 const e=env(),now='2026-10-01T00:00:00.000Z';
 e.sqlite.prepare("UPDATE events SET status='published' WHERE id='anti-fraud'").run();
 e.sqlite.prepare("INSERT INTO event_photos(id,event_id,object_key,thumbnail_key,mime,size,width,height,status,created_at) VALUES('photo1','anti-fraud','photos/anti-fraud/photo1','photos/anti-fraud/photo1/thumbnail','image/png',3,1,1,'published',?)").run(now);
 e.objects.set('photos/anti-fraud/photo1',new Uint8Array([1,2,3]));
 assert.equal((await get(e,'/media/photo1')).status,200,'已發布且公開的活動可以看');
 e.sqlite.prepare("UPDATE events SET hidden=1 WHERE id='anti-fraud'").run();
 assert.equal((await get(e,'/media/photo1')).status,404,'隱藏的活動看不到照片');
 e.sqlite.prepare("UPDATE events SET hidden=0,deleted_at=? WHERE id='anti-fraud'").run(now);
 assert.equal((await get(e,'/media/photo1')).status,404,'已刪除的活動看不到照片');
 e.sqlite.prepare("UPDATE events SET deleted_at=NULL WHERE id='anti-fraud'").run();
 assert.equal((await get(e,'/media/photo1')).status,200,'復原後又能看到');
});

test('錯誤處理：只有真正的回饋觸發器訊息轉成 409，其他含 feedback_ 的資料庫錯誤照常回 500',async()=>{
 const failWith=message=>({...env(),DB:{prepare(){throw Error(message);},async batch(){throw Error(message);}}});
 const logged=[],original=console.error;console.error=(...a)=>logged.push(a.join(' '));
 try{
  for(const trigger of ['feedback_status_invalid','feedback_form_identity_fixed','feedback_form_closed','feedback_response_immutable','feedback_invitation_event_mismatch','feedback_token_used']){
   const r=await get(failWith(trigger),'/api/public');assert.equal(r.status,409,trigger);assert.match((await r.json()).error,/課程回饋/);
  }
  assert.equal(logged.length,0);
  for(const message of ['no such column: feedback_forms.nope','FOREIGN KEY constraint failed: feedback_invitations']){
   const r=await get(failWith(message),'/api/public');assert.equal(r.status,500,message);assert.equal((await r.json()).error,'服務暫時無法處理，請稍後再試');
  }
  assert.equal(logged.length,2,'真正的錯誤要寫進日誌');
 }finally{console.error=original;}
});

test('後台登出導向：帶 logged_out 參數的後台網址回到 /admin/，一般網址照常提供頁面',async()=>{
 const e=env();
 const out=await get(e,'/admin/?__cf_access_message=logged_out');
 assert.equal(out.status,302);assert.equal(new URL(out.headers.get('location')).pathname,'/admin/');assert.equal(new URL(out.headers.get('location')).search,'');
 const page=await get(e,'/admin/');assert.equal(page.status,200);assert.equal(await page.text(),'static /admin/');
 assert.equal((await get(e,'/?__cf_access_message=logged_out')).status,200,'其他頁面不受影響');
});
