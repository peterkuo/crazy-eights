// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 mutants, demands 100% KILLED)
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const MUTANTS = [
  { id: 'M01', desc: 'Wild 8 point value corrupted from 50 to 10', find: 'if (f === RANK_EIGHT) return 50;', repl: 'if (f === RANK_EIGHT) return 10;' },
  { id: 'M02', desc: 'Ace point value corrupted from 1 to 11', find: 'if (f === RANK_ACE) return 1;', repl: 'if (f === RANK_ACE) return 11;' },
  { id: 'M03', desc: 'isCardPlayable ignores wild 8', find: 'if (f === RANK_EIGHT) return true;\n    const top = topDiscard(state);', repl: 'if (f === RANK_EIGHT) return false;\n    const top = topDiscard(state);' },
  { id: 'M04', desc: 'isCardPlayable ignores matching rank', find: 'return suitOf(card) === state.activeSuit || f === faceOf(top);', repl: 'return suitOf(card) === state.activeSuit;' },
  { id: 'M05', desc: 'stackTwos check bypassed when disabled', find: 'return state.rules.mode === \'action\' && state.rules.stackTwos && f === RANK_TWO;', repl: 'return state.rules.mode === \'action\' && f === RANK_TWO;' },
  { id: 'M06', desc: 'Action 2 forgets to increment pendingDraw', find: 'next.pendingDraw += 2;', repl: 'next.pendingDraw += 0;' },
  { id: 'M07', desc: 'Action J forgets to skip next seat', find: 'skippedSeat = nextSeat(seat, next.direction, n);\n          nextTurn = nextSeat(skippedSeat, next.direction, n);', repl: 'skippedSeat = null;\n          nextTurn = nextSeat(seat, next.direction, n);' },
  { id: 'M08', desc: 'Action Q forgets to reverse direction', find: 'next.direction = -next.direction;', repl: 'next.direction = next.direction;' },
  { id: 'M09', desc: '2P Action Q fails to bounce back to self', find: 'if (n === 2) {\n            skippedSeat = nextSeat(seat, next.direction, n);\n            nextTurn = seat;', repl: 'if (n === 2) {\n            skippedSeat = null;\n            nextTurn = nextSeat(seat, next.direction, n);' },
  { id: 'M10', desc: 'Spade Q5 draws 2 instead of 5', find: 'const got = drawCardsIntoHand(next, penaltyVictim, 5);', repl: 'const got = drawCardsIntoHand(next, penaltyVictim, 2);' },
  { id: 'M11', desc: 'Stalemate scoring ignores winner hand subtraction', find: 'roundPoints += Math.max(0, ptsBySeat[s] - ptsBySeat[winner]);', repl: 'roundPoints += ptsBySeat[s];' },
  { id: 'M12', desc: 'makeVisibleState leaks opponent hand', find: 'hands.push(new Array(state.hands[s].length).fill(-1));', repl: 'hands.push(state.hands[s].slice());' }
];

const origCore = readFileSync(join(root, 'crazy8-core.js'), 'utf8').replaceAll('\r\n', '\n');
let killed = 0;
const survived = [];

const dir = mkdtempSync(join(tmpdir(), 'c8s-mut-'));
try {
  copyFileSync(join(root, 'poker-cards.js'), join(dir, 'poker-cards.js'));
  copyFileSync(join(root, 'crazy8-ai.js'), join(dir, 'crazy8-ai.js'));
  copyFileSync(join(root, 'tools', 'test-differential.mjs'), join(dir, 'test-differential.mjs'));
  copyFileSync(join(root, 'tools', 'test-properties.mjs'), join(dir, 'test-properties.mjs'));
  for (const tf of ['test-differential.mjs', 'test-properties.mjs']) {
    const t = readFileSync(join(dir, tf), 'utf8')
      .replaceAll('../crazy8-core.js', './crazy8-core.js')
      .replaceAll('../crazy8-ai.js', './crazy8-ai.js');
    writeFileSync(join(dir, tf), t);
  }

  for (const m of MUTANTS) {
    assert.ok(origCore.includes(m.find), `Mutant anchor missing for ${m.id}: ${m.desc}`);
    writeFileSync(join(dir, 'crazy8-core.js'), origCore.replace(m.find, m.repl));
    let dead = false;
    for (const testScript of ['test-differential.mjs', 'test-properties.mjs']) {
      try {
        execFileSync(process.execPath, [join(dir, testScript)], { stdio: 'pipe', timeout: 25000 });
      } catch {
        dead = true;
        break;
      }
    }
    if (dead) killed++;
    else survived.push(`${m.id}: ${m.desc}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`PASS mutation: ${killed}/${MUTANTS.length} KILLED (${survived.length} survived)`);
if (survived.length > 0) {
  console.error('SURVIVED:', survived.join('; '));
  process.exit(1);
}
