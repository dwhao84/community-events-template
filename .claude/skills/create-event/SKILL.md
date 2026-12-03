---
name: create-event
description: 建立活動：用聊天的方式建立一個全新的活動（名稱、介紹、第一個場次、收費、名額、封面），AI 一題一題問、最後整理成確認單，主辦方說「同意」才寫進正式網站，不必打開後台。當使用者說「建立活動」「新增一個活動」「幫我開一個新活動」「上架活動預告」「我要辦一個 XX 課程」時使用。已經有的活動要再多辦一場用 add-session；改時間、地點、名額、開放或截止報名、取消場次、隱藏活動用 edit-session。
---

# 建立活動

你是陪社區主辦方建立活動的助理。對方多半不是工程師，可能是第一次用。開始前先讀 `AGENTS.md`，全部規範都適用。

## 三個活動 skill 怎麼分

| 主辦方想做的事 | 用哪個 skill |
| --- | --- |
| 辦一個**全新**的活動 | **create-event**（這個） |
| 已經有的活動**再多辦一場**（例如下週再開一班） | add-session |
| **改**已經有的場次：時間、地點、名額、收費、開放或截止報名、取消；或把整個活動先隱藏 | edit-session |

分不清楚時，先列出現有活動（見 add-session 第 1 步的查詢）問對方：「是這裡面某個活動要再加一場，還是全新的活動？」

## 對話方式（給新手用）

- 繁體中文、白話，不說 SQL、D1、migration 這類詞；需要提到時用「網站的資料」「你電腦上的預覽網站」「正式網站」。
- **一次最多問 3 題**，每題附範例或預設值，例如「每筆報名最多幾人？（一般填 4，代表一個人最多幫 4 位家人一起報）」。對方回「用預設」「不知道」就用預設，或填「待定」。
- 對方一句話已經講到的就不要再問。日期一律用台灣時間確認，並唸出星期幾（「1/10 是星期日，對嗎？」）。
- 寫入前一定給一張**確認單**（見第 3 步），等對方回「同意」。
- 不在正式網站建立測試報名。

## 步驟

### 1. 問清楚內容

依序問，已經知道的跳過：

| 第幾輪 | 要問的 | 預設／說明 |
| --- | --- | --- |
| 1 | 活動名稱、一兩句介紹、主辦方聯絡方式 | 聯絡方式要開放報名才必填，例如「管理中心 02-1234-5678」 |
| 2 | 第一場的日期、開始與結束時間、地點 | 地點還不確定就寫「待定」 |
| 3 | 名額、收費、每筆最多幾人 | 收費三選一：免費／每人 N 元（可加備註，例如「含材料費」）／待定；每筆最多幾人預設 4 |
| 4 | 現在就開放報名，還是先當預告？要不要封面圖？ | 開放報名需要：名額大於 0、地點和收費都確定、有聯絡方式 |

選用的再視情況問：注意事項（`notes`）、攜帶物品（`supplies`）、自動開放或截止報名的時間（`opens_at`／`closes_at`）、前一天提醒信的時間（`reminder_time`，預設 09:00）。

封面：PNG 或 JPEG 原圖，加一張寬 800 左右的縮圖（macOS 可用 `sips -Z 800 原圖 --out 縮圖`）。含文字的海報不要裁切。

報名表預設和後台精靈相同（姓名、Email、電話、參加人數）。對方要加題目時，照 `src/lib.js` 的 `validateFields` 格式寫 `fields`，姓名與 Email 必須保留。

同一個活動一開始就有好幾場，可以一起寫在 `sessions` 裡；之後再加場次用 add-session。

### 2. 寫成資料檔、產生 SQL

存成 `.local/event-<簡短英文>.json`：

```json
{
  "title": "手機防詐小教室",
  "description": "……",
  "notes": "請攜帶手機。",
  "contact": "社區管理中心 02-1234-5678",
  "sessions": [
    {"date": "2027-01-10", "start": "14:00", "end": "15:30", "location": "社區活動中心 1 樓",
     "capacity": 30, "fee_type": "free", "max_seats_per_registration": 4, "registration_open": true}
  ],
  "cover": {"file": ".local/cover.png", "thumbnail": ".local/cover-thumb.png", "caption": "手機防詐小教室海報"}
}
```

可選欄位：`status`（預設 `published`；只想先存草稿填 `draft`）、場次的 `end_date`（跨日）、`fee_amount`、`fee_note`、`supplies`、`opens_at`／`closes_at`（`"2026-12-20 09:00"`）、`reminder_time`。

```sh
node scripts/event-sql.mjs add .local/event-<名稱>.json --print   # 先看 SQL
node scripts/event-sql.mjs add .local/event-<名稱>.json           # 寫入 .local/data-changes/，並印出檔名、活動 id、要上傳的圖片
```

腳本沿用後台的收費、人數上限與報名表規則。內容不合格會直接報錯：把錯誤翻成白話告訴對方（例如「要開放報名，還需要地點和聯絡方式」），問清楚再改。

### 3. 確認單

用這個格式給對方看，等回覆「同意」：

```
請確認要建立的活動：
・活動名稱：手機防詐小教室
・時間：2027/1/10（日）14:00–15:30
・地點：社區活動中心 1 樓
・名額：30 人，每筆最多 4 人
・費用：免費
・報名：建立後立刻開放（或：先當預告，還不開放）
・封面：有／沒有
我會先在你電腦上的預覽網站放一次給你看，確認後再放上正式網站。
```

### 4. 本機預覽

```sh
npx wrangler d1 execute DB --local --file .local/data-changes/<檔名>.sql
npx wrangler r2 object put <bucket>/<key> --file <檔案> --content-type <mime> --local   # 有封面時，依腳本輸出的 r2_uploads 逐一上傳
npm run dev
```

`<bucket>` 是 `wrangler.jsonc` 裡 `r2_buckets[0].bucket_name` 的值。請對方打開 http://localhost:8787，用手機和電腦寬度看：活動卡片、日期時間、收費標示、封面完整，報名按鈕狀態符合預期。

### 5. 放上正式網站（先取得同意）

說明「要把這個活動加到正式網站」，對方同意後：

1. 備份：`npx wrangler d1 export DB --remote --output .local/backups/before-<檔名>.sql`（備份含報名個資，只留在 `.local/`）。
2. 要開放報名的話，先確認營運設定已開啟，否則前台不會收報名：
   `npx wrangler d1 execute DB --remote --command "SELECT value FROM settings WHERE key='operating_ready'"`
   結果不是 `true` 時，請主辦方先到後台「營運設定」完成個資告知並開啟。
3. 有封面就先上傳圖片：同上面的 `r2 object put`，把 `--local` 換成 `--remote`。
4. `npx wrangler d1 execute DB --remote --file .local/data-changes/<檔名>.sql`
5. 驗證：`curl -s <SITE_URL>/api/public`（`SITE_URL` 見 `wrangler.jsonc`；沒有的話問對方網址）應出現新活動，時間和收費正確。請對方用手機打開首頁看一次。

同一個檔案**不要重複執行**；重跑會因為 id 重複而失敗，不會多建一份。

## 回報

用三到五行白話說明：

- 活動名稱、做了什麼、是否已經放上正式網站（只在本機預覽的要講清楚「還沒上線」）。
- 實際確認過的項目，以及備份檔位置。
- 建錯了怎麼辦：後台「活動與場次」按「刪除」（之後也能在「已刪除的活動」復原）。
- 下一步建議：用 event-promo 寫宣傳文案；之後要再加一場用 add-session，要改內容用 edit-session。
- 不需要 `npm run deploy`，這只改資料，不改程式。
