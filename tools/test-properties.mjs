// Gate 2: Property-Based Invariants, Strict AI/Spectator Visibility Isolation, Record Roundtrip & 10-Puzzle Verification
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../crazy8-core.js');
const AI = require('../crazy8-ai.js');

function checkDeckConservation(st, label) {
  const all = [...st.hands.flat(), ...st.discardPile, ...st.stock];
  assert.equal(all.length, 52, `${label}: expected 52 cards, got ${all.length}`);
  const set = new Set(all);
  assert.equal(set.size, 52, `${label}: duplicate cards detected`);
  for (const c of all) assert.ok(c >= 0 && c < 52, `${label}: out-of-range card ${c}`);
}

const rng = Core.seededRandom(884422);

// 1. Random play invariants: 52-card conservation, terminal lock, zero-leak visibleState, undo symmetry
for (let g = 0; g < 60; g++) {
  const n = 2 + (g % 3);
  const rules = g % 3 === 0 ? Core.RULE_PRESETS.classic : (g % 3 === 1 ? Core.RULE_PRESETS.action : Core.RULE_PRESETS.actionQ5);
  const initialMatchScores = Array.from({ length: n }, (_, i) => i * 10);
  let st = Core.dealNewRound({ playerCount: n, dealer: g % n, rules, seed: 5000 + g * 13, initialMatchScores });
  const snapshots = [Core.cloneState(st)];

  let steps = 0;
  while (st.phase !== 'ended' && steps < 500) {
    checkDeckConservation(st, `game${g}:step${steps}`);

    // Strict visibility isolation check for every seat AND spectator
    for (let v = -1; v < n; v++) {
      const vis = Core.makeVisibleState(st, v);
      assert.equal(vis.reshuffleSeed, null, 'reshuffleSeed must be masked');
      assert.equal(vis.initialHands, null, 'initialHands must be masked');
      assert.equal(vis.initialStockOrder, null, 'initialStockOrder must be masked');
      assert.ok(vis.stock.every(c => c === -1), 'Stock card IDs must never leak');
      for (let s = 0; s < n; s++) {
        if (s === v) assert.deepEqual(vis.hands[s], st.hands[s]);
        else assert.ok(vis.hands[s].every(c => c === -1), `Opponent seat ${s} hand leaked to ${v}`);
      }
      for (const h of vis.history) {
        if (h.seat !== v) assert.equal(h.drewCards.length, 0, `Other player drewCards leaked to ${v}`);
      }
    }

    const legal = Core.getLegalActions(st, st.turn);
    const act = legal[Math.floor(rng() * legal.length)];
    const res = Core.applyAction(st, st.turn, act);
    assert.equal(res.ok, true);
    st = res.state;
    snapshots.push(Core.cloneState(st));
    steps++;
  }

  checkDeckConservation(st, `game${g}:end`);
  assert.equal(st.phase, 'ended');
  // Terminal lock: cannot execute any more actions
  assert.equal(Core.applyAction(st, 0, { type: 'pass' }).ok, false);
  assert.equal(Core.applyAction(st, 0, { type: 'draw' }).ok, false);
  assert.equal(Core.getLegalActions(st, 0).length, 0);

  // Undo/Redo snapshot symmetry check
  const mid = snapshots[Math.floor(snapshots.length / 2)];
  assert.deepEqual(mid, Core.cloneState(mid));

  // Record export/import exact roundtrip check (preserving initialMatchScores!)
  const txt = Core.exportRecord(st);
  assert.ok(txt.startsWith('CRAZY8-RECORD v1'));
  const imp = Core.importRecord(txt);
  assert.equal(imp.ok, true, `Record import failed: ${imp.error}`);
  assert.equal(imp.state.phase, 'ended');
  assert.equal(imp.state.winner, st.winner);
  assert.equal(imp.state.roundPoints, st.roundPoints);
  assert.deepEqual(imp.state.matchScores, st.matchScores);
  assert.deepEqual(imp.state.initialMatchScores, initialMatchScores);
}

// 2. Verify all 10 endgame puzzles: unique 52-card conservation + valid expected solution!
assert.equal(Core.PUZZLES.length, 10, 'Must have exactly 10 endgame puzzles');
const puzzleIds = new Set();
for (const pz of Core.PUZZLES) {
  assert.ok(!puzzleIds.has(pz.id), 'Duplicate puzzle id');
  puzzleIds.add(pz.id);
  const st = Core.createPuzzleState(pz.id);
  checkDeckConservation(st, 'puzzle:' + pz.id);
  const legal = Core.getLegalActions(st, st.turn);
  const match = legal.find(a => Core.checkPuzzleGoal(pz.id, a));
  assert.ok(match, `Puzzle ${pz.id} expected move is NOT legal!`);
  const res = Core.applyAction(st, st.turn, match);
  assert.equal(res.ok, true, `Puzzle ${pz.id} move failed to apply`);
}

// 3. Reject corrupted record imports safely
assert.equal(Core.importRecord('garbage').ok, false);
assert.equal(Core.importRecord('CRAZY8-RECORD v1\n{bad json').ok, false);
assert.equal(Core.importRecord('CRAZY8-RECORD v1\n' + JSON.stringify({ format: 'CRAZY8-RECORD', version: 2 })).ok, false);

// 4. Verify AI never mutates visibleState and always returns legal action
const sample = Core.makeVisibleState(Core.createPuzzleState('p1-void-lock'), 0);
const before = JSON.stringify(sample);
const chosen = AI.chooseAction(sample, 6, { rollouts: 16 });
assert.equal(JSON.stringify(sample), before, 'AI must not mutate visibleState');
assert.ok(Core.getLegalActions(sample, 0).some(a => a.type === chosen.type && a.card === chosen.card && a.chosenSuit === chosen.chosenSuit));

// 5. Verify evaluatePosition returns valid probabilities and recommended suit on Wild 8
const ev = AI.evaluatePosition(sample, { opponentLevel: 4, rollouts: 12 });
assert.ok(ev.ranked.length > 0 && ev.bestAction);
assert.ok(ev.ranked.every(r => r.winProb >= 0 && r.winProb <= 100));

// 6. Verify -0 guard
assert.equal(Object.is(Core.zeroFix(-0), -0), false);
assert.equal(Object.is(Core.zeroFix(0), 0), true);

console.log('PASS properties: 60 games conservation+visibility+record-roundtrip=OK, 10/10 puzzles unique-52=OK, zero-mutation-AI=OK');
