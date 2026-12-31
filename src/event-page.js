// Public event page (/campaign/3): the static page plus title, description and preview image for LINE and other link previews.
import {escapeHTML,dateLabel,HttpError} from './lib.js';
import {publicEvent} from './api.js';
import {cachedEvent} from './public-cache.js';
import {site,siteURL} from './site.js';
export const loadEvent=(env,key)=>cachedEvent(env.DB,key,()=>publicEvent(env,key));
export const eventPath=e=>`/campaign/${e.campaign_no||encodeURIComponent(e.id)}`;
export function eventDescription(e,now=Date.now()){
 const next=e.sessions.find(s=>s.status==='published'&&Date.parse(s.ends_at)>=now);
 const all=[next?`${dateLabel(next.starts_at)}${next.location&&next.location!=='待定'?' · '+next.location:''}`:'',String(e.description||'').replace(/\s+/g,' ').trim()].filter(Boolean).join('｜')||site.tagline||site.brand;
 const chars=[...all];return chars.length>150?chars.slice(0,149).join('')+'…':all;
}
function meta(e,base){
 const url=base+eventPath(e),description=eventDescription(e),image=e.cover_photo_id?`${base}/media/${encodeURIComponent(e.cover_photo_id)}?thumb=1`:`${base}/favicon-512.png`;
 const tag=(kind,name,content)=>`<meta ${kind}="${name}" content="${escapeHTML(content)}">`;
 // public/site.js adds the site name to the page title.
 return [`<title>${escapeHTML(e.title)}</title>`,tag('name','description',description),`<link rel="canonical" href="${escapeHTML(url)}">`,tag('property','og:type','website'),tag('property','og:site_name',site.brand),tag('property','og:title',e.title),tag('property','og:description',description),tag('property','og:url',url),tag('property','og:image',image),tag('property','og:image:alt',e.title),tag('name','twitter:card',e.cover_photo_id?'summary_large_image':'summary')].join('');
}
export async function eventPage(env,url,rawKey){
 let key='',event=null;try{key=decodeURIComponent(rawKey);}catch{/* malformed link: not found */}
 try{if(key)event=(await loadEvent(env,key)).event;}catch(e){if(!(e instanceof HttpError&&e.status===404))throw e;}
 if(event&&event.campaign_no&&key!==String(event.campaign_no))return Response.redirect(new URL(eventPath(event),url),302);
 const html=await (await env.ASSETS.fetch(new Request(new URL('/campaign',url)))).text();
 const head=event?meta(event,siteURL(env,url.origin)):'<title>找不到活動</title><meta name="robots" content="noindex">';
 // A function, not a string: titles may contain "$&" and similar replacement patterns.
 return new Response(html.replace('<!-- EVENT_META -->',()=>head),{status:event?200:404,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'}});
}
