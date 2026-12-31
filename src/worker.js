import {HttpError,fail,jsonBody,assertOrigin} from './lib.js';
import {authenticate,accessMode,authStatus,login,logout} from './auth.js';
import {runtimeEnv,rememberOrigin} from './runtime.js';
import {publicData,publicForm,register,adminAPI} from './api.js';
import {media} from './photos.js';
import {eventPage,loadEvent} from './event-page.js';
import {cachedPublic,forgetPublic} from './public-cache.js';
import {webhook,processJobs} from './mail.js';
import {feedbackPublic} from './feedback.js';
import {quizPublic} from './quiz.js';
import {publicSite} from './site.js';
import {calendarFile,publicAbout,publicBlocks,siteImageMedia} from './admin-tools.js';
import {siteAppearanceCSS,siteIcon} from './admin-tools.js';
import {turnstileSiteKey,turnstileOrigin} from './turnstile.js';
const iconPaths=['/favicon.ico','/favicon.svg','/favicon-192.png','/favicon-512.png','/apple-touch-icon.png'];
const headers={
 'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin',
 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
 'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
 // Start with one day and no subdomains; raise max-age once production HTTPS is confirmed stable.
 'Strict-Transport-Security':'max-age=86400'
};
// Pages with the registration form (home, event pages) may load GA4 after consent and, when configured, the Turnstile widget; other pages keep 'self'.
export function homeCSP(env){const ts=turnstileSiteKey(env)?' '+turnstileOrigin:'';return headers['Content-Security-Policy'].replace("script-src 'self'",`script-src 'self' https://www.googletagmanager.com${ts}`).replace("connect-src 'self'","connect-src 'self' https://www.google-analytics.com https://region1.google-analytics.com")+(ts?`; frame-src${ts}`:'');}
function response(data,status=200){return data instanceof Response?data:Response.json(data,{status});}
// Feedback links carry a one-time token: never leak it via Referer, caches or search indexes.
function private_(r){r.headers.set('Referrer-Policy','no-referrer');r.headers.set('Cache-Control','no-store');r.headers.set('X-Robots-Tag','noindex');return r;}
function secure(r,api=false){const out=new Response(r.body,r);for(const [k,v]of Object.entries(headers))out.headers.set(k,v);if(api)out.headers.set('Cache-Control','no-store');return out;}
// Link-preview crawlers may probe with HEAD first.
const headOnly=(r,method)=>{if(method!=='HEAD')return r;r.body?.cancel();return new Response(null,r);};
export async function handle(req,configured) {
 const url=new URL(req.url);let env=configured;
 // Development keeps HTTP so LAN devices can test `wrangler dev --ip 0.0.0.0`; loopback stays exempt as a second guard.
 if(url.protocol==='http:'&&env.APP_ENV!=='development'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname)){
  url.protocol='https:';
  return secure(Response.redirect(url.href,308));
 }
 const p=url.pathname.split('/').filter(Boolean);const method=req.method;
 try{
  // Generated secrets, the remembered site address and the admin-edited site info, only where they are used.
  if(['api','admin','campaign'].includes(p[0])||url.pathname==='/site-config.json'||url.pathname==='/site.webmanifest')env=await runtimeEnv(configured,url);
  if(url.pathname==='/api/webhooks/resend'&&method==='POST')return secure(response(await webhook(req,env)),true);
  // GA4 only in production, and only on the configured SITE_URL host when one is set.
  if(url.pathname==='/analytics-config'&&method==='GET'){let host=url.hostname;try{if(env.SITE_URL)host=new URL(env.SITE_URL).hostname;}catch{host='';}const on=env.APP_ENV==='production'&&url.hostname===host&&!['localhost','127.0.0.1','[::1]'].includes(host)&&/^G-[A-Z0-9]+$/.test(env.GA4_MEASUREMENT_ID||'');return secure(Response.json({measurement_id:on?env.GA4_MEASUREMENT_ID:null,host:on?host:null},{headers:{'Cache-Control':'no-store'}}));}
  // Site colors are generated from the saved palette (or a preview palette for the admin picker); CSP stays 'self'.
  if(url.pathname==='/theme.css'&&method==='GET')return secure(await siteAppearanceCSS(req,env,url));
  // An uploaded site icon replaces every favicon path; without one the static defaults in public/ are served.
  if(method==='GET'&&iconPaths.includes(url.pathname)){const icon=await siteIcon(env,url.pathname);if(icon)return secure(icon);}
  // Site info can change in the admin at any time: browsers revalidate instead of keeping a stale copy.
  if(url.pathname==='/site-config.json'&&method==='GET')return secure(Response.json(publicSite(),{headers:{'Cache-Control':'no-cache'}}));
  if(url.pathname==='/site.webmanifest'&&method==='GET'){const r=await env.ASSETS.fetch(req);let m={};try{m=await r.json();}catch{}const s=publicSite();return secure(new Response(JSON.stringify({...m,name:s.brand,short_name:[...s.brand].slice(0,12).join('')}),{headers:{'Content-Type':'application/manifest+json','Cache-Control':'no-cache'}}));}
  if(p[0]==='api'){
   assertOrigin(req);
   const rawPhoto=p[1]==='admin'&&method==='POST'&&((p[2]==='photos'&&(!p[3]||p[4]==='thumbnail'))||(p[2]==='site-images'&&p.length===3));
   const hasBody=['POST','PUT','PATCH'].includes(method)&&!rawPhoto;
   if(url.pathname==='/api/auth/status'&&method==='GET')return secure(response(await authStatus(env)),true);
   if(url.pathname==='/api/auth/login'&&method==='POST')return secure(await login(req,env,await jsonBody(req,4096)),true);
   if(url.pathname==='/api/auth/logout'&&method==='POST')return secure(await logout(req,env),true);
   if(p[1]==='admin'){
    const admin=await authenticate(req,env);await rememberOrigin(configured,url);
    // A temporary or first-time password must be replaced before anything else.
    if(admin.must_change&&!['me','account'].includes(p[2]))fail(403,'請先設定新密碼');
    // Up to 100 attendees with bounded vector signatures; only authenticated check-in writes get this limit.
    const signatureWrite=p[2]==='checkins'&&((method==='PUT'&&p[4]==='attendees'&&p.length===5)||(method==='POST'&&p[3]==='onsite'&&p.length===4));
    const b=hasBody?await jsonBody(req,signatureWrite?2100000:65536):{};
    if(!['GET','POST','PATCH','PUT'].includes(method))fail(405,'不支援此方法');
    // Reject writes on read-only endpoints and unexpected extra path segments.
    // Administrative links are only for signed-in admins; the data lives outside public/ so static assets can never serve it.
    const readOnly=['me','audit','lookup'];if(readOnly.includes(p[2])&&method!=='GET')fail(405,'不支援此方法');
    const result=await adminAPI(req,env,admin,url,p.slice(2),b);if(method!=='GET')await forgetPublic(env.DB,url.origin);return secure(response(result),true);
   }
   const b=hasBody?await jsonBody(req):{};
   if(url.pathname==='/api/public'&&method==='GET')return secure(await cachedPublic(env.DB,url.origin,()=>publicData(env)),true);
   if(url.pathname==='/api/about'&&method==='GET')return secure(response(await publicAbout(env.DB)),true);
   if(url.pathname==='/api/page'&&method==='GET')return secure(response(await publicBlocks(env.DB,'page')),true);
   if(p[1]==='campaigns'&&p.length===3&&method==='GET'){let key;try{key=decodeURIComponent(p[2]);}catch{fail(404,'找不到活動');}return secure(response(await loadEvent(env,key)),true);}
   if(p[1]==='sessions'&&p[3]==='calendar.ics'&&p.length===4&&method==='GET')return secure(await calendarFile(env,p[2],url.origin),true);
   if(p[1]==='sessions'&&p[3]==='form'&&method==='GET')return secure(response(await publicForm(env,p[2])),true);
   if(p[1]==='sessions'&&p[3]==='registrations'&&method==='POST'){const result=await register(req,env,p[2],b);await forgetPublic(env.DB,url.origin);return secure(response(result,201),true);}
   if(p[1]==='feedback'&&((p.length===3&&method==='GET')||(p.length===4&&p[3]==='submit'&&method==='POST')))return private_(secure(response(await feedbackPublic(req,env,p[2],p[3],b)),true));
   // Live quiz: phones send their player token in X-Quiz-Player, never in the URL.
   if(p[1]==='quiz'&&((p.length===3&&method==='GET')||(p.length===4&&['join','answer'].includes(p[3])&&method==='POST')))return secure(response(await quizPublic(req,env,p[2],p[3],b)),true);
   fail(404,'找不到 API');
  }
  // Site images (banners, About page) are public; event photos keep their publish checks.
  if(p[0]==='media'&&p.length===2&&['GET','HEAD'].includes(method)){const siteImage=/^[0-9a-f-]{36}$/.test(p[1])?await siteImageMedia(env,p[1]):null;return secure(headOnly(siteImage||await media(req,env,p[1]),method));}
  // With Cloudflare Access the admin pages themselves require a signed-in admin; the password login page must load for everyone (it holds no data).
  if(p[0]==='admin'&&env.APP_ENV!=='development'&&accessMode(env))await authenticate(req,env);
  // /campaign/3: one event on its own page, with link-preview tags filled in here. The bare template is never served.
  if(p[0]==='campaign'&&p.length===2&&['GET','HEAD'].includes(method)){const page=secure(headOnly(await eventPage(env,url,p[1]),method));page.headers.set('Content-Security-Policy',homeCSP(env));return page;}
  if(['/campaign','/campaign/','/campaign.html'].includes(url.pathname))return secure(Response.redirect(new URL('/#activities',url),302));
  // /admin/feedback/... deep links are client-side routes of the admin app.
  if(p[0]==='admin'&&p[1]==='feedback'&&method==='GET')return secure(await env.ASSETS.fetch(new Request(new URL('/admin/',url),{headers:req.headers})));
  // /feedback/:slug and /feedback/:slug/success share one static page; analytics is never loaded there.
  if((p[0]==='feedback'||p[0]==='feedback.html')&&p.length<=3&&method==='GET')return private_(secure(await env.ASSETS.fetch(new Request(new URL('/feedback',url),{headers:req.headers}))));
  // /quiz and /quiz/:code (the join link in the QR code) share one static page.
  if(p[0]==='quiz'&&p.length<=2&&method==='GET')return secure(await env.ASSETS.fetch(new Request(new URL('/quiz',url),{headers:req.headers})));
  // The organizer-defined page used to live at /safety.html; keep old links working.
  if(method==='GET'&&url.pathname==='/safety.html')return secure(Response.redirect(new URL('/page.html',url),301));
  if(method==='GET'&&p[0]==='admin'&&url.searchParams.get('__cf_access_message')==='logged_out')return secure(Response.redirect(new URL('/admin/',url),302));
  const asset=secure(await env.ASSETS.fetch(req));
  if(url.pathname==='/'||url.pathname==='/index.html')asset.headers.set('Content-Security-Policy',homeCSP(env));
  return asset;
 }catch(error){
  let status=error.status||500,message=error.message;
  if(!(error instanceof HttpError)){
   const str=String(error.message);if(/capacity_exceeded/.test(str)){status=409;message='剩餘名額不足，請重新整理名單';}
   else if(/seat_limit_exceeded/.test(str)){status=400;message='超過每筆報名人數上限';}
   else if(/session_or_form_changed|session_closed/.test(str)){status=409;message='場次或表單已變更，請重新載入';}
   else if(/quiz_answer_closed/.test(str)){status=409;message='這一題已經結束';}
   else if(/quiz_join_closed/.test(str)){status=409;message='問答已額滿或已經結束';}
   else if(/UNIQUE constraint/.test(str)){status=409;message='資料已存在或剛剛已提交，請重新整理';}
   else if(/published_form_immutable/.test(str)){status=409;message='已發布版本不可覆寫';}
   else if(/feedback_(status_invalid|form_identity_fixed|form_closed|response_immutable|invitation_event_mismatch|token_used)/.test(str)){status=409;message='課程回饋狀態已變更，請重新整理';}
   else {message='服務暫時無法處理，請稍後再試';console.error('request_failed',url.pathname,error.name);}
  }
  const out=secure(response({error:message,...(error.details?{details:error.details}:{})},status),true);
  return url.pathname.startsWith('/api/feedback/')?private_(out):out;
 }
}
export default {fetch:handle,scheduled:async(_event,env,ctx)=>{ctx.waitUntil(runtimeEnv(env).then(processJobs));}};
