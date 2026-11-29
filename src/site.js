// Community-specific copy: site.config.json gives the defaults; organizers override the basic fields in the admin (網站基本資料),
// saved as settings 'site_info'. Code reads it only through here; the Worker calls loadSite() before handling a request.
import raw from '../site.config.json' with {type:'json'};
const str=(v,fallback)=>typeof v==='string'&&v.trim()?v.trim():fallback;
const list=v=>Array.isArray(v)?v.filter(x=>typeof x==='string'&&x.trim()&&x.length<=50).map(x=>x.trim()):[];
const links=v=>Array.isArray(v)?v.filter(l=>l&&typeof l.label==='string'&&typeof l.url==='string'&&/^https?:\/\//.test(l.url)).map(l=>({label:l.label,note:typeof l.note==='string'?l.note:'',url:l.url})):[];
// Fields organizers can edit in the admin; everything else (theme, about defaults) stays in site.config.json or its own editor.
export const siteInfoFields=['communityName','brand','englishBrand','brandMark','tagline','description','heroTitle','heroText','links','identities','emailSignoff','feedbackOrganizer'];
let cfg=raw;
function build(r){return {...r,brand:str(r.brand,'社區活動報名'),englishBrand:str(r.englishBrand,'Community Events'),communityName:str(r.communityName,'社區'),tagline:str(r.tagline,''),emailSignoff:str(r.emailSignoff,'活動團隊'),feedbackOrganizer:str(r.feedbackOrganizer,str(r.communityName,'社區活動')),identities:list(r.identities).length?[...new Set(list(r.identities))]:['社區住戶','附近居民','其他']};}
// One shared object so every module sees the current values; setSiteInfo replaces its contents in place.
export const site=build(raw);
export function setSiteInfo(info){
 const picked=info&&typeof info==='object'?Object.fromEntries(siteInfoFields.filter(k=>info[k]!==undefined).map(k=>[k,info[k]])):{};
 cfg={...raw,...picked};for(const k of Object.keys(site))delete site[k];Object.assign(site,build(cfg));
}
const loaded=new WeakMap();let current;
// Re-reads the saved site info at most every 30 seconds per database binding; saving in the admin updates this instance at once.
export async function loadSite(db,force=false){
 if(!db)return site;const seen=loaded.get(db);
 if(!force&&seen&&Date.now()-seen.at<30000){if(current!==seen.value)apply(seen.value);return site;}
 let value=null;try{value=(await db.prepare("SELECT value FROM settings WHERE key='site_info'").first())?.value??null;}catch{return site;}
 loaded.set(db,{at:Date.now(),value});if(value!==current)apply(value);
 return site;
}
function apply(value){current=value;let info=null;try{info=value?JSON.parse(value):null;}catch{}setSiteInfo(info);}
// Called after the admin saves, so this instance serves the new values at once.
export function savedSiteInfo(db,info){const value=JSON.stringify(info);loaded.set(db,{at:Date.now(),value});apply(value);}
export const currentSiteInfo=()=>Object.fromEntries(siteInfoFields.map(k=>[k,k==='brandMark'?str(cfg.brandMark,site.brand.slice(0,1)):k==='links'?links(cfg.links):site[k]??str(cfg[k],'')]));
const graphemes=s=>typeof Intl.Segmenter==='function'?[...new Intl.Segmenter('zh-Hant',{granularity:'grapheme'}).segment(s)].length:[...s].length;
// Validates the admin form; returns the cleaned object or throws {field: message} through the bad() callback.
export function validateSiteInfo(b,bad){
 const out={},errors={};
 const s=(k,max,required=false)=>{const v=b[k];if(v!==undefined&&typeof v!=='string'){errors[k]='格式錯誤';return;}const t=String(v??'').trim();if(required&&!t)errors[k]='必填';else if(t.length>max)errors[k]=`最多 ${max} 字`;out[k]=t;};
 s('communityName',40,true);s('brand',40,true);s('englishBrand',60);s('brandMark',8,true);s('tagline',120);s('description',300);s('heroTitle',80);s('heroText',300);s('emailSignoff',60);s('feedbackOrganizer',60);
 if(out.brandMark&&!errors.brandMark&&graphemes(out.brandMark)!==1)errors.brandMark='只能 1 個字';
 const ls=b.links??[];
 if(!Array.isArray(ls)||ls.length>6)errors.links='連結最多 6 個';
 else{out.links=[];ls.forEach((l,i)=>{const label=typeof l?.label==='string'?l.label.trim():'',url=typeof l?.url==='string'?l.url.trim():'',note=typeof l?.note==='string'?l.note.trim():'';
  if(!label&&!url&&!note)return;
  if(!label||label.length>20)errors.links=`第 ${i+1} 個連結：名稱必填，最多 20 字`;
  else if(note.length>40)errors.links=`第 ${i+1} 個連結：說明最多 40 字`;
  else{let ok=false;try{const u=new URL(url);ok=u.protocol==='https:'&&url.length<=500;}catch{}if(!ok)errors.links=`第 ${i+1} 個連結：網址須以 https:// 開頭`;}
  out.links.push({label,note,url});});}
 const ids=b.identities;
 if(!Array.isArray(ids)||ids.some(x=>typeof x!=='string'))errors.identities='格式錯誤';
 else{const clean=ids.map(x=>x.trim()).filter(Boolean);if(!clean.length||clean.length>10)errors.identities='請填 1 到 10 個選項';else if(clean.some(x=>x.length>20))errors.identities='每個選項最多 20 字';else if(new Set(clean).size!==clean.length)errors.identities='選項不能重複';out.identities=clean;}
 if(Object.keys(errors).length)bad(errors);
 return out;
}
// Public subset for the browser (served at /site-config.json).
export const publicSite=()=>({brand:site.brand,englishBrand:site.englishBrand,brandMark:str(cfg.brandMark,site.brand.slice(0,1)),themeColor:/^#[0-9a-f]{6}$/i.test(cfg.themeColor||'')?cfg.themeColor:'',communityName:site.communityName,tagline:site.tagline,description:str(cfg.description,''),heroTitle:str(cfg.heroTitle,''),heroText:str(cfg.heroText,''),links:links(cfg.links),identities:site.identities,about:cfg.about&&typeof cfg.about==='object'?{title:str(cfg.about.title,'關於我們'),paragraphs:list(cfg.about.paragraphs).length?cfg.about.paragraphs.filter(p=>typeof p==='string'):[],contact:str(cfg.about.contact,'')}:{title:'關於我們',paragraphs:[],contact:''},feedbackOrganizer:site.feedbackOrganizer});
// Site URL for links in emails; falls back to the request origin when SITE_URL is not set (workers.dev deploys).
export const siteURL=(env,origin='')=>String(env?.SITE_URL||origin||'').replace(/\/$/,'');
