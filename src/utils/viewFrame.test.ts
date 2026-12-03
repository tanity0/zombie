import { describe, expect, it } from 'vitest';
import {
  computeViewFrame, parseViewFrameParams, viewFrameParamsFor, VF_CORE_H, VF_LAND_WIN_W, VF_LAND_WIN_H, VF_LAND_BAND_H, VF_DEFAULT_PARAMS, VF_DEFAULT_BAND_H, VF_DEFAULT_WIN_TOTAL_H, farBandOfScreenH, viewFrameWinH,
} from './viewFrame';
import { computeViewport } from './viewport';

const DEVICES: Array<[number, number]> = [[393, 852], [430, 932], [375, 667], [703, 793], [951, 537], [1280, 720], [1920, 1080], [360, 800]];

describe('viewFrame(固定の窓・research/VIEWPORT_FRAME.md 段階1の試作)', () => {
  it('基準の端末 393×852 は今の見え方と同じ(倍率・論理寸法・帯の高さ・外側なし)', () => {
    const now = computeViewport(393, 852); // テスト環境はツマミ無し=今の式
    const f = computeViewFrame(393, 852);
    expect(VF_DEFAULT_PARAMS.winW).toBe(405);
    expect(f.scale).toBeCloseTo(now.scale, 9);
    expect(f.logicalW).toBeCloseTo(now.logicalW, 6);
    expect(f.logicalH).toBeCloseTo(now.logicalH, 6);
    expect(f.bandH).toBeCloseTo(farBandOfScreenH(now.logicalH), 9);
    expect(f.outside).toEqual([]);
  });

  it('縦の短い画面(SE 375×667)は今と同じ倍率=縮まない。窓の下が削れる(外側なし)', () => {
    const now = computeViewport(375, 667);
    const f = computeViewFrame(375, 667);
    expect(f.scale).toBeCloseTo(now.scale, 9);
    expect(f.win.h).toBeCloseTo(f.logicalH, 6);
    expect(f.win.h).toBeLessThan(viewFrameWinH(VF_DEFAULT_PARAMS));
    expect(f.outside).toEqual([]);
  });

  it('帯の高さの既定は今の屋外の式(0.26×高さ)と同じ値', () => {
    expect(VF_DEFAULT_BAND_H).toBeCloseTo(VF_DEFAULT_WIN_TOTAL_H * 0.26, 9);
  });

  it.each(DEVICES)('%i×%i: 窓の大きさ・帯の高さはどの端末でも同じ / 窓ははみ出さない / 上寄せ・左右中央', (w, h) => {
    const f = computeViewFrame(w, h);
    expect(f.win.w).toBe(VF_DEFAULT_PARAMS.winW);
    // 窓の高さ = 窓の全高か画面の高さの低い方(縦の短い画面は下が削れる)。必ず見せる高さ(VF_CORE_H)は割らない。
    expect(f.win.h).toBeCloseTo(Math.min(viewFrameWinH(VF_DEFAULT_PARAMS), f.logicalH), 9);
    expect(f.win.h).toBeGreaterThanOrEqual(Math.min(VF_CORE_H, viewFrameWinH(VF_DEFAULT_PARAMS)) - 1e-6);
    expect(f.bandH).toBe(VF_DEFAULT_PARAMS.bandH);
    // はみ出さない: 窓が論理画面の内側
    expect(f.win.x).toBeGreaterThanOrEqual(-1e-9);
    expect(f.win.x + f.win.w).toBeLessThanOrEqual(f.logicalW + 1e-9);
    expect(f.win.y + f.win.h).toBeLessThanOrEqual(f.logicalH + 1e-9);
    // 少なくとも一辺はぴったり(余りは片方の軸だけ)
    const fitW = Math.abs(f.logicalW - f.win.w) < 1e-6;
    const fitH = Math.abs(f.logicalH - f.win.h) < 1e-6;
    expect(fitW || fitH).toBe(true);
    expect(f.win.y).toBe(0);
    expect(f.win.x).toBeCloseTo((f.logicalW - f.win.w) / 2, 9);
    // 論理画面 × 倍率 = 実画面
    expect(f.logicalW * f.scale).toBeCloseTo(w, 6);
    expect(f.logicalH * f.scale).toBeCloseTo(h, 6);
  });

  it('外側: 横長は左右(同じ幅)、縦長は下だけ', () => {
    const wide = computeViewFrame(1280, 720);
    expect(wide.outside.length).toBe(2);
    expect(wide.outside[0].w).toBeCloseTo(wide.outside[1].w, 9);
    const tall = computeViewFrame(360, 800);
    expect(tall.outside.length).toBe(1);
    expect(tall.outside[0].y).toBeCloseTo(tall.win.h, 9);
  });

  it('ツマミ: viewframe=1 でなければ null。値は範囲に丸める', () => {
    expect(parseViewFrameParams('')).toBeNull();
    expect(parseViewFrameParams('?viewframe=0')).toBeNull();
    expect(parseViewFrameParams('?viewframe=1')).toEqual(VF_DEFAULT_PARAMS);
    const p = parseViewFrameParams('?viewframe=1&vfband=270&vfdark=5&vfw=abc&vfrecede=1')!;
    expect(p.bandH).toBe(270);
    expect(p.dark).toBe(1);
    expect(p.winW).toBe(VF_DEFAULT_PARAMS.winW);
    expect(p.recede).toBe(true);
  });
});

describe('横画面の窓(社長 2026-12-03「横持ち推薦で進めて」=960×540)', () => {
  const land = viewFrameParamsFor(VF_DEFAULT_PARAMS, true);
  it('縦持ちは今の窓のまま・横長は 960×540(帯は今の PC と同じ 168)', () => {
    expect(viewFrameParamsFor(VF_DEFAULT_PARAMS, false)).toBe(VF_DEFAULT_PARAMS);
    expect(land.winW).toBe(VF_LAND_WIN_W);
    expect(viewFrameWinH(land)).toBeCloseTo(VF_LAND_WIN_H, 9);
    expect(land.bandH).toBe(VF_LAND_BAND_H);
    expect(VF_LAND_BAND_H).toBe(168);
  });
  it('16:9(1280×720)は今の PC の見え方と同じ(倍率・論理寸法・外側なし)', () => {
    const now = computeViewport(1280, 720);
    const f = computeViewFrame(1280, 720, land);
    expect(f.scale).toBeCloseTo(now.scale, 9);
    expect(f.logicalW).toBeCloseTo(now.logicalW, 6);
    expect(f.logicalH).toBeCloseTo(now.logicalH, 6);
    expect(f.outside).toEqual([]);
  });
  it('折りたたみの横持ち(951×537)は縦540の窓が画面の高さに収まる=引き過ぎない', () => {
    const f = computeViewFrame(951, 537, land);
    expect(f.scale).toBeCloseTo(Math.min(951 / 960, 537 / 540), 9);
    expect(f.logicalH).toBeLessThan(560);
  });
});

