// DPSシミュレーションの体勢の計測(utils/dpsSimPosture)と、本編の体勢の式(utils/bossPosture)の計測の口を固定する。
//  - 崩した回数・最初の崩しまで(演出明けから)・間隔・紫の秒・手段ごとの削り・回復・致命の一撃(崩しごと)が数えられる
//  - 計測の口は値を1bitも変えない / sim でない時は呼ばれない
import { describe, it, expect, afterEach } from 'vitest';
import type { Enemy } from '../types/game';
import { createDpsSimPostureMeter } from './dpsSimPosture';
import { __setDpsSimRunForTest, setDpsSimHooks, type DpsSimPostureEvent } from './dpsSimFlag';
import {
  applyBossPostureDamage, applyBrokenMeleeFatal, applyBrokenGunReward, tickBossPosture, bossPostureMax,
  BOSS_POSTURE_RECOVERY_DELAY_MS, BOSS_BREAK_REWARD_HP_RATIO,
} from './bossPosture';

afterEach(() => { __setDpsSimRunForTest(null); setDpsSimHooks({}); });

const thor = (over: Partial<Enemy> = {}): Enemy => ({ id: 'b1', type: 'thor', health: 10000, maxHealth: 10000, ...over } as unknown as Enemy);

describe('体勢の計測(純関数)', () => {
  it('崩し回数・最初の崩し(演出明けから)・間隔・紫の秒・手段ごと・回復を数える', () => {
    const m = createDpsSimPostureMeter();
    const obs = (t: number, stopped: boolean, broken: boolean) => m.observe({ gameTime: t, timeStopped: stopped, enemies: [{ id: 'b1', type: 'thor', boss: true, broken, max: 120 }] });
    obs(0, true, false); // 登場の演出中
    obs(2000, false, false); // 演出明け=起点
    const dmg = (t: number, label: string, impact: string, before: number, after: number, triggered = false) =>
      m.noteDamage({ enemyId: 'b1', enemyType: 'thor', impact, label, before, after, max: 120, triggered, blocked: null, gameTime: t });
    dmg(3000, 'counter@a[-]', 'counter', 120, 96);
    dmg(4000, 'melee@b[katana]', 'melee', 96, 0, true); // 1回目の崩し(演出明けから2秒)
    m.noteDamage({ enemyId: 'b1', enemyType: 'thor', impact: 'melee', label: 'melee@b[katana]', before: 0, after: 0, max: 120, triggered: false, blocked: 'broken', gameTime: 4500 });
    obs(5000, false, true); obs(7000, false, true); obs(9000, false, false); // 紫の間 =1+2+2秒(観測の刻みで数える)
    m.noteReward('b1', 'fatal', 500, 2500, 10000);
    m.noteFatalHit('b1', 3000, 2900);
    m.noteRecover('b1', 30);
    dmg(12000, 'counter@a[-]', 'counter', 120, 0, true); // 2回目(演出明けから10秒)
    m.noteReward('b1', 'gun', 100, 400, 10000);
    const s = m.summary();
    expect(s.bosses).toHaveLength(1);
    const b = s.bosses[0];
    expect(b.breaks).toBe(2);
    expect(b.firstBreakS).toBe(2);
    expect(b.breakIntervalsS).toEqual([8]);
    expect(b.purpleS).toBe(5);
    expect(b.chipTotal).toBe(24 + 96 + 120);
    expect(b.byImpact.counter).toEqual({ amount: 144, n: 2 });
    expect(b.bySource['melee@b[katana]'].amount).toBe(96);
    expect(b.blocked.broken).toBe(1);
    expect(b.recovered).toBe(30);
    expect(b.breakRows[0].fatal).toEqual({ base: 500, reward: 2500, total: 3000, maxHpFrac: 0.3, hitAmount: 3000, hitReal: 2900 });
    expect(b.breakRows[1].fatal).toBeNull();
    expect(b.breakRows[1].gunReward).toEqual({ n: 1, bonus: 400 });
  });
  it('ボス以外の崩しは参考の数だけ', () => {
    const m = createDpsSimPostureMeter();
    m.noteDamage({ enemyId: 'p1', enemyType: 'pumpkin', impact: 'counter', label: 'x', before: 10, after: 0, max: 60, triggered: true, blocked: null, gameTime: 1 });
    expect(m.summary()).toEqual({ bosses: [], nonBossBreaks: 1 });
  });
});

describe('本編の体勢の式の計測の口', () => {
  it('sim でない時は呼ばれず、sim の時は呼ばれても値は同じ', () => {
    const evs: DpsSimPostureEvent[] = [];
    const rewards: { kind: string; base: number; reward: number }[] = [];
    setDpsSimHooks({ onPosture: e => evs.push(e), onPostureReward: e => rewards.push(e) });
    __setDpsSimRunForTest(false);
    const C20 = { pct: 20, family: 'counter' as const, src: 'counter:test' };
    const A10 = { pct: 10, family: 'attack' as const, src: 'katana-issen' };
    const off = applyBossPostureDamage(thor(), C20, 1000);
    expect(evs).toHaveLength(0);
    __setDpsSimRunForTest(true);
    const on = applyBossPostureDamage(thor(), C20, 1000);
    expect(on).toEqual(off);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ impact: 'counter:test', pct: 20, before: bossPostureMax(thor()), triggered: false, blocked: null });
    // 削りのCD(攻撃の削りだけ)で弾かれた時も、理由つきで知らせる(値は null のまま)。
    expect(applyBossPostureDamage(thor({ bossPostureChipCdAt: 900 }), A10, 1000)).toBeNull();
    expect(evs[1].blocked).toBe('cd');
    // 崩れる削り。
    const broke = applyBossPostureDamage(thor({ bossPosture: 1 }), A10, 1000);
    expect(broke?.triggered).toBe(true);
    expect(evs[2].triggered).toBe(true);
    // 紫の間の致命の一撃: 知らせた2つの項の合計=返す値。
    const purple = thor({ ...broke!.patch });
    const fatal = applyBrokenMeleeFatal(purple, 100, 1500);
    expect(rewards[0]).toMatchObject({ kind: 'fatal', base: 500, reward: 10000 * BOSS_BREAK_REWARD_HP_RATIO });
    expect(fatal?.damage).toBe(rewards[0].base + rewards[0].reward);
    const gun = applyBrokenGunReward(purple, 100, 1500);
    expect(rewards[1]).toMatchObject({ kind: 'gun', base: 100, reward: 400 });
    expect(gun?.damage).toBe(500);
  });
  it('回復で戻った量を知らせる(値は同じ)', () => {
    const got: number[] = [];
    __setDpsSimRunForTest(true);
    setDpsSimHooks({ onPostureRecover: (_id, a) => got.push(a) });
    const e = thor({ bossPosture: 60, bossPostureLastDamageAt: 0 });
    const p = tickBossPosture(e, BOSS_POSTURE_RECOVERY_DELAY_MS + 1, 1);
    expect(p?.bossPosture).toBeGreaterThan(60);
    expect(got).toEqual([(p!.bossPosture as number) - 60]);
  });
});
