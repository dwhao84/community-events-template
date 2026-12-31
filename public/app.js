import "./site.js";
import {eventNotesMarkup,splitSessions,isSessionOpen,isPastEvent,bannerStatus} from './schedule.js';
import {initAnalytics,track,observeContent} from './analytics.js';
initAnalytics();
import {esc,api,toast,dateLabel} from './shared.js';
import {openForm,useEvents} from './registration.js';
import {time,sessionMarkup,galleryMarkup,bindEvents,eventPath} from './event-view.js';
let data,publicDataState='loading';
const hero=document.querySelector('.campaign-hero'),heroBox=document.querySelector('#hero-slides'),heroDotsBox=document.querySelector('.hero-dots'),heroControls=document.querySelector('.hero-carousel-controls'),heroToggle=document.querySelector('.hero-play-toggle'),heroAnnouncement=document.querySelector('.hero-announcement'),reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
let heroSlides=[...heroBox.children],heroDots=[],heroIndex=0,heroTimer,userPaused=reducedMotion.matches,heroPointerX;
function updateHeroToggle(){heroToggle.setAttribute('aria-pressed',String(userPaused));heroToggle.firstElementChild.textContent=userPaused?'▶':'Ⅱ';heroToggle.lastElementChild.textContent=userPaused?'播放輪播':'暫停輪播';}
function scheduleHero(){clearTimeout(heroTimer);if(heroSlides.length>1&&!userPaused&&!reducedMotion.matches&&!document.hidden)heroTimer=setTimeout(()=>showHero(heroIndex+1),7000);}
function showHero(index,announce=false){if(!heroSlides.length)return;heroIndex=(index+heroSlides.length)%heroSlides.length;heroSlides.forEach((slide,i)=>{const active=i===heroIndex;slide.classList.toggle('is-active',active);slide.setAttribute('aria-hidden',String(!active));slide.inert=!active;});heroDots.forEach((dot,i)=>{const active=i===heroIndex;dot.classList.toggle('is-active',active);dot.setAttribute('aria-current',String(active));});if(announce)heroAnnouncement.textContent=`已顯示${heroSlides[heroIndex].dataset.heroTitle}`;scheduleHero();}
function selectHero(index){if(heroSlides.length>1)showHero(index,true);}
document.querySelector('.hero-prev').addEventListener('click',()=>selectHero(heroIndex-1));document.querySelector('.hero-next').addEventListener('click',()=>selectHero(heroIndex+1));heroDotsBox.addEventListener('click',event=>{const dot=event.target.closest('[data-hero-target]');if(dot)selectHero(Number(dot.dataset.heroTarget));});
heroToggle.addEventListener('click',()=>{userPaused=!userPaused;updateHeroToggle();scheduleHero();heroAnnouncement.textContent=userPaused?'主視覺輪播已暫停':'主視覺輪播已播放';});
hero.addEventListener('keydown',event=>{if(event.key==='ArrowLeft'){event.preventDefault();selectHero(heroIndex-1);}if(event.key==='ArrowRight'){event.preventDefault();selectHero(heroIndex+1);}});
hero.addEventListener('pointerdown',event=>{if(event.pointerType!=='mouse')heroPointerX=event.clientX;});hero.addEventListener('pointerup',event=>{if(heroPointerX===undefined)return;const distance=event.clientX-heroPointerX;heroPointerX=undefined;if(Math.abs(distance)>50)selectHero(heroIndex+(distance<0?1:-1));});hero.addEventListener('pointercancel',()=>{heroPointerX=undefined;});
document.addEventListener('visibilitychange',scheduleHero);reducedMotion.addEventListener?.('change',event=>{userPaused=event.matches;updateHeroToggle();scheduleHero();});updateHeroToggle();showHero(0);
// Banners come from the admin "首頁 Banner" page; without any, the neutral text hero above stays.
// Images keep their natural ratio (posters often carry text), so width/height only reserve space.
let bannersRendered=false;
function renderBanners(banners){
 if(bannersRendered||!Array.isArray(banners)||!banners.length)return;bannersRendered=true;
 heroBox.innerHTML=banners.map((b,i)=>{const href=b.event_id?`#event-${b.event_id}`:b.link_url||'#activities',external=/^https:/.test(href),label=b.title||b.alt;
  return `<div class="hero-slide banner-slide" data-hero-slide="${i}" data-hero-title="${esc(label)}"><div class="banner-media"><img${b.height>b.width*1.05?' class="is-portrait"':''} src="/media/${esc(b.image_id)}" alt="${esc(b.alt)}" ${b.width&&b.height?`width="${b.width}" height="${b.height}"`:''} ${i?'loading="lazy"':''} decoding="async"></div>${b.title||b.subtitle||b.event_id?`<div class="ai-hero-footer"${b.event_id?` data-featured-event="${esc(b.event_id)}"`:''}${b.title?' data-fixed-title':''}${b.subtitle?' data-fixed-subtitle':''}><div><strong>${esc(b.title)}</strong><span class="banner-schedule">${esc(b.subtitle)}</span>${b.event_id?'<span class="pill banner-status" hidden></span>':''}</div><a class="button" href="${esc(href)}"${external?' target="_blank" rel="noopener noreferrer"':''}>${b.event_id?'<span class="banner-cta">查看活動詳情</span>':'了解更多'} <span aria-hidden="true">${external?'↗':'↓'}</span></a></div>`:''}</div>`;}).join('');
 heroSlides=[...heroBox.children];
 heroDotsBox.innerHTML=banners.map((b,i)=>`<button class="hero-dot" type="button" data-hero-target="${i}" aria-label="顯示${esc(b.title||b.alt)}" aria-current="false"></button>`).join('');heroDots=[...heroDotsBox.children];
 heroControls.hidden=banners.length<2;heroIndex=0;showHero(0);
}
const mascot=document.querySelector('.community-mascot'),mascotToggle=document.querySelector('#mascot-toggle'),mascotPanel=document.querySelector('#mascot-panel'),mascotRegister=document.querySelector('#mascot-register'),mascotRegisterNote=document.querySelector('#mascot-register-note');
function setMascotOpen(open){if(open)track('mascot_open');mascotPanel.hidden=!open;mascotToggle.setAttribute('aria-expanded',String(open));mascot.classList.toggle('is-open',open);if(open)mascotPanel.querySelector('.mascot-close').focus();}
function firstOpenSession(){for(const event of data?.events||[]){const session=event.sessions.find(s=>isSessionOpen(s));if(session)return session;}}
function updateMascotRegistration(state){publicDataState=state;const session=state==='ready'&&firstOpenSession();mascotRegister.disabled=state==='loading';mascotRegister.setAttribute('aria-busy',String(state==='loading'));mascotRegisterNote.textContent=state==='loading'?'正在載入活動…':state==='error'?'活動資料暫時無法載入':session?'直接開啟活動表單':'查看目前活動狀態';}
function scrollToElement(selector){document.querySelector(selector)?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});}
mascotToggle.addEventListener('click',()=>setMascotOpen(mascotPanel.hidden));
mascotPanel.querySelector('.mascot-close').addEventListener('click',()=>{setMascotOpen(false);mascotToggle.focus();});
mascotRegister.addEventListener('click',()=>{track('mascot_action',{action:'register'});const session=publicDataState==='ready'&&firstOpenSession();setMascotOpen(false);if(session){openForm(session.id,{},'mascot');return;}mascotToggle.focus({preventScroll:true});scrollToElement('#activities');toast(publicDataState==='error'?'活動資料暫時無法載入，請稍後再試。':'目前沒有開放報名的場次。');});
document.querySelector('#mascot-top').addEventListener('click',()=>{track('mascot_action',{action:'top'});setMascotOpen(false);mascotToggle.focus({preventScroll:true});window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});});
for(const link of mascotPanel.querySelectorAll('.mascot-link'))link.addEventListener('click',()=>setMascotOpen(false));
document.addEventListener('pointerdown',event=>{if(!mascotPanel.hidden&&!mascot.contains(event.target))setMascotOpen(false);});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!mascotPanel.hidden){setMascotOpen(false);mascotToggle.focus();}});
// Keep the mascot off the hero so it never covers the carousel controls or CTA; it arrives once the visitor scrolls on.
const mascotHero=document.querySelector('.campaign-hero');let mascotFrame=0;
function placeMascot(){mascotFrame=0;mascot.classList.toggle('is-away',Boolean(mascotHero)&&mascotPanel.hidden&&mascotHero.getBoundingClientRect().bottom>innerHeight-110);}
function queueMascot(){if(!mascotFrame)mascotFrame=requestAnimationFrame(placeMascot);}
addEventListener('scroll',queueMascot,{passive:true});addEventListener('resize',queueMascot);placeMascot();
function syncFeaturedActivity(events){
 for(const footer of document.querySelectorAll('[data-featured-event]')){
  const event=events.find(event=>event.id===footer.dataset.featuredEvent);
  const {session,status,open,cta}=bannerStatus(event);
  const pill=footer.querySelector('.banner-status');pill.textContent=status;pill.hidden=!status;pill.classList.toggle('orange',!open);
  footer.querySelector('.banner-cta').textContent=cta;
  if(event&&!('fixedTitle' in footer.dataset))footer.querySelector('strong').textContent=event.title;
  if('fixedSubtitle' in footer.dataset)continue;
  footer.querySelector('.banner-schedule').textContent=session?`${dateLabel(session.starts_at)} ${time(session.starts_at)}–${time(session.ends_at)}${event.notes?.includes('日期與時間暫定')?'（暫定）':''}${session.fee&&session.fee!=='待定'?' · '+session.fee:''}`:event&&isPastEvent(event)?'':'場次資訊請見活動列表';
 }
}
function eventCard(e){
  const {lead,rest,past}=splitSessions(e.sessions);
  const sessions=`${[lead].map(s=>s&&sessionMarkup(s,e.title)).join('')}${rest.length?`<details><summary>更多場次（${rest.length}）</summary>${rest.map(s=>sessionMarkup(s,e.title)).join('')}</details>`:''}${past.length?`<details><summary>過往場次（${past.length}）</summary>${past.map(s=>sessionMarkup(s,e.title)).join('')}</details>`:''}${!e.sessions.length?'<p>場次準備中，敬請期待。</p>':''}`;
  const path=eventPath(e),share=path?`<div class="event-share"><a class="share-link" href="${esc(path)}">活動頁面 →</a><button class="share-link copy-link" type="button" data-path="${esc(path)}">複製分享連結</button></div>`:'';
  return `<article id="event-${esc(e.id)}" data-event-id="${esc(e.id)}" class="event-card${e.cover_photo_id?' has-cover':''}"><div class="event-visual">${e.cover_photo_id?`${path?`<a class="cover-link" href="${esc(path)}" aria-label="查看「${esc(e.title)}」活動頁面">`:''}<img src="/media/${esc(e.cover_photo_id)}" alt="${esc(e.title)}" loading="lazy" decoding="async">${path?'</a>':''}`:'<div class="shield" aria-hidden="true">✓</div><strong>一起參與<br>社區活動</strong><span>LEARN · CONNECT · PARTICIPATE</span>'}</div><div class="event-body"><div class="event-intro"><span class="pill">社區活動</span><h3>${esc(e.title)}</h3><p class="event-description">${esc(e.description)}</p>${eventNotesMarkup(e)}${e.contact?`<p class="session-note">主辦方聯絡：${esc(e.contact)}</p>`:''}${share}${galleryMarkup(e)}</div><div class="event-sessions">${sessions}</div></div></article>`;
}
// Short cards with a link to the event page. They keep id="event-..." so older links still land here.
function archiveMarkup(events,open){
 if(!events.length)return '';
 return `<details class="past-events"${open?' open':''}><summary>過往活動（${events.length}）</summary><div class="past-events-grid">${events.map(e=>{const path=eventPath(e)||`/campaign/${encodeURIComponent(e.id)}`,last=e.sessions.at(-1);
  return `<article id="event-${esc(e.id)}" class="past-event">${e.cover_photo_id?`<img src="/media/${esc(e.cover_photo_id)}?thumb=1" alt="" loading="lazy" decoding="async">`:''}<div class="past-event-body"><p class="past-event-date">${esc(dateLabel(last.starts_at))}</p><h3>${esc(e.title)}</h3><a class="share-link" href="${esc(path)}" aria-label="查看「${esc(e.title)}」活動回顧">查看活動回顧 →</a></div></article>`;}).join('')}</div></details>`;
}
// "#event-..." links (banners, older calendar files): open whatever is collapsed around the event, or around its only sign-up button.
function revealEvent(hash,scroll){
 let id='';try{id=decodeURIComponent(hash.slice(1));}catch{return;}
 const card=id.startsWith('event-')&&document.getElementById(id);if(!card)return;
 const archive=card.closest('details');if(archive)archive.open=true;
 const joins=[...card.querySelectorAll('.join-button')];if(joins.length&&joins.every(b=>b.closest('details')))joins[0].closest('details').open=true;
 if(scroll)card.scrollIntoView({block:'start',behavior:'instant'});
}
document.addEventListener('click',event=>{const link=event.target.closest?.('a[href^="#event-"]');if(link)revealEvent(link.getAttribute('href'));});
addEventListener('hashchange',()=>revealEvent(location.hash,true));
let hashHandled=false;
async function load(){
 updateMascotRegistration('loading');
 try{data=await api('/api/public');useEvents(data.events,load);updateMascotRegistration('ready');renderBanners(data.banners);syncFeaturedActivity(data.events);
 const box=document.querySelector('#events'),wasOpen=box.querySelector('.past-events')?.open,past=data.events.filter(e=>isPastEvent(e)),active=data.events.filter(e=>!isPastEvent(e));
 box.innerHTML=(active.length?active.map(eventCard).join(''):`<p class="empty">${past.length?'近期活動準備中':'活動準備中'}，歡迎稍後回來看看。</p>`)+archiveMarkup(past,wasOpen??!active.length);
 bindEvents(document.querySelector('#events'),'activity_card');
 observeContent();
 // Events arrive after the browser has already looked for the link target.
 if(!hashHandled){hashHandled=true;revealEvent(location.hash,true);}
 }catch(e){updateMascotRegistration('error');document.querySelector('#events').innerHTML=`<p class="error">${esc(e.message)}</p><button class="button secondary" id="reload">重新載入</button>`;document.querySelector('#reload').onclick=load;}
}
load();
