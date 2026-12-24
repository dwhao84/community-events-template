# 貢獻指南

謝謝你願意幫忙改進這個模板。回報問題、修正錯字、補文件、改功能都歡迎。

開發規範、專案架構與驗收清單以 [`AGENTS.md`](AGENTS.md) 為準；本文件只說明貢獻流程。只是想用模板架自己的社區網站，不需要貢獻程式，請看 [`README.md`](README.md)。

## 回報問題與建議

到 [Issues](https://github.com/dwhao84/community-events-template/issues) 開一則，盡量寫清楚：

- 做了什麼、預期看到什麼、實際看到什麼。
- 發生在居民網站還是管理後台、使用的裝置與瀏覽器、畫面寬度。
- 部署方式（Deploy 按鈕、`deploy:first` 或本機）。

想加較大的功能，請先開 issue 討論，再開始寫。

這是公開的 repo。issue、PR 與截圖裡**不要放**真實姓名、電話、Email、報名資料、密碼、權杖、API 金鑰或 Cloudflare 帳號 ID；示範資料請用虛構內容與 `example.com`。

如果發現安全漏洞，請不要在公開 issue 寫出重現方式；先開一則不含細節的 issue，請維護者提供私下聯絡方式。

## 本機開發

需要：

- Node.js 22.13 以上
- [pnpm](https://pnpm.io/installation)
- `sqlite3`（`check` 會用到；macOS 內建）

先在 GitHub 上 fork，再取得程式並啟動：

```sh
git clone https://github.com/<你的帳號>/community-events-template.git
cd community-events-template
pnpm install
pnpm run setup:local -- --with-sample
```

`setup:local` 會產生 `.dev.vars`、套用本機資料庫 migration、匯入示範活動並啟動網站，不會連到任何遠端資源。啟動後打開 <http://localhost:8787>；後台在 `/admin/`，用 `.dev.vars` 裡的 `LOCAL_ADMIN_TOKEN` 登入。

## 修改時注意

以下是最常踩到的幾點，完整規則見 [`AGENTS.md`](AGENTS.md)：

- **沒有建置步驟**：`public/` 是靜態檔，`src/` 是 Worker 程式。
- **程式風格**：原始碼採精簡寫法。延續周圍的風格，不要重新排版整個檔案。
- **語言**：居民看到的文字使用繁體中文。
- **社區專屬內容**：不要寫死在程式或 HTML，放進 `site.config.json` 或讓主辦方在後台編輯。
- **資料庫**：新增編號接續的 migration，不要修改舊檔。
- **安全**：不得把個資寫進日誌、網址或分析事件；不得為了版面加入 inline style 或放寬 CSP。
- **配色**：藍、綠色系使用既有的 CSS 變數；新增色碼後執行 `node scripts/themes.mjs`。
- **AI skill**：`.claude/skills/` 與 `.agents/skills/` 的同名檔案內容要一模一樣。

## 送出前檢查

改到程式時，`check` 必須全部通過：

```sh
pnpm run check
```

它會檢查設定檔、語法、單元測試，以及資料庫的容量與每筆人數上限。修正錯誤或改變行為時，請一併補上測試（`tests/*.test.mjs`）。不要為了讓測試通過而放寬測試、觸發器或 migration。

整合測試不在 `check` 裡。改到 API 或報名流程時，在 `pnpm run dev` 開著的情況下另外執行（只能對本機執行，會在本機資料庫建立一個測試活動）：

```sh
TEST_ADMIN_TOKEN=<LOCAL_ADMIN_TOKEN 的值> node tests/integration.mjs
```

改到介面或樣式時，請在 390px、768px、1280px 寬度看過（手機版另外確認 320px），並在 PR 附上手機與桌面的截圖。其他斷點與要檢查的流程見 [`AGENTS.md`](AGENTS.md#修改後的驗收)。

只改文件不需要跑程式測試。

## 分支、commit 與 PR

1. 從最新的 `main` 開分支，名稱用 `feat/`、`fix/`、`docs/` 或 `chore/` 開頭，例如 `fix/onsite-checkin-time`。
2. 一個 commit 只做一件事。訊息用一句話說明改了什麼，需要時在內文補充原因。
3. 只加入要提交的檔案。`.dev.vars`、`.local/`、`.wrangler/` 絕對不能提交。
4. 向 `main` 開 PR，內文寫：
   - 改了什麼、為什麼；
   - 實際做過的驗證；
   - 沒有驗證的項目；
   - 合併後需不需要重新部署。
5. GitGuardian 安全檢查通過、維護者審查後合併。

如果 GitGuardian 指出秘密外洩，請立即撤銷並更換那個秘密；只刪掉 commit 不夠。

## 授權

送出貢獻即表示你同意以本專案的 [MIT 授權](LICENSE) 釋出你的修改。
