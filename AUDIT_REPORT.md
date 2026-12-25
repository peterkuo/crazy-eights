# AUDIT_REPORT — `crazy-eights` (`v001`)

Date: 2026-12-25
Scope: Crazy Eights Classic (2–4 players, Classic & Action variants, Poker Family #19)

## Summary Table

| Gate | Script | Result | Key Metrics |
| --- | --- | --- | --- |
| Static & `webapp-kit` | `node --test tools/verify.mjs` | **PASS** | 16/16 tests passed (18 languages, R042, feedback allowlist, `offline.html`, zero `重做`/`讓子`/`location.reload`, `taione-c8s-` excluded from offline, unique IDs, `QrEncode`, GoatCounter, preview allowlist) |
| Stability Lint | `webapp-kit/tools/stability-lint.mjs crazy-eights` | **PASS** | `0 error(s), 0 warn(s)` |
| Gate 1 — Differential | `node tools/test-differential.mjs` | **PASS** | 400 games, 23,706 moves across 2–4P / Classic / Action / Action+♠Q5 / `drawMode` / `starterEight` / stalemate; 100% match with independent reference model |
| Gate 2 — Properties | `node tools/test-properties.mjs` | **PASS** | 60 full games 52-card conservation, terminal lock, strict `makeVisibleState` zero-leak isolation (incl. `drewCards` & `reshuffleSeed: null`), `CRAZY8-RECORD v1` roundtrip (incl. `initialMatchScores`), 10/10 unique 52-card puzzles, `-0` guard |
| Gate 3 — AI Calibration | `node tools/calibrate-levels.mjs --deals 150` | **PASS** | 2 Hi + 2 Lo Duplicate (300 games/pair): L2>L1 **53.0% (+2.70)**, L3>L2 **55.0% (+2.69)**, L4>L3 **55.0% (+1.93)**, L5>L4 **52.0% (+0.54)**, L6>L5 **52.3% (+0.71)**; L1–L6 P95: `0.00 / 0.01 / 0.01 / 0.30 / 0.96 / 1.92 ms`; illegal=0, missedTactics=0 (24/24), jitter=0 |
| Gate 4 — Mutation | `node tools/test-mutation.mjs` | **PASS** | **12/12 KILLED** (0 survived) in isolated temp dir |
| Gate 5 — Crypto & P2P | `node tools/test-crypto-p2p.mjs` | **PASS** | 257-bit safe prime $p=2q+1$, $Q_p$ encoding, Mode A + Mode B (2–4P), discard reshuffle SRA, key handover, partial key rejection, 5/5 tamper rejections, spectator filter, prefix `taione-c8s-` |
| Gate 6 — Headless E2E | `node tools/test-e2e-edge.mjs` | **PASS** | Desktop `1280×800` & Mobile `390×844` (0px overflow), `de`/`ar` RTL (0px overflow), `file://` `offline.html` (52 cells), corrupt storage recovery, `◎ Eval` auto-tab-switch, Wild 8 4-suit picker + Undo/Forward, `CRAZY8-RECORD v1` paste restore, Pass & Play curtain, QR `<svg>` (`198×198`), dual-tab P2P (`SRA Verified`), 0 console/page errors |

## Poker Constitution 10-Item Checklist

1. **Dynamic seats & AI fill**: 2–4P (default 4P), Solo / Pass & Play / Online P2P, Lv.1–Lv.6 AI — **DONE**
2. **Undo consent & naming**: Instant vs AI, request → accept/decline between humans, `↶ 悔棋 │ ↷ 前進` — **DONE**
3. **Mental Poker SRA**: 257-bit $Q_p$, Mode A deal + Mode B `flipNextPublicCard` + discard reshuffle + post-round verify — **DONE**
4. **Human-ceiling AI + isolation + calibration**: Strict `visibleState`, CRN void-constrained rollout, calibrated L1–L6 — **DONE**
5. **Real-time `◎ 評估`**: Legal move rankings, Wild 8 best suit recommendation, `opponentLevel` scaling, multiplayer `assistPolicy` — **DONE**
6. **Variant options & full-chain sync**: Classic / Action / Action+♠Q5, `stackTwos`, `spadeQ5`, `drawMode`, `handSize`, `starterEight`, `targetScore` — **DONE**
7. **Record, showdown & 10 puzzles**: `CRAZY8-RECORD v1`, `#ioDialog` manual paste restore, 10 unique puzzles + QR share — **DONE**
8. **Desktop dual-pane + Mobile 4-tab + anti-peek curtain**: `牌桌 / 記牌 / 紀錄 / 評估`, active suit emblem + direction badge — **DONE**
9. **Pure SVG cards + 4-color + 4 felts + multi-round scoreboard**: Zero external assets/CDN, solo/multi separated storage — **DONE**
10. **Pure casual zero-gambling**: Virtual points only — **DONE**

## Bugs Caught & Fixed During Verification

1. **Pass & Play UX switch**: Switching mode segment from `Solo vs AI` to `Pass & Play` previously kept `['human', 'ai', 'ai', 'ai']` seats, failing to engage the anti-peek curtain on the new round. Fixed to automatically configure all human seats when switching to `local` (and reset to 1 human + 3 AI when switching back to `solo`).
2. **AI CRN variance on `p7-spade-q5`**: Low rollout counts (16) with over-weighted CRN caused noise against urgent 1-card threats. Rebalanced weights and raised default rollouts (L4=16, L5=56, L6=120) — achieved 24/24 tactical accuracy and strict L1–L6 monotonicity at 1.92ms P95.
3. **Mutation anchor specificity (`M03`)**: `if (f === RANK_EIGHT) return true;` first matched `isActionCard` instead of `isCardPlayable`. Tightened anchor to verify `isCardPlayable` directly — 12/12 killed.
4. **Bengali locale typo**: Fixed a stray Cyrillic word in `locales.js` (`bn.updates`).

## Remaining Device Checks (Manual)

- Physical iPhone Safari PWA install + manual update flow + landscape/notch check.
- Physical Android Chrome cross-network WebRTC PeerJS Cloud connection + 90s reconnect window.
- Secondary 15 locales currently use English fallback for longer help prose and puzzle descriptions; localize before removing `Beta` if desired.
