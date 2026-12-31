// Registration dialog, shared by the home page and the single event page: both need #registration-dialog and #registration-content.
import {signaturePad} from './signature.js';
import {track,errorType} from './analytics.js';
import {esc,api,fieldMarkup,readAnswers,statusLabel,dateLabel,calendarMenu} from './shared.js';
import {time} from './event-view.js';
let namePad=null;
let registrationContext={},formStarted=false,submitting=false,formRequest=0;
const trackedSubmissions=new Set();
let activeSession,activeForm,submissionId,events=[],load=()=>{};
const dialog=document.querySelector('#registration-dialog'),content=document.querySelector('#registration-content');
// The events on this page (for titles), and how to refresh them after a registration.
export function useEvents(list,reload){events=list;load=reload;}
export async function openForm(id,previous={},entryPoint=registrationContext.entry_point||'activity_card') {
 if(submitting)return;const request=++formRequest;dropTurnstile();
 registrationContext={activity_session_id:id,event_id:events.find(e=>e.sessions.some(s=>s.id===id))?.id,entry_point:entryPoint};formStarted=false;
 if(!dialog.open)dialog.showModal();content.innerHTML='<p class="loading">載入報名表…</p>';
 try{const info=await api(`/api/sessions/${id}/form`);if(request!==formRequest)return;activeSession=id;activeForm=info;submissionId=crypto.randomUUID();
 const event=events.find(e=>e.sessions.some(s=>s.id===id));
 content.innerHTML=`<h2 id="registration-title">${esc(event.title)}</h2><p class="event-description">${esc(dateLabel(info.session.starts_at))} ${esc(time(info.session.starts_at))} · ${esc(info.session.location)}</p><form id="registration-form" novalidate><div id="form-errors" role="alert"></div>${info.form.fields.filter(f=>f.enabled).map(f=>f.id==='name'?`<div class="form-field handwritten-name"><label id="handwritten-name-label">請幫我填寫真實姓名${f.required?' <span class="required">*</span>':''}</label><p class="help" id="handwritten-name-help">請在手寫板上用手指或觸控筆寫下姓名。</p><canvas id="name-handwriting" class="name-handwriting-pad" width="800" height="280" aria-labelledby="handwritten-name-label" aria-describedby="handwritten-name-help"></canvas><div class="handwriting-actions"><button class="button secondary" type="button" id="undo-name">復原上一筆</button><button class="button secondary" type="button" id="clear-name">清除重寫</button></div><details id="typed-name-option" ${previous.name?'open':''}><summary>改用鍵盤輸入姓名</summary>${fieldMarkup({...f,label:'鍵盤輸入姓名',required:false},previous[f.id])}</details><p class="field-error error" data-error="handwritten_name" role="alert"></p></div>`:fieldMarkup(f,previous[f.id])).join('')}${info.form.participants?`<section class="participant-sheet" aria-labelledby="participant-sheet-title"><h3 id="participant-sheet-title">參加者簽到資料</h3><p class="help">依參加人數填寫每位參加者，資料會直接帶入活動簽到表。大人／小孩、性別與身分可留空。</p><div id="participant-rows"></div><p class="field-error error" data-error="participants" role="alert"></p></section>`:''}<div class="consent"><strong>個人資料使用說明</strong><p>${esc(info.privacy.summary)}</p><details><summary>閱讀完整說明</summary><p>${esc(info.privacy.body)}</p></details><label><input type="checkbox" name="privacy_consent" required>我已閱讀並同意個人資料使用說明。</label><label><input type="checkbox" name="participation_consent" required>${esc(info.privacy.statement)}</label></div><p class="fee-estimate" id="fee-estimate" aria-live="polite"></p><p class="help">名額依參加人數計算。收到報名不代表名額已確認，請以主辦方確認信為準。</p>${info.turnstile_site_key?'<div class="turnstile-field"><div id="turnstile-widget"></div><p class="field-error error" data-error="turnstile" role="alert"></p></div>':''}<button class="button" type="submit">送出報名 ↗</button></form>`;
 const form=document.querySelector('#registration-form');
 const pad=form.querySelector('#name-handwriting');namePad=pad?signaturePad(pad,previous.__name_signature||[]):null;
 if(pad){form.querySelector('#clear-name').onclick=()=>namePad.clear();form.querySelector('#undo-name').onclick=()=>namePad.undo();pad.addEventListener('pointerdown',()=>form.dispatchEvent(new Event('input',{bubbles:true})));}
 if(info.form.participants){const count=form.elements.participant_count,draw=()=>drawParticipants(form,info,Number(count?.value)||1);participantDraft=Array.isArray(previous.__participants)?previous.__participants:[];draw();count?.addEventListener('input',draw);}
 const estimate=()=>{form.querySelector('#fee-estimate').textContent=feeEstimate(info.session,Number(form.elements.participant_count?.value)||1);};estimate();form.elements.participant_count?.addEventListener('input',estimate);
 track('registration_open',registrationContext);
 const start=()=>{if(!formStarted){formStarted=true;track('registration_start',registrationContext);}};
 form.addEventListener('input',start);form.addEventListener('change',start);
 form.addEventListener('submit',submit);
 if(info.turnstile_site_key)mountTurnstile(form,info.turnstile_site_key,request);
 }catch(e){if(request!==formRequest)return;track('registration_error',{...registrationContext,error_type:errorType(e)});content.innerHTML=`<p class="error">${esc(e.message)}</p>`;}
}
// Payment is handled by the organizer (on site, transfer…); the site only shows the expected total.
function feeEstimate(s,people){
 if(s.fee_type==='free')return '本場次免費參加。';
 if(s.fee_type!=='paid'||!Number.isInteger(s.fee_amount))return s.fee&&s.fee!=='待定'?`費用：${s.fee}`:'';
 const n=Math.max(1,Math.floor(people)||1);return `應繳費用：${n} 人 × ${s.fee_amount.toLocaleString('zh-TW')} 元 = ${(n*s.fee_amount).toLocaleString('zh-TW')} 元${s.fee_note?`（${s.fee_note}）`:''}。繳費方式依主辦方說明，本網站不會收款。`;
}
// Mirrors the paper sign-in sheet: one block per seat with 姓名, 大／小 + 性別, 身分 and the session's fee.
let participantDraft=[];
function feeText(fee){const t=String(fee||'').trim(),amount=(t.match(/\d[\d,]*/)?.[0]||'').replaceAll(',','');return t==='免費'?'☑\uFE0E 免費':amount?`☑\uFE0E 繳費 ${amount} 元`:t||'依主辦方公告';}
function readParticipants(form){return [...form.querySelectorAll('.participant-row')].map(row=>{const v=k=>row.querySelector(`input[data-k="${k}"]:checked`)?.value||'';return {name:row.querySelector('input[data-k=name]').value.trim(),age_group:v('age_group'),gender:v('gender'),identity:v('identity')};});}
function drawParticipants(form,info,count){
 const box=form.querySelector('#participant-rows');if(!box)return;const max=info.form.participants.max,n=Math.max(1,Math.min(max,Math.floor(count)||1));
 const current=box.children.length?readParticipants(form):[];current.forEach((p,i)=>participantDraft[i]=p);
 const radios=(i,k,list,p)=>list.map(o=>`<label class="participant-choice"><input type="radio" name="participant-${i}-${k}" data-k="${k}" value="${esc(o)}" ${p[k]===o?'checked':''}><span>${esc(o)}</span></label>`).join('');
 box.innerHTML=Array.from({length:n},(_,i)=>{const p=participantDraft[i]||{};return `<fieldset class="participant-row"><legend>序號 ${i+1}</legend><div class="participant-grid"><label class="participant-label" for="participant-${i}-name">姓名${i?' <span class="required" aria-label="必填">*</span>':''}</label><div><input id="participant-${i}-name" data-k="name" maxlength="50" autocomplete="${i?'off':'name'}" placeholder="${i?'請填寫姓名':'可留空，使用上方報名人姓名'}" value="${esc(p.name||'')}"></div><span class="participant-label">大人／小孩</span><div class="participant-options" role="radiogroup" aria-label="序號 ${i+1} 大人或小孩">${radios(i,'age_group',info.form.participants.age_groups,p)}</div><span class="participant-label">性別</span><div class="participant-options" role="radiogroup" aria-label="序號 ${i+1} 性別">${radios(i,'gender',info.form.participants.genders,p)}</div><span class="participant-label">身分</span><div class="participant-options identity" role="radiogroup" aria-label="序號 ${i+1} 身分">${radios(i,'identity',info.form.participants.identities,p)}</div><span class="participant-label">活動收費情形</span><p class="participant-fee">${esc(feeText(info.session.fee))}</p></div></fieldset>`;}).join('')+(count>max?`<p class="help">參加人數超過 ${max} 位時，僅需填寫前 ${max} 位，其餘由工作人員現場登記。</p>`:'');
}
// Turnstile only when the server sends a site key: loaded on first use, one widget per rendered form.
let turnstileWidget=null,turnstileScript=null;
function loadTurnstile(){return turnstileScript??=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';s.async=true;s.onload=()=>window.turnstile?resolve(window.turnstile):reject(Error());s.onerror=()=>{turnstileScript=null;s.remove();reject(Error());};document.head.append(s);});}
function dropTurnstile(){if(turnstileWidget===null)return;try{window.turnstile.remove(turnstileWidget);}catch{}turnstileWidget=null;}
function resetTurnstile(){if(turnstileWidget===null)return;try{window.turnstile.reset(turnstileWidget);}catch{}}
function turnstileToken(){if(turnstileWidget===null)return '';try{return window.turnstile.getResponse(turnstileWidget)||'';}catch{return '';}}
async function mountTurnstile(form,sitekey,request){
 const box=form.querySelector('#turnstile-widget'),error=form.querySelector('[data-error=turnstile]');
 try{const ts=await loadTurnstile();if(request!==formRequest||!box.isConnected)return;dropTurnstile();
  turnstileWidget=ts.render(box,{sitekey,action:'register',language:'zh-tw',size:box.clientWidth<300?'compact':'normal',callback:()=>{error.textContent='';},'expired-callback':()=>{error.textContent='驗證已逾時，請重新完成驗證';},'error-callback':()=>{error.textContent='真人驗證發生問題，請重新整理頁面後再試';}});
 }catch{error.textContent='無法載入真人驗證，請確認網路連線，或暫停阻擋外部內容的外掛後重新整理';}
}
async function submit(event){
 event.preventDefault();if(submitting)return;submitting=true;const context={...registrationContext},currentSubmission=submissionId;const form=event.currentTarget,button=form.querySelector('button[type=submit]'),answers=readAnswers(form,activeForm.form.fields),nameSignature=namePad?.read()||[],participants=activeForm.form.participants?readParticipants(form):undefined;button.disabled=true;document.querySelector('#form-errors').innerHTML='';
 for(const el of form.querySelectorAll('.field-error'))el.textContent='';
 const turnstileTokenValue=turnstileToken();
 if(activeForm.turnstile_site_key&&!turnstileTokenValue){const message=turnstileWidget===null?'無法載入真人驗證，請確認網路連線後重新整理頁面':'請先完成送出按鈕上方的「確認您是真人」驗證';form.querySelector('[data-error=turnstile]').textContent=message;document.querySelector('#form-errors').innerHTML=`<p class="error form-error">${esc(message)}</p>`;form.querySelector('.turnstile-field').scrollIntoView({block:'center',behavior:'smooth'});button.disabled=false;submitting=false;return;}
 try{
 track('registration_submit',context);
 const result=await api(`/api/sessions/${activeSession}/registrations`,{method:'POST',body:{form_id:activeForm.form.id,submission_id:submissionId,answers,name_signature:nameSignature.length?nameSignature:null,participants,privacy_version:activeForm.privacy.version,privacy_consent:form.elements.privacy_consent.checked,participation_consent:form.elements.participation_consent.checked,turnstile_token:turnstileTokenValue||undefined}});dropTurnstile();
 if(!trackedSubmissions.has(currentSubmission)){trackedSubmissions.add(currentSubmission);track('registration_success',{...context,registration_status:result.status,participant_count:result.seats});}
 content.innerHTML=`<div class="success"><div class="success-mark" aria-hidden="true">✓</div><h2 id="registration-title">已收到您的報名</h2>${result.code?`<div class="success-code">${esc(result.code)}</div>`:''}<span class="pill">${esc(statusLabel(result.status))} · ${result.seats} 位</span><p class="session-note">${result.status==='waitlisted'?'目前剩餘名額不足，整筆報名已進入候補。主辦方遞補後會寄出確認通知。':'您的報名正在等待主辦方確認；收到報名不代表名額已確認。'}</p><p>${result.code?'請保存報名編號，並留意您的 Email。通知可能稍後寄出。':'報名編號與詳細資料會寄到您填寫的 Email，可能需要幾分鐘。如果這個 Email 先前已報名此場次，會以原本的報名為準，不會重複登記。'}</p>${result.status==='waitlisted'?'':calendarMenu(activeForm.session,events.find(e=>e.id===context.event_id)?.title||'')}<button class="button" id="done">完成</button></div>`;document.querySelector('#done').onclick=()=>dialog.close();load();
 }catch(e){
 track('registration_error',{...context,error_type:errorType(e)});
 // Tokens are single-use: any failed attempt needs a fresh one.
 resetTurnstile();
 document.querySelector('#form-errors').innerHTML=`<p class="error form-error">${esc(e.message)}</p>`;
 if(e.details?.reload){const b=document.createElement('button');b.type='button';b.className='button secondary';b.textContent='重新載入並保留相容答案';b.onclick=()=>openForm(activeSession,{...answers,__name_signature:nameSignature,__participants:participants});document.querySelector('#form-errors').append(b);}
 else for(const [id,message]of Object.entries(e.details||{})){const el=form.querySelector(`[data-error="${CSS.escape(id)}"]`);if(el)el.textContent=message;if(id==='name'){form.querySelector('[data-error=handwritten_name]').textContent=message;}}
 document.querySelector('#form-errors').scrollIntoView({block:'center',behavior:'smooth'});button.disabled=false;
 }finally{submitting=false;if(!dialog.open)window.dispatchEvent(new Event('analytics-reload-ready'));}
}

// Keep an open registration in memory; reload only after it can safely close.
window.addEventListener('analytics-before-reload',event=>{if(dialog.open||submitting)event.preventDefault();});
dialog.addEventListener('close',()=>{if(!submitting)dropTurnstile();if(!submitting)window.dispatchEvent(new Event('analytics-reload-ready'));});
