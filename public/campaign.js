// One event on its own page (/campaign/3). The Worker fills in the title and link-preview tags.
import './site.js';
import {eventNotesMarkup} from './schedule.js';
import {initAnalytics,observeContent} from './analytics.js';
initAnalytics();
import {esc,api} from './shared.js';
import {useEvents} from './registration.js';
import {sessionMarkup,galleryMarkup,bindEvents,eventPath} from './event-view.js';
const root=document.querySelector('#campaign-root'),key=location.pathname.split('/').filter(Boolean)[1]||'';
async function load(){
 try{
  const {event:e}=await api(`/api/campaigns/${key}`);useEvents([e],load);
  const now=Date.now(),upcoming=e.sessions.filter(s=>Date.parse(s.ends_at)>=now),past=e.sessions.filter(s=>Date.parse(s.ends_at)<now),list=x=>x.map(s=>sessionMarkup(s,e.title)).join('');
  root.innerHTML=`<article data-event-id="${esc(e.id)}" class="event-card campaign-card${e.cover_photo_id?' has-cover':''}"><div class="event-visual">${e.cover_photo_id?`<img src="/media/${esc(e.cover_photo_id)}" alt="${esc(e.title)}" decoding="async">`:'<div class="shield" aria-hidden="true">✓</div><strong>一起參與<br>社區活動</strong><span>LEARN · CONNECT · PARTICIPATE</span>'}</div><div class="event-body"><div class="event-intro"><h1>${esc(e.title)}</h1><p class="event-description">${esc(e.description)}</p>${eventNotesMarkup(e)}${e.contact?`<p class="session-note">主辦方聯絡：${esc(e.contact)}</p>`:''}<div class="event-share"><button class="share-link copy-link" type="button" data-path="${esc(eventPath(e)||location.pathname)}">複製分享連結</button></div>${galleryMarkup(e)}</div><div class="event-sessions"><h2>場次與報名</h2>${list(upcoming)}${past.length?`<details${upcoming.length?'':' open'}><summary>過往場次（${past.length}）</summary>${list(past)}</details>`:''}${e.sessions.length?'':'<p>場次準備中，敬請期待。</p>'}</div></div></article>`;
  bindEvents(root,'campaign_page');observeContent();
 }catch(err){
  if(err.status===404){root.innerHTML='<section class="campaign-missing"><h1>找不到這個活動</h1><p>活動可能尚未公開、已經下架，或連結有誤。</p><a class="button" href="/#activities">查看近期活動</a></section>';return;}
  root.innerHTML=`<p class="error">${esc(err.message)}</p><button class="button secondary" id="reload">重新載入</button>`;root.querySelector('#reload').onclick=load;
 }
}
load();
