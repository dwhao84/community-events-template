import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {adminAPI} from '../src/api.js';
import {handle} from '../src/worker.js';
import {sessionICS} from '../src/calendar.js';

const migrations=new URL('../migrations/',import.meta.url),files=readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort();
const ORIGIN='https://events.example.org',T0='2026-01-01T00:00:00.000Z';
function env({upTo=files.length,title='社區講座'}={}){
 const sqlite=new DatabaseSync(':memory:');for(const f of files.slice(0,upTo))sqlite.exec(readFileSync(new URL(f,migrations),'utf8'));
 sqlite.prepare("INSERT INTO events(id,title,description,status,contact,created_at,updated_at) VALUES('ev',?,'第一行\n第二行','published','c',?,?)").run(title,T0,T0);
 sqlite.exec(`INSERT INTO event_sessions(id,event_id,starts_at,ends_at,location,capacity,status,registration_open,reminder_at,created_at,updated_at) VALUES('s1','ev','2099-05-01T06:00:00.000Z','2099-05-01T08:00:00.000Z','活動中心',10,'published',1,'2099-04-30T01:00:00.000Z','${T0}','${T0}')`);
 const objects=new Map();
 const e={sqlite,objects,APP_ENV:'development',SITE_URL:ORIGIN,RATE_SALT:'x',
  ASSETS:{async fetch(r){return new Response(new URL(r.url).pathname==='/campaign'?readFileSync(new URL('../public/campaign.html',import.meta.url),'utf8'):'asset');}},
  PHOTOS:{async get(k){const v=objects.get(k);return v?{body:new Blob([v]).stream(),httpMetadata:{contentType:'image/png'},customMetadata:{stripped:'1'}}:null;}}};
 e.DB={prepare:sql=>({args:[],bind(...a){this.args=a;return this;},async first(){return sqlite.prepare(sql).get(...this.args)??null;},async all(){return {results:sqlite.prepare(sql).all(...this.args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...this.args).changes)}};}}),
  async batch(list){const out=[];for(const s of list)out.push(await s.run());return out;}};
 return e;
}
const get=(e,path,method='GET')=>handle(new Request(ORIGIN+path,{method}),e);
const admin=(e,method,path,body={})=>{const url=new URL(ORIGIN+'/api/admin/'+path);return adminAPI({method,headers:new Headers()},e,{email:'staff@example.com',permissions:['events']},url,url.pathname.split('/').filter(Boolean).slice(2),body);};

test('活動編號：既有活動依建立時間補號，之後不論用哪種方式建立都自動接續、不重複使用',async()=>{
 const e=env({upTo:files.findIndex(f=>f.startsWith('0008'))});
 e.sqlite.exec(`INSERT INTO events(id,title,created_at,updated_at) VALUES('older','更早','2025-01-01T00:00:00.000Z','${T0}')`);
 for(const f of files.filter(f=>f>='0008'))e.sqlite.exec(readFileSync(new URL(f,migrations),'utf8'));
 const no=id=>e.sqlite.prepare('SELECT campaign_no n FROM events WHERE id=?').get(id).n;
 assert.deepEqual([no('older'),no('ev')],[1,2]);
 const blank=await admin(e,'POST','events/',{title:'空白活動'});assert.equal(no(blank.id),3);
 const copy=await admin(e,'POST','events/ev/duplicate');assert.equal(no(copy.id),4);
 e.sqlite.prepare('UPDATE events SET deleted_at=? WHERE id=?').run(T0,copy.id);
 const next=await admin(e,'POST','events/',{title:'下一個'});assert.equal(no(next.id),5);
});

test('活動頁：連結預覽帶入標題、時間地點與縮圖，並跳脫特殊字元',async()=>{
 const e=env({title:`AI "實戰" <班> $& $'`});
 e.sqlite.exec(`INSERT INTO event_photos(id,event_id,object_key,thumbnail_key,mime,size,width,height,status,created_at) VALUES('p1','ev','k','k/t','image/png',1,1600,900,'published','${T0}');UPDATE events SET cover_photo_id='p1'`);
 const r=await get(e,'/campaign/1'),html=await r.text();assert.equal(r.status,200);
 const safe='AI &quot;實戰&quot; &lt;班&gt; $&amp; $&#39;';
 assert.ok(html.includes(`<title>${safe}</title>`));assert.ok(html.includes(`<meta property="og:title" content="${safe}">`));
 assert.ok(html.includes(`<meta property="og:image" content="${ORIGIN}/media/p1?thumb=1">`));assert.ok(html.includes(`<meta property="og:url" content="${ORIGIN}/campaign/1">`));
 assert.match(html,/og:description" content="2099年5月1日[^"]*活動中心｜第一行 第二行"/);assert.doesNotMatch(html,/EVENT_META/);
 assert.match(r.headers.get('Content-Security-Policy'),/googletagmanager/);
});

test('活動頁：沒有封面時用網站圖示；用活動 id 開啟會轉到編號網址；HEAD 只回標頭',async()=>{
 const e=env();assert.match(await (await get(e,'/campaign/1')).text(),/og:image" content="[^"]*\/favicon-512\.png"/);
 const moved=await get(e,'/campaign/ev');assert.equal(moved.status,302);assert.equal(moved.headers.get('Location'),ORIGIN+'/campaign/1');
 const head=await get(e,'/campaign/1','HEAD');assert.equal(head.status,200);assert.equal(await head.text(),'');
 for(const p of ['/campaign','/campaign.html'])assert.equal((await get(e,p)).headers.get('Location'),ORIGIN+'/#activities');
});

test('活動頁：草稿、取消、隱藏、刪除、不存在與錯誤網址都回 404，不透露活動名稱',async()=>{
 for(const change of ["status='draft'","status='cancelled'",'hidden=1',`deleted_at='${T0}'`]){
  const e=env();e.sqlite.exec(`UPDATE events SET ${change}`);
  for(const key of ['1','ev']){const r=await get(e,'/campaign/'+key),html=await r.text();assert.equal(r.status,404,change);assert.match(html,/noindex/);assert.ok(!html.includes('社區講座'));assert.equal((await get(e,'/api/campaigns/'+key)).status,404,change);}
 }
 for(const key of ['99','01','%E0%A4%A','x'])for(const base of ['/campaign/','/api/campaigns/'])assert.equal((await get(env(),base+key)).status,404,base+key);
});

test('活動頁：後台隱藏後立即失效，不等快取過期',async()=>{
 const e=env();e.LOCAL_ADMIN_TOKEN='local-token';
 const local=(path,method='GET',body)=>handle(new Request('http://localhost:8787'+path,{method,headers:{Authorization:'Bearer local-token',Origin:'http://localhost:8787','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),e);
 assert.equal((await local('/api/campaigns/1')).status,200);
 const hidden=await local('/api/admin/events/ev/hide','POST',{hidden:true});assert.equal(hidden.status,200,await hidden.clone().text());
 assert.equal((await local('/api/campaigns/1')).status,404);
});

test('部署後、migration 套用前：首頁照常運作，只是還沒有編號',async()=>{
 const r=await get(env({upTo:files.findIndex(f=>f.startsWith('0008'))}),'/api/public');assert.equal(r.status,200);
 const [e]=(await r.json()).events;assert.equal(e.title,'社區講座');assert.equal(e.campaign_no,null);
 assert.deepEqual(Object.keys(e).sort(),['campaign_no','contact','cover_photo_id','description','id','notes','photos','sessions','title']);
});

test('圖片：HEAD 只回標頭，仍檢查發布狀態且不快取',async()=>{
 const e=env();e.objects.set('k',new Uint8Array([1,2]));
 e.sqlite.exec(`INSERT INTO event_photos(id,event_id,object_key,mime,size,width,height,status,created_at) VALUES('p1','ev','k','image/png',2,10,10,'published','${T0}')`);
 const r=await get(e,'/media/p1','HEAD');assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),'image/png');assert.equal(r.headers.get('Cache-Control'),'no-store');assert.equal((await r.arrayBuffer()).byteLength,0);
 e.sqlite.exec("UPDATE event_photos SET status='hidden'");assert.equal((await get(e,'/media/p1','HEAD')).status,404);
});

test('行事曆：有編號時連到活動頁',async()=>{
 assert.match(await (await get(env(),'/api/sessions/s1/calendar.ics')).text(),/URL:https:\/\/events\.example\.org\/campaign\/1\r\n/);
 assert.match(sessionICS({id:'s1',event_id:'ev',starts_at:T0,ends_at:T0},{siteUrl:ORIGIN}),/#event-ev/);
});
