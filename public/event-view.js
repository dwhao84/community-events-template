// Event pieces shared by the home page and the single event page: sessions, photos, share link, header menu.
import {esc,toast,dateLabel,calendarMenu,feeBadge} from './shared.js';
import {track} from './analytics.js';
import {openForm} from './registration.js';
export const time=v=>new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(v));
export function isSessionOpen(s,now=Date.now()){return Boolean(s.registration_open&&s.status==='published'&&Date.parse(s.starts_at)>now&&Date.parse(s.ends_at)>now&&(!s.opens_at||Date.parse(s.opens_at)<=now)&&(!s.closes_at||Date.parse(s.closes_at)>now));}
export function sessionMarkup(s,title=''){
 const ended=Date.parse(s.ends_at)<Date.now(),notStarted=Date.parse(s.starts_at)>Date.now();
 const open=isSessionOpen(s);
 const label=s.status==='cancelled'?'已取消':ended?'活動已結束':open?'開放報名':'尚未開放';const free=Math.max(0,s.capacity-s.occupied);
 return `<div class="session"><div class="session-top"><span class="session-date">${esc(dateLabel(s.starts_at))}</span><span class="pill ${open?'':'orange'}">${label}</span></div><div class="session-meta"><span>◷ ${esc(time(s.starts_at))}–${esc(time(s.ends_at))}</span><span>⌖ ${esc(s.location)}</span><span>${feeBadge(s)} ${esc(s.fee)}</span></div><div class="session-actions">${open?`<button class="button join-button" data-id="${esc(s.id)}">${free?'我要報名':'登記候補'} ↗</button><span>剩餘 ${free} 位／共 ${s.capacity} 位</span>`:`<button class="button secondary" disabled>${label}</button><span>${s.capacity?`共 ${s.capacity} 位`:'名額待定'}</span>`}</div>${calendarMenu(s,title)}${s.supplies?`<p class="session-note">${esc(s.supplies)}</p>`:''}${!open&&!ended&&s.status!=='cancelled'?'<p class="session-note">地點、名額與費用確認後，將在這裡開放報名。</p>':''}</div>`;
}
// Empty until migration 0008 has numbered the events.
export const eventPath=e=>e.campaign_no?`/campaign/${e.campaign_no}`:'';
export function galleryMarkup(e){
 const photos=e.photos.filter(p=>p.id!==e.cover_photo_id);
 return photos.length?`<div class="gallery" aria-label="活動照片">${photos.map(p=>`<button class="photo-button" data-id="${esc(p.id)}" data-caption="${esc(p.caption)}" aria-label="放大${esc(p.caption||'活動照片')}"><img src="/media/${esc(p.id)}?thumb=1" alt="${esc(p.caption||'活動照片')}" loading="lazy"></button>`).join('')}</div>`:'';
}
export async function copyLink(path){
 const url=location.origin+path;try{await navigator.clipboard.writeText(url);toast('已複製活動連結，可以貼到 LINE 群組');}catch{window.prompt('請複製活動連結：',url);}
}
export function bindEvents(root,entryPoint){
 for(const b of root.querySelectorAll('.join-button'))b.addEventListener('click',()=>openForm(b.dataset.id,{},entryPoint));
 for(const b of root.querySelectorAll('.copy-link'))b.addEventListener('click',()=>copyLink(b.dataset.path));
 for(const b of root.querySelectorAll('.photo-button'))b.addEventListener('click',()=>{track('photo_view',{event_id:b.closest('[data-event-id]').dataset.eventId});let photo=document.querySelector('#large-photo');if(!photo){photo=document.createElement('img');photo.id='large-photo';document.querySelector('#photo-caption').before(photo);}photo.src='/media/'+b.dataset.id;photo.alt=b.dataset.caption||'活動照片';document.querySelector('#photo-caption').textContent=b.dataset.caption;document.querySelector('#photo-dialog').showModal();});
}
for(const b of document.querySelectorAll('.close-dialog'))b.addEventListener('click',()=>b.closest('dialog').close());
// Mobile header menu: residents get the site links; the admin entrance lives in the footer on phones.
const siteHeader=document.querySelector('.site-header'),navToggle=document.querySelector('.nav-toggle');
function setNavOpen(open){siteHeader.classList.toggle('is-open',open);navToggle.setAttribute('aria-expanded',String(open));}
navToggle.addEventListener('click',()=>setNavOpen(!siteHeader.classList.contains('is-open')));
document.querySelector('#site-nav').addEventListener('click',event=>{if(event.target.closest('a'))setNavOpen(false);});
document.addEventListener('pointerdown',event=>{if(siteHeader.classList.contains('is-open')&&!siteHeader.contains(event.target))setNavOpen(false);});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&siteHeader.classList.contains('is-open')){setNavOpen(false);navToggle.focus();}});
