// 1,000-game headless state-machine stress test for crazy-eights
// Uses shared-invariants.mjs covering KNOWN_BUGS #1-#25 checks.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../crazy8-core.js');
const AI = require('../crazy8-ai.js');

const RULE_CONFIGS = [
  { mode: 'classic', drawMode: 'one', handSize: 'auto', starterEight: 'reinsert', targetScore: 'single' },
  { mode: 'classic', drawMode: 'until3', handSize: 5, starterEight: 'firstChoose', targetScore: 100 },
  { mode: 'action', stackTwos: true, spadeQ5: false, drawMode: 'one', handSize: 'auto', starterEight: 'reinsert', targetScore: 'single' },
  { mode: 'action', stackTwos: false, spadeQ5: false, drawMode: 'until3', handSize: 7, starterEight: 'firstChoose', targetScore: 200 },
  { mode: 'action', stackTwos: true, spadeQ5: true, drawMode: 'one', handSize: 'auto', starterEight: 'reinsert', targetScore: 100 },
  { mode: 'action', stackTwos: true, spadeQ5: true, drawMode: 'untilInf', handSize: 5, starterEight: 'firstChoose', targetScore: 200 }
];

const seenDeckBuf = new Uint8Array(52);
let gameIdx = 0;

const adapter = {
  createGame(seed) {
    gameIdx++;
    const playerCount = 2 + (seed % 3); // 2, 3, 4 players
    const rules = RULE_CONFIGS[seed % RULE_CONFIGS.length];
    const dealer = (seed >>> 2) % playerCount;
    const roundNo = (seed % 7) + 1;
    const initialMatchScores = Array.from({ length: playerCount }, (_, i) => ((seed + i * 17) % 80));
    return Core.dealNewRound({
      playerCount,
      dealer,
      roundNo,
      rules,
      seed: (seed * 2654435761) >>> 0,
      initialMatchScores
    });
  },

  getTotalResources(state) {
    let total = state.stock.length + state.discardPile.length;
    for (let s = 0; s < state.hands.length; s++) total += state.hands[s].length;
    return total;
  },

  isGameOver(state) {
    return state.phase === 'ended';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  generateRandomAction(state, actorId, seed) {
    const legal = Core.getLegalActions(state, actorId);
    assert.ok(legal.length > 0, `No legal action for seat ${actorId} in phase ${state.phase}`);
    const rng = Core.seededRandom((seed * 1103515245 + 12345) >>> 0);
    return legal[Math.floor(rng() * legal.length)];
  },

  applyAction(state, action) {
    const res = Core.applyAction(state, state.turn, action);
    if (!res.ok) {
      throw new Error(`Unexpected applyAction error: ${res.error} on ${JSON.stringify(action)}`);
    }
    return res.state;
  },

  simulateReconnectTakeover(state) {
    const next = Core.cloneState(state);
    next.controllerEpoch = (next.controllerEpoch || 0) + 1;
    next.seq = (next.seq || 0) + 1;
    // Verify stale-epoch and stale-round actions are safely dropped without mutating state
    const staleEpochRes = Core.applyAction(next, next.turn, {
      type: 'pass',
      controllerEpoch: next.controllerEpoch - 1
    });
    assert.equal(staleEpochRes.ok, true);
    assert.equal(staleEpochRes.stale, true);
    assert.equal(JSON.stringify(staleEpochRes.state), JSON.stringify(next));

    const staleRoundRes = Core.applyAction(next, next.turn, {
      type: 'pass',
      roundNo: (next.roundNo || 1) + 99
    });
    assert.equal(staleRoundRes.ok, true);
    assert.equal(staleRoundRes.stale, true);
    assert.equal(JSON.stringify(staleRoundRes.state), JSON.stringify(next));
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, playerId) {
    return Core.makeVisibleState(state, playerId);
  },

  deriveUIState(state, actorId) {
    const vis = Core.makeVisibleState(state, actorId);
    const playable = Core.getPlayableCards(state, actorId);
    const canDraw = Core.canDrawMore(vis);
    const pts = Core.handPoints(state.hands[actorId] || []);
    const sorted = Core.sortHand(state.hands[actorId] || [], 'suit');
    // P2P emptied-stock snapshot check (#14)
    const emptyStockVis = Object.assign({}, vis, { stock: [] });
    assert.equal(Core.canDrawMore(emptyStockVis), Core.canDrawMore(state), '[#14] canDrawMore mismatch on empty stock snapshot');
    return { playableCount: playable.length, canDraw, pts, sortedLen: sorted.length };
  },

  checkCustomInvariants(state, expectedTotal) {
    // 1. Exact 52-card uniqueness and range conservation
    assert.equal(expectedTotal, Core.DECK_SIZE);
    seenDeckBuf.fill(0);
    for (let s = 0; s < state.playerCount; s++) {
      const h = state.hands[s];
      for (let i = 0; i < h.length; i++) {
        const c = h[i];
        assert.ok(Number.isInteger(c) && c >= 0 && c < 52, `Invalid hand card ${c}`);
        assert.equal(seenDeckBuf[c], 0, `Duplicate card ${c}`);
        seenDeckBuf[c] = 1;
      }
    }
    for (let i = 0; i < state.stock.length; i++) {
      const c = state.stock[i];
      assert.ok(Number.isInteger(c) && c >= 0 && c < 52, `Invalid stock card ${c}`);
      assert.equal(seenDeckBuf[c], 0, `Duplicate stock card ${c}`);
      seenDeckBuf[c] = 1;
    }
    for (let i = 0; i < state.discardPile.length; i++) {
      const c = state.discardPile[i];
      assert.ok(Number.isInteger(c) && c >= 0 && c < 52, `Invalid discard card ${c}`);
      assert.equal(seenDeckBuf[c], 0, `Duplicate discard card ${c}`);
      seenDeckBuf[c] = 1;
    }
    assert.equal(state.stockCount, state.stock.length, 'stockCount desynced from stock.length');
    assert.ok(Number.isInteger(state.seq) && state.seq >= 0, 'seq must be non-negative int');
    assert.ok(Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0, 'controllerEpoch must be non-negative int');

    // 2. Integer score conservation & no -0
    for (let s = 0; s < state.playerCount; s++) {
      assert.equal(Number.isInteger(state.matchScores[s]), true, 'Non-integer matchScore');
      assert.equal(Object.is(state.netScores[s], -0), false, 'Negative zero in netScores');
    }

    // 3. Side-channel info isolation for Spade Q penaltyVictim + global masks (#8, #13)
    if (state.history.length > 0) {
      const last = state.history[state.history.length - 1];
      if (last.penaltyVictim != null && last.drewCards.length > 0 && last.seat !== last.penaltyVictim) {
        const attackerVis = Core.makeVisibleState(state, last.seat);
        const atkEntry = attackerVis.history[attackerVis.history.length - 1];
        assert.equal(atkEntry.drewCards.length, 0, '[#13] Spade Q victim drewCards leaked to attacker!');
        const victimVis = Core.makeVisibleState(state, last.penaltyVictim);
        const vicEntry = victimVis.history[victimVis.history.length - 1];
        assert.equal(vicEntry.drewCards.length, 0, 'Spade Q history entry should omit duplicate drewCards (victim sees them in hand)');
        assert.equal(last.drewCards.every(c => victimVis.hands[last.penaltyVictim].includes(c)), true, 'Victim must still see own drawn cards in hand');
        const specVis = Core.makeVisibleState(state, -1);
        assert.equal(specVis.history[specVis.history.length - 1].drewCards.length, 0, 'Spectator drewCards leak');
        assert.equal(specVis.reshuffleSeed, null);
        assert.equal(specVis.initialHands, null);
        assert.equal(specVis.initialStockOrder, null);
      }
    }

    // 4. Terminal checks: lock, score sum, terminal reqId idempotency (#15), record roundtrip
    if (state.phase === 'ended') {
      let initSum = 0;
      let finalSum = 0;
      for (let s = 0; s < state.playerCount; s++) {
        initSum += state.initialMatchScores[s];
        finalSum += state.matchScores[s];
      }
      assert.equal(finalSum, initSum + state.roundPoints, 'matchScores sum mismatch');
      assert.ok(Number.isInteger(state.roundPoints) && state.roundPoints >= 0, 'Invalid roundPoints');
      assert.equal(Core.applyAction(state, 0, { type: 'pass' }).ok, false, 'Terminal state must reject pass');
      assert.equal(Core.applyAction(state, null, { type: 'pass' }).ok, false, 'Null seat must be rejected');
      assert.equal(Core.getLegalActions(state, 0).length, 0, 'Terminal state must have 0 legal actions');

      if (state.seenReqIds.length > 0) {
        const lastReqId = state.seenReqIds[state.seenReqIds.length - 1];
        const dupEnd = Core.applyAction(state, 0, { type: 'pass', reqId: lastReqId });
        assert.equal(dupEnd.ok, true, '[#15] Terminal duplicate reqId must return ok+deduped');
        assert.equal(dupEnd.deduped, true);
        assert.equal(JSON.stringify(dupEnd.state), JSON.stringify(state));
      }

      if (gameIdx % 50 === 0) {
        const txt = Core.exportRecord(state);
        const imp = Core.importRecord(txt);
        assert.equal(imp.ok, true, `Record roundtrip failed: ${imp.error}`);
        assert.equal(imp.state.winner, state.winner);
        assert.equal(imp.state.roundPoints, state.roundPoints);
        assert.deepEqual(imp.state.matchScores, state.matchScores);
        // Spot-check AI never mutates visibleState
        const vis = Core.makeVisibleState(state, 0);
        const visBefore = JSON.stringify(vis);
        AI.evaluatePosition(vis, { rollouts: 0 });
        assert.equal(JSON.stringify(vis), visBefore);
      }
    }
  },

  cleanup() {
    // Pure JSON engine holds no timers, sockets, or global references.
  }
};

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 1200,
  baseSeed: 20261226,
  allowedStates: ['awaitStarterSuit', 'playing', 'ended'],
  allowNegativeChips: false,
  maxHeapGrowthMB: 50,
  secretKeys: ['holeCards', 'hand', 'seed', 'deck', 'wall', 'stock', 'reshuffleSeed', 'initialHands', 'initialStockOrder', 'drewCards'],
  label: 'crazy-eights'
});
