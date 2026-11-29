// Sign-in, own password, admin accounts and 網站基本資料. All writes go through /api/* where the server checks permissions again.
import {api,esc,toast} from '../shared.js';

const moduleLabels={events:'活動與場次、統計、頁面',registrations:'報名名單',checkin:'現場報到',photos:'活動照片、首頁 Banner',notifications:'通知中心',export:'匯出 CSV',feedback:'課程回饋',admins:'營運設定、管理員、網站外觀'};
const passwordFields=(current=true)=>`${current?'<div class="form-field"><label for="pw-current">目前的密碼</label><input id="pw-current" name="current" type="password" autocomplete="current-password" required></div>':''}<div class="form-field"><label for="pw-new">新密碼（至少 10 個字元）</label><input id="pw-new" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="200" required></div><div class="form-field"><label for="pw-again">再輸入一次新密碼</label><input id="pw-again" name="again" type="password" autocomplete="new-password" minlength="10" maxlength="200" required></div>`;
async function submitPassword(f,errorBox){
 if(f.password.value!==f.again.value){errorBox.textContent='兩次輸入的新密碼不一樣';return false;}
 try{await api('/api/admin/account/password',{method:'POST',body:{current:f.current.value,password:f.password.value}});return true;}catch(e){errorBox.textContent=e.message;return false;}
}

// ---------- Sign-in page (shown when /api/admin/me answers 401) ----------
export async function loginScreen(content){
 let status={mode:'password',ready:true};try{status=await api('/api/auth/status');}catch{/* show the password form */}
 const loopback=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
 const localForm=loopback?`<details class="local-token"><summary>本機開發：用 LOCAL_ADMIN_TOKEN 登入</summary><form id="token-login"><div class="form-field"><label for="token">本機管理 Token</label><input id="token" type="password" autocomplete="off" required></div><button class="button secondary">用 Token 登入</button></form></details>`:'';
 if(status.mode==='access'){content.innerHTML=`<section class="panel local-login"><h2>管理登入</h2><p>這個網站透過 Cloudflare Access 登入。請重新整理頁面，依畫面輸入 Email 收取驗證碼。</p>${localForm}</section>`;}
 else content.innerHTML=`<section class="panel local-login"><h2>管理登入</h2>${status.ready?'':'<p class="notice">還沒有設定第一位管理員。請在 Cloudflare 的 Worker 設定（Settings → Variables and Secrets）加入 ADMIN_BOOTSTRAP_EMAIL 與 ADMIN_PASSWORD 兩個秘密，再回來登入。</p>'}<form id="password-login"><div class="form-field"><label for="login-email">Email</label><input id="login-email" name="email" type="email" autocomplete="username" required></div><div class="form-field"><label for="login-password">密碼</label><input id="login-password" name="password" type="password" autocomplete="current-password" required></div><p class="error" id="login-error" role="alert"></p><button class="button">登入</button></form><p class="help">忘記密碼：請其他管理員在「營運設定」幫你重設；第一位管理員可以在 Cloudflare 把 ADMIN_PASSWORD 改成新密碼，再用新密碼登入。</p>${localForm}</section>`;
 const pw=content.querySelector('#password-login');
 if(pw)pw.onsubmit=async ev=>{ev.preventDefault();const b=pw.querySelector('button');b.disabled=true;try{await api('/api/auth/login',{method:'POST',body:{email:pw.email.value,password:pw.password.value}});location.reload();}catch(e){pw.querySelector('#login-error').textContent=e.message;b.disabled=false;}};
 const tk=content.querySelector('#token-login');
 if(tk)tk.onsubmit=ev=>{ev.preventDefault();sessionStorage.setItem('local_admin_token',tk.token.value);location.reload();};
}
// First sign-in with a temporary or deploy-time password: a new password is required before the admin opens.
export function mustChangeScreen(content){
 content.innerHTML=`<section class="panel local-login"><h2>請設定新密碼</h2><p>你用的是第一次登入的密碼或臨時密碼。設定自己的新密碼後才能使用後台；新密碼只有你知道，請妥善保存。</p><form id="first-password">${passwordFields()}<p class="error" id="pw-error" role="alert"></p><button class="button">設定新密碼</button></form></section>`;
 const f=content.querySelector('#first-password');f.onsubmit=async ev=>{ev.preventDefault();if(await submitPassword(f,f.querySelector('#pw-error'))){toast('新密碼已設定');location.reload();}};
}
export function changePasswordDialog(ctx){
 ctx.openEditor('修改密碼',`<form id="change-password">${passwordFields()}<p class="help">修改後，其他裝置上的登入會被登出。</p><p class="error" id="pw-error" role="alert"></p><div class="editor-actions"><button class="button">儲存新密碼</button></div></form>`);
 const f=ctx.dialog.querySelector('#change-password');f.onsubmit=async ev=>{ev.preventDefault();if(await submitPassword(f,f.querySelector('#pw-error'))){ctx.dialog.close();toast('密碼已更新');}};
}
export async function signOut(me){
 sessionStorage.removeItem('local_admin_token');
 if(me?.mode==='access')return location.assign('/cdn-cgi/access/logout');
 try{await api('/api/auth/logout',{method:'POST'});}catch{/* the session cookie is cleared or already gone */}
 location.reload();
}

// ---------- 網站基本資料 ----------
const linkRow=(l={})=>`<fieldset class="panel site-link-row"><legend>外部連結</legend><div class="form-grid"><div class="form-field"><label>名稱（最多 20 字）</label><input name="link_label" maxlength="20" value="${esc(l.label||'')}" placeholder="LINE 社群"></div><div class="form-field"><label>網址（https://）</label><input name="link_url" type="url" maxlength="500" value="${esc(l.url||'')}" placeholder="https://line.me/…"></div><div class="form-field wide"><label>說明（選填，最多 40 字）</label><input name="link_note" maxlength="40" value="${esc(l.note||'')}"></div></div><button type="button" class="button secondary remove-link">移除這個連結</button></fieldset>`;
export async function siteInfoPage(content){
 const {info}=await api('/api/admin/site');
 const field=(k,label,max,help='',area=false)=>`<div class="form-field${area?' wide':''}"><label for="si-${k}">${label}</label>${area?`<textarea id="si-${k}" name="${k}" maxlength="${max}" rows="3">${esc(info[k])}</textarea>`:`<input id="si-${k}" name="${k}" maxlength="${max}" value="${esc(info[k])}">`}${help?`<p class="help">${help}</p>`:''}<p class="error" data-error="${k}"></p></div>`;
 content.innerHTML=`<div class="notice">這裡的文字儲存後立即套用到整個網站（頁首、分頁標題、報名表、通知信）。配色與網站圖示在「網站外觀」，介紹頁在「關於我們頁面」。</div><form id="site-info-form">
 <section class="panel"><h3>名稱</h3><div class="form-grid">${field('communityName','社區名稱',40,'例：幸福社宅')}${field('brand','網站名稱',40,'出現在頁首、瀏覽器分頁與信件')}${field('englishBrand','英文名稱（選填）',60)}${field('brandMark','標誌字（1 個字）',8,'頁首圓形標誌裡的字')}</div></section>
 <section class="panel"><h3>首頁文字</h3><div class="form-grid">${field('tagline','標語（選填）',120)}${field('heroTitle','首頁主標題（選填，沒有 Banner 時顯示）',80)}${field('heroText','首頁說明（選填）',300,'',true)}${field('description','網站介紹（選填，搜尋結果與分享預覽會顯示）',300,'',true)}</div></section>
 <section class="panel"><h3>外部連結（最多 6 個）</h3><p class="help">顯示在首頁「社區小幫手」裡，例如 LINE 社群、Facebook 粉專。</p><div id="site-links">${(info.links||[]).map(linkRow).join('')}</div><button type="button" class="button secondary" id="add-link">＋ 新增連結</button><p class="error" data-error="links"></p></section>
 <section class="panel"><h3>報名表與簽到</h3><div class="form-field wide"><label for="si-identities">參加者身分選項（一行一個，最多 10 個）</label><textarea id="si-identities" name="identities" rows="4">${esc((info.identities||[]).join('\n'))}</textarea><p class="error" data-error="identities"></p></div></section>
 <section class="panel"><h3>信件</h3><div class="form-grid">${field('emailSignoff','通知信署名',60,'例：幸福社宅活動小組')}${field('feedbackOrganizer','課程回饋信的主辦單位',60)}</div></section>
 <p class="error" id="site-info-error" role="alert"></p><button class="button">儲存並套用</button></form>`;
 const f=content.querySelector('#site-info-form'),links=f.querySelector('#site-links');
 const bindRemove=()=>{for(const b of links.querySelectorAll('.remove-link'))b.onclick=()=>b.closest('fieldset').remove();};bindRemove();
 f.querySelector('#add-link').onclick=()=>{if(links.children.length>=6){toast('最多 6 個連結');return;}links.insertAdjacentHTML('beforeend',linkRow());bindRemove();links.lastElementChild.querySelector('input').focus();};
 f.onsubmit=async ev=>{ev.preventDefault();for(const e of f.querySelectorAll('[data-error]'))e.textContent='';f.querySelector('#site-info-error').textContent='';
  const body=Object.fromEntries(['communityName','brand','englishBrand','brandMark','tagline','heroTitle','heroText','description','emailSignoff','feedbackOrganizer'].map(k=>[k,f[k].value]));
  body.links=[...links.querySelectorAll('fieldset')].map(x=>({label:x.querySelector('[name=link_label]').value,url:x.querySelector('[name=link_url]').value,note:x.querySelector('[name=link_note]').value}));
  body.identities=f.identities.value.split('\n');
  const b=f.querySelector('button:not([type])');b.disabled=true;
  try{await api('/api/admin/site',{method:'PUT',body});toast('網站基本資料已儲存，網站已更新');}
  catch(e){f.querySelector('#site-info-error').textContent=e.message;for(const [k,m] of Object.entries(e.details||{})){const box=f.querySelector(`[data-error="${k}"]`);if(box)box.textContent=m;}}
  finally{b.disabled=false;}};
}

// ---------- Admins (inside 營運設定) ----------
function temporaryNotice(ctx,email,password){
 ctx.openEditor('臨時密碼',`<p>請把下面的臨時密碼交給 <strong>${esc(email)}</strong>（當面或私訊，不要貼在群組）。對方第一次登入後必須改成自己的密碼。</p><p class="temporary-password"><code>${esc(password)}</code></p><p class="help">關閉這個視窗後就看不到了；忘記的話可以再按「重設密碼」。</p><div class="editor-actions"><button class="button" type="button" id="temp-done">我記下了</button></div>`);
 ctx.dialog.querySelector('#temp-done').onclick=()=>ctx.dialog.close();
}
const moduleChecks=(selected=[],prefix='m')=>Object.entries(moduleLabels).map(([m,l])=>`<label class="choice"><input type="checkbox" name="${prefix}" value="${m}" ${selected.includes(m)?'checked':''}>${esc(l)}</label>`).join('');
export async function adminsSection(holder,ctx){
 const data=await api('/api/admin/admins?view=list');const pw=data.mode==='password';
 holder.innerHTML=`<section class="panel"><h3>管理員</h3><p class="help">${pw?'新增的管理員會拿到一組臨時密碼，第一次登入後要改成自己的密碼。':'這個網站用 Cloudflare Access 登入：新增管理員後，也要在 Cloudflare Access 的規則裡加入對方的 Email。'}</p>
 ${data.admins.map(a=>`<form class="admin-row panel" data-email="${esc(a.email)}"><h4>${esc(a.email)}${a.email===data.me?'（你）':''}${pw&&!a.has_password?' <span class="pill orange">尚未設定密碼</span>':pw&&a.must_change?' <span class="pill">等待第一次登入</span>':''}</h4><div class="choice-grid">${moduleChecks(a.permissions)}</div><p class="error" role="alert"></p><div class="editor-actions"><button class="button secondary">儲存權限</button>${pw&&a.email!==data.me?'<button type="button" class="button secondary reset-admin">重設密碼</button>':''}${a.email!==data.me?'<button type="button" class="button danger remove-admin">移除管理員</button>':''}</div></form>`).join('')}
 <form id="add-admin" class="panel"><h4>新增管理員</h4><div class="form-field"><label for="new-admin-email">Email</label><input id="new-admin-email" name="email" type="email" required></div><div class="choice-grid">${moduleChecks(['events','registrations','checkin'],'n')}</div><p class="error" role="alert"></p><button class="button">新增管理員</button></form></section>`;
 const reload=()=>adminsSection(holder,ctx);
 const save=async(email,permissions,box)=>{try{const r=await api('/api/admin/admins',{method:'POST',body:{email,permissions}});return r;}catch(e){box.textContent=e.message;return null;}};
 for(const f of holder.querySelectorAll('.admin-row')){const email=f.dataset.email,box=f.querySelector('.error');
  f.onsubmit=async ev=>{ev.preventDefault();const perms=[...f.querySelectorAll('input:checked')].map(x=>x.value);if(!perms.length){box.textContent='至少要勾一項；要移除請按「移除管理員」';return;}if(await save(email,perms,box)){toast('權限已更新');reload();}};
  f.querySelector('.reset-admin')?.addEventListener('click',async()=>{if(!await ctx.confirmAction({title:'重設密碼？',body:`<p>${esc(email)} 目前的密碼會失效，所有裝置都會被登出。</p>`,action:'重設密碼'}))return;try{const r=await api('/api/admin/admins/reset',{method:'POST',body:{email}});temporaryNotice(ctx,email,r.temporary_password);}catch(e){box.textContent=e.message;}});
  f.querySelector('.remove-admin')?.addEventListener('click',async()=>{if(!await ctx.confirmAction({title:'移除管理員？',body:`<p>${esc(email)} 將無法再登入後台。之前的操作紀錄會保留。</p>`,action:'移除',danger:true}))return;if(await save(email,[],box)){toast('已移除管理員');reload();}});}
 const add=holder.querySelector('#add-admin');add.onsubmit=async ev=>{ev.preventDefault();const box=add.querySelector('.error'),email=add.email.value.trim().toLowerCase(),perms=[...add.querySelectorAll('input:checked')].map(x=>x.value);
  if(!perms.length){box.textContent='至少要勾一項權限';return;}if(data.admins.some(a=>a.email===email)){box.textContent='這位已經是管理員，請直接修改上面的權限';return;}
  const r=await save(email,perms,box);if(!r)return;await reload();if(r.temporary_password)temporaryNotice(ctx,email,r.temporary_password);else toast('已新增管理員');};
}
