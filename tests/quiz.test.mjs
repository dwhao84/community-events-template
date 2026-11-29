import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {handle} from '../src/worker.js';
import {answerPoints,effectivePhase,validQuiz} from '../src/quiz.js';

// Live quiz on an in-memory D1 with every migration; the host signs in with the built-in password login.
const migrations=new URL('../migrations/',import.meta.url);
const files=readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort();
const ORIGIN='https://events.example.org',ADMIN='organizer@example.org',FIRST='first-password-123';
function env(){
 const sqlite=new DatabaseSync(':memory:');for(const f of files)sqlite.exec(readFileSync(new URL(f,migrations),'utf8'));
 const prepare=sql=>({args:[],bind(...args){this.args=args;return this;},async first(){return sqlite.prepare(sql).get(...this.args)??null;},async all(){return {results:sqlite.prepare(sql).all(...this.args)};},async run(){const r=sqlite.prepare(sql).run(...this.args);return {meta:{changes:Number(r.changes)}};}});
 return {sqlite,APP_ENV:'production',SITE_URL:ORIGIN,ADMIN_BOOTSTRAP_EMAIL:ADMIN,ADMIN_PASSWORD:FIRST,ACCESS_TEAM_DOMAIN:'',ACCESS_AUD:'',
  ASSETS:{fetch:async r=>new Response(`static ${new URL(r.url).pathname}`,{headers:{'Content-Type':'text/html'}})},
  DB:{prepare,async batch(list){sqlite.exec('BEGIN');try{const out=[];for(const s of list)out.push(await s.run());sqlite.exec('COMMIT');return out;}catch(e){sqlite.exec('ROLLBACK');throw e;}}}};
}
let ip=0;
const req=(e,method,path,body,headers={})=>handle(new Request(ORIGIN+path,{method,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(method!=='GET'?{Origin:ORIGIN}:{}),'cf-connecting-ip':`198.51.100.${++ip%250}`,...headers},body:body!==undefined?JSON.stringify(body):undefined}),e);
const json=async p=>{const r=await p;return {status:r.status,body:await r.json()};};
async function host(e){
 let r=await req(e,'POST','/api/auth/login',{email:ADMIN,password:FIRST});const cookie=(r.headers.get('set-cookie')||'').split(';')[0];
 await req(e,'POST','/api/admin/account/password',{current:FIRST,password:'brand-new-password'},{Cookie:cookie});
 r=await req(e,'POST','/api/auth/login',{email:ADMIN,password:'brand-new-password'});const c={Cookie:(r.headers.get('set-cookie')||'').split(';')[0]};
 return {get:p=>json(req(e,'GET','/api/admin/quizzes'+p,undefined,c)),post:(p,b)=>json(req(e,'POST','/api/admin/quizzes'+p,b,c)),put:(p,b)=>json(req(e,'PUT','/api/admin/quizzes'+p,b,c)),raw:p=>req(e,'GET','/api/admin/quizzes'+p,undefined,c)};
}
const sample={title:'防詐小測驗',seconds:20,questions:[
 {prompt:'接到自稱檢察官的電話要你轉帳，應該怎麼做？',options:['照做','掛掉打 165 查證','先轉一半'],correct:1,explanation:'檢察官不會要你轉帳。'},
 {prompt:'165 是什麼專線？',options:['反詐騙諮詢','氣象','叫車','訂便當'],correct:0,explanation:''}]};
const player=(e,code)=>{let token='';return {
 join:async nickname=>{const r=await json(req(e,'POST',`/api/quiz/${code}/join`,{nickname}));if(r.status===200)token=r.body.token;return r;},
 state:()=>json(req(e,'GET',`/api/quiz/${code}`,undefined,token?{'X-Quiz-Player':token}:{})),
 answer:(index,choice)=>json(req(e,'POST',`/api/quiz/${code}/answer`,{index,choice},token?{'X-Quiz-Player':token}:{}))};};

test('問答題目驗證：名稱、秒數、2–4 個不重複選項、正確答案要在選項內',()=>{
 assert.equal(validQuiz(sample).questions.length,2);
 const bad=change=>assert.throws(()=>validQuiz({...sample,...change}),e=>e.status===400);
 bad({title:''});bad({seconds:3});bad({seconds:121});bad({questions:[]});
 bad({questions:[{...sample.questions[0],options:['只有一個']}]});bad({questions:[{...sample.questions[0],options:['同','同']}]});
 bad({questions:[{...sample.questions[0],correct:3}]});bad({questions:[{...sample.questions[0],prompt:' '}]});
 const q={phase:'question',phase_at:'2026-11-29T00:00:00.000Z',seconds:20},t=Date.parse(q.phase_at);
 assert.equal(answerPoints(q,t),1000);assert.equal(answerPoints(q,t+10000),750);assert.equal(answerPoints(q,t+30000),500);
 assert.equal(effectivePhase(q,t+20000),'question');assert.equal(effectivePhase(q,t+22000),'reveal','時間到就視為公布答案');
});

test('現場問答完整流程：開放、加入、作答計分、公布、排行榜、結束與關閉',async()=>{
 const e=env(),h=await host(e);
 assert.equal((await json(req(e,'GET','/api/admin/quizzes'))).status,401,'沒登入不能管理問答');
 const made=await h.post('',sample);assert.equal(made.status,200);const {id,code}=made.body;assert.match(code,/^[A-Z0-9]{6}$/);
 assert.equal((await player(e,code).state()).status,404,'草稿還不能加入');
 assert.equal((await h.post(`/${id}/control`,{action:'next'})).status,409,'沒開放不能出題');
 assert.equal((await h.post(`/${id}/control`,{action:'open'})).status,200);
 const a=player(e,code),b=player(e,code),c=player(e,code.toLowerCase());
 assert.equal((await a.join('小明')).status,200);assert.equal((await b.join('阿美')).status,200);
 assert.equal((await c.join(' 小明 ')).status,409,'暱稱不能重複');assert.equal((await c.join('這個暱稱實在是太長了超過十二字')).status,400);
 let s=(await a.state()).body;assert.equal(s.phase,'lobby');assert.equal(s.players,2);assert.equal(s.me.nickname,'小明');assert.equal(s.question,null);
 assert.equal((await a.answer(0,1)).status,409,'還沒出題不能作答');

 assert.equal((await h.post(`/${id}/control`,{action:'next'})).status,200);
 s=(await a.state()).body;assert.equal(s.phase,'question');assert.equal(s.index,0);assert.equal(s.question.options.length,3);
 assert.equal(s.reveal,null);assert.equal(JSON.stringify(s).includes('correct'),false,'作答中不透露答案');
 assert.equal((await a.answer(0,1)).status,200);assert.equal((await a.answer(0,0)).status,409,'每題只能答一次');
 assert.equal((await b.answer(0,0)).status,200);assert.equal((await b.answer(1,0)).status,409,'不能答還沒出的題');
 assert.equal((await player(e,code).answer(0,1)).status,401,'沒加入不能作答');
 s=(await a.state()).body;assert.equal(s.answered,2);assert.equal(s.me.score,0,'公布前分數不變，避免猜出對錯');assert.deepEqual(s.me.answer,{choice:1});
 const hs=(await h.get(`/${id}`)).body.state;assert.deepEqual(hs.counts,[1,1,0]);assert.equal(hs.correct,1,'主持畫面看得到答案與分布');

 assert.equal((await h.post(`/${id}/control`,{action:'reveal'})).status,200);
 s=(await a.state()).body;assert.equal(s.reveal.correct,1);assert.deepEqual(s.reveal.counts,[1,1,0]);assert.ok(s.me.answer.correct);assert.ok(s.me.answer.points>=500);
 assert.equal(s.me.rank,1);assert.deepEqual(s.leaderboard.map(p=>p.nickname),['小明','阿美']);
 assert.equal((await b.state()).body.me.answer.correct,false);

 await h.post(`/${id}/control`,{action:'next'});
 // Time runs out: answers are refused and phones see the answer without waiting for the host.
 e.sqlite.prepare('UPDATE quizzes SET phase_at=? WHERE id=?').run(new Date(Date.now()-60000).toISOString(),id);
 assert.equal((await b.answer(1,0)).status,409);assert.equal((await b.state()).body.phase,'reveal');
 assert.equal((await h.post(`/${id}/control`,{action:'next'})).status,200);
 s=(await a.state()).body;assert.equal(s.phase,'finished');assert.equal(s.leaderboard[0].nickname,'小明');
 assert.equal((await player(e,code).join('晚到的人')).status,409,'結束後不能加入');
 assert.equal((await h.put(`/${id}`,sample)).status,409,'進行中不能改題目');
 assert.equal((await h.post(`/${id}/delete`,{})).status,409,'進行中不能刪除');
 assert.equal((await h.post(`/${id}/control`,{action:'close'})).status,200);
 assert.equal((await a.state()).status,404,'關閉後手機看不到');
 const list=(await h.get('')).body;assert.equal(list[0].status,'closed');assert.equal(list[0].players,2);
 // Opening again starts a fresh game.
 await h.post(`/${id}/control`,{action:'open'});assert.equal((await a.state()).body.players,0);
 await h.post(`/${id}/control`,{action:'close'});assert.equal((await h.post(`/${id}/delete`,{})).status,200);
 assert.equal(e.sqlite.prepare('SELECT COUNT(*) AS n FROM quiz_questions').get().n,0);
 const audit=e.sqlite.prepare("SELECT action FROM audit_logs WHERE action LIKE 'quiz.%' ORDER BY rowid").all().map(r=>r.action);
 assert.deepEqual(audit,['quiz.create','quiz.open','quiz.close','quiz.open','quiz.close','quiz.delete']);
});

test('問答安全：QR 只在後台、跨站送出被擋、玩家權杖只存雜湊、資料庫限制作答時機與人數',async()=>{
 const e=env(),h=await host(e);const {id,code}=(await h.post('',sample)).body;
 const qr=await h.raw(`/${id}/qr`);assert.equal(qr.status,200);assert.equal(qr.headers.get('content-type'),'image/png');
 assert.equal((await h.get(`/${id}`)).body.join_url,`${ORIGIN}/quiz/${code}`);
 await h.post(`/${id}/control`,{action:'open'});
 const page=await req(e,'GET',`/quiz/${code}`);assert.equal(await page.text(),'static /quiz');assert.ok(page.headers.get('content-security-policy'));
 const cross=await handle(new Request(`${ORIGIN}/api/quiz/${code}/join`,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://evil.example'},body:JSON.stringify({nickname:'x'})}),e);
 assert.equal(cross.status,403);
 const p=player(e,code),{body}=await p.join('小華');
 assert.equal(e.sqlite.prepare('SELECT COUNT(*) AS n FROM quiz_players WHERE token_hash=?').get(body.token).n,0,'資料庫不存原始權杖');
 assert.throws(()=>e.sqlite.prepare("INSERT INTO quiz_answers VALUES((SELECT id FROM quiz_players),?,0,0,1,1000,'x')").run(id),/quiz_answer_closed/);
 const add=e.sqlite.prepare("INSERT INTO quiz_players VALUES(?,?,?,?,?,'x')");for(let i=1;i<300;i++)add.run('p'+i,id,'h'+i,'n'+i,'n'+i);
 assert.equal((await player(e,code).join('第三百零一位')).status,409,'每個問答最多 300 人');
});
