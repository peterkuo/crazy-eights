/*
 * Human-ceiling Crazy Eights AI (L1-L6) & Real-Time Evaluation ("◎ Eval").
 * Strictly reads ONLY visibleState (own hand, discard pile, active suit, hand counts, exposed voids).
 * Zero-allocation fast CRN rollouts with pre-sampled hidden worlds outside the candidate loop.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = (typeof module !== 'undefined' && module.exports)
    ? require('./crazy8-core.js')
    : root.CrazyEightsCore;

  function suitOf(c) { return (c / 13) | 0; }
  function faceOf(c) { return c % 13; }
  function cardPts(c) { return Core.cardPoints(c); }
  function nextSeat(s, d, n) { return (s + d + n) % n; }

  // Deterministic fast PRNG (Mulberry32)
  function makeRng(seed) {
    let s = (seed >>> 0) || 1337;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashPublicState(vis) {
    let h = 2166136261 >>> 0;
    const mix = x => { h ^= (x + 17) | 0; h = Math.imul(h, 16777619) >>> 0; };
    mix(vis.playerCount);
    mix(vis.turn);
    mix(vis.direction + 2);
    mix(vis.activeSuit);
    mix(vis.pendingDraw);
    mix(vis.discardPile.length);
    if (vis.discardPile.length) mix(vis.discardPile[vis.discardPile.length - 1]);
    mix(vis.stockCount || 0);
    mix(vis.history ? vis.history.length : 0);
    const myHand = vis.hands[vis.turn] || [];
    for (let i = 0; i < myHand.length; i++) mix(myHand[i]);
    if (vis.handCounts) {
      for (let i = 0; i < vis.handCounts.length; i++) mix(vis.handCounts[i]);
    }
    return h >>> 0;
  }

  function buildBelief(vis, seat) {
    const n = vis.playerCount;
    const myHand = vis.hands[seat] || [];
    const seen = new Uint8Array(52);
    const unseen = [];
    for (let i = 0; i < myHand.length; i++) if (myHand[i] >= 0) seen[myHand[i]] = 1;
    for (let i = 0; i < vis.discardPile.length; i++) if (vis.discardPile[i] >= 0) seen[vis.discardPile[i]] = 1;
    const unseenBySuit = [0, 0, 0, 0];
    let unseenEights = 0;
    let unseenTwos = 0;
    let unseenJacks = 0;
    let unseenQueens = 0;
    let spadeQUnseen = false;
    for (let c = 0; c < 52; c++) {
      if (!seen[c]) {
        unseen.push(c);
        unseenBySuit[suitOf(c)]++;
        const f = faceOf(c);
        if (f === 7) unseenEights++;
        else if (f === 1) unseenTwos++;
        else if (f === 10) unseenJacks++;
        else if (f === 11) { unseenQueens++; if (c === Core.SPADE_Q) spadeQUnseen = true; }
      }
    }
    const mySuits = [0, 0, 0, 0];
    const mySuitPts = [0, 0, 0, 0];
    let myEights = 0;
    for (let i = 0; i < myHand.length; i++) {
      const c = myHand[i];
      if (faceOf(c) === 7) myEights++;
      else {
        const s = suitOf(c);
        mySuits[s]++;
        mySuitPts[s] += cardPts(c);
      }
    }
    const handCounts = vis.handCounts || vis.hands.map(h => h.length);
    const voids = vis.exposedVoids || Array.from({ length: n }, () => [false, false, false, false]);
    const drawsSince = vis.voidDrawsSince || Array.from({ length: n }, () => [0, 0, 0, 0]);
    const voidProb = Array.from({ length: n }, (_, p) => {
      const arr = [0, 0, 0, 0];
      if (p === seat) return arr;
      for (let s = 0; s < 4; s++) {
        if (voids[p] && voids[p][s]) {
          arr[s] = Math.pow(0.76, (drawsSince[p] && drawsSince[p][s]) || 0);
        }
      }
      return arr;
    });
    let minOppCount = 99;
    for (let p = 0; p < n; p++) {
      if (p !== seat && handCounts[p] < minOppCount) minOppCount = handCounts[p];
    }
    return {
      seat, n, myHand, mySuits, mySuitPts, myEights,
      unseen, unseenBySuit, unseenEights, unseenTwos, unseenJacks, unseenQueens, spadeQUnseen,
      handCounts, voidProb, minOppCount
    };
  }

  // Rich positional heuristic (single step tactical + void targeting + action timing)
  function scoreActionHeuristic(vis, action, belief, level) {
    if (action.type === 'chooseSuit') {
      const s = action.suit;
      let sc = belief.mySuits[s] * 12 + belief.mySuitPts[s] * 0.4;
      if (level >= 4) {
        const next = nextSeat(belief.seat, vis.direction, belief.n);
        sc += belief.voidProb[next][s] * 18;
      }
      return sc;
    }

    if (action.type === 'pass') return vis.turnPhase === 'postDraw' ? -4 : 0;
    if (action.type === 'draw') {
      // Facing penalty: stacking a 2 is almost always checked directly vs draw penalty
      return -vis.pendingDraw * 9.5;
    }

    const card = action.card;
    const f = faceOf(card);
    const s = suitOf(card);
    const myCount = belief.myHand.length;
    const n = belief.n;
    const dir = vis.direction;
    const next = nextSeat(belief.seat, dir, n);
    const prev = nextSeat(belief.seat, -dir, n);
    const isActionMode = vis.rules && vis.rules.mode === 'action';

    // Immediate round win!
    if (myCount === 1) return 10000;

    // Basic weak heuristic for L2
    if (level <= 2) {
      let base = cardPts(card) * 0.6;
      if (f === 7) {
        const suitCnt = belief.mySuits[action.chosenSuit];
        base = -8 + suitCnt * 4;
      } else {
        base += belief.mySuits[s] * 2.5;
      }
      return base;
    }

    let score = 0;
    const outSuit = f === 7 ? action.chosenSuit : s;
    const followCount = belief.mySuits[outSuit] - (f !== 7 && suitOf(card) === outSuit ? 1 : 0);

    // 1. Shed high-point cards (avoid penalty when opponents go out)
    const urgency = belief.minOppCount <= 1 ? 2.2 : (belief.minOppCount <= 2 ? 1.45 : 1.0);
    if (f !== 7) {
      score += cardPts(card) * 0.85 * urgency;
    }

    // 2. Wild 8 strategy: save 1 wild for escape/finish, dump surplus or when opponent threatens win
    if (f === 7) {
      if (belief.myEights >= 2) {
        // Dump extra 8s early to avoid losing 100+ pts!
        score += 22 * urgency;
      } else if (belief.minOppCount <= 1) {
        // Opponent is on 1 card — dump 50-pt 8 now and lock them into a void suit!
        score += 38;
      } else if (belief.minOppCount === 2 && myCount >= 4) {
        score += 8;
      } else if (myCount <= 3) {
        // Save last 8 for smooth endgame finish unless we can guarantee next-turn win
        score += followCount >= 1 ? 2 : -18;
      } else {
        // Prefer saving single wild 8 in midgame when non-8 playable cards exist
        score -= 16;
      }
      // Bonus for switching to longest suit (without counting the 8 itself)
      score += followCount * 9.5 + belief.mySuitPts[outSuit] * 0.35;
    } else {
      // Keeping follow-up cards of chosen suit is good (smooth chains)
      score += followCount * 7.2;
      // Avoid stranding a suit with only 1 low card vs breaking a strong suit? Usually prefer playing singleton non-8 if high-pt or safe, else keep longest suit control
      if (followCount === 0 && myCount >= 3 && cardPts(card) <= 4) score -= 3.5;
    }

    // 3. Void targeting (L4+) — starve next player and low-card opponents!
    if (level >= 4) {
      const nextHand = belief.handCounts[next];
      const nextWeight = nextHand <= 1 ? 42 : (nextHand === 2 ? 26 : (nextHand === 3 ? 16 : 11));
      score += belief.voidProb[next][outSuit] * nextWeight;

      for (let p = 0; p < n; p++) {
        if (p === belief.seat || p === next) continue;
        const hc = belief.handCounts[p];
        const w = hc <= 1 ? 16 : (hc === 2 ? 9 : 4);
        score += belief.voidProb[p][outSuit] * w;
      }

      // Slightly prefer suits that are depleted from unseen pool (harder for opponents to hold)
      const remSuit = belief.unseenBySuit[outSuit];
      score += (13 - remSuit) * (nextHand <= 2 ? 1.5 : 0.65);

      // Avoid helping next player who is down to 1 card by giving them same suit as previous played if they might hold it
      if (nextHand <= 1 && !belief.voidProb[next][outSuit] && f !== 7 && suitOf(card) === vis.activeSuit) {
        score -= 10;
      }
      // If we know next player is void in current activeSuit and we don't have a better void, staying on activeSuit locks them!
      if (belief.voidProb[next][vis.activeSuit] > 0.5 && outSuit === vis.activeSuit) {
        score += 12;
      }
    }

    // 4. Action card timing (Action Mode)
    if (isActionMode) {
      const nextHand = belief.handCounts[next];
      const prevHand = belief.handCounts[prev];
      if (f === 1) { // 2 = Draw 2
        if (vis.pendingDraw > 0) {
          score += 36 + vis.pendingDraw * 5; // Stacking away a penalty is huge!
        } else if (nextHand <= 1) {
          score += 54; // Emergency stop!
        } else if (nextHand === 2) {
          score += 24;
        } else {
          // Mildly prefer saving 2 unless follow-up or opponent threatens
          score += (level >= 4 ? -4 : 6);
        }
      } else if (f === 10) { // J = Skip
        if (n === 2) {
          score += 26; // Extra turn in 2P is always huge!
        } else if (nextHand <= 1) {
          score += 48;
        } else if (nextHand === 2) {
          score += 20;
        } else {
          score += 6;
        }
      } else if (Core.isSpadeQAttack(card, vis.rules)) { // ♠Q = Draw 5
        if (nextHand <= 1) score += 115;
        else if (nextHand === 2) score += 52;
        else score += 18;
      } else if (f === 11) { // Q = Reverse
        if (n === 2) {
          score += 26; // Extra turn!
        } else if (level >= 4) {
          // Redirect away from a low-card next player toward a high-card prev player!
          if (nextHand < prevHand) score += (prevHand - nextHand) * 11 + (nextHand <= 1 ? 30 : 0);
          else if (nextHand > prevHand) score -= (nextHand - prevHand) * 9 + (prevHand <= 1 ? 26 : 0);
        } else {
          score += 4;
        }
      }
    }

    // 5. Same-rank bridge check (if we hold another card of same rank in a different suit, playing this keeps rank flexibility)
    if (level >= 5 && f !== 7) {
      let sameRankOthers = 0;
      for (let i = 0; i < myCount; i++) {
        const c2 = belief.myHand[i];
        if (c2 !== card && faceOf(c2) === f) sameRankOthers++;
      }
      score += sameRankOthers * 2.4;
      // Check if we can set up a 2-turn out sequence
      if (myCount === 2) {
        const other = belief.myHand[0] === card ? belief.myHand[1] : belief.myHand[0];
        if (faceOf(other) === 7 || suitOf(other) === outSuit || faceOf(other) === f) {
          score += 28;
        }
      }
    }

    return score;
  }

  // Void-constrained world sampling (strictly pre-sampled OUTSIDE candidate action loop!)
  function sampleHiddenWorlds(vis, seat, belief, count, seed) {
    const rng = makeRng(seed);
    const n = belief.n;
    const poolBase = belief.unseen;
    const worlds = [];
    for (let w = 0; w < count; w++) {
      // Shuffle unseen cards
      const pool = poolBase.slice();
      for (let i = pool.length - 1; i > 0; i--) {
        const j = (rng() * (i + 1)) | 0;
        const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
      }
      const hands = Array.from({ length: n }, (_, p) => p === seat ? belief.myHand.slice() : []);
      const used = new Uint8Array(pool.length);

      // Assign opponent hands respecting exposed void probabilities
      for (let p = 0; p < n; p++) {
        if (p === seat) continue;
        const need = belief.handCounts[p];
        const vp = belief.voidProb[p];
        // First pass: skip cards whose suit opponent is likely void in
        for (let k = 0; k < pool.length && hands[p].length < need; k++) {
          if (used[k]) continue;
          const c = pool[k];
          const s = suitOf(c);
          if (vp[s] > 0 && rng() < vp[s] * 0.88) continue;
          // Mildly avoid giving 8s if player drew on non-penalty turns
          if (faceOf(c) === 7 && vis.noEightDraws && vis.noEightDraws[p] > 0 && rng() < 0.72) continue;
          used[k] = 1;
          hands[p].push(c);
        }
        // Fallback fill if constrained pass ran short
        for (let k = 0; k < pool.length && hands[p].length < need; k++) {
          if (!used[k]) { used[k] = 1; hands[p].push(pool[k]); }
        }
      }
      // Remaining unseen go to stock
      const stock = [];
      for (let k = 0; k < pool.length; k++) {
        if (!used[k]) stock.push(pool[k]);
      }
      worlds.push({ hands, stock, rngSeed: (rng() * 0xffffffff) >>> 0 });
    }
    return worlds;
  }

  // Zero-allocation fast rollout simulator operating on flat arrays
  function fastRolloutScore(baseHands, baseStock, topCard, activeSuit, turn, direction, pendingDraw, rules, mySeat, maxPlies, seed) {
    const n = baseHands.length;
    const hands = new Array(n);
    for (let i = 0; i < n; i++) hands[i] = baseHands[i].slice();
    const stock = baseStock.slice();
    const isAction = rules.mode === 'action';
    const stackTwos = isAction && rules.stackTwos;
    const spadeQ5 = isAction && rules.spadeQ5;
    let rngState = (seed >>> 0) || 77;
    const rand = () => {
      rngState = (rngState + 0x6d2b79f5) >>> 0;
      let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    let curTop = topCard;
    let curSuit = activeSuit;
    let curTurn = turn;
    let curDir = direction;
    let curPend = pendingDraw;
    let consecPass = 0;
    const discard = []; // recycled cards if stock empties

    for (let ply = 0; ply < maxPlies; ply++) {
      const h = hands[curTurn];
      const hLen = h.length;
      if (hLen === 0) break;

      if (curPend > 0) {
        let twoIdx = -1;
        if (stackTwos) {
          for (let i = 0; i < hLen; i++) if (faceOf(h[i]) === 1) { twoIdx = i; break; }
        }
        if (twoIdx !== -1) {
          const c = h[twoIdx];
          h.splice(twoIdx, 1);
          if (curTop >= 0) discard.push(curTop);
          curTop = c;
          curSuit = suitOf(c);
          consecPass = 0;
          if (h.length === 0) return evalTerminal(hands, curTurn, mySeat, false);
          curPend += 2;
          curTurn = nextSeat(curTurn, curDir, n);
        } else {
          for (let d = 0; d < curPend; d++) {
            if (stock.length === 0 && discard.length > 0) {
              while (discard.length) stock.push(discard.pop());
              for (let i = stock.length - 1; i > 0; i--) {
                const j = (rand() * (i + 1)) | 0;
                const tmp = stock[i]; stock[i] = stock[j]; stock[j] = tmp;
              }
            }
            if (stock.length === 0) break;
            h.push(stock.pop());
          }
          curPend = 0;
          consecPass = 0;
          curTurn = nextSeat(curTurn, curDir, n);
        }
        continue;
      }

      const topF = curTop >= 0 ? faceOf(curTop) : -1;
      // Pick best non-8 card (highest pts, tiebreak longest suit), else 8 if forced/urgent
      let bestIdx = -1;
      let bestVal = -999;
      let eightIdx = -1;
      let suitCnt0 = 0, suitCnt1 = 0, suitCnt2 = 0, suitCnt3 = 0;
      for (let i = 0; i < hLen; i++) {
        const cf = faceOf(h[i]);
        if (cf !== 7) {
          const cs = suitOf(h[i]);
          if (cs === 0) suitCnt0++; else if (cs === 1) suitCnt1++; else if (cs === 2) suitCnt2++; else suitCnt3++;
        }
      }
      const nextP = nextSeat(curTurn, curDir, n);
      const nextDanger = hands[nextP].length <= 2;

      for (let i = 0; i < hLen; i++) {
        const c = h[i];
        const cf = faceOf(c);
        const cs = suitOf(c);
        if (cf === 7) { eightIdx = i; continue; }
        if (cs === curSuit || cf === topF) {
          const scnt = cs === 0 ? suitCnt0 : cs === 1 ? suitCnt1 : cs === 2 ? suitCnt2 : suitCnt3;
          let v = cardPts(c) * 1.1 + scnt * 4;
          if (isAction && nextDanger) {
            if (cf === 1 || cf === 10 || (spadeQ5 && c === Core.SPADE_Q)) v += 24;
          }
          if (v > bestVal) { bestVal = v; bestIdx = i; }
        }
      }

      if (bestIdx === -1 && eightIdx !== -1) bestIdx = eightIdx;
      else if (bestIdx !== -1 && eightIdx !== -1 && hLen >= 2 && hands[nextP].length === 1 && bestVal < 22) {
        bestIdx = eightIdx;
      }

      if (bestIdx === -1) {
        if (stock.length === 0 && discard.length > 0) {
          while (discard.length) stock.push(discard.pop());
          for (let i = stock.length - 1; i > 0; i--) {
            const j = (rand() * (i + 1)) | 0;
            const tmp = stock[i]; stock[i] = stock[j]; stock[j] = tmp;
          }
        }
        if (stock.length === 0) {
          consecPass++;
          if (consecPass >= n) {
            let bestS = 0, bestPts = 9999;
            for (let s = 0; s < n; s++) {
              const p = Core.handPoints(hands[s]);
              if (p < bestPts) { bestPts = p; bestS = s; }
            }
            return evalTerminal(hands, bestS, mySeat, true);
          }
          curTurn = nextSeat(curTurn, curDir, n);
          continue;
        }
        const drawn = stock.pop();
        h.push(drawn);
        consecPass = 0;
        const df = faceOf(drawn);
        const ds = suitOf(drawn);
        if (df === 7 || ds === curSuit || df === topF) {
          h.pop();
          if (curTop >= 0) discard.push(curTop);
          curTop = drawn;
          if (df === 7) {
            let mS = 0, mC = suitCnt0;
            if (suitCnt1 > mC) { mS = 1; mC = suitCnt1; }
            if (suitCnt2 > mC) { mS = 2; mC = suitCnt2; }
            if (suitCnt3 > mC) { mS = 3; mC = suitCnt3; }
            curSuit = mS;
          } else {
            curSuit = ds;
          }
          if (h.length === 0) return evalTerminal(hands, curTurn, mySeat, false);
          const stepRes = advanceRolloutTurn(hands, stock, discard, curTurn, curDir, drawn, isAction, spadeQ5, n, rand);
          curTurn = stepRes.turn; curDir = stepRes.dir; curPend = stepRes.pend;
        } else {
          curTurn = nextSeat(curTurn, curDir, n);
        }
        continue;
      }

      const played = h[bestIdx];
      h.splice(bestIdx, 1);
      if (curTop >= 0) discard.push(curTop);
      curTop = played;
      const pf = faceOf(played);
      if (pf === 7) {
        let mS = 0, mC = suitCnt0;
        if (suitCnt1 > mC) { mS = 1; mC = suitCnt1; }
        if (suitCnt2 > mC) { mS = 2; mC = suitCnt2; }
        if (suitCnt3 > mC) { mS = 3; mC = suitCnt3; }
        curSuit = mS;
      } else {
        curSuit = suitOf(played);
      }
      consecPass = 0;
      if (h.length === 0) return evalTerminal(hands, curTurn, mySeat, false);
      const stepRes = advanceRolloutTurn(hands, stock, discard, curTurn, curDir, played, isAction, spadeQ5, n, rand);
      curTurn = stepRes.turn; curDir = stepRes.dir; curPend = stepRes.pend;
    }

    // Horizon evaluation: favor fewer cards & lower remaining points
    const myPts = Core.handPoints(hands[mySeat]);
    let oppAvgPts = 0, oppAvgCnt = 0;
    for (let s = 0; s < n; s++) {
      if (s !== mySeat) { oppAvgPts += Core.handPoints(hands[s]); oppAvgCnt += hands[s].length; }
    }
    oppAvgPts /= (n - 1);
    oppAvgCnt /= (n - 1);
    return (oppAvgPts - myPts) * 0.8 + (oppAvgCnt - hands[mySeat].length) * 14;
  }

  function advanceRolloutTurn(hands, stock, discard, seat, dir, card, isAction, spadeQ5, n, rand) {
    if (!isAction) return { turn: nextSeat(seat, dir, n), dir, pend: 0 };
    const f = faceOf(card);
    if (f === 1) return { turn: nextSeat(seat, dir, n), dir, pend: 2 };
    if (f === 10) {
      const skip = nextSeat(seat, dir, n);
      return { turn: nextSeat(skip, dir, n), dir, pend: 0 };
    }
    if (spadeQ5 && card === Core.SPADE_Q) {
      const v = nextSeat(seat, dir, n);
      for (let d = 0; d < 5; d++) {
        if (stock.length === 0 && discard.length > 0) {
          while (discard.length) stock.push(discard.pop());
          for (let i = stock.length - 1; i > 0; i--) {
            const j = (rand() * (i + 1)) | 0;
            const tmp = stock[i]; stock[i] = stock[j]; stock[j] = tmp;
          }
        }
        if (stock.length === 0) break;
        hands[v].push(stock.pop());
      }
      return { turn: nextSeat(v, dir, n), dir, pend: 0 };
    }
    if (f === 11) {
      const nd = -dir;
      if (n === 2) return { turn: seat, dir: nd, pend: 0 };
      return { turn: nextSeat(seat, nd, n), dir: nd, pend: 0 };
    }
    return { turn: nextSeat(seat, dir, n), dir, pend: 0 };
  }

  function evalTerminal(hands, winner, mySeat, stalemate) {
    const n = hands.length;
    const pts = new Array(n);
    let total = 0;
    for (let s = 0; s < n; s++) { pts[s] = Core.handPoints(hands[s]); total += pts[s]; }
    if (winner === mySeat) {
      const gain = stalemate ? Math.max(0, total - pts[mySeat] * n) : total;
      return 65 + gain * 1.15;
    }
    return -22 - pts[mySeat] * 0.95;
  }

  function applyCandidateToWorld(vis, world, seat, action) {
    const n = vis.playerCount;
    const hands = world.hands.map(h => h.slice());
    const stock = world.stock.slice();
    const isAction = vis.rules && vis.rules.mode === 'action';
    const spadeQ5 = isAction && vis.rules.spadeQ5;
    let curTop = vis.discardPile.length ? vis.discardPile[vis.discardPile.length - 1] : -1;
    let curSuit = vis.activeSuit;
    let curTurn = seat;
    let curDir = vis.direction;
    let curPend = vis.pendingDraw;

    if (action.type === 'chooseSuit') {
      return { hands, stock, curTop, curSuit: action.suit, curTurn, curDir, curPend, done: false };
    }
    if (action.type === 'play') {
      const idx = hands[seat].indexOf(action.card);
      if (idx !== -1) hands[seat].splice(idx, 1);
      curTop = action.card;
      curSuit = faceOf(action.card) === 7 ? action.chosenSuit : suitOf(action.card);
      if (hands[seat].length === 0) return { done: true, val: evalTerminal(hands, seat, seat, false) };
      if (curPend > 0 && faceOf(action.card) === 1) {
        return { hands, stock, curTop, curSuit, curTurn: nextSeat(seat, curDir, n), curDir, curPend: curPend + 2, done: false };
      }
      const rand = makeRng(world.rngSeed + 19);
      const step = advanceRolloutTurn(hands, stock, [], seat, curDir, action.card, isAction, spadeQ5, n, rand);
      return { hands, stock, curTop, curSuit, curTurn: step.turn, curDir: step.dir, curPend: step.pend, done: false };
    }
    if (action.type === 'draw') {
      const cnt = curPend > 0 ? curPend : 1;
      for (let d = 0; d < cnt && stock.length > 0; d++) hands[seat].push(stock.pop());
      return { hands, stock, curTop, curSuit, curTurn: nextSeat(seat, curDir, n), curDir, curPend: 0, done: false };
    }
    return { hands, stock, curTop, curSuit, curTurn: nextSeat(seat, curDir, n), curDir, curPend: 0, done: false };
  }

  function actionKey(a) {
    if (a.type === 'chooseSuit') return 'cs:' + a.suit;
    if (a.type === 'play') return a.chosenSuit != null ? ('pl:' + a.card + ':' + a.chosenSuit) : ('pl:' + a.card);
    return a.type;
  }

  function scoreAllCandidates(vis, level, opts) {
    const o = opts || {};
    const seat = vis.turn;
    const legal = Core.getLegalActions(vis, seat);
    if (legal.length === 0) return [];
    if (legal.length === 1) {
      return [{ action: legal[0], score: 0, heur: 0, crn: 0, reasonKey: 'reasonForced' }];
    }
    const belief = buildBelief(vis, seat);
    const scored = legal.map(a => ({
      action: a,
      heur: scoreActionHeuristic(vis, a, belief, level),
      crn: 0,
      score: 0,
      reasonKey: pickReasonKey(vis, a, belief)
    }));

    // Rollout worlds pre-sampled strictly OUTSIDE candidate loop (CRN!)
    const rolloutCount = o.rollouts != null ? o.rollouts
      : (level === 6 ? 120 : (level === 5 ? 56 : (level === 4 ? 16 : 0)));
    const budgetMs = o.budgetMs || (level === 6 ? 450 : 200);

    if (rolloutCount > 0 && scored.length > 1) {
      // Short-circuit instant winning play!
      const instantWin = scored.find(s => s.action.type === 'play' && belief.myHand.length === 1);
      if (instantWin) {
        instantWin.score = 10000;
        return scored.sort((a, b) => b.score - a.score);
      }

      const seed = (o.seed != null ? o.seed : hashPublicState(vis)) >>> 0;
      const worlds = sampleHiddenWorlds(vis, seat, belief, rolloutCount, seed);
      const tStart = Date.now();
      // Balanced CRN + heuristic weights eliminate small-sample variance while rewarding deep simulation
      const crnWeight = level === 6 ? 0.92 : (level === 5 ? 0.58 : 0.25);
      const heurWeight = level === 6 ? 0.95 : (level === 5 ? 1.0 : 1.0);

      for (let i = 0; i < scored.length; i++) {
        const cand = scored[i];
        let sum = 0, used = 0;
        for (let w = 0; w < worlds.length; w++) {
          if (w > 4 && (Date.now() - tStart) > budgetMs) break;
          const post = applyCandidateToWorld(vis, worlds[w], seat, cand.action);
          const v = post.done ? post.val : fastRolloutScore(
            post.hands, post.stock, post.curTop, post.curSuit,
            post.curTurn, post.curDir, post.curPend, vis.rules, seat, 36, worlds[w].rngSeed + w * 13
          );
          sum += v;
          used++;
        }
        cand.crn = used ? (sum / used) : 0;
        cand.score = cand.heur * heurWeight + cand.crn * crnWeight;
      }
    } else {
      for (let i = 0; i < scored.length; i++) scored[i].score = scored[i].heur;
    }

    scored.sort((a, b) => b.score - a.score || actionKey(a.action).localeCompare(actionKey(b.action)));
    return scored;
  }

  function pickReasonKey(vis, action, belief) {
    if (action.type === 'chooseSuit') return 'reasonBestSuit';
    if (action.type === 'draw') return vis.pendingDraw > 0 ? 'reasonTakePenalty' : 'reasonMustDraw';
    if (action.type === 'pass') return 'reasonPass';
    const card = action.card;
    const f = faceOf(card);
    if (belief.myHand.length === 1) return 'reasonWinNow';
    const next = nextSeat(belief.seat, vis.direction, belief.n);
    const outSuit = f === 7 ? action.chosenSuit : suitOf(card);
    if (vis.rules && vis.rules.mode === 'action') {
      if (f === 1 && vis.pendingDraw > 0) return 'reasonStack2';
      if (Core.isSpadeQAttack(card, vis.rules) && belief.handCounts[next] <= 2) return 'reasonAttackQ5';
      if (f === 10 && belief.handCounts[next] <= 2) return 'reasonBlockSkip';
      if (f === 1 && belief.handCounts[next] <= 2) return 'reasonAttackDraw2';
      if (f === 11) return 'reasonReverse';
    }
    if (f === 7) {
      if (belief.voidProb[next][outSuit] > 0.45) return 'reasonWildVoid';
      if (belief.myEights >= 2) return 'reasonDumpExtra8';
      return 'reasonWildControl';
    }
    if (belief.voidProb[next][outSuit] > 0.45) return 'reasonLockVoid';
    if (cardPts(card) >= 9) return 'reasonShedHigh';
    return 'reasonKeepChain';
  }

  function chooseAction(vis, level, opts) {
    const lvl = Math.max(1, Math.min(6, Number(level) || 4));
    const o = opts || {};
    const legal = Core.getLegalActions(vis, vis.turn);
    if (!legal.length) return null;
    if (legal.length === 1) return legal[0];

    // Level 1: Novice (74% random legal, 26% weak match)
    if (lvl === 1) {
      const rng = makeRng(o.seed != null ? o.seed : hashPublicState(vis));
      if (rng() < 0.74) return legal[(rng() * legal.length) | 0];
      const ranked = scoreAllCandidates(vis, 2, { rollouts: 0 });
      return ranked[Math.min(ranked.length - 1, (rng() * 3) | 0)].action;
    }

    // Level 2: Casual (greedy basic with 40% suboptimal noise)
    if (lvl === 2) {
      const rng = makeRng(o.seed != null ? o.seed : hashPublicState(vis));
      const ranked = scoreAllCandidates(vis, 2, { rollouts: 0 });
      if (rng() < 0.40 && ranked.length > 1) {
        return ranked[1 + ((rng() * Math.min(2, ranked.length - 1)) | 0)].action;
      }
      return ranked[0].action;
    }

    const ranked = scoreAllCandidates(vis, lvl, o);
    return ranked[0].action;
  }

  function evaluatePosition(vis, opts) {
    const o = opts || {};
    const opponentLevel = Math.max(1, Math.min(6, Number(o.opponentLevel) || 4));
    if (!vis || vis.phase === 'ended') {
      return { ranked: [], bestAction: null, recommendedSuit: null, insightKey: 'evalDone', opponentLevel };
    }
    const scored = scoreAllCandidates(vis, 6, { rollouts: o.rollouts != null ? o.rollouts : 28, budgetMs: o.budgetMs || 220 });
    if (!scored.length) {
      return { ranked: [], bestAction: null, recommendedSuit: null, insightKey: 'evalDone', opponentLevel };
    }
    const bestScore = scored[0].score;
    const baseEdge = (6 - opponentLevel) * 0.055; // Slight strength scaling by opponent level
    const belief = buildBelief(vis, vis.turn);
    const ranked = scored.slice(0, 6).map(item => {
      const gap = item.score - bestScore;
      // Convert relative score into clean probability without hiding blunders!
      const rawProb = 1 / (vis.playerCount) + (Math.tanh((item.crn || item.heur) / 55) * 0.42) + baseEdge;
      const winProb = Math.max(0.03, Math.min(0.98, rawProb + (gap < -20 ? Math.max(-0.35, gap * 0.008) : gap * 0.003)));
      return {
        action: item.action,
        score: Math.round(item.score * 10) / 10,
        winProb: Math.round(winProb * 1000) / 10,
        expectedNet: Math.round((item.crn || 0) * 10) / 10,
        reasonKey: item.reasonKey,
        isBest: item === scored[0]
      };
    });
    const best = scored[0].action;
    let recommendedSuit = null;
    if (best.type === 'chooseSuit') recommendedSuit = best.suit;
    else if (best.type === 'play' && faceOf(best.card) === 7) recommendedSuit = best.chosenSuit;

    return {
      ranked,
      bestAction: best,
      recommendedSuit,
      insightKey: scored[0].reasonKey,
      unseenEights: belief.unseenEights,
      opponentLevel
    };
  }

  const api = {
    buildBelief,
    scoreActionHeuristic,
    chooseAction,
    evaluatePosition
  };

  root.CrazyEightsAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
