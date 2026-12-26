# 產品評審團審查意見：`crazy-eights`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**79 / 100**（🟡 75-89 堪用待打磨）｜美學 86 · 介面合理性 76 · 極簡 77 · 傳播 78 · 護城河 79
> 一句總評：單機引擎與 AI 達精品水準，但 P2P「零信任」實為 Host 代算、手機三排按鈕擠手牌，處於引擎滿分、連線與手感欠打磨的 79 分半完成態。

---

## 1. 一句總評與五維短評

> **總評（79 / 100 · 🟡 75-89 堪用待打磨）**：單機規則引擎、缺門推論與 1.92ms CRN AI 達到精品級水準，但標榜的「零信任 Mental Poker P2P」與「90 秒重連」在實作上其實是 Host 單機代算與斷線秒變 AI，加上 P2P 邀請連結斷鏈與手機版底部三排按鈕擠壓，讓好牌桌在關鍵互動處掉漆。

| 維度 | 分數 | 一句短評 |
| --- | :---: | :--- |
| **美學與視覺氣質** | **86** | 暖紙底色、四種護眼桌布與純幾何 SVG 撲克牌洗鍊耐看，可惜手機版上下 5 排控制列壓縮了牌桌呼吸感。 |
| **介面合理性與操作手感** | **76** | 中央花色輪盤 `#suitHub` 極為直覺，但單張出牌卻要點兩次、選 8 後 `Play` 鈕反灰、P2P 雙向悔棋與匯入 AI 殘局皆存在實作斷鏈。 |
| **80/20 極簡克制 (KISS)** | **77** | 首屏零遮罩 1 秒開局很克制，但手機牌桌下方疊了 3 排 12 顆按鈕，且 `#modeDialog` 暴露了同瀏覽器分頁等工程術語與無效選項。 |
| **病毒傳播與分享動機** | **78** | 內建向量 QR、10 題可帶參數分享殘局與 4 碼開房，但透過 `?room=XXXX` 進站卻得自己摸進 `☰ Mode` 才找得到加入鈕，轉化直接腰斬。 |
| **差異化護城河** | **79** | 「缺門衰減推論＋52 張記牌＋L1–L6 CRN `◎ Eval`」對撲克玩家極具黏性，但把離線測試用的 `runFullProtocol` 直接當線上零信任宣傳，經不起拆解檢視。 |

---

## 2. 七問直擊

### 賣點是什麼？
**「帶專業記牌與 AI 實戰教練（4×13 缺門推論＋L1–L6 即時勝率評估）的離線可用瘋狂八點」**——最受益的是想從「看花色亂丟」進階到算剩餘 8 點、盯防下家缺門（Suit-Void Lock）與熟悉 Action 規則（`2/+2`、`J`、`Q`、`♠Q5`）的單機／同機休閒玩家。
但若把焦點放到「線上零信任 P2P 對戰」，現階段反而模糊且容易失信：該功能與家族其他作品套用同套樣板，但在 `crazy-eights` 上只做到了 Host 代算同步，並沒有真正發揮差異化優勢。

### 功能有達到宣稱嗎？（功能核實）
逐條比對 `README.md`、`docs/HANDOFF.md` 與介面控件後，發現**單機／AI 引擎 100% 貨真價實，但 P2P 與對話框連動有 5 處明確落差與漏接邏輯**：

1. **「Zero-Trust Mental Poker P2P」實為 Host 單機代算（高風險宣稱落差）**：
   - `mental-poker.js` 本身確實實作了 257-bit $Q_p$ SRA 加密與驗證，但 `app.js` 的 `startP2PRound()`（L390–427）只在 **Host 單一瀏覽器內**呼叫 `MP.runFullProtocol()` 一次性算出所有人的手牌與整副牌庫，把 `cryptoProofStatus` 設為 `'verified'`，接著 `broadcastP2PState()` 直接把 `cryptoStatus: 'verified'` 連同明文手牌透過 `state_sync` 廣播給遠端。
   - **結果**：遠端玩家從未產生自己的金鑰、從未交換過任何 SRA 密文或 `mp_card_key`，也未收到 `proof` 進行驗證，畫面上卻亮著綠色的 `SRA Verified`（`#cryptoBadge`）。
2. **「90s reconnect window」與「voluntary key handover」未接線**：
   - `p2p-net.js` 僅宣告了常數 `RECONNECT_WINDOW_MS = 90000`，`app.js` 的 `p2pDisconnectedNotice` 只寫了一行 `void p2pDisconnectedNotice` 避開 lint。當遠端斷線觸發 `onPeerLeave`（`app.js:1519`），Host 沒有倒數等待 90 秒，而是**當場把該座位改寫為 `ai` 並立刻由電腦接管出牌**；`onPeerJoin` 也沒有根據 `reconnectToken` 恢復原座位的機制。
3. **P2P 雙向悔棋與 Client 重開局失控**：
   - Host 端發起 `↶ Undo` 會廣播 `{ type: 'undo_req' }`，但 `joinP2PRoom()` 的 `onMessage`（`app.js:1566`）**只處理 `state_sync`**，完全沒有處理 `undo_req`！Guest 端不僅永遠看不到對方請求，Guest 本機點 `↺ New`（`#newRoundBtn`）也沒被阻擋或轉向，會直接本機重開脫離牌局。
   - 此外，`prefs.assistPolicy`（是否允許開 `◎ Eval`）沒有隨 `state_sync` 同步，Host 就算設定「Computer assist: Off」，Client 端仍可照樣開啟 `◎ Eval`。
4. **`#ioDialog` 匯入牌譜後輪到 AI 會卡死**：
   - 在 `ioImportBtn`（`app.js:1767–1781`）成功匯入 `CRAZY8-RECORD v1` 並還原 `state` 後，只呼叫了 `renderAll()`，**漏了呼叫 `maybeScheduleAI()`**。若匯入的局面剛好輪到 AI 座位，AI 會永遠停住不動，直到玩家按無效動作或重開。
5. **`#modeDialog` 的假控件與狀態不同步**：
   - 在 `Solo vs AI` 模式下，`#seatConfigBox` 依然開放玩家把 Seat 2/3/4 改選成 `Human`，但 `isHumanSeat(seat)`（`app.js:244`）在 `solo` 模式下直接寫死 `return seat === 0`，改了完全無效。
   - `openModeDialog()`（`app.js:1430`）未同步 `#presetSegRow` 的 `.active` 樣式，永遠預設高亮 `Classic`；手動把 `#rRuleMode` 切回 `classic` 時，`#rStackTwos` 與 `#rSpadeQ5` 的勾選框不會自動解除或停用。
   - 選了萬用牌 `8` 之後，下方的 `Play`（`#primaryActionBtn`）會變為 `disabled`（`app.js:874`），導致事件處理裡替 `8` 準備的 `showToast(t('chooseSuitPrompt'))` 成為永遠不會執行的死邏輯。

### 操作方式、任務流程與介面配置合理且最佳化了嗎？
- **一般玩家單機主流程（打開 → 選牌 → 出牌／抽牌 → 結算）**：
  - **手牌雙點擊冗餘**：瘋狂八點一次只出一張牌（不像大老二需要組合多張牌），但 `renderSelfAndHand()`（`app.js:833`）強制「點第一下浮起選中 → 再點第二下或按 `#primaryActionBtn` 才出牌」。手機單手操作時，既已把非法牌灰掉（`opacity: 0.42`），普通牌再多一次確認反而是多餘阻力（若怕誤觸，應只對「萬用 8」保留選後挑花色確認）。
  - **「有牌強制必出」無回饋**：`crazy8-core.js:730` 規定手上有合法牌（包含永遠合法的 8）就不允許抽牌，此時 `#drawPileBtn` 與 `#drawPassBtn` 同時被 `disabled`。新手想留 8 改去點中央牌堆時只覺得「按鈕壞了、怎麼點都沒反應」，至少應保留點擊回饋或 toast 提示「有牌可出時不可抽牌（含萬用 8）」。
  - **AI 連環動作訊息被蓋掉**：`maybeScheduleAI()` 固定 `420ms` 出牌，但 `showToast()` 顯示 `1900ms`。進階模式下 AI 連續打出 `2` / `J` / `Q` / `♠Q` 時，警告 Toast 在 0.4 秒內被下一位 AI 覆蓋，手機玩家停在 `Table` 分頁幾乎看不清為何又被罰抽或跳過。
- **P2P 邀請與殘局主流程（斷鏈處）**：
  - **邀請連結斷鏈**：點擊 `?room=ABCD` 打開 App，`init()` 只默默把房號塞進隱藏在彈窗裡的 `#joinRoomInput`（`app.js:1803`），首屏照樣開出一局單機遊戲！被邀請的朋友完全不會發現自己該按 `☰ Mode` → `Online P2P` → `Join`。
  - **殘局試錯流程卡頓**：在 `#puzzleBanner` 模式下，玩家若沒打出題庫唯一預設解（例如 `p8` 手上有 `HK, HA, H3`，先試了 `HA`），系統彈出 `puzzleTryAgain` Toast 的同時卻**已推進牌局並改寫手牌**，不會自動復位，也沒在 Banner 放「重試本題」鈕（只放了 Hint），玩家還得自己去按 Undo。
- **手機單手拇指熱區 vs 空間配置**：
  - 底部同時堆疊了 `.player-hand` ＋ `.hand-actions`（4 顆）＋ `.mobile-quick-bar`（4 顆）＋ `.mobile-tabs`（4 顆），共 **3 排按鈕**壓在畫面底端；頂部 `.topbar` 折成 2 排，導致手機端中間牌桌只剩狹窄區間，手牌也採無重疊平鋪（每張 62px），罰抽後超過 6 張就得左右滑動才能看全。

### KISS 了嗎？最簡了嗎？
- **優點**：桌面版單頁雙欄、預設 1 秒可打、題庫／記錄／說明皆收入對話框，主視覺沒有教學遮罩干擾。
- **還可以再減法的地方**：
  1. **手機版重複控制列**：`Undo`、`Eval`、`New`、`Mode` 既在桌面右側工具列出現，又在手機手牌正下方塞成 `.mobile-quick-bar`，讓拇指操作區出現 12 顆按鈕。其實 `Eval` 本來就在底部 `.mobile-tabs` 有獨立分頁，放進分頁頁首或把 `New / Mode` 合併即可減少一層排擠。
  2. **去工程師腔**：`#modeDialog` 裡直接露出「Transport: WebRTC (PeerJS Cloud) / Same-Browser Tabs」，一般玩家根本不知道什麼是 PeerJS Cloud 或同瀏覽器分頁測試（那是 E2E 測試用開關）；`#shareDialog` 裡的「Copy Record」複製出來是給機器讀的 `CRAZY8-RECORD v1 {...}` JSON 文字，對想分享戰果的人來說太生硬；HTML 總計 62 顆按鈕與 12 個 `<select>`，多集中在設定彈窗與動態座位裡。

### 有更好的做法嗎？
1. **出牌交互分流（一鍵快出 + 8 點扇形挑花色）**：一般可出牌（非 8）**單擊直接出牌**，省去 50% 點擊次數；只有點擊萬用 **8** 時才浮起並展開 4 花色選擇條 `#actionChoiceBar`（或直接在牌面正上方顯示四色按鈕），同時移除對選 8 變成無效灰掉的 `#primaryActionBtn` 依賴，甚至可把桌面上幾乎多餘的「Play」鈕精簡掉。
2. **誠實且貫通的 P2P 體驗**：在未實際完成網路端點對點 SRA 換鑰前，建議先把 `#cryptoBadge` 文案改為誠實的「Host Shuffled」或補齊真正的雙向 `mp_card_key` 協議與 90 秒重連寬限條；同時偵測 `?room=XXXX` 時自動跳出「受邀加入房間 XXXX」一鍵確認彈窗（Join / Spectate），別讓使用者進站面對單機牌桌發呆。
3. **手機版手牌負邊距扇形重疊 + 合併工具列**：將 `.player-hand` 改為微負 `margin-left` 局部疊牌（保留左上角點數花色清晰可見），並把 `.mobile-quick-bar` 收斂成桌面左上的緊湊動作或精簡按鈕，把垂直空間還給牌桌與手牌。

---

## 3. 六大評審犀利點評

- **🎨 美學與視覺總監**：暖米紙配松林綠桌布加上純幾何 J/Q/K 向量牌面很有無印日用品的節制美感，但手機螢幕上下各兩三排按鈕把優雅的圓弧牌桌擠成一條扁縫，建議把 `.eff-pip` 貼紙收斂一點並還給牌桌留白。
- **🖐️ 互動／流程與介面合理性審查員**：點選普通牌還要點第二次才出、選了 8 下方 `Play` 鈕反而反灰、點 `?room=` 邀請連結還要自己進選單找輸入框、匯入輪到 AI 的牌譜會當場卡住——這些「每一個單獨看都不大、湊起來卻處處卡手」的斷鏈是本次最大扣分點。
- **✂️ 80/20 減法極簡師**：`#modeDialog` 裡放了連開發者才懂的 `Same-Browser Tabs` 傳輸選單，Solo 模式下還放著改了也沒用的 `#seatConfigBox`，手機底部更是疊了三排共 12 顆按鈕，請大刀把測試選項跟雙層確認砍掉。
- **🚀 病毒傳播與分享顧問**：你們花了大工夫做純前端 SVG QR Code 跟 10 題殘局分享，結果結算畫面按 Share 打開的只是首頁連結加一坨 JSON 記錄，朋友點 `?room=` 進來還不會自動彈加入提示——把「結算戰績文字卡」和「受邀自動彈窗」補上，分享轉化率立刻翻倍。
- **😈 魔鬼代言人**：這遊戲對外宣稱「Zero-Trust Mental Poker」和「90 秒重連視窗」，結果點進 `app.js` 一看，整副牌是在 Host 本機單人 `runFullProtocol()` 跑完再直接傳 `state_sync` 給大家、斷線零秒就變 AI，卻還亮個綠色 `SRA Verified` 徽章——這不是零信任，這是把密碼學測試模組拿來當裝飾品。
- **🎯 領域／目標族群專家**：4×13 記牌矩陣配 `exposedVoids` 衰減標記（「曾抽 N」）跟針對性防報單 AI 非常懂瘋狂八點玩家要什麼；但「手上有 8 就禁止抽牌」與 420ms AI 連出蓋掉 Toast 提示，會讓習慣留 8 或想看清誰吃了 `+2/+5` 的牌友感到混亂。

> **評審團觀點衝突處**：**🖐️ 互動審查員**主張單張出牌遊戲（非 8）應「單擊即出」以消除多餘確認，但 **🎯 領域專家**提醒手機小螢幕疊牌後誤觸率高，若改為單擊直出，至少必須讓手牌區夠寬或提供對 AI 一鍵無條件悔棋的即時補救（目前對 AI 悔棋確為即時無條件，足以支撐單擊直出）。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **【修補斷鏈 × 傳播翻倍】實作 `?room=` 受邀直連彈窗、P2P 雙向悔棋與匯入後 AI 續行**
   - **目標元素**：`app.js`（`init()`、`joinP2PRoom()`、`ioImportBtn`、`onPeerLeave`）＋ `#cryptoBadge` 文案。
   - **改法**：帶 `?room=XXXX` 進站時直接顯示精簡加入確認框（「加入房間 XXXX / 觀戰」）；在 `joinP2PRoom()` 補接 `undo_req` / `undo_resp` 並同步 `assistPolicy`；`ioImportBtn` 匯入成功後補呼叫 `maybeScheduleAI()`；若短期內不改寫為真正分散式換鑰，請把 `#cryptoBadge` 從 `SRA Verified` 誠實改為 `Host Dealt` 或明確標註協議範圍。
   - **爽度**：一次消滅 4 個實戰必撞的隱形 Bug，邀請朋友開局不再鬼打牆。

2. **【互動減壓 × 投入極小】單張牌「一鍵直出」、選 8 專屬喚起花色條，並修好殘局重試**
   - **目標元素**：`renderSelfAndHand()`、`#primaryActionBtn`、`#puzzleBanner`（`app.js` & `index.html`）。
   - **改法**：非 8 的合法手牌點擊一次立即出牌（或僅選中時按鈕明確標示「出 ♥K」），點擊 `8` 則直接展開 `#actionChoiceBar` 四花色按鈕並隱藏／調整無用的 `Play` 灰鈕；在 `#puzzleBanner` 旁邊加一顆「↺ 重試本題」按鈕，答錯一步時保留原題狀態不推進，或一鍵復位。
   - **爽度**：每局出牌點擊次數直接減半，玩 10 題殘局不再手忙腳亂找 Undo。

3. **【手機空間解放 × 去工程味】收斂手機底部按鈕列、改為微疊牌，並隱藏無效設定**
   - **目標元素**：`style.css`（`.mobile-quick-bar`、`.player-hand`）、`#modeDialog`（`#p2pTransportSelect`、`#seatConfigBox`、`#presetSegRow`）。
   - **改法**：手機手牌 `.player-hand` 改為微負邊距局部疊牌減少橫向捲動，將 `.mobile-quick-bar` 整併進上/下既有動作區讓手機端釋放出一整排高度給牌桌；在 `#modeDialog` 裡，`Solo` 模式隱藏 `#seatConfigBox`，預設隱藏 `Same-Browser Tabs` 測試選項（僅在 `?debug=1` 顯示），並修好重開彈窗時 `#presetSegRow` 高亮同步與切換 `Classic` 自動取消 Action 勾選。
   - **爽度**：手機握感立刻寬敞一個檔次，設定視窗再也沒有「改了沒反應」的假選項。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

1. **極致輕量且具說服力的 AI 與實時教練 (`crazy8-ai.js`)**：嚴格隔離 `visibleState`、預抽樣 CRN 世界模擬加上 L1–L6 嚴格單調梯度與 1.92ms 的 P95 延遲，搭配側邊欄的 `◎ Eval` 勝率與最佳變色建議，是同類網頁小遊戲極少見的硬實力。
2. **「缺門衰減推論 (`exposedVoids`)」與 4×13 關鍵牌追蹤器 (`renderTracker`)**：不作弊偷看暗牌，純粹根據對手何時抽牌推算缺門並在對方繼續抽牌後以 `0.76^drawsSince` 衰減信心（UI 顯示 `曾抽 N`），讓策略深度直接拉滿。
3. **純向量 SVG 撲克牌與四套護眼桌布 (`poker-cards.js` + `style.css`)**：零外部圖片與 CDN、幾何風 J/Q/K 徽章、四色無障礙花色切換與 `Ctrl+S` 單檔離線可用，視覺質感與隱私自律已經做到位。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 「我剛完成 `crazy-eights (v001)` 的深度產品與程式碼體檢，單機引擎、缺門推論記牌與 L1–L6 CRN AI 表現非常紮實，但實作核實發現幾處 P2P 與操作斷鏈。請先針對以下 3 件事排入 v002 打磨，不要大改既有引擎與視覺色調：
> 1. **誠實與連線修補**：目前 `startP2PRound()` 是在 Host 本機跑完 `MP.runFullProtocol()` 後透過 `state_sync` 單向廣播，也還未實作 90 秒斷線保留重連；請討論是要補完點對點網路換鑰＋`token` 重連視窗，或先在 UI 誠實改標為 Host 代算並移除未接線的宣稱；同時請立刻補上 **A)** `?room=XXXX` 進站自動彈出加入確認、**B)** `joinP2PRoom()` 接收 `undo_req` 與同步 `assistPolicy`、**C)** 擋掉非 Host 的 `#newRoundBtn`、**D)** `#ioDialog` 匯入紀錄後呼叫 `maybeScheduleAI()`。
> 2. **出牌與殘局手感**：將非 8 的合法牌改為『單擊即出』（或消除選 8 後 `#primaryActionBtn` 變成 disabled 的死邏輯），在 `#puzzleBanner` 增加『重試本題』並在未達目標時自動回彈或提示原因；AI 連續行動時改以簡短狀態紀錄條避免 Toast 互蓋。
> 3. **KISS 與手機空間**：在 `#modeDialog` 內，Solo 模式隱藏 `#seatConfigBox`、預設隱藏 `Same-Browser Tabs` 測試傳輸選項，並修好 `#presetSegRow` 重開同步；手機端將 `.player-hand` 改為局部疊牌並精簡 `.mobile-quick-bar` 減少底部 3 排按鈕的壓迫感。」
