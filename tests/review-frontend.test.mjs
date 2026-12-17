import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {signaturePad} from '../public/signature.js';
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
test('活動卡片：第一場已取消時，直接顯示最近一場可報名的場次，已取消的放進更多場次',()=>{
 const s=src('app.js');
 assert.match(s,/lead=upcoming\.find\(s=>s\.status!=='cancelled'\)\|\|upcoming\[0\]/);
 assert.doesNotMatch(s,/upcoming\.slice\(0,1\)/);
});
test('回饋表：沒有必填題時進度條不會變成 NaN，並隱藏進度列',()=>{
 const s=src('feedback.js');
 assert.match(s,/need\.length\?n\/need\.length\*100:100/);
 assert.match(s,/\.feedback-progress'\)\.hidden=!need\.length/);
});
