// 湖の主を裏ボスの区分にさらに揃える(社長承認2026-12-02): 本体・触手の足元の壁、触手を近接で叩いて浮上、クリティカル中は潜らない、
// 泳ぐ波の起点、体勢値・体力の固定値、対策室・ボスメーカーの枠。
import { describe, it, expect, beforeEach } from 'vitest';
import {
  createLakeLordFields, lakeTween, lakeLordBodyWallOn, lakeLordTentWallOn, lakeLordTentFootBox, LAKE_LORD_WALL_SURF_MIN,
  LAKE_LORD_TENT_CUT_DX, LAKE_LORD_TENT_ROOT_U, LAKE_LORD_TENT_CUT_U, LAKE_LORD_TENT_FRAME_W, LAKE_LORD_TENT_PX, LAKE_LORD_HIT_W, LAKE_LORD_HIT_H,
  LAKE_LORD_TENT_HIT_W, LAKE_LORD_TENT_HIT_H,
  createLakeTentMelee, stepLakeTentMelee, resetLakeTentMeleeCount, LAKE_LORD_TENT_MELEE_SURFACE_HITS, LAKE_LORD_TENT_MELEE_IMMUNE_MS, LAKE_LORD_TENT_MELEE_COUNT_CD_MS,
  noteLakeLordTentacleMeleeHits, takeLakeLordTentacleMeleeHits, setLakeLordTentacleHitId,
  lakeLordHoldSurface, lakeSwimWaveOriginX, LAKE_LORD_POSTURE,
  type LakeLordFields, type LakeLordPhase,
} from './lakeLordScript';
import { LAKE_RADIUS_X } from './lakeRare';
import { biteWallRect } from './enemyBite';
import { isEnemyInCritState } from './postureChip';
import { resolveAabb } from '../world/obstacles';
import { spawnEnemyAt } from './enemyUtils';
import { playerEnemyBodyBlockers, PLAYER_HITBOX } from '../store/gameStore';
import { bossPostureMax } from './bossPosture';
import { HIDDEN_BOSS_HEALTH } from '../config/bossHealth';
import { PRACTICE_SLOTS, practiceBossHealth } from './bossPractice';
import { BOSS_MAKER_BOSSES, bossMakerStageFor } from './bossTest';
import { DPS_SIM_BOSSES } from './dpsSim';
import type { Enemy } from '../types/game';

const LAKE = { cx: 0, cy: 0, r: LAKE_RADIUS_X };
const seq = (vals: number[]) => { let i = 0; return () => vals[i++ % vals.length]; };
const fields = (p: Partial<LakeLordFields>): LakeLordFields => ({ ...createLakeLordFields(LAKE, 0, seq([0.3, 0.6])), ...p });
const up = (phase: LakeLordPhase, p: Partial<LakeLordFields> = {}): LakeLordFields => fields({ phase, surf: lakeTween(1, 1, 0, 0), ...p });
const lord = (ll: LakeLordFields, x = 1000, y = 1000, w = LAKE_LORD_HIT_W, h = LAKE_LORD_HIT_H): Enemy =>
  ({ ...spawnEnemyAt('lake-lord', x, y, 0), x, y, width: w, height: h, lakeLord: ll });
const PLAYER = { width: PLAYER_HITBOX, height: PLAYER_HITBOX }; // プレイヤーの箱(28×28)
type R = { x: number; y: number; width: number; height: number };
const overlaps = (a: R, b: R): boolean =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0;
/** 立ち止まったプレイヤーに、移動の解決(毎フレーム resolveAabb を通す)を n フレーム掛けたら壁の外へ出るか。 */
const escapesWithin = (p: R, wall: R, n: number): boolean => {
  let q = p;
  for (let i = 0; i < n; i++) { if (!overlaps(q, wall)) return true; q = { ...q, ...resolveAabb(q, [wall]) }; }
  return !overlaps(q, wall);
};

describe('本体の足元の壁(社長「まだ壁判定がない」)', () => {
  it('水上に出切っている段だけ出す', () => {
    for (const ph of ['stand', 'stun', 'jet', 'rise', 'sink'] as const) expect(lakeLordBodyWallOn(up(ph), 100)).toBe(true);
    for (const ph of ['sub', 'mael', 'shot', 'upper'] as const) expect(lakeLordBodyWallOn(up(ph), 100)).toBe(false);
  });
  it('浮上・潜水の途中で体が水面下にある間は出さない', () => {
    const rising = up('rise', { surf: lakeTween(0, 1, 0, 1000) });
    expect(lakeLordBodyWallOn(rising, 100)).toBe(false);
    expect(lakeLordBodyWallOn(rising, 1000)).toBe(true);
    const sinking = up('sink', { surf: lakeTween(1, 0, 0, 1000) });
    expect(lakeLordBodyWallOn(sinking, 0)).toBe(true);
    expect(lakeLordBodyWallOn(sinking, 900)).toBe(false);
    expect(LAKE_LORD_WALL_SURF_MIN).toBeGreaterThan(0.5);
  });
  it('体をぶつける技の間は外す: 突進の走り(溜めの間は出す)・突き上げの飛び出し', () => {
    expect(lakeLordBodyWallOn(up('dash', { segRunAt: undefined }), 100)).toBe(true);
    expect(lakeLordBodyWallOn(up('dash', { segRunAt: 50 }), 100)).toBe(false);
    expect(lakeLordBodyWallOn(up('uprise'), 100)).toBe(false);
  });
  it('壁=ほかの裏ボスと同じ biteWallRect を生の帯に当てた箱(store の塞ぐ箱に入る)', () => {
    const e = lord(up('stand'));
    const b = playerEnemyBodyBlockers([e], 100, 1000, 1000);
    expect(b).toEqual([biteWallRect(e)]);
    expect(b[0].width).toBeCloseTo(LAKE_LORD_HIT_W * 0.66, 5);
    expect(b[0].y + b[0].height).toBe(e.y + e.height); // 足元が帯の下端
    for (const r of playerEnemyBodyBlockers([lord(up('sub'))], 100, 1000, 1000)) expect(r.width).toBeLessThan(LAKE_LORD_HIT_W * 0.5); // 潜行中は本体の壁は無い(触手だけ)
  });
  it('浮上がプレイヤーに重なっても閉じ込めない(重なった所から1回の解決で外へ出る)', () => {
    const e = lord(up('stand'));
    const wall = biteWallRect(e);
    for (const dx of [-30, 0, 30]) {
      const p = { x: wall.x + wall.width / 2 - PLAYER.width / 2 + dx, y: wall.y + wall.height / 2 - PLAYER.height / 2, ...PLAYER };
      expect(escapesWithin(p, wall, 3)).toBe(true);
    }
  });
});

describe('触手の足元の壁(社長「触手にも壁判定入れて」)', () => {
  const tentOut = (p: Partial<LakeLordFields> = {}): LakeLordFields =>
    fields({ phase: 'sub', surf: lakeTween(0, 0, 0, 0), tent: lakeTween(1, 1, 0, 0), tentRoot: { x: 500, y: 600 }, tentFace: 1, ...p });
  it('出ている間だけ・引っ込んでいる/出てくる途中/本体が水上の間は出さない', () => {
    expect(lakeLordTentWallOn(tentOut(), 100)).toBe(true);
    expect(lakeLordTentWallOn(tentOut({ tent: lakeTween(0, 0, 0, 0) }), 100)).toBe(false);
    expect(lakeLordTentWallOn(tentOut({ tent: lakeTween(0, 1, 0, 1000) }), 200)).toBe(false);
    expect(lakeLordTentWallOn(tentOut({ phase: 'upper' }), 100)).toBe(false);
    expect(lakeLordTentWallOn(tentOut({ phase: 'stand', surf: lakeTween(1, 1, 0, 0) }), 100)).toBe(false);
  });
  it('箱の足元の真ん中=根元の切り口(錨から向きの側へ CUT_DX)・壁は biteWallRect', () => {
    const fb = lakeLordTentFootBox(tentOut())!;
    expect(fb.x + fb.width / 2).toBeCloseTo(500 + LAKE_LORD_TENT_CUT_DX, 9);
    expect(fb.y + fb.height).toBe(600);
    expect(lakeLordTentFootBox(tentOut({ tentFace: -1 }))!.x + LAKE_LORD_TENT_HIT_W / 2).toBeCloseTo(500 - LAKE_LORD_TENT_CUT_DX, 9);
    const e = lord(tentOut(), 500 - LAKE_LORD_TENT_HIT_W / 2, 560, LAKE_LORD_TENT_HIT_W, LAKE_LORD_TENT_HIT_H);
    expect(playerEnemyBodyBlockers([e], 100, 500, 580)).toEqual([biteWallRect(fb)]);
    expect(playerEnemyBodyBlockers([lord(tentOut({ tent: lakeTween(0, 0, 0, 0) }))], 100, 500, 580)).toEqual([]);
  });
  it('触手がプレイヤーの真上に出ても閉じ込めない', () => {
    const wall = biteWallRect(lakeLordTentFootBox(tentOut())!);
    const p = { x: wall.x + wall.width / 2 - PLAYER.width / 2, y: wall.y + wall.height - PLAYER.height + 4, ...PLAYER };
    expect(escapesWithin(p, wall, 3)).toBe(true);
  });
});

describe('触手を近接で5回叩くと浮上(30秒は上がってこない)', () => {
  it('5回目で浮上・数は0・耐性30秒(1秒おきに叩く)', () => {
    let s = createLakeTentMelee();
    for (let i = 1; i < LAKE_LORD_TENT_MELEE_SURFACE_HITS; i++) {
      const r = stepLakeTentMelee(s, 1, i * 1000);
      expect(r.surface).toBe(false);
      s = r.state;
    }
    const r5 = stepLakeTentMelee(s, 1, 5000);
    expect(r5.surface).toBe(true);
    expect(r5.state).toEqual({ count: 0, immuneUntil: 5000 + LAKE_LORD_TENT_MELEE_IMMUNE_MS, lastCountAt: 5000 });
    expect(LAKE_LORD_TENT_MELEE_SURFACE_HITS).toBe(5);
    expect(LAKE_LORD_TENT_MELEE_IMMUNE_MS).toBe(30000);
  });
  it('耐性の間は数えない・明けたら数え始める', () => {
    const s0 = { count: 0, immuneUntil: 31000 };
    expect(stepLakeTentMelee(s0, 5, 30999)).toEqual({ state: s0, surface: false });
    expect(stepLakeTentMelee(s0, 1, 31000).state.count).toBe(1);
  });
  it('数えるのは1秒に1回まで(社長指示2026-12-05)・同じ瞬間の多段も1回', () => {
    expect(LAKE_LORD_TENT_MELEE_COUNT_CD_MS).toBe(1000);
    let s = createLakeTentMelee();
    s = stepLakeTentMelee(s, 3, 0).state;
    expect(s.count).toBe(1); // 多段でも1回
    for (const t of [100, 500, 999]) s = stepLakeTentMelee(s, 1, t).state;
    expect(s.count).toBe(1); // 1秒以内は数えない
    s = stepLakeTentMelee(s, 1, 1000).state;
    expect(s.count).toBe(2);
    // 連打しても浮上まで最短4秒(5回目は4秒後)
    let surfaced = -1;
    for (let t = 1050; t <= 6000 && surfaced < 0; t += 50) { const r = stepLakeTentMelee(s, 1, t); s = r.state; if (r.surface) surfaced = t; }
    expect(surfaced).toBe(4000);
  });
  it('浮上のたびに数を0へ戻す(耐性の時刻は残す)', () => {
    expect(resetLakeTentMeleeCount({ count: 3, immuneUntil: 50 })).toEqual({ count: 0, immuneUntil: 50 });
  });
  it('受け口は触手(潜っている湖の主)への当たりだけ数える', () => {
    takeLakeLordTentacleMeleeHits();
    setLakeLordTentacleHitId('L');
    noteLakeLordTentacleMeleeHits([{ enemy: { id: 'L' } }, { enemy: { id: 'z' } }, { enemy: { id: 'L' } }]);
    expect(takeLakeLordTentacleMeleeHits()).toBe(2);
    expect(takeLakeLordTentacleMeleeHits()).toBe(0);
    setLakeLordTentacleHitId(null);
    noteLakeLordTentacleMeleeHits([{ enemy: { id: 'L' } }]);
    expect(takeLakeLordTentacleMeleeHits()).toBe(0);
  });
});

describe('クリティカル中は潜らない', () => {
  it('クリティカル中(isEnemyInCritState と同じ)と体勢の崩れの間だけ待たせる', () => {
    const cases = [{}, { stunUntil: 200 }, { bossSlowUntil: 200 }, { stunUntil: 50 }, { bossSlowUntil: 50 }];
    for (const c of cases) expect(lakeLordHoldSurface(c, 100)).toBe(isEnemyInCritState(c, 100));
    expect(lakeLordHoldSurface({ bossFullStunUntil: 200 }, 100)).toBe(true);
    expect(lakeLordHoldSurface({ bossFullStunUntil: 50 }, 100)).toBe(false);
  });
});

describe('泳ぐ波の起点=触手の根元の切り口', () => {
  it('錨から向きの側へ (CUT_U−ROOT_U)×絵の幅×拡大', () => {
    expect(LAKE_LORD_TENT_CUT_U).toBeGreaterThan(LAKE_LORD_TENT_ROOT_U);
    expect(lakeSwimWaveOriginX({ x: 100, y: 0 }, 1, 2)).toBeCloseTo(100 + (LAKE_LORD_TENT_CUT_U - LAKE_LORD_TENT_ROOT_U) * LAKE_LORD_TENT_FRAME_W * 2, 9);
    expect(lakeSwimWaveOriginX({ x: 100, y: 0 }, -1, 2)).toBeCloseTo(100 - (LAKE_LORD_TENT_CUT_U - LAKE_LORD_TENT_ROOT_U) * LAKE_LORD_TENT_FRAME_W * 2, 9);
    expect(LAKE_LORD_TENT_CUT_DX).toBeCloseTo(lakeSwimWaveOriginX({ x: 0, y: 0 }, 1, LAKE_LORD_TENT_PX), 9);
  });
});

describe('裏ボスの区分の数字・対策室・ボスメーカー', () => {
  beforeEach(() => setLakeLordTentacleHitId(null));
  it('体勢値はほかの裏ボス4体と同じ120', () => {
    expect(LAKE_LORD_POSTURE).toBe(120);
    const e = spawnEnemyAt('lake-lord', 0, 0, 0);
    for (const t of ['mimir', 'jormungand', 'skadi', 'thor'] as const) expect(bossPostureMax(e)).toBe(bossPostureMax(spawnEnemyAt(t, 0, 0, 0)));
  });
  it('体力は裏ボスの固定の表(今までの式が出していた値=6693・ステージ4で×2.1=14055)', () => {
    expect(HIDDEN_BOSS_HEALTH['lake-lord']).toBe(6693);
    expect(Math.round(6666 * (1 + 0.2 * (4 * 3000 / 600000)))).toBe(6693);
    expect(spawnEnemyAt('lake-lord', 0, 0, 0).maxHealth).toBe(6693);
  });
  it('対策室: ステージ4・湖ごと出す経路・裏ボスと同じく出会いで解放・体力は表の値', () => {
    const slot = PRACTICE_SLOTS.find(s => s.bossType === 'lake-lord')!;
    expect(slot).toBeDefined();
    expect(slot.stageId).toBe('stage-4');
    expect(slot.param).toBe('lakenow');
    expect(slot.alwaysUnlocked).toBeUndefined();
    expect(practiceBossHealth(slot)).toBe(6693);
  });
  it('ボスメーカー: 並びに入り、部屋はステージ4(湖が出るステージ)・DPSシミュレーションのボタンには入れない', () => {
    expect(BOSS_MAKER_BOSSES).toContain('lake-lord');
    expect(bossMakerStageFor('lake-lord')).toBe('stage-4');
    expect(DPS_SIM_BOSSES.some(b => b.type === 'lake-lord')).toBe(false);
  });
});
