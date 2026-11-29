import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {handle} from '../src/worker.js';
import {hashPassword,verifyPassword,temporaryPassword,passwordProblem} from '../src/auth.js';
import {runtimeEnv} from '../src/runtime.js';
import {site,validateSiteInfo,loadSite} from '../src/site.js';

// Production-like env without Cloudflare Access: the built-in password login applies. Each test gets its own in-memory D1.
const migrations=new URL('../migrations/',import.meta.url);
const files=readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort();
const ORIGIN='https://events.example.org',ADMIN='organizer@example.org',FIRST='first-password-123';
function env(extra={}){
 const sqlite=new DatabaseSync(':memory:');for(const f of files)sqlite.exec(readFileSync(new URL(f,migrations),'utf8'));
 const prepare=sql=>({args:[],bind(...args){this.args=args;return this;},async first(){return sqlite.prepare(sql).get(...this.args)??null;},async all(){return {results:sqlite.prepare(sql).all(...this.args)};},async run(){const r=sqlite.prepare(sql).run(...this.args);return {meta:{changes:Number(r.changes)}};}});
 return {sqlite,APP_ENV:'production',ADMIN_BOOTSTRAP_EMAIL:ADMIN,ADMIN_PASSWORD:FIRST,ACCESS_TEAM_DOMAIN:'',ACCESS_AUD:'',
  ASSETS:{fetch:async r=>new URL(r.url).pathname==='/site.webmanifest'?new Response('{"name":"x","start_url":"/"}',{headers:{'Content-Type':'application/manifest+json'}}):new Response('<!doctype html>admin',{headers:{'Content-Type':'text/html'}})},
  DB:{prepare,async batch(list){sqlite.exec('BEGIN');try{const out=[];for(const s of list)out.push(await s.run());sqlite.exec('COMMIT');return out;}catch(e){sqlite.exec('ROLLBACK');throw e;}}},...extra};
}
let ip=0;// each request gets its own address so the per-minute login limit only applies where a test wants it
const req=(e,method,path,body,cookie,addr)=>handle(new Request(ORIGIN+path,{method,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(method!=='GET'?{Origin:ORIGIN}:{}),...(cookie?{Cookie:cookie}:{}),'cf-connecting-ip':addr||`198.51.100.${++ip%250}`},body:body!==undefined?JSON.stringify(body):undefined}),e);
const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
const signIn=async(e,email=ADMIN,password=FIRST)=>{const r=await req(e,'POST','/api/auth/login',{email,password});assert.equal(r.status,200,await r.clone().text());return cookieOf(r);};
const json=async r=>({status:r.status,body:await r.json()});

test('密碼：PBKDF2 雜湊可驗證、每次鹽值不同，臨時密碼夠長且沒有易混淆字元',async()=>{
 const h=await hashPassword('correct horse battery');assert.match(h,/^pbkdf2\$100000\$/);assert.notEqual(h,await hashPassword('correct horse battery'));
 assert.ok(await verifyPassword('correct horse battery',h));assert.ok(!await verifyPassword('correct horse batterY',h));assert.ok(!await verifyPassword('x','garbage'));
 const t=temporaryPassword();assert.match(t,/^[a-zA-Z0-9]{4}(-[a-zA-Z0-9]{4}){3}$/);assert.doesNotMatch(t,/[0O1lI5S2Z]/);assert.equal(passwordProblem(t),'');
 assert.match(passwordProblem('short'),/10/);assert.match(passwordProblem(''),/密碼/);
});

test('第一位管理員：用部署時的 Email 與密碼登入，取得全部權限，必須先改密碼；同一組 ADMIN_PASSWORD 只能用一次',async()=>{
 const e=env();
 assert.deepEqual((await json(await req(e,'GET','/api/auth/status'))).body,{mode:'password',ready:true});
 assert.equal((await req(e,'GET','/api/admin/me')).status,401,'沒登入不能進後台');
 assert.equal((await req(e,'GET','/admin/')).status,200,'登入頁本身不含資料，任何人都能載入');
 assert.equal((await req(e,'POST','/api/auth/login',{email:ADMIN,password:'wrong-password-1'})).status,401);
 assert.equal((await req(e,'POST','/api/auth/login',{email:'someone@example.org',password:FIRST})).status,401,'密碼對但 Email 不是第一位管理員');
 const r=await req(e,'POST','/api/auth/login',{email:' Organizer@Example.org ',password:FIRST});assert.equal(r.status,200);
 const set=r.headers.get('set-cookie');assert.match(set,/HttpOnly/);assert.match(set,/SameSite=Strict/);assert.match(set,/Secure/);
 const c=cookieOf(r);const me=(await json(await req(e,'GET','/api/admin/me',undefined,c))).body;
 assert.equal(me.email,ADMIN);assert.equal(me.mode,'password');assert.equal(me.must_change,true);assert.equal(me.permissions.length,8);
 assert.equal((await req(e,'GET','/api/admin/events',undefined,c)).status,403,'改密碼前不能用後台');
 assert.equal((await req(e,'POST','/api/admin/account/password',{current:'nope-nope-nope',password:'brand-new-password'},c)).status,400);
 assert.equal((await req(e,'POST','/api/admin/account/password',{current:FIRST,password:'short'},c)).status,400);
 assert.equal((await req(e,'POST','/api/admin/account/password',{current:FIRST,password:'brand-new-password'},c)).status,200);
 assert.equal((await req(e,'GET','/api/admin/events',undefined,c)).status,200,'改完就能用');
 assert.equal((await req(e,'POST','/api/auth/login',{email:ADMIN,password:FIRST})).status,401,'部署時的密碼用過就失效');
 await signIn(e,ADMIN,'brand-new-password');
 assert.equal(e.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='admin.bootstrap'").get().n,1);
 assert.doesNotMatch(JSON.stringify(e.sqlite.prepare('SELECT * FROM admin_accounts').all()),/brand-new-password|first-password/,'資料庫只存雜湊');
});

test('第一位管理員忘記密碼：在 Cloudflare 換一組新的 ADMIN_PASSWORD 就能重設，舊登入全部失效',async()=>{
 const e=env();let c=await signIn(e);await req(e,'POST','/api/admin/account/password',{current:FIRST,password:'brand-new-password'},c);
 const e2={...e,ADMIN_PASSWORD:'another-reset-password'};
 c=await signIn(e2,ADMIN,'another-reset-password');assert.equal((await json(await req(e2,'GET','/api/admin/me',undefined,c))).body.must_change,true);
 assert.equal((await req(e2,'POST','/api/auth/login',{email:ADMIN,password:'brand-new-password'})).status,401,'舊密碼失效');
 assert.equal(e.sqlite.prepare('SELECT COUNT(*) n FROM admin_sessions').get().n,1,'重設時其他登入被登出');
});

test('登出、過期與 Cloudflare Access 模式',async()=>{
 const e=env();const c=await signIn(e);
 const out=await req(e,'POST','/api/auth/logout',{},c);assert.equal(out.status,200);assert.match(out.headers.get('set-cookie'),/Max-Age=0/);
 assert.equal((await req(e,'GET','/api/admin/me',undefined,c)).status,401,'登出後同一個 cookie 失效');
 const c2=await signIn(e);assert.equal((await json(await req(e,'GET','/api/admin/me',undefined,c2))).body.must_change,true,'還沒改密碼前，部署時的密碼仍是帳號密碼，但仍要求先改');
 e.sqlite.prepare("UPDATE admin_sessions SET expires_at='2000-01-01T00:00:00.000Z'").run();
 assert.equal((await req(e,'GET','/api/admin/me',undefined,c2)).status,401,'登入 7 天後過期');
 const a=env({ACCESS_TEAM_DOMAIN:'team.cloudflareaccess.com',ACCESS_AUD:'a'.repeat(64)});
 assert.deepEqual((await json(await req(a,'GET','/api/auth/status'))).body,{mode:'access'});
 assert.equal((await req(a,'POST','/api/auth/login',{email:ADMIN,password:FIRST})).status,400,'設定 Access 後不接受網站密碼');
 assert.equal((await req(a,'GET','/admin/')).status,401,'Access 模式的後台頁面仍要驗證');
 assert.equal((await req(env({ADMIN_PASSWORD:''}),'GET','/api/auth/status')).status,200);
 assert.equal((await json(await req(env({ADMIN_PASSWORD:'short'}),'GET','/api/auth/status'))).body.ready,false,'還沒設定第一位管理員時提示');
});

test('登入速率限制：同一來源一分鐘內猜太多次會被擋',async()=>{
 const e=env();let last;for(let i=0;i<7;i++)last=await req(e,'POST','/api/auth/login',{email:ADMIN,password:'wrong-password-'+i},undefined,'203.0.113.9');
 assert.equal(last.status,429);
 assert.equal((await req(e,'POST','/api/auth/login',{email:ADMIN,password:FIRST},undefined,'203.0.113.9')).status,429,'被擋時連正確密碼也要等');
 const bad=await handle(new Request(ORIGIN+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://evil.example'},body:'{}'}),e);assert.equal(bad.status,403,'跨站送出登入被拒');
});

test('管理員管理：新增拿到一次性臨時密碼，重設與移除會登出對方',async()=>{
 const e=env();let c=await signIn(e);await req(e,'POST','/api/admin/account/password',{current:FIRST,password:'brand-new-password'},c);
 const add=await json(await req(e,'POST','/api/admin/admins',{email:'Helper@Example.org',permissions:['events','checkin']},c));
 assert.equal(add.status,200);assert.match(add.body.temporary_password,/^[a-zA-Z0-9-]{19}$/);
 const list=(await json(await req(e,'GET','/api/admin/admins?view=list',undefined,c))).body;
 assert.equal(list.mode,'password');assert.deepEqual(list.admins.find(a=>a.email==='helper@example.org'),{email:'helper@example.org',permissions:['checkin','events'],has_password:true,must_change:true});
 assert.doesNotMatch(JSON.stringify(list),/pbkdf2|temporary/,'清單不含密碼');
 const h=await signIn(e,'helper@example.org',add.body.temporary_password);
 assert.equal((await req(e,'GET','/api/admin/admins?view=list',undefined,h)).status,403,'改密碼前什麼都不能做');
 await req(e,'POST','/api/admin/account/password',{current:add.body.temporary_password,password:'helper-own-password'},h);
 assert.equal((await req(e,'GET','/api/admin/events',undefined,h)).status,200);assert.equal((await req(e,'GET','/api/admin/admins?view=list',undefined,h)).status,403,'沒有管理員模組');
 assert.equal((await json(await req(e,'POST','/api/admin/admins',{email:'helper@example.org',permissions:['events']},c))).body.temporary_password,undefined,'改權限不會重發密碼');
 const reset=await json(await req(e,'POST','/api/admin/admins/reset',{email:'helper@example.org'},c));assert.match(reset.body.temporary_password,/-/);
 assert.equal((await req(e,'GET','/api/admin/events',undefined,h)).status,401,'重設後對方被登出');
 assert.equal((await req(e,'POST','/api/admin/admins/reset',{email:ADMIN},c)).status,400,'自己的密碼用修改密碼');
 assert.equal((await req(e,'POST','/api/admin/admins',{email:ADMIN,permissions:[]},c)).status,400,'不能移除自己');
 const h2=await signIn(e,'helper@example.org',reset.body.temporary_password);
 assert.equal((await req(e,'POST','/api/admin/admins',{email:'helper@example.org',permissions:[]},c)).status,200);
 assert.equal((await req(e,'GET','/api/admin/me',undefined,h2)).status,401,'移除後立即失效');
 assert.equal(e.sqlite.prepare("SELECT COUNT(*) n FROM admin_accounts WHERE email='helper@example.org'").get().n,0);
});

test('自動秘密：沒設定 RATE_SALT／FEEDBACK_TOKEN_SECRET 時自動產生並固定；網址記住管理員使用的網址',async()=>{
 const e=env();const r1=await runtimeEnv(e,new URL(ORIGIN+'/api/public'));
 assert.ok(r1.RATE_SALT.length>=40);assert.ok(r1.FEEDBACK_TOKEN_SECRET.length>=40);assert.notEqual(r1.RATE_SALT,r1.FEEDBACK_TOKEN_SECRET);
 const r2=await runtimeEnv({...e,DB:e.DB},new URL(ORIGIN));assert.equal(r2.RATE_SALT,r1.RATE_SALT,'同一個資料庫一直用同一組');
 assert.equal((await runtimeEnv({...e,RATE_SALT:'configured-salt'})).RATE_SALT,'configured-salt','有設定秘密時用設定值');
 assert.equal(r1.SITE_URL,ORIGIN,'請求網址當作預設');assert.equal((await runtimeEnv(e)).SITE_URL,'','排程還不知道網址');
 const c=await signIn(e);await req(e,'GET','/api/admin/me',undefined,c);
 assert.equal((await runtimeEnv(e)).SITE_URL,ORIGIN,'管理員用過後，排程寄信也知道網址');
 assert.equal((await runtimeEnv({...e,SITE_URL:'https://custom.example.org'})).SITE_URL,'https://custom.example.org');
 assert.equal((await req(e,'GET','/api/admin/settings',undefined,c)).status,403);// must change password first
 assert.doesNotMatch(JSON.stringify(await (await req(e,'GET','/api/public')).json()),new RegExp(r1.RATE_SALT),'秘密不會出現在 API');
});

test('網站基本資料：後台儲存後首頁設定、報名身分與 manifest 立即更新；格式錯誤逐欄說明',async()=>{
 const e=env();let c=await signIn(e);await req(e,'POST','/api/admin/account/password',{current:FIRST,password:'brand-new-password'},c);
 const before=(await json(await req(e,'GET','/api/admin/site',undefined,c))).body;assert.equal(before.saved,false);assert.equal(before.info.brand,site.brand);
 const info={communityName:'幸福社宅',brand:'幸福社宅活動',englishBrand:'Happy Homes',brandMark:'幸',tagline:'一起生活',description:'',heroTitle:'',heroText:'',emailSignoff:'幸福社宅活動小組',feedbackOrganizer:'幸福社宅',links:[{label:'LINE 社群',url:'https://line.me/ti/g2/x',note:''},{label:'',url:'',note:''}],identities:['住戶','訪客','']};
 assert.equal((await req(e,'PUT','/api/admin/site',info,c)).status,200);
 const pub=await (await req(e,'GET','/site-config.json')).json();
 assert.equal(pub.brand,'幸福社宅活動');assert.equal(pub.communityName,'幸福社宅');assert.deepEqual(pub.identities,['住戶','訪客']);assert.deepEqual(pub.links,[{label:'LINE 社群',note:'',url:'https://line.me/ti/g2/x'}]);
 assert.equal((await req(e,'GET','/site-config.json')).headers.get('cache-control'),'no-cache');
 assert.equal((await (await req(e,'GET','/site.webmanifest')).json()).name,'幸福社宅活動');
 assert.equal(site.emailSignoff,'幸福社宅活動小組','通知信署名也換了');
 const bad=await json(await req(e,'PUT','/api/admin/site',{...info,brand:'',brandMark:'幸福',links:[{label:'站',url:'http://x.org'}],identities:['a','a']},c));
 assert.equal(bad.status,400);assert.deepEqual(Object.keys(bad.body.details).sort(),['brand','brandMark','identities','links']);
 const other=env();await loadSite(other.DB,true);assert.notEqual(site.brand,'幸福社宅活動','另一個資料庫看到的是自己的設定');
 assert.throws(()=>validateSiteInfo({communityName:'x',brand:'x',brandMark:'x',identities:'住戶'},d=>{throw Object.assign(Error('bad'),{d});}),/bad/);
});

test('公開的範例密碼視為未設定：照原樣部署也不能登入',async()=>{
 const sample=readFileSync(new URL('../.dev.vars.example',import.meta.url),'utf8').match(/^ADMIN_PASSWORD=(.+)$/m)[1];
 const e=env({ADMIN_PASSWORD:sample});
 assert.deepEqual((await json(await req(e,'GET','/api/auth/status'))).body,{mode:'password',ready:false});
 assert.equal((await req(e,'POST','/api/auth/login',{email:ADMIN,password:sample})).status,401);
 assert.equal(e.sqlite.prepare('SELECT COUNT(*) AS n FROM admin_accounts').get().n,0);
});
