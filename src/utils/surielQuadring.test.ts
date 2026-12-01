// スリィエルの新技「四重の金環」(社長指示2026-11-30)と、環の射出 Phase2 の2本目の遅れ(同日「2本目を0.5秒ずらして」)。
// 純関数(形・時刻)と、状態機械(angelBossTick)の実際の時刻を両方固定する。
import { describe, it, expect, beforeEach } from 'vitest';
import {
  surielQuadLaps, surielQuadTimes, surielQuadLapHits, surielRingshotTimes,
  surielQuadLapAngle, surielQuadLapPos, surielQuadLapVel, surielQuadGapPos, surielQuadStartAngles, SURIEL_QUAD_DIRS,
  pickSurielMove, surielMoveEligible, SURIEL_MOVE_WEIGHTS, SURIEL_QUADRING_CD_MS, SURIEL_QUADRING_LAPS,
  SURIEL_RING2_DELAY_MS, surielQuadRingHits, SURIEL_QUAD_RING_HIT_R, SURIEL_RING_VIS_D, SURIEL_QUAD_RING_VIS_SCALE,
  surielQuadLapTelegraphBand,
} from './surielScript';
import { ANGEL_SURIEL_TUNING as SR_T } from './angelScript';
import { counterMoveKeyOf, counterWeightOf, COUNTER_MOVE_ROWS } from './postureChip';
import {
  runAngelBossTick, createAngelBossState, NOOP_ANGEL_SFX, requestAngelMovePlay, clearAngelPlayback,
  ANGEL_MOVES_BY_TYPE, type AngelMoveKey,
} from './angelBossTick';
import { useGameStore } from '../store/gameStore';
import { impactAtWindupEnd, surielRing2ImpactAt } from './ghostCounterAim';
import { isCounterOpportunityNow } from './counterReach';
import { episodeShapeFor } from './episodeShape';
import type { AngelSfx } from './angelBossTick';
import { spawnEnemyAt } from './enemyUtils';
import { setGhostCounterClaim, peekGhostCounterClaim, clearGhostCounterClaim } from './ghostCounter';
import type { Summon } from '../types/game';

const ARENA = 300;
const HW = SR_T.quadring.halfWidth;

describe('四重の金環: 4周の形(surielQuadLaps)', () => {
  it('1周目=本体中心・回転斬の半径の円 / 2周目=サークル中心・縁に沿う帯 / 3・4周目=本体中心', () => {
    const laps = surielQuadLaps(30, -40, 0, 0, ARENA, SR_T.ringspin.radius, HW);
    expect(laps.length).toBe(SURIEL_QUADRING_LAPS);
    expect(laps[0]).toEqual({ cx: 30, cy: -40, radius: SR_T.ringspin.radius, inner: 0, outer: SR_T.ringspin.radius });
    expect(laps[1].cx).toBe(0); expect(laps[1].cy).toBe(0);
    expect(laps[1].outer).toBeCloseTo(ARENA, 6); // 帯の外縁=サークルの縁
    expect(laps[1].inner).toBeGreaterThan(0);
    for (const k of [2, 3]) { expect(laps[k].cx).toBe(30); expect(laps[k].cy).toBe(-40); }
  });

  it('中央付近なら 1周目 < 3周目 < 4周目、3周目は内側寄り(1と縁の間の1/3)', () => {
    const laps = surielQuadLaps(0, 0, 0, 0, ARENA, SR_T.ringspin.radius, HW);
    expect(laps[2].radius).toBeGreaterThan(laps[0].radius);
    expect(laps[3].radius).toBeGreaterThan(laps[2].radius);
    const limit = ARENA - HW;
    expect(laps[2].radius - laps[0].radius).toBeLessThan(limit - laps[2].radius); // 内側寄り
  });

  it('どの位置から始めても、3・4周目の輪はサークルに収まり、3周目 < 4周目', () => {
    const maxR = ARENA - 20 - 15; // angelBossTick の clampArena(縁のマージン20+体の高さの半分)
    for (const d of [0, 40, 80, 120, 160, 200, maxR]) {
      for (const ang of [0, 1, 2.5, 4]) {
        const bx = Math.cos(ang) * d, by = Math.sin(ang) * d;
        const laps = surielQuadLaps(bx, by, 0, 0, ARENA, SR_T.ringspin.radius, HW);
        for (const k of [2, 3]) {
          expect(d + laps[k].outer, `d=${d} lap${k + 1}`).toBeLessThanOrEqual(ARENA + 1e-6);
          expect(laps[k].inner).toBeGreaterThanOrEqual(0);
        }
        expect(laps[3].radius).toBeGreaterThan(laps[2].radius);
        expect(laps[1].outer).toBeLessThanOrEqual(ARENA + 1e-6); // 2周目もサークルの内側
      }
    }
  });

  it('帯の形(予告=金環が通り得る道): 1周目は中まで塗った円、2〜4周目は輪の帯だけ', () => {
    const laps = surielQuadLaps(0, 0, 0, 0, ARENA, SR_T.ringspin.radius, HW);
    expect(surielQuadLapHits(laps[0], 0, 0, 10)).toBe(true);
    expect(surielQuadLapHits(laps[0], SR_T.ringspin.radius + 9, 0, 10)).toBe(true);
    expect(surielQuadLapHits(laps[0], SR_T.ringspin.radius + 11, 0, 10)).toBe(false);
    const l4 = laps[3];
    expect(surielQuadLapHits(l4, l4.radius, 0, 10)).toBe(true);
    expect(surielQuadLapHits(l4, 0, 0, 10)).toBe(false); // 中心(輪の内側)は当たらない
    expect(surielQuadLapHits(l4, l4.inner - 11, 0, 10)).toBe(false);
    expect(surielQuadLapHits(l4, l4.outer + 11, 0, 10)).toBe(false);
  });

  it('どの周も1周して元の角度へ戻り、向きは周ごとに反転(+1,-1,+1,-1)', () => {
    expect(SURIEL_QUAD_DIRS).toEqual([1, -1, 1, -1]);
    for (let k = 0; k < 4; k++) {
      expect(surielQuadLapAngle(k, 0.3, 0)).toBeCloseTo(0.3, 9);
      expect(surielQuadLapAngle(k, 0.3, 1)).toBeCloseTo(0.3 + SURIEL_QUAD_DIRS[k] * Math.PI * 2, 9);
    }
  });

  it('周をまたいで速度を持ち越す: 1周目は止まった所から加速・4周目は減速して止まる・2/3周目は等速に近い', () => {
    const laps = surielQuadLaps(0, 0, 0, 0, ARENA, SR_T.ringspin.radius, HW);
    const sp = (k: number, t: number): number => Math.hypot(surielQuadLapVel(laps[k], k, 0, t, 500).x, surielQuadLapVel(laps[k], k, 0, t, 500).y) / laps[k].radius;
    expect(sp(0, 0)).toBeCloseTo(0, 9);
    expect(sp(0, 1)).toBeGreaterThan(sp(0, 0.5));
    expect(sp(3, 1)).toBeCloseTo(0, 9);
    expect(sp(3, 0)).toBeGreaterThan(sp(3, 0.5));
    for (const k of [1, 2]) expect(sp(k, 0.5) / sp(k, 0)).toBeLessThan(1.3);
  });

  it('2周目以降の回り始め=前の周の終点に一番近い点。周の間の移動は前の周の終点から次の周の始点へつながる', () => {
    const laps = surielQuadLaps(30, -40, 0, 0, ARENA, SR_T.ringspin.radius, HW);
    const angs = surielQuadStartAngles(laps, 1.1);
    expect(angs[0]).toBe(1.1);
    for (let k = 1; k < 4; k++) {
      const prevEnd = surielQuadLapPos(laps[k - 1], k - 1, angs[k - 1], 1);
      const start = surielQuadLapPos(laps[k], k, angs[k], 0);
      // 次の円の上で前の終点に一番近い点=中心→前の終点の方向
      const dir = Math.atan2(prevEnd.y - laps[k].cy, prevEnd.x - laps[k].cx);
      expect(Math.cos(angs[k] - dir)).toBeCloseTo(1, 9);
      const g0 = surielQuadGapPos(laps, angs, k, 0, 250, 500), g1 = surielQuadGapPos(laps, angs, k, 1, 250, 500);
      expect(g0.x).toBeCloseTo(prevEnd.x, 6); expect(g0.y).toBeCloseTo(prevEnd.y, 6);
      expect(g1.x).toBeCloseTo(start.x, 6); expect(g1.y).toBeCloseTo(start.y, 6);
    }
  });
});

describe('四重の金環: 判定は金環そのもの(社長指示2026-11-30「金環に当たり判定」)', () => {
  const PR = 12;
  it('判定の半径=周回中の金環の絵の半径(直径54×1.4÷2)', () => {
    expect(SURIEL_RING_VIS_D).toBe(54);
    expect(SURIEL_QUAD_RING_VIS_SCALE).toBe(1.4);
    expect(SURIEL_QUAD_RING_HIT_R).toBeCloseTo(54 * 1.4 / 2, 9);
  });

  it('帯の上でも、金環から離れた所では当たらない(1〜4周目とも)', () => {
    const laps = surielQuadLaps(0, 0, 0, 0, ARENA, SR_T.ringspin.radius, HW);
    for (let k = 0; k < 4; k++) {
      const l = laps[k];
      const ring = surielQuadLapPos(l, k, 0, 0.5); // 金環は角度 π あたり
      const onBand = { x: l.cx + l.radius, y: l.cy }; // 帯の上・角度0(金環の反対側)
      expect(surielQuadLapHits(l, onBand.x, onBand.y, PR), `lap${k + 1} 帯の上`).toBe(true);
      expect(surielQuadRingHits(ring.x, ring.y, ring.x, ring.y, onBand.x, onBand.y, PR), `lap${k + 1}`).toBe(false);
    }
    // 1周目の円の中(本体のすぐ横)も、金環が通らなければ当たらない
    const r0 = surielQuadLapPos(laps[0], 0, 0, 0.5);
    expect(surielQuadRingHits(r0.x, r0.y, r0.x, r0.y, 60, 0, PR)).toBe(false);
  });

  it('金環に重なった所では当たる(縁の内側ぎりぎりまで)・縁の外は当たらない', () => {
    expect(surielQuadRingHits(100, 50, 100, 50, 100, 50, PR)).toBe(true);
    expect(surielQuadRingHits(100, 50, 100, 50, 100 + SURIEL_QUAD_RING_HIT_R + PR - 0.5, 50, PR)).toBe(true);
    expect(surielQuadRingHits(100, 50, 100, 50, 100 + SURIEL_QUAD_RING_HIT_R + PR + 0.5, 50, PR)).toBe(false);
  });

  it('1フレームで大きく動いても、間にいた相手に当たる(すり抜けない)', () => {
    // 前のフレーム (0,0) → 今 (300,0)。間の (150,10) は両端の円からは外れるがカプセルには入る。
    expect(Math.hypot(150, 10)).toBeGreaterThan(SURIEL_QUAD_RING_HIT_R + PR);
    expect(surielQuadRingHits(0, 0, 300, 0, 150, 10, PR)).toBe(true);
    expect(surielQuadRingHits(0, 0, 300, 0, 150, SURIEL_QUAD_RING_HIT_R + PR + 1, PR)).toBe(false);
    expect(surielQuadRingHits(0, 0, 300, 0, -SURIEL_QUAD_RING_HIT_R - PR - 1, 0, PR)).toBe(false); // 線分の外の端
  });

  it('描画の赤い縁取りは判定と同じ定数を読む(pixiScene に自前の直径・倍率・半径を持たない)', () => {
    const src = Object.values(import.meta.glob('../pixi/pixiScene.ts', { eager: true, import: 'default', query: '?raw' }) as Record<string, string>)[0] ?? '';
    expect(src.length).toBeGreaterThan(1000);
    expect(src).toMatch(/SURIEL_QUAD_RING_HIT_R[\s\S]*from '\.\.\/utils\/surielScript'/);
    expect(src).toMatch(/views\.edge\.circle\(0, 0, SURIEL_QUAD_RING_HIT_R\)/);
    expect(src).not.toMatch(/const SURIEL_RING_VIS_D\s*=/);
    expect(src).toMatch(/quadOn \? SURIEL_QUAD_RING_VIS_SCALE : 1/);
    // 四重の金環の州の間は、金環の絵の回転の中心を輪の中心(素材の上から48.5px)へ寄せる=縁取りの中心と輪の中心を揃える。
    expect(src).toMatch(/const SURIEL_RING_HOOP_ANCHOR_Y = 48\.5 \/ 128;/);
    expect(src).toMatch(/views\.ring1\.anchor\.set\(0\.5, ancY\)/);
  });
});

describe('四重の金環: 赤い予告の輪=金環が通る道(赤いのに当たらない/赤くないのに当たる、を作らない)', () => {
  const PR = 12;
  it('輪=半径 ± 金環の当たりの半幅。1周目も輪(中まで塗らない)', () => {
    const laps = surielQuadLaps(30, -40, 0, 0, ARENA, SR_T.ringspin.radius, HW);
    for (const l of laps) {
      const b = surielQuadLapTelegraphBand(l);
      expect(b.outer).toBeCloseTo(l.radius + SURIEL_QUAD_RING_HIT_R, 9);
      expect(b.inner).toBeCloseTo(Math.max(0, l.radius - SURIEL_QUAD_RING_HIT_R), 9);
    }
    expect(surielQuadLapTelegraphBand(laps[0]).inner).toBeGreaterThan(0);
  });

  it('赤の縁+自機の半径の内側は、金環が来れば当たる/外側は1周のどこでも当たらない(1〜4周目)', () => {
    const laps = surielQuadLaps(0, 0, 0, 0, ARENA, SR_T.ringspin.radius, HW);
    for (let k = 0; k < 4; k++) {
      const l = laps[k];
      const b = surielQuadLapTelegraphBand(l);
      // 1周を細かく刻んだ金環の通り道(連続フレームのカプセル)のどれかに触れるか
      const N = 720;
      const hitAny = (x: number, y: number): boolean => {
        for (let i = 0; i < N; i++) {
          const p0 = surielQuadLapPos(l, k, 0, i / N), p1 = surielQuadLapPos(l, k, 0, (i + 1) / N);
          if (surielQuadRingHits(p0.x, p0.y, p1.x, p1.y, x, y, PR)) return true;
        }
        return false;
      };
      for (const ang of [0.3, 2.1, 4.4]) {
        const c = Math.cos(ang), sn = Math.sin(ang);
        expect(hitAny(l.cx + c * (b.outer + PR - 0.5), l.cy + sn * (b.outer + PR - 0.5)), `lap${k + 1} 外縁の内`).toBe(true);
        expect(hitAny(l.cx + c * (b.outer + PR + 0.5), l.cy + sn * (b.outer + PR + 0.5)), `lap${k + 1} 外縁の外`).toBe(false);
        if (b.inner - PR > 1) {
          expect(hitAny(l.cx + c * (b.inner - PR + 0.5), l.cy + sn * (b.inner - PR + 0.5)), `lap${k + 1} 内縁の内`).toBe(true);
          expect(hitAny(l.cx + c * (b.inner - PR - 0.5), l.cy + sn * (b.inner - PR - 0.5)), `lap${k + 1} 内縁の外`).toBe(false);
        }
      }
    }
  });

  it('描画は輪の内外を surielQuadLapTelegraphBand から作る(自前の半幅を持たない)', () => {
    const src = Object.values(import.meta.glob('../pixi/pixiScene.ts', { eager: true, import: 'default', query: '?raw' }) as Record<string, string>)[0] ?? '';
    expect(src).toMatch(/const qBand = surielQuadLapTelegraphBand\(qLap\);/);
  });
});

describe('四重の金環: 時刻(surielQuadTimes)=段ごとに別の予告', () => {
  it('1周目の溜め=技の溜め、2〜4周目の溜め=周の間。予告の消え切り=その周の判定の始まり', () => {
    const t0 = 1000;
    const ts = surielQuadTimes(t0, SR_T.quadring.windup, SR_T.quadring.gapMs, SR_T.quadring.lapMs);
    expect(ts.length).toBe(4);
    expect(ts[0].windupStart).toBe(t0);
    expect(ts[0].hitStart).toBe(t0 + SR_T.quadring.windup);
    for (let i = 0; i < 4; i++) {
      expect(ts[i].hitEnd - ts[i].hitStart).toBe(SR_T.quadring.lapMs);
      if (i > 0) {
        expect(ts[i].windupStart).toBe(ts[i - 1].hitEnd); // 前の周が終わった瞬間に次の周の予告が出る
        expect(ts[i].hitStart - ts[i].windupStart).toBe(SR_T.quadring.gapMs);
      }
    }
  });
  it('1周は回転斬より明らかに速い(0.5秒前後)・周の間は0.25秒前後', () => {
    expect(SR_T.quadring.lapMs).toBeLessThanOrEqual(600);
    expect(SR_T.quadring.lapMs).toBeLessThan(SR_T.ringspin.active);
    expect(SR_T.quadring.gapMs).toBeGreaterThanOrEqual(200);
    expect(SR_T.quadring.gapMs).toBeLessThanOrEqual(300);
  });
});

describe('四重の金環: 抽選・台帳', () => {
  it('CD は11秒・CD 中は選ばれない・明けたら全帯で選べる(HP100%から)', () => {
    expect(SURIEL_QUADRING_CD_MS).toBe(11000);
    expect(surielMoveEligible('quadring', 500, false, false)).toBe(false);
    for (const d of [0, 140, 500, 2000]) expect(surielMoveEligible('quadring', d, false, true)).toBe(true);
    // CD中: 何度引いても出ない
    for (let i = 0; i < 50; i++) expect(pickSurielMove(100, true, () => i / 50, false)).not.toBe('quadring');
    // CD明け: 引ける(先振り=乱数が新技共通の確率を下回れば)
    for (const d of [0, 140, 500, 2000]) expect(pickSurielMove(d, false, () => 0, true)).toBe('quadring');
    expect(pickSurielMove(500, false, () => 0.9999, true)).not.toBe('quadring');
  });
  it('重みは既存の技と同程度(各帯で0より大きく、既存の最大を超えない)', () => {
    for (const band of ['melee', 'near', 'mid', 'far'] as const) {
      const w = SURIEL_MOVE_WEIGHTS.quadring[band];
      expect(w).toBeGreaterThan(0);
      const others = (['ringshot', 'ringspin', 'sweep', 'gaze'] as const).map(m => SURIEL_MOVE_WEIGHTS[m][band]);
      expect(w).toBeLessThanOrEqual(Math.max(...others));
    }
  });
  it('体勢の台帳 E27(重み3=回転斬と同じ)・counterMoveKeyOf は技の最中ずっと suriel-quadring', () => {
    const row = COUNTER_MOVE_ROWS.find(r => r.id === 'E27');
    expect(row?.weight).toBe(3);
    expect(row?.keys).toEqual(['suriel-quadring']);
    for (const st of ['quadring-windup', 'quadring-spin', 'quadring-recover'] as const) {
      const k = counterMoveKeyOf({ type: 'suriel', bossState: st });
      expect(k).toBe('suriel-quadring');
      expect(counterWeightOf(k, false)).toEqual({ weight: 3, id: 'E27' });
    }
  });
  it('ボスメーカーの▸に載っている', () => {
    expect(ANGEL_MOVES_BY_TYPE.suriel).toContain('sr-quadring');
  });
});

describe('環の射出 Phase2: 2本目の時刻(surielRingshotTimes)', () => {
  it('2本目は展開の始まり・溜めの始まり・判定の始まりと終わりが全部1本目+500ms', () => {
    const a = surielRingshotTimes(0, SR_T.ringshot.moveMs, SR_T.ringshot.beamWindup, SR_T.ringshot.active);
    const b = surielRingshotTimes(0, SR_T.ringshot.moveMs, SR_T.ringshot.beamWindup, SR_T.ringshot.active, SURIEL_RING2_DELAY_MS);
    expect(SURIEL_RING2_DELAY_MS).toBe(500);
    expect(b.moveStart - a.moveStart).toBe(500);
    expect(b.beamWindupStart - a.beamWindupStart).toBe(500);
    expect(b.activeStart - a.activeStart).toBe(500);
    expect(b.activeEnd - a.activeEnd).toBe(500);
    // 2本目の予告の消え切り(=溜めの終わり)は2本目の判定の始まり
    expect(b.beamWindupStart + SR_T.ringshot.beamWindup).toBe(b.activeStart);
  });
});

// ---- 状態機械(angelBossTick)を実際に回す ----------------------------------------------------
const DT_MS = 1000 / 60;
const setup = (healthFrac: number, bossX = 0, bossY = -120, sfx: AngelSfx = NOOP_ANGEL_SFX) => {
  useGameStore.getState().resetGame('assault');
  const e = spawnEnemyAt('suriel', bossX - 30, bossY - 15, 0);
  e.fromEvent = true; e.dormant = false; e.fixed = false;
  e.bossState = 'chase'; e.bossPhase = healthFrac <= 0.5 ? 2 : 1;
  e.bossNextActionAt = Number.MAX_SAFE_INTEGER;
  e.homeX = 0; e.homeY = 0;
  e.maxHealth = 100000; e.health = Math.round(100000 * healthFrac);
  useGameStore.setState(s => ({
    enemies: [e], projectiles: [], pumpkinBlasts: [], bossFires: [], acrasielSpears: [],
    player: { ...s.player, x: -12, y: 140, health: 99999, maxHealth: 99999, counterWindowEnd: 0 },
  }));
  const st = createAngelBossState();
  let gt = 0;
  const step = (ms = DT_MS): void => {
    gt += ms;
    useGameStore.setState({ gameTime: gt });
    runAngelBossTick(st, gt, ms / 1000, 1, sfx, () => {});
  };
  const boss = () => useGameStore.getState().enemies[0];
  const state = (): string => boss()?.bossState ?? '(なし)';
  const play = (k: AngelMoveKey): void => { requestAngelMovePlay(k, { solo: false, loop: false }); step(); };
  return { step, boss, state, play, now: () => gt };
};

/** 状態の移り変わりを [状態, 入った時刻] で記録する。 */
const record = (g: ReturnType<typeof setup>, untilState: string, maxSteps = 800): [string, number][] => {
  const log: [string, number][] = [[g.state(), g.now()]];
  for (let i = 0; i < maxSteps; i++) {
    g.step();
    const s = g.state();
    if (s !== log[log.length - 1][0]) log.push([s, g.now()]);
    if (s === untilState) break;
  }
  return log;
};

describe('状態機械: 四重の金環', () => {
  beforeEach(() => { clearAngelPlayback(); });

  it('溜め→1周を4回(1周目の溜め800・2〜4周目の溜め250・1周500)→硬直→追跡、CDは技の開始から15秒', () => {
    const g = setup(1);
    g.play('sr-quadring');
    expect(g.state()).toBe('quadring-windup');
    const t0 = g.now();
    expect(g.boss().surielQuadReadyAt).toBe(t0 + SURIEL_QUADRING_CD_MS);
    const log = record(g, 'chase', 2000);
    const seq = log.map(l => l[0]);
    expect(seq).toEqual([
      'quadring-windup', 'quadring-spin', 'quadring-windup', 'quadring-spin', 'quadring-windup', 'quadring-spin',
      'quadring-windup', 'quadring-spin', 'quadring-recover', 'chase',
    ]);
    const dur = (i: number): number => log[i + 1][1] - log[i][1];
    const tol = DT_MS + 1e-6;
    expect(Math.abs(dur(0) - SR_T.quadring.windup)).toBeLessThanOrEqual(tol);
    for (const i of [2, 4, 6]) expect(Math.abs(dur(i) - SR_T.quadring.gapMs)).toBeLessThanOrEqual(tol);
    for (const i of [1, 3, 5, 7]) expect(Math.abs(dur(i) - SR_T.quadring.lapMs)).toBeLessThanOrEqual(tol);
  });

  it('予告の消え切り(溜めの州の満了時刻)=その周の判定(spin)の始まり', () => {
    const g = setup(1);
    g.play('sr-quadring');
    for (let lap = 0; lap < 4; lap++) {
      expect(g.state()).toBe('quadring-windup');
      const until = g.boss().bossStateUntil!;
      while (g.state() === 'quadring-windup') g.step();
      expect(g.state()).toBe('quadring-spin');
      expect(g.now()).toBeGreaterThanOrEqual(until);
      expect(g.now() - until).toBeLessThan(DT_MS + 1e-6);
      while (g.state() === 'quadring-spin') g.step();
    }
  });

  it('1周目で当たる・回っている最中のカウンターで技全体が止まる(回転斬と同じ)', () => {
    const g = setup(1);
    g.play('sr-quadring');
    while (g.state() === 'quadring-windup') g.step();
    expect(g.state()).toBe('quadring-spin');
    // 金環の今の位置(1周目)に重なってカウンターの窓を開ける
    useGameStore.setState(s => {
      const b = s.enemies[0];
      return { player: { ...s.player, x: b.ringX! - s.player.width / 2, y: b.ringY! - s.player.height / 2, counterWindowEnd: Date.now() + 5000 } };
    });
    g.step();
    expect(['chase', 'counter-leap']).toContain(g.state());
    for (let i = 0; i < 120; i++) { g.step(); expect(g.state().startsWith('quadring')).toBe(false); }
  });
});

describe('状態機械: 四重の金環の判定は金環そのもの', () => {
  beforeEach(() => { clearAngelPlayback(); });
  const placePlayer = (x: number, y: number, counter = false): void => useGameStore.setState(s => ({
    player: { ...s.player, x: x - s.player.width / 2, y: y - s.player.height / 2, counterWindowEnd: counter ? Date.now() + 5000 : 0 },
  }));
  const toSpin = (g: ReturnType<typeof setup>, lap: number): void => {
    for (let i = 0; i < 2000; i++) {
      if (g.state() === 'quadring-spin' && g.boss().surielQuad?.lap === lap) return;
      g.step();
    }
    throw new Error('spin に入らない');
  };

  it('帯の上でも金環の反対側に居れば当たらない・カウンターも成立しない(1〜4周目)', () => {
    const g = setup(1);
    g.play('sr-quadring');
    for (let lap = 0; lap < 4; lap++) {
      toSpin(g, lap);
      const b = g.boss(); const q = b.surielQuad!; const l = q.laps[lap];
      // 帯の上・今の金環から見て輪の反対側
      const a = Math.atan2(b.ringY! - l.cy, b.ringX! - l.cx) + Math.PI;
      placePlayer(l.cx + Math.cos(a) * l.radius, l.cy + Math.sin(a) * l.radius, true);
      const hp = useGameStore.getState().player.health;
      g.step();
      expect(g.state(), `lap${lap + 1}`).toBe('quadring-spin');
      expect(useGameStore.getState().player.health, `lap${lap + 1}`).toBe(hp);
      placePlayer(5000, 5000);
    }
  });

  it('守護霊: 本体に重なっていても金環に重なっていなければカウンターは成立しない・金環に重なれば成立する', () => {
    clearGhostCounterClaim();
    const g = setup(1);
    g.play('sr-quadring');
    toSpin(g, 1);
    placePlayer(5000, 5000);
    const b = g.boss();
    const bcx = b.x + b.width / 2, bcy = b.y + b.height / 2;
    const mkGhost = (x: number, y: number): Summon => ({
      id: 'ghost-test', width: 24, height: 24, speed: 200, x: x - 12, y: y - 12,
      health: 100, maxHealth: 100, damage: 0, kind: 'ghost-ally', reusedType: 'zombie', level: 1,
      createdAt: Date.now(), lastHit: 0, ghostBossId: b.id, ghostCounterWindowEnd: Date.now() + 300,
    });
    expect(Math.hypot(b.ringX! - bcx, b.ringY! - bcy)).toBeGreaterThan(SURIEL_QUAD_RING_HIT_R + 40);
    useGameStore.setState({ summons: [mkGhost(bcx, bcy)] });
    setGhostCounterClaim({ bossId: b.id, ghostX: bcx, ghostY: bcy, dmg: 60, atMs: Date.now() });
    g.step();
    expect(g.state()).toBe('quadring-spin');
    expect(peekGhostCounterClaim(Date.now())).not.toBeNull();
    const b2 = g.boss();
    useGameStore.setState({ summons: [mkGhost(b2.ringX!, b2.ringY!)] });
    g.step();
    expect(['chase', 'counter-leap']).toContain(g.state());
    expect(peekGhostCounterClaim(Date.now())).toBeNull();
    clearGhostCounterClaim();
  });

  it('金環に重なれば当たる', () => {
    const g = setup(1);
    g.play('sr-quadring');
    toSpin(g, 1);
    placePlayer(g.boss().ringX!, g.boss().ringY!);
    const hp = useGameStore.getState().player.health;
    g.step();
    expect(useGameStore.getState().player.health).toBeLessThan(hp);
  });

  it('1フレームで大きく動いても、前の位置と今の位置の間に居たプレイヤーに当たる', () => {
    const g = setup(1);
    g.play('sr-quadring');
    toSpin(g, 1);
    const b = g.boss(); const q = b.surielQuad!; const l = q.laps[1];
    const p0 = { x: b.ringX!, y: b.ringY! };
    const BIG = 120;
    const t1 = (g.now() + BIG - (b.aiStartedAt ?? 0)) / SR_T.quadring.lapMs;
    const p1 = surielQuadLapPos(l, 1, q.startAngs[1], t1);
    const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    const pr = Math.max(useGameStore.getState().player.width, useGameStore.getState().player.height) / 2;
    expect(Math.hypot(p1.x - p0.x, p1.y - p0.y)).toBeGreaterThan(100);
    expect(Math.hypot(mid.x - p0.x, mid.y - p0.y)).toBeGreaterThan(SURIEL_QUAD_RING_HIT_R + pr);
    expect(Math.hypot(mid.x - p1.x, mid.y - p1.y)).toBeGreaterThan(SURIEL_QUAD_RING_HIT_R + pr);
    placePlayer(mid.x, mid.y);
    const hp = useGameStore.getState().player.health;
    g.step(BIG);
    expect(useGameStore.getState().player.health).toBeLessThan(hp);
  });
});

describe('状態機械: 環の射出の2本目(Phase2)は0.5秒遅れる', () => {
  beforeEach(() => { clearAngelPlayback(); });

  it('Phase1 は1本だけ・州の流れは今までどおり(移動→溜め→発射→硬直)', () => {
    const g = setup(1);
    g.play('sr-ringshot');
    expect(g.boss().surielRing2).toBeUndefined();
    const log = record(g, 'chase', 400);
    expect(log.map(l => l[0])).toEqual(['ring-move-windup', 'ring-beam-windup', 'ring-active', 'ring-recover', 'chase']);
    const dur = (i: number): number => log[i + 1][1] - log[i][1];
    expect(Math.abs(dur(0) - SR_T.ringshot.moveMs)).toBeLessThanOrEqual(DT_MS + 1e-6);
    expect(Math.abs(dur(1) - SR_T.ringshot.beamWindup)).toBeLessThanOrEqual(DT_MS + 1e-6);
    expect(Math.abs(dur(2) - SR_T.ringshot.active)).toBeLessThanOrEqual(DT_MS + 1e-6);
  });

  it('Phase2: 1本目が撃ち終わった後も2本目が終わるまで技が続き、2本目の終わりで硬直へ', () => {
    const g = setup(0.4);
    g.play('sr-ringshot');
    const t0 = g.boss().aiStartedAt!;
    expect(g.boss().surielRing2).toBeDefined();
    const r2 = surielRingshotTimes(t0, SR_T.ringshot.moveMs, SR_T.ringshot.beamWindup, SR_T.ringshot.active, SURIEL_RING2_DELAY_MS);
    const log = record(g, 'chase', 600);
    expect(log.map(l => l[0])).toEqual(['ring-move-windup', 'ring-beam-windup', 'ring-active', 'ring2-tail', 'ring-recover', 'chase']);
    const recoverAt = log.find(l => l[0] === 'ring-recover')![1];
    expect(recoverAt).toBeGreaterThanOrEqual(r2.activeEnd);
    expect(recoverAt - r2.activeEnd).toBeLessThan(DT_MS + 1e-6);
  });

  it('Phase2: 2本目の環は遅れて動き出し、2本目の判定は2本目の時刻の間だけ出る(1本目のロック点へ撃つ)', () => {
    const g = setup(0.4);
    g.play('sr-ringshot');
    const b0 = g.boss();
    const t0 = b0.aiStartedAt!;
    const ring2 = b0.surielRing2!;
    const r2 = surielRingshotTimes(t0, SR_T.ringshot.moveMs, SR_T.ringshot.beamWindup, SR_T.ringshot.active, SURIEL_RING2_DELAY_MS);
    // 2本目は moveStart まで始点に留まる
    while (g.now() < r2.moveStart - DT_MS) {
      g.step();
      expect(g.boss().ring2X).toBeCloseTo(ring2.fromX, 6);
      expect(g.boss().ring2Y).toBeCloseTo(ring2.fromY, 6);
    }
    // 1本目のロックが済むまで進める
    while (g.state() !== 'ring-beam-windup') g.step();
    const lockX = g.boss().aiTargetX!, lockY = g.boss().aiTargetY!;
    // プレイヤーを「2本目の射線上・1本目の射線から外れた所」へ置く(1本目には当たらない)
    let d2x = lockX - ring2.toX, d2y = lockY - ring2.toY; const dl = Math.hypot(d2x, d2y) || 1; d2x /= dl; d2y /= dl;
    const px = lockX + d2x * 160, py = lockY + d2y * 160;
    useGameStore.setState(s => ({ player: { ...s.player, x: px - s.player.width / 2, y: py - s.player.height / 2, health: 99999 } }));
    const hp0 = useGameStore.getState().player.health;
    while (g.now() + DT_MS < r2.activeStart) {
      g.step();
      expect(useGameStore.getState().player.health, `t=${g.now()}`).toBe(hp0); // 2本目の判定の前は当たらない
    }
    expect(g.boss().ring2X).toBeCloseTo(ring2.toX, 6);
    let hitAt = -1;
    while (g.state() !== 'ring-recover' && g.state() !== 'chase') {
      g.step();
      if (hitAt < 0 && useGameStore.getState().player.health < hp0) hitAt = g.now();
    }
    expect(hitAt).toBeGreaterThanOrEqual(r2.activeStart);
    expect(hitAt).toBeLessThan(r2.activeEnd);
  });
});

describe('品質監査の (A)・クリエイティブ監査の音', () => {
  beforeEach(() => { clearAngelPlayback(); });

  it('A-1: 2本目だけが残っている間、守護霊の着弾逆算は2本目の判定の始まりを使う(機会州にも載っている)', () => {
    const t0 = 1000;
    const r2 = surielRingshotTimes(t0, SR_T.ringshot.moveMs, SR_T.ringshot.beamWindup, SR_T.ringshot.active, SURIEL_RING2_DELAY_MS);
    const e = { type: 'suriel', bossState: 'ring2-tail', aiStartedAt: t0, surielRing2: { fromX: 0, fromY: 0, toX: 1, toY: 1 } };
    expect(surielRing2ImpactAt(e, r2.activeStart - 100)).toBe(r2.activeStart);
    expect(surielRing2ImpactAt(e, r2.activeEnd)).toBeUndefined();
    expect(surielRing2ImpactAt({ ...e, bossState: 'ring-active' }, r2.activeStart - 100)).toBeUndefined();
    expect(surielRing2ImpactAt({ ...e, surielRing2: undefined }, r2.activeStart - 100)).toBeUndefined();
    expect(isCounterOpportunityNow({ type: 'suriel', bossState: 'ring2-tail' })).toBe(true);
  });

  it('A-2: 各周の溜めは着弾逆算の表に載り、その周の形を返す', () => {
    expect(impactAtWindupEnd('suriel', 'quadring-windup')).toBe(true);
    const laps = surielQuadLaps(0, 0, 0, 0, ARENA, SR_T.ringspin.radius, HW);
    const e = spawnEnemyAt('suriel', -30, -15, 0);
    e.surielQuad = { laps, lap: 1, startAngs: [0, 0, 0, 0], fromX: 0, fromY: 0 };
    expect(episodeShapeFor('suriel', 'quadring-windup', e)).toEqual({ kind: 'circle', cx: laps[1].cx, cy: laps[1].cy, radius: laps[1].outer });
  });

  it('音: 周ごとにピッチ +0/+2/+4/+7 半音、4周目の終わりに締めの音、2本目のビームは −2 半音', () => {
    const shots: (number | undefined)[] = []; const beams: (number | undefined)[] = [];
    const rec: AngelSfx = { ...NOOP_ANGEL_SFX, shot: r => { shots.push(r); }, beam: r => { beams.push(r); } };
    const g = setup(1, 0, -120, rec);
    g.play('sr-quadring');
    record(g, 'chase', 2000);
    expect(shots.map(r => Math.round(12 * Math.log2(r ?? 1)))).toEqual([0, 2, 4, 7]);
    expect(beams.length).toBe(1); // 締め
    const g2 = setup(0.4, 0, -120, rec);
    beams.length = 0;
    g2.play('sr-ringshot');
    record(g2, 'chase', 600);
    expect(beams.length).toBe(2); // 1本目(等倍)+2本目
    expect(Math.round(12 * Math.log2(beams[1] ?? 1))).toBe(-2);
    expect(beams[0] ?? 1).toBe(1);
  });
});

describe('2巡目監査A-2: 2本目の溜めの間(ring2-tail・2本目の判定前)は守護霊の体のカウンターが成立しない', () => {
  beforeEach(() => { clearAngelPlayback(); clearGhostCounterClaim(); });

  const r2 = surielRingshotTimes(0, SR_T.ringshot.moveMs, SR_T.ringshot.beamWindup, SR_T.ringshot.active, SURIEL_RING2_DELAY_MS);
  const setupTail = (gameTime: number) => {
    useGameStore.getState().resetGame('assault');
    const e = spawnEnemyAt('suriel', -30, -135, 0);
    e.fromEvent = true; e.dormant = false; e.fixed = false;
    e.bossPhase = 2; e.homeX = 0; e.homeY = 0;
    e.maxHealth = 100000; e.health = 40000;
    e.bossState = 'ring2-tail'; e.aiStartedAt = 0; e.bossStateUntil = r2.activeEnd;
    e.aiFromX = 300; e.aiFromY = 0; e.aiTargetX = 0; e.aiTargetY = 0;
    e.surielRing2 = { fromX: 0, fromY: -300, toX: 0, toY: -300 };
    e.ring2X = 0; e.ring2Y = -300;
    const now = Date.now();
    const bcx = e.x + e.width / 2, bcy = e.y + e.height / 2;
    const ghost: Summon = {
      id: 'ghost-test', width: 24, height: 24, speed: 200,
      x: bcx - 12, y: bcy - 12, // 本体に重なる
      health: 100, maxHealth: 100, damage: 0, kind: 'ghost-ally', reusedType: 'zombie', level: 1,
      createdAt: now, lastHit: 0, ghostBossId: e.id, ghostCounterWindowEnd: now + 300,
    };
    useGameStore.setState(s => ({
      enemies: [e], projectiles: [], pumpkinBlasts: [], bossFires: [], acrasielSpears: [], summons: [ghost], gameTime,
      player: { ...s.player, x: 2000, y: 2000, health: 9999, maxHealth: 9999, counterWindowStart: 0, counterWindowEnd: 0 },
    }));
    setGhostCounterClaim({ bossId: e.id, ghostX: bcx, ghostY: bcy, dmg: 60, atMs: now });
    runAngelBossTick(createAngelBossState(), gameTime, 0.016, 1, NOOP_ANGEL_SFX, () => {});
    return (): string | undefined => useGameStore.getState().enemies[0]?.bossState;
  };

  it('2本目の判定の前: 成立しない(請求は残る・技は続く)', () => {
    const state = setupTail(r2.activeStart - 100);
    expect(state()).toBe('ring2-tail');
    expect(peekGhostCounterClaim(Date.now())).not.toBeNull();
  });

  it('2本目の判定が出ている間: 成立する(技が止まる・請求を消費)', () => {
    const state = setupTail(r2.activeStart + 50);
    expect(['chase', 'counter-leap']).toContain(state());
    expect(peekGhostCounterClaim(Date.now())).toBeNull();
  });
});
