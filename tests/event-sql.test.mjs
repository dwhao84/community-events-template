import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const root=fileURLToPath(new URL('..',import.meta.url)),script=join(root,'scripts','event-sql.mjs');
const dir=mkdtempSync(join(tmpdir(),'event-sql-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
const file=(name,v)=>{const f=join(dir,name);writeFileSync(f,JSON.stringify(v));return f;};
const run=(...a)=>spawnSync(process.execPath,[script,...a,'--print'],{encoding:'utf8'});
const db=()=>{const d=new DatabaseSync(':memory:');for(const m of readdirSync(join(root,'migrations')).filter(n=>n.endsWith('.sql')).sort())d.exec(readFileSync(join(root,'migrations',m),'utf8'));return d;};
// 和 add-session SKILL.md 的查詢相同欄位
const eventRow=(d,id)=>d.prepare("SELECT e.id,e.title,e.status,e.contact,e.default_form_id,e.deleted_at,(SELECT value FROM settings WHERE key='operating_ready') operating_ready FROM events e WHERE e.id=?").get(id);
const spec={id:'test-event',title:'手作小教室',contact:'管理中心 02-1234-5678',sessions:[{date:'2099-01-10',start:'14:00',end:'15:30',location:'一樓中庭',capacity:20,fee_type:'free'}]};

test('新增場次：替既有活動加一場，規則和建立活動相同',()=>{
 const d=db();d.exec(execFileSync(process.execPath,[script,'add',file('spec.json',spec),'--print'],{encoding:'utf8'}));
 const ev=eventRow(d,'test-event');
 const r=run('session',file('ev.json',[{results:[{...ev,operating_ready:'true'}]}]),file('s.json',{date:'2099-01-17',start:'14:00',end:'15:30',location:'一樓中庭',capacity:25,fee_type:'paid',fee_amount:100,registration_open:true}));
 assert.equal(r.status,0,r.stderr);d.exec(r.stdout);
 const rows=d.prepare("SELECT starts_at,capacity,fee_type,fee_amount,registration_open,revision,reminder_at FROM event_sessions WHERE event_id='test-event' ORDER BY starts_at").all();
 assert.equal(rows.length,2);assert.equal(rows[1].starts_at,'2099-01-17T06:00:00.000Z');assert.equal(rows[1].capacity,25);assert.equal(rows[1].fee_type,'paid');assert.equal(rows[1].registration_open,1);assert.equal(rows[1].revision,1);assert.ok(rows[1].reminder_at);
 assert.equal(d.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='session.create'").get().n,1);
});

test('新增場次：開放報名的條件、已刪除與已取消的活動都會擋下',()=>{
 const d=db();d.exec(execFileSync(process.execPath,[script,'add',file('spec.json',spec),'--print'],{encoding:'utf8'}));
 const ev=eventRow(d,'test-event'),s={date:'2099-02-01',start:'10:00',end:'11:00',location:'一樓中庭',capacity:10,fee_type:'free',registration_open:true};
 assert.match(run('session',file('a.json',{...ev,operating_ready:'false'}),file('b.json',s)).stderr,/營運設定/);
 assert.match(run('session',file('a.json',{...ev,operating_ready:'true',contact:''}),file('b.json',s)).stderr,/聯絡方式/);
 assert.match(run('session',file('a.json',{...ev,operating_ready:'true'}),file('b.json',{...s,fee_type:'tbd'})).stderr,/開放報名前須確認/);
 assert.match(run('session',file('a.json',{...ev,deleted_at:'2099-01-01T00:00:00Z'}),file('b.json',s)).stderr,/已刪除/);
 assert.match(run('session',file('a.json',{...ev,status:'cancelled'}),file('b.json',s)).stderr,/已取消/);
 assert.match(run('session',file('a.json',{...ev,operating_ready:'true'}),file('b.json',{...s,end:'09:00'})).stderr,/結束須晚於開始/);
 assert.match(run('session',file('a.json',{id:'x'}),file('b.json',s)).stderr,/缺少/);
 // 不開放報名時，營運設定還沒開也可以先建場次
 const ok=run('session',file('a.json',{...ev,operating_ready:'false'}),file('b.json',{...s,registration_open:false}));assert.equal(ok.status,0,ok.stderr);
 // 拿舊資料執行時活動已被刪除：SQL 不寫入任何東西
 d.exec("UPDATE events SET deleted_at='2099-01-01T00:00:00Z' WHERE id='test-event'");d.exec(ok.stdout);
 assert.equal(d.prepare("SELECT COUNT(*) n FROM event_sessions WHERE event_id='test-event'").get().n,1);
 assert.equal(d.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='session.create'").get().n,0);
});
