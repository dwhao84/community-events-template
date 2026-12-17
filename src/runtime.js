// One-click deploys: secrets the organizer never has to invent, and the public site address without SITE_URL.
// Values set as Worker secrets/vars always win; otherwise they come from D1 (app_secrets), created on first use.
import {loadSite} from './site.js';
const local=h=>['localhost','127.0.0.1','[::1]'].includes(h);
export const randomToken=(bytes=32)=>{const a=crypto.getRandomValues(new Uint8Array(bytes));return btoa(String.fromCharCode(...a)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');};
const caches=new WeakMap();
async function stored(db){
 const hit=caches.get(db);if(hit)return hit;
 const read=async()=>Object.fromEntries((await db.prepare('SELECT key,value FROM app_secrets').all()).results.map(r=>[r.key,r.value]));
 let s=await read();
 const missing=['rate_salt','feedback_token_secret'].filter(k=>!s[k]);
 // INSERT OR IGNORE: concurrent first requests keep whichever value landed first, then everyone reads that one.
 if(missing.length){await db.batch(missing.map(k=>db.prepare('INSERT OR IGNORE INTO app_secrets VALUES(?,?,?)').bind(k,randomToken(),new Date().toISOString())));s=await read();}
 caches.set(db,s);return s;
}
export async function setStored(db,key,value){await db.prepare('INSERT INTO app_secrets VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').bind(key,value,new Date().toISOString()).run();const hit=caches.get(db);if(hit)hit[key]=value;}
// Returns env with RATE_SALT, FEEDBACK_TOKEN_SECRET and SITE_URL filled in when they were not configured; loads saved site info.
// Before the 0004 migration is applied (deploy runs it right after upload) this quietly keeps env as it was.
export async function runtimeEnv(env,url){
 await loadSite(env.DB);
 let s;try{s=await stored(env.DB);}catch{return env;}
 const origin=url&&url.protocol==='https:'&&!local(url.hostname)?url.origin:'';
 return {...env,RATE_SALT:env.RATE_SALT||s.rate_salt,FEEDBACK_TOKEN_SECRET:env.FEEDBACK_TOKEN_SECRET||s.feedback_token_secret,SITE_URL:env.SITE_URL||s.site_origin||origin||''};
}
// Remembers the address admins sign in from, so scheduled jobs (reminder and feedback mail) can build links without SITE_URL.
// Pass the configured env (not runtimeEnv's copy): a configured SITE_URL always wins.
export async function rememberOrigin(env,url){
 if(env.SITE_URL||url.protocol!=='https:'||local(url.hostname))return;
 // First address wins; only a workers.dev address gives way to a real domain, so switching hosts never rewrites email links.
 try{const now=(await stored(env.DB)).site_origin,dev=o=>/\.workers\.dev$/.test(new URL(o).hostname),valid=o=>{try{return new URL(o).origin===o;}catch{return false;}};if(!now||!valid(now)||dev(now)&&!dev(url.origin))await setStored(env.DB,'site_origin',url.origin);}catch{/* migration not applied yet */}
}
