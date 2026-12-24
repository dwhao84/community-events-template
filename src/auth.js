import {fail,normalizeEmail,emailValid,all,one,stmt,modules,hash,audit,rateLimit,nowISO} from './lib.js';
import {randomToken,setStored} from './runtime.js';
const cache=new Map();
const decode = s => Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
export async function verifyAccess(token,env,fetcher=fetch) {
 if(!env.ACCESS_TEAM_DOMAIN||!env.ACCESS_AUD) fail(503,'管理登入尚未設定');
 const domain=env.ACCESS_TEAM_DOMAIN.replace(/^https:\/\//,'').replace(/\/$/,'');
 if(!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain)) fail(503,'Access 網域設定錯誤');
 try {
  const parts=token.split('.');if(parts.length!==3) throw Error();
  const h=JSON.parse(new TextDecoder().decode(decode(parts[0])));const p=JSON.parse(new TextDecoder().decode(decode(parts[1])));
  if(h.alg!=='RS256'||typeof h.kid!=='string'||p.iss!==`https://${domain}`||!Array.isArray(p.aud)||!p.aud.includes(env.ACCESS_AUD)||!Number.isFinite(p.exp)||p.exp<=Date.now()/1000||p.nbf&&p.nbf>Date.now()/1000||!p.email) throw Error();
  let c=cache.get(domain);
  if(!c||c.until<Date.now()||!c.keys.some(k=>k.kid===h.kid)&&Date.now()-c.at>60000) {const res=await fetcher(`https://${domain}/cdn-cgi/access/certs`);if(!res.ok)throw Error();c={keys:(await res.json()).keys,at:Date.now(),until:Date.now()+300000};cache.set(domain,c);}
  const jwk=c.keys.find(k=>k.kid===h.kid);if(!jwk)throw Error();
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(parts[2]),new TextEncoder().encode(parts.slice(0,2).join('.'))))throw Error();
  return normalizeEmail(p.email);
 } catch {fail(401,'請透過管理登入重新驗證身分');}
}
// Cloudflare Access protects the admin when it is configured; otherwise the built-in password login is used.
export const accessMode=env=>!!(env.ACCESS_TEAM_DOMAIN||env.ACCESS_AUD);
export async function authenticate(req,env) {
 const host=new URL(req.url).hostname;
 if(env.APP_ENV==='development'&&['localhost','127.0.0.1','[::1]'].includes(host)&&env.LOCAL_ADMIN_TOKEN&&req.headers.get('authorization')===`Bearer ${env.LOCAL_ADMIN_TOKEN}`) return {email:'local@community-events.test',permissions:modules,local:true,mode:'local'};
 if(!accessMode(env))return sessionAdmin(req,env);
 const email=await verifyAccess(req.headers.get('cf-access-jwt-assertion')||'',env);
 let permissions=(await all(env.DB,'SELECT module FROM admin_permissions WHERE email=?',email)).map(r=>r.module);
 if(!permissions.length&&await bootstrapAdmin(env,email))permissions=[...modules];
 if(!permissions.length) fail(403,'尚未授予管理權限');return {email,permissions,local:false,mode:'access'};
}
// First run only: while admin_permissions is empty, the Access-verified ADMIN_BOOTSTRAP_EMAIL becomes the first admin.
// Each INSERT re-checks that no other admin exists, so concurrent first logins cannot both win.
export async function bootstrapAdmin(env,email){
 const target=normalizeEmail(env.ADMIN_BOOTSTRAP_EMAIL);if(!target||target!==email)return false;
 if(await env.DB.prepare('SELECT 1 FROM admin_permissions LIMIT 1').first())return false;
 await env.DB.batch([...modules.map(m=>env.DB.prepare('INSERT OR IGNORE INTO admin_permissions(email,module) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM admin_permissions WHERE email<>?)').bind(email,m,email)),env.DB.prepare("INSERT INTO audit_logs SELECT ?,?,'admin.bootstrap',?,'{}',? WHERE EXISTS (SELECT 1 FROM admin_permissions WHERE email=?)").bind(crypto.randomUUID(),email,email,new Date().toISOString(),email)]);
 return !!(await env.DB.prepare("SELECT 1 FROM admin_permissions WHERE email=? AND module='admins'").bind(email).first());
}
export function authorize(admin,module,cfg={}) {
 if(!admin.permissions.includes(module)) fail(403,'權限不足');
 if(module!=='admins' && cfg.modules && cfg.modules[module]===false) fail(403,'此模組已停用');
}

// ---------- Built-in password login (no Cloudflare Access) ----------
// PBKDF2-SHA256 with a per-password salt; 100,000 iterations is the Workers runtime maximum.
const enc=new TextEncoder(),b64=a=>btoa(String.fromCharCode(...new Uint8Array(a))),unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const ITER=100000,SESSION_DAYS=7,COOKIE='admin_session';
async function derive(password,salt,iter){const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);return crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:iter},key,256);}
export async function hashPassword(password){const salt=crypto.getRandomValues(new Uint8Array(16));return `pbkdf2$${ITER}$${b64(salt)}$${b64(await derive(password,salt,ITER))}`;}
const sameBytes=(a,b)=>{if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a[i]^b[i];return d===0;};
export async function verifyPassword(password,stored){
 const [kind,iter,salt,want]=String(stored||'').split('$');if(kind!=='pbkdf2'||!(Number(iter)>0&&Number(iter)<=ITER))return false;
 try{return sameBytes(new Uint8Array(await derive(String(password),unb64(salt),Number(iter))),unb64(want));}catch{return false;}
}
// Compares through SHA-256 so the time taken does not depend on where the strings differ.
const sameText=async(a,b)=>sameBytes(enc.encode(await hash(String(a))),enc.encode(await hash(String(b))));
export const passwordProblem=p=>typeof p!=='string'||!p?'請輸入密碼':p.length<10?'密碼至少 10 個字元':p.length>200?'密碼最多 200 個字元':'';
// Temporary passwords for new or reset admins: no look-alike characters, shown once to the admin who issued them.
export function temporaryPassword(){const chars='abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRTUVWXY346789',a=crypto.getRandomValues(new Uint8Array(16));return [...a].map(x=>chars[x%chars.length]).join('').replace(/(.{4})(?!$)/g,'$1-');}
const cookieValue=(req,name=COOKIE)=>{for(const part of (req.headers.get('cookie')||'').split(';')){const [k,...v]=part.trim().split('=');if(k===name)return v.join('=');}return '';};
const secureFlag=url=>url.protocol==='https:'?'; Secure':'';
export const sessionCookie=(url,token)=>`${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS*86400}${secureFlag(url)}`;
export const clearCookie=url=>`${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureFlag(url)}`;
async function sessionAdmin(req,env){
 const token=cookieValue(req);if(!/^[A-Za-z0-9_-]{40,60}$/.test(token))fail(401,'請先登入管理後台');
 const row=await one(env.DB,'SELECT s.email,s.expires_at,a.must_change FROM admin_sessions s JOIN admin_accounts a ON a.email=s.email WHERE s.token_hash=?',await hash(token));
 if(!row||row.expires_at<=nowISO())fail(401,'登入已過期，請重新登入');
 const permissions=(await all(env.DB,'SELECT module FROM admin_permissions WHERE email=?',row.email)).map(r=>r.module);
 if(!permissions.length)fail(403,'尚未授予管理權限');
 return {email:row.email,permissions,local:false,mode:'password',must_change:row.must_change===1};
}
// GET /api/auth/status — which login the admin page should show; never reveals who the admins are.
export async function authStatus(env){
 if(accessMode(env))return {mode:'access'};
 let accounts=0;try{accounts=(await one(env.DB,'SELECT COUNT(*) AS n FROM admin_accounts'))?.n||0;}catch{}
 return {mode:'password',ready:accounts>0||!!(env.ADMIN_BOOTSTRAP_EMAIL&&bootstrapPasswordReady(env))};
}
// The first admin signs in with the ADMIN_BOOTSTRAP_EMAIL / ADMIN_PASSWORD secrets set at deploy time. Each ADMIN_PASSWORD value works once:
// afterwards the saved password applies, and setting a new ADMIN_PASSWORD in Cloudflare is how a locked-out first admin resets it.
// The sample value in .dev.vars.example is public, so it never counts as a configured password.
const bootstrapPasswordReady=env=>!passwordProblem(env.ADMIN_PASSWORD)&&!/^replace-with/i.test(env.ADMIN_PASSWORD);
async function bootstrapLogin(env,email,password){
 const target=normalizeEmail(env.ADMIN_BOOTSTRAP_EMAIL);
 if(!target||email!==target||!bootstrapPasswordReady(env)||!await sameText(password,env.ADMIN_PASSWORD))return false;
 // Read straight from D1, not a per-instance cache: another instance may have used this password a moment ago.
 const fingerprint=await hash('admin-password:'+env.ADMIN_PASSWORD);if((await one(env.DB,"SELECT value FROM app_secrets WHERE key='bootstrap_password'"))?.value===fingerprint)return false;
 const now=nowISO();
 await env.DB.batch([stmt(env.DB,'INSERT INTO admin_accounts VALUES(?,?,1,?,?) ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash,must_change=1,updated_at=excluded.updated_at',email,await hashPassword(password),now,now),stmt(env.DB,'DELETE FROM admin_sessions WHERE email=?',email),audit(env.DB,email,'admin.password_bootstrap',email)]);
 await setStored(env.DB,'bootstrap_password',fingerprint);
 await bootstrapAdmin(env,email);
 return true;
}
// Unknown emails still pay for one PBKDF2 check so response time does not reveal which emails are admins.
let dummy;const dummyHash=()=>dummy??=hashPassword('timing-dummy-password').catch(error=>{dummy=undefined;throw error;});
// A browser that has signed in to this account before carries a signed cookie, so strangers guessing passwords cannot lock its owner out.
const DEVICE='admin_device',DEVICE_DAYS=180;
async function deviceToken(env,email,expires){
 const key=await crypto.subtle.importKey('raw',enc.encode(env.RATE_SALT),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return `${expires}.${b64(await crypto.subtle.sign('HMAC',key,enc.encode(`admin-device:${email}:${expires}`))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')}`;
}
async function knownDevice(req,env,email){
 const token=cookieValue(req,DEVICE),expires=Number(token.split('.')[0]);if(!env.RATE_SALT||!Number.isInteger(expires)||expires<=Date.now())return false;
 return sameText(token,await deviceToken(env,email,expires));
}
export async function login(req,env,b){
 if(accessMode(env))fail(400,'這個網站使用 Cloudflare Access 登入');
 await rateLimit(req,env,'admin-login',8);
 const email=normalizeEmail(b.email),password=typeof b.password==='string'?b.password:'';
 if(!emailValid(email)||!password)fail(400,'請輸入 Email 和密碼');
 await rateLimit(req,env,'admin-login:'+email,5);
 // Counted before the password check and for unknown emails too, so the answer never tells whether the account exists.
 if(!await knownDevice(req,env,email))await rateLimit(req,env,'admin-login-account:'+email,20,{minutes:15,everyone:true});
 const account=await one(env.DB,'SELECT password_hash FROM admin_accounts WHERE email=?',email);
 const ok=await bootstrapLogin(env,email,password)||(await verifyPassword(password,account?.password_hash||await dummyHash())&&!!account);
 if(!ok)fail(401,'Email 或密碼錯誤');
 if(!(await one(env.DB,'SELECT 1 AS ok FROM admin_permissions WHERE email=? LIMIT 1',email)))fail(403,'尚未授予管理權限');
 const token=randomToken(32),now=new Date();
 await env.DB.batch([stmt(env.DB,'DELETE FROM admin_sessions WHERE expires_at<=?',now.toISOString()),stmt(env.DB,'INSERT INTO admin_sessions VALUES(?,?,?,?)',await hash(token),email,now.toISOString(),new Date(now.getTime()+SESSION_DAYS*86400000).toISOString())]);
 const url=new URL(req.url),headers=new Headers({'Content-Type':'application/json','Set-Cookie':sessionCookie(url,token)});
 if(env.RATE_SALT)headers.append('Set-Cookie',`${DEVICE}=${await deviceToken(env,email,Date.now()+DEVICE_DAYS*86400000)}; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age=${DEVICE_DAYS*86400}${secureFlag(url)}`);
 return new Response(JSON.stringify({ok:true}),{headers});
}
export async function logout(req,env){
 const token=cookieValue(req);if(token)try{await stmt(env.DB,'DELETE FROM admin_sessions WHERE token_hash=?',await hash(token)).run();}catch{/* already gone */}
 return new Response(JSON.stringify({ok:true}),{headers:{'Content-Type':'application/json','Set-Cookie':clearCookie(new URL(req.url))}});
}
// POST /api/admin/account/password — the signed-in admin changes their own password; their other sessions are signed out.
export async function changePassword(req,env,admin,b){
 if(admin.mode!=='password')fail(400,'這個登入方式不使用網站密碼');
 const account=await one(env.DB,'SELECT password_hash FROM admin_accounts WHERE email=?',admin.email);
 if(!account||!await verifyPassword(typeof b.current==='string'?b.current:'',account.password_hash))fail(400,'目前的密碼不正確');
 const problem=passwordProblem(b.password);if(problem)fail(400,problem);if(b.password===b.current)fail(400,'新密碼不能和目前的密碼相同');
 await env.DB.batch([stmt(env.DB,'UPDATE admin_accounts SET password_hash=?,must_change=0,updated_at=? WHERE email=?',await hashPassword(b.password),nowISO(),admin.email),stmt(env.DB,'DELETE FROM admin_sessions WHERE email=? AND token_hash<>?',admin.email,await hash(cookieValue(req))),audit(env.DB,admin.email,'admin.password_change',admin.email)]);
 return {ok:true};
}
// Creates or resets another admin's password and returns the temporary password once. Access mode has no passwords.
export async function issueTemporaryPassword(env,admin,email){
 if(accessMode(env))return null;
 const password=temporaryPassword(),now=nowISO();
 await env.DB.batch([stmt(env.DB,'INSERT INTO admin_accounts VALUES(?,?,1,?,?) ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash,must_change=1,updated_at=excluded.updated_at',email,await hashPassword(password),now,now),stmt(env.DB,'DELETE FROM admin_sessions WHERE email=?',email),audit(env.DB,admin.email,'admin.password_issue',email)]);
 return password;
}
