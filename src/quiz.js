// Live quiz (現場問答): the organizer runs questions on a projector; anyone with the link or QR code answers on a phone.
// Players give only a nickname. The phone keeps a random token; the database keeps its hash. Scores never include personal data.
import {fail,stmt,one,all,uid,nowISO,audit,auditIfChanged,hash,rateLimit,text} from './lib.js';
import {randomToken} from './runtime.js';
import {qrPng} from './qr.js';
const GRACE=1500,codeChars='ACDEFGHJKMNPQRTUVWXY346789';
export const quizCode=()=>[...crypto.getRandomValues(new Uint8Array(6))].map(x=>codeChars[x%codeChars.length]).join('');
const deadline=q=>Date.parse(q.phase_at)+q.seconds*1000;
// A question whose time is up reads as revealed without waiting for the host (a little grace for slow phones).
export const effectivePhase=(q,now=Date.now())=>q.phase==='question'&&now>deadline(q)+GRACE?'reveal':q.phase;
// Correct answers earn 500–1000 points: faster is more.
export const answerPoints=(q,now)=>Math.round(500+500*Math.max(0,Math.min(1,(deadline(q)-now)/(q.seconds*1000))));
// Phones poll every second or two: share players, answers and questions per quiz for one second within an isolate.
const caches=new WeakMap();
const cacheFor=db=>{let c=caches.get(db);if(!c){c=new Map();caches.set(db,c);}return c;};
const forget=(db,id)=>cacheFor(db).delete(id);
async function board(db,q){
 const c=cacheFor(db),key=`${q.current}:${q.updated_at}`,hit=c.get(q.id);
 if(hit&&hit.key===key&&Date.now()-hit.at<1000)return hit;
 const [questions,players,answers]=await Promise.all([
  all(db,'SELECT position,prompt,options_json,correct,explanation FROM quiz_questions WHERE quiz_id=? ORDER BY position',q.id),
  all(db,'SELECT p.id,p.token_hash,p.nickname,p.created_at,COALESCE(SUM(a.points),0) score FROM quiz_players p LEFT JOIN quiz_answers a ON a.player_id=p.id WHERE p.quiz_id=? GROUP BY p.id',q.id),
  all(db,'SELECT player_id,choice,correct,points FROM quiz_answers WHERE quiz_id=? AND position=?',q.id,q.current)]);
 const out={key,at:Date.now(),questions:questions.map(r=>({prompt:r.prompt,options:JSON.parse(r.options_json),correct:r.correct,explanation:r.explanation})),players,answers:new Map(answers.map(a=>[a.player_id,a]))};
 c.set(q.id,out);return out;
}
// What phones (and, with host, the projector) see. While a question runs, nobody sees its answer, its counts, or score changes from it.
function state(q,b,{player,host}={}){
 const phase=effectivePhase(q),qn=b.questions[q.current],live=!!qn&&['question','reveal'].includes(phase);
 const hidden=p=>phase==='question'?(b.answers.get(p.id)?.points||0):0;
 const ranked=b.players.map(p=>({id:p.id,nickname:p.nickname,score:p.score-hidden(p),created_at:p.created_at})).sort((a,c)=>c.score-a.score||a.created_at.localeCompare(c.created_at));
 const counts=live?qn.options.map((_,i)=>[...b.answers.values()].filter(a=>a.choice===i).length):null;
 const out={title:q.title,phase,index:q.current,total:b.questions.length,players:b.players.length,answered:live?b.answers.size:0,
  question:live?{prompt:qn.prompt,options:qn.options,seconds:q.seconds,ends_at:new Date(deadline(q)).toISOString()}:null,
  reveal:phase==='reveal'&&live?{correct:qn.correct,explanation:qn.explanation,counts}:null,
  leaderboard:host||['reveal','finished'].includes(phase)?ranked.slice(0,host?10:5).map(p=>({nickname:p.nickname,score:p.score})):null,now:new Date().toISOString()};
 if(host){out.status=q.status;if(live){out.counts=counts;out.correct=qn.correct;}}
 if(player){const me=ranked.find(p=>p.id===player.id)||{score:0},a=live?b.answers.get(player.id):null;
  out.me={nickname:player.nickname,score:me.score,rank:1+ranked.filter(p=>p.score>me.score).length,answer:a?{choice:a.choice,...(phase==='reveal'?{correct:!!a.correct,points:a.points}:{})}:null};}
 return out;
}
async function playerFor(req,db,q,b){
 const t=req.headers.get('x-quiz-player')||'';if(!/^[A-Za-z0-9_-]{40,60}$/.test(t))return null;
 const h=await hash('quiz:'+t);return b.players.find(p=>p.token_hash===h)||await one(db,'SELECT id,nickname FROM quiz_players WHERE token_hash=? AND quiz_id=?',h,q.id);
}
async function openQuiz(db,code){
 code=String(code||'').toUpperCase();if(!/^[A-Z0-9]{6}$/.test(code))fail(404,'找不到這個問答，請確認代碼');
 const q=await one(db,"SELECT * FROM quizzes WHERE code=? AND status='open'",code);if(!q)fail(404,'找不到這個問答，可能還沒開始或已經結束');return q;
}
// GET /api/quiz/:code · POST /api/quiz/:code/join · POST /api/quiz/:code/answer
export async function quizPublic(req,env,code,action,b){
 const db=env.DB,q=await openQuiz(db,code);
 if(!action&&req.method==='GET'){const bd=await board(db,q);return state(q,bd,{player:await playerFor(req,db,q,bd)});}
 if(action==='join'&&req.method==='POST'){
  // Everyone in a venue may share one address: limits stay generous; the database caps players per quiz.
  await rateLimit(req,env,'quiz-join',120);
  const nickname=typeof b.nickname==='string'?b.nickname.trim().replace(/\s+/g,' '):'';
  if(!nickname||nickname.length>12)fail(400,'暱稱請填 1–12 個字',{nickname:'暱稱請填 1–12 個字'});
  if(effectivePhase(q)==='finished')fail(409,'問答已經結束');
  const key=nickname.toLowerCase();if(await one(db,'SELECT 1 AS ok FROM quiz_players WHERE quiz_id=? AND nickname_key=?',q.id,key))fail(409,'這個暱稱已經有人用了，換一個吧',{nickname:'這個暱稱已經有人用了'});
  const token=randomToken(32);await stmt(db,'INSERT INTO quiz_players VALUES(?,?,?,?,?,?)',uid(),q.id,await hash('quiz:'+token),nickname,key,nowISO()).run();
  forget(db,q.id);return {token,nickname};
 }
 if(action==='answer'&&req.method==='POST'){
  await rateLimit(req,env,'quiz-answer',600);
  const bd=await board(db,q),player=await playerFor(req,db,q,bd);if(!player)fail(401,'請先輸入暱稱加入');
  const now=Date.now();if(q.phase!=='question'||b.index!==q.current)fail(409,'這一題已經結束');
  if(effectivePhase(q,now)!=='question')fail(409,'時間到了，這題來不及作答');
  const qn=bd.questions[q.current];if(!Number.isInteger(b.choice)||b.choice<0||b.choice>=qn.options.length)fail(400,'請選擇答案');
  const right=b.choice===qn.correct;
  try{await stmt(db,'INSERT INTO quiz_answers VALUES(?,?,?,?,?,?,?)',player.id,q.id,q.current,b.choice,right?1:0,right?answerPoints(q,now):0,new Date(now).toISOString()).run();}
  catch(e){if(/UNIQUE|PRIMARY KEY/.test(String(e.message)))fail(409,'這題已經作答過了');throw e;}
  forget(db,q.id);return {ok:true};
 }
 fail(404,'找不到 API');
}
export function validQuiz(b){
 const title=text(b.title,80);if(!title)fail(400,'請填寫問答名稱',{title:'請填寫問答名稱'});
 if(!Number.isInteger(b.seconds)||b.seconds<5||b.seconds>120)fail(400,'每題秒數須為 5–120',{seconds:'每題秒數須為 5–120'});
 if(!Array.isArray(b.questions)||!b.questions.length||b.questions.length>50)fail(400,'題目數量須為 1–50 題');
 const questions=b.questions.map((x,i)=>{
  const n=`第 ${i+1} 題`,bad=m=>fail(400,n+m,{['q'+i]:m.replace(/^的/,'')});if(!x||typeof x!=='object')bad('格式錯誤');
  const prompt=text(x.prompt,200);if(!prompt)bad('的題目不可空白');
  if(!Array.isArray(x.options)||x.options.length<2||x.options.length>4)bad('須有 2–4 個選項');
  const options=x.options.map(o=>typeof o==='string'&&o.length<=60?o.trim():bad('的選項最多 60 字'));if(options.some(o=>!o)||new Set(options).size!==options.length)bad('的選項不可空白或重複');
  if(!Number.isInteger(x.correct)||x.correct<0||x.correct>=options.length)bad('請選擇正確答案');
  return {prompt,options,correct:x.correct,explanation:text(x.explanation||'',300)};
 });
 return {title,seconds:b.seconds,questions};
}
const questionRows=(db,id,qs)=>qs.map((x,i)=>stmt(db,'INSERT INTO quiz_questions VALUES(?,?,?,?,?,?)',id,i,x.prompt,JSON.stringify(x.options),x.correct,x.explanation));
const clearRows=(db,id)=>[stmt(db,'DELETE FROM quiz_answers WHERE quiz_id=?',id),stmt(db,'DELETE FROM quiz_players WHERE quiz_id=?',id)];
export const joinURL=(env,url,code)=>`${(env.SITE_URL||url.origin).replace(/\/$/,'')}/quiz/${code}`;
async function control(db,admin,q,act,now){
 const total=(await one(db,'SELECT COUNT(*) AS n FROM quiz_questions WHERE quiz_id=?',q.id)).n,phase=effectivePhase(q),keep={status:q.status,phase:q.phase,current:q.current,phase_at:q.phase_at};let set;
 if(act==='open'){if(q.status==='open')fail(409,'問答已經開放');set={status:'open',phase:'lobby',current:-1,phase_at:null};}
 else{
  if(q.status!=='open')fail(409,'請先開放問答');
  if(act==='next'){if(phase==='finished')fail(409,'問答已經結束');set=q.current+1<total?{status:'open',phase:'question',current:q.current+1,phase_at:now}:{...keep,phase:'finished'};}
  else if(act==='reveal'){if(q.phase!=='question')fail(409,'目前沒有進行中的題目');set={...keep,phase:'reveal'};}
  else if(act==='finish')set={...keep,phase:'finished'};
  else if(act==='close')set={...keep,status:'closed'};
  else fail(400,'不支援的操作');
 }
 // updated_at guards against two hosts (or a double click) moving the quiz at the same time.
 const guarded=t=>stmt(db,`DELETE FROM ${t} WHERE quiz_id=? AND EXISTS(SELECT 1 FROM quizzes WHERE id=? AND updated_at=?)`,q.id,q.id,q.updated_at);
 const list=[...(act==='open'?[guarded('quiz_answers'),guarded('quiz_players')]:[]),stmt(db,'UPDATE quizzes SET status=?,phase=?,current=?,phase_at=?,updated_at=? WHERE id=? AND updated_at=?',set.status,set.phase,set.current,set.phase_at,now,q.id,q.updated_at)];
 if(act==='open'||act==='close')list.push(auditIfChanged(db,admin.email,'quiz.'+act,q.id,{}));
 const results=await db.batch(list),r=results[act==='open'?2:0];
 forget(db,q.id);if(!r?.meta?.changes)fail(409,'問答狀態剛剛變更，請重新整理');
 return {ok:true};
}
// /api/admin/quizzes[/:id[/qr|control|delete]] — needs the events module.
export async function quizAdmin(req,env,admin,url,parts,b){
 const db=env.DB,method=req.method,[,id,action]=parts,now=nowISO();
 if(!id){
  if(method==='GET')return all(db,'SELECT q.id,q.title,q.code,q.status,q.phase,q.seconds,q.updated_at,(SELECT COUNT(*) FROM quiz_questions WHERE quiz_id=q.id) AS questions,(SELECT COUNT(*) FROM quiz_players WHERE quiz_id=q.id) AS players FROM quizzes q ORDER BY q.updated_at DESC');
  if(method!=='POST')fail(405,'不支援此方法');
  const v=validQuiz(b),qid=uid();let code='';for(let i=0;i<5&&!code;i++){const c=quizCode();if(!await one(db,'SELECT 1 AS ok FROM quizzes WHERE code=?',c))code=c;}if(!code)fail(503,'請再試一次');
  await db.batch([stmt(db,"INSERT INTO quizzes VALUES(?,?,?,?,'draft','lobby',-1,NULL,?,?,?)",qid,v.title,code,v.seconds,admin.email,now,now),...questionRows(db,qid,v.questions),audit(db,admin.email,'quiz.create',qid,{questions:v.questions.length})]);
  return {id:qid,code};
 }
 const q=await one(db,'SELECT * FROM quizzes WHERE id=?',id);if(!q)fail(404,'找不到這個問答');
 if(method==='GET'&&!action){const bd=await board(db,q);return {quiz:{id:q.id,title:q.title,code:q.code,seconds:q.seconds,status:q.status},questions:bd.questions,join_url:joinURL(env,url,q.code),state:state(q,bd,{host:true})};}
 if(method==='GET'&&action==='qr'){const {png}=await qrPng(joinURL(env,url,q.code),{scale:10});return new Response(png,{headers:{'Content-Type':'image/png','Cache-Control':'no-store'}});}
 if(method==='PUT'&&!action){
  if(q.status==='open')fail(409,'問答進行中不能修改，請先關閉');const v=validQuiz(b);
  await db.batch([...clearRows(db,id),stmt(db,'DELETE FROM quiz_questions WHERE quiz_id=?',id),stmt(db,'UPDATE quizzes SET title=?,seconds=?,status=CASE status WHEN \'closed\' THEN \'draft\' ELSE status END,phase=\'lobby\',current=-1,phase_at=NULL,updated_at=? WHERE id=?',v.title,v.seconds,now,id),...questionRows(db,id,v.questions),audit(db,admin.email,'quiz.update',id,{questions:v.questions.length})]);
  forget(db,id);return {ok:true};
 }
 if(method==='POST'&&action==='delete'){
  if(q.status==='open')fail(409,'問答進行中不能刪除，請先關閉');
  await db.batch([...clearRows(db,id),stmt(db,'DELETE FROM quiz_questions WHERE quiz_id=?',id),stmt(db,'DELETE FROM quizzes WHERE id=?',id),audit(db,admin.email,'quiz.delete',id,{title:q.title})]);
  forget(db,id);return {ok:true};
 }
 if(method==='POST'&&action==='control')return control(db,admin,q,b.action,now);
 fail(404,'找不到 API');
}
