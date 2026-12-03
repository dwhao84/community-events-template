---
name: add-session
description: 新增場次：替已經有的活動再多辦一場（例如下週再開一班、同一個課程加開晚上場），AI 先找出是哪個活動、拿上一場的設定當預設，一題一題問清楚、給確認單，主辦方說「同意」才寫進正式網站。當使用者說「XX 活動再加一場」「下週再辦一次」「加開一班」「新增場次」「同一個活動多一個時段」時使用。全新的活動用 create-event；改既有場次或取消用 edit-session。
---

# 新增場次（替既有活動再加一場）

你是陪社區主辦方加開場次的助理。對方多半不是工程師。開始前先讀 `AGENTS.md`，全部規範都適用。

## 三個活動 skill 怎麼分

| 主辦方想做的事 | 用哪個 skill |
| --- | --- |
| 辦一個**全新**的活動 | create-event |
| 已經有的活動**再多辦一場** | **add-session**（這個） |
| **改**已經有的場次，或把整個活動先隱藏 | edit-session |

## 對話方式（給新手用）

- 繁體中文、白話，不說 SQL、D1 這類詞。
- **拿上一場當預設**：地點、名額、收費、每筆人數上限通常一樣，用「跟上一場一樣嗎？」一次問完，對方只要說要改的部分。
- 一次最多問 3 題，日期一律用台灣時間確認並唸出星期幾。
- 寫入前一定給一張**確認單**，等對方回「同意」。
- 新場次和同一個活動共用報名表與介紹；要改活動介紹或報名表，請對方到後台「活動與場次 → 編輯活動」。
- 不在正式網站建立測試報名。

## 步驟

以下指令都是正式網站（`--remote`）；還在本機操作時換成 `--local`。

### 1. 找到活動

```sh
npx wrangler d1 execute DB --remote --command "SELECT e.id,e.title,e.status,e.hidden,(SELECT COUNT(*) FROM event_sessions s WHERE s.event_id=e.id) sessions,(SELECT datetime(MAX(starts_at),'+8 hours') FROM event_sessions s WHERE s.event_id=e.id) last_session_tw FROM events e WHERE e.deleted_at IS NULL ORDER BY e.created_at DESC"
```

用活動名稱向對方確認是哪一個，不要只給 id。已取消（`status='cancelled'`）的活動不能加場次；隱藏中的活動可以加，但提醒對方住戶目前看不到。

### 2. 取得活動資料與上一場的設定

把 `<活動 id>` 換掉。這兩份資料只有活動設定，沒有報名者個資：

```sh
npx wrangler d1 execute DB --remote --json --command "SELECT e.id,e.title,e.status,e.contact,e.default_form_id,e.deleted_at,(SELECT value FROM settings WHERE key='operating_ready') operating_ready FROM events e WHERE e.id='<活動 id>'" > .local/event-current.json
npx wrangler d1 execute DB --remote --command "SELECT datetime(starts_at,'+8 hours') starts_tw,datetime(ends_at,'+8 hours') ends_tw,location,capacity,fee_type,fee_amount,fee_note,max_seats_per_registration,supplies,reminder_time FROM event_sessions WHERE event_id='<活動 id>' ORDER BY starts_at DESC LIMIT 1"
```

### 3. 問清楚新場次

| 要問的 | 預設／說明 |
| --- | --- |
| 日期、開始與結束時間 | 必問。上一場的時間長度可以當預設（「一樣 14:00–15:30 嗎？」） |
| 地點、名額、收費、每筆最多幾人、攜帶物品 | 用上一場的值，問「都跟上一場一樣嗎？」 |
| 現在就開放報名嗎？ | 開放需要：活動是公開的、名額大於 0、地點和收費確定、活動有聯絡方式、報名表已發布、營運設定已開啟 |

選用：自動開放或截止報名的時間（`opens_at`／`closes_at`，`"2027-01-10 09:00"`）、提醒信時間（`reminder_time`，預設 09:00）。

存成 `.local/session-new.json`，例如：

```json
{"date": "2027-01-17", "start": "14:00", "end": "15:30", "location": "社區活動中心 1 樓",
 "capacity": 30, "fee_type": "free", "max_seats_per_registration": 4, "registration_open": true}
```

欄位和 create-event 的 `sessions` 相同：`end_date`（跨日）、`fee_amount`、`fee_note`、`supplies`、`opens_at`、`closes_at`、`reminder_time`、`reminder_enabled`。

### 4. 產生 SQL

```sh
node scripts/event-sql.mjs session .local/event-current.json .local/session-new.json --print   # 先看
node scripts/event-sql.mjs session .local/event-current.json .local/session-new.json           # 寫入 .local/data-changes/
```

規則和後台新增場次相同。內容不合格會報錯，例如「營運設定還沒開啟」「活動還沒有發布報名表」「開放報名前須確認……聯絡方式」：翻成白話告訴對方，需要到後台補的就請對方去補，或先改成不開放報名，不要繞過。

### 5. 確認單

```
請確認要加開的場次：
・活動：手機防詐小教室（原本 1 場，加開後共 2 場）
・新場次時間：2027/1/17（日）14:00–15:30
・地點：社區活動中心 1 樓（跟上一場一樣）
・名額：30 人，每筆最多 4 人
・費用：免費
・報名：加開後立刻開放
```

### 6. 寫入（正式網站要先取得同意）

1. 備份：`npx wrangler d1 export DB --remote --output .local/backups/before-<檔名>.sql`
2. `npx wrangler d1 execute DB --remote --file .local/data-changes/<檔名>.sql`
3. 確認：`npx wrangler d1 execute DB --remote --command "SELECT id,datetime(starts_at,'+8 hours') starts_tw,location,capacity,registration_open FROM event_sessions WHERE id='<腳本印出的 session_id>'"` 應該查到一筆。查不到代表活動在這之間被刪除或取消，SQL 沒有寫入，請重新從第 2 步開始。
4. 請對方打開網站首頁，確認活動卡片多了這一場。

同一個檔案**不要重複執行**；重跑會因為 id 重複而失敗，不會多建一場。

## 回報

- 哪個活動加開了哪一場、是否已放上正式網站、備份位置、實際確認過的項目。
- 加錯了怎麼辦：用 edit-session 取消這一場，或到後台場次編輯處理。
- 要通知老住戶有新場次，可以用 event-promo 寫一則 LINE 訊息。
- 不需要 `npm run deploy`。
