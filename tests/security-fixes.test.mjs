import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {adminAPI,publicData,publicForm,register,pastEventLimit} from '../src/api.js';
import {clientNetwork,rateLimit} from '../src/lib.js';
import {stripMetadata} from '../src/image-strip.js';
import {imageInfo} from '../src/photos.js';
import {processJobs} from '../src/mail.js';
import {handle} from '../src/worker.js';

const migrations=new URL('../migrations/',import.meta.url),files=readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort();
const ORIGIN='https://events.example.org',ADMIN='organizer@example.org',FIRST='first-password-123',T0='2026-01-01T00:00:00.000Z';
const fields=JSON.stringify([{id:'name',type:'text',label:'姓名',required:true,enabled:true},{id:'email',type:'text',label:'Email',required:true,enabled:true},{id:'participant_count',type:'number',label:'人數',required:true,enabled:true,min:1,max:100}]);
function env(extra={}){
 const sqlite=new DatabaseSync(':memory:');for(const f of files)sqlite.exec(readFileSync(new URL(f,migrations),'utf8'));
 sqlite.exec(`UPDATE settings SET value='true' WHERE key='operating_ready';UPDATE settings SET value='"v1"' WHERE key='privacy_version';
  INSERT INTO events(id,title,status,default_form_id,contact,created_at,updated_at) VALUES('ev','社區講座','published','f1','organizer@example.com','${T0}','${T0}');
  INSERT INTO form_versions VALUES('f1','ev',1,'published','${fields}','${T0}');`);
 for(const id of ['s1','s2'])sqlite.exec(`INSERT INTO event_sessions(id,event_id,starts_at,ends_at,location,capacity,fee,fee_type,status,registration_open,max_seats_per_registration,reminder_at,created_at,updated_at) VALUES('${id}','ev','2099-05-01T06:00:00.000Z','2099-05-01T08:00:00.000Z','活動中心',10,'免費','free','published',1,3,'2099-04-30T01:00:00.000Z','${T0}','${T0}')`);
 let reads=0;const objects=new Map();
 const e={sqlite,objects,reads:()=>reads,APP_ENV:'development',SITE_URL:ORIGIN,RATE_SALT:'test-salt',ADMIN_BOOTSTRAP_EMAIL:ADMIN,ADMIN_PASSWORD:FIRST,
  PHOTOS:{async put(k,v,o){objects.set(k,{v,o});},async get(k){const x=objects.get(k);return x?{body:x.v,httpMetadata:x.o?.httpMetadata,customMetadata:x.o?.customMetadata}:null;},async delete(k){objects.delete(k);}}};
 e.DB={prepare:sql=>({args:[],bind(...a){this.args=a;return this;},async first(){return sqlite.prepare(sql).get(...this.args)??null;},async all(){if(/FROM events WHERE status='published'/.test(sql))reads++;return {results:sqlite.prepare(sql).all(...this.args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...this.args).changes)}};}}),
  async batch(list){sqlite.exec('BEGIN');try{const out=[];for(const s of list)out.push(await s.run());sqlite.exec('COMMIT');return out;}catch(x){sqlite.exec('ROLLBACK');throw x;}}};
 return Object.assign(e,extra);
}
const live={MAIL_MODE:'resend',RESEND_API_KEY:'test',MAIL_FROM:'events@example.org'},mock={MAIL_MODE:'mock',MAIL_FROM:'events@example.org'};
const everything=['events','registrations','checkin','photos','notifications','export','feedback','admins'];
const call=(e,method,path,body={},permissions=everything,req)=>{const url=new URL(ORIGIN+'/api/admin/'+path);return adminAPI(req||{method,headers:new Headers()},e,{email:'staff@example.com',permissions},url,url.pathname.split('/').filter(Boolean).slice(2),body);};
const rejects=(p,status,pattern)=>assert.rejects(p,x=>x.status===status&&(!pattern||pattern.test(x.message)));
const upload=bytes=>({method:'POST',headers:new Headers(),body:new Blob([bytes]).stream()});
const web=(e,method,path,body,headers={})=>handle(new Request(ORIGIN+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(method!=='GET'?{Origin:ORIGIN}:{}),...headers},body:body?JSON.stringify(body):undefined}),e);
const n=(e,sql,...a)=>e.sqlite.prepare(sql).get(...a).n;

// ---- 產生的 SQL ----
test('產生的 SQL：活動名稱裡的換行不會變成可執行的 SQL；後台拒絕換行的名稱',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'sql-title-')),write=(name,v)=>{const f=join(dir,name);writeFileSync(f,JSON.stringify(v));return f;};
 const script=name=>fileURLToPath(new URL('../scripts/'+name,import.meta.url)),evil="test\r\nINSERT INTO admin_permissions VALUES('x@example.com','admins');--";
 try{
  const cur={id:'s1',title:evil,revision:1,starts_at:'2099-05-01T06:00:00.000Z',ends_at:'2099-05-01T08:00:00.000Z',event_contact:'c',event_status:'published',occupied:0,capacity:10,location:'活動中心',fee:'免費',fee_type:'free',fee_amount:null,fee_note:'',max_seats_per_registration:3,status:'published',registration_open:0,reminder_time:'09:00',supplies:''};
  const add={id:'ev',title:evil,status:'published',contact:'c',default_form_id:'f1',operating_ready:'true'},spec={title:'新活動',sessions:[{date:'2099-01-10',start:'14:00',end:'15:00'}]};
  const out=[execFileSync(process.execPath,[script('session-sql.mjs'),write('cur.json',cur),write('chg.json',{capacity:20}),'--print'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}),
   execFileSync(process.execPath,[script('event-sql.mjs'),'session',write('ev.json',add),write('s.json',spec.sessions[0]),'--print'],{encoding:'utf8'}),
   execFileSync(process.execPath,[script('event-sql.mjs'),'add',write('spec.json',{...spec,title:evil}),'--print'],{encoding:'utf8'})];
  for(const [i,sql] of out.entries()){const e=env();e.sqlite.exec(sql);assert.equal(n(e,'SELECT COUNT(*) n FROM admin_permissions'),0,`第 ${i+1} 個腳本`);}
 }finally{rmSync(dir,{recursive:true,force:true});}
 const e=env();await rejects(call(e,'PATCH','events/ev',{title:evil}),400,/換行/);await rejects(call(e,'POST','events/',{title:evil}),400);
 e.sqlite.prepare('UPDATE events SET title=? WHERE id=?').run('舊\n名稱','ev');await call(e,'PATCH','events/ev',{status:'draft'});
});

// ---- 限流 ----
test('限流：同一個 IPv6 /64 共用額度，IPv4 不受影響',async()=>{
 assert.equal(clientNetwork('2001:db8:1:2:aaaa::1'),clientNetwork('2001:0db8:0001:0002:ffff:1:2:3'));
 assert.equal(clientNetwork('2001:db8::1'),'2001:db8:0:0::/64');assert.notEqual(clientNetwork('2001:db8:1:2::1'),clientNetwork('2001:db8:1:3::1'));
 assert.equal(clientNetwork('::ffff:203.0.113.9'),'203.0.113.9');assert.equal(clientNetwork('203.0.113.9'),'203.0.113.9');assert.equal(clientNetwork(null),'local');
 const e=env(),hit=ip=>rateLimit(new Request(ORIGIN,{headers:{'cf-connecting-ip':ip}}),e,'x',2,{minutes:60});
 await hit('2001:db8:1:2::1');await hit('2001:db8:1:2::2');await rejects(hit('2001:db8:1:2::3'),429);await hit('2001:db8:1:3::1');
});
test('登入：換 IP 也受每帳號次數限制；登入過的瀏覽器不會被別人鎖住',async()=>{
 const e=env();let ip=0;const login=(email,password,cookie)=>web(e,'POST','/api/auth/login',{email,password},{'cf-connecting-ip':`198.51.${++ip>>8}.${ip&255}`,...(cookie?{Cookie:cookie}:{})});
 const first=await login(ADMIN,FIRST);assert.equal(first.status,200);
 const device=first.headers.getSetCookie().find(c=>c.startsWith('admin_device='));assert.match(device,/HttpOnly; SameSite=Strict/);assert.match(device,/; Secure/);
 for(const email of [ADMIN,'nobody@example.org']){const seen=[];for(let i=0;i<21;i++)seen.push((await login(email,'wrong-password')).status);assert.equal(seen.at(-1),429,email);assert.equal(seen[5],401,email);}
 e.sqlite.exec("DELETE FROM app_secrets WHERE key='bootstrap_password'");
 assert.equal((await login(ADMIN,FIRST)).status,429);assert.equal((await login(ADMIN,FIRST,device.split(';')[0])).status,200);
 assert.equal((await login(ADMIN,FIRST,'admin_device=9999999999999.forged')).status,429);
});

// ---- 報名狀態不外洩 ----
async function body(e,email,submission_id=crypto.randomUUID(),seats=1,session='s1'){const f=await publicForm(e,session);return {form_id:f.form.id,privacy_version:f.privacy.version,privacy_consent:true,participation_consent:true,submission_id,answers:{name:'住戶',email,participant_count:seats}};}
const join1=(e,b,session='s1')=>register(new Request(ORIGIN),e,session,b);
test('報名：開始寄信後，新報名、重試與重複報名的回應相同；重複時每天最多通知本人一次',async()=>{
 const e=env(live),b=await body(e,'a@example.com'),fresh=await join1(e,b),retry=await join1(e,b);
 const dup=await join1(e,await body(e,'a@example.com'));await join1(e,await body(e,'a@example.com'));
 assert.deepEqual(fresh,{status:'pending',seats:1,by_mail:true});assert.deepEqual(retry,fresh);assert.deepEqual(dup,fresh);
 assert.equal(n(e,'SELECT COUNT(*) n FROM registrations'),1);assert.equal(n(e,"SELECT COUNT(*) n FROM email_jobs WHERE unique_key LIKE 'duplicate:%'"),1);
});
test('報名：沒有寄信時仍顯示編號，重複報名會明確告知',async()=>{
 const e=env(),r=await join1(e,await body(e,'a@example.com'));assert.match(r.code,/^DN-/);await rejects(join1(e,await body(e,'a@example.com')),409,/已報名/);
});
test('報名：場次已截止或重用提交識別時，已報名與未報名的 Email 得到相同回應',async()=>{
 for(const mode of [{},live]){
  const e=env(mode);await join1(e,await body(e,'victim@example.com'));const mine=await body(e,'me@example.com',undefined,1,'s2');await join1(e,mine,'s2');
  const answer=async b=>join1(e,b).then(()=>'ok',x=>x.status+x.message);
  assert.equal(await answer(await body(e,'victim@example.com',mine.submission_id)),await answer(await body(e,'other@example.com',mine.submission_id)));
  for(const change of ["closes_at='2020-01-01T00:00:00.000Z'","closes_at=NULL,opens_at='2098-01-01T00:00:00.000Z'"]){
   e.sqlite.exec(`UPDATE event_sessions SET ${change} WHERE id='s1'`);const a=await answer(await body(e,'victim@example.com'));assert.match(a,/^409.*報名時間/);assert.equal(a,await answer(await body(e,'other@example.com')));}
  assert.equal(n(e,"SELECT COUNT(*) n FROM registrations WHERE session_id='s1'"),1);
 }
});

// ---- 圖片中繼資料 ----
const bytes=(...p)=>Uint8Array.from(p.flatMap(x=>typeof x==='string'?[...x].map(c=>c.charCodeAt(0)):[...x]));
const seg=(m,...p)=>{const b=bytes(...p);return bytes([255,m,b.length+2>>8,b.length+2&255],b);};
const tiff=o=>bytes('II',[42,0,8,0,0,0,2,0, 0x12,1,3,0,1,0,0,0,o,0,0,0, 0x25,0x88,4,0,1,0,0,0,38,0,0,0, 0,0,0,0],'GPS-SECRET');
const sof=seg(0xc0,[8,0,60,0,80,1,1,0x11,0]),scan=bytes(seg(0xda,[1,1,0,0,63,0]),[1,2,255,0,3,255,0xd0,4]);
const jpeg=o=>bytes([255,0xd8],seg(0xe0,'JFIF\0',[1,1,0,0,1,0,1,0,0]),seg(0xe1,'Exif\0\0',tiff(o)),seg(0xe1,'http://ns.adobe.com/xap/1.0/\0GPS-SECRET'),seg(0xe2,'ICC_PROFILE\0',[1,1,7]),seg(0xe2,'MPF\0GPS-SECRET'),seg(0xed,'GPS-SECRET'),seg(0xfe,'GPS-SECRET'),sof,scan,seg(0xc4,[0]),scan,[255,0xd9],'GPS-SECRET video');
const str=b=>Buffer.from(b).toString('latin1');
test('圖片：JPEG 移除 GPS 與其他中繼資料，只保留方向、色彩描述與影像',()=>{
 const out=stripMetadata(jpeg(6)),s=str(out);assert.doesNotMatch(s,/SECRET|adobe|MPF/);assert.match(s,/JFIF/);assert.match(s,/ICC_PROFILE/);
 assert.deepEqual(imageInfo(out),{mime:'image/jpeg',width:80,height:60});assert.equal(s.split(str(scan)).length,3,'兩段掃描資料都在');assert.deepEqual([...out.slice(-2)],[255,0xd9]);
 const i=s.indexOf('Exif');assert.ok(i>0);assert.equal(out[i+6+19],6);assert.deepEqual(stripMetadata(out),out,'再清一次結果相同');assert.doesNotMatch(str(stripMetadata(jpeg(1))),/Exif/);
});
test('圖片：PNG 與 WebP 移除中繼資料',()=>{
 const chunk=(t,...p)=>{const b=bytes(...p);return bytes([0,0,0,b.length],t,b,[0,0,0,0]);};
 const png=bytes([137,80,78,71,13,10,26,10],chunk('IHDR',[0,0,0,9,0,0,0,9,8,6,0,0,0]),chunk('eXIf','GPS-SECRET'),chunk('tEXt','GPS-SECRET'),chunk('IDAT',[1,2]),chunk('IEND'),'GPS-SECRET');
 const p=stripMetadata(png);assert.doesNotMatch(str(p),/SECRET/);assert.match(str(p),/IDAT/);assert.equal(imageInfo(p).width,9);
 const riff=(t,...x)=>{const b=bytes(...x);return bytes(t,[b.length,0,0,0],b,b.length%2?[0]:[]);};
 const inner=bytes('WEBP',riff('VP8X',[0x2c,0,0,0,79,0,0,59,0,0]),riff('ICCP',[1]),riff('VP8 ',[1,2,3]),riff('EXIF',tiff(6)),riff('XMP ','GPS-SECRET')),webp=bytes('RIFF',[inner.length,0,0,0],inner);
 const w=stripMetadata(webp),v=new DataView(w.buffer);assert.doesNotMatch(str(w),/SECRET|XMP /);assert.equal(v.getUint32(4,true),w.length-8);assert.equal(w[20],0x28,'保留色彩描述與方向旗標');assert.deepEqual(imageInfo(w),{mime:'image/webp',width:80,height:60});
});
test('圖片：上傳時清除；先前存的原檔在提供下載時清除',async()=>{
 const e=env(),p=await call(e,'POST','photos?event_id=ev',undefined,everything,upload(jpeg(6)));const [key,saved]=[...e.objects][0];
 assert.doesNotMatch(str(saved.v),/SECRET/);assert.equal(n(e,'SELECT size n FROM event_photos WHERE id=?',p.id),saved.v.length);
 const image=await call(e,'POST','site-images?alt=x',undefined,everything,upload(jpeg(6)));for(const x of e.objects.values())assert.doesNotMatch(str(x.v),/SECRET/);
 e.objects.set(key,{v:jpeg(6),o:{httpMetadata:{contentType:'image/jpeg'}}});e.objects.set(`site/${image.id}`,{v:jpeg(6)});e.sqlite.exec("UPDATE event_photos SET status='published'");
 for(const id of [p.id,image.id]){const r=await web(e,'GET','/media/'+id);assert.equal(r.status,200);assert.doesNotMatch(str(new Uint8Array(await r.arrayBuffer())),/SECRET/);}
});

// ---- 首頁資料 ----
test('首頁 API：短時間內重複讀取不再查活動；報名與後台修改後立即更新',async()=>{
 const e=env(),get=async()=>{const r=await web(e,'GET','/api/public?x='+Math.random());assert.equal(r.headers.get('cache-control'),'no-store');return r.json();};
 for(let i=0;i<5;i++)await get();assert.equal(e.reads(),1);
 const r=await web(e,'POST','/api/sessions/s1/registrations',await body(e,'a@example.com'));assert.equal(r.status,201);assert.equal((await get()).events[0].sessions.find(s=>s.id==='s1').occupied,1);
 const cookie=(await web(e,'POST','/api/auth/login',{email:ADMIN,password:FIRST})).headers.getSetCookie()[0].split(';')[0];
 e.sqlite.exec('UPDATE admin_accounts SET must_change=0');assert.equal((await web(e,'PATCH','/api/admin/events/ev',{title:'新名稱'},{Cookie:cookie})).status,200);
 assert.equal((await get()).events[0].title,'新名稱');
});
test('首頁 API：保留所有未結束的活動，已結束的只列最近幾個',async()=>{
 const e=env();for(let i=0;i<pastEventLimit+5;i++){const d=new Date(Date.UTC(2025,0,1+i)).toISOString();e.sqlite.exec(`INSERT INTO events(id,title,status,created_at,updated_at) VALUES('p${i}','舊','published','${T0}','${T0}');INSERT INTO event_sessions(id,event_id,starts_at,ends_at,location,capacity,status,reminder_at,created_at,updated_at) VALUES('p${i}','p${i}','${d}','${d.replace('T00','T01')}','x',1,'published','${d}','${T0}','${T0}')`);}
 e.sqlite.exec(`INSERT INTO events(id,title,status,created_at,updated_at) VALUES('soon','籌備中','published','${T0}','${T0}')`);
 const ids=(await publicData(e)).events.map(x=>x.id);assert.equal(ids[0],'ev');assert.ok(ids.includes('soon'));assert.equal(ids.length,pastEventLimit+2);assert.ok(!ids.includes('p0'));assert.ok(ids.includes(`p${pastEventLimit+4}`));
});

// ---- 通知 ----
const add=(e,email,extra={})=>call(e,'POST','registrations',{session_id:'s1',name:'甲',email,seats:1,status:'confirmed',consent_confirmed:true,submission_id:crypto.randomUUID(),...extra});
const active=(e,id,kind='reminder')=>n(e,"SELECT COUNT(*) n FROM email_jobs WHERE registration_id=? AND kind=? AND status='pending'",id,kind);
test('通知：活動下架再發布後恢復提醒，重複操作也只有一封；不通知的代填維持不寄',async()=>{
 const e=env(mock),r=await add(e,'a@example.com'),silent=await add(e,'b@example.com',{notify:false});await processJobs(e);
 for(const down of ['draft','cancelled','draft']){await call(e,'PATCH','events/ev',{status:down});assert.equal(active(e,r.id),0);await call(e,'PATCH','events/ev',{status:'published'});assert.equal(active(e,r.id),1);}
 await call(e,'PATCH','events/ev',{status:'published'});e.sqlite.exec("UPDATE event_sessions SET cover_photo_id=NULL WHERE id='s1'");assert.equal(active(e,r.id),1);assert.equal(active(e,silent.id),0);
 await call(e,'PATCH','sessions/s1',{supplies:'水'});assert.equal(active(e,r.id),1);
});
test('通知：改為候補後再次確認，會再寄確認信並重新排提醒',async()=>{
 const e=env(mock),r=await add(e,'a@example.com');await processJobs(e);const set=status=>call(e,'PATCH','registrations/'+r.id,{status});
 for(let sent=2;sent<4;sent++){await set('waitlisted');assert.equal(active(e,r.id),0);await set('confirmed');assert.equal(active(e,r.id,'confirmation'),1);assert.equal(active(e,r.id),1);await processJobs(e);assert.equal(n(e,"SELECT COUNT(*) n FROM email_jobs WHERE registration_id=? AND kind='confirmation' AND status='accepted'",r.id),sent);}
 await set('waitlisted');await set('confirmed');await set('waitlisted');await set('confirmed');assert.equal(active(e,r.id,'confirmation'),1,'還沒寄出的確認信不會重複');
 e.sqlite.exec("UPDATE event_sessions SET cover_photo_id=NULL WHERE id='s1'");assert.equal(active(e,r.id),1);
});

// ---- 活動、場次與權限 ----
test('新增空白活動會存下注意事項與聯絡方式',async()=>{
 const e=env(),{id}=await call(e,'POST','events/',{title:'T',notes:'帶水',contact:'02-1234'});assert.deepEqual({...e.sqlite.prepare('SELECT notes,contact FROM events WHERE id=?').get(id)},{notes:'帶水',contact:'02-1234'});
});
test('場次：用舊版本儲存會收到 409，不會蓋掉別人的修改',async()=>{
 const e=env();await call(e,'PATCH','sessions/s1',{revision:1,location:'新場地',capacity:50});await rejects(call(e,'PATCH','sessions/s1',{revision:1,location:'活動中心',capacity:10,supplies:'水'}),409,/重新開啟/);
 assert.deepEqual({...e.sqlite.prepare("SELECT location,capacity FROM event_sessions WHERE id='s1'").get()},{location:'新場地',capacity:50});await call(e,'PATCH','sessions/s1',{revision:2,supplies:'水'});
 assert.match(readFileSync(new URL('../public/admin/admin.js',import.meta.url),'utf8'),/revision:s\.revision/);
});
test('權限：只有報名或照片權限也能取得名稱清單，但不能讀取或修改活動',async()=>{
 const e=env(),reg=await call(e,'GET','lookup',{},['registrations']);assert.deepEqual(reg.events.map(x=>({...x})),[{id:'ev',title:'社區講座'}]);assert.deepEqual(Object.keys(reg.sessions[0]).sort(),['event_id','id','location','starts_at']);
 const photo=await call(e,'GET','lookup',{},['photos']);assert.equal(photo.events.length,1);assert.equal(photo.sessions.length,0);
 for(const p of [['checkin'],['notifications'],[]])await rejects(call(e,'GET','lookup',{},p),403);await rejects(call(e,'GET','events',{},['registrations']),403);await rejects(call(e,'PATCH','events/ev',{title:'x'},['photos']),403);
 e.sqlite.prepare("INSERT INTO settings VALUES('modules',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(Object.fromEntries(everything.map(m=>[m,m!=='photos']))));await rejects(call(e,'GET','lookup',{},['photos']),403);
});
