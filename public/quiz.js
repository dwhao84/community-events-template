import "./site.js";
import {esc} from './shared.js';
// 現場問答（手機端）：用暱稱加入，跟著主持人的投影一題一題作答。玩家權杖只放在這支手機的 localStorage，以標頭送出。
const root=document.querySelector('#quiz-root');
const code=(location.pathname.split('/').filter(Boolean)[1]||'').toUpperCase();
const key='quiz-player:'+code,shapes=['▲','◆','●','■'],letters=['A','B','C','D'];
let token='';try{token=localStorage.getItem(key)||'';}catch{}
let state=null,drawn='',offset=0,sending=false,picked=null,timer=0;

async function call(path,body){
 const r=await fetch(path,{method:body?'POST':'GET',headers:{...(token?{'X-Quiz-Player':token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});
 let data;try{data=await r.json();}catch{data={error:'服務暫時無法處理，請稍後再試'};}
 if(!r.ok){const e=Error(data.error||'服務暫時無法處理');e.status=r.status;e.details=data.details;throw e;}return data;
}
const remaining=()=>state?.question?Math.max(0,Math.ceil((Date.parse(state.question.ends_at)-(Date.now()+offset))/1000)):0;
function codeForm(message=''){
 root.innerHTML=`<section class="quiz-card"><p class="eyebrow">LIVE QUIZ</p><h1>現場問答</h1>${message?`<p class="quiz-notice">${esc(message)}</p>`:''}<form id="code-form" class="quiz-form"><label for="quiz-code">輸入主持人螢幕上的 6 碼代碼</label><input id="quiz-code" name="code" inputmode="text" autocomplete="off" autocapitalize="characters" maxlength="6" required value="${esc(code)}"><button class="button">前往</button></form></section>`;
 root.querySelector('#code-form').onsubmit=e=>{e.preventDefault();const c=e.target.code.value.trim().toUpperCase();if(c)location.href='/quiz/'+encodeURIComponent(c);};
}
function joinForm(){
 root.innerHTML=`<section class="quiz-card"><p class="eyebrow">LIVE QUIZ · ${esc(code)}</p><h1>${esc(state.title)}</h1><p class="quiz-muted">已有 ${state.players} 人加入</p><form id="join-form" class="quiz-form"><label for="nickname">你的暱稱</label><input id="nickname" name="nickname" maxlength="12" autocomplete="nickname" required aria-describedby="nickname-help nickname-error"><p class="help" id="nickname-help">會顯示在排行榜上，請用暱稱，不要填真實姓名。</p><p class="error" id="nickname-error"></p><button class="button">加入問答</button></form></section>`;
 const f=root.querySelector('#join-form');f.nickname.focus();
 f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');b.disabled=true;
  try{const r=await call(`/api/quiz/${code}/join`,{nickname:f.nickname.value});token=r.token;try{localStorage.setItem(key,token);}catch{}drawn='';await refresh();}
  catch(err){f.querySelector('#nickname-error').textContent=err.details?.nickname||err.message;b.disabled=false;}};
}
const optionList=(q,mine,reveal)=>`<div class="quiz-options">${q.options.map((o,i)=>`<button type="button" class="quiz-option opt-${i}${mine===i?' is-mine':''}${reveal&&reveal.correct===i?' is-correct':''}${reveal&&reveal.correct!==i?' is-dim':''}" data-choice="${i}" ${mine!==undefined||reveal?'disabled':''}><span class="quiz-shape" aria-hidden="true">${shapes[i]}</span><span class="quiz-letter">${letters[i]}</span><span class="quiz-text">${esc(o)}</span>${reveal&&reveal.correct===i?'<span class="quiz-mark">正確答案</span>':''}</button>`).join('')}</div>`;
const board=list=>list?.length?`<ol class="quiz-board">${list.map(p=>`<li><span>${esc(p.nickname)}</span><strong>${p.score}</strong></li>`).join('')}</ol>`:'';
const meLine=s=>`<p class="quiz-me">${esc(s.me.nickname)} · 目前 ${s.me.score} 分 · 第 ${s.me.rank} 名</p>`;
function render(){
 const s=state,q=s.question,ans=s.me?.answer,mine=ans?ans.choice:picked??undefined;
 const view=`${s.phase}:${s.index}:${mine}:${s.me?.score}:${s.players}:${remaining()===0}`;if(view===drawn)return;drawn=view;
 const head=`<p class="eyebrow">${esc(s.title)}${s.total&&s.index>=0?` · 第 ${s.index+1}／${s.total} 題`:''}</p>`;
 if(s.phase==='lobby'){root.innerHTML=`<section class="quiz-card quiz-wait">${head}<h1>你已加入！</h1><p class="quiz-big">${esc(s.me.nickname)}</p><p class="quiz-muted">等主持人開始第一題…（已有 ${s.players} 人）</p></section>`;return;}
 if(s.phase==='question'){
  const late=remaining()===0&&mine===undefined;
  root.innerHTML=`<section class="quiz-card">${head}<div class="quiz-timer" role="timer"><span id="quiz-seconds">${remaining()}</span> 秒</div><h1 class="quiz-prompt">${esc(q.prompt)}</h1>${late?'<p class="quiz-notice">時間到了，等主持人公布答案。</p>':mine!==undefined?`<p class="quiz-notice">已送出 ${letters[mine]}，等待公布答案…</p>`:''}${optionList(q,mine)}<p class="error" id="quiz-error"></p></section>`;
  for(const b of root.querySelectorAll('.quiz-option:not([disabled])'))b.onclick=()=>answer(Number(b.dataset.choice));return;
 }
 if(s.phase==='reveal'&&q){
  const r=s.reveal,result=!ans?'<p class="quiz-result is-none">這題沒有作答</p>':ans.correct?`<p class="quiz-result is-right">✓ 答對了！＋${ans.points} 分</p>`:'<p class="quiz-result is-wrong">✗ 答錯了</p>';
  root.innerHTML=`<section class="quiz-card">${head}${result}<h1 class="quiz-prompt">${esc(q.prompt)}</h1>${optionList(q,ans?.choice,r)}${r.explanation?`<p class="quiz-explain">${esc(r.explanation)}</p>`:''}${meLine(s)}<h2 class="quiz-subhead">排行榜</h2>${board(s.leaderboard)}</section>`;return;
 }
 if(s.phase==='finished'){root.innerHTML=`<section class="quiz-card quiz-wait"><p class="eyebrow">${esc(s.title)}</p><h1>問答結束，謝謝參加！</h1><p class="quiz-big">第 ${s.me.rank} 名 · ${s.me.score} 分</p><h2 class="quiz-subhead">排行榜</h2>${board(s.leaderboard)}</section>`;return;}
 root.innerHTML=`<section class="quiz-card quiz-wait">${head}<p class="quiz-muted">等待主持人…</p></section>`;
}
async function answer(choice){
 if(sending)return;sending=true;picked=choice;drawn='';render();
 try{await call(`/api/quiz/${code}/answer`,{index:state.index,choice});}
 catch(e){picked=null;drawn='';await refresh();const el=root.querySelector('#quiz-error')||root.querySelector('.quiz-card');if(el){const p=document.createElement('p');p.className='quiz-notice';p.textContent=e.message;el.id==='quiz-error'?el.replaceChildren(e.message):el.append(p);}}
 finally{sending=false;}
}
async function refresh(){
 try{const s=await call(`/api/quiz/${code}`);offset=Date.parse(s.now)-Date.now();
  if(state&&(state.index!==s.index||state.phase!==s.phase))picked=null;state=s;
  // A reopened quiz forgets earlier players: join again.
  if(token&&!s.me){token='';try{localStorage.removeItem(key);}catch{}}
  if(!token){if(!root.querySelector('#join-form'))joinForm();return;}
  render();
 }catch(e){if(e.status===404){state=null;codeForm(e.message);clearTimeout(timer);timer=0;return;}}
}
function loop(){clearTimeout(timer);timer=setTimeout(async()=>{await refresh();if(timer)loop();},document.hidden?5000:1500);}
setInterval(()=>{const el=root.querySelector('#quiz-seconds');if(el&&state?.phase==='question'){const n=remaining();el.textContent=n;if(n===0)render();}},250);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&timer){refresh();loop();}});
if(!/^[A-Z0-9]{6}$/.test(code))codeForm();else{timer=1;await refresh();if(timer)loop();}
