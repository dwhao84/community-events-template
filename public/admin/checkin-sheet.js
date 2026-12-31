import {api,esc} from '../shared.js';
import {siteConfig} from '../site.js';
let identities=['社區住戶','附近居民','其他'];
import {paintSignature} from './signature.js';

import {timeRange} from './signin-format.js';

// U+FE0E keeps iOS Safari from drawing the tick as a colour emoji.
const TICK='☑\uFE0E',MAX_PER_PAGE=5;
// The paper form has five 38mm slots per page. Sites may define up to 10 identities of 20 characters, which need taller slots (about 10 characters per line), so fewer fit.
function slotsPerPage(){const lines=identities.reduce((n,v)=>n+Math.ceil(([...v].length+1)/10),0);return Math.max(1,Math.min(MAX_PER_PAGE,Math.floor(MAX_PER_PAGE*38/Math.max(38,lines*7.1+4))));}
// Matches the paper form: free sessions tick 免費, a numeric fee ticks 繳費 with the amount, anything else (e.g. 待定) stays blank.
function feeCell(value,p={}){
 const text=String(value||'').trim(),explicit=p.fee_status!==undefined&&p.fee_status!==null,free=explicit?p.fee_status==='free':text==='免費',amount=explicit?(p.fee_status==='paid'?String(p.fee_amount):''):(free?'':(text.match(/\d[\d,]*/)?.[0]||'').replaceAll(',',''));
 return `<span class="choice">${free?TICK:'☐'}免費</span><span class="choice">${amount?TICK:'☐'}繳費 <span class="blank">${esc(amount)}</span> 元</span>`;
}
const person=(n,name,fee,p={})=>`<tbody><tr><td rowspan="2" class="num">${n}</td><td rowspan="2" class="name">${esc(name==='（手寫姓名）'&&p.signature_json?'':name)}${p.signature_json?'<canvas class="printed-signature" width="800" height="280" aria-label="手寫簽名"></canvas>':''}</td><td class="g">${p.age_group==='大'?TICK:''}大</td>${['男','女','其他'].map(v=>`<td class="g">${p.age_group==='大'&&p.gender===v?TICK:''}${v}</td>`).join('')}<td rowspan="2" class="identity">${identities.map(v=>`<span class="choice">${p.identity===v?TICK:'☐'}${esc(v)}</span>`).join('')}</td><td rowspan="2" class="fee">${feeCell(fee,p)}</td></tr><tr><td class="g">${p.age_group==='小'?TICK:''}小</td>${['男','女','其他'].map(v=>`<td class="g">${p.age_group==='小'&&p.gender===v?TICK:''}${v}</td>`).join('')}</tr></tbody>`;

async function start(){
 const c=await siteConfig();if(Array.isArray(c.identities)&&c.identities.length)identities=c.identities;
 const note=document.querySelector('#sheet-note'),sheet=document.querySelector('#sheet'),blank=document.querySelector('#blank-rows');
 const sid=decodeURIComponent(location.hash.slice(1));if(!sid){note.textContent='請從後台「現場報到」頁開啟簽到單。';return;}
 const fromRegistrations=new URLSearchParams(location.search).get('source')==='registrations';
 let data;try{data=await api(`/api/admin/${fromRegistrations?'registrations':'checkins'}/sheet?session_id=${encodeURIComponent(sid)}`);}catch(e){note.textContent=e.status===403?'需要「名單匯出」權限才能列印簽到單。':e.message;return;}
 const {session:s}=data;
 // Unnamed companion seats still get a row, but after the named ones so the printed list has no gaps mid-table.
 const filled=r=>!!(String(r.full_name||'').trim()||r.signature_json),rows=[...data.rows.filter(filled),...data.rows.filter(r=>!filled(r))],perPage=slotsPerPage();
 document.title=`${s.title} 簽到單`;
 // Paper activity codes are separate from the event/session IDs used by registrations.
 const activityCode=`#${s.event_id}`;
 const draw=()=>{
  const extra=Math.max(0,Math.min(50,Math.floor(Number(blank.value)||0)));
  // Every page is filled up with blank slots, like the paper form.
  const total=Math.max(1,Math.ceil((rows.length+extra)/perPage))*perPage;
  const people=Array.from({length:total},(_,i)=>i<rows.length?person(i+1,rows[i].full_name,rows[i].fee_snapshot,rows[i]):person(i+1,'',s.fee));
  const page=body=>`<section class="page"><h1>${esc(s.title)} – 簽到單 (${esc(activityCode)})</h1><p class="meta">時間：${esc(timeRange(s.starts_at,s.ends_at))}</p><p class="meta">地點：${esc(s.location||'')}</p><table><colgroup><col class="c-num"><col class="c-name"><col class="c-age"><col span="3" class="c-gender"><col class="c-identity"><col class="c-fee"></colgroup><thead><tr><th>序號</th><th>姓名</th><th colspan="4">性別</th><th>身分</th><th>活動收費情形</th></tr></thead>${body}</table></section>`;
  sheet.innerHTML=Array.from({length:total/perPage},(_,i)=>page(people.slice(i*perPage,(i+1)*perPage).join(''))).join('');
  let canvasIndex=0;for(const r of rows)if(r.signature_json)paintSignature(sheet.querySelectorAll('.printed-signature')[canvasIndex++],JSON.parse(r.signature_json));
  note.textContent=fromRegistrations?(rows.length?`已依 ${data.registrations} 筆報名（待確認＋已確認）帶入 ${rows.length} 位參加者；此為報名名單，不代表實際出席。`:'此場次尚無待確認或已確認的報名，可加入空白列供現場手寫。'):rows.length?`已帶入 ${rows.length} 位已填姓名的到場者。`:'尚無已填姓名的報到紀錄，可加入空白列供現場手寫。';
 };
 // Narrow screens show the whole A4 page scaled down; print styles drop the scale.
 const fit=()=>{const box=sheet.parentElement,k=Math.min(1,box.clientWidth/sheet.offsetWidth);box.style.setProperty('--fit',k);box.style.setProperty('--fit-height',`${Math.ceil(sheet.offsetHeight*k)}px`);};
 if(globalThis.ResizeObserver){const seen=new ResizeObserver(fit);seen.observe(sheet);seen.observe(sheet.parentElement);}
 blank.oninput=draw;document.querySelector('#print-sheet').onclick=()=>print();draw();
}
start();
