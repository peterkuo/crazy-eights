// Gate 1: Independent Reference Model Differential Testing (400 games across Classic, Action, Action+♠Q5, 2-4P, draw modes)
// Does NOT reuse core rule checks or scoring helpers!
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../crazy8-core.js');

function refSuit(id) { return Math.floor(id / 13); }
function refFace(id) { return id % 13; }
function refPts(id) {
  const f = refFace(id);
  if (f === 7) return 50;
  if (f === 9 || f === 10 || f === 11 || f === 12) return 10;
  if (f === 0) return 1;
  return f + 1;
}
function refHandPts(h) { return h.reduce((a, c) => a + refPts(c), 0); }
function refNext(s, dir, n) { return (s + dir + n) % n; }

function refCanPlay(card, top, activeSuit, pendingDraw, rules) {
  const f = refFace(card);
  if (pendingDraw > 0) return rules.mode === 'action' && rules.stackTwos && f === 1;
  if (f === 7) return true;
  return refSuit(card) === activeSuit || f === refFace(top);
}

// Verify scoring table for all 52 cards
for (let c = 0; c < 52; c++) {
  assert.equal(Core.cardPoints(c), refPts(c), `Point mismatch for card ${c}`);
}

// Deterministic scripted unit tests covering every special rule & edge case
// 1. Classic: 2, J, Q have NO special effect
{
  const st = Core.createGameState({
    playerCount: 3, dealer: 2, turn: 0, rules: Core.RULE_PRESETS.classic,
    hands: [[1, 10, 11, 2], [4, 5], [6, 8]], discardPile: [0], stock: [20, 21, 22, 23], activeSuit: 0
  });
  let r = Core.applyAction(st, 0, { type: 'play', card: 1 }); // ♣2 in classic
  assert.equal(r.ok, true);
  assert.equal(r.state.pendingDraw, 0, 'Classic 2 must NOT set pendingDraw');
  assert.equal(r.state.turn, 1, 'Classic 2 advances normally');

  const stJ = Core.createGameState({
    playerCount: 3, dealer: 2, turn: 0, rules: Core.RULE_PRESETS.classic,
    hands: [[10, 2], [4, 5], [6, 8]], discardPile: [0], stock: [20, 21], activeSuit: 0
  });
  r = Core.applyAction(stJ, 0, { type: 'play', card: 10 }); // ♣J in classic
  assert.equal(r.state.turn, 1, 'Classic J must NOT skip');

  const stQ = Core.createGameState({
    playerCount: 3, dealer: 2, turn: 0, rules: Core.RULE_PRESETS.classic,
    hands: [[11, 2], [4, 5], [6, 8]], discardPile: [0], stock: [20, 21], activeSuit: 0
  });
  r = Core.applyAction(stQ, 0, { type: 'play', card: 11 }); // ♣Q in classic
  assert.equal(r.state.direction, 1, 'Classic Q must NOT reverse');
}

// 2. Action Mode: 2 stacks (+2 -> +4), J skips, Q reverses (2P reverse = skip), ♠Q draws 5 & skips
{
  const st = Core.createGameState({
    playerCount: 3, dealer: 2, turn: 0, rules: Core.RULE_PRESETS.action,
    hands: [[1, 3], [14, 4], [6, 9]], discardPile: [0], stock: [20, 21, 22, 23, 24, 25], activeSuit: 0
  });
  let r = Core.applyAction(st, 0, { type: 'play', card: 1 }); // ♣2 -> +2
  assert.equal(r.state.pendingDraw, 2);
  assert.equal(r.state.turn, 1);
  r = Core.applyAction(r.state, 1, { type: 'play', card: 14 }); // ♦2 stacks -> +4
  assert.equal(r.state.pendingDraw, 4);
  assert.equal(r.state.turn, 2);
  r = Core.applyAction(r.state, 2, { type: 'draw' }); // Seat 2 takes 4 cards
  assert.equal(r.state.pendingDraw, 0);
  assert.equal(r.state.hands[2].length, 6);
  assert.equal(r.state.turn, 0);

  // 2P Action Reverse acts as Skip
  const st2 = Core.createGameState({
    playerCount: 2, dealer: 1, turn: 0, rules: Core.RULE_PRESETS.action,
    hands: [[11, 3], [4, 5]], discardPile: [0], stock: [20, 21], activeSuit: 0
  });
  const r2 = Core.applyAction(st2, 0, { type: 'play', card: 11 });
  assert.equal(r2.state.direction, -1);
  assert.equal(r2.state.turn, 0, '2P Q must bounce back to player 0');

  // ♠Q draw 5 & skip
  const stQ5 = Core.createGameState({
    playerCount: 3, dealer: 2, turn: 0, rules: Core.RULE_PRESETS.actionQ5,
    hands: [[50, 40], [2, 3], [4, 5]], discardPile: [39], stock: [10, 11, 12, 13, 14, 15], activeSuit: 3
  });
  const rq = Core.applyAction(stQ5, 0, { type: 'play', card: 50 }); // ♠Q on ♠A
  assert.equal(rq.state.hands[1].length, 7, 'Victim draws 5');
  assert.equal(rq.state.turn, 2, 'Victim skipped after ♠Q');

  // Action mode with stackTwos OFF disallows stacking 2 on pendingDraw
  const noStackRules = Core.normalizeRules({ mode: 'action', stackTwos: false });
  const stNS = Core.createGameState({
    playerCount: 3, dealer: 2, turn: 0, rules: noStackRules, pendingDraw: 2,
    hands: [[1, 3], [4, 5], [6, 8]], discardPile: [14], stock: [20, 21, 22], activeSuit: 1
  });
  assert.equal(Core.applyAction(stNS, 0, { type: 'play', card: 1 }).ok, false, 'Cannot stack when stackTwos=false');
}

// 3. Stalemate lowest hand points wins & exact difference scoring
{
  const stEnd = Core.createGameState({
    playerCount: 3, dealer: 2, turn: 0, rules: Core.RULE_PRESETS.classic,
    hands: [[15], [6, 19], [12]], // ♦3 (3pt), ♣7+♦7 (14pt), ♣K (10pt) — none match ♠A or 8
    discardPile: [39], stock: [], activeSuit: 3
  });
  let r = Core.applyAction(stEnd, 0, { type: 'pass' });
  assert.equal(r.ok, true);
  r = Core.applyAction(r.state, 1, { type: 'pass' });
  assert.equal(r.ok, true);
  r = Core.applyAction(r.state, 2, { type: 'pass' });
  assert.equal(r.ok, true);
  assert.equal(r.state.phase, 'ended');
  assert.equal(r.state.endReason, 'stalemate');
  assert.equal(r.state.winner, 0);
  // (14-3) + (10-3) = 11 + 7 = 18
  assert.equal(r.state.roundPoints, 18);
}

// 4. Starter 8 firstChoose & reinsert tests
{
  const deckWith8 = [];
  for (let i = 0; i < 52; i++) if (i !== 7) deckWith8.push(i);
  // Put C8 (id=7) at starter index for 4P 5-card deal (index 20)
  deckWith8.splice(20, 0, 7);
  const sRe = Core.dealNewRound({ playerCount: 4, deck: deckWith8, rules: { mode: 'classic', starterEight: 'reinsert' }, seed: 42 });
  assert.equal(sRe.phase, 'playing');
  assert.notEqual(Core.faceOf(Core.topDiscard(sRe)), 7, 'Reinsert starter must not be 8');

  const sFc = Core.dealNewRound({ playerCount: 4, dealer: 3, deck: deckWith8, rules: { mode: 'classic', starterEight: 'firstChoose' }, seed: 42 });
  assert.equal(sFc.phase, 'awaitStarterSuit');
  assert.equal(Core.applyAction(sFc, 0, { type: 'chooseSuit', suit: 2 }).state.activeSuit, 2);
}

// 5. Differential randomized game simulation (400 games)
const rng = Core.seededRandom(20260819);
let totalGames = 0;
let totalMoves = 0;
const configs = [
  { playerCount: 2, rules: Core.RULE_PRESETS.classic },
  { playerCount: 3, rules: Core.RULE_PRESETS.classic },
  { playerCount: 4, rules: Core.RULE_PRESETS.classic },
  { playerCount: 4, rules: Core.RULE_PRESETS.action },
  { playerCount: 4, rules: Core.RULE_PRESETS.actionQ5 },
  { playerCount: 3, rules: { mode: 'action', stackTwos: true, spadeQ5: false, drawMode: 'until3', targetScore: 100 } },
  { playerCount: 2, rules: { mode: 'action', stackTwos: true, spadeQ5: true, drawMode: 'untilInf', starterEight: 'firstChoose', targetScore: 200 } },
  { playerCount: 4, rules: { mode: 'classic', drawMode: 'until3', handSize: 7 } }
];

for (const cfg of configs) {
  for (let g = 0; g < 50; g++) {
    let st = Core.dealNewRound({
      playerCount: cfg.playerCount,
      dealer: g % cfg.playerCount,
      rules: cfg.rules,
      seed: 10000 + totalGames * 97
    });
    let steps = 0;
    while (st.phase !== 'ended' && steps < 1200) {
      const seat = st.turn;
      const legal = Core.getLegalActions(st, seat);
      assert.ok(legal.length > 0, 'Must have >=1 legal action');

      // Reference check for every play action legality
      if (st.phase === 'playing') {
        const top = st.discardPile[st.discardPile.length - 1];
        for (const a of legal) {
          if (a.type === 'play') {
            assert.equal(refCanPlay(a.card, top, st.activeSuit, st.pendingDraw, st.rules), true, 'Ref legality mismatch');
          }
        }
      }

      const pick = legal[Math.floor(rng() * legal.length)];
      const prevHandsLen = st.hands.map(h => h.length);
      const prevDir = st.direction;
      const prevPend = st.pendingDraw;
      const prevDiscardLen = st.discardPile.length;

      const res = Core.applyAction(st, seat, pick);
      assert.equal(res.ok, true, `Action failed: ${res.error}`);
      const nx = res.state;

      // Verify state transitions against reference rules
      if (pick.type === 'play') {
        assert.equal(nx.hands[seat].length, prevHandsLen[seat] - 1, 'Played card removed from hand');
        assert.equal(nx.discardPile[nx.discardPile.length - 1], pick.card, 'Played card on top');
        if (nx.phase !== 'ended') {
          if (refFace(pick.card) === 7) assert.equal(nx.activeSuit, pick.chosenSuit, 'Wild 8 sets suit');
          else assert.equal(nx.activeSuit, refSuit(pick.card), 'Normal card sets suit');

          if (st.rules.mode === 'action') {
            if (refFace(pick.card) === 1) {
              assert.equal(nx.pendingDraw, prevPend + 2);
              assert.equal(nx.turn, refNext(seat, prevDir, st.playerCount));
            } else if (refFace(pick.card) === 10) {
              const sk = refNext(seat, prevDir, st.playerCount);
              assert.equal(nx.turn, refNext(sk, prevDir, st.playerCount));
            } else if (st.rules.spadeQ5 && pick.card === 50) {
              const sk = refNext(seat, prevDir, st.playerCount);
              assert.equal(nx.turn, refNext(sk, prevDir, st.playerCount));
            } else if (refFace(pick.card) === 11) {
              assert.equal(nx.direction, -prevDir);
              assert.equal(nx.turn, st.playerCount === 2 ? seat : refNext(seat, -prevDir, st.playerCount));
            } else {
              assert.equal(nx.turn, refNext(seat, prevDir, st.playerCount));
            }
          } else {
            assert.equal(nx.direction, prevDir);
            assert.equal(nx.pendingDraw, 0);
            assert.equal(nx.turn, refNext(seat, prevDir, st.playerCount));
          }
        } else {
          // Verify terminal scoring!
          assert.equal(nx.winner, seat);
          assert.equal(nx.endReason, 'empty_hand');
          let expectedPts = 0;
          for (let s = 0; s < nx.playerCount; s++) if (s !== seat) expectedPts += refHandPts(nx.hands[s]);
          assert.equal(nx.roundPoints, expectedPts, 'Empty-hand scoring mismatch');
        }
      } else if (pick.type === 'draw' && prevPend > 0) {
        assert.equal(nx.pendingDraw, 0);
        assert.equal(nx.turn, refNext(seat, prevDir, st.playerCount));
      }
      void prevDiscardLen;
      st = nx;
      steps++;
      totalMoves++;
    }
    assert.equal(st.phase, 'ended', `Game ${totalGames} stalled after ${steps} steps`);
    // Verify netScores zero-sum and no -0
    const sumNet = st.netScores.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sumNet) < 0.05, 'netScores must be zero-sum');
    for (const v of st.netScores) assert.equal(Object.is(v, -0), false, 'Must not contain -0');
    totalGames++;
  }
}

console.log(`PASS differential: ${totalGames} games, ${totalMoves} moves, 100% matched independent reference model`);
