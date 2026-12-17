import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {handle} from '../src/worker.js';
import {adminAPI} from '../src/api.js';
import {verifyAccess} from '../src/auth.js';
import {processJobs} from '../src/mail.js';
import {rememberOrigin} from '../src/runtime.js';

// Regression tests for the small code-review fixes: Access cert refetch, login timing, permanent mail errors,
// session revision guard, quiz open race and the remembered site origin.
const migrations=new URL('../migrations/',import.meta.url);
const files=[...readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort(),'../tests/fixtures/sample-event.sql'];
const ORIGIN='https://events.example.org',ADMIN='organizer@example.org',FIRST='first-password-123';
function env(extra={}){
 const sqlite=new DatabaseSync(':memory:');for(const f of files)sqlite.exec(readFileSync(new URL(f,migrations),'utf8'));
 const e={sqlite,APP_ENV:'production',SITE_URL:ORIGIN,ADMIN_BOOTSTRAP_EMAIL:ADMIN,ADMIN_PASSWORD:FIRST,ACCESS_TEAM_DOMAIN:'',ACCESS_AUD:'',
  ASSETS:{fetch:async r=>new Response(`static ${new URL(r.url).pathname}`,{headers:{'Content-Type':'text/html'}})},...extra};
 e.DB={
  prepare:sql=>({args:[],bind(...args){this.args=args;return this;},async first(){return sqlite.prepare(sql).get(...this.args)??null;},async all(){return {results:sqlite.prepare(sql).all(...this.args)};},async run(){const r=sqlite.prepare(sql).run(...this.args);return {meta:{changes:Number(r.changes)}};}}),
  async batch(list){sqlite.exec('BEGIN');try{const out=[];for(const s of list)out.push(await s.run());sqlite.exec('COMMIT');return out;}catch(x){sqlite.exec('ROLLBACK');throw x;}}};
 return e;
}
let ip=0;
const req=(e,method,path,body,headers={})=>handle(new Request(ORIGIN+path,{method,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(method!=='GET'?{Origin:ORIGIN}:{}),'cf-connecting-ip':`203.0.113.${++ip%250}`,...headers},body:body!==undefined?JSON.stringify(body):undefined}),e);
const json=async p=>{const r=await p;return {status:r.status,body:await r.json()};};
const call=(e,permissions,method,path,body={})=>{const url=new URL('https://neighbors.test/api/admin/'+path);return adminAPI({method},e,{email:'staff@example.com',permissions},url,url.pathname.split('/').filter(Boolean).slice(2),body);};

// ---- auth: Cloudflare Access certificate refetch ----
const b64url=b=>Buffer.from(b).toString('base64url');
test('Access：不認得的 kid 一分鐘內不會重複抓憑證，已知的金鑰照常驗證',async()=>{
 const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'k1',alg:'RS256',use:'sig'};
 const domain='refetch-test.cloudflareaccess.com',config={ACCESS_TEAM_DOMAIN:domain,ACCESS_AUD:'aud-1'};
 const token=async(kid,sign=true)=>{
  const head=b64url(JSON.stringify({alg:'RS256',kid})),body=b64url(JSON.stringify({iss:`https://${domain}`,aud:['aud-1'],exp:Math.floor(Date.now()/1000)+600,email:'Admin@Example.org'}));
  const sig=sign?await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(`${head}.${body}`)):new Uint8Array(8);
  return `${head}.${body}.${b64url(sig)}`;
 };
 let fetches=0;const fetcher=async()=>{fetches++;return new Response(JSON.stringify({keys:[jwk]}),{status:200});};
 assert.equal(await verifyAccess(await token('k1'),config,fetcher),'admin@example.org');assert.equal(fetches,1);
 for(let i=0;i<5;i++)await assert.rejects(verifyAccess(await token('unknown-'+i,false),config,fetcher),e=>e.status===401);
 assert.equal(fetches,1,'亂填 kid 不能讓每個請求都去抓憑證');
 assert.equal(await verifyAccess(await token('k1'),config,fetcher),'admin@example.org');assert.equal(fetches,1);
});

// ---- auth: unknown emails cost the same password hashing ----
test('登入：不存在的 Email 也要做一次密碼雜湊，不能靠回應時間猜出誰是管理員',async()=>{
 const e=env();
 assert.equal((await req(e,'POST','/api/auth/login',{email:ADMIN,password:FIRST})).status,200);
 // Warm up so the one-time dummy hash is not counted.
 await req(e,'POST','/api/auth/login',{email:'warmup@example.org',password:'whatever-password'});
 const original=crypto.subtle.deriveBits.bind(crypto.subtle);let derived=0;
 crypto.subtle.deriveBits=(...a)=>{derived++;return original(...a);};
 try{
  const known=await req(e,'POST','/api/auth/login',{email:ADMIN,password:'wrong-password-123'});const knownCount=derived;derived=0;
  const unknown=await req(e,'POST','/api/auth/login',{email:'nobody@example.org',password:'wrong-password-123'});
  assert.equal(known.status,401);assert.equal(unknown.status,401);
  assert.ok(knownCount>=1);assert.equal(derived,knownCount,'兩種失敗的雜湊次數相同');
 }finally{delete crypto.subtle.deriveBits;}
});

test('登入：假雜湊第一次失敗不會被永久快取，下一次不存在的 Email 仍回 401',async()=>{
 const auth=await import('../src/auth.js?fresh-dummy-hash'),e=env();
 const mk=()=>new Request(ORIGIN+'/api/auth/login',{method:'POST',headers:{'cf-connecting-ip':'203.0.113.250'}});
 const original=crypto.subtle.deriveBits.bind(crypto.subtle);let boom=true;
 crypto.subtle.deriveBits=(...a)=>{if(boom){boom=false;return Promise.reject(Error('boom'));}return original(...a);};
 try{
  await assert.rejects(auth.login(mk(),e,{email:'nobody@example.org',password:'whatever-password'}));
  await assert.rejects(auth.login(mk(),e,{email:'nobody@example.org',password:'whatever-password'}),x=>x.status===401);
 }finally{delete crypto.subtle.deriveBits;}
});

// ---- mail: permanent local errors fail at once ----
const registration=`INSERT INTO registrations(id,session_id,code,name,email,normalized_email,form_id,status,seats,answers_json,consent_at,consent_version,consent_json,submission_id,created_at,updated_at) VALUES('r1','anti-fraud-20261017','DN-0000000A','暱稱','r1@example.com','r1@example.com','anti-fraud-v1','confirmed',1,'{}','2026-10-04T01:00:00.000Z','v1','{}','sub-r1','2026-10-04T01:00:00.000Z','2026-10-04T01:00:00.000Z')`;
test('寄信：CC 設定錯誤這類本機問題直接標為失敗，不重試也不要求核對供應商',async()=>{
 const e=env();
 e.sqlite.prepare("UPDATE event_sessions SET starts_at=?,ends_at=?,location='社區活動中心',fee='免費',capacity=50,registration_open=1 WHERE id='anti-fraud-20261017'").run(new Date(Date.now()+86400000).toISOString(),new Date(Date.now()+90000000).toISOString());
 e.sqlite.exec(registration);
 e.sqlite.prepare("INSERT INTO email_jobs(id,registration_id,session_id,kind,unique_key,due_at,created_at,updated_at) VALUES('j1','r1','anti-fraud-20261017','receipt','receipt:r1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')").run();
 let fetched=false;
 await processJobs({...e,MAIL_MODE:'resend',APP_ENV:'production',RATE_SALT:'salt',RESEND_API_KEY:'test-only',MAIL_FROM:'team@example.com',MAIL_CC:'not-an-address'},new Date('2026-06-01T00:00:00Z'),async()=>{fetched=true;throw Error('must not be called');});
 const job=e.sqlite.prepare("SELECT status,last_error,attempts FROM email_jobs WHERE id='j1'").get();
 assert.equal(fetched,false);assert.equal(job.status,'failed');assert.equal(job.last_error,'invalid_mail_cc');assert.equal(job.attempts,1);
 // A temporary provider problem is still retried.
 e.sqlite.prepare("UPDATE email_jobs SET status='pending',last_error=NULL,attempts=0,payload_json=NULL WHERE id='j1'").run();
 await processJobs({...e,MAIL_MODE:'resend',APP_ENV:'production',RATE_SALT:'salt',RESEND_API_KEY:'test-only',MAIL_FROM:'team@example.com'},new Date('2026-06-01T00:00:00Z'),async()=>new Response('{}',{status:503}));
 assert.equal(e.sqlite.prepare("SELECT status FROM email_jobs WHERE id='j1'").get().status,'pending');
});

// ---- api: session revision guard ----
test('場次編輯：讀取後有人先儲存，後存的人收到 409 而不是蓋掉對方',async()=>{
 const e=env(),id='anti-fraud-20261017';
 const ok=await call(e,['events'],'PUT','sessions/'+id,{location:'社區活動中心'});assert.equal(ok.id,id);
 assert.equal(e.sqlite.prepare('SELECT revision,location FROM event_sessions WHERE id=?').get(id).revision,2);
 const prepare=e.DB.prepare;
 e.DB.prepare=sql=>{if(sql.startsWith('UPDATE event_sessions SET starts_at'))e.sqlite.prepare("UPDATE event_sessions SET revision=revision+1,location='別人先改的地點' WHERE id=?").run(id);return prepare(sql);};
 const audits=()=>e.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='session.update' AND target=?").get(id).n,before=audits();
 assert.equal(before,1,'成功儲存會留下稽核紀錄');
 await assert.rejects(call(e,['events'],'PUT','sessions/'+id,{location:'我的地點'}),x=>x.status===409);
 assert.equal(audits(),before,'衝突失敗不留下稽核紀錄');
 assert.equal(e.sqlite.prepare('SELECT location FROM event_sessions WHERE id=?').get(id).location,'別人先改的地點');
});

// ---- quiz: losing the open race keeps players and answers ----
test('問答：同時按「開放」輸掉的那個請求不會清掉玩家與答案',async()=>{
 const e=env(),sample={title:'測驗',seconds:20,questions:[{prompt:'題目一？',options:['甲','乙'],correct:0,explanation:''}]};
 let r=await req(e,'POST','/api/auth/login',{email:ADMIN,password:FIRST});const first={Cookie:(r.headers.get('set-cookie')||'').split(';')[0]};
 await req(e,'POST','/api/admin/account/password',{current:FIRST,password:'brand-new-password'},first);
 r=await req(e,'POST','/api/auth/login',{email:ADMIN,password:'brand-new-password'});const c={Cookie:(r.headers.get('set-cookie')||'').split(';')[0]};
 const admin=(method,path,body)=>json(req(e,method,'/api/admin/quizzes'+path,body,c));
 const {id,code}=(await admin('POST','',sample)).body;
 await admin('POST',`/${id}/control`,{action:'open'});
 assert.equal((await json(req(e,'POST',`/api/quiz/${code}/join`,{nickname:'小明'}))).status,200);
 await admin('POST',`/${id}/control`,{action:'close'});
 const prepare=e.DB.prepare;
 e.DB.prepare=sql=>{if(sql.startsWith('UPDATE quizzes SET status'))e.sqlite.prepare("UPDATE quizzes SET updated_at='2099-01-01T00:00:00.000Z' WHERE id=?").run(id);return prepare(sql);};
 const opens=()=>e.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='quiz.open' AND target=?").get(id).n,openedBefore=opens();
 assert.equal((await admin('POST',`/${id}/control`,{action:'open'})).status,409);
 assert.equal(opens(),openedBefore,'輸掉競爭不留下稽核紀錄');
 assert.equal(e.sqlite.prepare('SELECT COUNT(*) AS n FROM quiz_players WHERE quiz_id=?').get(id).n,1,'輸掉競爭時玩家保留');
 e.DB.prepare=prepare;
 await admin('POST',`/${id}/control`,{action:'open'}).catch(()=>{});
});

// ---- runtime: remembered site origin ----
test('網站網址：第一個位址為準，只有 workers.dev 會被正式網域取代',async()=>{
 const origin=async(e)=>e.sqlite.prepare("SELECT value FROM app_secrets WHERE key='site_origin'").get()?.value;
 const run=async(...urls)=>{const e=env({SITE_URL:''});for(const u of urls)await rememberOrigin(e,new URL(u));return origin(e);};
 assert.equal(await run('https://a.example.org/admin/'),'https://a.example.org');
 assert.equal(await run('https://a.example.org/admin/','https://b.example.org/admin/'),'https://a.example.org','換網址不會改寫');
 assert.equal(await run('https://app.example.workers.dev/admin/','https://events.example.org/admin/'),'https://events.example.org','workers.dev 讓位給正式網域');
 assert.equal(await run('https://events.example.org/admin/','https://app.example.workers.dev/admin/'),'https://events.example.org','正式網域不被 workers.dev 蓋掉');
 assert.equal(await run('http://localhost:8787/admin/'),undefined,'本機位址不記錄');
 assert.equal(await run('https://a.example.org/admin/'),'https://a.example.org');
});

test('網站網址：儲存的值壞掉時，下一次管理員登入的網址會取代它',async()=>{
 const e=env({SITE_URL:''});
 e.sqlite.prepare("INSERT INTO app_secrets VALUES('site_origin','not a url','2026-01-01T00:00:00.000Z')").run();
 await rememberOrigin(e,new URL('https://a.example.org/admin/'));
 assert.equal(e.sqlite.prepare("SELECT value FROM app_secrets WHERE key='site_origin'").get().value,'https://a.example.org');
});
