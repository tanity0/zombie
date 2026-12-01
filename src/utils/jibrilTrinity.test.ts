// ジブリルの三位の槍(2026-11-30 社長指示「三体に分身(2体絵だけの偽物、90%不透明)三角形に配置され、対角線へ同時にランスを1本ずつ」
// +「分身時は一瞬消えてランダム出現」)を、ストアと tick を実際に回して確かめる。
//  ① 消えている間は本体に何も当たらない・現れた瞬間に本体の頂点へ立って当たりが戻る
//  ② 偽物は敵の一覧に居ない(当たり判定・被弾判定・体勢・HP を持たない)
//  ③ 3本は同じフレームに出る・3本とも中心(消え始めのプレイヤーの位置)を通る・持ち主は全部本体
//  ④ 3本を弾くと、偽物が投げた分も本体の体勢へ届く(同じフレームの3本は既存どおり重み最大の1件=社長に確認中)
//  ⑤ 途中でカウンターされて止まっても、居ない旗が下りて偽物が消える
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  runAngelBossTick, createAngelBossState, NOOP_ANGEL_SFX, requestAngelMovePlay, clearAngelPlayback,
} from './angelBossTick';
import { useGameStore } from '../store/gameStore';
import { spawnEnemyAt, isUntouchable } from './enemyUtils';
import { bossPostureMax } from './bossPosture';
import { counterMoveRowOf, COUNTER_PCT_PER_WEIGHT } from './postureChip';
import { ANGEL_JIBRIL_TUNING as JB_T } from './angelScript';
import { trinityPhasedWindow, trinityBodyPose } from './jibrilScript';
import type { Enemy } from '../types/game';

let now = 5_000_000;

const setup = () => {
  useGameStore.getState().resetGame('assault');
  const e = spawnEnemyAt('jibril', 0, -200, 0);
  e.id = 'jb'; e.fromEvent = true; e.dormant = false; e.fixed = false;
  e.bossState = 'chase'; e.bossPhase = 1;
  e.bossNextActionAt = Number.MAX_SAFE_INTEGER; // 自発の抽選を止める(▸で強制発動だけを見る)
  e.homeX = 0; e.homeY = 0;
  e.health = 99999; e.maxHealth = 99999;
  useGameStore.setState(s => ({
    enemies: [e], projectiles: [], pumpkinBlasts: [], bossFires: [], acrasielSpears: [],
    player: { ...s.player, x: -s.player.width / 2, y: -s.player.height / 2, health: 9999, maxHealth: 9999, counterCooldownEnd: 0 },
  }));
  const st = createAngelBossState();
  let gt = 0;
  const step = (ms = 1000 / 60): void => {
    gt += ms; now += ms;
    useGameStore.setState({ gameTime: gt });
    runAngelBossTick(st, gt, ms / 1000, 1, NOOP_ANGEL_SFX, () => {});
  };
  const jb = (): Enemy => useGameStore.getState().enemies.find(x => x.id === 'jb')!;
  return { step, jb, t: () => gt };
};

beforeEach(() => {
  now = 5_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  clearAngelPlayback();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('三位の槍(ストアを回す)', () => {
  it('消える→居ない間は当たらない→本体の頂点に現れて当たりが戻る・偽物は敵の一覧に居ない', () => {
    const g = setup();
    g.step();
    requestAngelMovePlay('jb-trinity', { solo: false, loop: false });
    g.step();
    const j0 = g.jb();
    expect(j0.bossState).toBe('trinity-windup');
    const tr = j0.jibrilTrinity!;
    expect(tr.verts).toHaveLength(3);
    expect(tr.bodyIdx).toBeGreaterThanOrEqual(0); expect(tr.bodyIdx).toBeLessThanOrEqual(2);
    // 中心=消え始めのヘイト対象(この盤面ではプレイヤー)の位置
    expect(tr.cx).toBeCloseTo(0, 6); expect(tr.cy).toBeCloseTo(0, 6);
    // ① 消え始めの直後(絵がまだ濃い)は当たる=「見えているのに当たらない」を作らない。
    const win = trinityPhasedWindow(tr, JB_T.trinity);
    expect(win.from).toBeGreaterThan(tr.startAt); expect(win.from).toBeLessThan(tr.hideAt);
    expect(win.to).toBeGreaterThan(tr.appearAt); expect(win.to).toBeLessThan(tr.shownAt);
    expect(isUntouchable(j0)).toBe(false);
    // 絵の濃さが0.5を切ったら当たらない(照準・弾・近接・爆風の共通の口)。撃っても HP は減らない。
    while (g.t() < win.from) g.step();
    const jh = g.jb();
    expect(trinityBodyPose(tr, g.t(), JB_T.trinity).alpha).toBeLessThanOrEqual(0.5);
    expect(isUntouchable(jh)).toBe(true);
    const hp0 = jh.health;
    useGameStore.getState().damageEnemy('jb', 500);
    expect(g.jb().health).toBe(hp0);
    // ② 偽物は敵の一覧に居ない
    expect(useGameStore.getState().enemies).toHaveLength(1);
    // 現れ始めても、絵の濃さが0.5を超えるまでは当たらない(見えないのに当たる、を作らない)。
    while (g.t() < tr.appearAt + 1) g.step();
    expect(trinityBodyPose(tr, g.t(), JB_T.trinity).alpha).toBeLessThan(0.5);
    expect(isUntouchable(g.jb())).toBe(true);
    while (g.t() < win.to) g.step();
    const j1 = g.jb();
    expect(trinityBodyPose(tr, g.t(), JB_T.trinity).alpha).toBeGreaterThanOrEqual(0.5);
    expect(isUntouchable(j1)).toBe(false);
    const bv = tr.verts[tr.bodyIdx];
    expect(j1.x + j1.width / 2).toBeCloseTo(bv.x, 0);
    expect(j1.y + j1.height / 2).toBeCloseTo(bv.y, 0);
    useGameStore.getState().damageEnemy('jb', 500);
    expect(g.jb().health).toBeLessThan(hp0);
    // 偽物の頂点に本体の当たりの箱は無い(偽物は絵だけ)
    expect(useGameStore.getState().enemies).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      if (i === tr.bodyIdx) continue;
      const v = tr.verts[i];
      const inside = v.x >= j1.x && v.x <= j1.x + j1.width && v.y >= j1.y && v.y <= j1.y + j1.height;
      expect(inside).toBe(false);
    }
  });

  it('3本は同じフレームに出る・3本とも中心を通る・持ち主は全部本体・技のキーは既存のランス', () => {
    const g = setup();
    g.step();
    requestAngelMovePlay('jb-trinity', { solo: false, loop: false });
    g.step();
    const tr = g.jb().jibrilTrinity!;
    while (g.t() < tr.fireAt - 20) g.step();
    expect(useGameStore.getState().pumpkinBlasts).toHaveLength(0); // 撃つ前は1本も無い
    let firedFrame = -1;
    for (let i = 0; i < 10 && firedFrame < 0; i++) {
      g.step();
      if (useGameStore.getState().pumpkinBlasts.length > 0) firedFrame = i;
    }
    const bl = useGameStore.getState().pumpkinBlasts;
    expect(bl).toHaveLength(3); // 同じフレームに3本
    expect(g.t()).toBeGreaterThanOrEqual(tr.fireAt);
    expect(g.t() - tr.fireAt).toBeLessThan(1000 / 60 + 1e-6); // 撃つ時刻の最初のフレーム
    expect(g.jb().bossState).toBe('trinity-recover');
    for (const b of bl) {
      expect(b.enemyId).toBe('jb');
      expect(b.postureKey).toBe('jibril-lance');
      expect(b.capsule!.halfWidth).toBe(JB_T.lance.halfWidth);
      const c = b.capsule!;
      const dx = c.tx - c.fx, dy = c.ty - c.fy, L = Math.hypot(dx, dy);
      expect(Math.abs((tr.cx - c.fx) * dy - (tr.cy - c.fy) * dx) / L).toBeLessThan(1e-6);
    }
  });

  it('3本を弾くと、偽物が投げた分も本体の体勢へ届く(同じフレームは既存どおり1件ぶん)', async () => {
    const { applyPumpkinBlastDamage, NOOP_COMBAT_EFFECTS } = await import('./combatTick');
    const g = setup();
    g.step();
    requestAngelMovePlay('jb-trinity', { solo: false, loop: false });
    g.step();
    const tr = g.jb().jibrilTrinity!;
    while (useGameStore.getState().pumpkinBlasts.length === 0 && g.t() < tr.fireAt + 100) g.step();
    expect(useGameStore.getState().pumpkinBlasts).toHaveLength(3);
    const max = bossPostureMax(g.jb());
    const before = g.jb().bossPosture ?? max;
    useGameStore.setState(st => ({ player: { ...st.player, counterWindowStart: now - 10, counterWindowEnd: now + 300 } }));
    applyPumpkinBlastDamage(NOOP_COMBAT_EFFECTS, { thorOrbitDist: 300, thorCounterLeapMs: 500 });
    const after = g.jb().bossPosture ?? max;
    const pct = Math.round(((before - after) / max) * 1000) / 10;
    expect(pct).toBe(counterMoveRowOf('jibril-lance')!.weight * COUNTER_PCT_PER_WEIGHT);
  });

  it('途中で本体がカウンターされて止まっても、居ない旗が下りて偽物は消えていく(記録は消え切ったら無くなる)', () => {
    const g = setup();
    g.step();
    requestAngelMovePlay('jb-trinity', { solo: false, loop: false });
    g.step();
    const tr = g.jb().jibrilTrinity!;
    while (g.t() < tr.shownAt + 50) g.step();
    useGameStore.setState(st => ({ enemies: st.enemies.map(e => e.id === 'jb' ? { ...e, bossMoveCutPending: true } : e) }));
    g.step(); // 中断(追跡へ)
    g.step(); // 後始末
    const j = g.jb();
    expect(j.bossState).toBe('chase');
    expect(isUntouchable(j)).toBe(false);
    expect(j.jibrilTrinity?.fadeOutAt).toBeDefined();
    for (let i = 0; i < 60; i++) g.step();
    expect(g.jb().jibrilTrinity).toBeUndefined();
  });

  it('消えている最中に崩れて(紫)止まっても、居ない旗が下りる', () => {
    const g = setup();
    g.step();
    requestAngelMovePlay('jb-trinity', { solo: false, loop: false });
    g.step();
    const tr = g.jb().jibrilTrinity!;
    while (g.t() < trinityPhasedWindow(tr, JB_T.trinity).from) g.step();
    expect(isUntouchable(g.jb())).toBe(true);
    useGameStore.setState(st => ({ enemies: st.enemies.map(e => e.id === 'jb' ? { ...e, bossFullStunUntil: g.t() + 3000 } : e) }));
    g.step();
    expect(g.jb().bossState).toBe('chase');
    expect(isUntouchable(g.jb())).toBe(false);
  });

  it('CD は 14 秒(技を始めた瞬間から数える)', () => {
    const g = setup();
    g.step();
    requestAngelMovePlay('jb-trinity', { solo: false, loop: false });
    g.step();
    expect(g.jb().jTrinityReadyAt).toBeCloseTo(g.t() + JB_T.trinity.cdMs, 0);
  });
});

describe('三位の槍の赤い帯: 薄い下地を付けない(頂点→中心も縁→中心と同じ流星だけ)', () => {
  it('drawJibrilTrinityLances は帯に窓の濃さの下限(winFloor)を渡さない', () => {
    const src = Object.values(import.meta.glob('../pixi/pixiScene.ts', { eager: true, import: 'default', query: '?raw' }) as Record<string, string>)[0] ?? '';
    const i = src.indexOf('private drawJibrilTrinityLances(');
    expect(i).toBeGreaterThan(0);
    const body = src.slice(i, src.indexOf('\n  }\n', i));
    const calls = body.match(/this\.drawAngelZoneCapsule\([^;]*\);/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const c of calls) expect(c, c).toMatch(/, style\);$/);
  });
});
