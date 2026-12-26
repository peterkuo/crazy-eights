/*
 * Pure deterministic Crazy Eights game engine (2-4 players, Classic & Action variants).
 * Zero DOM / external dependencies. Strictly isolates makeVisibleState() for AI & spectators.
 * Card IDs follow PokerCards: 0..51, suit = Math.floor(id/13) (0=C,1=D,2=H,3=S), face = id%13 (0=A..12=K).
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = (typeof module !== 'undefined' && module.exports)
    ? require('./poker-cards.js')
    : root.PokerCards;

  const DECK_SIZE = 52;
  const RANK_ACE = 0;
  const RANK_TWO = 1;
  const RANK_EIGHT = 7;
  const RANK_TEN = 9;
  const RANK_JACK = 10;
  const RANK_QUEEN = 11;
  const RANK_KING = 12;
  const SPADE_Q = 3 * 13 + 11; // 50

  const RULE_PRESETS = {
    classic: {
      mode: 'classic',
      stackTwos: false,
      spadeQ5: false,
      drawMode: 'one',       // 'one' | 'until3' | 'untilInf'
      handSize: 'auto',      // 'auto' (2P->7, 3-4P->5) | 5 | 7
      starterEight: 'reinsert', // 'reinsert' | 'firstChoose'
      targetScore: 'single'  // 'single' | 100 | 200
    },
    action: {
      mode: 'action',
      stackTwos: true,
      spadeQ5: false,
      drawMode: 'one',
      handSize: 'auto',
      starterEight: 'reinsert',
      targetScore: 'single'
    },
    actionQ5: {
      mode: 'action',
      stackTwos: true,
      spadeQ5: true,
      drawMode: 'one',
      handSize: 'auto',
      starterEight: 'reinsert',
      targetScore: 'single'
    }
  };

  function zeroFix(v) { return v === 0 ? 0 : v; }

  function seededRandom(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleArray(arr, rng) {
    const out = arr.slice();
    const rand = rng || Math.random;
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function shuffleDeck(rng) {
    const deck = [];
    for (let i = 0; i < DECK_SIZE; i++) deck.push(i);
    return shuffleArray(deck, rng);
  }

  function suitOf(id) { return (id / 13) | 0; }
  function faceOf(id) { return id % 13; }

  function cardPoints(id) {
    if (id < 0 || id >= DECK_SIZE) return 0;
    const f = faceOf(id);
    if (f === RANK_EIGHT) return 50;
    if (f === RANK_TEN || f === RANK_JACK || f === RANK_QUEEN || f === RANK_KING) return 10;
    if (f === RANK_ACE) return 1;
    return f + 1;
  }

  function handPoints(cards) {
    let sum = 0;
    for (let i = 0; i < cards.length; i++) sum += cardPoints(cards[i]);
    return sum;
  }

  function normalizeRules(raw) {
    const r = raw || {};
    const mode = r.mode === 'action' ? 'action' : 'classic';
    const drawMode = (r.drawMode === 'until3' || r.drawMode === 'untilInf') ? r.drawMode : 'one';
    const handSize = (r.handSize === 5 || r.handSize === '5') ? 5
      : (r.handSize === 7 || r.handSize === '7') ? 7 : 'auto';
    const starterEight = r.starterEight === 'firstChoose' ? 'firstChoose' : 'reinsert';
    const targetScore = (r.targetScore === 100 || r.targetScore === '100') ? 100
      : (r.targetScore === 200 || r.targetScore === '200') ? 200 : 'single';
    return {
      mode,
      stackTwos: mode === 'action' ? Boolean(r.stackTwos) : false,
      spadeQ5: mode === 'action' ? Boolean(r.spadeQ5) : false,
      drawMode,
      handSize,
      starterEight,
      targetScore
    };
  }

  function effectiveHandSize(playerCount, rules) {
    const norm = normalizeRules(rules);
    if (norm.handSize === 5 || norm.handSize === 7) return norm.handSize;
    return playerCount === 2 ? 7 : 5;
  }

  function getDrawLimit(rules) {
    if (rules.drawMode === 'untilInf') return Infinity;
    if (rules.drawMode === 'until3') return 3;
    return 1;
  }

  function isActionCard(card, rules) {
    const f = faceOf(card);
    if (f === RANK_EIGHT) return true;
    if (!rules || rules.mode !== 'action') return false;
    if (f === RANK_TWO || f === RANK_JACK || f === RANK_QUEEN) return true;
    return false;
  }

  function isSpadeQAttack(card, rules) {
    return Boolean(rules && rules.mode === 'action' && rules.spadeQ5 && card === SPADE_Q);
  }

  function nextSeat(seat, direction, n) {
    return (seat + direction + n) % n;
  }

  function sortHand(cards, mode) {
    const copy = cards.slice();
    if (mode === 'rank') {
      copy.sort((a, b) => (faceOf(a) - faceOf(b)) || (suitOf(a) - suitOf(b)));
    } else {
      copy.sort((a, b) => (suitOf(a) - suitOf(b)) || (faceOf(a) - faceOf(b)));
    }
    return copy;
  }

  function emptyVoidMatrix(n) {
    return Array.from({ length: n }, () => [false, false, false, false]);
  }

  function emptyDrawStamps(n) {
    return Array.from({ length: n }, () => [0, 0, 0, 0]);
  }

  function cloneState(st) {
    return {
      playerCount: st.playerCount,
      rules: Object.assign({}, st.rules),
      phase: st.phase,
      turn: st.turn,
      direction: st.direction,
      dealer: st.dealer,
      roundNo: Number.isInteger(st.roundNo) ? st.roundNo : 1,
      seq: Number.isInteger(st.seq) ? st.seq : 0,
      controllerEpoch: Number.isInteger(st.controllerEpoch) ? st.controllerEpoch : 0,
      seenReqIds: Array.isArray(st.seenReqIds) ? st.seenReqIds.slice(-64) : [],
      hands: st.hands.map(h => Array.isArray(h) ? h.slice() : []),
      stock: Array.isArray(st.stock) ? st.stock.slice() : [],
      stockCount: st.stockCount != null ? st.stockCount : (Array.isArray(st.stock) ? st.stock.length : 0),
      discardPile: Array.isArray(st.discardPile) ? st.discardPile.slice() : [],
      activeSuit: st.activeSuit,
      pendingDraw: st.pendingDraw,
      drawsThisTurn: st.drawsThisTurn,
      turnPhase: st.turnPhase,
      consecutivePasses: st.consecutivePasses,
      reshuffleCount: st.reshuffleCount,
      reshuffleSeed: st.reshuffleSeed,
      exposedVoids: Array.isArray(st.exposedVoids) ? st.exposedVoids.map(r => Array.isArray(r) ? r.slice() : [false, false, false, false]) : emptyVoidMatrix(st.playerCount),
      voidDrawsSince: Array.isArray(st.voidDrawsSince) ? st.voidDrawsSince.map(r => Array.isArray(r) ? r.slice() : [0, 0, 0, 0]) : emptyDrawStamps(st.playerCount),
      noEightDraws: Array.isArray(st.noEightDraws) ? st.noEightDraws.slice() : new Array(st.playerCount).fill(0),
      playedBySeat: Array.isArray(st.playedBySeat) ? st.playedBySeat.map(p => Array.isArray(p) ? p.slice() : []) : Array.from({ length: st.playerCount }, () => []),
      initialMatchScores: Array.isArray(st.initialMatchScores) ? st.initialMatchScores.slice() : new Array(st.playerCount).fill(0),
      matchScores: Array.isArray(st.matchScores) ? st.matchScores.slice() : new Array(st.playerCount).fill(0),
      roundPoints: st.roundPoints || 0,
      roundDeltas: Array.isArray(st.roundDeltas) ? st.roundDeltas.slice() : new Array(st.playerCount).fill(0),
      netScores: Array.isArray(st.netScores) ? st.netScores.slice() : new Array(st.playerCount).fill(0),
      winner: st.winner != null ? st.winner : null,
      matchWinner: st.matchWinner != null ? st.matchWinner : null,
      endReason: st.endReason || null,
      lastActionNote: st.lastActionNote || null,
      initialHands: Array.isArray(st.initialHands) ? st.initialHands.map(h => Array.isArray(h) ? h.slice() : []) : null,
      starterCard: st.starterCard != null ? st.starterCard : null,
      initialStockOrder: Array.isArray(st.initialStockOrder) ? st.initialStockOrder.slice() : null,
      puzzleId: st.puzzleId || null,
      history: Array.isArray(st.history) ? st.history.map(e => Object.assign({}, e, {
        drewCards: Array.isArray(e.drewCards) ? e.drewCards.slice() : []
      })) : []
    };
  }

  function createGameState(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules || RULE_PRESETS.classic);
    const rawCount = Number.isInteger(o.playerCount) ? o.playerCount : (Array.isArray(o.hands) ? o.hands.length : 4);
    const playerCount = Math.max(2, Math.min(4, rawCount));
    const rawDealer = Number.isInteger(o.dealer) ? o.dealer : 0;
    const dealer = ((rawDealer % playerCount) + playerCount) % playerCount;
    const hands = o.hands.map(h => h.slice());
    const stock = Array.isArray(o.stock) ? o.stock.slice() : [];
    const discardPile = Array.isArray(o.discardPile) ? o.discardPile.slice() : [];
    const topCard = discardPile.length ? discardPile[discardPile.length - 1] : -1;
    const activeSuit = (Number.isInteger(o.activeSuit) && o.activeSuit >= 0 && o.activeSuit <= 3)
      ? o.activeSuit : (topCard >= 0 ? suitOf(topCard) : 0);
    const initialMatchScores = Array.isArray(o.initialMatchScores) && o.initialMatchScores.length === playerCount
      ? o.initialMatchScores.map(v => (typeof v === 'number' && Number.isFinite(v)) ? Math.trunc(v) : 0)
      : new Array(playerCount).fill(0);
    const phase = o.phase || 'playing';
    const turn = Number.isInteger(o.turn) ? (((o.turn % playerCount) + playerCount) % playerCount) : nextSeat(dealer, 1, playerCount);

    return {
      playerCount,
      rules,
      phase,
      turn,
      direction: o.direction === -1 ? -1 : 1,
      dealer,
      roundNo: (Number.isInteger(o.roundNo) && o.roundNo >= 1) ? o.roundNo : 1,
      seq: (Number.isInteger(o.seq) && o.seq >= 0) ? o.seq : 0,
      controllerEpoch: (Number.isInteger(o.controllerEpoch) && o.controllerEpoch >= 0) ? o.controllerEpoch : 0,
      seenReqIds: Array.isArray(o.seenReqIds) ? o.seenReqIds.slice(-64) : [],
      hands,
      stock,
      stockCount: stock.length,
      discardPile,
      activeSuit,
      pendingDraw: Number(o.pendingDraw) || 0,
      drawsThisTurn: Number(o.drawsThisTurn) || 0,
      turnPhase: o.turnPhase || 'normal',
      consecutivePasses: Number(o.consecutivePasses) || 0,
      reshuffleCount: Number(o.reshuffleCount) || 0,
      reshuffleSeed: (Number(o.reshuffleSeed) >>> 0) || 1234567,
      exposedVoids: Array.isArray(o.exposedVoids) ? o.exposedVoids.map(r => r.slice()) : emptyVoidMatrix(playerCount),
      voidDrawsSince: Array.isArray(o.voidDrawsSince) ? o.voidDrawsSince.map(r => r.slice()) : emptyDrawStamps(playerCount),
      noEightDraws: Array.isArray(o.noEightDraws) ? o.noEightDraws.slice() : new Array(playerCount).fill(0),
      playedBySeat: Array.isArray(o.playedBySeat) ? o.playedBySeat.map(p => p.slice()) : Array.from({ length: playerCount }, () => []),
      initialMatchScores,
      matchScores: initialMatchScores.slice(),
      roundPoints: 0,
      roundDeltas: new Array(playerCount).fill(0),
      netScores: new Array(playerCount).fill(0),
      winner: null,
      matchWinner: null,
      endReason: null,
      lastActionNote: null,
      initialHands: o.initialHands ? o.initialHands.map(h => h.slice()) : hands.map(h => h.slice()),
      starterCard: o.starterCard != null ? o.starterCard : (topCard >= 0 ? topCard : null),
      initialStockOrder: o.initialStockOrder ? o.initialStockOrder.slice() : stock.slice(),
      puzzleId: o.puzzleId || null,
      history: []
    };
  }

  function dealNewRound(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules || RULE_PRESETS.classic);
    const playerCount = Math.max(2, Math.min(4, Number(o.playerCount) || 4));
    const dealer = ((Number(o.dealer) || 0) % playerCount + playerCount) % playerCount;
    const seed = (Number(o.seed) >>> 0) || Math.floor(Math.random() * 0xffffffff) || 20260808;
    const rng = o.rng || seededRandom(seed);
    const deck = Array.isArray(o.deck) ? o.deck.slice() : shuffleDeck(rng);
    const handSz = effectiveHandSize(playerCount, rules);

    const hands = Array.from({ length: playerCount }, () => []);
    let cursor = 0;
    for (let c = 0; c < handSz; c++) {
      for (let k = 1; k <= playerCount; k++) {
        const s = (dealer + k) % playerCount;
        if (cursor < deck.length) hands[s].push(deck[cursor++]);
      }
    }
    // Stock top is at end of array (drawn via pop())
    const stock = deck.slice(cursor).reverse();
    let starter = stock.pop();
    let phase = 'playing';

    if (faceOf(starter) === RANK_EIGHT) {
      if (rules.starterEight === 'reinsert') {
        const reRng = seededRandom((seed ^ 0x88888888) >>> 0);
        let guard = 0;
        while (faceOf(starter) === RANK_EIGHT && stock.length > 0 && guard < stock.length + 1) {
          const insertIdx = Math.floor(reRng() * (stock.length + 1));
          stock.splice(insertIdx, 0, starter);
          starter = stock.pop();
          guard++;
        }
        if (faceOf(starter) === RANK_EIGHT) phase = 'awaitStarterSuit';
      } else {
        phase = 'awaitStarterSuit';
      }
    }

    const firstTurn = nextSeat(dealer, 1, playerCount);
    return createGameState({
      playerCount,
      rules,
      phase,
      turn: firstTurn,
      direction: 1,
      dealer,
      roundNo: Number.isInteger(o.roundNo) && o.roundNo >= 1 ? o.roundNo : 1,
      hands,
      stock,
      discardPile: [starter],
      activeSuit: suitOf(starter),
      reshuffleSeed: (seed ^ 0x51a7f3) >>> 0,
      initialMatchScores: o.initialMatchScores || new Array(playerCount).fill(0),
      initialHands: hands,
      starterCard: starter,
      initialStockOrder: stock
    });
  }

  function topDiscard(state) {
    return state.discardPile.length ? state.discardPile[state.discardPile.length - 1] : -1;
  }

  function canDrawMore(state) {
    const remainingStock = state.stockCount != null ? state.stockCount : state.stock.length;
    return remainingStock > 0 || state.discardPile.length > 1;
  }

  function isCardPlayable(state, card) {
    if (state.phase !== 'playing') return false;
    if (card < 0 || card >= DECK_SIZE) return false;
    const f = faceOf(card);
    if (state.pendingDraw > 0) {
      return state.rules.mode === 'action' && state.rules.stackTwos && f === RANK_TWO;
    }
    if (f === RANK_EIGHT) return true;
    const top = topDiscard(state);
    if (top < 0) return true;
    return suitOf(card) === state.activeSuit || f === faceOf(top);
  }

  function getPlayableCards(state, seat) {
    const hand = state.hands[seat] || [];
    const out = [];
    for (let i = 0; i < hand.length; i++) {
      if (isCardPlayable(state, hand[i])) out.push(hand[i]);
    }
    return out;
  }

  function getLegalActions(state, seat) {
    if (state.phase === 'ended') return [];
    const targetSeat = seat != null ? seat : state.turn;
    if (targetSeat !== state.turn) return [];

    if (state.phase === 'awaitStarterSuit') {
      return [0, 1, 2, 3].map(s => ({ type: 'chooseSuit', suit: s }));
    }

    const actions = [];
    if (state.pendingDraw > 0) {
      if (state.rules.mode === 'action' && state.rules.stackTwos) {
        const hand = state.hands[targetSeat];
        for (let i = 0; i < hand.length; i++) {
          if (faceOf(hand[i]) === RANK_TWO) actions.push({ type: 'play', card: hand[i] });
        }
      }
      actions.push({ type: 'draw', count: state.pendingDraw });
      return actions;
    }

    const playable = getPlayableCards(state, targetSeat);
    for (let i = 0; i < playable.length; i++) {
      const card = playable[i];
      if (faceOf(card) === RANK_EIGHT) {
        for (let s = 0; s < 4; s++) {
          actions.push({ type: 'play', card, chosenSuit: s });
        }
      } else {
        actions.push({ type: 'play', card });
      }
    }

    if (state.turnPhase === 'postDraw') {
      actions.push({ type: 'pass' });
      return actions;
    }

    if (playable.length === 0) {
      if (canDrawMore(state)) {
        actions.push({ type: 'draw', count: 1 });
      } else {
        actions.push({ type: 'pass' });
      }
    }
    return actions;
  }

  function ensureStockForDraw(next) {
    if (next.stock.length > 0) return false;
    if (next.discardPile.length <= 1) return false;
    const top = next.discardPile.pop();
    const pool = next.discardPile;
    const rng = seededRandom((next.reshuffleSeed + next.reshuffleCount * 7919 + next.history.length * 131 + pool.length * 17) >>> 0);
    next.stock = shuffleArray(pool, rng);
    next.discardPile = [top];
    next.reshuffleCount += 1;
    next.stockCount = next.stock.length;
    return true;
  }

  function drawCardsIntoHand(next, seat, count) {
    const drew = [];
    let reshuffled = false;
    for (let i = 0; i < count; i++) {
      if (next.stock.length === 0) {
        if (!ensureStockForDraw(next)) break;
        reshuffled = true;
      }
      const c = next.stock.pop();
      next.hands[seat].push(c);
      drew.push(c);
    }
    next.stockCount = next.stock.length;
    if (drew.length > 0) {
      for (let s = 0; s < 4; s++) {
        if (next.exposedVoids[seat][s]) next.voidDrawsSince[seat][s] += drew.length;
      }
      next.noEightDraws[seat] = Math.max(0, next.noEightDraws[seat]);
    }
    return { drew, reshuffled };
  }

  function finalizeRound(next, winner, endReason) {
    next.phase = 'ended';
    next.winner = winner;
    next.endReason = endReason;
    const n = next.playerCount;
    const ptsBySeat = next.hands.map(h => handPoints(h));
    let roundPoints = 0;
    if (endReason === 'stalemate') {
      for (let s = 0; s < n; s++) {
        if (s !== winner) roundPoints += Math.max(0, ptsBySeat[s] - ptsBySeat[winner]);
      }
    } else {
      for (let s = 0; s < n; s++) {
        if (s !== winner) roundPoints += ptsBySeat[s];
      }
    }
    next.roundPoints = roundPoints;
    const deltas = new Array(n).fill(0);
    deltas[winner] = roundPoints;
    next.roundDeltas = deltas;
    next.matchScores = next.initialMatchScores.map((v, i) => v + deltas[i]);
    const avg = roundPoints / n;
    next.netScores = deltas.map(d => zeroFix(Math.round((d - avg) * 100) / 100));
    if (next.rules.targetScore === 100 || next.rules.targetScore === 200) {
      const target = next.rules.targetScore;
      let best = -1;
      for (let s = 0; s < n; s++) {
        if (next.matchScores[s] >= target) {
          if (best === -1 || next.matchScores[s] > next.matchScores[best]) best = s;
        }
      }
      next.matchWinner = best >= 0 ? best : null;
    } else {
      next.matchWinner = null;
    }
  }

  function findStalemateWinner(state) {
    let best = 0;
    let bestPts = handPoints(state.hands[0]);
    let bestLen = state.hands[0].length;
    for (let s = 1; s < state.playerCount; s++) {
      const pts = handPoints(state.hands[s]);
      const len = state.hands[s].length;
      if (pts < bestPts || (pts === bestPts && len < bestLen)) {
        best = s;
        bestPts = pts;
        bestLen = len;
      }
    }
    return best;
  }

  function commitActionMeta(next, action) {
    next.seq = (Number.isInteger(next.seq) ? next.seq : 0) + 1;
    if (typeof action.reqId === 'string' && action.reqId) {
      next.seenReqIds.push(action.reqId);
      if (next.seenReqIds.length > 64) next.seenReqIds.splice(0, next.seenReqIds.length - 64);
    }
  }

  function applyAction(state, seat, action) {
    if (!action || typeof action !== 'object') return { ok: false, error: 'invalid_action' };
    // Idempotency, round, stale seq, and controllerEpoch checks MUST run before terminal phase check
    const stateRound = Number.isInteger(state.roundNo) ? state.roundNo : 1;
    const stateSeq = Number.isInteger(state.seq) ? state.seq : 0;
    const stateEpoch = Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0;
    if (Number.isInteger(action.roundNo) && action.roundNo !== stateRound) {
      return { ok: true, state: cloneState(state), stale: true };
    }
    if (typeof action.reqId === 'string' && action.reqId &&
        Array.isArray(state.seenReqIds) && state.seenReqIds.includes(action.reqId)) {
      return { ok: true, state: cloneState(state), deduped: true };
    }
    if (typeof action.seq === 'number' && Number.isFinite(action.seq) && action.seq < stateSeq) {
      return { ok: true, state: cloneState(state), stale: true };
    }
    if (typeof action.controllerEpoch === 'number' && Number.isFinite(action.controllerEpoch) && action.controllerEpoch < stateEpoch) {
      return { ok: true, state: cloneState(state), stale: true };
    }
    if (state.phase === 'ended') return { ok: false, error: 'game_ended' };
    if (!Number.isInteger(seat) || seat !== state.turn) return { ok: false, error: 'not_your_turn' };

    const next = cloneState(state);
    const n = next.playerCount;
    const prevSuit = next.activeSuit;
    const prevTop = topDiscard(next);

    if (next.phase === 'awaitStarterSuit') {
      if (action.type !== 'chooseSuit' || !Number.isInteger(action.suit) || action.suit < 0 || action.suit > 3) {
        return { ok: false, error: 'invalid_starter_suit' };
      }
      next.activeSuit = action.suit;
      next.phase = 'playing';
      next.lastActionNote = { kind: 'starterSuit', seat, suit: action.suit };
      next.history.push({
        seat,
        type: 'chooseSuit',
        card: null,
        chosenSuit: action.suit,
        prevSuit,
        prevTop,
        drewCards: [],
        drewCount: 0,
        skippedSeat: null,
        reversed: false,
        penaltyVictim: null,
        pendingDrawAfter: next.pendingDraw,
        reshuffled: false,
        turnAfter: next.turn,
        dirAfter: next.direction
      });
      commitActionMeta(next, action);
      return { ok: true, state: next };
    }

    if (action.type === 'play') {
      const card = action.card;
      const idx = next.hands[seat].indexOf(card);
      if (idx === -1) return { ok: false, error: 'card_not_in_hand' };
      if (!isCardPlayable(next, card)) return { ok: false, error: 'illegal_card' };
      const f = faceOf(card);
      if (f === RANK_EIGHT) {
        if (!Number.isInteger(action.chosenSuit) || action.chosenSuit < 0 || action.chosenSuit > 3) {
          return { ok: false, error: 'missing_chosen_suit' };
        }
      }

      next.hands[seat].splice(idx, 1);
      next.discardPile.push(card);
      next.playedBySeat[seat].push(card);
      const cSuit = suitOf(card);
      // Clear exposed void for played suit (for natural non-8 plays or chosen? Only natural card proves holding that suit!)
      if (f !== RANK_EIGHT) {
        next.exposedVoids[seat][cSuit] = false;
        next.voidDrawsSince[seat][cSuit] = 0;
      } else {
        // Playing an 8 resets our "probably no 8" observation
        next.noEightDraws[seat] = 0;
      }
      next.activeSuit = f === RANK_EIGHT ? action.chosenSuit : cSuit;
      next.drawsThisTurn = 0;
      next.turnPhase = 'normal';
      next.consecutivePasses = 0;

      let skippedSeat = null;
      let reversed = false;
      let penaltyVictim = null;
      let drewCards = [];
      let reshuffled = false;
      let nextTurn = nextSeat(seat, next.direction, n);

      // Immediate win when hand becomes empty!
      if (next.hands[seat].length === 0) {
        next.pendingDraw = 0;
        next.lastActionNote = { kind: 'win', seat, card };
        next.history.push({
          seat,
          type: 'play',
          card,
          chosenSuit: f === RANK_EIGHT ? action.chosenSuit : null,
          prevSuit,
          prevTop,
          drewCards: [],
          drewCount: 0,
          skippedSeat: null,
          reversed: false,
          penaltyVictim: null,
          pendingDrawAfter: 0,
          reshuffled: false,
          turnAfter: seat,
          dirAfter: next.direction
        });
        finalizeRound(next, seat, 'empty_hand');
        commitActionMeta(next, action);
        return { ok: true, state: next };
      }

      if (next.rules.mode === 'action') {
        if (f === RANK_TWO) {
          next.pendingDraw += 2;
          next.lastActionNote = { kind: 'draw2', seat, pending: next.pendingDraw };
          nextTurn = nextSeat(seat, next.direction, n);
        } else if (f === RANK_JACK) {
          skippedSeat = nextSeat(seat, next.direction, n);
          nextTurn = nextSeat(skippedSeat, next.direction, n);
          next.lastActionNote = { kind: 'skip', seat, skippedSeat };
        } else if (isSpadeQAttack(card, next.rules)) {
          penaltyVictim = nextSeat(seat, next.direction, n);
          const got = drawCardsIntoHand(next, penaltyVictim, 5);
          drewCards = got.drew;
          reshuffled = got.reshuffled;
          skippedSeat = penaltyVictim;
          nextTurn = nextSeat(penaltyVictim, next.direction, n);
          next.lastActionNote = { kind: 'spadeQ5', seat, victim: penaltyVictim, count: drewCards.length };
        } else if (f === RANK_QUEEN) {
          next.direction = -next.direction;
          reversed = true;
          if (n === 2) {
            skippedSeat = nextSeat(seat, next.direction, n);
            nextTurn = seat;
          } else {
            nextTurn = nextSeat(seat, next.direction, n);
          }
          next.lastActionNote = { kind: 'reverse', seat, dir: next.direction };
        } else if (f === RANK_EIGHT) {
          next.lastActionNote = { kind: 'wild8', seat, suit: action.chosenSuit };
        } else {
          next.lastActionNote = { kind: 'play', seat, card };
        }
      } else {
        if (f === RANK_EIGHT) {
          next.lastActionNote = { kind: 'wild8', seat, suit: action.chosenSuit };
        } else {
          next.lastActionNote = { kind: 'play', seat, card };
        }
      }

      next.turn = nextTurn;
      next.history.push({
        seat,
        type: 'play',
        card,
        chosenSuit: f === RANK_EIGHT ? action.chosenSuit : null,
        prevSuit,
        prevTop,
        drewCards,
        drewCount: drewCards.length,
        skippedSeat,
        reversed,
        penaltyVictim,
        pendingDrawAfter: next.pendingDraw,
        reshuffled,
        turnAfter: next.turn,
        dirAfter: next.direction
      });
      commitActionMeta(next, action);
      return { ok: true, state: next };
    }

    if (action.type === 'draw') {
      if (next.pendingDraw > 0) {
        const count = next.pendingDraw;
        const got = drawCardsIntoHand(next, seat, count);
        next.pendingDraw = 0;
        next.drawsThisTurn = 0;
        next.turnPhase = 'normal';
        next.consecutivePasses = 0;
        next.turn = nextSeat(seat, next.direction, n);
        next.lastActionNote = { kind: 'penaltyDraw', seat, count: got.drew.length };
        next.history.push({
          seat,
          type: 'draw',
          card: null,
          chosenSuit: null,
          prevSuit,
          prevTop,
          drewCards: got.drew,
          drewCount: got.drew.length,
          skippedSeat: null,
          reversed: false,
          penaltyVictim: seat,
          pendingDrawAfter: 0,
          reshuffled: got.reshuffled,
          turnAfter: next.turn,
          dirAfter: next.direction
        });
        commitActionMeta(next, action);
        return { ok: true, state: next };
      }

      if (next.turnPhase === 'postDraw') return { ok: false, error: 'already_playable' };
      const playableBefore = getPlayableCards(next, seat);
      if (playableBefore.length > 0) return { ok: false, error: 'has_playable_card' };
      if (!canDrawMore(next)) return { ok: false, error: 'deck_empty' };

      // Record public suit-void inference when player draws on their very first action of a normal turn
      if (next.drawsThisTurn === 0) {
        next.exposedVoids[seat][next.activeSuit] = true;
        next.voidDrawsSince[seat][next.activeSuit] = 0;
        next.noEightDraws[seat] += 1;
      }

      const got = drawCardsIntoHand(next, seat, 1);
      next.drawsThisTurn += got.drew.length;
      next.consecutivePasses = 0;

      const playableAfter = getPlayableCards(next, seat);
      const cap = getDrawLimit(next.rules);
      if (playableAfter.length > 0) {
        next.turnPhase = 'postDraw';
        next.lastActionNote = { kind: 'drawPlayable', seat, count: got.drew.length };
      } else if (next.drawsThisTurn < cap && canDrawMore(next)) {
        next.turnPhase = 'drawing';
        next.lastActionNote = { kind: 'drawMore', seat, count: next.drawsThisTurn };
      } else {
        next.turnPhase = 'normal';
        next.drawsThisTurn = 0;
        next.turn = nextSeat(seat, next.direction, n);
        next.lastActionNote = { kind: 'drawPass', seat, count: got.drew.length };
      }

      next.history.push({
        seat,
        type: 'draw',
        card: null,
        chosenSuit: null,
        prevSuit,
        prevTop,
        drewCards: got.drew,
        drewCount: got.drew.length,
        skippedSeat: null,
        reversed: false,
        penaltyVictim: null,
        pendingDrawAfter: next.pendingDraw,
        reshuffled: got.reshuffled,
        turnAfter: next.turn,
        dirAfter: next.direction
      });
      commitActionMeta(next, action);
      return { ok: true, state: next };
    }

    if (action.type === 'pass') {
      if (next.pendingDraw > 0) return { ok: false, error: 'must_draw_penalty' };
      const allowedPost = next.turnPhase === 'postDraw';
      const allowedEmpty = getPlayableCards(next, seat).length === 0 && !canDrawMore(next);
      if (!allowedPost && !allowedEmpty) return { ok: false, error: 'cannot_pass' };

      if (allowedEmpty) {
        next.exposedVoids[seat][next.activeSuit] = true;
        next.voidDrawsSince[seat][next.activeSuit] = 0;
        next.noEightDraws[seat] += 1;
        next.consecutivePasses += 1;
      } else {
        next.consecutivePasses = 0;
      }

      next.drawsThisTurn = 0;
      next.turnPhase = 'normal';
      next.turn = nextSeat(seat, next.direction, n);
      next.lastActionNote = { kind: 'pass', seat, emptyDeck: allowedEmpty };
      next.history.push({
        seat,
        type: 'pass',
        card: null,
        chosenSuit: null,
        prevSuit,
        prevTop,
        drewCards: [],
        drewCount: 0,
        skippedSeat: null,
        reversed: false,
        penaltyVictim: null,
        pendingDrawAfter: next.pendingDraw,
        reshuffled: false,
        turnAfter: next.turn,
        dirAfter: next.direction
      });

      if (next.consecutivePasses >= n) {
        const w = findStalemateWinner(next);
        finalizeRound(next, w, 'stalemate');
      }
      commitActionMeta(next, action);
      return { ok: true, state: next };
    }

    return { ok: false, error: 'unknown_action_type' };
  }

  // Strictly isolated visible state — ZERO opponent hand cards, ZERO stock order, ZERO secret drewCards!
  function makeVisibleState(state, viewerSeat) {
    const n = state.playerCount;
    const isSpectator = viewerSeat == null || viewerSeat < 0 || viewerSeat >= n;
    const hands = [];
    for (let s = 0; s < n; s++) {
      if (!isSpectator && s === viewerSeat) {
        hands.push(state.hands[s].slice());
      } else {
        hands.push(new Array(state.hands[s].length).fill(-1));
      }
    }
    const safeHistory = state.history.map(e => {
      const drewOwner = e.penaltyVictim != null ? e.penaltyVictim : e.seat;
      return {
        seat: e.seat,
        type: e.type,
        card: e.card,
        chosenSuit: e.chosenSuit,
        prevSuit: e.prevSuit,
        prevTop: e.prevTop,
        drewCount: e.drewCount || (Array.isArray(e.drewCards) ? e.drewCards.length : 0),
        drewCards: (!isSpectator && e.seat === viewerSeat && drewOwner === viewerSeat && Array.isArray(e.drewCards)) ? e.drewCards.slice() : [],
        skippedSeat: e.skippedSeat,
        reversed: e.reversed,
        penaltyVictim: e.penaltyVictim,
        pendingDrawAfter: e.pendingDrawAfter,
        reshuffled: e.reshuffled,
        turnAfter: e.turnAfter,
        dirAfter: e.dirAfter
      };
    });
    return {
      playerCount: n,
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      turn: state.turn,
      direction: state.direction,
      dealer: state.dealer,
      roundNo: Number.isInteger(state.roundNo) ? state.roundNo : 1,
      seq: Number.isInteger(state.seq) ? state.seq : 0,
      controllerEpoch: Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0,
      viewerSeat: isSpectator ? -1 : viewerSeat,
      hands,
      handCounts: state.hands.map(h => h.length),
      stock: new Array(state.stock.length).fill(-1),
      stockCount: state.stock.length,
      discardPile: state.discardPile.slice(),
      activeSuit: state.activeSuit,
      pendingDraw: state.pendingDraw,
      drawsThisTurn: state.drawsThisTurn,
      turnPhase: state.turnPhase,
      consecutivePasses: state.consecutivePasses,
      reshuffleCount: state.reshuffleCount,
      reshuffleSeed: null,
      exposedVoids: state.exposedVoids.map(r => r.slice()),
      voidDrawsSince: state.voidDrawsSince.map(r => r.slice()),
      noEightDraws: state.noEightDraws.slice(),
      playedBySeat: state.playedBySeat.map(p => p.slice()),
      initialMatchScores: state.initialMatchScores.slice(),
      matchScores: state.matchScores.slice(),
      roundPoints: state.roundPoints,
      roundDeltas: state.roundDeltas.slice(),
      netScores: state.netScores.slice(),
      winner: state.winner,
      matchWinner: state.matchWinner,
      endReason: state.endReason,
      lastActionNote: state.lastActionNote ? Object.assign({}, state.lastActionNote) : null,
      initialHands: null,
      starterCard: state.starterCard,
      initialStockOrder: null,
      puzzleId: state.puzzleId || null,
      history: safeHistory
    };
  }

  function exportRecord(state) {
    const payload = {
      format: 'CRAZY8-RECORD',
      version: 1,
      playerCount: state.playerCount,
      dealer: state.dealer,
      rules: state.rules,
      initialMatchScores: state.initialMatchScores,
      initialHands: state.initialHands || state.hands,
      starterCard: state.starterCard != null ? state.starterCard : state.discardPile[0],
      initialStockOrder: state.initialStockOrder || state.stock,
      reshuffleSeed: state.reshuffleSeed,
      actions: state.history.map(h => {
        if (h.type === 'chooseSuit') return { t: 'cs', s: h.seat, u: h.chosenSuit };
        if (h.type === 'play') return h.chosenSuit != null ? { t: 'pl', s: h.seat, c: PC.cardCode(h.card), u: h.chosenSuit } : { t: 'pl', s: h.seat, c: PC.cardCode(h.card) };
        if (h.type === 'draw') return { t: 'dr', s: h.seat };
        return { t: 'ps', s: h.seat };
      }),
      result: state.phase === 'ended' ? {
        winner: state.winner,
        endReason: state.endReason,
        roundPoints: state.roundPoints,
        matchScores: state.matchScores
      } : null
    };
    return 'CRAZY8-RECORD v1\n' + JSON.stringify(payload, null, 2);
  }

  function parseCardStr(tok) {
    if (typeof tok === 'number' && Number.isInteger(tok) && tok >= 0 && tok < DECK_SIZE) return tok;
    if (typeof tok !== 'string') return -1;
    const norm = tok.trim().toUpperCase().replace(/^([CDHS♣♦♥♠])T$/, '$110').replace(/^T([CDHS♣♦♥♠])$/, '10$1');
    return PC.parseCard(norm);
  }

  function importRecord(text) {
    if (typeof text !== 'string') return { ok: false, error: 'empty_record' };
    const trimmed = text.trim();
    const headerIdx = trimmed.indexOf('{');
    if (!trimmed.startsWith('CRAZY8-RECORD') || headerIdx === -1) {
      return { ok: false, error: 'invalid_header' };
    }
    let data;
    try { data = JSON.parse(trimmed.slice(headerIdx)); } catch {
      return { ok: false, error: 'invalid_json' };
    }
    if (!data || data.format !== 'CRAZY8-RECORD' || data.version !== 1) {
      return { ok: false, error: 'unsupported_version' };
    }
    const n = Number(data.playerCount);
    if (!Number.isInteger(n) || n < 2 || n > 4) return { ok: false, error: 'invalid_players' };
    if (!Array.isArray(data.initialHands) || data.initialHands.length !== n || !data.initialHands.every(Array.isArray)) return { ok: false, error: 'invalid_hands' };
    const hands = data.initialHands.map(h => h.map(parseCardStr));
    const stock = Array.isArray(data.initialStockOrder) ? data.initialStockOrder.map(parseCardStr) : [];
    const starter = parseCardStr(data.starterCard);
    const seen = new Set();
    const all = [...hands.flat(), ...stock, starter];
    if (all.some(c => c < 0 || c >= DECK_SIZE)) return { ok: false, error: 'invalid_card' };
    for (const c of all) {
      if (seen.has(c)) return { ok: false, error: 'duplicate_card' };
      seen.add(c);
    }
    if (seen.size !== DECK_SIZE) return { ok: false, error: 'incomplete_deck' };

    const rules = normalizeRules(data.rules);
    const phase = faceOf(starter) === RANK_EIGHT ? 'awaitStarterSuit' : 'playing';
    let st = createGameState({
      playerCount: n,
      dealer: data.dealer || 0,
      rules,
      phase,
      hands,
      stock,
      discardPile: [starter],
      activeSuit: suitOf(starter),
      reshuffleSeed: data.reshuffleSeed || 1234567,
      initialMatchScores: Array.isArray(data.initialMatchScores) ? data.initialMatchScores : new Array(n).fill(0),
      initialHands: hands,
      starterCard: starter,
      initialStockOrder: stock
    });

    const acts = Array.isArray(data.actions) ? data.actions : [];
    for (let i = 0; i < acts.length; i++) {
      const a = acts[i];
      let act;
      if (a.t === 'cs') act = { type: 'chooseSuit', suit: a.u };
      else if (a.t === 'pl') act = a.u != null ? { type: 'play', card: parseCardStr(a.c), chosenSuit: a.u } : { type: 'play', card: parseCardStr(a.c) };
      else if (a.t === 'dr') act = { type: 'draw' };
      else if (a.t === 'ps') act = { type: 'pass' };
      else return { ok: false, error: 'invalid_action_entry' };
      const res = applyAction(st, a.s, act);
      if (!res.ok) return { ok: false, error: 'replay_failed:' + res.error + '@' + i };
      st = res.state;
    }
    return { ok: true, state: st };
  }

  // Helper to build a guaranteed valid 52-card puzzle without duplicate cards!
  function buildPuzzleDeck(spec) {
    const used = new Set();
    const parse = list => list.map(code => {
      const c = parseCardStr(code);
      if (c < 0) throw Error('Bad puzzle card: ' + code);
      if (used.has(c)) throw Error('Duplicate puzzle card: ' + code);
      used.add(c);
      return c;
    });
    const hands = spec.hands.map(parse);
    const discardPile = parse(spec.discardPile);
    const stock = spec.stock ? parse(spec.stock) : [];
    // Fill remaining unused cards deterministically into stock (before the specified top stock cards)
    const filler = [];
    for (let id = 0; id < DECK_SIZE; id++) {
      if (!used.has(id)) filler.push(id);
    }
    // Note: top of stock is end of array, so specified stock cards remain at the top!
    return { hands, discardPile, stock: filler.concat(stock) };
  }

  // 10 Classic Crazy Eights Endgame Puzzles (suit-lock, 8 timing, draw-2 stack, J skip, Q reverse, Spade Q, stalemate)
  const PUZZLES = [
    {
      id: 'p1-void-lock',
      titleKey: 'pz1Title',
      goalKey: 'pz1Goal',
      hintKey: 'pz1Hint',
      playerCount: 4,
      rules: RULE_PRESETS.classic,
      hands: [['C8', 'S7', 'S4'], ['H2', 'H5'], ['D3', 'DK'], ['CA', 'C7']],
      discardPile: ['D9'],
      stock: ['HA', 'H3'],
      activeSuit: 1,
      exposedVoids: [[false, false, false, false], [false, false, false, true], [false, false, false, true], [false, false, false, false]],
      expected: { type: 'play', card: 'C8', suit: 3 }
    },
    {
      id: 'p2-dump-eight',
      titleKey: 'pz2Title',
      goalKey: 'pz2Goal',
      hintKey: 'pz2Hint',
      playerCount: 4,
      rules: RULE_PRESETS.classic,
      hands: [['H8', 'C3'], ['H7'], ['D5', 'D6'], ['S4', 'SK']],
      discardPile: ['HJ'],
      stock: ['C9'],
      activeSuit: 2,
      exposedVoids: [[false, false, false, false], [true, false, false, false], [false, false, false, false], [false, false, false, false]],
      expected: { type: 'play', card: 'H8', suit: 0 }
    },
    {
      id: 'p3-last-card-8',
      titleKey: 'pz3Title',
      goalKey: 'pz3Goal',
      hintKey: 'pz3Hint',
      playerCount: 3,
      rules: RULE_PRESETS.classic,
      hands: [['S8'], ['D8', 'HK', 'SQ'], ['C10', 'HJ']],
      discardPile: ['H4'],
      stock: ['S2'],
      activeSuit: 2,
      exposedVoids: [[false, false, false, false], [false, false, false, false], [false, false, false, false]],
      expected: { type: 'play', card: 'S8' }
    },
    {
      id: 'p4-stack-two',
      titleKey: 'pz4Title',
      goalKey: 'pz4Goal',
      hintKey: 'pz4Hint',
      playerCount: 4,
      rules: RULE_PRESETS.action,
      pendingDraw: 2,
      hands: [['D2', 'C9', 'S4'], ['S5'], ['H6', 'H7', 'H8'], ['D4', 'D5']],
      discardPile: ['H2'],
      stock: ['C3', 'C4', 'C5', 'C6', 'C7'],
      activeSuit: 2,
      exposedVoids: [[false, false, false, false], [false, false, false, false], [false, false, false, false], [false, false, false, false]],
      expected: { type: 'play', card: 'D2' }
    },
    {
      id: 'p5-jack-skip-win',
      titleKey: 'pz5Title',
      goalKey: 'pz5Goal',
      hintKey: 'pz5Hint',
      playerCount: 3,
      rules: RULE_PRESETS.action,
      hands: [['CJ', 'C4'], ['D7'], ['H9', 'HQ']],
      discardPile: ['C6'],
      stock: ['S3'],
      activeSuit: 0,
      exposedVoids: [[false, false, false, false], [false, false, false, false], [false, false, false, false]],
      expected: { type: 'play', card: 'CJ' }
    },
    {
      id: 'p6-queen-bounce',
      titleKey: 'pz6Title',
      goalKey: 'pz6Goal',
      hintKey: 'pz6Hint',
      playerCount: 3,
      rules: RULE_PRESETS.action,
      hands: [['DQ', 'D3'], ['D9'], ['H4', 'HK', 'H10']],
      discardPile: ['D5'],
      stock: ['S10'],
      activeSuit: 1,
      exposedVoids: [[false, false, false, false], [false, false, false, false], [false, false, false, false]],
      expected: { type: 'play', card: 'DQ' }
    },
    {
      id: 'p7-spade-q5',
      titleKey: 'pz7Title',
      goalKey: 'pz7Goal',
      hintKey: 'pz7Hint',
      playerCount: 4,
      rules: RULE_PRESETS.actionQ5,
      hands: [['SQ', 'S3', 'S7'], ['S9'], ['C5', 'C6'], ['D4', 'DK']],
      discardPile: ['SA'],
      stock: ['H2', 'H3', 'H4', 'H5', 'H6', 'H7'],
      activeSuit: 3,
      exposedVoids: [[false, false, false, false], [false, false, false, false], [false, false, false, false], [false, false, false, false]],
      expected: { type: 'play', card: 'SQ' }
    },
    {
      id: 'p8-shed-high-ten',
      titleKey: 'pz8Title',
      goalKey: 'pz8Goal',
      hintKey: 'pz8Hint',
      playerCount: 4,
      rules: RULE_PRESETS.classic,
      hands: [['HK', 'HA', 'H3'], ['C8', 'C2'], ['D4', 'D5'], ['S2', 'S6']],
      discardPile: ['H9'],
      stock: ['C4'],
      activeSuit: 2,
      exposedVoids: [[false, false, false, false], [false, false, false, false], [false, false, false, false], [false, false, false, false]],
      expected: { type: 'play', card: 'HK' }
    },
    {
      id: 'p9-two-p-reverse',
      titleKey: 'pz9Title',
      goalKey: 'pz9Goal',
      hintKey: 'pz9Hint',
      playerCount: 2,
      rules: RULE_PRESETS.action,
      hands: [['HQ', 'H6'], ['HA']],
      discardPile: ['H3'],
      stock: ['C5', 'C6'],
      activeSuit: 2,
      exposedVoids: [[false, false, false, false], [false, false, false, false]],
      expected: { type: 'play', card: 'HQ' }
    },
    {
      id: 'p10-suit-bridge',
      titleKey: 'pz10Title',
      goalKey: 'pz10Goal',
      hintKey: 'pz10Hint',
      playerCount: 4,
      rules: RULE_PRESETS.classic,
      hands: [['D7', 'S7', 'S10', 'D3'], ['C2', 'C9'], ['H5', 'HK'], ['C4', 'H3']],
      discardPile: ['H7'],
      stock: ['CA'],
      activeSuit: 2,
      exposedVoids: [[false, false, false, false], [false, false, false, true], [false, true, false, false], [false, false, false, false]],
      expected: { type: 'play', card: 'S7' }
    }
  ];

  function createPuzzleState(puzzleId) {
    const p = PUZZLES.find(x => x.id === puzzleId) || PUZZLES[0];
    const { hands, discardPile, stock } = buildPuzzleDeck(p);
    return createGameState({
      playerCount: p.playerCount,
      dealer: p.playerCount - 1,
      turn: 0,
      direction: 1,
      rules: p.rules,
      hands,
      discardPile,
      stock,
      activeSuit: p.activeSuit,
      pendingDraw: p.pendingDraw || 0,
      exposedVoids: p.exposedVoids,
      puzzleId: p.id,
      reshuffleSeed: 888123
    });
  }

  function checkPuzzleGoal(puzzleId, action) {
    const p = PUZZLES.find(x => x.id === puzzleId);
    if (!p || !action) return false;
    if (p.expected.type !== action.type) return false;
    if (p.expected.card && PC.cardCode(action.card) !== p.expected.card) return false;
    if (p.expected.suit != null && action.chosenSuit !== p.expected.suit) return false;
    return true;
  }

  const api = {
    DECK_SIZE,
    RANK_ACE,
    RANK_TWO,
    RANK_EIGHT,
    RANK_TEN,
    RANK_JACK,
    RANK_QUEEN,
    RANK_KING,
    SPADE_Q,
    RULE_PRESETS,
    PUZZLES,
    zeroFix,
    seededRandom,
    shuffleArray,
    shuffleDeck,
    suitOf,
    faceOf,
    cardPoints,
    handPoints,
    normalizeRules,
    effectiveHandSize,
    getDrawLimit,
    isActionCard,
    isSpadeQAttack,
    nextSeat,
    sortHand,
    cloneState,
    createGameState,
    dealNewRound,
    topDiscard,
    canDrawMore,
    isCardPlayable,
    getPlayableCards,
    getLegalActions,
    applyAction,
    makeVisibleState,
    exportRecord,
    importRecord,
    createPuzzleState,
    checkPuzzleGoal
  };

  root.CrazyEightsCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
