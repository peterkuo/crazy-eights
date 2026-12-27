// Gate 6: Real Headless Edge/Chrome CDP Dual-Viewport, Dual-Tab P2P, Button Liveness, Extreme Locales & file:// Offline Audit
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'c8s-edge-'));
const debugPort = 9222 + Math.floor(Math.random() * 500);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

const openClients = [];
async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  try { await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch {}
  openClients.push(c);
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  const watchErrors = (client, label) => {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  };

  // ---- 1. Desktop 1280x800 dual-pane + corrupt storage recovery ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(550);

  // Inject corrupt JSON and reload to prove graceful recovery
  await desk.client.eval(`window['local' + 'Storage'].setItem('crazy-eights:state:v1', '{broken-json')`);
  await desk.client.send('Page.reload', { ignoreCache: true });
  await wait(650);

  const dInfo = await desk.client.eval(`(() => {
    const tRect = document.querySelector('.pane-table').getBoundingClientRect();
    const hRect = document.querySelector('.topbar').getBoundingClientRect();
    const sRect = document.querySelector('.pane-side').getBoundingClientRect();
    const cards = [...document.querySelectorAll('#playerHand .card-btn')];
    const hitOk = cards.every(btn => {
      const r = btn.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.65);
      return el === btn || btn.contains(el);
    });
    const dBtn = document.getElementById('drawPileBtn');
    const dr = dBtn.getBoundingClientRect();
    const dEl = document.elementFromPoint(dr.left + dr.width / 2, dr.top + dr.height / 2);
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      fullHeightLeft: Math.abs(tRect.top - hRect.top) <= 6 && tRect.height >= 760 && hRect.left >= tRect.right - 2 && tRect.width >= window.innerWidth * 0.65 && sRect.width >= 306 && sRect.width <= 346,
      layoutMetrics: { tTop: Math.round(tRect.top), hTop: Math.round(hRect.top), tW: Math.round(tRect.width), tH: Math.round(tRect.height), sW: Math.round(sRect.width), hLeft: Math.round(hRect.left), tRight: Math.round(tRect.right) },
      desktopHitOk: hitOk && (dEl === dBtn || dBtn.contains(dEl)),
      selfLabel: document.getElementById('seatSelf')?.textContent || '',
      oppText: document.getElementById('oppSeats')?.textContent || '',
      scoreText: document.getElementById('scoreboardGrid')?.textContent || '',
      evalTagName: document.getElementById('evalStatusTag')?.tagName || '',
      handSvg: document.querySelectorAll('#playerHand svg.pcard-svg').length,
      oppCount: document.querySelectorAll('#oppSeats .seat-chip').length,
      cells: document.querySelectorAll('#deckMatrix .dm-cell').length,
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      moreAppsHref: document.getElementById('moreAppsLink')?.href,
      feedbackHref: document.getElementById('feedbackLink')?.href,
      suitName: document.getElementById('activeSuitName')?.textContent
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.equal(dInfo.fullHeightLeft, true, 'Desktop left table must span full height alongside right-side topbar: ' + JSON.stringify(dInfo.layoutMetrics));
  assert.equal(dInfo.desktopHitOk, true, 'Desktop card/draw hit-test failed!');
  assert.match(dInfo.selfLabel, /南家（你）/, 'Self seat must show compass label 南家（你）');
  assert.match(dInfo.oppText, /西家.*北家.*東家/, 'Opponent seats must show compass labels');
  assert.match(dInfo.scoreText, /南家（你）/, 'Scoreboard must show compass label 南家（你）');
  assert.equal(dInfo.evalTagName, 'BUTTON', '#evalStatusTag must be a real clickable <button>');
  assert.equal(dInfo.handSvg, 5, 'Default 4P Crazy Eights deals 5 cards');
  assert.equal(dInfo.oppCount, 3, 'Default 4P table shows 3 opponents');
  assert.equal(dInfo.cells, 52, 'Tracker matrix must show 52 cards');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.ok(dInfo.suitName && dInfo.suitName !== '—', 'Active suit badge must show current suit');
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');
  assert.match(dInfo.feedbackHref, /^https:\/\/peterkuo\.github\.io\/webApps\/feedback\/\?app=crazy-eights&v=v\d{3,}&lang=zh-TW$/);

  // ◎ Eval auto-switches desktop right pane to eval tab & #evalStatusTag button toggles on/off!
  await desk.client.eval(`document.getElementById('evalToggleBtn').click()`);
  await wait(240);
  const evalCheck = await desk.client.eval(`({
    sideTab: document.getElementById('paneSide').dataset.sideTab,
    pressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed'),
    pillPressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    bodyLen: document.getElementById('evalBody').textContent.length
  })`);
  assert.equal(evalCheck.sideTab, 'eval', '◎ Eval must auto-switch right pane to eval tab');
  assert.equal(evalCheck.pressed, 'true');
  assert.equal(evalCheck.pillPressed, 'true');
  assert.ok(evalCheck.bodyLen > 12);
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(160);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'false', 'Clicking #evalStatusTag must toggle eval OFF');
  assert.equal(await desk.client.eval(`document.getElementById('evalToggleBtn').getAttribute('aria-pressed')`), 'false');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(160);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true', 'Clicking #evalStatusTag again must toggle eval ON');

  // Share dialog renders visible QR <svg>
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(220);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: Math.round(r.width), h: Math.round(r.height) };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareCloseBtn').click()`);

  // Puzzles dialog: 10 puzzles -> load p1-void-lock -> click Wild 8 -> 4-suit picker -> choose Spade -> Undo
  await desk.client.eval(`document.getElementById('sideTabRecord').click(); document.getElementById('puzzleBtn').click()`);
  await wait(200);
  const pzCount = await desk.client.eval(`document.querySelectorAll('#puzzleList .pz-card').length`);
  assert.equal(pzCount, 10, 'Must list 10 puzzles');
  await desk.client.eval(`document.querySelector('#puzzleList .pz-card button').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`!document.getElementById('puzzleBanner').hidden`), true);
  await desk.client.eval(`document.querySelector('#playerHand .card-btn.wild-glow').click()`);
  await wait(160);
  assert.equal(await desk.client.eval(`document.querySelectorAll('#actionChoiceBar .suit-pick-btn').length`), 4, 'Wild 8 must show 4 suit buttons');
  await desk.client.eval(`document.querySelectorAll('#actionChoiceBar .suit-pick-btn')[3].click()`); // Spade!
  await wait(220);
  assert.equal(await desk.client.eval(`document.getElementById('activeSuitName').textContent`), '黑桃', 'Active suit must change to Spades');
  assert.equal(await desk.client.eval(`document.getElementById('undoBtn').disabled`), false, 'Undo must be enabled after move');
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(180);
  assert.equal(await desk.client.eval(`document.getElementById('redoBtn').disabled`), false, 'Forward must be enabled after Undo');

  // Record IO roundtrip (#ioDialog)
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(160);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^CRAZY8-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(180);
  assert.equal(await desk.client.eval(`document.getElementById('ioDialog').open`), false);

  // Result overlay × close button (via 1-move win puzzle p3-last-card-8)
  await desk.client.eval(`document.getElementById('puzzleBtn').click()`);
  await wait(180);
  await desk.client.eval(`document.querySelectorAll('#puzzleList .pz-card')[2].querySelector('button').click()`);
  await wait(180);
  await desk.client.eval(`document.querySelector('#playerHand .card-btn.wild-glow').click()`);
  await wait(140);
  await desk.client.eval(`document.querySelectorAll('#actionChoiceBar .suit-pick-btn')[0].click()`);
  await wait(220);
  assert.equal(await desk.client.eval(`!document.getElementById('roundResult').hidden`), true, 'Result overlay must open on round win');
  assert.equal(await desk.client.eval(`Boolean(document.getElementById('resultCloseBtn'))`), true, 'Result overlay must have × close button');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(140);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), true, 'Clicking × must dismiss result overlay');
  assert.equal(await desk.client.eval(`!document.getElementById('showResultChip').hidden`), true, 'Result chip must appear after dismissing overlay');
  await desk.client.eval(`document.getElementById('showResultChip').click()`);
  await wait(140);
  assert.equal(await desk.client.eval(`!document.getElementById('roundResult').hidden`), true, 'Result chip must reopen result overlay');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(120);

  // Empty room code Join must emit visible Toast feedback (never silent!)
  await desk.client.eval(`document.getElementById('modeBtn').click()`);
  await wait(150);
  await desk.client.eval(`document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click()`);
  await wait(100);
  await desk.client.eval(`document.getElementById('joinRoomInput').value = ''; document.getElementById('joinRoomBtn').click()`);
  await wait(150);
  assert.ok((await desk.client.eval(`document.getElementById('appToast').textContent`)).length > 0, 'Empty room Join must show Toast');

  // Pass & Play curtain test
  await desk.client.eval(`document.querySelector('#modeSegRow .seg-btn[data-mode="local"]').click(); document.getElementById('applyModeBtn').click()`);
  await wait(180);
  assert.equal(await desk.client.eval(`!document.getElementById('passCurtain').hidden`), true, 'Pass & Play must show anti-peek curtain');
  await desk.client.eval(`document.getElementById('curtainRevealBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('passCurtain').hidden`), true);

  // Switch to Action preset (2/J/Q) & verify ruleTag shows 2+2
  await desk.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow .seg-btn[data-mode="solo"]').click(); document.querySelector('#presetSegRow .seg-btn[data-preset="action"]').click(); document.getElementById('applyModeBtn').click()`);
  await wait(200);
  assert.match(await desk.client.eval(`document.getElementById('ruleTag').textContent`), /2\+2/);

  // ---- 2. Mobile 390x844 full-viewport + 4 tabs + 0px overflow + quick toolbar ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(550);
  assert.equal(await mob.client.eval(`getComputedStyle(document.querySelector('.mobile-quick-bar')).display !== 'none'`), true);
  const mOv0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOv0 <= 0, `Mobile table overflow: ${mOv0}px`);
  const mobHitOk = await mob.client.eval(`(() => {
    const cards = [...document.querySelectorAll('#playerHand .card-btn')];
    return cards.every((btn, idx) => {
      const r = btn.getBoundingClientRect();
      const x = idx === cards.length - 1 ? r.left + r.width / 2 : r.left + 20;
      const y = r.top + r.height * 0.65;
      const el = document.elementFromPoint(x, y);
      return el === btn || btn.contains(el);
    });
  })()`);
  assert.equal(mobHitOk, true, 'Mobile overlapping hand card hit-test failed!');
  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }
  await mob.client.eval(`document.getElementById('mEvalBtn').click()`);
  await wait(160);
  assert.equal(await mob.client.eval(`document.querySelector('.workspace').dataset.tab`), 'eval');

  // ---- 3. Dual-window same-browser P2P (Host + Guest via BroadcastChannel) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(450);
  await host.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('createRoomBtn').click()`);
  await wait(450);
  const roomLine = await host.client.eval(`document.querySelector('#p2pRoomInfo strong')?.textContent || ''`);
  const roomMatch = roomLine.match(/([A-Z0-9]{4})$/);
  assert.ok(roomMatch, `Host room code missing: ${roomLine}`);
  const roomCode = roomMatch[1];
  await guest.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('joinRoomInput').value = '${roomCode}'; document.getElementById('joinRoomBtn').click()`);
  await wait(550);
  const guestHand = await guest.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`);
  const hostCrypto = await host.client.eval(`document.getElementById('cryptoBadge').textContent`);
  const guestCrypto = await guest.client.eval(`document.getElementById('cryptoBadge').textContent`);
  assert.equal(guestHand, 5, 'P2P guest must receive 5 private hand cards');
  assert.match(hostCrypto, /Host Dealt.*SRA/);
  assert.match(guestCrypto, /Host Dealt.*SRA/);

  // Verify ?room=XXXX direct invite modal opens automatically
  const invited = await openTab(url + '?lang=en&room=' + roomCode);
  watchErrors(invited.client, 'p2p-invite');
  await wait(450);
  const inviteOpen = await invited.client.eval(`Boolean(document.getElementById('inviteDialog')?.open) && document.getElementById('joinRoomInput')?.value === '${roomCode}'`);
  assert.equal(inviteOpen, true, '?room=XXXX must open #inviteDialog with pre-filled room code');

  // ---- 4. Extreme locales (de & ar RTL) on 390x844 ----
  const rtl = await openTab(url + '?lang=ar');
  watchErrors(rtl.client, 'ar-rtl');
  await rtl.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(450);
  assert.equal(await rtl.client.eval(`document.documentElement.dir`), 'rtl');
  assert.ok((await rtl.client.eval(`document.documentElement.scrollWidth - window.innerWidth`)) <= 0, 'Arabic RTL overflow');

  const de = await openTab(url + '?lang=de');
  watchErrors(de.client, 'de');
  await de.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(450);
  assert.ok((await de.client.eval(`document.documentElement.scrollWidth - window.innerWidth`)) <= 0, 'German overflow');

  // ---- 4b. R163 shell swatches + dark tracker + Online Lobby + resizer + R168/R154 ----
  const r163 = await desk.client.eval(`(() => {
    const sw = document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="pineDark"]');
    if (!sw) return { ok: false, reason: 'missing swatch' };
    sw.click();
    const tone = document.documentElement.dataset.themeTone;
    const shell = document.documentElement.dataset.shell;
    const dmBg = getComputedStyle(document.querySelector('#deckMatrix .dm-cell')).backgroundColor;
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="warm"]').click();
    const resizer = document.getElementById('paneResizer');
    resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const resizedW = Math.round(document.getElementById('paneSide').getBoundingClientRect().width);
    resizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    return {
      ok: true, tone, shell, dmBg, resizedW,
      lobbyTitle: document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '',
      langInHelp: Boolean(document.querySelector('#helpDialog #language')),
      firstDialog: document.querySelector('dialog')?.id || '',
      toastDisplay: getComputedStyle(document.getElementById('appToast')).display
    };
  })()`);
  assert.equal(r163.ok, true, r163.reason);
  assert.equal(r163.tone, 'dark');
  assert.equal(r163.shell, 'pineDark');
  assert.notEqual(r163.dmBg, 'rgb(255, 255, 255)');
  assert.ok(r163.resizedW >= 344, 'Sidebar resizer must widen panel, got ' + r163.resizedW);
  assert.ok(r163.lobbyTitle.length > 0, 'Online Lobby title must exist');
  assert.equal(r163.langInHelp, true, '#language must be inside #helpDialog');
  assert.equal(r163.firstDialog, 'helpDialog', 'First <dialog> must be #helpDialog');
  assert.equal(r163.toastDisplay, 'none', '#appToast must default to display:none');

  // ---- 5. Standalone offline.html (file://) ----
  const offlineUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offlineUrl);
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`), 5);
  assert.equal(await off.client.eval(`document.querySelectorAll('#deckMatrix .dm-cell').length`), 52);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px+fullLeft(${dInfo.layoutMetrics.tW}x${dInfo.layoutMetrics.tH}), compass=OK, eval-pill-toggle=OK, result-x-close=OK, hit-test=OK, mobile(390x844)=${mOv0}px, 4-tabs+eval-auto=OK, p1-wild8-suit-pick+undo=OK, io-roundtrip=OK, curtain=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, p2p-dual-tab=${roomCode}(SRA), ar-rtl/de=0px, offline-file=OK, errors=0`);
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  for (const c of openClients) c.close();
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.closeAllConnections?.();
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
}
