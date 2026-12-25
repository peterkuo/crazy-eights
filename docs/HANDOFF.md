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
- 版本與快取：`version.js`（`v001`）、`sw.js`（隔離瀏覽器自動更新與安裝版手動更新）、`offline.html`（排除 `site.js`/`download.js`/`versions.js`/`p2p-net.js`，保留 R042 `moreApps` 與許願箱連結白名單）。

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
- 待實機：iPhone Safari PWA 安裝版、Android Chrome 跨網 WebRTC 實連與 90 秒重連視窗。

## 已知限制與下一步
- 次要 15 語系目前核心介面／按鈕／更新／署名皆已完成翻譯，較長說明與殘局題庫描述先以英文備援，待轉正前補齊在地化長文。
- 冷卻期結束後依上方「一鍵補發布指令」補建倉、啟用 Pages 與 `webApps` 同步，並執行 `node tools/smoke.mjs --url https://peterkuo.github.io/crazy-eights/` 驗收正式站。
