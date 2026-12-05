import { describe, it, expect } from 'vitest';
import {
  newMovePreRoll, newMoveForced, newMoveHistory, NEW_MOVE_PRE_ROLL_CHANCE, NEW_MOVE_FORCE_AFTER_MS, type NewMoveHistory,
} from './newMovePreRoll';
import { pickSkadiMove, type SkadiMove } from './skadiScript';
import { idolPickString, IDOL_MOVES_ALL, type IdolMove } from './idolScript';
import { pickJormungandMove, type JormungandMove } from './jormungandScript';
import { pickUriMove } from './uriScript';
import { pickSurielMove } from './surielScript';
import { pickMiguelMoveWithRain } from './miguelScript';
import { pickJibrilMove } from './jibrilScript';

/** 決まった種から引く乱数(mulberry32)。 */
const seeded = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

describe('newMovePreRoll(新技の先振り)', () => {
  it('値は定数(50%・18秒)', () => {
    expect(NEW_MOVE_PRE_ROLL_CHANCE).toBe(0.5);
    expect(NEW_MOVE_FORCE_AFTER_MS).toBe(18000);
  });
  it('出せない時は振らない(乱数も引かない)', () => {
    let calls = 0;
    const rand = () => { calls++; return 0; };
    expect(newMovePreRoll({ ready: false, lastWasSame: false, sinceLastUseMs: 1e9, rand })).toBe(false);
    expect(calls).toBe(0);
  });
  it('50%: 乱数が確率を下回れば選ぶ', () => {
    expect(newMovePreRoll({ ready: true, lastWasSame: false, sinceLastUseMs: 0, rand: () => 0.49 })).toBe(true);
    expect(newMovePreRoll({ ready: true, lastWasSame: false, sinceLastUseMs: 0, rand: () => 0.5 })).toBe(false);
    const rand = seeded(7);
    let hit = 0;
    for (let i = 0; i < 10000; i++) if (newMovePreRoll({ ready: true, lastWasSame: false, sinceLastUseMs: 0, rand })) hit++;
    expect(hit / 10000).toBeGreaterThan(0.48);
    expect(hit / 10000).toBeLessThan(0.52);
  });
  it('連発しない: 直前が同じ新技なら先に振らない', () => {
    expect(newMovePreRoll({ ready: true, lastWasSame: true, sinceLastUseMs: 5000, rand: () => 0 })).toBe(false);
  });
  it('18秒出ていなければ必ず選ぶ(乱数に関係なく)', () => {
    expect(newMovePreRoll({ ready: true, lastWasSame: false, sinceLastUseMs: NEW_MOVE_FORCE_AFTER_MS, rand: () => 0.99 })).toBe(true);
    expect(newMovePreRoll({ ready: true, lastWasSame: false, sinceLastUseMs: NEW_MOVE_FORCE_AFTER_MS - 1, rand: () => 0.99 })).toBe(false);
    expect(newMoveForced(true, NEW_MOVE_FORCE_AFTER_MS)).toBe(true);
    expect(newMoveForced(false, 1e9)).toBe(false); // 出せない時は必ずでも出さない
  });
  it('数え始め: 未設定=今から / 出せない段の間は今に張り付く / 出せる段なら据え置き', () => {
    expect(newMoveHistory(undefined, undefined, true, 5000)).toEqual({ sinceAt: 5000, history: { lastWasSame: false, sinceLastUseMs: 0 } });
    expect(newMoveHistory(1000, true, false, 30000)).toEqual({ sinceAt: 30000, history: { lastWasSame: true, sinceLastUseMs: 0 } });
    expect(newMoveHistory(1000, false, true, 30000)).toEqual({ sinceAt: 1000, history: { lastWasSame: false, sinceLastUseMs: 29000 } });
  });
});

// ==== 7体: 出せる状態で1000回 → 新技が選ばれる割合が45〜55%(直前が同じ技でない時) ====================
const N = 1000;
const H: NewMoveHistory = { lastWasSame: false, sinceLastUseMs: 0 };
const rate = (pickIsNew: (rand: () => number) => boolean, seed = 12345): number => {
  const rand = seeded(seed);
  let n = 0;
  for (let i = 0; i < N; i++) if (pickIsNew(rand)) n++;
  return n / N;
};
const skadiReady = (): Record<SkadiMove, boolean> =>
  ({ ice: true, blade: true, dash: true, burst: true, radial: true, cage: true, lattice: true, volley: true });
const idolReady = (): Record<IdolMove, boolean> =>
  Object.fromEntries(IDOL_MOVES_ALL.map(m => [m, true])) as Record<IdolMove, boolean>;
const jormReady = (): Record<JormungandMove, boolean> => ({
  radial: true, burst: true, dash: true, coil: true, slam2: true, slam3: true, wave: false, rain: false, slam1: true, freeze: false, burrow: true,
});

const CASES: { name: string; isNew: (rand: () => number, h: NewMoveHistory) => boolean }[] = [
  { name: 'スカジ 氷の連射', isNew: (r, h) => pickSkadiMove(450, 2, skadiReady(), r, h) === 'volley' },
  { name: '偶像 飛び込み', isNew: (r, h) => idolPickString('mid', 2, idolReady(), true, r, h)?.[0] === 'leap' },
  { name: 'ヨルムンガンド 潜行', isNew: (r, h) => pickJormungandMove(450, 2, jormReady(), r, h) === 'burrow' },
  { name: 'ウリ 炎輪', isNew: (r, h) => pickUriMove(450, r, { fireRingReady: true, history: h }) === 'firering' },
  { name: 'スリエル 四重の金環', isNew: (r, h) => pickSurielMove(450, false, r, true, h) === 'quadring' },
  { name: 'ミゲル 剣雨十字', isNew: (r, h) => pickMiguelMoveWithRain(200, true, true, r, h) === 'swordrain' },
  { name: 'ジブリール 三位の槍', isNew: (r, h) => pickJibrilMove(1, 400, false, r, true, h) === 'trinity' },
];

describe('7体の新技: 出せる状態で抽選1000回', () => {
  for (const c of CASES) {
    it(`${c.name}: 45〜55%`, () => {
      const p = rate(r => c.isNew(r, H));
      expect(p).toBeGreaterThanOrEqual(0.45);
      expect(p).toBeLessThanOrEqual(0.55);
    });
    it(`${c.name}: 直前が同じ技なら0% / 18秒出ていなければ100%`, () => {
      expect(rate(r => c.isNew(r, { lastWasSame: true, sinceLastUseMs: 1000 }))).toBe(0);
      expect(rate(r => c.isNew(r, { lastWasSame: false, sinceLastUseMs: NEW_MOVE_FORCE_AFTER_MS }))).toBe(1);
    });
  }
});
