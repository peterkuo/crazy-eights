# crazy-eights（瘋狂八點）專案規範

- 使用繁體中文（台灣）討論與撰寫文件；公開網頁預設英文、公開 README 與 GitHub About 為英文，完整支援 18 語系。
- 本專案為撲克牌類家族第 19 款作品，**嚴格遵守** [撲克牌類遊戲共通規範](../webapp-kit/docs/POKER-GAME-SPEC.md) 與 [撲克牌類共享知識庫](../webapp-kit/docs/KNOWLEDGE-POKER.md)，10 項憲法核對清單完整實作、零省略。
- 純休閒免費娛樂定性（虛擬計分，零真實金錢、儲值、兌換或賭博導流）。
- 獨立 Git 儲存庫（`main` 分支），寫入前依 `../webapp-kit/tools/lock.mjs` 取得鎖。
- 常用指令：
  - `node tools/gen-icons.mjs`
  - `node tools/offline.mjs`
  - `node --test tools/verify.mjs`
  - `node tools/test-differential.mjs`
  - `node tools/test-properties.mjs`
  - `node tools/test-crypto-p2p.mjs`
  - `node tools/test-mutation.mjs`
  - `node tools/calibrate-levels.mjs --deals 150`
  - `node tools/test-e2e-edge.mjs`
  - `node tools/preview.mjs 4173`
