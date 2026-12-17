import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {signaturePad} from '../public/signature.js';
import {splitSessions} from '../public/schedule.js';
import {progressPercent} from '../public/shared.js';
const src=f=>readFileSync(new URL('../public/'+f,import.meta.url),'utf8');
function fakeCanvas(){const c={width:800,height:280,getContext:()=>new Proxy({},{get:()=>()=>{},set:()=>true}),getBoundingClientRect:()=>({left:0,top:0,width:100,height:100}),setPointerCapture(){}};return c;}
const ev=(x,y)=>({pointerId:1,clientX:x,clientY:y,preventDefault(){}});
test('手寫板：畫到一半清除或復原後，繼續移動不會報錯，也不會把點加到別的筆畫',()=>{
 for(const action of ['clear','undo']){
  const c=fakeCanvas(),pad=signaturePad(c);
  c.onpointerdown(ev(10,10));c.onpointermove(ev(20,20));pad[action]();
  assert.doesNotThrow(()=>c.onpointermove(ev(30,30)));
  assert.deepEqual(pad.read(),[]);
  c.onpointerdown(ev(40,40));c.onpointermove(ev(50,50));c.onpointerup(ev(50,50));
  assert.equal(pad.read().length,1);
 }
});
test('活動卡片：第一場已取消時，最近一場可報名的場次排在最前面，已取消的放進更多場次',()=>{
 const now=Date.parse('2026-06-01T00:00:00Z'),at=(d,status='published')=>({id:d,status,starts_at:`2026-06-${d}T02:00:00Z`,ends_at:`2026-06-${d}T04:00:00Z`});
 const r=splitSessions([at('01','cancelled'),at('08'),at('15'),at('01','published')].map((x,i)=>i===3?{...x,id:'old',starts_at:'2026-05-01T02:00:00Z',ends_at:'2026-05-01T04:00:00Z'}:x),now);
 assert.equal(r.lead.id,'08');assert.deepEqual(r.rest.map(x=>x.id),['01','15']);assert.deepEqual(r.past.map(x=>x.id),['old']);
 const all=splitSessions([at('08','cancelled'),at('15','cancelled')],now);assert.equal(all.lead.id,'08','全部取消時仍顯示第一場');assert.deepEqual(all.rest.map(x=>x.id),['15']);
 const none=splitSessions([],now);assert.equal(none.lead,undefined);assert.deepEqual(none.rest,[]);assert.deepEqual(none.past,[]);
});
test('回饋表：進度百分比不會是 NaN，沒有必填題時隱藏進度列',()=>{
 assert.equal(progressPercent(0,4),0);assert.equal(progressPercent(2,4),50);assert.equal(progressPercent(4,4),100);assert.equal(progressPercent(0,0),100);assert.equal(progressPercent(5,4),100);
 assert.match(src('feedback.js'),/\.feedback-progress'\)\.hidden=!need\.length/);
});
