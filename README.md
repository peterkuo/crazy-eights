# Crazy Eights Classic

Live app (planned after cooldown): `https://peterkuo.github.io/crazy-eights/`
Public catalog: `https://peterkuo.github.io/webApps/`

A minimalist, zero-dependency, offline-ready **2–4 player Crazy Eights** card game built in pure HTML, CSS, JavaScript, and SVG.

## Features

- **Classic & Action Variants (One-Click Presets + Toggles)**
  - **Classic Crazy Eights (default):** Match top card by suit or rank; play any **8 (Wild)** to choose a new suit.
  - **Action Eights (Mau-Mau style):** **2** = next player draws 2 (optional stacking toggle), **J** = skip next player, **Q** = reverse direction (acts as Skip in 2P), optional **♠Q = Draw 5**.
  - Configurable **Draw 1 (play or pass)** vs **Draw until playable (max 3 or unlimited)**, **initial hand size** (auto 2P:7 / 3–4P:5, or fixed 5/7), **starter 8** (re-insert or first player picks suit), and **match target** (Single Round / 100 / 200 pts).
- **Flexible Seats & Pass-and-Play**
  - 2–4 players, any mix of humans and Lv.1–Lv.6 AI across Solo, Pass & Play (with fullscreen anti-peek handoff curtain), and Online P2P.
- **Online P2P Rooms (Host-Dealt with Local SRA Verification)**
  - 4-character room code + direct `?room=XXXX` invite modal + inline QR `<svg>` + up to 8 read-only spectators.
  - Host deals and validates the deck locally using 257-bit safe-prime $Q_p$ SRA (`mental-poker.js`) before syncing each seat's private hand over WebRTC; bidirectional human undo consent and transparent host-delegated AI badge.
- **Smart Lv.1–Lv.6 AI & Real-Time Evaluation (`◎ Eval`)**
  - Strictly isolated to `visibleState` (zero hidden-card or stock-order peeking).
  - Sheds high points (especially 50-pt 8s), targets exposed opponent suit voids, times action cards against low-hand threats, and runs pre-sampled void-constrained Common Random Numbers (CRN) rollouts.
- **52-Card Tracker & Suit-Void Deduction**
  - 4×13 matrix highlighting remaining **Wild 8s** and Action cards (`2/J/Q`), plus exposed suit voids inferred from public draws.
- **Records, Undo & 10 Endgame Puzzles**
  - Full `CRAZY8-RECORD v1` export, `.txt` download, and manual paste restore.
  - Unconditional instant Undo against AI; request → accept/decline between humans (`↶ Undo │ ↷ Forward`).
  - 10 curated unique-deck endgame puzzles shareable via URL `#puzzle=<id>` & QR.
- **18 Languages, Felt Themes, 4-Color Suits & Standalone Offline HTML**
  - Includes Pine Green, Warm Linen, Deep Navy, and Low-Glare Dark felts; colorblind-friendly 4-color suits; `Ctrl+S / ⌘S` single-file offline export.

## Install to Home Screen

- **iPhone / iPad (Safari):** Open the site → Share → Add to Home Screen → enable **Open as Web App**.
- **Android (Chrome):** Open the site → Menu → Install app / Add to Home screen.

## Privacy & Casual Play

- Pure casual virtual scoring only — **no real money, deposits, wagering, or gambling**.
- No runtime external CDNs, fonts, or image servers.
- Local stats & preferences are stored strictly inside your browser storage (solo and multiplayer separated).
- Online P2P signaling connects only when you actively create/join a room.
- Public GitHub Pages counts anonymous page views via GoatCounter (`p=/crazy-eights/`) without URL parameters or game data.

## Development & Verification

```bash
node tools/gen-icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 150
node tools/test-e2e-edge.mjs
node tools/preview.mjs 4173
```

## License

MIT License © 2026 TaiOne. See [LICENSE](./LICENSE).
*I write under the pen name TaiOne, which sounds like Taiwan. Hope you enjoy these little tools.*
