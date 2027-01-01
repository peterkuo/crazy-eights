# 專案交接（`crazy-eights`）

## 目標與使用情境
- 撲克牌類家族第 19 款作品「瘋狂八點 (`crazy-eights`)」：2～4 人全球經典同花同點變色出牌撲克（預設 4 人），涵蓋經典原版（僅 8 萬用變花色）與進階功能版（2 罰抽＋疊加開關、J 跳過、Q 反轉、選用 ♠Q 罰抽 5）、單機對電腦、同機傳玩（全螢幕防偷窺遮罩）、線上零信任 P2P（4 碼房號＋QR＋最多 8 人唯讀觀戰）。
- 純休閒免費娛樂定性（虛擬計分，零真實金錢、零賭博）。

## 使用者已確認的偏好、專案例外及原因
- 依使用者指令採「GitHub 建倉冷卻策略」：已完成全部實作、6 道品質驗收與**本機 Git 初始提交（`main` 分支，工作區乾淨）**，**暫不執行 `gh repo create`**。
- 嚴格對齊 `POKER-GAME-SPEC.md` 10 項憲法核對清單，零省略。

## 檔案分工、資料保存、版本與快取機制
- 核心引擎：`crazy8-core.js`（純確定性狀態機、2–4P、Classic/Action/♠Q5、抽牌模式、重洗、Stalemate 計分、`exposedVoids` 缺門推論、`CRAZY8-RECORD v1`、10 題殘局、嚴格 `makeVisibleState` 視野隔離）。
- AI 與評估：`crazy8-ai.js`（Lv.1–Lv.6、缺門信心衰減、零配置迴圈外預抽 CRN 模擬、`evaluatePosition`）。
- 家族四件套：`poker-cards.js`、`mental-poker.js`（257-bit $Q_p$ SRA Mode A + Mode B 逐張翻開＋棄牌重洗驗牌）、`p2p-net.js`（獨立前綴 `taione-c8s-`、離線排除）、`qr.js`。
- 介面與語系：`index.html`、`style.css`、`app.js`、`locales.js`（完整 18 語系）。
- 儲存鍵：`crazy-eights:state:v1`（`schemaVersion: 1`，單機 `soloScores` 與多人 `multiScores` 分離，讀寫皆包 `try/catch`）。
- 版本與快取：`version.js`（`v002`）、`sw.js`（隔離瀏覽器自動更新與安裝版手動更新）、`offline.html`（排除 `site.js`/`download.js`/`versions.js`/`p2p-net.js`，保留 R042 `moreApps` 與許願箱連結白名單）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產生 `offline.html`，已通過 `verify.mjs` 與實機 `file://` 煙霧測試。
- 授權：MIT License © 2026 TaiOne；圖示由 `tools/gen-icons.mjs` 程序化生成，零外部圖片或 CDN。

## 本次更新的通用偏好與範本同步狀態
- 已完整納入 R042 純文字 `v001 by TaiOne`、`moreApps` 連結、全站統一意見許願箱連結（`https://peterkuo.github.io/webApps/feedback/?app=crazy-eights&v=v001&lang=...`）與離線白名單、`<details id="versions">` 包進 `<!-- web:install -->`、零 `location.reload`（一律 `location.replace(location.href)`）、`directory-names.json` `en="Crazy Eights Classic"` 等防撞名。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- **尚未登記**（冷卻期暫緩建倉推送；待總控窗口統一補建倉、推送並同步 `webApps`）。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location C:\projects\webApp\crazy-eights
node tools/gen-icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs crazy-eights
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 150
node tools/test-e2e-edge.mjs
node tools/preview.mjs 4173
```

## 一鍵補發布指令（冷卻期結束後執行）
```powershell
# 1. 建立公開 GitHub Repo 並推送 main
Set-Location C:\projects\webApp\crazy-eights
gh repo create peterkuo/crazy-eights --public --source=. --remote=origin --push
gh repo edit peterkuo/crazy-eights --description "Classic 2-4 player Crazy Eights card game with Classic & Action variants (2/J/Q/Spade Q), suit-void tracker, Lv.1-6 CRN AI, 10 puzzles, and zero-trust Mental Poker P2P." --homepage "https://peterkuo.github.io/crazy-eights/"

# 2. 啟用 GitHub Pages (main root)
gh api -X POST repos/peterkuo/crazy-eights/pages -f "source[branch]=main" -f "source[path]=/"

# 3. 登記 Local 測試清單並同步公開目錄 webApps
Set-Location C:\projects\webApp\webapp-kit
node tools/catalog.mjs --add crazy-eights "瘋狂八點"
node tools/publish-app.mjs crazy-eights --sync --queue
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 目標儲存庫：`peterkuo/crazy-eights`（**待建倉**）
- 本機分支：`main`（初始提交完成，工作區乾淨）
- 正式網址（待發布）：`https://peterkuo.github.io/crazy-eights/`

## 已測項目與結果、實機待測項目
- 詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)（`stability-lint` 0/0、`verify.mjs` 16/16、Gate 1–6 全數 PASS）。
- 2026-12-26 七點式穩定性 QA 與千局無頭壓測（`tools/state-test.mjs`）：
  - 修復 5 類（7 處）問題（最小局部 Diff）：
    1. `crazy8-core.js`：`makeVisibleState` 修正 `♠Q` 攻擊時 `e.seat`（攻擊者）不等於 `e.penaltyVictim`（被害者）導致暗抽 `drewCards` 外洩給攻擊者的漏洞（`penaltyVictim !== e.seat` 一律清空 `drewCards`）。
    2. `crazy8-core.js`：核心補上 `roundNo`、`seq`、`controllerEpoch`、`seenReqIds`（上限 64 筆純 JSON），將冪等性／舊 `roundNo`／舊 `seq`／舊 `controllerEpoch` 檢查移至 `phase === 'ended'` 終局判斷之前；並修補 `canDrawMore` 改讀 `stockCount ?? stock.length`、整數化 `initialMatchScores`、驗證 `seat`/`turn`/`activeSuit` 與 `importRecord` `initialHands` 型別。
    3. `app.js`：新增集中式 `cleanupP2P()`（離席／斷線／切換模式／載入殘局皆清 `aiTimer`、`p2pNet`、`p2pPeerSeats`、`p2pRole`、`p2pMySeat`、`p2pIsHost`、`p2pSyncedSeq`、`p2pSyncedRound`）；客端 `state_sync` 補上 `(roundNo, seq)` 亂序丟棄與 `Number.isInteger(assignedSeat)` 防護；`onPeerJoin`/`onPeerLeave` 遞增 `controllerEpoch` 與 `seq` 並清舊 `aiTimer`；`handleUndo`/`performSingleStepUndo`/`handleRedo` 還原快照後覆寫單調遞增 `seq`/`controllerEpoch`；`maybeScheduleAI` 綁定 `(roundNo, seq, controllerEpoch)`；`executeAction` 遇 `deduped`/`stale` 提前返回避免重複計分並附加 `reqId`；`startP2PRound` 避免 `flipped === null` 塞入重複假牌 `0`；`renderEvalPanel` 同步阻擋 `curtainPending` 防偷窺期間外洩評估。
    4. `p2p-net.js`：`ws.onclose` 與 `close()` 清空 `heartbeatTimer`；觀戰者過濾改採 fail-closed 內建黑名單（不單獨依賴 `root.MentalPoker`）。
  - 驗證結果：`node tools/state-test.mjs` → `PASS: [crazy-eights] 1000 games, 0 errors`；`offline.mjs` 重建成功；`verify.mjs` 16/16；`stability-lint` 0 error / 0 warn；`test-differential.mjs` 400 局（23,706 步）PASS；`test-properties.mjs` PASS；`test-crypto-p2p.mjs` PASS；`test-mutation.mjs` 12/12 KILLED。
  - [KNOWN_BUGS_CANDIDATE] [攻擊罰抽歷史紀錄暗牌外洩] 攻擊牌觸發他家罰抽（如 ♠Q +5）時，歷史紀錄若以 `e.seat` 記攻擊者而 `drewCards` 存被害者暗抽牌，出口過濾僅比對 `e.seat === viewerSeat` 會將被害者新牌外洩給攻擊者 -> 對 `e.penaltyVictim != null && e.penaltyVictim !== e.seat` 一律清空 `drewCards`（並於 `state-test.mjs` 斷言攻擊者與觀戰者皆為空陣列）。
- 2026-12-26 依 `docs/REVIEW.md` 完成 `v002` Top 3 與關鍵 Bug 修繕：
  - **P2P 誠實標示與連線修補**：將 `#cryptoBadge` 與 P2P/Help/README 說明誠實改標為「房主代發（本機 SRA）/ Host Dealt (Local SRA)」並移除未實作的 90 秒重連宣稱；新增 `?room=XXXX` 受邀直連彈窗（`#inviteDialog`）；補齊 `joinP2PRoom()` 雙向悔棋（`undo_req`/`undo_resp`）與 `assistPolicy` 同步、阻擋非房主重開局；`#ioImportBtn` 匯入牌譜後補呼叫 `maybeScheduleAI()`。
  - **出牌與殘局手感**：非 8 合法牌改為單擊直出，選 8 專屬喚起花色條並將 `#primaryActionBtn` 改為選 8 時的「取消 8」（消除 disabled 死邏輯）；手上有牌時點擊抽牌堆／抽牌鈕改給明確 Toast 說明；`#puzzleBanner` 新增「↺ 重試」鈕且答錯不推進盤面；新增 `#actionFeed` 動作摘要條避免 AI 連出蓋掉提示；`#resetScoreBtn` 補上 3 秒二次確認防誤觸（R099）。
  - **手機空間與設定去工程味**：手機版 `.player-hand` 改為微負邊距局部疊牌（`-18px`）並壓縮上下留白；`#modeDialog` 於 Solo 模式隱藏 `#seatConfigBox`、預設隱藏 `Transport`（僅 `?debug=1` 顯示）、同步 `#presetSegRow` 高亮並於 Classic 停用 Action 勾選。
  - **驗證結果**：`node tools/offline.mjs` 重建成功；`node --test tools/verify.mjs` 16/16 PASS；`stability-lint` 0 error / 0 warn；`state-test.mjs` 1000 games 0 errors；`test-e2e-edge.mjs` PASS（含 `?room=` 直連彈窗與雙視窗 P2P）；`stability-smoke` 5/5 gates PASS。
- 2026-12-27 依最新 `POKER-GAME-SPEC.md` 完成 UI/Layout 規範對齊：
  - **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**：透過 CSS Grid 與 `.workspace { display: contents }`（零重複 DOM id）將 `.topbar` 收進右側欄（`308px–344px`）最上方，左側牌桌佔 `912×782`（約 71% 寬、100% 滿高），並依視窗放大牌庫／棄牌／花色盤／手牌比例，手機 `390×844` 維持原頂列與 4 分頁。
  - **18 語系方位家別標示**：於 `locales.js` 補齊 `seatSouth`/`seatWest`/`seatNorth`/`seatEast`/`seatYou`/`closeLabel` 全 18 語系；`app.js` 統一於牌桌座位、單局與多局計分板、出牌紀錄、缺門清單、座位設定與結算明細標示玩家方位（例：「南家（你）」/`South (You)` 對齊西／北／東；2 人局南／北、3 人局南／西／東、4 人局南／西／北／東）。
  - **Pointer-Events 隔離與座標 Hit-Test**：為 `.last-played-slot`、`.empty-card-slot`（含 `z-index: 0`）、`.pcard-svg`、`.eff-pip`、`.stock-back`、`.stock-count` 加上 `pointer-events: none`，`.card-btn` 顯式 `pointer-events: auto`；於 `tools/test-e2e-edge.mjs` 補上桌機手牌／牌庫與手機微疊手牌之 `document.elementFromPoint(x, y)` 驗證。
  - **消滅偽按鈕與結算 `×` 關閉鍵**：`#evalStatusTag` 由 `<span>` 改為可點擊切換評估開關的 `<button>`（同步 `aria-pressed` 與 `.status-toggle-btn` 樣式）；`#roundResult` 新增右上低調 `×` 關閉鍵（`#resultCloseBtn`），關閉後顯示 `#showResultChip` 供檢視殘餘牌面或重新開啟結算。
  - **驗證結果**：`node tools/offline.mjs` 重建成功；`node --test tools/verify.mjs` 16/16 PASS；`stability-lint` 0 error / 0 warn；`node tools/test-e2e-edge.mjs` PASS（`desktop(1280x800)=0px+fullLeft(912x782)`、`compass=OK`、`eval-pill-toggle=OK`、`result-x-close=OK`、`hit-test=OK`、`mobile(390x844)=0px`、`p2p-dual-tab=AWNY(SRA)`、`ar-rtl/de=0px`、`offline-file=OK`、`errors=0`）。
- 2026-12-27（`v004`）完成 Wave 2 撲克家族對齊：`R163` 綠絨桌校準護眼配色（6 色票＋自訂調色盤＋深色記牌器／花色／缺門／結算牌卡／輸入框／評估 token 化、持久化、18 語系）、`☰ 模式`「連線大廳」標題與去工程腔文案、`#language` 移入 `？`（R100）、`#helpDialog` 移至首個 `<dialog>`（R168）、桌機可拖拉側欄 `#paneResizer` 與 `@container sidepane` 元件同步放大、`R105`/`R154`（`[hidden]` 限 `@media screen`、`#appToast` 預設 `display:none` 錨定頂部安全區）與 `t()` 安全 fallback（R095）。
- 待實機：iPhone Safari PWA 安裝版、Android Chrome 跨網 WebRTC 實連。

## 已知限制與下一步
- 次要 15 語系目前核心介面／按鈕／更新／署名皆已完成翻譯，較長說明與殘局題庫描述先以英文備援，待轉正前補齊在地化長文。
- 冷卻期結束後依上方「一鍵補發布指令」補建倉、啟用 Pages 與 `webApps` 同步，並執行 `node tools/smoke.mjs --url https://peterkuo.github.io/crazy-eights/` 驗收正式站。

## 2026-12-29 · wave3 CRAZY-EIGHTS-P2-001

按原題修正操作區與顯示，保留原規則，逐項核對網頁與離線版。 Chrome 本機網頁與離線檔、專案測試 16 項通過，靜態檢查無新增錯誤或警告。v005 僅本機預覽，未提交、未發布。

## T5 靜態回測 · v005

已處理 clipboard-missing-execcommand、moreapps-id-nonstandard。Chrome 網頁與離線版、專案測試 16 項及 strict 通過。沿用本機候選，未提交、未發布。
