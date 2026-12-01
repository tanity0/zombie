// ステージ4の湖のレアボスの湖(utils/lakeRare)。置く所・広がり方の純関数。
import { describe, it, expect } from 'vitest';
import {
  LAKE_RARE_STAGES, lakeRareStageEligible, lakePlacement, lakeRadii, lakeAppearPose, lakeSplashPose, lakePortraitViewW,
  LAKE_APPEAR_MS, LAKE_WIDTH_SCREEN_MUL, LAKE_SPLASH_MS, LAKE_ASPECT,
  LAKE_SIDE_VIEW_W, LAKE_APPEAR_Y_LAG, lakeGrowCurve, lakeIdleRipple, lakeSkySway,
} from './lakeRare';
import { isRectInPlayableArea, type PlayableAreaCtx } from '../world/playableArea';
import { LAB_CORRIDOR_Y_LIMIT_PX } from '../world/labWalls';

const OPEN: PlayableAreaCtx = { farBackdrop: 'forest', labTheme: false, corridorMode: false, m0AdvanceLimitX: null, corridorRunInActive: false };
// 縦持ち 430×932 のズーム1の可視域
const VIEW = { viewW: 430, viewH: 932 };

describe('出られるステージ', () => {
  it('ステージ4だけ', () => {
    expect([...LAKE_RARE_STAGES]).toEqual(['stage-4']);
    for (const s of ['stage-1', 'stage-2', 'stage-3', 'stage-5', 'stage-6', 'stage-ex1', '']) expect(lakeRareStageEligible(s)).toBe(false);
    expect(lakeRareStageEligible('stage-4')).toBe(true);
  });
});

describe('置く所', () => {
  it('横幅は縦持ちの画面の幅の1.5〜2倍・楕円(縦は横より短い)', () => {
    const p = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng: () => 0.9 });
    const { rx, ry } = lakeRadii(p.r);
    expect((rx * 2) / VIEW.viewW).toBeGreaterThanOrEqual(1.5);
    expect((rx * 2) / VIEW.viewW).toBeLessThanOrEqual(2);
    expect((rx * 2) / VIEW.viewW).toBeCloseTo(LAKE_WIDTH_SCREEN_MUL, 5);
    expect(ry).toBeCloseTo(rx * LAKE_ASPECT, 5);
    expect(ry).toBeLessThan(rx);
  });
  it('中心は画面の中・湖はプレイヤーに重ならない・いつも手前(画面の下側=地平線から遠い側)', () => {
    for (const vy of [0, -200, 200]) {
      const p = lakePlacement({ px: 100, py: 50, ...VIEW, vx: 0, vy, ctx: OPEN, rng: () => 0.9 });
      const { rx, ry } = lakeRadii(p.r);
      expect(Math.abs(p.cx - 100)).toBeLessThan(VIEW.viewW / 2);
      expect(Math.abs(p.cy - 50)).toBeLessThan(VIEW.viewH / 2);
      const k = ((100 - p.cx) / rx) ** 2 + ((50 - p.cy) / ry) ** 2; // >1=プレイヤーは楕円の外
      expect(k).toBeGreaterThan(1);
      expect(p.cy).toBeGreaterThan(50);
    }
  });
  it('横へ進んでいる時は進む向きへ寄せる・止まっている時は左右をランダムに', () => {
    expect(lakePlacement({ px: 0, py: 0, ...VIEW, vx: 200, vy: 0, ctx: OPEN, rng: () => 0.1 }).cx).toBeCloseTo(VIEW.viewW * LAKE_SIDE_VIEW_W, 5);
    expect(lakePlacement({ px: 0, py: 0, ...VIEW, vx: -200, vy: 0, ctx: OPEN, rng: () => 0.9 }).cx).toBeCloseTo(-VIEW.viewW * LAKE_SIDE_VIEW_W, 5);
    expect(lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng: () => 0.1 }).cx).toBeLessThan(0);
    expect(lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng: () => 0.9 }).cx).toBeGreaterThan(0);
  });
  it('画面の左右どちらかに楕円の端の弧が入る(縦画面でも岸の曲がりが見える)', () => {
    for (const r of [0.1, 0.9]) {
      const p = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng: () => r });
      const { rx } = lakeRadii(p.r);
      const ends = [p.cx - rx, p.cx + rx].filter(x => Math.abs(x) < VIEW.viewW / 2);
      expect(ends.length).toBe(1);
    }
  });
  it('移動可能帯の外へはみ出さない(研究所の上下の帯で確かめる)', () => {
    const lab: PlayableAreaCtx = { ...OPEN, labTheme: true };
    const p = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: lab, rng: () => 0.9 });
    const { rx, ry } = lakeRadii(p.r);
    // 上下左右の端が全部帯の中(上へ置こうとした湖が帯の上の縁で押し戻される)。
    expect(Math.abs(p.cy)).toBeLessThanOrEqual(LAB_CORRIDOR_Y_LIMIT_PX);
    for (const [ux, uy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) expect(isRectInPlayableArea(p.cx + ux * rx, p.cy + uy * ry, 0, 0, lab)).toBe(true);
  });
  it('スマホ(縦持ち)は画面の幅そのまま・横長は高さから縦持ちの幅を出す', () => {
    expect(lakePortraitViewW(430, 932)).toBe(430);
    expect(lakePortraitViewW(375, 667)).toBe(375);
    expect(lakePortraitViewW(1280, 720)).toBeCloseTo(720 * 430 / 932, 5);
  });
});

describe('広がり方(慣性)', () => {
  it('1.4秒で出切る', () => {
    expect(LAKE_APPEAR_MS).toBe(1400);
    expect(lakeAppearPose(LAKE_APPEAR_MS).done).toBe(true);
    expect(lakeAppearPose(LAKE_APPEAR_MS - 1).done).toBe(false);
    expect(lakeAppearPose(LAKE_APPEAR_MS)).toMatchObject({ scaleX: 1, scaleY: 1, alpha: 1 });
  });
  it('大きさは加速して減速する(始めと終わりの伸びが真ん中より小さい)・単調に増える・縦は横より遅れる', () => {
    for (const key of ['scaleX', 'scaleY'] as const) {
      const at = (ms: number) => lakeAppearPose(ms)[key];
      const step = LAKE_APPEAR_MS / 20;
      const dStart = at(step) - at(0), dMid = at(LAKE_APPEAR_MS / 2 + step / 2) - at(LAKE_APPEAR_MS / 2 - step / 2), dEnd = at(LAKE_APPEAR_MS) - at(LAKE_APPEAR_MS - step);
      expect(dStart).toBeLessThan(dMid);
      expect(dEnd).toBeLessThan(dMid);
      let prev = -1;
      for (let ms = 0; ms <= LAKE_APPEAR_MS; ms += 10) { const s = at(ms); expect(s).toBeGreaterThanOrEqual(prev); prev = s; }
    }
    for (const ms of [200, 500, 900]) expect(lakeAppearPose(ms).scaleY).toBeLessThan(lakeAppearPose(ms).scaleX);
    expect(lakeAppearPose(LAKE_APPEAR_MS * LAKE_APPEAR_Y_LAG).scaleY).toBeCloseTo(lakeAppearPose(0).scaleY, 5);
    let prev = -1;
    for (let u = 0; u <= 1.0001; u += 0.01) { const v = lakeGrowCurve(u); expect(v).toBeGreaterThanOrEqual(prev - 1e-12); prev = v; }
  });
  it('水しぶきは出て広がって消える(範囲の外は null)', () => {
    expect(lakeSplashPose(-1)).toBeNull();
    expect(lakeSplashPose(LAKE_SPLASH_MS)).toBeNull();
    const mid = lakeSplashPose(LAKE_SPLASH_MS * 0.3)!;
    expect(mid.alpha).toBeGreaterThan(0.5);
    expect(lakeSplashPose(LAKE_SPLASH_MS - 1)!.alpha).toBeLessThan(0.05);
  });
});

describe('出切った後の水面', () => {
  it('波紋は 1.6〜3.2 秒の間で、湖の中のランダムな所に・大きさ 0.6〜0.9', () => {
    for (const r of [0, 0.37, 0.999]) {
      const q = lakeIdleRipple(() => r);
      expect(q.gap).toBeGreaterThanOrEqual(1600); expect(q.gap).toBeLessThanOrEqual(3200);
      expect(q.size).toBeGreaterThanOrEqual(0.6); expect(q.size).toBeLessThanOrEqual(0.9);
      expect(q.u ** 2 + q.v ** 2).toBeLessThanOrEqual(1);
    }
  });
  it('空の映りの揺れは ±0.06 の中', () => {
    for (let t = 0; t < 80000; t += 137) expect(Math.abs(lakeSkySway(t))).toBeLessThanOrEqual(0.06 + 1e-9);
  });
});
