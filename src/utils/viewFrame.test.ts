import { afterEach, describe, expect, it } from 'vitest';
import {
  computeViewFrame, parseViewFrameParams, viewFrameParamsFor, viewFrameFor, setViewFrameParamsOverride, VF_CORE_H, VF_LAND_WIN_W, VF_LAND_WIN_H,
  VF_LAND_BAND_H, VF_DEFAULT_PARAMS, VF_DEFAULT_BAND_H, VF_DEFAULT_WIN_TOTAL_H, farBandOfScreenH, viewFrameWinH,
} from './viewFrame';
import { computeViewport, computeViewportLegacy, viewLayoutFor } from './viewport';
import { farBackdropHeightFor } from './spawnRefill';

// research/VIEWPORT_FRAME.md §9(段階2+本採用): 既定 ON(テストは window が無いので差し込み口で窓を試す)。
const pf = (w: number, h: number) => computeViewFrame(w, h, viewFrameParamsFor(VF_DEFAULT_PARAMS, w >= h));
const DEVICES: Array<[number, number]> = [
  [393, 852], [430, 932], [375, 667], [703, 793], [951, 537], [1280, 720], [1920, 1080], [360, 800],
  [820, 1180], [1180, 820], [405, 1038], [412, 915], [1440, 900],
];

afterEach(() => setViewFrameParamsOverride(undefined));

describe('viewFrame(固定の窓・§9 本採用)', () => {
  it('基準の端末 393×852 は今の見え方と同じ(倍率・論理寸法・帯の高さ・外側なし)', () => {
    const now = computeViewportLegacy(393, 852);
    const f = pf(393, 852);
    expect(VF_DEFAULT_PARAMS.winW).toBe(405);
    expect(f.scale).toBeCloseTo(now.scale, 9);
    expect(f.logicalW).toBe(now.logicalW);
    expect(f.logicalH).toBe(now.logicalH);
    expect(f.win).toEqual({ x: 0, y: 0, w: now.logicalW, h: now.logicalH });
    expect(f.bandH).toBe(farBandOfScreenH(now.logicalH));
    expect(f.outside).toEqual([]);
  });

  it('縦の短い画面(SE 375×667)は今と同じ倍率=縮まない。窓=画面(下が削れる)・帯は今の SE と同じ 187', () => {
    const now = computeViewportLegacy(375, 667);
    const f = pf(375, 667);
    expect(f.scale).toBeCloseTo(now.scale, 9);
    expect(f.win.h).toBe(f.logicalH);
    expect(f.win.h).toBeLessThan(viewFrameWinH(VF_DEFAULT_PARAMS));
    expect(f.bandH).toBeCloseTo(187.3, 1);
    expect(f.outside).toEqual([]);
  });

  it('帯の高さの既定は今の屋外の式(0.26×高さ)と同じ値', () => {
    expect(VF_DEFAULT_BAND_H).toBeCloseTo(VF_DEFAULT_WIN_TOTAL_H * 0.26, 9);
  });

  it.each(DEVICES)('%i×%i: 窓は横幅=窓の幅・はみ出さない・左右中央・縦は真ん中か画面の高さ / 帯はゲーム側と同じ1本の式', (w, h) => {
    const f = pf(w, h);
    const land = w >= h;
    const winFullH = land ? VF_LAND_WIN_H : viewFrameWinH(VF_DEFAULT_PARAMS);
    const winW = land ? VF_LAND_WIN_W : VF_DEFAULT_PARAMS.winW;
    expect(Math.abs(f.win.w - winW)).toBeLessThan(0.5);
    expect(Math.abs(f.win.h - Math.min(winFullH, f.logicalH))).toBeLessThan(0.5);
    if (!land) expect(f.win.h).toBeGreaterThanOrEqual(VF_CORE_H - 1e-6);
    expect(f.win.x).toBeGreaterThanOrEqual(0);
    expect(f.win.y).toBeGreaterThanOrEqual(0);
    expect(f.win.x).toBeCloseTo((f.logicalW - f.win.w) / 2, 9);
    expect(f.win.y).toBeCloseTo((f.logicalH - f.win.h) / 2, 9);
    expect(f.win.x + f.win.w).toBeLessThanOrEqual(f.logicalW + 1e-9);
    expect(f.win.y + f.win.h).toBeLessThanOrEqual(f.logicalH + 1e-9);
    // 帯の高さ=ゲーム側の farBackdropHeightFor(gameBounds.height) と同じ値(1か所の式・§9-6)
    expect(f.bandH).toBe(farBackdropHeightFor(f.win.h));
    expect(f.logicalW * f.scale).toBeCloseTo(w, 6);
    expect(f.logicalH * f.scale).toBeCloseTo(h, 6);
  });

  it('端末ごとの帯の高さ(短い=187・標準=228・縦に長い=228・横=168)と窓の位置', () => {
    expect(pf(375, 667).bandH).toBeCloseTo(187.3, 1);
    expect(pf(703, 793).bandH).toBeCloseTo(187.2, 1);
    expect(pf(820, 1180).bandH).toBeCloseTo(187.2, 1);
    expect(pf(393, 852).bandH).toBeCloseTo(228.3, 1);
    expect(pf(430, 932).bandH).toBeCloseTo(228.2, 1);
    const tall = pf(405, 1038);
    expect(tall.bandH).toBeCloseTo(228.3, 1);
    expect(tall.win.y).toBeCloseTo((1038 - VF_DEFAULT_WIN_TOTAL_H) / 2, 6); // 余り約160の半分=上へ空が伸びる
    expect(pf(1280, 720).bandH).toBe(168);
    expect(pf(951, 537).bandH).toBe(168);
    expect(pf(1180, 820).win.y).toBeCloseTo((820 / (1180 / 960) - 540) / 2, 6);
    expect(pf(703, 793).win.x).toBeCloseTo((703 / (793 / 720) - 405) / 2, 6);
  });

  it('外側: 横に余る=左右(同じ幅)、縦に余る=上下(同じ高さ)', () => {
    const wide = pf(703, 793);
    expect(wide.outside.length).toBe(2);
    expect(wide.outside[0].w).toBeCloseTo(wide.outside[1].w, 9);
    const tall = pf(405, 1038);
    expect(tall.outside.length).toBe(2);
    expect(tall.outside[0].h).toBeCloseTo(tall.outside[1].h, 9);
    expect(tall.outside[1].y).toBeCloseTo(tall.win.y + tall.win.h, 9);
  });

  it('ツマミ: 既定=窓(viewframe=0 の時だけ null)。値は範囲に丸める', () => {
    expect(parseViewFrameParams('')).toEqual(VF_DEFAULT_PARAMS);
    expect(parseViewFrameParams('?viewframe=0')).toBeNull();
    expect(parseViewFrameParams('?viewframe=1')).toEqual(VF_DEFAULT_PARAMS);
    const p = parseViewFrameParams('?vfband=270&vfdark=5&vfw=abc&vfrecede=1')!;
    expect(p.bandH).toBe(270);
    expect(p.dark).toBe(1);
    expect(p.winW).toBe(VF_DEFAULT_PARAMS.winW);
    expect(p.recede).toBe(true);
  });

  it('向きは computeViewport と同じ w >= h(正方形は横の窓)で毎回選び直す', () => {
    setViewFrameParamsOverride(VF_DEFAULT_PARAMS);
    const sq = viewFrameFor(600, 600)!;
    expect(sq.win.w).toBe(VF_LAND_WIN_W);
    expect(sq.win.h).toBe(VF_LAND_WIN_H);
    expect(viewFrameFor(400, 800)!.win.w).toBe(VF_DEFAULT_PARAMS.winW);
    expect(viewFrameFor(800, 400)!.win.w).toBe(VF_LAND_WIN_W);
  });
});

describe('横画面の窓(960×540)', () => {
  const land = viewFrameParamsFor(VF_DEFAULT_PARAMS, true);
  it('縦持ちは今の窓のまま・横長は 960×540(帯は今の PC と同じ 168)', () => {
    expect(viewFrameParamsFor(VF_DEFAULT_PARAMS, false)).toBe(VF_DEFAULT_PARAMS);
    expect(land.winW).toBe(VF_LAND_WIN_W);
    expect(viewFrameWinH(land)).toBeCloseTo(VF_LAND_WIN_H, 9);
    expect(land.bandH).toBe(VF_LAND_BAND_H);
    expect(VF_LAND_BAND_H).toBe(168);
  });
  it('折りたたみの横持ち(951×537)は縦540の窓が画面の高さに収まる=引き過ぎない', () => {
    const f = computeViewFrame(951, 537, land);
    expect(f.scale).toBeCloseTo(Math.min(951 / 960, 537 / 540), 9);
    expect(f.logicalH).toBeLessThan(560);
  });
});

describe('既定(窓)と `?viewframe=0`(今の式)の並べ比べ(§9-5 の5: 基準の端末は1pxも動かない)', () => {
  const layout = (w: number, h: number, on: boolean) => {
    setViewFrameParamsOverride(on ? VF_DEFAULT_PARAMS : null);
    const vl = viewLayoutFor(w, h);
    const vp = computeViewport(w, h);
    setViewFrameParamsOverride(undefined);
    return { vl, vp };
  };
  it.each([[393, 852], [430, 932], [1280, 720], [1920, 1080], [375, 667]] as Array<[number, number]>)(
    '%i×%i: 倍率・論理寸法・gameBounds・窓の位置・帯(地平線のY)が今の式と同じ', (w, h) => {
      const on = layout(w, h, true), off = layout(w, h, false);
      expect(on.vp.scale).toBeCloseTo(off.vp.scale, 12);
      expect(on.vp.logicalW).toBeCloseTo(off.vp.logicalW, 9);
      expect(on.vp.logicalH).toBeCloseTo(off.vp.logicalH, 9);
      // gameBounds = 窓の大きさ(Game.tsx updateSize)。今の式は論理画面全体。
      expect(on.vl.win.w).toBeCloseTo(off.vl.win.w, 9);
      expect(on.vl.win.h).toBeCloseTo(off.vl.win.h, 9);
      expect(on.vl.win.x).toBe(0);
      expect(on.vl.win.y).toBe(0);
      // 地平線(遠景の帯の下端)のY: 描画 = winY + 帯 / 今 = 論理画面の高さに今の式
      expect(on.vl.win.y + on.vl.bandH).toBeCloseTo(farBackdropHeightFor(off.vp.logicalH), 9);
    },
  );
  it('`?viewframe=0` は今の式そのもの(窓=論理画面全体)', () => {
    const off = layout(703, 793, false);
    const legacy = computeViewportLegacy(703, 793);
    expect(off.vp).toEqual(legacy);
    expect(off.vl.win).toEqual({ x: 0, y: 0, w: legacy.logicalW, h: legacy.logicalH });
  });
});
