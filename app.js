/*
 * Crazy Eights Classic — UI Controller, Pass & Play Curtain, Mental Poker P2P,
 * 4x13 Wild-8 & Void Tracker, Real-Time Evaluation, Puzzles & Safe Storage.
 * MIT License (c) 2026 TaiOne.
 */
(function () {
  'use strict';

  const Core = window.CrazyEightsCore;
  const AI = window.CrazyEightsAI;
  const PC = window.PokerCards;
  const MP = window.MentalPoker;
  const P2P = window.CrazyEightsP2P || null; // Absent in offline.html
  const { messages, LANG_NAMES, detectLanguage } = window;

  const STORAGE_KEY = 'crazy-eights:state:v1';
  const SCHEMA_VERSION = 1;
  const SUIT_KEYS = ['suitClubs', 'suitDiamonds', 'suitHearts', 'suitSpades'];

  // Safe browser storage wrapper (handles private browsing / quota / corrupt JSON)
  function readStore() {
    try {
      const raw = window['local' + 'Storage'].getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== SCHEMA_VERSION) return null;
      return parsed;
    } catch {
      return null;
    }
  }
  function writeStore(data) {
    try {
      const payload = Object.assign({ schemaVersion: SCHEMA_VERSION }, data);
      window['local' + 'Storage'].setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch { /* Safe degrade */ }
  }
  function clearStore() {
    try { window['local' + 'Storage'].removeItem(STORAGE_KEY); } catch { /* ignore */ }
  }

  // Runtime state
  let prefs = {
    lang: 'auto', // 'auto' or 18 codes
    felt: 'pine',
    shellTheme: 'warm',
    shellCustomColor: '#e6dfd3',
    sideW: null,
    fourColor: false,
    level: 4,
    sortMode: 'suit',
    assistPolicy: 'all', // 'off' | 'all' | 'seat0'
    rules: Object.assign({}, Core.RULE_PRESETS.classic),
    playerCount: 4,
    seatTypes: ['human', 'ai', 'ai', 'ai'],
    seatLevels: [4, 4, 4, 4],
    playMode: 'solo', // 'solo' | 'local' | 'p2p'
    soloScores: { wins: 0, losses: 0, points: 0, rounds: 0 },
    multiScores: { wins: 0, rounds: 0, bySeat: [0, 0, 0, 0] }
  };

  let state = null;
  let undoStack = [];
  let redoStack = [];
  let selectedCard = null;
  let evalOn = false;
  let lastEval = null;
  let activePuzzleId = null;
  let aiTimer = null;
  let toastTimer = null;
  let curtainPending = false;
  let revealedSeat = 0;
  let resultDismissed = false;
  let cryptoProofStatus = null; // null | 'verified' | 'failed'
  let matchScores = [0, 0, 0, 0];
  let actionFeedLog = [];
  let resetScoreArmed = false;
  let resetScoreTimer = null;

  // P2P runtime
  let p2pNet = null;
  let p2pRole = 'player'; // 'player' | 'spectator'
  let p2pMySeat = 0;
  let p2pIsHost = false;
  let p2pPeerSeats = new Map();
  let mpSession = null;
  let mpLookup = null;
  let p2pDisconnectedNotice = null;
  let pendingUndoReq = null;
  let p2pSyncedSeq = -1;
  let p2pSyncedRound = 0;
  let reqCounter = 0;

  function nextReqId() {
    return 'c8_' + (++reqCounter) + '_' + Date.now().toString(36);
  }

  function cleanupP2P(opts) {
    const o = opts || {};
    clearTimeout(aiTimer);
    aiTimer = null;
    if (p2pNet) {
      if (o.voluntary && typeof p2pNet.leaveVoluntarily === 'function') p2pNet.leaveVoluntarily();
      else p2pNet.close();
      p2pNet = null;
    }
    p2pRole = 'player';
    p2pMySeat = 0;
    p2pIsHost = false;
    p2pPeerSeats = new Map();
    p2pSyncedSeq = -1;
    p2pSyncedRound = 0;
    mpSession = null;
    mpLookup = null;
    p2pDisconnectedNotice = null;
    pendingUndoReq = null;
    cryptoProofStatus = null;
    if ($('p2pRoomInfo')) $('p2pRoomInfo').hidden = true;
    if ($('p2pLeaveRow')) $('p2pLeaveRow').hidden = true;
  }

  const $ = id => document.getElementById(id);

  function curLang() {
    if (prefs.lang && prefs.lang !== 'auto' && messages[prefs.lang]) return prefs.lang;
    return detectLanguage(navigator.languages, navigator.language);
  }
  function t(key, vars) {
    const lang = document.documentElement.lang || curLang();
    const dict = messages[lang] || messages.en;
    let str = dict[key] || messages.en[key] || '';
    if (vars) {
      for (const [k, v] of Object.entries(vars)) str = str.replaceAll('{' + k + '}', String(v));
    }
    return str;
  }

  function seatCompassKey(s, count) {
    const n = count || (state && state.playerCount) || prefs.playerCount || 4;
    if (n === 2) return s === 0 ? 'seatSouth' : 'seatNorth';
    if (n === 3) return ['seatSouth', 'seatWest', 'seatEast'][s] || 'seatSouth';
    return ['seatSouth', 'seatWest', 'seatNorth', 'seatEast'][s] || 'seatSouth';
  }

  function seatDisplayName(s) {
    const base = t(seatCompassKey(s));
    const vSeat = viewerSeat();
    const isSelfSeat = vSeat >= 0 && s === vSeat && !(p2pNet && p2pRole === 'spectator');
    if (isSelfSeat) return t('seatYou', { seat: base });
    return base;
  }

  function showToast(msg) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    if (typeof el.showPopover === 'function') {
      try { if (!el.matches(':popover-open')) el.showPopover(); } catch { el.classList.add('show'); }
    } else {
      el.classList.add('show');
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (typeof el.hidePopover === 'function') {
        try { if (el.matches(':popover-open')) el.hidePopover(); } catch { el.classList.remove('show'); }
      } else {
        el.classList.remove('show');
      }
    }, 1900);
  }

  function loadSavedPrefs() {
    const saved = readStore();
    if (!saved) return;
    if (saved.lang && (saved.lang === 'auto' || messages[saved.lang])) prefs.lang = saved.lang;
    if (['pine', 'linen', 'navy', 'dark'].includes(saved.felt)) prefs.felt = saved.felt;
    if (typeof saved.shellTheme === 'string') prefs.shellTheme = saved.shellTheme;
    if (/^#[0-9a-f]{6}$/i.test(String(saved.shellCustomColor || ''))) prefs.shellCustomColor = saved.shellCustomColor;
    if (Number.isFinite(Number(saved.sideW)) && Number(saved.sideW) >= 300) prefs.sideW = Math.round(Number(saved.sideW));
    if (typeof saved.fourColor === 'boolean') prefs.fourColor = saved.fourColor;
    if (Number.isInteger(saved.level) && saved.level >= 1 && saved.level <= 6) prefs.level = saved.level;
    if (saved.sortMode === 'suit' || saved.sortMode === 'rank') prefs.sortMode = saved.sortMode;
    if (['off', 'all', 'seat0'].includes(saved.assistPolicy)) prefs.assistPolicy = saved.assistPolicy;
    if (saved.rules) prefs.rules = Core.normalizeRules(saved.rules);
    if (Number.isInteger(saved.playerCount) && saved.playerCount >= 2 && saved.playerCount <= 4) prefs.playerCount = saved.playerCount;
    if (Array.isArray(saved.seatTypes) && saved.seatTypes.length === 4) prefs.seatTypes = saved.seatTypes.slice();
    if (Array.isArray(saved.seatLevels) && saved.seatLevels.length === 4) prefs.seatLevels = saved.seatLevels.slice();
    if (saved.soloScores && typeof saved.soloScores === 'object') {
      prefs.soloScores = {
        wins: Number(saved.soloScores.wins) || 0,
        losses: Number(saved.soloScores.losses) || 0,
        points: Number(saved.soloScores.points) || 0,
        rounds: Number(saved.soloScores.rounds) || 0
      };
    }
    if (saved.multiScores && typeof saved.multiScores === 'object') {
      prefs.multiScores = {
        wins: Number(saved.multiScores.wins) || 0,
        rounds: Number(saved.multiScores.rounds) || 0,
        bySeat: Array.isArray(saved.multiScores.bySeat) ? saved.multiScores.bySeat.slice(0, 4).map(v => Number(v) || 0) : [0, 0, 0, 0]
      };
    }
    while (prefs.multiScores.bySeat.length < 4) prefs.multiScores.bySeat.push(0);
  }

  function savePrefs() {
    writeStore({
      lang: prefs.lang,
      felt: prefs.felt,
      shellTheme: prefs.shellTheme,
      shellCustomColor: prefs.shellCustomColor,
      sideW: prefs.sideW,
      fourColor: prefs.fourColor,
      level: prefs.level,
      sortMode: prefs.sortMode,
      assistPolicy: prefs.assistPolicy,
      rules: prefs.rules,
      playerCount: prefs.playerCount,
      seatTypes: prefs.seatTypes,
      seatLevels: prefs.seatLevels,
      soloScores: prefs.soloScores,
      multiScores: prefs.multiScores
    });
  }

  function applyLanguage() {
    const urlLang = new URLSearchParams(location.search).get('lang');
    const lang = (urlLang && messages[urlLang]) ? urlLang : curLang();
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('pageTitle');
    const verEl = $('version');
    if (verEl) verEl.textContent = (typeof RELEASE === 'string' ? RELEASE : 'v001') + ' by TaiOne';
    if ($('resultCloseBtn')) $('resultCloseBtn').setAttribute('aria-label', t('closeLabel'));

    // Update feedback link with current lang and version
    const fb = $('feedbackLink');
    if (fb) {
      const ver = typeof RELEASE === 'string' ? RELEASE : 'v001';
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?app=crazy-eights&v=' + encodeURIComponent(ver) + '&lang=' + encodeURIComponent(lang));
    }

    for (const el of document.querySelectorAll('[data-text]')) {
      const key = el.dataset.text;
      if (!key) continue;
      if (key === 'helpPlay' || key === 'helpAction' || key === 'helpScoring' ||
          key === 'helpUndo' || key === 'helpEval' || key === 'helpCrypto' || key === 'helpLeisure') {
        el.innerHTML = t(key);
      } else {
        el.textContent = t(key);
      }
    }

    populateLanguageSelect(lang);
    populateLevelSelect();
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    const shellGrp = $('helpShellSwatches');
    if (shellGrp && t('shellTheme')) shellGrp.setAttribute('aria-label', t('shellTheme'));
    const customLabel = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customLabel && t('shellCustom')) customLabel.title = t('shellCustom');
    const customInp = $('helpShellColor');
    if (customInp && t('shellCustom')) customInp.setAttribute('aria-label', t('shellCustom'));
    const resizer = $('paneResizer');
    if (resizer && t('resizerLabel')) { resizer.setAttribute('aria-label', t('resizerLabel')); resizer.title = t('resizerLabel'); }
    applyAppearance();
    renderAll();
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, ratio) {
    return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio];
  }
  function relLum(rgb) {
    const f = c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customWrap = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', activeKey === 'custom');
    const customInp = $('helpShellColor');
    if (customInp) customInp.value = customHex;
  }
  function trackerSuitColor(suit) {
    if (prefs.fourColor) {
      return ['var(--suit-club)', 'var(--suit-diamond)', 'var(--suit-red)', 'var(--suit-black)'][suit];
    }
    return suit === 1 || suit === 2 ? 'var(--suit-red)' : 'var(--suit-black)';
  }
  function maxSideW() {
    return Math.max(300, Math.min(640, Math.floor(window.innerWidth * 0.5)));
  }
  function applySideW() {
    const shell = document.querySelector('.app-shell');
    const resizer = $('paneResizer');
    if (!shell) return;
    if (prefs.sideW == null) {
      shell.style.removeProperty('--side-w');
      if (resizer) { resizer.setAttribute('aria-valuenow', '336'); resizer.setAttribute('aria-valuemax', String(maxSideW())); }
      return;
    }
    const w = Math.max(300, Math.min(maxSideW(), Math.round(prefs.sideW)));
    shell.style.setProperty('--side-w', w + 'px');
    if (resizer) { resizer.setAttribute('aria-valuenow', String(w)); resizer.setAttribute('aria-valuemax', String(maxSideW())); }
  }
  function initPaneResizer() {
    const resizer = $('paneResizer');
    if (!resizer) return;
    let dragging = false;
    resizer.addEventListener('pointerdown', e => {
      if (window.innerWidth < 960) return;
      dragging = true;
      resizer.classList.add('dragging');
      try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      e.preventDefault();
    });
    resizer.addEventListener('pointermove', e => {
      if (!dragging) return;
      prefs.sideW = Math.max(300, Math.min(maxSideW(), Math.round(window.innerWidth - e.clientX - 12)));
      applySideW();
    });
    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove('dragging');
      savePrefs();
    };
    resizer.addEventListener('pointerup', stopDrag);
    resizer.addEventListener('pointercancel', stopDrag);
    resizer.addEventListener('dblclick', () => { prefs.sideW = null; applySideW(); savePrefs(); });
    resizer.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const cur = prefs.sideW != null ? prefs.sideW : 336;
        prefs.sideW = Math.max(300, Math.min(maxSideW(), cur + (e.key === 'ArrowLeft' ? 16 : -16)));
        applySideW(); savePrefs(); e.preventDefault();
      } else if (e.key === 'Home') {
        prefs.sideW = null; applySideW(); savePrefs(); e.preventDefault();
      }
    });
    window.addEventListener('resize', applySideW);
    applySideW();
  }

  function populateLanguageSelect(activeLang) {
    const sel = $('language');
    if (!sel) return;
    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = t('langAuto');
    sel.appendChild(autoOpt);
    for (const [code, label] of Object.entries(LANG_NAMES)) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = label;
      sel.appendChild(opt);
    }
    sel.value = (prefs.lang === 'auto' || !messages[prefs.lang]) ? 'auto' : activeLang;
  }

  function populateLevelSelect() {
    const sel = $('levelSelect');
    if (!sel) return;
    sel.replaceChildren();
    for (let l = 1; l <= 6; l++) {
      const opt = document.createElement('option');
      opt.value = String(l);
      opt.textContent = t('levelPrefix') + l;
      sel.appendChild(opt);
    }
    sel.value = String(prefs.level);
  }

  function applyAppearance() {
    document.documentElement.dataset.felt = prefs.felt;
    if ($('feltSelect')) $('feltSelect').value = prefs.felt;
    if ($('helpFeltSelect')) $('helpFeltSelect').value = prefs.felt;
    if ($('fourColorToggle')) $('fourColorToggle').checked = prefs.fourColor;
    if ($('helpFourColor')) $('helpFourColor').checked = prefs.fourColor;
    if ($('helpAiSpeedSelect')) $('helpAiSpeedSelect').value = prefs.aiSpeed || 'normal';
    applyShellTheme();
  }

  function viewerSeat() {
    if (p2pNet && p2pRole === 'spectator') return -1;
    if (p2pNet) return p2pMySeat;
    if (prefs.playMode === 'local') return revealedSeat;
    return 0;
  }

  function isHumanSeat(seat) {
    if (p2pNet) {
      if (seat === p2pMySeat && p2pRole === 'player') return true;
      for (const s of p2pPeerSeats.values()) if (s === seat) return true;
      return false;
    }
    if (prefs.playMode === 'solo') return seat === 0;
    return prefs.seatTypes[seat] !== 'ai';
  }

  function isMyTurnToAct() {
    if (!state || state.phase === 'ended') return false;
    if (p2pNet && p2pRole === 'spectator') return false;
    if (p2pNet) return state.turn === p2pMySeat;
    if (prefs.playMode === 'local') return !curtainPending && isHumanSeat(state.turn) && state.turn === revealedSeat;
    return state.turn === 0;
  }

  function assistAllowedForViewer() {
    if (prefs.playMode === 'solo' || activePuzzleId) return true;
    if (p2pNet && p2pRole === 'spectator') return false;
    if (prefs.assistPolicy === 'off') return false;
    if (prefs.assistPolicy === 'seat0') return viewerSeat() === 0;
    return true;
  }

  function canUndoNow() {
    if (!state) return false;
    if (p2pNet && p2pRole === 'spectator') return false;
    if (p2pNet && !p2pIsHost) return Array.isArray(state.history) && state.history.length > 0;
    return undoStack.length > 0;
  }

  function startNewRound(opts) {
    if (p2pNet && !p2pIsHost) {
      showToast(t('hostOnlyNewRound'));
      return;
    }
    const o = opts || {};
    clearTimeout(aiTimer);
    activePuzzleId = null;
    selectedCard = null;
    lastEval = null;
    resultDismissed = false;
    cryptoProofStatus = null;
    actionFeedLog = [];
    undoStack = [];
    redoStack = [];
    if (o.resetMatch) matchScores = new Array(prefs.playerCount).fill(0);
    while (matchScores.length < prefs.playerCount) matchScores.push(0);
    matchScores = matchScores.slice(0, prefs.playerCount);

    const dealer = state ? ((state.dealer + 1) % prefs.playerCount) : (prefs.playerCount - 1);
    const nextRoundNo = (state && Number.isInteger(state.roundNo) ? state.roundNo : 0) + 1;
    state = Core.dealNewRound({
      playerCount: prefs.playerCount,
      dealer,
      roundNo: nextRoundNo,
      rules: prefs.rules,
      initialMatchScores: matchScores
    });

    if (prefs.playMode === 'local' && isHumanSeat(state.turn)) {
      revealedSeat = state.turn;
      curtainPending = true;
    } else {
      revealedSeat = 0;
      curtainPending = false;
    }

    if (p2pNet && p2pIsHost) {
      startP2PRound();
      return;
    }

    renderAll();
    maybeScheduleAI();
  }

  function startP2PRound() {
    if (!p2pNet || !p2pIsHost || !MP) return;
    const n = prefs.playerCount;
    const pids = Array.from({ length: n }, (_, i) => 'S' + i);
    const handSz = Core.effectiveHandSize(n, prefs.rules);
    mpSession = MP.runFullProtocol(pids, { deckSize: 52, handSize: handSz });
    mpLookup = MP.buildCardLookup(52);
    const dealt = mpSession.dealHands();
    const hands = pids.map(id => dealt[id]);

    // Pull starter card via Mode B flipNextPublicCard!
    let flipped = mpSession.flipNextPublicCard();
    const stockCards = [];
    const buried = [];
    let phase = 'playing';
    while (flipped && Core.faceOf(flipped.card) === Core.RANK_EIGHT && prefs.rules.starterEight === 'reinsert') {
      buried.push(flipped.card);
      flipped = mpSession.flipNextPublicCard();
    }
    let starter;
    if (flipped) {
      starter = flipped.card;
    } else if (buried.length > 0) {
      starter = buried.pop();
    } else {
      starter = 0;
    }
    if (Core.faceOf(starter) === Core.RANK_EIGHT) phase = 'awaitStarterSuit';
    let nextFlip;
    while ((nextFlip = mpSession.flipNextPublicCard()) !== null) {
      stockCards.push(nextFlip.card);
    }
    const fullStock = buried.concat(stockCards.reverse());
    const nextRoundNo = (state && Number.isInteger(state.roundNo) ? state.roundNo : 0) + 1;

    state = Core.createGameState({
      playerCount: n,
      dealer: state ? ((state.dealer + 1) % n) : (n - 1),
      roundNo: nextRoundNo,
      rules: prefs.rules,
      phase,
      hands,
      stock: fullStock,
      discardPile: [starter],
      activeSuit: Core.suitOf(starter),
      initialMatchScores: matchScores.slice(0, n)
    });
    // Set crypto verification badge AFTER state initialization so it isn't wiped!
    const proof = mpSession.buildProofBundle();
    cryptoProofStatus = MP.verifyProofBundle(proof).ok ? 'verified' : 'failed';
    broadcastP2PState();
    renderAll();
    maybeScheduleAI();
  }

  function broadcastP2PState() {
    if (!p2pNet || !p2pIsHost || !state) return;
    // Send tailored visible state to each connected player & sanitized state to spectators
    for (const [peerId, entry] of p2pNet.conns) {
      if (!entry.open) continue;
      if (entry.role === 'spectator') {
        entry.send({
          type: 'state_sync',
          state: Core.makeVisibleState(state, -1),
          cryptoStatus: cryptoProofStatus,
          rules: prefs.rules,
          assistPolicy: prefs.assistPolicy
        });
      } else {
        const seat = p2pPeerSeats.has(peerId) ? p2pPeerSeats.get(peerId) : -1;
        entry.send({
          type: 'state_sync',
          state: Core.makeVisibleState(state, seat),
          assignedSeat: seat,
          cryptoStatus: cryptoProofStatus,
          rules: prefs.rules,
          assistPolicy: prefs.assistPolicy
        });
      }
    }
  }

  function pushUndoSnapshot() {
    if (!state) return;
    undoStack.push(Core.cloneState(state));
    if (undoStack.length > 160) undoStack.shift();
    redoStack = [];
  }

  function executeAction(seat, action, opts) {
    const o = opts || {};
    if (!state || !action || typeof action !== 'object') return false;
    const enriched = Object.assign({}, action, {
      reqId: typeof action.reqId === 'string' && action.reqId ? action.reqId : nextReqId(),
      roundNo: Number.isInteger(action.roundNo) ? action.roundNo : (Number.isInteger(state.roundNo) ? state.roundNo : 1),
      seq: Number.isFinite(action.seq) ? action.seq : (Number.isInteger(state.seq) ? state.seq : 0),
      controllerEpoch: Number.isFinite(action.controllerEpoch) ? action.controllerEpoch : (Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0)
    });
    if (p2pNet && !p2pIsHost) {
      if (state.phase === 'ended') return false;
      p2pNet.sendTo(p2pNet.hostPeerId, { type: 'action_req', seat, action: enriched });
      return true;
    }

    const prevTurn = state.turn;
    const res = Core.applyAction(state, seat, enriched);
    if (!res.ok) {
      if (state.phase === 'ended') return false;
      if (!o.silent) showToast(res.error === 'illegal_card' ? t('cannotStackToast') : t('emptySelectionToast'));
      return false;
    }
    if (res.deduped || res.stale) return false;

    if (activePuzzleId && seat === 0 && !o.fromAI) {
      if (!Core.checkPuzzleGoal(activePuzzleId, action)) {
        selectedCard = null;
        renderSelfAndHand();
        renderSuitPickerBar();
        renderActionButtons();
        showToast(t('puzzleTryAgain'));
        return false;
      }
      showToast(t('puzzleSolved'));
    }

    if (!o.skipUndo) pushUndoSnapshot();
    state = res.state;
    selectedCard = null;
    lastEval = null;

    // Notice for drew-and-passed / skip / reverse / Spade Q (also kept in actionFeedLog so rapid AI turns don't overwrite)
    if (!o.fromAI) actionFeedLog = [];
    const note = state.lastActionNote;
    if (note) {
      let noteMsg = '';
      if (note.kind === 'drawPass') noteMsg = t('drewPassed', { name: seatDisplayName(note.seat) });
      else if (note.kind === 'skip') noteMsg = t('skippedMsg', { name: seatDisplayName(note.skippedSeat) });
      else if (note.kind === 'reverse') noteMsg = t('reversedMsg');
      else if (note.kind === 'spadeQ5') noteMsg = t('spadeQ5Msg', { name: seatDisplayName(note.victim) });
      else if (note.kind === 'drawPlayable' && isHumanSeat(note.seat)) noteMsg = t('drewPlayablePrompt');
      if (noteMsg) {
        if (note.kind !== 'drawPlayable') {
          actionFeedLog.push(noteMsg);
          if (actionFeedLog.length > 2) actionFeedLog.shift();
        }
        if (!o.silent && (!o.fromAI || note.kind === 'spadeQ5')) showToast(noteMsg);
      }
    }

    if (state.phase === 'ended') {
      recordFinishedRound();
      resultDismissed = false;
    } else if (prefs.playMode === 'local' && state.turn !== prevTurn && isHumanSeat(state.turn)) {
      revealedSeat = state.turn;
      curtainPending = true;
    }

    if (p2pNet && p2pIsHost) broadcastP2PState();
    renderAll();
    if (state.phase !== 'ended') maybeScheduleAI();
    return true;
  }

  function recordFinishedRound() {
    if (!state || state.phase !== 'ended') return;
    if (activePuzzleId) return;
    matchScores = state.matchScores.slice();
    if (prefs.playMode === 'solo') {
      prefs.soloScores.rounds += 1;
      if (state.winner === 0) {
        prefs.soloScores.wins += 1;
        prefs.soloScores.points += state.roundPoints;
      } else {
        prefs.soloScores.losses += 1;
      }
    } else {
      prefs.multiScores.rounds += 1;
      if (state.winner != null) {
        prefs.multiScores.bySeat[state.winner] = (prefs.multiScores.bySeat[state.winner] || 0) + state.roundPoints;
        if (state.winner === viewerSeat()) prefs.multiScores.wins += 1;
      }
    }
    savePrefs();
  }

  let aiPendingRun = null;
  const AI_SPEED_MS = {
    slow:   { play: 1400, pass: 950 },
    normal: { play: 900,  pass: 650 },
    fast:   { play: 450,  pass: 320 }
  };
  function currentSpeedTiming() {
    return AI_SPEED_MS[prefs.aiSpeed] || AI_SPEED_MS.normal;
  }
  function setAiWaitingFlag(waiting) {
    const felt = document.querySelector('.table-felt');
    if (!felt) return;
    if (waiting) felt.dataset.aiWaiting = '1';
    else delete felt.dataset.aiWaiting;
  }
  function flushPendingPacing() {
    if (aiTimer && aiPendingRun) {
      const fn = aiPendingRun;
      clearTimeout(aiTimer);
      aiTimer = null;
      aiPendingRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    return false;
  }

  function maybeScheduleAI() {
    clearTimeout(aiTimer);
    aiTimer = null;
    aiPendingRun = null;
    setAiWaitingFlag(false);
    if (!state || state.phase === 'ended') return;
    if (p2pNet && !p2pIsHost) return;
    if (isHumanSeat(state.turn)) return;
    const seat = state.turn;
    const turnSeq = Number.isInteger(state.seq) ? state.seq : 0;
    const turnEpoch = Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0;
    const turnRound = Number.isInteger(state.roundNo) ? state.roundNo : 1;
    const lvl = prefs.playMode === 'solo' ? prefs.level : (prefs.seatLevels[seat] || prefs.level);
    const timing = currentSpeedTiming();
    const lastH = state.history && state.history.length ? state.history[state.history.length - 1] : null;
    const delay = (lastH && lastH.type === 'pass') ? timing.pass : timing.play;
    const runMove = () => {
      aiTimer = null;
      aiPendingRun = null;
      setAiWaitingFlag(false);
      if (!state || state.phase === 'ended' || state.turn !== seat || isHumanSeat(seat)) return;
      if ((state.seq || 0) !== turnSeq || (state.controllerEpoch || 0) !== turnEpoch || (state.roundNo || 1) !== turnRound) return;
      const vis = Core.makeVisibleState(state, seat);
      const act = AI.chooseAction(vis, lvl, { rollouts: lvl === 6 ? 32 : (lvl === 5 ? 16 : 0), budgetMs: 220 });
      if (act) executeAction(seat, Object.assign({}, act, { roundNo: turnRound, seq: turnSeq, controllerEpoch: turnEpoch }), { fromAI: true, skipUndo: false });
    };
    aiPendingRun = runMove;
    setAiWaitingFlag(true);
    aiTimer = setTimeout(runMove, delay);
  }

  // Undo / Forward respecting the Poker Constitution
  function handleUndo() {
    if (!canUndoNow()) {
      showToast(t('noUndoToast'));
      return;
    }
    if (prefs.playMode === 'solo' || activePuzzleId) {
      // Unconditional immediate undo against AI — unwind back to human decision turn!
      clearTimeout(aiTimer);
      redoStack.push(Core.cloneState(state));
      let popped = undoStack.pop();
      while (undoStack.length > 0 && popped && !isHumanSeat(popped.turn)) {
        redoStack.push(popped);
        popped = undoStack.pop();
      }
      if (popped) {
        popped.roundNo = Number.isInteger(state.roundNo) ? state.roundNo : 1;
        popped.seq = Math.max(state.seq || 0, popped.seq || 0) + 1;
        popped.controllerEpoch = Math.max(state.controllerEpoch || 0, popped.controllerEpoch || 0) + 1;
        state = popped;
        selectedCard = null;
        lastEval = null;
        resultDismissed = false;
        renderAll();
      }
      return;
    }
    // Human-to-Human consent rule (Pass & Play / P2P)
    const requester = seatDisplayName(viewerSeat() >= 0 ? viewerSeat() : 0);
    if (p2pNet) {
      if (p2pIsHost) {
        // If no human peer is connected, undo locally immediately
        if (p2pPeerSeats.size === 0) {
          performSingleStepUndo();
          return;
        }
        p2pNet.broadcast({ type: 'undo_req', fromSeat: p2pMySeat, name: requester });
      } else {
        p2pNet.sendTo(p2pNet.hostPeerId, { type: 'undo_req', fromSeat: p2pMySeat, name: requester });
      }
      showToast(t('undoRequestTitle') + '…');
      return;
    }
    pendingUndoReq = { name: requester, apply: performSingleStepUndo };
    $('undoReqDesc').textContent = t('undoRequestDesc', { name: requester });
    $('undoReqDialog').showModal();
  }

  function performSingleStepUndo() {
    if (!undoStack.length) return;
    clearTimeout(aiTimer);
    const prevSeq = state.seq || 0;
    const prevEpoch = state.controllerEpoch || 0;
    const prevRound = Number.isInteger(state.roundNo) ? state.roundNo : 1;
    redoStack.push(Core.cloneState(state));
    const popped = undoStack.pop();
    popped.roundNo = prevRound;
    popped.seq = Math.max(prevSeq, popped.seq || 0) + 1;
    popped.controllerEpoch = Math.max(prevEpoch, popped.controllerEpoch || 0) + 1;
    state = popped;
    selectedCard = null;
    lastEval = null;
    resultDismissed = false;
    if (prefs.playMode === 'local' && isHumanSeat(state.turn)) {
      revealedSeat = state.turn;
      curtainPending = true;
    }
    if (p2pNet && p2pIsHost) broadcastP2PState();
    renderAll();
  }

  function handleRedo() {
    if (!redoStack.length) {
      showToast(t('noRedoToast'));
      return;
    }
    clearTimeout(aiTimer);
    const prevSeq = state.seq || 0;
    const prevEpoch = state.controllerEpoch || 0;
    const prevRound = Number.isInteger(state.roundNo) ? state.roundNo : 1;
    undoStack.push(Core.cloneState(state));
    const popped = redoStack.pop();
    popped.roundNo = prevRound;
    popped.seq = Math.max(prevSeq, popped.seq || 0) + 1;
    popped.controllerEpoch = Math.max(prevEpoch, popped.controllerEpoch || 0) + 1;
    state = popped;
    selectedCard = null;
    lastEval = null;
    if (prefs.playMode === 'local' && isHumanSeat(state.turn)) {
      revealedSeat = state.turn;
      curtainPending = true;
    }
    if (p2pNet && p2pIsHost) broadcastP2PState();
    renderAll();
  }

  // Tab & Side-panel switching
  function switchTab(target) {
    const ws = document.querySelector('.workspace');
    if (ws) ws.dataset.tab = target;
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === target);
    }
    if (target !== 'table') switchSideTab(target);
  }

  function switchSideTab(target) {
    const side = $('paneSide');
    if (side) side.dataset.sideTab = target;
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      const act = btn.dataset.sideTarget === target;
      btn.classList.toggle('active', act);
      btn.setAttribute('aria-selected', String(act));
    }
  }

  function toggleEval() {
    if (!assistAllowedForViewer()) {
      showToast(t('assistOff'));
      return;
    }
    evalOn = !evalOn;
    if (evalOn) {
      computeEval();
      // Always navigate directly to Eval tab so user gets immediate visible response!
      if (window.innerWidth <= 959) switchTab('eval');
      else switchSideTab('eval');
    } else {
      lastEval = null;
    }
    renderAll();
  }

  function computeEval() {
    if (!state || state.phase === 'ended' || !assistAllowedForViewer()) {
      lastEval = null;
      return;
    }
    const vSeat = viewerSeat();
    if (vSeat < 0 || vSeat !== state.turn) {
      lastEval = null;
      return;
    }
    const vis = Core.makeVisibleState(state, vSeat);
    lastEval = AI.evaluatePosition(vis, { opponentLevel: prefs.level, rollouts: 24, budgetMs: 180 });
  }

  function formatActionLabel(a) {
    if (!a) return '—';
    if (a.type === 'chooseSuit') return PC.SUIT_SYMBOLS[a.suit] + ' ' + t(SUIT_KEYS[a.suit]);
    if (a.type === 'play') {
      const base = PC.cardLabel(a.card);
      return a.chosenSuit != null ? (base + ' → ' + PC.SUIT_SYMBOLS[a.chosenSuit]) : base;
    }
    if (a.type === 'draw') return a.count > 1 ? t('drawPenaltyBtn', { n: a.count }) : t('drawBtn');
    return t('passBtn');
  }

  // Rendering functions
  function renderAll() {
    if (!state) return;
    if (evalOn && isMyTurnToAct() && !lastEval && state.phase !== 'ended') computeEval();

    renderHeaderAndMeta();
    renderOpponentSeats();
    renderCenterArena();
    renderSuitPickerBar();
    renderSelfAndHand();
    renderActionButtons(); // Updates shared toolbar & mobile quick bar safely
    renderScoreboard();
    renderTracker();
    renderRecordLog();
    renderEvalPanel();
    renderResultOverlay();
    renderPassCurtain();
  }

  function renderHeaderAndMeta() {
    const modeKey = (p2pNet && p2pRole === 'spectator') ? 'modeSpectator'
      : activePuzzleId ? 'modePuzzle'
      : prefs.playMode === 'p2p' ? 'modeP2P'
      : prefs.playMode === 'local' ? 'modeLocal' : 'modeSolo';
    $('modeBadge').textContent = t(modeKey);
    const felt = $('tableFelt');
    felt.className = 'table-felt p-count-' + state.playerCount;

    const tags = [state.rules.mode === 'action' ? t('presetAction') : t('presetClassic')];
    if (state.rules.mode === 'action' && state.rules.stackTwos) tags.push('2+2');
    if (state.rules.mode === 'action' && state.rules.spadeQ5) tags.push('♠Q5');
    if (state.rules.drawMode === 'until3') tags.push('D≤3');
    else if (state.rules.drawMode === 'untilInf') tags.push('D∞');
    if (state.rules.targetScore === 100 || state.rules.targetScore === 200) tags.push('→' + state.rules.targetScore);
    $('ruleTag').textContent = tags.join(' · ');

    const cryptoBadge = $('cryptoBadge');
    cryptoBadge.hidden = !cryptoProofStatus;
    if (cryptoProofStatus) cryptoBadge.textContent = cryptoProofStatus === 'verified' ? t('cryptoVerified') : 'SRA Err';

    const hostAiBadge = $('hostAiBadge');
    const hasAiInP2P = Boolean(p2pNet && Array.from({ length: state.playerCount }, (_, i) => i).some(i => !isHumanSeat(i)));
    hostAiBadge.hidden = !hasAiInP2P;
    if (hasAiInP2P) hostAiBadge.textContent = t('hostAiNote');

    const resChip = $('showResultChip');
    resChip.hidden = !(state.phase === 'ended' && resultDismissed);

    const pzBanner = $('puzzleBanner');
    pzBanner.hidden = !activePuzzleId;
    if (activePuzzleId) {
      const pz = Core.PUZZLES.find(p => p.id === activePuzzleId);
      $('puzzleTitle').textContent = pz ? (t(pz.titleKey) + ' — ' + t(pz.goalKey)) : '';
    }
  }

  function renderOpponentSeats() {
    const box = $('oppSeats');
    box.replaceChildren();
    const vSeat = viewerSeat();
    const n = state.playerCount;
    for (let k = 1; k < n; k++) {
      const s = vSeat >= 0 ? (vSeat + k) % n : k - 1;
      if (vSeat < 0 && s >= n) break;
      const chip = document.createElement('div');
      const cnt = state.hands[s] ? state.hands[s].length : 0;
      chip.className = 'seat-chip' + (state.turn === s && state.phase !== 'ended' ? ' active-turn' : '') + (cnt <= 1 && state.phase !== 'ended' ? ' low-cards' : '');
      const name = document.createElement('span');
      name.className = 'seat-name';
      name.textContent = seatDisplayName(s);
      const role = document.createElement('span');
      role.className = 'seat-role';
      role.textContent = isHumanSeat(s) ? t('humanSeat') : (t('aiSeat') + ' ' + (prefs.playMode === 'solo' ? prefs.level : (prefs.seatLevels[s] || prefs.level)));
      const count = document.createElement('span');
      count.className = 'seat-count';
      count.textContent = String(cnt);
      chip.append(name, role, count);

      if (state.rules.targetScore === 100 || state.rules.targetScore === 200) {
        const pts = document.createElement('span');
        pts.className = 'seat-pts';
        pts.textContent = String(state.matchScores[s] || 0) + t('ptsShort');
        chip.appendChild(pts);
      }

      // Show exposed suit voids compactly on the seat chip
      const voids = state.exposedVoids[s] || [];
      const voidSyms = [];
      for (let suit = 0; suit < 4; suit++) if (voids[suit]) voidSyms.push(PC.SUIT_SYMBOLS[suit]);
      if (voidSyms.length) {
        const vTag = document.createElement('span');
        vTag.className = 'seat-void';
        vTag.textContent = t('voidShort') + voidSyms.join('');
        chip.appendChild(vTag);
      }
      box.appendChild(chip);
    }
    if (vSeat < 0) {
      // Spectator sees all seats at top
      const s = n - 1;
      const chip = document.createElement('div');
      const cnt = state.hands[s] ? state.hands[s].length : 0;
      chip.className = 'seat-chip' + (state.turn === s && state.phase !== 'ended' ? ' active-turn' : '');
      chip.textContent = seatDisplayName(s) + ' · ' + cnt;
      box.appendChild(chip);
    }
  }

  function renderCenterArena() {
    $('drawCount').textContent = String(state.stockCount != null ? state.stockCount : state.stock.length);
    const reshuf = $('reshuffleBadge');
    reshuf.hidden = !state.reshuffleCount;
    if (state.reshuffleCount) reshuf.textContent = t('reshuffledN', { n: state.reshuffleCount });

    const myTurnPlaying = isMyTurnToAct() && state.phase === 'playing';
    const mustDraw = myTurnPlaying && (
      state.pendingDraw > 0 || (Core.getPlayableCards(state, state.turn).length === 0 && Core.canDrawMore(state))
    );
    const drawBtn = $('drawPileBtn');
    drawBtn.disabled = !myTurnPlaying;
    drawBtn.classList.toggle('pulse-draw', mustDraw);
    drawBtn.classList.toggle('cannot-draw', myTurnPlaying && !mustDraw);

    const suit = state.activeSuit;
    const color = PC.suitColor(suit, prefs.fourColor);
    const ring = $('activeSuitRing');
    ring.style.borderColor = color;
    $('activeSuitIcon').innerHTML = '<svg viewBox="0 0 100 100" fill="' + color + '" aria-hidden="true">' + PC.suitPath(suit) + '</svg>';
    $('activeSuitName').textContent = t(SUIT_KEYS[suit]);

    const dirEl = $('dirBadge');
    dirEl.textContent = state.direction === 1 ? t('cwLabel') : t('ccwLabel');
    dirEl.classList.toggle('ccw', state.direction === -1);

    const pendEl = $('pendingBadge');
    pendEl.hidden = !(state.pendingDraw > 0);
    if (state.pendingDraw > 0) pendEl.textContent = '+' + state.pendingDraw;

    const top = Core.topDiscard(state);
    const slot = $('lastPlayedSlot');
    if (top >= 0) slot.innerHTML = PC.renderCardSVG(top, { fourColor: prefs.fourColor });
    else slot.innerHTML = '<span class="empty-card-slot">—</span>';

    const banner = $('turnBanner');
    if (state.phase === 'ended') {
      banner.textContent = t('roundComplete') + ' — ' + seatDisplayName(state.winner);
    } else if (state.phase === 'awaitStarterSuit') {
      banner.textContent = t('pickStarterSuit');
    } else if (isMyTurnToAct()) {
      if (state.pendingDraw > 0) banner.textContent = t('mustDrawPenalty', { n: state.pendingDraw });
      else if (state.turnPhase === 'postDraw') banner.textContent = t('drewPlayablePrompt');
      else banner.textContent = t('yourTurn');
    } else {
      banner.textContent = isHumanSeat(state.turn)
        ? t('playerTurn', { name: seatDisplayName(state.turn) })
        : t('aiThinking', { name: seatDisplayName(state.turn) });
    }

    const feedEl = $('actionFeed');
    if (feedEl) {
      feedEl.hidden = actionFeedLog.length === 0 || state.phase === 'ended';
      feedEl.textContent = actionFeedLog.join(' · ');
    }

    const recentBox = $('recentSeatPlays');
    if (recentBox) {
      recentBox.replaceChildren();
      const lastBySeat = new Map();
      let latestSeat = -1;
      if (Array.isArray(state.history) && state.history.length) {
        const start = Math.max(0, state.history.length - state.playerCount * 2);
        for (let i = start; i < state.history.length; i++) {
          const h = state.history[i];
          if (!h || h.seat == null) continue;
          if (h.type === 'play' || h.type === 'draw' || h.type === 'pass') {
            lastBySeat.set(h.seat, h);
            latestSeat = h.seat;
          }
        }
      }
      if (lastBySeat.size > 0) {
        for (let s = 0; s < state.playerCount; s++) {
          const h = lastBySeat.get(s);
          if (!h) continue;
          const cell = document.createElement('div');
          cell.className = 'rsp-item ' + (s === latestSeat ? 'is-latest' : 'is-older');
          const lbl = document.createElement('span');
          lbl.className = 'rsp-name';
          lbl.textContent = seatDisplayName(s);
          cell.append(lbl);
          if (h.type === 'play' && Number.isInteger(h.card)) {
            const cw = document.createElement('span');
            cw.className = 'rsp-card';
            cw.innerHTML = PC.renderCardSVG(h.card, { fourColor: prefs.fourColor });
            cell.append(cw);
            if (h.chosenSuit != null) {
              const stTag = document.createElement('span');
              stTag.className = 'rsp-tag';
              stTag.textContent = '→' + PC.SUIT_SYMBOLS[h.chosenSuit];
              cell.append(stTag);
            }
          } else if (h.type === 'draw') {
            const tg = document.createElement('span');
            tg.className = 'rsp-tag';
            tg.textContent = t('drawBtn') + ' +' + (h.drewCount || 1);
            cell.append(tg);
          } else {
            const tg = document.createElement('span');
            tg.className = 'rsp-tag';
            tg.textContent = t('passBtn');
            cell.append(tg);
          }
          recentBox.append(cell);
        }
      }
    }

    const mBar = $('mobileEvalBar');
    if (evalOn && lastEval && lastEval.bestAction && assistAllowedForViewer() && window.innerWidth <= 959) {
      mBar.hidden = false;
      mBar.textContent = '◎ ' + formatActionLabel(lastEval.bestAction) + ' · ' + t(lastEval.insightKey);
    } else {
      mBar.hidden = true;
    }
  }

  function renderSuitPickerBar() {
    const bar = $('actionChoiceBar');
    bar.replaceChildren();
    const choosingStarter = state.phase === 'awaitStarterSuit' && isMyTurnToAct();
    const choosingWild = state.phase === 'playing' && isMyTurnToAct() && selectedCard != null &&
      Core.faceOf(selectedCard) === Core.RANK_EIGHT && state.pendingDraw === 0;
    if (!choosingStarter && !choosingWild) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    const prompt = document.createElement('span');
    prompt.className = 'choice-prompt';
    prompt.textContent = choosingStarter ? t('pickStarterSuit') : t('chooseSuitPrompt');
    bar.appendChild(prompt);

    const bestSuit = (evalOn && lastEval && lastEval.recommendedSuit != null) ? lastEval.recommendedSuit : null;
    for (let s = 0; s < 4; s++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'suit-pick-btn' + (bestSuit === s ? ' recommended' : '');
      const color = PC.suitColor(s, prefs.fourColor);
      btn.style.color = color;
      btn.innerHTML = '<svg viewBox="0 0 100 100" fill="' + color + '" aria-hidden="true">' + PC.suitPath(s) + '</svg><span>' + t(SUIT_KEYS[s]) + '</span>';
      btn.addEventListener('click', () => {
        if (choosingStarter) executeAction(state.turn, { type: 'chooseSuit', suit: s });
        else executeAction(state.turn, { type: 'play', card: selectedCard, chosenSuit: s });
      });
      bar.appendChild(btn);
    }
  }

  function renderSelfAndHand() {
    const vSeat = viewerSeat();
    const selfMeta = $('seatSelf');
    selfMeta.replaceChildren();
    selfMeta.className = 'self-meta' + (vSeat >= 0 && state.turn === vSeat && state.phase !== 'ended' ? ' active-turn' : '');
    const chip = document.createElement('span');
    chip.className = 'self-chip';
    if (vSeat >= 0) {
      const hPts = Core.handPoints(state.hands[vSeat] || []);
      chip.textContent = seatDisplayName(vSeat) + ' · ' + (state.hands[vSeat]?.length || 0) + ' ' + t('cardsShort') + ' (' + hPts + t('ptsShort') + ')';
    } else {
      chip.textContent = t('modeSpectator');
    }
    selfMeta.appendChild(chip);

    if (selectedCard != null && vSeat >= 0) {
      const prev = document.createElement('span');
      prev.className = 'combo-preview';
      prev.textContent = PC.cardLabel(selectedCard) + ' · ' + Core.cardPoints(selectedCard) + t('ptsShort');
      selfMeta.appendChild(prev);
    }

    const handEl = $('playerHand');
    handEl.replaceChildren();
    if (vSeat < 0 || (prefs.playMode === 'local' && curtainPending)) {
      const note = document.createElement('span');
      note.className = 'pile-lbl';
      note.textContent = vSeat < 0 ? t('spectatorReadOnly') : t('tapReveal');
      handEl.appendChild(note);
      return;
    }

    const rawHand = state.hands[vSeat] || [];
    const sorted = Core.sortHand(rawHand, prefs.sortMode);
    const myTurn = isMyTurnToAct() && state.phase === 'playing';
    const bestCard = (evalOn && lastEval && lastEval.bestAction && lastEval.bestAction.type === 'play') ? lastEval.bestAction.card : -1;

    for (const card of sorted) {
      const playable = myTurn && Core.isCardPlayable(state, card);
      const isSelected = selectedCard === card;
      const isWild = Core.faceOf(card) === Core.RANK_EIGHT;
      const isHinted = card === bestCard;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'card-btn' + (isSelected ? ' selected' : '') + (myTurn && !playable ? ' illegal' : '') +
        (isWild ? ' wild-glow' : '') + (isHinted ? ' hinted' : '');
      btn.setAttribute('aria-label', PC.cardLabel(card) + (isWild ? ' Wild' : ''));
      btn.innerHTML = PC.renderCardSVG(card, { fourColor: prefs.fourColor, selected: isSelected, hinted: isHinted });

      const f = Core.faceOf(card);
      if (isWild) {
        const pip = document.createElement('span');
        pip.className = 'eff-pip wild';
        pip.textContent = '★8';
        btn.appendChild(pip);
      } else if (state.rules.mode === 'action') {
        if (f === Core.RANK_TWO) {
          const pip = document.createElement('span'); pip.className = 'eff-pip atk'; pip.textContent = '+2'; btn.appendChild(pip);
        } else if (f === Core.RANK_JACK) {
          const pip = document.createElement('span'); pip.className = 'eff-pip ctrl'; pip.textContent = 'SKIP'; btn.appendChild(pip);
        } else if (Core.isSpadeQAttack(card, state.rules)) {
          const pip = document.createElement('span'); pip.className = 'eff-pip atk'; pip.textContent = '+5'; btn.appendChild(pip);
        } else if (f === Core.RANK_QUEEN) {
          const pip = document.createElement('span'); pip.className = 'eff-pip ctrl'; pip.textContent = '⇄'; btn.appendChild(pip);
        }
      }

      btn.addEventListener('click', () => {
        if (!myTurn) { showToast(t('notYourTurnToast')); return; }
        if (!playable) {
          showToast(state.pendingDraw > 0 ? t('cannotStackToast') : t('emptySelectionToast'));
          return;
        }
        if (!isWild) {
          // Single-card shedding game: one tap plays normal legal cards immediately
          executeAction(state.turn, { type: 'play', card });
        } else {
          // Wild 8 opens the 4-suit picker bar (tap again to cancel)
          selectedCard = isSelected ? null : card;
          renderSelfAndHand();
          renderSuitPickerBar();
          renderActionButtons();
        }
      });
      handEl.appendChild(btn);
    }
  }

  // Always update shared toolbar & mobile quick bar BEFORE any early return!
  function renderActionButtons() {
    const canUndo = canUndoNow();
    const canRedo = redoStack.length > 0 && !(p2pNet && p2pRole === 'spectator');
    $('undoBtn').disabled = !canUndo;
    $('redoBtn').disabled = !canRedo;
    $('mUndoBtn').disabled = !canUndo;
    $('evalToggleBtn').setAttribute('aria-pressed', String(evalOn));
    $('mEvalBtn').setAttribute('aria-pressed', String(evalOn));
    $('evalToggleBtn').disabled = false;
    $('mEvalBtn').disabled = false;
    const isP2PGuest = Boolean(p2pNet && !p2pIsHost);
    $('newRoundBtn').disabled = isP2PGuest;
    $('mNewBtn').disabled = isP2PGuest;
    $('modeBtn').disabled = false;
    $('mModeBtn').disabled = false;
    $('sortBtn').textContent = prefs.sortMode === 'suit' ? t('sortRank') : t('sortSuit');

    const playBtn = $('primaryActionBtn');
    const dpBtn = $('drawPassBtn');
    const hintBtn = $('hintBtn');

    if (!state || state.phase === 'ended' || !isMyTurnToAct() || state.phase === 'awaitStarterSuit') {
      playBtn.hidden = true;
      playBtn.disabled = true;
      dpBtn.disabled = true;
      dpBtn.classList.remove('penalty-draw', 'is-muted');
      dpBtn.textContent = t('drawBtn');
      hintBtn.disabled = !state || state.phase === 'ended' || !isMyTurnToAct();
      return;
    }

    const playable = Core.getPlayableCards(state, state.turn);
    const wildSelected = selectedCard != null && Core.faceOf(selectedCard) === Core.RANK_EIGHT && Core.isCardPlayable(state, selectedCard);
    playBtn.hidden = !wildSelected;
    playBtn.disabled = !wildSelected;
    if (wildSelected) playBtn.textContent = t('cancelWild');
    hintBtn.disabled = false;

    if (state.pendingDraw > 0) {
      dpBtn.disabled = false;
      dpBtn.classList.add('penalty-draw');
      dpBtn.classList.remove('is-muted');
      dpBtn.textContent = t('drawPenaltyBtn', { n: state.pendingDraw });
    } else if (state.turnPhase === 'postDraw') {
      dpBtn.disabled = false;
      dpBtn.classList.remove('penalty-draw', 'is-muted');
      dpBtn.textContent = t('passBtn');
    } else if (playable.length === 0) {
      dpBtn.disabled = false;
      dpBtn.classList.remove('penalty-draw', 'is-muted');
      dpBtn.textContent = Core.canDrawMore(state) ? t('drawBtn') : t('passBtn');
    } else {
      // Keep clickable so novices get clear feedback why drawing is blocked when holding a playable card (incl. Wild 8)
      dpBtn.disabled = false;
      dpBtn.classList.remove('penalty-draw');
      dpBtn.classList.add('is-muted');
      dpBtn.textContent = t('drawBtn');
    }
  }

  function renderScoreboard() {
    const grid = $('scoreboardGrid');
    grid.replaceChildren();
    if (prefs.playMode === 'solo' && state.rules.targetScore === 'single') {
      const cells = [
        [seatDisplayName(0), prefs.soloScores.wins, t('ptsShort') + ' ' + prefs.soloScores.points],
        [t('aiSeat'), prefs.soloScores.losses, '/' + prefs.soloScores.rounds]
      ];
      for (const [label, val, sub] of cells) {
        const div = document.createElement('div');
        div.className = 'score-cell';
        div.innerHTML = '<div class="sc-name"></div><div class="sc-val"></div><div class="sc-sub"></div>';
        div.children[0].textContent = label;
        div.children[1].textContent = String(val);
        div.children[2].textContent = String(sub);
        grid.appendChild(div);
      }
      $('scoreScopeNote').textContent = t('soloScoreScope');
    } else {
      for (let s = 0; s < state.playerCount; s++) {
        const div = document.createElement('div');
        div.className = 'score-cell';
        div.innerHTML = '<div class="sc-name"></div><div class="sc-val"></div><div class="sc-sub"></div>';
        div.children[0].textContent = seatDisplayName(s);
        div.children[1].textContent = String(state.matchScores[s] || 0);
        div.children[2].textContent = (state.rules.targetScore === 100 || state.rules.targetScore === 200)
          ? ('/' + state.rules.targetScore) : t('ptsShort');
        grid.appendChild(div);
      }
      $('scoreScopeNote').textContent = prefs.playMode === 'solo' ? t('soloScoreScope') : t('multiScoreScope');
    }
  }

  function renderTracker() {
    const vSeat = viewerSeat();
    const myHand = (vSeat >= 0 && state.hands[vSeat] && !(prefs.playMode === 'local' && curtainPending))
      ? new Set(state.hands[vSeat]) : new Set();
    const playedSet = new Set(state.discardPile);
    const topCard = Core.topDiscard(state);

    let eightsLeft = 0, twosLeft = 0, jacksLeft = 0, queensLeft = 0;
    for (let c = 0; c < 52; c++) {
      if (playedSet.has(c)) continue;
      const f = Core.faceOf(c);
      if (f === Core.RANK_EIGHT) eightsLeft++;
      else if (f === Core.RANK_TWO) twosLeft++;
      else if (f === Core.RANK_JACK) jacksLeft++;
      else if (f === Core.RANK_QUEEN) queensLeft++;
    }
    const bar = $('actionRemainBar');
    bar.replaceChildren();
    const p8 = document.createElement('span');
    p8.className = 'key-pill wild-pill';
    p8.textContent = '★8: ' + eightsLeft + '/4';
    bar.appendChild(p8);
    if (state.rules.mode === 'action') {
      for (const [lbl, cnt] of [['2 (+2)', twosLeft], ['J (Skip)', jacksLeft], ['Q (Rev)', queensLeft]]) {
        const sp = document.createElement('span');
        sp.className = 'key-pill act-pill';
        sp.textContent = lbl + ': ' + cnt + '/4';
        bar.appendChild(sp);
      }
    }

    $('trackerSummary').textContent = (52 - playedSet.size - myHand.size) + ' ' + t('trackerLegendUnseen');
    $('trackerLegendMineWrap').hidden = vSeat < 0;

    const matrix = $('deckMatrix');
    matrix.replaceChildren();
    for (let s = 0; s < 4; s++) {
      const row = document.createElement('div');
      row.className = 'dm-row';
      const sc = document.createElement('span');
      sc.className = 'dm-suit';
      sc.style.color = trackerSuitColor(s);
      sc.textContent = PC.SUIT_SYMBOLS[s];
      row.appendChild(sc);

      for (let f = 0; f < 13; f++) {
        const id = PC.makeCard(s, f);
        const cell = document.createElement('span');
        let cls = 'dm-cell';
        if (f === Core.RANK_EIGHT) cls += ' wild-col';
        else if (state.rules.mode === 'action' && (f === Core.RANK_TWO || f === Core.RANK_JACK || f === Core.RANK_QUEEN)) cls += ' action-col';
        if (id === topCard) cls += ' played top-now';
        else if (playedSet.has(id)) cls += ' played';
        else if (myHand.has(id)) cls += ' mine';
        cell.className = cls;
        cell.textContent = PC.FACE_LABELS[f];
        row.appendChild(cell);
      }
      matrix.appendChild(row);
    }

    // Exposed Suit Voids per seat
    const vList = $('voidList');
    vList.replaceChildren();
    for (let s = 0; s < state.playerCount; s++) {
      if (s === vSeat) continue;
      const row = document.createElement('div');
      row.className = 'void-row';
      const nm = document.createElement('span');
      nm.className = 'void-name';
      nm.textContent = seatDisplayName(s);
      const badges = document.createElement('div');
      badges.className = 'void-badges';
      let any = false;
      for (let suit = 0; suit < 4; suit++) {
        if (state.exposedVoids[s] && state.exposedVoids[s][suit]) {
          any = true;
          const b = document.createElement('span');
          const stale = (state.voidDrawsSince[s] && state.voidDrawsSince[s][suit]) || 0;
          b.className = 'v-badge' + (stale > 0 ? ' stale' : '');
          b.style.color = trackerSuitColor(suit);
          b.textContent = t('voidShort') + PC.SUIT_SYMBOLS[suit] + (stale > 0 ? (' · ' + t('staleDrawTag') + stale) : '');
          badges.appendChild(b);
        }
      }
      if (!any) {
        const sp = document.createElement('span');
        sp.className = 'v-none';
        sp.textContent = t('trackerNoVoids');
        badges.appendChild(sp);
      }
      row.append(nm, badges);
      vList.appendChild(row);
    }
  }

  function renderRecordLog() {
    const log = $('moveLog');
    log.replaceChildren();
    for (let i = 0; i < state.history.length; i++) {
      const h = state.history[i];
      const li = document.createElement('li');
      const who = seatDisplayName(h.seat);
      if (h.type === 'chooseSuit') li.textContent = who + ': → ' + PC.SUIT_SYMBOLS[h.chosenSuit];
      else if (h.type === 'play') {
        let txt = who + ': ' + PC.cardLabel(h.card);
        if (h.chosenSuit != null) txt += ' → ' + PC.SUIT_SYMBOLS[h.chosenSuit];
        if (h.skippedSeat != null) txt += ' (Skip ' + seatDisplayName(h.skippedSeat) + ')';
        if (h.reversed) txt += ' (⇄)';
        if (h.penaltyVictim != null && h.drewCount) txt += ' (+' + h.drewCount + ')';
        li.textContent = txt;
      } else if (h.type === 'draw') {
        li.textContent = who + ': ' + t('drawBtn') + ' +' + (h.drewCount || 1) + (h.reshuffled ? ' ↻' : '');
      } else {
        li.textContent = who + ': ' + t('passBtn');
      }
      log.appendChild(li);
    }
    log.scrollTop = log.scrollHeight;
  }

  function renderEvalPanel() {
    const pill = $('evalStatusTag');
    pill.textContent = evalOn ? t('evalOn') : t('evalOff');
    pill.classList.toggle('on', evalOn);
    pill.setAttribute('aria-pressed', String(evalOn));
    const body = $('evalBody');
    body.replaceChildren();
    if (!evalOn) {
      const p = document.createElement('p'); p.className = 'eval-empty'; p.textContent = t('evalPrompt');
      body.appendChild(p);
      return;
    }
    if (!assistAllowedForViewer() || (prefs.playMode === 'local' && curtainPending)) {
      const p = document.createElement('p'); p.className = 'eval-empty'; p.textContent = (prefs.playMode === 'local' && curtainPending) ? t('passCurtainDesc') : t('assistOff');
      body.appendChild(p);
      return;
    }
    if (!lastEval || !lastEval.ranked.length) {
      const p = document.createElement('p'); p.className = 'eval-empty'; p.textContent = state.phase === 'ended' ? t('evalDone') : t('notYourTurnToast');
      body.appendChild(p);
      return;
    }

    const insight = document.createElement('div');
    insight.className = 'eval-insight';
    insight.textContent = t('trackerEightsRemain') + ': ' + lastEval.unseenEights +
      (lastEval.recommendedSuit != null ? (' · ' + t('evalBestSuit') + ': ' + PC.SUIT_SYMBOLS[lastEval.recommendedSuit] + ' ' + t(SUIT_KEYS[lastEval.recommendedSuit])) : '');
    body.appendChild(insight);

    for (const item of lastEval.ranked) {
      const card = document.createElement('div');
      card.className = 'eval-item' + (item.isBest ? ' best' : '');
      const top = document.createElement('div');
      top.className = 'eval-top';
      const lbl = document.createElement('span');
      lbl.textContent = (item.isBest ? '★ ' : '') + formatActionLabel(item.action);
      const pct = document.createElement('span');
      pct.textContent = t('evalWinPct', { p: item.winProb.toFixed(1) });
      top.append(lbl, pct);
      const meta = document.createElement('div');
      meta.className = 'eval-meta';
      const rsn = document.createElement('span'); rsn.textContent = t(item.reasonKey);
      const sc = document.createElement('span'); sc.textContent = 'EV ' + (item.expectedNet >= 0 ? '+' : '') + item.expectedNet.toFixed(1);
      meta.append(rsn, sc);
      card.append(top, meta);
      body.appendChild(card);
    }
  }

  function renderResultOverlay() {
    const ov = $('roundResult');
    if (!state || state.phase !== 'ended' || resultDismissed) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    $('resultHeadline').textContent = state.matchWinner != null
      ? t('matchChampion', { name: seatDisplayName(state.matchWinner) })
      : (t('roundComplete') + ' · ' + seatDisplayName(state.winner));
    $('resultSub').textContent = (state.endReason === 'stalemate' ? t('stalemateWin') : t('emptyHandWin')) +
      ' (+' + state.roundPoints + ' ' + t('ptsShort') + ')';

    const rc = $('resultCrypto');
    rc.hidden = !cryptoProofStatus;
    if (cryptoProofStatus) rc.textContent = cryptoProofStatus === 'verified' ? t('cryptoVerified') : 'SRA Verification Failed';

    const scBox = $('resultScores');
    scBox.replaceChildren();
    for (let s = 0; s < state.playerCount; s++) {
      const row = document.createElement('div');
      row.className = 'res-row' + (s === state.winner ? ' winner' : '');
      const remPts = Core.handPoints(state.hands[s] || []);
      row.innerHTML = '<strong>' + seatDisplayName(s) + '</strong><div>+' + state.roundDeltas[s] + ' → ' + state.matchScores[s] + '</div><small>-' + remPts + ' ' + t('ptsShort') + '</small>';
      scBox.appendChild(row);
    }

    const sdBox = $('showdownPiles');
    sdBox.replaceChildren();
    for (let s = 0; s < state.playerCount; s++) {
      const row = document.createElement('div');
      row.className = 'sd-seat';
      const title = document.createElement('div');
      title.textContent = seatDisplayName(s) + ' (' + state.hands[s].length + ')';
      const cards = document.createElement('div');
      cards.className = 'sd-cards';
      for (const c of state.hands[s]) {
        const sp = document.createElement('span');
        sp.className = 'sd-chip';
        sp.style.color = trackerSuitColor(Core.suitOf(c));
        sp.textContent = PC.cardLabel(c);
        cards.appendChild(sp);
      }
      row.append(title, cards);
      sdBox.appendChild(row);
    }

    $('resultNextBtn').textContent = state.matchWinner != null ? t('newMatch') : t('newRound');
    $('resultNextBtn').disabled = Boolean(p2pNet && !p2pIsHost);
  }

  function renderPassCurtain() {
    const cur = $('passCurtain');
    if (prefs.playMode !== 'local' || !curtainPending || !state || state.phase === 'ended') {
      cur.hidden = true;
      return;
    }
    cur.hidden = false;
    $('curtainTitle').textContent = t('passToPlayer', { name: seatDisplayName(state.turn) });
    $('curtainDesc').textContent = t('passCurtainDesc');
  }

  function syncRuleControls() {
    const activeModeBtn = document.querySelector('#modeSegRow .seg-btn.active');
    const m = activeModeBtn ? activeModeBtn.dataset.mode : prefs.playMode;
    $('p2pLobbyBox').hidden = m !== 'p2p';
    $('seatConfigBox').hidden = m === 'solo';
    if (m !== 'solo') renderSeatConfig();

    const isClassic = $('rRuleMode').value === 'classic';
    if (isClassic) {
      $('rStackTwos').checked = false;
      $('rSpadeQ5').checked = false;
    }
    $('rStackTwos').disabled = isClassic;
    $('rSpadeQ5').disabled = isClassic;

    let activePreset = '';
    if (isClassic) activePreset = 'classic';
    else if ($('rStackTwos').checked && $('rSpadeQ5').checked) activePreset = 'actionQ5';
    else if ($('rStackTwos').checked && !$('rSpadeQ5').checked) activePreset = 'action';
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.preset === activePreset);
    }
  }

  // Mode dialog sync & seat configuration
  function openModeDialog() {
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.mode === prefs.playMode);
    }
    $('rPlayerCount').value = String(prefs.playerCount);
    $('assistPolicySelect').value = prefs.assistPolicy;
    $('rRuleMode').value = prefs.rules.mode;
    $('rDrawMode').value = prefs.rules.drawMode;
    $('rHandSize').value = String(prefs.rules.handSize);
    $('rStarterEight').value = prefs.rules.starterEight;
    $('rTargetScore').value = String(prefs.rules.targetScore);
    $('rStackTwos').checked = Boolean(prefs.rules.stackTwos);
    $('rSpadeQ5').checked = Boolean(prefs.rules.spadeQ5);
    applyAppearance();
    syncRuleControls();
    $('modeDialog').showModal();
  }

  function renderSeatConfig() {
    const box = $('seatConfigBox');
    box.replaceChildren();
    const n = Number($('rPlayerCount').value) || 4;
    for (let s = 0; s < n; s++) {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('span');
      lbl.textContent = t(seatCompassKey(s, n));
      const sel = document.createElement('select');
      sel.className = 'ctrl-select';
      sel.dataset.seat = String(s);
      const oH = document.createElement('option'); oH.value = 'human'; oH.textContent = t('humanSeat');
      sel.appendChild(oH);
      for (let l = 1; l <= 6; l++) {
        const oA = document.createElement('option'); oA.value = 'ai:' + l; oA.textContent = t('aiSeat') + ' Lv.' + l;
        sel.appendChild(oA);
      }
      sel.value = prefs.seatTypes[s] === 'ai' ? ('ai:' + (prefs.seatLevels[s] || 4)) : 'human';
      sel.addEventListener('change', () => {
        if (sel.value === 'human') prefs.seatTypes[s] = 'human';
        else {
          prefs.seatTypes[s] = 'ai';
          prefs.seatLevels[s] = Number(sel.value.split(':')[1]) || 4;
        }
      });
      row.append(lbl, sel);
      box.appendChild(row);
    }
  }

  function applyModeFromDialog() {
    const activeModeBtn = document.querySelector('#modeSegRow .seg-btn.active');
    const nextMode = activeModeBtn ? activeModeBtn.dataset.mode : 'solo';
    if (nextMode !== 'p2p' && p2pNet) cleanupP2P();
    prefs.playMode = nextMode;
    prefs.playerCount = Number($('rPlayerCount').value) || 4;
    prefs.assistPolicy = $('assistPolicySelect').value || 'all';
    prefs.rules = Core.normalizeRules({
      mode: $('rRuleMode').value,
      stackTwos: $('rStackTwos').checked,
      spadeQ5: $('rSpadeQ5').checked,
      drawMode: $('rDrawMode').value,
      handSize: $('rHandSize').value,
      starterEight: $('rStarterEight').value,
      targetScore: $('rTargetScore').value
    });
    prefs.felt = $('feltSelect').value;
    prefs.fourColor = $('fourColorToggle').checked;
    applyAppearance();
    savePrefs();
    $('modeDialog').close();
    startNewRound({ resetMatch: true });
    showToast(t('modeAppliedToast'));
  }

  // P2P setup helpers
  function createP2PRoom() {
    if (!P2P) { showToast('P2P unavailable in offline mode'); return; }
    cleanupP2P();
    const transport = $('p2pTransportSelect').value || 'webrtc';
    p2pIsHost = true;
    p2pRole = 'player';
    p2pMySeat = 0;
    p2pPeerSeats = new Map();
    p2pNet = new P2P.PeerTransport({
      mode: transport,
      isHost: true,
      role: 'player',
      onStatus: (st, info) => {
        if (st === 'ready') {
          showP2PRoomInfo(info);
          showToast(t('roomCreated', { code: info }));
        } else if (st === 'error') {
          showToast('P2P: ' + info);
        }
      },
      onPeerJoin: (peerId, role) => {
        if (role === 'spectator') {
          broadcastP2PState();
          return;
        }
        // Assign first open seat (1..playerCount-1) and advance controllerEpoch to cancel pending AI work
        const taken = new Set([0, ...p2pPeerSeats.values()]);
        for (let s = 1; s < prefs.playerCount; s++) {
          if (!taken.has(s)) {
            p2pPeerSeats.set(peerId, s);
            prefs.seatTypes[s] = 'human';
            clearTimeout(aiTimer);
            if (state) {
              state.controllerEpoch = (state.controllerEpoch || 0) + 1;
              state.seq = (state.seq || 0) + 1;
            }
            break;
          }
        }
        broadcastP2PState();
        renderAll();
      },
      onPeerLeave: (peerId, reason) => {
        if (p2pPeerSeats.has(peerId)) {
          const seat = p2pPeerSeats.get(peerId);
          p2pPeerSeats.delete(peerId);
          prefs.seatTypes[seat] = 'ai';
          clearTimeout(aiTimer);
          if (state) {
            state.controllerEpoch = (state.controllerEpoch || 0) + 1;
            state.seq = (state.seq || 0) + 1;
          }
          if (reason === 'voluntary') showToast(t('leftToAiMsg'));
          else {
            p2pDisconnectedNotice = Date.now();
            showToast(t('peerDisconnected'));
          }
          broadcastP2PState();
          renderAll();
          maybeScheduleAI();
        }
      },
      onMessage: (msg, fromPeer) => {
        if (msg.type === 'action_req') {
          const seat = p2pPeerSeats.get(fromPeer);
          if (seat != null && seat === msg.seat && state && state.turn === seat) {
            executeAction(seat, msg.action, { silent: true });
          }
        } else if (msg.type === 'undo_req') {
          pendingUndoReq = {
            name: msg.name || 'Peer',
            apply: () => {
              performSingleStepUndo();
              if (p2pNet) p2pNet.sendTo(fromPeer, { type: 'undo_resp', accepted: true });
            },
            decline: () => {
              if (p2pNet) p2pNet.sendTo(fromPeer, { type: 'undo_resp', accepted: false });
            }
          };
          $('undoReqDesc').textContent = t('undoRequestDesc', { name: pendingUndoReq.name });
          $('undoReqDialog').showModal();
        } else if (msg.type === 'undo_resp') {
          if (msg.accepted) {
            performSingleStepUndo();
            showToast(t('undoAccepted'));
          } else {
            showToast(t('undoDeclined'));
          }
        }
      }
    });
    prefs.playMode = 'p2p';
    p2pNet.start();
    startP2PRound();
  }

  function joinP2PRoom(asSpectator) {
    if (!P2P) { showToast('P2P unavailable in offline mode'); return; }
    const code = P2P.normalizeRoomCode($('joinRoomInput').value);
    if (code.length !== 4) { showToast(t('roomInvalid')); return; }
    cleanupP2P();
    const transport = $('p2pTransportSelect').value || 'webrtc';
    p2pIsHost = false;
    p2pRole = asSpectator ? 'spectator' : 'player';
    p2pMySeat = asSpectator ? -1 : 1;
    p2pSyncedSeq = -1;
    p2pSyncedRound = 0;
    p2pNet = new P2P.PeerTransport({
      mode: transport,
      roomCode: code,
      isHost: false,
      role: p2pRole,
      onStatus: (st, info) => {
        if (st === 'ready' || st === 'connected') showP2PRoomInfo(code);
        else if (st === 'rejected') showToast('Rejected: ' + info);
      },
      onMessage: msg => {
        if (msg.type === 'state_sync' && msg.state) {
          // Array.isArray defensive guard & (roundNo, seq) stale-packet rejection!
          const inc = msg.state;
          const incRound = Number.isInteger(inc.roundNo) ? inc.roundNo : 1;
          const incSeq = Number.isInteger(inc.seq) ? inc.seq : 0;
          if (incRound < p2pSyncedRound || (incRound === p2pSyncedRound && incSeq <= p2pSyncedSeq)) return;
          p2pSyncedRound = incRound;
          p2pSyncedSeq = incSeq;
          if (Number.isInteger(msg.assignedSeat) && p2pRole === 'player') p2pMySeat = msg.assignedSeat;
          if (msg.rules) prefs.rules = Core.normalizeRules(msg.rules);
          if (['off', 'all', 'seat0'].includes(msg.assistPolicy)) {
            prefs.assistPolicy = msg.assistPolicy;
            if (!assistAllowedForViewer() && evalOn) {
              evalOn = false;
              lastEval = null;
            }
          }
          cryptoProofStatus = msg.cryptoStatus || cryptoProofStatus;
          state = Core.cloneState({
            playerCount: inc.playerCount,
            rules: inc.rules || prefs.rules,
            phase: inc.phase,
            turn: inc.turn,
            direction: inc.direction,
            dealer: inc.dealer,
            roundNo: incRound,
            seq: incSeq,
            controllerEpoch: Number.isInteger(inc.controllerEpoch) ? inc.controllerEpoch : 0,
            hands: Array.isArray(inc.hands) ? inc.hands : [],
            stock: Array.isArray(inc.stock) ? inc.stock : [],
            stockCount: inc.stockCount,
            discardPile: Array.isArray(inc.discardPile) ? inc.discardPile : [],
            activeSuit: inc.activeSuit,
            pendingDraw: inc.pendingDraw,
            drawsThisTurn: inc.drawsThisTurn,
            turnPhase: inc.turnPhase,
            consecutivePasses: inc.consecutivePasses,
            reshuffleCount: inc.reshuffleCount,
            exposedVoids: Array.isArray(inc.exposedVoids) ? inc.exposedVoids : undefined,
            voidDrawsSince: Array.isArray(inc.voidDrawsSince) ? inc.voidDrawsSince : undefined,
            noEightDraws: Array.isArray(inc.noEightDraws) ? inc.noEightDraws : undefined,
            playedBySeat: Array.isArray(inc.playedBySeat) ? inc.playedBySeat : undefined,
            initialMatchScores: Array.isArray(inc.initialMatchScores) ? inc.initialMatchScores : undefined,
            matchScores: Array.isArray(inc.matchScores) ? inc.matchScores : undefined,
            roundPoints: inc.roundPoints,
            roundDeltas: Array.isArray(inc.roundDeltas) ? inc.roundDeltas : undefined,
            netScores: Array.isArray(inc.netScores) ? inc.netScores : undefined,
            winner: inc.winner,
            matchWinner: inc.matchWinner,
            endReason: inc.endReason,
            lastActionNote: inc.lastActionNote || null,
            starterCard: inc.starterCard != null ? inc.starterCard : null,
            history: Array.isArray(inc.history) ? inc.history : []
          });
          renderAll();
        } else if (msg.type === 'undo_req' && p2pRole === 'player') {
          pendingUndoReq = {
            name: msg.name || 'Host',
            apply: () => {
              if (p2pNet) p2pNet.sendTo(p2pNet.hostPeerId, { type: 'undo_resp', accepted: true, fromSeat: p2pMySeat });
            },
            decline: () => {
              if (p2pNet) p2pNet.sendTo(p2pNet.hostPeerId, { type: 'undo_resp', accepted: false, fromSeat: p2pMySeat });
            }
          };
          $('undoReqDesc').textContent = t('undoRequestDesc', { name: pendingUndoReq.name });
          $('undoReqDialog').showModal();
        } else if (msg.type === 'undo_resp') {
          showToast(msg.accepted ? t('undoAccepted') : t('undoDeclined'));
        }
      }
    });
    prefs.playMode = 'p2p';
    p2pNet.start();
    $('modeDialog').close();
    renderAll();
  }

  function showP2PRoomInfo(code) {
    const info = $('p2pRoomInfo');
    const leaveRow = $('p2pLeaveRow');
    info.hidden = false;
    leaveRow.hidden = false;
    info.replaceChildren();
    const strong = document.createElement('strong');
    strong.textContent = 'Room: ' + code;
    info.appendChild(strong);
    const shareUrl = location.origin + location.pathname + '?room=' + encodeURIComponent(code);
    if (typeof window.QrEncode === 'function') {
      const qrDiv = document.createElement('div');
      qrDiv.innerHTML = window.QrEncode(shareUrl, 'M').toSvg({ pixelSize: 132, margin: 2 });
      info.appendChild(qrDiv);
    }
  }

  // Share + QR dialog (R053)
  function buildShareUrl(puzzleId) {
    const base = (location.protocol === 'file:' ? 'https://peterkuo.github.io/crazy-eights/' : (location.origin + location.pathname));
    const u = new URL(base);
    u.searchParams.set('lang', document.documentElement.lang || 'en');
    if (p2pNet) u.searchParams.set('room', p2pNet.roomCode);
    if (puzzleId) u.hash = 'puzzle=' + encodeURIComponent(puzzleId);
    else if (activePuzzleId) u.hash = 'puzzle=' + encodeURIComponent(activePuzzleId);
    return u.toString();
  }

  function openShareDialog(puzzleId) {
    const url = buildShareUrl(puzzleId);
    $('shareUrlInput').value = url;
    $('shareDesc').textContent = p2pNet
      ? t('shareDescRoom', { code: p2pNet.roomCode })
      : ((puzzleId || activePuzzleId) ? t('shareDescPuzzle')
      : (state && state.phase === 'ended' && state.winner != null)
        ? t('shareDescResult', { winner: seatDisplayName(state.winner), pts: state.roundPoints || 0 })
        : t('shareDescDefault'));
    const qrBox = $('shareQrBox');
    if (typeof window.QrEncode === 'function') {
      qrBox.innerHTML = window.QrEncode(url, 'M').toSvg({ pixelSize: 200, margin: 2 });
    } else {
      qrBox.textContent = url;
    }
    $('shareNativeBtn').hidden = typeof navigator.share !== 'function';
    $('shareDialog').showModal();
  }

  async function copyText(text) {
    try {
      await copyWithFallback(text);
      showToast(t('copied'));
    } catch {
      showToast(t('copyFailed'));
    }
  }

  // Puzzles dialog
  function openPuzzleDialog() {
    const list = $('puzzleList');
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const card = document.createElement('div');
      card.className = 'pz-card';
      const info = document.createElement('div');
      info.className = 'pz-info';
      const title = document.createElement('div'); title.className = 'pz-title'; title.textContent = t(pz.titleKey);
      const goal = document.createElement('div'); goal.className = 'pz-goal'; goal.textContent = t(pz.goalKey);
      info.append(title, goal);
      const acts = document.createElement('div'); acts.className = 'pz-actions';
      const loadBtn = document.createElement('button'); loadBtn.type = 'button'; loadBtn.className = 'act-btn primary'; loadBtn.textContent = t('puzzleLoad');
      loadBtn.addEventListener('click', () => {
        loadPuzzle(pz.id);
        $('puzzleDialog').close();
      });
      const shBtn = document.createElement('button'); shBtn.type = 'button'; shBtn.className = 'act-btn'; shBtn.textContent = t('puzzleShare');
      shBtn.addEventListener('click', () => openShareDialog(pz.id));
      acts.append(loadBtn, shBtn);
      card.append(info, acts);
      list.appendChild(card);
    }
    $('puzzleDialog').showModal();
  }

  function loadPuzzle(puzzleId) {
    cleanupP2P();
    activePuzzleId = puzzleId;
    selectedCard = null;
    lastEval = null;
    resultDismissed = false;
    actionFeedLog = [];
    undoStack = [];
    redoStack = [];
    prefs.playMode = 'solo';
    curtainPending = false;
    revealedSeat = 0;
    state = Core.createPuzzleState(puzzleId);
    renderAll();
  }

  // Record IO (#ioDialog)
  function openIoDialog() {
    $('ioTextarea').value = state ? Core.exportRecord(state) : '';
    $('ioStatus').textContent = '';
    $('ioDialog').showModal();
  }

  function bindEvents() {
    $('language').addEventListener('change', e => {
      prefs.lang = e.target.value;
      savePrefs();
      applyLanguage();
    });
    $('levelSelect').addEventListener('change', e => {
      prefs.level = Number(e.target.value) || 4;
      savePrefs();
      lastEval = null;
      renderAll();
    });
    $('shareBtn').addEventListener('click', () => openShareDialog());
    $('resultShareBtn').addEventListener('click', () => openShareDialog());
    $('help').addEventListener('click', () => $('helpDialog').showModal());

    // Close modal buttons
    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.addEventListener('click', () => {
        const dlg = $(btn.dataset.close);
        if (dlg && dlg.open) dlg.close();
      });
    }

    // Tabs
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.addEventListener('click', () => switchTab(btn.dataset.tabTarget));
    }
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      btn.addEventListener('click', () => switchSideTab(btn.dataset.sideTarget));
    }

    // Primary gameplay actions (Cancel Wild 8 when selected)
    $('primaryActionBtn').addEventListener('click', () => {
      if (selectedCard != null && Core.faceOf(selectedCard) === Core.RANK_EIGHT) {
        selectedCard = null;
        renderSelfAndHand();
        renderSuitPickerBar();
        renderActionButtons();
        return;
      }
      if (!state || !isMyTurnToAct()) { showToast(t('notYourTurnToast')); return; }
      if (selectedCard == null) { showToast(t('emptySelectionToast')); return; }
      executeAction(state.turn, { type: 'play', card: selectedCard });
    });

    const handleDrawOrPass = () => {
      if (!state || !isMyTurnToAct()) { showToast(t('notYourTurnToast')); return; }
      if (state.pendingDraw > 0) executeAction(state.turn, { type: 'draw' });
      else if (state.turnPhase === 'postDraw') executeAction(state.turn, { type: 'pass' });
      else if (Core.getPlayableCards(state, state.turn).length === 0) {
        executeAction(state.turn, { type: Core.canDrawMore(state) ? 'draw' : 'pass' });
      } else {
        showToast(t('mustPlayToast'));
      }
    };
    $('drawPassBtn').addEventListener('click', handleDrawOrPass);
    $('drawPileBtn').addEventListener('click', handleDrawOrPass);

    $('sortBtn').addEventListener('click', () => {
      prefs.sortMode = prefs.sortMode === 'suit' ? 'rank' : 'suit';
      savePrefs();
      renderSelfAndHand();
      renderActionButtons();
    });

    $('hintBtn').addEventListener('click', () => {
      if (!state || state.phase === 'ended') return;
      if (activePuzzleId) {
        const pz = Core.PUZZLES.find(p => p.id === activePuzzleId);
        if (pz) { showToast(t(pz.hintKey)); return; }
      }
      if (!isMyTurnToAct()) { showToast(t('notYourTurnToast')); return; }
      computeEval();
      if (lastEval && lastEval.bestAction) {
        showToast('★ ' + formatActionLabel(lastEval.bestAction) + ' — ' + t(lastEval.insightKey));
        if (lastEval.bestAction.type === 'play') selectedCard = lastEval.bestAction.card;
        renderSelfAndHand();
        renderSuitPickerBar();
        renderActionButtons();
      }
    });
    $('puzzleHintBtn').addEventListener('click', () => {
      const pz = Core.PUZZLES.find(p => p.id === activePuzzleId);
      if (pz) showToast(t(pz.hintKey));
    });
    $('puzzleRetryBtn').addEventListener('click', () => {
      if (activePuzzleId) loadPuzzle(activePuzzleId);
    });

    // Toolbar & mobile quick bar
    $('undoBtn').addEventListener('click', handleUndo);
    $('mUndoBtn').addEventListener('click', handleUndo);
    $('redoBtn').addEventListener('click', handleRedo);
    $('evalToggleBtn').addEventListener('click', toggleEval);
    $('mEvalBtn').addEventListener('click', toggleEval);
    $('evalStatusTag').addEventListener('click', toggleEval);
    $('newRoundBtn').addEventListener('click', () => startNewRound({ resetMatch: false }));
    $('mNewBtn').addEventListener('click', () => startNewRound({ resetMatch: false }));
    $('modeBtn').addEventListener('click', openModeDialog);
    $('mModeBtn').addEventListener('click', openModeDialog);

    $('resetScoreBtn').addEventListener('click', () => {
      const btn = $('resetScoreBtn');
      if (!resetScoreArmed) {
        resetScoreArmed = true;
        btn.classList.add('confirm-danger');
        btn.textContent = t('confirmResetScores');
        clearTimeout(resetScoreTimer);
        resetScoreTimer = setTimeout(() => {
          resetScoreArmed = false;
          btn.classList.remove('confirm-danger');
          btn.textContent = t('resetScores');
        }, 3000);
        return;
      }
      clearTimeout(resetScoreTimer);
      resetScoreArmed = false;
      btn.classList.remove('confirm-danger');
      btn.textContent = t('resetScores');
      if (prefs.playMode === 'solo') prefs.soloScores = { wins: 0, losses: 0, points: 0, rounds: 0 };
      else prefs.multiScores = { wins: 0, rounds: 0, bySeat: [0, 0, 0, 0] };
      matchScores = new Array(prefs.playerCount).fill(0);
      if (state) { state.initialMatchScores = matchScores.slice(); state.matchScores = matchScores.slice(); }
      savePrefs();
      renderScoreboard();
      showToast(t('scoresResetToast'));
    });

    // Result overlay
    $('resultCloseBtn').addEventListener('click', () => {
      resultDismissed = true;
      renderAll();
    });
    $('resultNextBtn').addEventListener('click', () => {
      startNewRound({ resetMatch: Boolean(state && state.matchWinner != null) });
    });
    $('resultReplayBtn').addEventListener('click', () => {
      resultDismissed = true;
      renderAll();
      if (window.innerWidth <= 959) switchTab('record');
      else switchSideTab('record');
    });
    $('showResultChip').addEventListener('click', () => {
      resultDismissed = false;
      renderResultOverlay();
      renderHeaderAndMeta();
    });

    // Curtain & Undo consent dialog
    $('curtainRevealBtn').addEventListener('click', () => {
      curtainPending = false;
      renderAll();
    });
    $('undoAcceptBtn').addEventListener('click', () => {
      $('undoReqDialog').close();
      if (pendingUndoReq) { pendingUndoReq.apply(); pendingUndoReq = null; }
    });
    $('undoDeclineBtn').addEventListener('click', () => {
      $('undoReqDialog').close();
      if (pendingUndoReq && typeof pendingUndoReq.decline === 'function') pendingUndoReq.decline();
      pendingUndoReq = null;
    });

    // Mode dialog controls
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.addEventListener('click', () => {
        for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) b.classList.toggle('active', b === btn);
        const m = btn.dataset.mode;
        if (m === 'local' && prefs.seatTypes.filter(x => x !== 'ai').length < 2) {
          prefs.seatTypes = ['human', 'human', 'human', 'human'];
        } else if (m === 'solo') {
          prefs.seatTypes = ['human', 'ai', 'ai', 'ai'];
        }
        syncRuleControls();
      });
    }
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.addEventListener('click', () => {
        const pr = Core.RULE_PRESETS[btn.dataset.preset] || Core.RULE_PRESETS.classic;
        $('rRuleMode').value = pr.mode;
        $('rStackTwos').checked = pr.stackTwos;
        $('rSpadeQ5').checked = pr.spadeQ5;
        syncRuleControls();
      });
    }
    $('rRuleMode').addEventListener('change', syncRuleControls);
    $('rStackTwos').addEventListener('change', syncRuleControls);
    $('rSpadeQ5').addEventListener('change', syncRuleControls);
    $('rPlayerCount').addEventListener('change', renderSeatConfig);
    $('applyModeBtn').addEventListener('click', applyModeFromDialog);

    // Room invitation dialog (?room=XXXX)
    $('inviteJoinBtn').addEventListener('click', () => {
      if ($('inviteDialog').open) $('inviteDialog').close();
      joinP2PRoom(false);
    });
    $('inviteSpectateBtn').addEventListener('click', () => {
      if ($('inviteDialog').open) $('inviteDialog').close();
      joinP2PRoom(true);
    });

    // P2P buttons
    $('createRoomBtn').addEventListener('click', createP2PRoom);
    $('joinRoomBtn').addEventListener('click', () => joinP2PRoom(false));
    $('spectateBtn').addEventListener('click', () => joinP2PRoom(true));
    $('leaveToAiBtn').addEventListener('click', () => {
      cleanupP2P({ voluntary: true });
      prefs.playMode = 'solo';
      showToast(t('leftToAiMsg'));
      renderAll();
    });
    $('disconnectBtn').addEventListener('click', () => {
      cleanupP2P();
      prefs.playMode = 'solo';
      renderAll();
    });

    // Appearance sync
    const syncFelt = val => { prefs.felt = val; savePrefs(); applyAppearance(); renderCenterArena(); };
    const syncFourColor = val => { prefs.fourColor = val; savePrefs(); applyAppearance(); renderAll(); };
    $('feltSelect').addEventListener('change', e => syncFelt(e.target.value));
    $('helpFeltSelect').addEventListener('change', e => syncFelt(e.target.value));
    if ($('helpAiSpeedSelect')) {
      $('helpAiSpeedSelect').addEventListener('change', e => {
        prefs.aiSpeed = e.target.value;
        savePrefs();
      });
    }
    const feltArea = document.querySelector('.table-felt');
    if (feltArea) {
      feltArea.addEventListener('click', e => {
        if (e.target.closest('button, a, select, input, .player-hand, .round-result')) return;
        flushPendingPacing();
      });
    }
    $('fourColorToggle').addEventListener('change', e => syncFourColor(e.target.checked));
    $('helpFourColor').addEventListener('change', e => syncFourColor(e.target.checked));
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        prefs.shellTheme = btn.dataset.swatch;
        savePrefs();
        applyShellTheme();
      });
    });
    if ($('helpShellColor')) {
      $('helpShellColor').addEventListener('input', e => {
        prefs.shellTheme = 'custom';
        prefs.shellCustomColor = e.target.value;
        savePrefs();
        applyShellTheme();
      });
    }
    initPaneResizer();

    // IO & Puzzles & Share
    $('ioBtn').addEventListener('click', openIoDialog);
    $('ioCopyBtn').addEventListener('click', () => copyText($('ioTextarea').value));
    $('ioDownloadBtn').addEventListener('click', () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.download = 'crazy-eights-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    $('ioImportBtn').addEventListener('click', () => {
      const res = Core.importRecord($('ioTextarea').value);
      if (!res.ok) {
        $('ioStatus').textContent = t('recordError', { err: res.error });
        showToast(t('recordError', { err: res.error }));
        return;
      }
      state = res.state;
      prefs.rules = state.rules;
      prefs.playerCount = state.playerCount;
      matchScores = state.matchScores.slice();
      activePuzzleId = null;
      selectedCard = null;
      actionFeedLog = [];
      undoStack = [];
      redoStack = [];
      resultDismissed = false;
      $('ioStatus').textContent = t('recordLoaded');
      showToast(t('recordLoaded'));
      $('ioDialog').close();
      renderAll();
      if (state.phase !== 'ended') maybeScheduleAI();
    });

    $('puzzleBtn').addEventListener('click', openPuzzleDialog);
    $('shareCopyLinkBtn').addEventListener('click', () => copyText($('shareUrlInput').value));
    $('shareCopyRecordBtn').addEventListener('click', () => copyText(state ? Core.exportRecord(state) : ''));
    $('shareNativeBtn').addEventListener('click', async () => {
      try {
        await navigator.share({ title: t('pageTitle'), url: $('shareUrlInput').value });
      } catch { /* cancelled */ }
    });

    // Keyboard shortcuts (? opens help, Esc closes dialogs)
    document.addEventListener('keydown', e => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
      if (e.key === '?' && !$('helpDialog').open) $('helpDialog').showModal();
    });

    // Fatal escape hatch buttons (never call banned reload method!)
    $('fatalResetBtn').addEventListener('click', () => {
      clearStore();
      location.replace(location.href);
    });
    $('fatalReloadBtn').addEventListener('click', () => location.replace(location.href));

    window.crazyEightsCanRefresh = () => !state || state.phase === 'ended' || state.history.length === 0;
  }

  function showFatal(err) {
    const ov = $('fatalOverlay');
    if (!ov) return;
    $('fatalMsg').textContent = String(err && err.message ? err.message : err);
    ov.hidden = false;
  }

  window.addEventListener('error', e => { if (e && e.error) showFatal(e.error); });
  window.addEventListener('unhandledrejection', e => { if (e && e.reason) showFatal(e.reason); });

  function init() {
    loadSavedPrefs();
    bindEvents();
    const hash = location.hash || '';
    const m = /^#puzzle=([a-z0-9-]+)$/i.exec(hash);
    if (m && Core.PUZZLES.some(p => p.id === m[1])) {
      loadPuzzle(m[1]);
    } else {
      startNewRound({ resetMatch: true });
    }
    applyLanguage();

    // Show debug transport selector only when ?debug=1 is present
    const params = new URLSearchParams(location.search);
    if (params.get('debug') === '1' && $('p2pTransportRow')) {
      $('p2pTransportRow').hidden = false;
    }

    // Pre-fill room code and show direct join invitation modal when opened via ?room=XXXX
    const roomParam = params.get('room');
    if (roomParam && $('joinRoomInput')) {
      const cleanCode = P2P ? P2P.normalizeRoomCode(roomParam) : roomParam.toUpperCase().slice(0, 4);
      $('joinRoomInput').value = cleanCode;
      if (P2P && cleanCode.length === 4 && params.get('noinvite') !== '1' && $('inviteDialog')) {
        $('inviteDesc').textContent = t('inviteDesc', { code: cleanCode });
        $('inviteDialog').showModal();
      }
    }
    void p2pDisconnectedNotice;
    void mpLookup;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();

async function copyWithFallback(text) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Clipboard access can be unavailable even on a secure origin.
  }
  const active = document.activeElement;
  const field = document.createElement('textarea');
  field.readOnly = true;
  field.value = text;
  field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;font-size:16px';
  (active?.closest('dialog[open]') || document.body).append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    if (!document.execCommand('copy')) throw new Error('Copy unavailable');
  } finally {
    field.remove();
    active?.focus({ preventScroll: true });
  }
}
