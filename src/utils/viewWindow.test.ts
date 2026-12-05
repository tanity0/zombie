import { describe, expect, it } from 'vitest';
import {
  realScreenRect, realScreenSize, realScreenSurplus, growHalfToRealScreen, growViewRectToRealScreen, withRealScreenReach,
  renderCameraOf, renderLocalToCameraLocal,
} from './viewWindow';
import { computeViewFrame, viewFrameParamsFor, VF_DEFAULT_PARAMS } from './viewFrame';
import { screenToCameraLocal } from './viewTransform';
import { renderedViewRect } from './spawnRefill';
import { generateEnemy, OFFSCREEN_SPAWN_MARGIN, type SpawnBoundsProj } from './enemyUtils';
import { projFrameBase, projGroundPersp, type ProjFrameBaseParams } from './projGameView';
import { farBackdropHeightFor } from './spawnRefill';
import type { Player } from '../types/game';

// research/VIEWPORT_FRAME.md §9-5・§9-6: 窓(gameBounds・store のカメラ)と実画面(描画・湧き・回収)の2本の物差し。
const frameOf = (w: number, h: number) => computeViewFrame(w, h, viewFrameParamsFor(VF_DEFAULT_PARAMS, w >= h));
const srcOf = (w: number, h: number) => {
  const f = frameOf(w, h);
  return { f, v: { gameBounds: { width: f.win.w, height: f.win.h }, winX: f.win.x, winY: f.win.y } };
};

describe('実画面の矩形(湧き・回収の1本)', () => {
  it.each([[703, 793], [951, 537], [820, 1180], [1180, 820], [405, 1038], [375, 667], [393, 852]] as Array<[number, number]>)(
    '%i×%i: 実画面の矩形 = store のカメラ −(winX, winY)・実画面の論理寸法(中心は窓と同じ)', (w, h) => {
      const { f, v } = srcOf(w, h);
      const r = realScreenRect(1000, 2000, v);
      expect(r.x).toBeCloseTo(1000 - f.win.x, 9);
      expect(r.y).toBeCloseTo(2000 - f.win.y, 9);
      expect(r.w).toBeCloseTo(f.logicalW, 6);
      expect(r.h).toBeCloseTo(f.logicalH, 6);
      expect(r.x + r.w / 2).toBeCloseTo(1000 + f.win.w / 2, 6);
      expect(r.y + r.h / 2).toBeCloseTo(2000 + f.win.h / 2, 6);
      expect(realScreenSize(v).width).toBeCloseTo(f.logicalW, 6);
      expect(renderCameraOf(1000, 2000, v)).toEqual({ x: r.x, y: r.y });
    },
  );
  it('窓=画面(winX/winY 未設定=テスト・ボット)は今の値そのもの', () => {
    const v = { gameBounds: { width: 405, height: 720 } };
    expect(realScreenSurplus(v)).toEqual({ x: 0, y: 0 });
    expect(growHalfToRealScreen(500, 600, v, 2.5)).toEqual({ halfW: 500, halfH: 600 });
    const b = { width: 405, height: 720 };
    expect(withRealScreenReach(b, v, 2)).toBe(b);
    const rr = { left: 1, top: 2, right: 3, bottom: 4 };
    expect(growViewRectToRealScreen(rr, v, 0.5)).toBe(rr);
  });
  it('窓の矩形を実画面へ広げる量は倍率込み(回収=1/0.4・描画が映す矩形=1/z)', () => {
    const { f, v } = srcOf(703, 793);
    expect(growHalfToRealScreen(100, 100, v, 2.5).halfW).toBeCloseTo(100 + f.win.x * 2.5, 9);
    // 描画が映す矩形(横=中央・縦=地平線の支点)を実画面で直接出した物と一致する
    const z = 0.6;
    const win = renderedViewRect(1000, 2000, f.win.w, f.win.h, z);
    const grown = growViewRectToRealScreen(win, v, z);
    const cx = 1000 + f.win.w / 2;
    expect(grown.left).toBeCloseTo(cx - f.logicalW / 2 / z, 6);
    expect(grown.right).toBeCloseTo(cx + f.logicalW / 2 / z, 6);
  });
  it('縦に長い画面: 描画の地平線支点の引きでも、実画面の上下は窓の矩形を winY/z ずつ広げた物', () => {
    const { f, v } = srcOf(405, 1038);
    const z = 0.4;
    const band = farBackdropHeightFor(f.win.h);
    const camY = 2000;
    const grown = growViewRectToRealScreen(renderedViewRect(1000, camY, f.win.w, f.win.h, z), v, z);
    // 実画面: 描画のカメラ camY − winY・地平線 = winY + 帯(画面)→ 上端 = (camY − winY) + (winY + band) − (winY + band)/z
    expect(grown.top).toBeCloseTo(camY + band - (f.win.y + band) / z, 6);
    expect(grown.bottom).toBeCloseTo(camY + band + (f.logicalH - f.win.y - band) / z, 6);
  });
});

describe('画面→世界の換算(§9-6 の3)', () => {
  it('実画面の論理座標のまま渡し、返り値は「世界 − store のカメラ」', () => {
    const { f } = srcOf(703, 793);
    // 描画: worldGroup の拡大 z・位置 (offX, offY)。描画のカメラ = store − winX/winY。
    const z = 0.8, offX = 30, offY = -12;
    const t = { zoom: z, offX, offY, winX: f.win.x, winY: f.win.y };
    // 窓の左上の画面点(winX, winY)を指した時、等倍・ずらし無しなら store のカメラ(=0)
    expect(screenToCameraLocal(f.win.x, f.win.y, { zoom: 1, offX: 0, offY: 0, winX: f.win.x, winY: f.win.y })).toEqual({ x: 0, y: 0 });
    // 一般: 世界 = 描画のカメラ + (sx − off)/z → 世界 − store のカメラ = (sx − off)/z − winX
    const p = screenToCameraLocal(500, 300, t);
    expect(p.x).toBeCloseTo((500 - offX) / z - f.win.x, 9);
    expect(p.y).toBeCloseTo((300 - offY) / z - f.win.y, 9);
    expect(renderLocalToCameraLocal(10, 20, 3, 4)).toEqual({ x: 7, y: 16 });
  });
  it('窓=画面(winX/winY 無し)は今の式と同じ', () => {
    expect(screenToCameraLocal(100, 50, { zoom: 2, offX: 10, offY: 20 })).toEqual({ x: 45, y: 15 });
  });
});

describe('湧きは実画面の外(§9-5 ①)・辺の重みは窓のまま', () => {
  const player = { x: 5000, y: 5000, width: 30, height: 40, lastDirection: { x: 0, y: -1 } } as unknown as Player;
  it.each([[703, 793], [820, 1180], [405, 1038], [1180, 820], [951, 537], [375, 667]] as Array<[number, number]>)(
    '%i×%i: 200回の湧きがすべて実画面の外 margin 以上', (w, h) => {
      const { f, v } = srcOf(w, h);
      const sb: SpawnBoundsProj = withRealScreenReach({ width: f.win.w, height: f.win.h }, v);
      const halfRW = f.logicalW / 2, halfRH = f.logicalH / 2;
      for (let i = 0; i < 200; i++) {
        const e = generateEnemy(0, player, sb, 'zombie', null, 0);
        const dx = Math.abs(e.x - player.x), dy = Math.abs(e.y - player.y);
        // 右/左の辺 or 上/下の辺のどちらかで、実画面の縁から margin 以上離れている
        const outX = dx >= halfRW + OFFSCREEN_SPAWN_MARGIN - 1e-6;
        const outY = dy >= halfRH + OFFSCREEN_SPAWN_MARGIN - 1e-6;
        expect(outX || outY).toBe(true);
      }
    },
  );
});

describe('投影の入力を2つに分ける(§9-6 の1)', () => {
  const base = (over: Partial<ProjFrameBaseParams>): ProjFrameBaseParams => ({
    persp: projGroundPersp(), camX: 0, camY: 1000, screenW: 405, screenH: 878, farH: farBackdropHeightFor(878), viewH: 878,
    playerH: 40, playerFootY: 1500, camZoom: 1, camDown: 0.06, zref: 2, near: true, att: null, farStart: 1200, farEnd: 1500, overscan: 2.5,
    ...over,
  });
  it('縦に長い画面: 描画(実画面・描画のカメラ・形は窓)の基準点/基準行/行の高さはゲーム側(窓)と同じ', () => {
    const { f } = srcOf(405, 1038);
    const band = farBackdropHeightFor(f.win.h);
    const game = projFrameBase(null, base({ screenW: f.win.w, screenH: f.win.h, farH: band, viewH: f.win.h }));
    const render = projFrameBase(null, base({
      camX: 0 - f.win.x, camY: 1000 - f.win.y, screenW: f.logicalW, screenH: f.logicalH, farH: f.win.y + band, viewH: f.win.h,
      shapeH: f.win.y + f.win.h, viewY: f.win.y,
    }));
    expect(render.table.stripH).toBeCloseTo(game.table.stripH, 9);
    expect(render.input.lRef).toBeCloseTo(game.input.lRef, 9);
    expect(render.input.wRef).toBeCloseTo(game.input.wRef, 9);
    expect(render.input.tStd).toBeCloseTo(game.input.tStd, 9);
  });
  it('窓=画面(393×852): shapeH/viewY を渡しても今と同じ値', () => {
    const now = projFrameBase(null, base({}));
    const vf = projFrameBase(null, base({ shapeH: 878, viewY: 0 }));
    expect(vf.input).toEqual(now.input);
    expect(vf.table.stripH).toBe(now.table.stripH);
  });
});
