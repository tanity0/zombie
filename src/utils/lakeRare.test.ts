// ステージ4の湖のレアボスの湖(utils/lakeRare)。置く所・広がり方の純関数。
import { describe, it, expect } from 'vitest';
import {
  LAKE_RARE_STAGES, lakeRareStageEligible, lakePlacement, lakeRadii, lakeAppearPose, lakeSplashPose, lakePortraitViewW,
  LAKE_APPEAR_MS, LAKE_WIDTH_SCREEN_MUL, LAKE_SPLASH_MS, LAKE_ASPECT,
  LAKE_SIDE_VIEW_W, LAKE_APPEAR_Y_LAG, LAKE_RADIUS_X, lakeGrowCurve, lakeIdleRipple, lakeSkySway, LAKE_AVOID_PAD,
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
  it('湖の大きさは世界の固定値(端末の画面の大きさで変わらない・LAKE_LORD §8-8)', () => {
    for (const v of [{ viewW: 375, viewH: 667 }, { viewW: 430, viewH: 932 }, { viewW: 1280, viewH: 720 }]) {
      expect(lakePlacement({ px: 0, py: 0, ...v, vx: 0, vy: 0, ctx: OPEN, rng: () => 0.9 }).r).toBe(LAKE_RADIUS_X);
    }
  });
  it('横幅は縦持ちの画面の幅の約5.25倍(社長「湖2倍くらい大きくして」→「湖はあと1.5倍広く」=1.75倍の3倍)・楕円(縦は横より短い)', () => {
    const p = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng: () => 0.9 });
    const { rx, ry } = lakeRadii(p.r);
    expect((rx * 2) / VIEW.viewW).toBeGreaterThanOrEqual(5);
    expect((rx * 2) / VIEW.viewW).toBeLessThanOrEqual(5.5);
    expect(Math.abs(rx - (VIEW.viewW * LAKE_WIDTH_SCREEN_MUL) / 2)).toBeLessThan(1); // 縦持ち430幅の時の値(LAKE_RADIUS_X=1128)
    expect(rx).toBe(LAKE_RADIUS_X);
    expect(ry).toBeCloseTo(rx * LAKE_ASPECT, 5);
    expect(ry).toBeLessThan(rx);
  });
  it('中心は横に画面の幅2つ以内・縦は交戦の引き(0.40)の画面の中・湖はプレイヤーに重ならない・いつも手前(画面の下側=地平線から遠い側)', () => {
    for (const vy of [0, -200, 200]) {
      const p = lakePlacement({ px: 100, py: 50, ...VIEW, vx: 0, vy, ctx: OPEN, rng: () => 0.9 });
      const { rx, ry } = lakeRadii(p.r);
      expect(Math.abs(p.cx - 100)).toBeLessThan(VIEW.viewW * 2);
      // 1.5倍の湖(縦の半径564)は中心が等倍の画面の外(下)になる=交戦の引き 0.40 では湖の下の縁まで画面に入る。
      expect(Math.abs(p.cy - 50) + ry).toBeLessThan(VIEW.viewH / 2 / 0.4);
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
  it('交戦の引き(0.40)で画面の左右どちらかに楕円の端の弧が入る・等倍でも手前の岸が画面の幅の中で曲がって見える', () => {
    for (const r of [0.1, 0.9]) {
      const p = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng: () => r });
      const { rx, ry } = lakeRadii(p.r);
      const half = VIEW.viewW / 2 / 0.4;
      const ends = [p.cx - rx, p.cx + rx].filter(x => Math.abs(x) < half);
      expect(ends.length).toBe(1);
      // 等倍の画面の左右の端で、手前(上側)の岸の高さが 100px 以上違う=弧に見える。
      const topAt = (x: number) => p.cy - ry * Math.sqrt(Math.max(0, 1 - ((x - p.cx) / rx) ** 2));
      expect(Math.abs(topAt(-VIEW.viewW / 2) - topAt(VIEW.viewW / 2))).toBeGreaterThan(100);
    }
  });
  it('移動可能帯へ寄せる(研究所の上下の帯で確かめる・今の湖は帯より背が高いので中心が帯の中へ戻るところまで)', () => {
    const lab: PlayableAreaCtx = { ...OPEN, labTheme: true };
    const p = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: lab, rng: () => 0.9 });
    const { rx, ry } = lakeRadii(p.r);
    // 湖が出るのはステージ4だけ(帯の無いステージ)。帯のあるステージでは、湖の縦(1128)が帯(±LAB_CORRIDOR_Y_LIMIT_PX)より大きいので全部は収まらない。
    expect(ry * 2).toBeGreaterThan(LAB_CORRIDOR_Y_LIMIT_PX * 2);
    expect(Math.abs(p.cy)).toBeLessThanOrEqual(LAB_CORRIDOR_Y_LIMIT_PX + ry);
    for (const [ux] of [[-1], [1]] as const) expect(isRectInPlayableArea(p.cx + ux * rx, p.cy, 0, 0, lab)).toBe(true);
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

describe('見える水面の縁(品質監査 A-1・A-2: 見える水と判定を同じ楕円1本に)', () => {
  it('判定の楕円(k=1)で濃さ0・内側のぼかしの始まりまでは1・間は単調に落ちる', async () => {
    const { lakeEdgeAlpha, LAKE_EDGE_SOFT_FROM, LAKE_SWIM_CLIP_K } = await import('./lakeRare');
    expect(lakeEdgeAlpha(0)).toBe(1);
    expect(lakeEdgeAlpha(LAKE_EDGE_SOFT_FROM)).toBe(1);
    expect(lakeEdgeAlpha(1)).toBe(0);
    expect(lakeEdgeAlpha(1.2)).toBe(0);
    let prev = 1;
    for (let k = LAKE_EDGE_SOFT_FROM; k <= 1.0001; k += 0.01) { const a = lakeEdgeAlpha(k); expect(a).toBeLessThanOrEqual(prev + 1e-9); prev = a; }
    // 泳ぐ姿を切る楕円は、見える縁(半分の濃さ)の所
    expect(lakeEdgeAlpha(LAKE_SWIM_CLIP_K)).toBeCloseTo(0.5, 6);
  });

  it('水面の絵の置き方: 絵の四角=判定の楕円の外接矩形・焼いた絵の濃さは判定の楕円の上で0(縦の潰れの二重/欠落・位置のずれを止める)', async () => {
    const { lakeWaterBox, lakeWaterTexAlpha, lakeRadii, LAKE_RADIUS_X, LAKE_SWIM_CLIP_K } = await import('./lakeRare');
    const { lakeEllipseK, LAKE_AREA_ASPECT } = await import('../world/lakeArea');
    const lake = { cx: -715, cy: 595.5, r: LAKE_RADIUS_X };
    const { rx, ry } = lakeRadii(lake.r);
    expect(ry / rx).toBeCloseTo(LAKE_AREA_ASPECT, 12); // 縦の潰れは1回だけ
    const box = lakeWaterBox(lake.cx, lake.cy, rx, ry);
    // 外接矩形: 上下左右の端=判定の楕円の上下左右の頂点
    expect(box.x - box.w / 2).toBeCloseTo(lake.cx - lake.r, 9);
    expect(box.x + box.w / 2).toBeCloseTo(lake.cx + lake.r, 9);
    expect(box.y - box.h / 2).toBeCloseTo(lake.cy - lake.r * LAKE_AREA_ASPECT, 9);
    expect(box.y + box.h / 2).toBeCloseTo(lake.cy + lake.r * LAKE_AREA_ASPECT, 9);
    // 焼いた絵(512×256 と、縦横比の違う焼き)を box へ中心のアンカーで貼った時、world の点の濃さ=判定の楕円の正規化距離で決まる
    for (const [W, H] of [[512, 256], [300, 300]] as const) {
      const alphaAt = (x: number, y: number) => {
        const px = ((x - box.x) / box.w + 0.5) * W - 0.5, py = ((y - box.y) / box.h + 0.5) * H - 0.5; // 画素の中心が x,y に来る画素座標
        return lakeWaterTexAlpha(px, py, W, H);
      };
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        const on = { x: lake.cx + Math.cos(a) * rx, y: lake.cy + Math.sin(a) * ry };
        expect(lakeEllipseK(lake, on.x, on.y)).toBeCloseTo(1, 9);
        expect(alphaAt(on.x, on.y)).toBeCloseTo(0, 9); // 判定の楕円の上(上の縁も下の縁も左右も)で0
        const half = { x: lake.cx + Math.cos(a) * rx * LAKE_SWIM_CLIP_K, y: lake.cy + Math.sin(a) * ry * LAKE_SWIM_CLIP_K };
        expect(alphaAt(half.x, half.y)).toBeCloseTo(0.5, 6); // 半分の濃さの所も全周で同じ正規化距離
        const out = { x: lake.cx + Math.cos(a) * rx * 1.02, y: lake.cy + Math.sin(a) * ry * 1.02 };
        expect(alphaAt(out.x, out.y)).toBe(0); // 判定の外に水は出ない
      }
      expect(alphaAt(lake.cx, lake.cy)).toBe(1);
    }
    // 広がる途中の倍率は縦横それぞれに1回だけ
    const g = lakeWaterBox(10, 20, rx, ry, 0.5, 0.25);
    expect(g).toEqual({ x: 10, y: 20, w: rx, h: ry * 0.5 });
  });
});

describe('干上がり(社長指示「湖の主倒したら湖も干上がり」)', () => {
  it('縁から内へ: 最初が速く最後がゆっくり縮み、濃さは終わりへ向けて0・終わりで done', async () => {
    const { lakeDryPose, LAKE_DRY_MS, LAKE_DRY_SCALE_END } = await import('./lakeRare');
    expect(lakeDryPose(0)).toEqual({ scale: 1, alpha: 1, done: false });
    const end = lakeDryPose(LAKE_DRY_MS);
    expect(end.done).toBe(true); expect(end.alpha).toBe(0); expect(end.scale).toBeCloseTo(LAKE_DRY_SCALE_END, 9);
    const q1 = 1 - lakeDryPose(LAKE_DRY_MS / 4).scale, q4 = lakeDryPose(LAKE_DRY_MS * 3 / 4).scale - LAKE_DRY_SCALE_END;
    expect(q1).toBeGreaterThan(0.5); // 最初の1/4で半分以上縮む
    expect(q4).toBeLessThan(0.05); // 最後の1/4はほとんど動かない
    let prev = 2;
    for (let t = 0; t <= LAKE_DRY_MS; t += 50) { const p = lakeDryPose(t); expect(p.scale).toBeLessThan(prev); prev = p.scale; }
  });
  it('水の縁が k を通り過ぎる時刻は lakeDryPose の大きさと一致する', async () => {
    const { lakeDryPose, lakeDryReachMs, LAKE_DRY_MS } = await import('./lakeRare');
    for (const k of [0.9, 0.6, 0.3, 0.1]) expect(lakeDryPose(lakeDryReachMs(k)).scale).toBeCloseTo(k, 6);
    expect(lakeDryReachMs(1.2)).toBe(0);
    expect(lakeDryReachMs(0.01)).toBe(LAKE_DRY_MS);
  });
  it('跡のひび割れは全部湖の楕円の中', async () => {
    const { LAKE_DRY_CRACKS } = await import('./lakeRare');
    for (const c of LAKE_DRY_CRACKS) expect(Math.hypot(c.u, c.v)).toBeLessThan(0.9);
  });
});

// 社長指示2026-12-01「湖にはオブジェクトを置かないでください」: ステージのボス城は沈めない(ボス戦の場所)=湖の方を城から外す。
describe('湖はボス城に重ならない', () => {
  const contains = (p: { cx: number; cy: number; r: number }, x: number, y: number, m: number) => {
    const { rx, ry } = lakeRadii(p.r);
    const dx = (x - p.cx) / (rx + m), dy = (y - p.cy) / (ry + m);
    return dx * dx + dy * dy <= 1;
  };
  it('避ける物が無ければ今までと同じ所', () => {
    const a = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng: () => 0.9 });
    const b = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng: () => 0.9, avoid: [] });
    expect(b).toEqual(a);
  });
  it('城を含む所に置かない(城のどこに在っても・余白ぶん外)', () => {
    const base = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng: () => 0.9 });
    const { rx, ry } = lakeRadii(base.r);
    for (const fx of [-0.8, -0.4, 0, 0.4, 0.8]) for (const fy of [-0.6, 0, 0.6]) {
      const castle = { x: base.cx + fx * rx, y: base.cy + fy * ry, halfW: 105 };
      for (const rng of [() => 0.1, () => 0.9]) {
        const p = lakePlacement({ px: 0, py: 0, ...VIEW, vx: 0, vy: 0, ctx: OPEN, rng, avoid: [castle] });
        expect(contains(p, castle.x, castle.y, castle.halfW + LAKE_AVOID_PAD), `${fx},${fy}`).toBe(false);
      }
    }
  });
});
