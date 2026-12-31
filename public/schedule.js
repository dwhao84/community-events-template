import {esc,dateLabel} from './shared.js';

const time=value=>new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value));

// Event card: lead = nearest session that is not cancelled (falls back to the first one), rest = other upcoming ones, past = ended.
export function splitSessions(sessions,now=Date.now()){
 const upcoming=sessions.filter(s=>Date.parse(s.ends_at)>=now),past=sessions.filter(s=>Date.parse(s.ends_at)<now),lead=upcoming.find(s=>s.status!=='cancelled')||upcoming[0];
 return {lead,rest:upcoming.filter(s=>s!==lead),past};
}

export function isSessionOpen(s,now=Date.now()){return Boolean(s.registration_open&&s.status==='published'&&Date.parse(s.starts_at)>now&&Date.parse(s.ends_at)>now&&(!s.opens_at||Date.parse(s.opens_at)<=now)&&(!s.closes_at||Date.parse(s.closes_at)>now));}

// Home page: events whose sessions have all ended go into the collapsed archive. Events without sessions yet stay in the main list.
export const isPastEvent=(event,now=Date.now())=>event.sessions.length>0&&event.sessions.every(s=>Date.parse(s.ends_at)<now);

// What a banner linked to this event shows: the session worth pointing at (one with seats, else one taking a waitlist, else the nearest), its status and the button label.
export function bannerStatus(event,now=Date.now()){
 if(event&&isPastEvent(event,now))return {session:null,status:'活動已結束',open:false,cta:'查看活動回顧'};
 const upcoming=(event?.sessions||[]).filter(s=>s.status==='published'&&Date.parse(s.ends_at)>=now).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
 const open=upcoming.filter(s=>isSessionOpen(s,now)),free=open.find(s=>s.capacity>s.occupied);
 if(free)return {session:free,status:'開放報名中',open:true,cta:'前往報名'};
 if(open.length)return {session:open[0],status:'名額已滿，可登記候補',open:false,cta:'登記候補'};
 return {session:upcoming[0]||null,status:'',open:false,cta:'查看活動詳情'};
}

export function sessionScheduleLabel(session){
 const start=Date.parse(session.starts_at),end=Date.parse(session.ends_at);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return '';
 const startDate=dateLabel(session.starts_at),endDate=dateLabel(session.ends_at);
 return `${startDate} ${time(session.starts_at)}–${startDate===endDate?'':endDate+' '}${time(session.ends_at)}${session.status==='cancelled'?'（已取消）':''}`;
}

// The API's session fields are the only source of dates; notes stay free-form.
export function eventNotesMarkup(event){
 const sessions=(event.sessions||[]).filter(session=>['published','cancelled'].includes(session.status)).slice().sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
 const schedules=sessions.map(sessionScheduleLabel).filter(Boolean);
 const schedule=schedules.length?`<p class="event-description"><strong>活動時間</strong><br>${schedules.map(esc).join('<br>')}</p>`:'';
 const notes=event.notes?`<p class="event-description">${esc(event.notes)}</p>`:'';
 return schedule||notes?`<details><summary>活動注意事項</summary>${schedule}${notes}</details>`:'';
}
