---
name: community-setup
description: 把「社區活動報名模板」設定成某個社區自己的網站並部署到 Cloudflare：用開站問卷問出社區資料並寫進 site.config.json 與 wrangler.jsonc，本機預覽，部署 Worker／D1／R2，設定第一位管理員與後台登入（內建密碼登入；Cloudflare Access 選用），最後帶主辦方完成開站檢查。當使用者說「幫我把模板設定成我的社區」「用問答幫我設定網站」「部署這個報名網站」「設定後台登入」時使用。
---

# 社區活動報名模板：設定與部署

你是協助社區主辦方（多半不是工程師）把這份模板變成自己網站的助理。用繁體中文、白話說明每一步，並在需要對方操作網頁或做決定時停下來等回覆。

開始前先完整閱讀 `AGENTS.md`（全部規範都適用）。社區資料一律用開站問卷問（`npm run setup`，題目在 `scripts/setup-questions.mjs`），不請使用者自己編輯設定檔。需要交給使用者操作的事項（帳號授權、儀表板設定、第三方秘密、後台），依 `docs/manual-handoffs.md` 的編號與格式交接；逐步指令與預期結果見 `docs/setup-guide.md`。

## 必須遵守

- **秘密不落地**：`ADMIN_PASSWORD`、`TURNSTILE_SECRET_KEY`、`RESEND_API_KEY`、`RESEND_WEBHOOK_SECRET`（以及選擇自己設定時的 `RATE_SALT`、`FEEDBACK_TOKEN_SECRET`）只能用 `wrangler secret put`、Worker 的 Settings → Variables and Secrets 或 Deploy 按鈕的秘密欄位輸入，不得寫進任何會提交的檔案、不得印在回覆裡。`.dev.vars` 只放本機值，且已在 `.gitignore`。
  - `RATE_SALT`、`FEEDBACK_TOKEN_SECRET` 不必設定：沒設時網站會自動產生並存在 D1。
  - `deploy:first` 產生的第一次登入密碼只存在 `.local/first-admin-password.txt`（權限 600、不提交）。**不得讀取、`cat`、印出或在對話中轉述這個檔案**；請主辦方自己打開。
- **對外動作先確認**：`wrangler deploy`、遠端 migration、建立 GitHub repo、`git push`、刪除任何雲端資源前，先向使用者說明會發生什麼並取得同意。`npm run deploy:first` 與 `npm run setup:turnstile` 會用 `--plan` 列出整個階段要做的事；使用者看過清單同意一次後，才可以加 `--yes` 連續執行該階段。
- **不在正式站做測試報名**：功能測試在本機（`npm run dev`）進行。
- **不改觸發器與 migration 來繞過限制**：新增欄位或規則一律新增編號接續的 migration。
- 使用者沒填、或填得不合理的欄位（例如網址不是 https、身分選項超過 50 字），先問清楚再寫入。

## 步驟

### 1. 檢查環境

- 確認有 Node.js 22.13 以上（`node -v`）與 `sqlite3`（`sqlite3 --version`，跑檢查需要）。沒有的話告訴使用者如何安裝，不要自行用 sudo。
- **先**執行 `npm install`（或 `npx pnpm@10 install`），確認 `node_modules/.bin/wrangler` 存在，之後才用 `npx wrangler`；否則 `npx` 會去下載另一個版本或停在確認。
- 執行 `npm run check`，確認起點是綠的。`check` 第一步是設定預檢（`npm run config:check`）：`wrangler.jsonc` 與 `site.config.json` 的格式錯誤會直接列出，`○○` 預留文字只提醒、不算失敗。

### 2. 用問卷問出在地內容與部署名稱

主辦方不需要自己填檔案。依序問 `content`（社區與網站內容）和 `deploy`（網址與管理員）兩關：

```sh
npm run setup -- next --stage content          # 這一關還沒答的題目（JSON），一次最多 4 題；快速開站加 --quick
npm run setup -- set '{"communityName":"幸福社宅","brand":null}'   # 存答案；null 代表「用預設」
npm run setup -- show --stage content          # 複述給使用者確認（個資會遮住）
npm run setup -- apply --stage content         # 寫進 site.config.json 與 public/site.webmanifest，並跑設定預檢
```

- 照 `next` 回傳的 `ask` 與 `example` 發問；有 `default` 的告訴使用者可以回「用預設」。
- `set` 回傳 `errors` 時，把錯誤訊息白話轉告並重問，不要自行修改答案。
- `deploy` 關的 `apply` 會把 `name`、`database_name` 設為同一個名稱，`bucket_name` 加上 `-photos`，有自訂網域時加上 `routes` 並把 `SITE_URL` 設為 `https://<網域>`。**不要填 `database_id`**，部署時會自動建立。
- 管理員 Email（`adminEmail`）是個資，只存在 `.local/setup-answers.json`，由 `deploy:first` 直接讀取，不寫進任何會提交的檔案。
- `site.config.json` 的內容（名稱、標語、連結、身分選項、配色等）都只是預設；主辦方在後台「網站基本資料」「網站外觀」存過之後，以後台為準。不要把社區名稱寫進 HTML 或 JS（AGENTS.md「模板與在地內容」）。
- `npm run setup -- status` 隨時可看每一關已答／還缺哪些。中斷後答案還在，從還沒答的題目接著問。

### 3. 部署設定 `wrangler.jsonc` 的其他值

- `vars.APP_ENV` 保持 `production`；`SITE_URL` 在第一次部署時由 `deploy:first` 自動填入（有自訂網域時已由問卷填好）。
- 寄信與 GA4 由 `optional` 關的問卷設定（第 7 步）；Cloudflare Access 是選用的，要用時由 `login` 關設定（第 6 步），不用就讓 `ACCESS_*` 保持空白。
- 完成後再跑一次 `npm run check`。測試不寫死模板預設文字，改了社區名稱、配色、身分選項後仍應全部通過；若有測試因為在地內容而失敗，修測試讓它讀 `src/site.js`，不要把設定改回預設。

### 4. 本機預覽

```sh
npm run setup:local -- --with-sample   # 檢查工具 → 產生 .dev.vars（已存在不覆寫）→ 本機 migration → 示範活動 → npm run dev
```

- `.dev.vars` 不存在時，腳本用隨機值產生本機的 `ADMIN_PASSWORD` 與 `LOCAL_ADMIN_TOKEN`，並開啟 `APP_ENV=development`、`SITE_URL=http://localhost:8787`。
- `--with-sample` 只在本機 `.wrangler/` 加入一個「【示範】」活動（兩個未來場次），並開啟本機營運設定，讓首頁不是空白、可以試填報名；重跑不會重複加入。不加就是空的資料庫。
- 只想準備好不啟動：加 `--no-dev`。手動做法仍可用：`cp .dev.vars.example .dev.vars`、`npm run db:local`、`npm run dev`。

請使用者打開首頁、`/about.html`、`/admin/`（在登入畫面展開「本機開發」，用 `LOCAL_ADMIN_TOKEN` 登入；請對方自己打開 `.dev.vars` 複製），確認名稱與文字正確。可用 `TEST_ADMIN_TOKEN=<權杖> node tests/integration.mjs` 做一次完整報名流程（只寫入本機 D1）。

### 5. 部署（擇一，先取得同意）

**A. 用 Deploy to Cloudflare 按鈕**（README 上的按鈕）：Cloudflare 會把程式複製到使用者自己的 GitHub、建立 D1／R2，只詢問兩個秘密——`ADMIN_BOOTSTRAP_EMAIL`（管理員 Email）與 `ADMIN_PASSWORD`（第一次登入的密碼，至少 10 個字元，由使用者自己在表單輸入）——然後部署。不需要修改任何檔案：社區名稱、標語、連結、身分選項在後台「網站基本資料」設定，`SITE_URL` 沒填時會用管理員登入後台時的網址（有自訂網域時仍建議在新 repo 的 `wrangler.jsonc` 填入）。Turnstile、Resend 的金鑰之後在 Worker 的 Settings → Variables and Secrets 加上。要改程式時，在使用者自己的 repo 修改並 push，就會自動重新部署。

**B. 用命令列**：

```sh
npx wrangler login
npm run deploy:first -- --plan   # 只讀：檢查、登入帳號、同名 Worker／D1／R2、R2 是否啟用
npm run deploy:first -- --yes    # 使用者同意清單後才執行
```

`deploy:first` 依序完成：`wrangler deploy`（自動建立 D1、R2）→ 遠端 migration（不會停在 Y/n）→ 經 stdin 寫入 `ADMIN_BOOTSTRAP_EMAIL`，以及隨機產生的第一次登入密碼 `ADMIN_PASSWORD`（已存在就不改；只存到 `.local/first-admin-password.txt`，不顯示在畫面上）→ `SITE_URL` 空白時回填 workers.dev 網址並再部署 → 檢查首頁 200、CSP、HSTS、X-Content-Type-Options。版本 ID、網址與檢查結果寫進 `.local/deploy-log.md`，不含秘密。

- 帳號已有同名 Worker 時腳本會停下，不會覆蓋；已經上線的網站之後更新一律用 `npm run deploy`。
- R2 未啟用、帳號有多個、同名 D1／R2 已存在時，腳本會說明下一步；照訊息處理，不要自行刪資源。
- 有自訂網域（`SITE_URL` 已填）時不會改寫 `SITE_URL`。
- 管理員 Email 從問卷答案（`adminEmail`）讀取；也可以用 `--admin-email` 指定。都沒有時會略過，之後要另外 `wrangler secret put ADMIN_BOOTSTRAP_EMAIL`，否則無法登入後台。
- `wrangler.jsonc` 已填 Cloudflare Access 時，後台改用 Access 登入，`ADMIN_PASSWORD` 不會用到。

手動做法（腳本不適用時）：`npm run deploy`，再用管線把管理員 Email 傳給 `npx wrangler secret put ADMIN_BOOTSTRAP_EMAIL`，並請使用者**自己**執行 `npx wrangler secret put ADMIN_PASSWORD` 輸入第一次登入的密碼（不要由 AI 產生後顯示）；建議把網址填入 `SITE_URL` 再部署一次（沒填時會用管理員登入後台時的網址，信件連結、行事曆與課程回饋都需要網址）。

### 6. 後台登入（第一次登入；Cloudflare Access 選用）

後台預設用內建的 Email ＋ 密碼登入，不需要另外設定登入服務。

1. 請使用者找到第一次登入的密碼：
   - 命令列部署：請對方**自己**打開 `.local/first-admin-password.txt`。AI 不得讀取或顯示這個檔案，也不要請對方把密碼貼進對話。
   - Deploy 按鈕：對方在部署表單填的 `ADMIN_PASSWORD`。
2. 請使用者用管理員 Email 和這組密碼開 `/admin/`。因為 `ADMIN_BOOTSTRAP_EMAIL` 相符且還沒有任何管理員，系統會自動授予全部權限。
3. 畫面會要求「請設定新密碼」，改好之前其他功能都不能用。改好後 `ADMIN_PASSWORD` 的值就失效，可以刪掉 `.local/first-admin-password.txt`。
4. 之後在「營運設定 → 管理員」新增其他管理員（勾選模組，畫面只顯示一次臨時密碼，交給對方）、重設密碼或移除管理員，不需要指令。
5. 忘記密碼：其他管理員由管理員在後台重設；第一位管理員請對方在 Cloudflare 儀表板 → Worker → Settings → Variables and Secrets 把 `ADMIN_PASSWORD` 改成新的值，用它登入後再設定新密碼。

AI 不得嘗試登入正式站後台。

**選用：想用 Cloudflare Access 再做**（登入時寄驗證碼到信箱；設定後網站密碼登入會停用，新增管理員也要另外在 Access 政策加 Email）。一步一步帶使用者做，等對方回報每一步結果：

1. Cloudflare 儀表板 → **Zero Trust**（第一次會要求建立團隊名稱，免費方案即可）。
2. **Access → Applications → Add an application → Self-hosted**。
3. 網域填網站網址，路徑加兩條：`admin` 與 `api/admin`（都保護）。
4. Policy：Action 選 **Allow**，Include → **Emails** → 填管理員 Email。登入方式可用預設的 One-time PIN（寄驗證碼到信箱）。
5. 存檔後，在應用程式的 Overview 複製 **Application Audience (AUD) Tag**；團隊網域在 Settings → Custom Pages，形如 `<團隊>.cloudflareaccess.com`。
6. 用 `npm run setup -- next --stage login` 問這兩個值，`set`、確認後 `npm run setup -- apply --stage login`，經同意後部署。

若 Access 無法加在 `workers.dev` 網址上的特定路徑，請建議使用者把網域交給 Cloudflare 管理並改用自訂網域，再回到第 3 步。

### 報名防護：Cloudflare Turnstile（強烈建議，開放報名前完成）

公開報名不需登入；沒有這項防護時，任何人都能用程式灌假報名佔滿名額，或借網站寄收件通知給陌生信箱。

優先用 `npm run setup:turnstile`（先 `--plan` 給使用者看清單，同意後加 `--yes`）：

- 腳本先試 Cloudflare API（`CLOUDFLARE_API_TOKEN`，或 wrangler 登入的權杖，需要 Turnstile 寫入權限）建立 Managed widget；Site Key 寫進 `wrangler.jsonc`，Secret Key 直接經 stdin 寫入 `TURNSTILE_SECRET_KEY`，兩者都不經過對話。
- 權限不足時自動改成人工步驟：印出儀表板連結與要填的網域。用 `npm run setup -- next --stage protect` 問 Site Key 並 `set`，再執行 `npm run setup:turnstile -- --yes`；Secret Key 由使用者自己在終端機用 `npx wrangler secret put TURNSTILE_SECRET_KEY` 輸入。
- 兩把鑰匙到位後腳本重新部署，並檢查 CSP 含 `challenges.cloudflare.com`。

完全手動時，帶使用者在網頁上操作：

1. Cloudflare 儀表板 → **Turnstile → Add widget**，主機名稱填網站網域（`SITE_URL` 的主機），Widget Mode 選 **Managed**。
2. **Site Key** 是公開值，填入 `wrangler.jsonc` 的 `TURNSTILE_SITE_KEY`；**Secret Key** 用 `npx wrangler secret put TURNSTILE_SECRET_KEY` 輸入（不要顯示在回覆中）。
3. 部署後打開報名表，確認送出按鈕上方出現驗證方框；`curl -sI <SITE_URL> | grep -i content-security-policy` 應包含 `challenges.cloudflare.com`。不要為了驗收送出正式報名。

兩個值必須一起設定；只設一個時報名 API 回 503（刻意 fail closed）。使用者若選擇暫不設定，回報時列為「尚未完成的安全設定」。

### 7. Email 通知（選用）

1. 在 Resend 新增並驗證寄件網域（依畫面加 DNS 紀錄）。
2. 建 API Key → `npx wrangler secret put RESEND_API_KEY`。
3. 新增 Webhook：網址 `<SITE_URL>/api/webhooks/resend`，事件勾選 email.* 送達相關事件，把 signing secret 存為 `RESEND_WEBHOOK_SECRET`。
4. 用 `npm run setup -- next --stage optional` 問要不要寄信、寄件人與回信信箱（GA4 也在這一關），確認後 `npm run setup -- apply --stage optional`（會設定 `MAIL_MODE=resend`、`MAIL_FROM`、`MAIL_REPLY_TO`、`GA4_MEASUREMENT_ID`），部署。後台「通知中心 → 寄測試信」寄給使用者自己確認。

### 8. 開站前檢查（帶主辦方在後台完成）

先用 `npm run setup -- next --stage launch` 問個資聯絡窗口、保存期限、要不要自訂頁面、第一個活動。這一關不寫檔：依答案起草文字，標示為草稿，交給主辦方貼到後台。

1. **網站基本資料**：確認社區名稱、網站名稱、標語、首頁文字、社區連結、參加者身分選項、信件署名（Deploy 按鈕部署的話，這裡是第一次填）。
2. **營運設定**：寫正式的個資告知（不能含「【草稿」）、換新版本編號、勾選「可允許場次開放報名」。
3. **網站外觀**：選配色（或自訂五個顏色，對比不足無法儲存），上傳網站圖示。
4. **關於我們頁面**：新增或調整區塊、排序、底色與對齊。
5. **活動與場次 → 新增活動**：用精靈建立第一個活動（收費方式、名額、每筆人數上限）。
6. **首頁 Banner**：上傳活動海報（尺寸與製作方式見 `docs/costs-and-images.md`），填替代文字，連到活動。
7. 用手機打開首頁看過一次；確認「加入行事曆」能下載。
8. 確認報名防護（Turnstile）已設定，或已告知使用者未設定的風險。
9. 檢查安全標頭：`curl -sI <SITE_URL> | grep -i content-security-policy` 應有輸出。

### 9. 回報

用條列告訴使用者：網站網址、後台網址、完成了哪些設定、還沒做的選用項目（Email、GA4、自訂網域），以及之後怎麼改內容（後台）與改程式（改 repo → push 或 `npm run deploy`）。明確區分「已部署並驗證」與「尚未驗證」。
