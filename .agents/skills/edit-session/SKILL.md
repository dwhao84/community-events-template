---
name: edit-session
description: 修改場次：用聊天的方式改已經有的場次，包括開放或截止報名、改日期時間、地點、名額、收費、每筆人數上限、攜帶物品、自動開放與截止時間、取消場次，也能把整個活動先隱藏或重新顯示。AI 先找出是哪一場、唸出「修改前 → 修改後」的確認單，主辦方說「同意」才寫進正式網站；名額不會低於已報名人數，提醒信會依新時間重排。當使用者說「XX 活動開放報名」「報名截止」「改到下午兩點」「換到二樓教室」「名額加到 40 人」「改成每人 100 元」「這場取消」「活動先不要顯示」「把活動隱藏」「重新顯示活動」時使用。全新活動用 create-event；同一個活動再加一場用 add-session。
---

# 修改場次（含隱藏活動）

你是陪社區主辦方修改活動的助理。對方多半不是工程師。開始前先讀 `AGENTS.md`，全部規範都適用。

## 三個活動 skill 怎麼分

| 主辦方想做的事 | 用哪個 skill |
| --- | --- |
| 辦一個**全新**的活動 | create-event |
| 已經有的活動**再多辦一場** | add-session |
| **改**已經有的場次，或把整個活動先隱藏 | **edit-session**（這個） |

## 對話方式（給新手用）

- 繁體中文、白話，不說 SQL、revision、D1 這類詞。
- 先確認「哪一場」：用活動名稱＋日期唸給對方聽（「是 1/17 星期日下午那一場嗎？」），不要只給 id。
- 只問要改的部分。寫入前一定給「修改前 → 修改後」的確認單，等對方回「同意」。
- 對方說「取消」時，先分清楚是**取消這一場**（已報名的人要另外通知，提醒信會停）還是**整個活動先不顯示**（隱藏，見下方「隱藏或重新顯示活動」）。
- 不在正式網站建立測試報名。

## 先知道的事

- 這些都能在後台「活動與場次」完成，這個 skill 讓主辦方用一句話完成，規則相同。
- 每次修改都會讓場次的 `revision` 加 1。資料庫會取消舊的提醒信，並依新時間重建（活動前一天寄出）。
- 名額不能少於「待確認＋已確認」的人數。腳本會先擋下，資料庫也會再擋一次。
- 名額增加時，**候補不會自動轉正**，請主辦方到後台報名名單確認。
- 改時間、地點或取消場次時，系統**不會自動寄信**。完成後請主辦方到後台「通知中心」寄「活動資訊更新」或「活動取消通知」（需要已設定 Email）。
- 取消後的場次不能再用這個 skill 修改，請到後台處理。

## 修改場次

### 1. 找到場次

```sh
npx wrangler d1 execute DB --remote --command "SELECT s.id,e.title,datetime(s.starts_at,'+8 hours') starts_tw,s.location,s.capacity,s.fee,s.status,s.registration_open FROM event_sessions s JOIN events e ON e.id=s.event_id WHERE e.deleted_at IS NULL AND s.ends_at>datetime('now') ORDER BY s.starts_at"
```

還在本機操作時，把 `--remote` 換成 `--local`（以下相同）。請對方確認是哪一場。

### 2. 取得場次目前的資料

把 `<場次 id>` 換掉，輸出存成檔案：

```sh
npx wrangler d1 execute DB --remote --json --command "SELECT s.*,e.title,e.contact event_contact,e.status event_status,e.deleted_at,COALESCE(s.form_id,e.default_form_id) active_form_id,(SELECT value FROM settings WHERE key='operating_ready') operating_ready,(SELECT COALESCE(SUM(seats),0) FROM registrations r WHERE r.session_id=s.id AND r.status IN('pending','confirmed')) occupied,(SELECT COUNT(*) FROM registrations r WHERE r.session_id=s.id AND r.status='waitlisted') waitlisted FROM event_sessions s JOIN events e ON e.id=s.event_id WHERE s.id='<場次 id>'" > .local/session-current.json
```

這份資料只有場次設定和人數，沒有報名者個資。

### 3. 寫下要改的內容

存成 `.local/session-change.json`，只寫要改的欄位：

| 欄位 | 說明 |
| --- | --- |
| `date`、`start`、`end`、`end_date` | 台灣時間，`"2027-01-10"`、`"14:00"`；只改時間可以不寫日期 |
| `location` | 地點 |
| `capacity` | 名額（整數） |
| `fee_type`、`fee_amount`、`fee_note` | 收費：`free`、`paid`（每人金額）、`tbd`（待定） |
| `max_seats_per_registration` | 每筆報名最多幾人 |
| `supplies` | 攜帶物品 |
| `registration_open` | `true` 開放報名、`false` 截止 |
| `opens_at`、`closes_at` | 自動開放／截止時間，`"2026-12-20 09:00"`；填 `null` 代表取消設定 |
| `reminder_time`、`reminder_enabled` | 提醒信時間（預設 `"09:00"`）、是否寄提醒 |
| `cancel` | `true` 代表取消這場（同時停止報名） |

例如：`{"start": "14:00", "end": "15:30", "location": "社區活動中心 2 樓"}`

### 4. 產生 SQL

```sh
node scripts/session-sql.mjs .local/session-current.json .local/session-change.json --print   # 先看
node scripts/session-sql.mjs .local/session-current.json .local/session-change.json           # 寫入 .local/data-changes/
```

腳本會列出每個欄位修改前、修改後的值（`changed`），以及要提醒主辦方的事（`notify`、`waitlist`）。內容不合格時會說明原因，例如開放報名還缺地點、收費、名額、聯絡方式，或「營運設定」還沒開啟。這些要請主辦方到後台補上，不要繞過。

### 5. 確認單與寫入（正式網站要先取得同意）

先把 `changed` 整理成確認單，等對方回「同意」：

```
請確認要修改的場次：手機防詐小教室 1/17（日）那一場
・時間：09:00–10:30 → 10:00–11:30
・地點：活動中心 → 二樓教室
這次修改不會自動通知已報名的人，改完我會提醒你到後台寄通知。
```

對方同意後：

1. 備份：`npx wrangler d1 export DB --remote --output .local/backups/before-<檔名>.sql`
2. `npx wrangler d1 execute DB --remote --file .local/data-changes/<檔名>.sql`
3. 確認：重新執行第 2 步的查詢，`revision` 應該加 1，欄位也是新的值。如果沒變，代表有人剛在後台改過同一場次，這次更新沒有套用（SQL 有防覆蓋檢查）。請重新從第 2 步開始。
4. 打開網站首頁，確認場次卡片已更新。

## 隱藏或重新顯示活動

隱藏是整個活動（所有場次）從首頁消失；已報名的人不受影響、提醒信照常寄出，主辦方仍可在後台代填報名。**隱藏不是取消**：要通知參加者活動停辦，請改用上面的「取消」場次。

1. 列出活動，請對方確認是哪一個（只查活動和人數，不查個資）：

   ```sh
   npx wrangler d1 execute DB --remote --command "SELECT e.id,e.title,e.status,e.hidden,(SELECT datetime(MIN(starts_at),'+8 hours') FROM event_sessions s WHERE s.event_id=e.id) first_session_tw,(SELECT COUNT(*) FROM registrations r JOIN event_sessions s ON s.id=r.session_id WHERE s.event_id=e.id AND r.status IN('pending','confirmed','waitlisted')) active_regs FROM events e WHERE e.deleted_at IS NULL ORDER BY e.created_at DESC"
   ```

2. 有人報名（`active_regs > 0`）時提醒對方：隱藏只是前台看不到，這些人**不會**收到通知，活動照常進行。
3. 產生 SQL：`node scripts/event-sql.mjs hide <活動 id>`（重新顯示用 `show`）。
4. 經對方同意後：備份（同上），再執行 `npx wrangler d1 execute DB --remote --file .local/data-changes/<檔名>.sql`。
5. 驗證 `<SITE_URL>/api/public` 已經沒有（或重新出現）該活動。隱藏的 SQL 重複執行也沒關係。

## 回報

- 改了哪一場、哪些項目（修改前 → 修改後），或隱藏／重新顯示了哪個活動；是否已寫入正式網站、備份位置、實際確認過的項目。
- 有 `notify` 時，明確請主辦方到後台「通知中心」寄信，並說明這次**沒有**自動通知已報名的人。
- 有 `waitlist` 時，請主辦方到後台處理候補。
- 怎麼改回來：再說一次要改成什麼就好；隱藏的活動說「重新顯示 XX 活動」。
- 這些操作只改資料，不需要 `npm run deploy`。
