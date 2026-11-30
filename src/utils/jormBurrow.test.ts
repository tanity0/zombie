import { describe, it, expect } from 'vitest';
import {
  jormBurrowExitPos, jormBurrowFacing, isJormBurrowState, jormBurrowSinkLook, jormBurrowRiseLook, jormBurrowTunnelEase,
  jormBurrowTrailPoint, jormBurrowForced, jormRectViewFrac, JORM_BURROW_GAP_FRAC, jormBurrowMinSeparation, type JormView,
} from './jormBurrow';
import { jormBodyRectDist, jormSlamReach } from './jormDanmaku';
import { HIDDEN_JORMUNGAND_TUNING_DEFAULTS } from './hiddenBossScript';
import { clampRectToPlayableArea, isRectInPlayableArea, type PlayableAreaCtx } from '../world/playableArea';
import { zoomedViewportBounds } from './cameraZoom';
import { selectTrapTargets } from './marksmanTrap';
import { isUntouchable } from './enemyUtils';
import type { Enemy } from '../types/game';

const BODY = { w: 519, h: 90 }; // enemyUtils の ENEMY_STATS.jormungand
const REACH1 = jormSlamReach(1, HIDDEN_JORMUNGAND_TUNING_DEFAULTS.slam.reaches);
const OPEN: PlayableAreaCtx = { farBackdrop: 'forest', labTheme: false, corridorMode: false, m0AdvanceLimitX: null, corridorRunInActive: false };
const LAB: PlayableAreaCtx = { ...OPEN, labTheme: true };

/** 縦持ち(430×932 の盤面 405×878)・引き0.82、カメラはプレイヤー中心。ボスマークと同じ式で画面の矩形を作る。 */
const phoneView = (pcx: number, pcy: number, zoom = 0.82): JormView => {
  const gb = { width: 405, height: 878 };
  return zoomedViewportBounds({ x: pcx - gb.width / 2, y: pcy - gb.height / 2 }, gb, zoom);
};

const place = (px: number, py: number, f: { x: number; y: number }, ctx = OPEN, view?: JormView) =>
  jormBurrowExitPos({
    playerCx: px, playerCy: py, facing: f, bodyW: BODY.w, bodyH: BODY.h, reach1: REACH1, view,
    clamp: (x, y, w, h) => clampRectToPlayableArea(x, y, w, h, ctx),
  });
const center = (p: { x: number; y: number }) => ({ x: p.x + BODY.w / 2, y: p.y + BODY.h / 2 });
const rd = (px: number, py: number, p: { x: number; y: number }) =>
  jormBodyRectDist(px, py, { x: p.x, y: p.y, width: BODY.w, height: BODY.h }).dist;

const DIRS = [
  { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
  { x: Math.SQRT1_2, y: Math.SQRT1_2 }, { x: -0.6, y: 0.8 }, { x: 0.96, y: -0.28 },
];

describe('jormBurrowFacing — 向き', () => {
  it('移動中は移動の向き', () => {
    expect(jormBurrowFacing({ isMoving: true, vx: 0, vy: 50, aimX: 1, aimY: 0 })).toEqual({ x: 0, y: 1 });
  });
  it('止まっていれば照準の向き', () => {
    const f = jormBurrowFacing({ isMoving: false, vx: 0, vy: 0, aimX: -0.3, aimY: 0 });
    expect(f.x).toBeCloseTo(-1); expect(f.y).toBeCloseTo(0);
  });
  it('照準も無ければ最後に動いた向き、何も無ければ右', () => {
    expect(jormBurrowFacing({ isMoving: false, aimX: 0, aimY: 0, lastDirection: { x: 0, y: -2 } })).toEqual({ x: 0, y: -1 });
    expect(jormBurrowFacing({})).toEqual({ x: 1, y: 0 });
  });
});

describe('jormBurrowExitPos — 裏に出る位置(画面の寄せ無し)', () => {
  it('向きの反対側に体の中心が来る', () => {
    for (const f of DIRS) {
      const c = center(place(1000, 400, f));
      const dx = c.x - 1000, dy = c.y - 400;
      expect(dx * f.x + dy * f.y, JSON.stringify(f)).toBeLessThan(0); // 向きと逆
      expect(Math.abs(dx * f.y - dy * f.x), JSON.stringify(f)).toBeLessThan(1e-6); // 向きの線の上
    }
  });
  it('距離=叩きつけ1段目が当たる距離(1段目の枠の内側・体の中に埋めない)', () => {
    for (const f of DIRS) {
      const d = rd(1000, 400, place(1000, 400, f));
      expect(d, JSON.stringify(f)).toBeGreaterThanOrEqual(REACH1 * JORM_BURROW_GAP_FRAC - 1e-6);
      expect(d, JSON.stringify(f)).toBeLessThanOrEqual(REACH1 * JORM_BURROW_GAP_FRAC * Math.SQRT2 + 1e-6);
      expect(d).toBeLessThan(REACH1);
      if (f.x === 0 || f.y === 0) expect(d, JSON.stringify(f)).toBeCloseTo(REACH1 * JORM_BURROW_GAP_FRAC, 5);
      expect(d).toBeGreaterThan(0);
    }
  });
  it('行ける帯の中(研究所の廊下=上下固定でも帯の内側へ寄る)', () => {
    for (const f of DIRS) {
      const p = place(0, 0, f, LAB);
      expect(isRectInPlayableArea(p.x, p.y, BODY.w, BODY.h, LAB), JSON.stringify(f)).toBe(true);
    }
  });
});

describe('jormBurrowExitPos — 実際の画面(縦持ち)', () => {
  it('★出口の体の矩形が実際の画面に6割以上入る・1段目の枠の内側・重ならない(全ての向き・引き0.82/1/0.4)', () => {
    for (const zoom of [0.82, 1, 0.4]) {
      for (const f of DIRS) {
        const v = phoneView(1000, 400, zoom);
        const p = place(1000, 400, f, OPEN, v);
        const tag = `${JSON.stringify(f)} zoom=${zoom}`;
        expect(jormRectViewFrac(p.x, p.y, BODY.w, BODY.h, v), tag).toBeGreaterThanOrEqual(0.6);
        const d = rd(1000, 400, p);
        expect(d, tag).toBeLessThan(REACH1);
        expect(d, tag).toBeGreaterThanOrEqual(jormBurrowMinSeparation(REACH1) - 1e-6);
      }
    }
  });
  it('縦向きは真裏のまま・横向きで真裏が画面に入らない時は斜め後ろ(前には出ない)', () => {
    const v = phoneView(1000, 400);
    const up = center(place(1000, 400, { x: 0, y: -1 }, OPEN, v));
    expect(up.y).toBeGreaterThan(400); // 上を向けば下(裏)
    const right = center(place(1000, 400, { x: 1, y: 0 }, OPEN, v));
    expect(right.x).toBeLessThan(1000); // 右を向けば左寄り(裏側)
    expect(Math.abs(right.y - 400)).toBeGreaterThan(30); // 斜めへずれた
  });
  it('研究所の帯でも、画面と重ならないの両方が成り立つ', () => {
    for (const f of DIRS) {
      const v = phoneView(0, 0);
      const p = place(0, 0, f, LAB, v);
      expect(isRectInPlayableArea(p.x, p.y, BODY.w, BODY.h, LAB)).toBe(true);
      expect(rd(0, 0, p)).toBeGreaterThanOrEqual(jormBurrowMinSeparation(REACH1) - 1e-6);
      expect(jormRectViewFrac(p.x, p.y, BODY.w, BODY.h, v)).toBeGreaterThanOrEqual(0.6);
    }
  });
});

describe('★半分を切った後の最初の1回は確定', () => {
  it('50%未満・CD明け・まだ潜っていない時だけ確定', () => {
    expect(jormBurrowForced(0.49, true, false)).toBe(true);
    expect(jormBurrowForced(0.5, true, false)).toBe(false);   // 50%ちょうどは未満ではない
    expect(jormBurrowForced(0.49, false, false)).toBe(false); // CD中
    expect(jormBurrowForced(0.49, true, true)).toBe(false);   // 2回目以降は抽選
  });
});

describe('★潜行中は罠で拘束されない', () => {
  const jorm = (bossState: Enemy['bossState']): Enemy => ({
    id: 'j', type: 'jormungand', x: 0, y: 0, width: BODY.w, height: BODY.h, health: 1000, maxHealth: 18000,
    speed: 90, damage: 38, bossState,
  } as unknown as Enemy);
  it('潜行の3州は触れない(isUntouchable)・罠の捕獲対象に入らない', () => {
    for (const st of ['jburrow-sink', 'jburrow-under', 'jburrow-rise'] as const) {
      expect(isUntouchable(jorm(st))).toBe(true);
      expect(selectTrapTargets([jorm(st)], 260, 45, 200, 3, new Set())).toEqual([]);
    }
  });
  it('出た後(叩きつけの溜め)は今どおり捕まる', () => {
    expect(isUntouchable(jorm('jslam-windup'))).toBe(false);
    expect(selectTrapTargets([jorm('jslam-windup')], 260, 45, 200, 3, new Set()).length).toBe(1);
  });
});

describe('潜行の州と見た目(慣性)', () => {
  it('潜行の3州だけが isJormBurrowState', () => {
    expect(['jburrow-sink', 'jburrow-under', 'jburrow-rise'].every(isJormBurrowState)).toBe(true);
    expect(isJormBurrowState('jslam-windup')).toBe(false);
    expect(isJormBurrowState(undefined)).toBe(false);
  });
  it('潜る=0〜30%で上へ伸び上がり→加速して突っ込む・下へのずれは0.25まで・濃さは0.7から落ちる', () => {
    expect(jormBurrowSinkLook(0.3).offset).toBeCloseTo(-0.1);
    expect(jormBurrowSinkLook(0.15).offset).toBeLessThan(0);
    const a = jormBurrowSinkLook(0.65).cut - jormBurrowSinkLook(0.3).cut;
    const b = jormBurrowSinkLook(1).cut - jormBurrowSinkLook(0.65).cut;
    expect(b).toBeGreaterThan(a); // 加速
    expect(jormBurrowSinkLook(1).offset).toBeLessThanOrEqual(0.25);
    expect(jormBurrowSinkLook(1).offset).toBeGreaterThanOrEqual(0.15);
    expect(jormBurrowSinkLook(0.69).alpha).toBe(1);
    expect(jormBurrowSinkLook(1).alpha).toBeCloseTo(0);
    expect(jormBurrowSinkLook(1).cut).toBe(1);
  });
  it('出る=地上へ0.12ほど行き過ぎて戻る・濃さは最初の15%で1', () => {
    let minOff = Infinity;
    for (let u = 0; u <= 1; u += 0.01) minOff = Math.min(minOff, jormBurrowRiseLook(u).offset);
    expect(minOff).toBeCloseTo(-0.12, 2);
    expect(jormBurrowRiseLook(0.15).alpha).toBe(1);
    expect(jormBurrowRiseLook(1).offset).toBeCloseTo(0);
    expect(jormBurrowRiseLook(1).cut).toBe(0);
  });
  it('地中の移動は加速→減速(端点で速度0)・跡の蛇行は両端で0', () => {
    expect(jormBurrowTunnelEase(0)).toBe(0);
    expect(jormBurrowTunnelEase(1)).toBe(1);
    expect(jormBurrowTunnelEase(0.01)).toBeLessThan(0.01);
    expect(1 - jormBurrowTunnelEase(0.99)).toBeLessThan(0.01);
    expect(jormBurrowTrailPoint(0, 0, 100, 0, 0, 30, 1.2)).toEqual({ x: 0, y: 0 });
    const e = jormBurrowTrailPoint(0, 0, 100, 0, 1, 30, 1.2);
    expect(e.x).toBeCloseTo(100); expect(e.y).toBeCloseTo(0);
  });
});

// ==== 2巡目の監査(A)の固定 ====================================================================
describe('★潜行中は帰巣(return)に乗っ取られない', () => {
  it('潜行の3州の間は、画面外・遠すぎでも帰巣の時計が進まない(出現が終わって叩きつけに入るまで)', async () => {
    const { advanceBossDisengageGrace } = await import('./bossEngagement');
    const { jormBurrowDisengageOutside, JORM_BURROW_SINK_MS, JORM_BURROW_UNDER_MS, JORM_BURROW_RISE_MS } = await import('./jormBurrow');
    // 潜る直前から範囲外が続いていた(予兆が立っていた)としても、潜行の間は1度も ready にならない。
    let since: number | undefined = 0;
    const total = JORM_BURROW_SINK_MS + JORM_BURROW_UNDER_MS + JORM_BURROW_RISE_MS;
    for (let t = 0; t <= total; t += 16) {
      const st = t < JORM_BURROW_SINK_MS ? 'jburrow-sink' : t < JORM_BURROW_SINK_MS + JORM_BURROW_UNDER_MS ? 'jburrow-under' : 'jburrow-rise';
      const g = advanceBossDisengageGrace(jormBurrowDisengageOutside(true, st), since, 5000 + t);
      expect(g.ready, `${st} t=${t}`).toBe(false);
      since = g.since;
    }
    // 叩きつけに入った後は今どおり(範囲外が続けば猶予の後に帰巣)。
    const after = advanceBossDisengageGrace(jormBurrowDisengageOutside(true, 'jslam-windup'), since, 9000);
    const later = advanceBossDisengageGrace(jormBurrowDisengageOutside(true, 'jslam-windup'), after.since, 9000 + 5000);
    expect(later.ready).toBe(true);
    expect(jormBurrowDisengageOutside(false, 'chase')).toBe(false);
  });
});

describe('★一時停止の地図に潜行中の位置を出さない', () => {
  it('潜行の3州の間は「今の位置」ではなく最後に見えた位置を出す', async () => {
    const MS = await import('./mapSightings');
    MS.resetMapSightings();
    const cam = { x: 0, y: 0 }, vp = { width: 400, height: 800 };
    const j = { id: 'j1', type: 'jormungand' as const, x: 100, y: 100, width: BODY.w, height: BODY.h, health: 100 };
    MS.recordMapSightings([{ ...j, bossState: 'chase' }], cam, vp, 1);
    const seenAt = { x: 100 + BODY.w / 2, y: 100 + BODY.h / 2 };
    for (const st of ['jburrow-sink', 'jburrow-under', 'jburrow-rise'] as const) {
      const moved = { ...j, x: 50, y: 300, bossState: st };
      MS.recordMapSightings([moved], cam, vp, 1);
      const out = MS.mapThreatSightings([moved]);
      expect(out.length, st).toBe(1);
      expect({ x: out[0].x, y: out[0].y }, st).toEqual(seenAt);
    }
    // 出た後(叩きつけ)は今の位置に戻る。
    const out = MS.mapThreatSightings([{ ...j, x: 50, y: 300, bossState: 'jslam-windup' }]);
    expect(out[0].x).toBe(50 + BODY.w / 2);
    MS.resetMapSightings();
  });
});

describe('★出た直後(叩きつけの溜めの頭)は本体の接触を外す', () => {
  it('潜行の3州と、溜めに入ってから JORM_BURROW_CONTACT_GRACE_MS の間は接触しない', async () => {
    const { jormBurrowContactOff, JORM_BURROW_CONTACT_GRACE_MS } = await import('./jormBurrow');
    const { checkPlayerEnemyCollisions } = await import('./collisionUtils');
    const player = { x: 0, y: 0, width: 28, height: 28 } as unknown as Parameters<typeof checkPlayerEnemyCollisions>[0];
    const on = (bossState: string, emergedAt?: number) => ({
      id: 'j', type: 'jormungand', x: -100, y: -30, width: BODY.w, height: BODY.h, health: 1000, bossState, jormBurrowEmergedAt: emergedAt,
    } as unknown as Enemy);
    for (const st of ['jburrow-sink', 'jburrow-under', 'jburrow-rise']) {
      expect(jormBurrowContactOff(on(st))).toBe(true);
      expect(checkPlayerEnemyCollisions(player, [on(st)], 1000)).toEqual([]);
    }
    expect(checkPlayerEnemyCollisions(player, [on('jslam-windup', 1000)], 1000)).toEqual([]);
    expect(checkPlayerEnemyCollisions(player, [on('jslam-windup', 1000)], 1000 + JORM_BURROW_CONTACT_GRACE_MS - 1)).toEqual([]);
    expect(checkPlayerEnemyCollisions(player, [on('jslam-windup', 1000)], 1000 + JORM_BURROW_CONTACT_GRACE_MS).length).toBe(1);
    expect(checkPlayerEnemyCollisions(player, [on('jslam-windup')], 1000).length).toBe(1); // 潜行から来ていない叩きつけは今どおり
    // 出現の時刻が判定の時刻より1フレーム先(同じフレームで先に書かれた)でも外れる。
    expect(checkPlayerEnemyCollisions(player, [on('jslam-windup', 1016)], 1000)).toEqual([]);
    expect(jormBurrowContactOff(on('jslam-windup', 1016), 1000)).toBe(true);
  });
  it('召喚との接触にも同じ猶予が効く', async () => {
    const { JORM_BURROW_CONTACT_GRACE_MS } = await import('./jormBurrow');
    const { checkEnemySummonCollisions } = await import('./collisionUtils');
    const summon = { id: 's', kind: 'normal', x: 0, y: 0, width: 28, height: 28 } as unknown as Parameters<typeof checkEnemySummonCollisions>[1][number];
    const on = (bossState: string, emergedAt?: number) => ({
      id: 'j', type: 'jormungand', x: -100, y: -30, width: BODY.w, height: BODY.h, health: 1000, damage: 38, bossState, jormBurrowEmergedAt: emergedAt,
    } as unknown as Enemy);
    expect(checkEnemySummonCollisions([on('jburrow-rise')], [summon], 1000)).toEqual([]);
    expect(checkEnemySummonCollisions([on('jslam-windup', 1016)], [summon], 1000)).toEqual([]);
    expect(checkEnemySummonCollisions([on('jslam-windup', 1000)], [summon], 1000 + JORM_BURROW_CONTACT_GRACE_MS - 1)).toEqual([]);
    expect(checkEnemySummonCollisions([on('jslam-windup', 1000)], [summon], 1000 + JORM_BURROW_CONTACT_GRACE_MS).length).toBe(1);
  });
});
