import {api,esc,toast} from '../shared.js';
// 現場問答（後台）：出題、開放、主持投影。投影畫面每秒更新；手機端在 /quiz/:code。
const statusText={draft:'草稿',open:'進行中',closed:'已關閉'},shapes=['▲','◆','●','■'],letters=['A','B','C','D'];
const blank=()=>({prompt:'',options:['','','',''],correct:0,explanation:''});
export async function quizPage(content,ctx){
 let stop=()=>{};
 async function list(){
  stop();const quizzes=await api('/api/admin/quizzes');
  content.innerHTML=`<div class="notice">活動現場用投影機開「主持」畫面，參加者用手機掃 QR Code 或輸入代碼，以暱稱加入作答，不收集個資。答對越快分數越高。</div><div class="toolbar"><span>${quizzes.length} 個問答</span><button class="button" id="new-quiz">＋ 新增問答</button></div>${quizzes.length?quizzes.map(q=>`<section class="panel quiz-row"><div><span class="pill${q.status==='open'?' orange':''}">${statusText[q.status]}</span><h2 class="card-title">${esc(q.title)}</h2><p class="cell-sub">代碼 ${esc(q.code)} · ${q.questions} 題 · 每題 ${q.seconds} 秒${q.players?` · 上次 ${q.players} 人參加`:''}</p></div><div class="event-actions"><button class="button" data-host="${esc(q.id)}">主持</button><button class="button secondary" data-edit="${esc(q.id)}" ${q.status==='open'?'disabled title="進行中不能修改"':''}>編輯</button><button class="button danger" data-remove="${esc(q.id)}" ${q.status==='open'?'disabled':''}>刪除</button></div></section>`).join(''):'<p class="empty">還沒有問答。按「新增問答」出幾題選擇題吧。</p>'}`;
  content.querySelector('#new-quiz').onclick=()=>edit();
  for(const b of content.querySelectorAll('[data-host]'))b.onclick=()=>hostView(b.dataset.host);
  for(const b of content.querySelectorAll('[data-edit]'))b.onclick=async()=>{const d=await api(`/api/admin/quizzes/${b.dataset.edit}`);edit(d,quizzes.find(q=>q.id===b.dataset.edit));};
  for(const b of content.querySelectorAll('[data-remove]'))b.onclick=async()=>{const q=quizzes.find(x=>x.id===b.dataset.remove);if(!await ctx.confirmAction({title:'刪除這個問答？',action:'刪除問答',danger:true,body:`<p>將刪除「${esc(q.title)}」的題目與作答紀錄，<strong>無法復原</strong>。</p>`}))return;try{await api(`/api/admin/quizzes/${q.id}/delete`,{method:'POST',body:{}});toast('問答已刪除');await list();}catch(e){toast(e.message);}};
 }
 function edit(data,row){
  const quiz=data?.quiz||{title:'',seconds:20};let qs=data?data.questions.map(q=>({...q,options:[...q.options,'','',''].slice(0,4)})):[blank()];
  const read=()=>{const f=ctx.dialog.querySelector('#quiz-form');qs=[...f.querySelectorAll('.quiz-q')].map(el=>({prompt:el.querySelector('[name=prompt]').value,options:[...el.querySelectorAll('[name=option]')].map(i=>i.value),correct:Number(el.querySelector('[name^=correct]:checked')?.value??-1),explanation:el.querySelector('[name=explanation]').value}));return f;};
  const draw=()=>{
   ctx.openEditor(data?'編輯問答':'新增問答',`<form id="quiz-form"><div class="form-grid"><div class="form-field wide"><label for="quiz-title">問答名稱</label><input id="quiz-title" name="title" maxlength="80" required value="${esc(quiz.title)}" placeholder="例如：防詐小測驗"></div><div class="form-field"><label for="quiz-seconds">每題作答秒數</label><input id="quiz-seconds" name="seconds" type="number" min="5" max="120" required value="${quiz.seconds}"></div></div>
   <div id="quiz-questions">${qs.map((q,i)=>`<fieldset class="quiz-q panel"><legend>第 ${i+1} 題</legend><div class="form-field"><label>題目</label><textarea name="prompt" maxlength="200" rows="2" required>${esc(q.prompt)}</textarea></div><p class="help">選項至少填 2 個，空白的選項不會出現；點選圓圈標示正確答案。</p>${q.options.map((o,j)=>`<div class="quiz-opt-row"><label class="quiz-correct"><input type="radio" name="correct-${i}" value="${j}" ${q.correct===j?'checked':''} aria-label="選項 ${letters[j]} 是正確答案"><span class="quiz-chip opt-${j}">${shapes[j]} ${letters[j]}</span></label><input name="option" maxlength="60" value="${esc(o)}" placeholder="選項 ${letters[j]}${j>1?'（可留空）':''}" aria-label="選項 ${letters[j]}"></div>`).join('')}<div class="form-field"><label>解說（選填，公布答案時顯示）</label><input name="explanation" maxlength="300" value="${esc(q.explanation)}"></div><p class="field-error error" data-error="q${i}"></p><div class="field-controls">${i?`<button type="button" class="button secondary" data-up="${i}">上移</button>`:''}${qs.length>1?`<button type="button" class="button danger" data-del="${i}">刪除這題</button>`:''}</div></fieldset>`).join('')}</div>
   <button type="button" class="button secondary" id="add-q" ${qs.length>=50?'disabled':''}>＋ 新增題目</button><p class="error" id="quiz-error"></p><div class="editor-actions"><button class="button">儲存</button></div></form>`);
   const f=ctx.dialog.querySelector('#quiz-form');
   f.querySelector('#add-q').onclick=()=>{read();qs.push(blank());draw();ctx.dialog.querySelector('.quiz-q:last-of-type textarea').focus();};
   for(const b of f.querySelectorAll('[data-up]'))b.onclick=()=>{read();const i=Number(b.dataset.up);[qs[i-1],qs[i]]=[qs[i],qs[i-1]];draw();};
   for(const b of f.querySelectorAll('[data-del]'))b.onclick=()=>{read();qs.splice(Number(b.dataset.del),1);draw();};
   f.onsubmit=async ev=>{ev.preventDefault();read();quiz.title=f.title.value;quiz.seconds=Number(f.seconds.value);
    // Blank options are dropped; the correct answer follows its option.
    const questions=qs.map(q=>{const keep=q.options.map((o,j)=>({o:o.trim(),j})).filter(x=>x.o);return {prompt:q.prompt,options:keep.map(x=>x.o),correct:keep.findIndex(x=>x.j===q.correct),explanation:q.explanation};});
    for(const el of f.querySelectorAll('[data-error]'))el.textContent='';
    if(row?.players&&!await ctx.confirmAction({title:'儲存並清除上次的成績？',action:'儲存',body:'<p>修改題目會清除上次的作答紀錄與排行榜。</p>'}))return;
    await ctx.busy(f.querySelector('.editor-actions .button'),async()=>{try{await api(`/api/admin/quizzes/${data?quiz.id:''}`,{method:data?'PUT':'POST',body:{title:quiz.title,seconds:quiz.seconds,questions}});ctx.dialog.close();toast('問答已儲存');await list();}
     catch(e){ctx.dialog.querySelector('#quiz-error').textContent=e.message;for(const [k,v] of Object.entries(e.details||{})){const el=ctx.dialog.querySelector(`[data-error="${k}"]`);if(el)el.textContent=v;}}});};
  };draw();
 }
 async function hostView(id){
  stop();let data,drawn='',offset=0,qr='',alive=true,acting=false;
  content.innerHTML=`<div class="toolbar"><button class="button secondary" id="quiz-back">← 回到問答列表</button><div class="toolbar-actions"><button class="button secondary" id="quiz-full">全螢幕投影</button></div></div><section class="quiz-stage" id="quiz-stage" tabindex="-1"><p class="loading">載入中…</p></section><div class="quiz-host-foot" id="quiz-foot"></div>`;
  const stage=content.querySelector('#quiz-stage'),foot=content.querySelector('#quiz-foot');
  content.querySelector('#quiz-back').onclick=list;
  content.querySelector('#quiz-full').onclick=()=>document.fullscreenElement?document.exitFullscreen():stage.requestFullscreen?.().catch(()=>toast('這個瀏覽器不支援全螢幕'));
  const left=()=>data?.state.question?Math.max(0,Math.ceil((Date.parse(data.state.question.ends_at)-(Date.now()+offset))/1000)):0;
  const act=async(action,confirm)=>{if(acting)return;if(confirm&&!await ctx.confirmAction(confirm))return;acting=true;try{await api(`/api/admin/quizzes/${id}/control`,{method:'POST',body:{action}});await tick();}catch(e){toast(e.message);await tick();}finally{acting=false;}};
  const closeConfirm={title:'關閉問答？',action:'關閉問答',body:'<p>手機將無法再看到這個問答。成績會保留到下次開放或修改題目為止。</p>'};
  const board=(list,n)=>list?.length?`<ol class="quiz-host-board">${list.slice(0,n).map(p=>`<li><span>${esc(p.nickname)}</span><strong>${p.score}</strong></li>`).join('')}</ol>`:'<p class="quiz-host-muted">還沒有人得分</p>';
  function render(){
   const {quiz,state:s,join_url}=data,q=s.question,closed=quiz.status!=='open';
   const view=closed?`closed:${quiz.status}`:`${s.phase}:${s.index}:${s.players}:${s.answered}:${s.phase==='question'&&left()===0}`;if(view===drawn)return;drawn=view;
   const head=`<p class="quiz-host-title">${esc(quiz.title)}${s.index>=0&&!closed&&s.phase!=='finished'?` · 第 ${s.index+1}／${s.total} 題`:''}</p>`;
   let buttons='';
   if(closed){stage.innerHTML=`${head}<h2 class="quiz-host-big">${quiz.status==='draft'?'準備好就開放問答':'問答已關閉'}</h2><p class="quiz-host-muted">開放後，參加者可以掃 QR Code 加入。${quiz.status==='closed'?'重新開放會清除上次的成績。':''}</p>`;buttons=`<button class="button" data-act="open">開放問答（讓手機加入）</button>`;}
   else if(s.phase==='lobby'){stage.innerHTML=`${head}<div class="quiz-join"><img class="quiz-qr" alt="加入問答的 QR Code" src="${qr}" width="320" height="320"><div><p class="quiz-host-muted">用手機掃描 QR Code，或打開</p><p class="quiz-join-url">${esc(join_url.replace(/^https?:\/\//,''))}</p><p class="quiz-host-muted">代碼</p><p class="quiz-code">${esc(quiz.code)}</p><p class="quiz-host-count"><strong>${s.players}</strong> 人已加入</p></div></div>`;buttons=s.players?'<button class="button" data-act="next">開始第一題</button>':'<p class="quiz-host-muted quiz-host-hint">第一位參加者加入後，就可以開始第一題。</p>';}
   else if(s.phase==='question'||s.phase==='reveal'){
    const reveal=s.phase==='reveal',max=Math.max(1,...(s.counts||[1]));
    stage.innerHTML=`${head}${reveal?'':`<div class="quiz-host-timer" role="timer"><span id="host-seconds">${left()}</span></div>`}<h2 class="quiz-host-prompt">${esc(q.prompt)}</h2><div class="quiz-host-options">${q.options.map((o,i)=>`<div class="quiz-host-option opt-${i}${reveal&&i===s.correct?' is-correct':''}${reveal&&i!==s.correct?' is-dim':''}"><span>${shapes[i]} ${letters[i]}</span><strong>${esc(o)}</strong>${reveal?`<em>${s.counts[i]} 人${i===s.correct?' ✓':''}</em><i class="quiz-bar" data-pct="${Math.round(s.counts[i]/max*100)}"></i>`:''}</div>`).join('')}</div>${reveal?`${s.reveal?.explanation?`<p class="quiz-host-explain">${esc(s.reveal.explanation)}</p>`:''}<h3 class="quiz-host-sub">排行榜</h3>${board(s.leaderboard,5)}`:`<p class="quiz-host-count"><strong>${s.answered}</strong>／${s.players} 人已作答</p>`}`;
    for(const bar of stage.querySelectorAll('.quiz-bar'))bar.style.width=bar.dataset.pct+'%';
    buttons=reveal?`<button class="button" data-act="next">${s.index+1<s.total?'下一題':'看最後排名'}</button>`:`<button class="button" data-act="reveal">公布答案</button>`;
   }
   else{stage.innerHTML=`${head}<h2 class="quiz-host-big">最後排名</h2>${board(s.leaderboard,10)}`;}
   foot.innerHTML=`${buttons}${!closed&&['question','reveal'].includes(s.phase)?'<button class="button secondary" data-act="finish">提早結束</button>':''}${!closed?'<button class="button danger" data-act="close">關閉問答</button>':''}`;
   for(const b of foot.querySelectorAll('[data-act]'))b.onclick=()=>act(b.dataset.act,b.dataset.act==='close'?closeConfirm:b.dataset.act==='finish'?{title:'提早結束？',action:'結束並看排名',body:'<p>剩下的題目不會出現。</p>'}:b.dataset.act==='open'&&data.quiz.status==='closed'?{title:'重新開放？',action:'開放問答',body:'<p>會清除上次的成績與排行榜。</p>'}:null);
  }
  async function tick(){try{data=await api(`/api/admin/quizzes/${id}`);offset=Date.parse(data.state.now)-Date.now();if(!qr&&data.quiz.status==='open'){const r=await api(`/api/admin/quizzes/${id}/qr`);qr=URL.createObjectURL(await r.blob());drawn='';}if(alive)render();}catch(e){if(alive)toast(e.message);}}
  await tick();
  const poll=setInterval(()=>{if(!acting)tick();},1000),count=setInterval(()=>{const el=content.querySelector('#host-seconds');if(el){el.textContent=left();if(left()===0)render();}},250);
  stop=()=>{alive=false;clearInterval(poll);clearInterval(count);if(qr)URL.revokeObjectURL(qr);stop=()=>{};};
 }
 await list();
 return ()=>stop();
}
