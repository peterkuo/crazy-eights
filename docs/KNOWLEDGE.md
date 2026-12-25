# 瘋狂八點 (`crazy-eights`)｜專案知識庫

> 最後更新：2026-12-25（`v001` 首版完成，6 道驗收全過，本機 Git 提交，待冷卻期結束補推）
> 跨撲克家族共通原則請見 [KNOWLEDGE-POKER.md](../../webapp-kit/docs/KNOWLEDGE-POKER.md)。

## 🎯 第一層：願景、憲法與真人原話（神聖不可動區）

- 撲克牌類家族第 19 款作品「瘋狂八點 (`crazy-eights`)」，全球最經典同花同點變色出牌撲克。
- 嚴格遵守 `POKER-GAME-SPEC.md` 10 項憲法核對清單（2–4 人 AI 補位、悔棋電腦隨時同意／真人同意制、Mental Poker SRA、人類天花板 AI＋`◎ 評估`、變體規則選項化全鏈路同步、完整牌譜＋10 題殘局、桌機單頁＋手機 4 輕分頁＋同機防偷窺、純 SVG＋四色花色＋護眼桌布、純休閒零賭博）。
- 冷卻策略：先完成全部測試與本機 Git 提交，暫緩 `gh repo create`，於 `docs/HANDOFF.md` 留下一鍵補發布指令。

## 💡 第二層：給人看的技術真相與決策依據

1. **起始明牌為 8 與功能牌不觸發原則**：依標準玩法，預設將起始 8 插回牌庫確定性位置重翻（提供 `firstChoose` 由首家自選花色開關）；進階模式下起始明牌為 `2/J/Q/♠Q` 時不對首家觸發罰抽或跳過，避免尚未開打就吃虧。
2. **缺門推論（`exposedVoids`）衰減設計**：僅在「非罰抽、當回合首次動作且選擇抽牌／過牌」時記錄該玩家缺 `activeSuit`；之後對方抽牌會遞增 `voidDrawsSince`，Tracker UI 標示「曾抽 N」提醒玩家，AI 則以 `0.76^drawsSince` 平滑衰減信心，直到對方實際打出該花色（非萬用 8）才清除。
3. **2 罰抽疊加與 ♠Q5 分離**：進階模式下 `2` 採 `pendingDraw` 疊加（可開關）；`♠Q`（選用）為獨立立即罰抽 5 張並跳過下家，避免兩種罰抽混疊導致規則歧義。
4. **CRN 模擬與啟發式權重平衡**：4 人瘋狂八點在 30 張未知牌下若僅抽 16 個世界且過度放大 CRN 權重，小樣本隨機性會蓋過明顯戰術（如 `♠Q` 擋報單）。提高預設世界數（L4=16、L5=56、L6=120）並平衡權重後，24/24 戰術全中、L1–L6 嚴格單調且 L6 P95 僅 **1.92ms**。
5. **Mental Poker SRA 與 `state_sync` 安全防護**：使用 `taione-c8s-` 獨立前綴，Mode A 發手牌＋Mode B `flipNextPublicCard` 翻明牌與逐張補抽；`startP2PRound()` 完成狀態建立後才寫入 `cryptoProofStatus`，`state_sync` 接收端全面防護 `Array.isArray(...) ? ... : []`。

## ⭐ 第三層：核心決策與踩坑解法

- **切模式自動配座位**：從 `Solo vs AI` 切到 `Pass & Play` 時，若真人座位 `< 2` 須自動將座位切為全真人（切回 Solo 則重設 1 真人＋3 AI），否則開啟同機傳玩仍只有 1 個真人，防偷窺遮罩不會觸發。
- **Mutation 測試錨點唯一性**：`crazy8-core.js` 的 `isActionCard` 與 `isCardPlayable` 皆含 `if (f === RANK_EIGHT) return true;`，`test-mutation.mjs` 須附加下一行脈絡才能精準突變 `isCardPlayable`。
- **靜態檢查全過紀錄**：無 `location.reload`、無裸寫 `localStorage`、無 `src =`/`href =`、無 `重做`/`讓子`、`en="Crazy Eights Classic"` 避開專案代號同名、`<details id="versions">` 包進 `<!-- web:install -->`、`renderActionButtons()` 早期 return 前先更新共用工具列、`offline.html` 排除 `p2p-net.js` 與 `taione-c8s-`。
- **殘局題庫防撞牌**：10 題題庫由 `buildPuzzleDeck` 動態檢查重複牌並自動補齊剩餘不重複牌張至牌庫，保證每題皆精確 52 張守恆。

## 📥 第四層：近期收件區

- 2026-12-25：`v001` 實作完成、6 道品質驗收與 `stability-lint` 0/0 全過，待冷卻期結束由總控窗口統一補建倉推送與同步 `webApps`。
