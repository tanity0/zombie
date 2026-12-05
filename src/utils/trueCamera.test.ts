// 本物のカメラ版(`?cam=1`)段1「式と判定を1本に」の受け入れ条件(research/TRUE_CAMERA.md §5 段1-2〜1-6)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  makeProjFrame, makeProjPoint, makeProjUnprojectOut, projectInto, projLocalYOfWorld, projScaleAtLocal, projUnprojectInto, projWorldYOfLocal,
  groundStripTile,
} from './perspectiveProjection';
import {
  projCamPersp, projCamAttentionFloor, projCamFarFade, projFrameBase, projGameZoomPlacement, projGroundPersp, PROJ_GAME_OVERSCAN,
  type ProjFrameBaseParams,
} from './projGameView';
import { farBackdropHeightFor } from './spawnRefill';
import { horizonForestFootLocalY, HORIZON_FOREST_UP_BY_STAGE } from './horizonForestLine';
import { horizonActorFadePx } from '../pixi/renderSpec';

const DOWN = 0.08;
const PH = 64;
const RS = [1.0, 1.5, 2.2];
const ZS = [1, 0.7, 0.4];

/** スマホ縦(430×932)・ステージ1 の地平線の値(ゲームの画面と同じ式)。 */
const horizonOf = (W: number, H: number, farKey: string, stageId: string) => {
  const farH = farBackdropHeightFor(H);
  return {
    farH,
    horizonLocal: horizonForestFootLocalY({ screenH: H, farH, farKey, stage5: farKey === 'stage5', lab: false, upPx: HORIZON_FOREST_UP_BY_STAGE[stageId] ?? 0 }),
    fadePx: horizonActorFadePx(H, W),
  };
};

const params = (W: number, H: number, farH: number, z: number, persp: ProjFrameBaseParams['persp'], near: boolean,
  extra: Partial<ProjFrameBaseParams> = {}): ProjFrameBaseParams => ({
  persp, camX: 0, camY: -500, screenW: W, screenH: H, farH, viewH: H, playerH: PH, playerFootY: 0,
  camZoom: z, camDown: DOWN, zref: 2, near, att: null, farStart: 1200, farEnd: 1500, overscan: PROJ_GAME_OVERSCAN, ...extra,
});

describe('本物のカメラ版 段1-2: ピンホールの式(projCamPersp を直接渡す)', () => {
  const W = 430, H = 932;
  const hz = horizonOf(W, H, '', 'stage-1');
  for (const r of RS) for (const z of ZS) {
    it(`r=${r} z=${z}`, () => {
      const camP = params(W, H, hz.farH, z, projCamPersp(r), false);
      const base = projFrameBase(null, camP);
      const wg = projGameZoomPlacement(z, W, H, hz.farH);
      const f = makeProjFrame({ ...base.input, ...wg });
      const todayBase = projFrameBase(null, params(W, H, hz.farH, z, projGroundPersp(), true));
      const ft = makeProjFrame({ ...todayBase.input, ...wg });
      const lRef = f.lRef;
      // 主人公の足元が基準行・倍率 1。
      expect(Math.abs(projScaleAtLocal(f, lRef) - 1)).toBeLessThanOrEqual(0.001);
      const pFoot = projectInto(f, f.cxw + 30, f.wRef, makeProjPoint());
      const pFootT = projectInto(ft, ft.cxw + 30, ft.wRef, makeProjPoint());
      expect(Math.abs((wg.wgY + z * (pFoot.y - f.camY)) - (wg.wgY + z * (pFootT.y - ft.camY)))).toBeLessThanOrEqual(0.5);
      // 範囲: farEnd の行 〜 画面下端。
      const far = projCamFarFade({
        viewW: W, viewH: H, farH: hz.farH, playerH: PH, camZoom: z, viewZoom: z, camDown: DOWN, zref: 2,
        horizonLocal: hz.horizonLocal, fadePx: hz.fadePx, camFar: 'match', todayFarStart: 1200, todayFarEnd: 1500,
      });
      const lFar = projLocalYOfWorld(f, f.wRef - far.farEnd);
      const lBot = (H - wg.wgY) / z - hz.farH;
      expect(lFar).toBeGreaterThan(0);
      expect(lBot).toBeGreaterThan(lRef);
      const out = makeProjUnprojectOut();
      const pt = makeProjPoint();
      let worstS = 0, worstW = 0, worstA = 0, worstRt = 0;
      for (let k = 0; k <= 200; k++) {
        const l = lFar + ((lBot - lFar) * k) / 200;
        const s = projScaleAtLocal(f, l);
        worstS = Math.max(worstS, Math.abs(s - l / lRef));
        const dW = projWorldYOfLocal(f, l) - f.wRef;
        worstW = Math.max(worstW, Math.abs(dW - r * lRef * (1 - lRef / l)));
        // 地面の円の縦横比(縦の詰め ÷ 横の倍率)= s/r。
        const h = 4;
        const dWdl = (projWorldYOfLocal(f, l + h) - projWorldYOfLocal(f, l - h)) / (2 * h);
        const aspect = 1 / dWdl / s;
        worstA = Math.max(worstA, Math.abs(aspect / (s / r) - 1));
        // 往復(画面 → world → 画面 → world)。
        const wx = f.cxw + (k % 7 - 3) * 57;
        const wy = projWorldYOfLocal(f, l);
        const p = projectInto(f, wx, wy, pt);
        const sx = f.wgX + f.wgScale * (p.x - f.camX), sy = f.wgY + f.wgScale * (p.y - f.camY);
        projUnprojectInto(f, sx, sy, 0, out);
        worstRt = Math.max(worstRt, Math.hypot(out.x - wx, out.y - wy));
      }
      expect(worstS).toBeLessThanOrEqual(0.001);
      expect(worstW).toBeLessThanOrEqual(0.5);
      expect(worstA).toBeLessThanOrEqual(0.01);
      expect(worstRt).toBeLessThanOrEqual(0.01);
      // 模様の細かさ(主人公の行): 横は今と ±1%・縦は今の 1/r ±1%。
      const i = Math.round(lRef / base.table.stripH - 0.5);
      const gc = groundStripTile(f, i, 256, 256, 1000);
      const gt = groundStripTile(ft, i, 256, 256, 1000);
      expect(Math.abs(gc.tileScaleX / gt.tileScaleX - 1)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(gc.tileScaleY * r / gt.tileScaleY - 1)).toBeLessThanOrEqual(0.01);
    });
  }
});

describe('本物のカメラ版 段1-6: アテンションの下限', () => {
  const W = 430, H = 932;
  const hz = horizonOf(W, H, '', 'stage-1');
  for (const r of RS) {
    it(`r=${r}: 主人公が今の式より大きくならない・組の関係`, () => {
      const p0 = params(W, H, hz.farH, 1, projCamPersp(r), false);
      const b0 = projFrameBase(null, p0);
      const stripH = b0.table.stripH;
      const lRef0 = b0.input.lRef;
      for (const lt of [0, -40, -400, stripH, 68, lRef0]) {
        const att = { y: p0.camY + hz.farH + lt, env: 1 };
        // 主人公の足元を素の基準行に置く。
        const playerFootY = p0.camY + hz.farH + lRef0;
        const pc = { ...p0, playerFootY, att };
        const bc = projFrameBase(null, pc);
        const fc = makeProjFrame(bc.input);
        const sCam = projectInto(fc, fc.cxw, playerFootY, makeProjPoint()).s;
        const bt = projFrameBase(null, { ...pc, persp: projGroundPersp(), near: false });
        const ft = makeProjFrame(bt.input);
        const sToday = projectInto(ft, ft.cxw, playerFootY, makeProjPoint()).s;
        expect(Number.isFinite(sCam) && sCam > 0).toBe(true);
        expect(sCam).toBeLessThanOrEqual(sToday * 1.01);
        expect(bc.input.wRef - p0.camY - hz.farH).toBeCloseTo(bc.input.lRef, 9);
        expect(bc.todayTable).not.toBeNull();
      }
    });
  }
  it('押さえていない時(ℓ_refAtt が十分深い)は今と同じ「注目点が s=1」', () => {
    expect(projCamAttentionFloor(300, 312, 1.0, 1.5, 9.58)).toBeCloseTo(312, 6);
    expect(projCamAttentionFloor(400, 312, 0.9, 1.5, 9.58)).toBe(400);
  });
  it('下限が掛かり始める/外れるフレームで、注目点の画面Yの変化が前後のフレームと ±0.5px', () => {
    const r = 1.5;
    const p0 = params(W, H, hz.farH, 1, projCamPersp(r), false);
    const b0 = projFrameBase(null, p0);
    const lRef0 = b0.input.lRef;
    const playerFootY = p0.camY + hz.farH + lRef0;
    const attY = p0.camY + hz.farH + 20; // 浅い注目点(下限が掛かる)
    const N = 240;
    const ys: number[] = [], active: boolean[] = [];
    let tbl = null, tod = null;
    for (let k = 0; k <= N; k++) {
      const u = k / N;
      const env = u < 0.5 ? u * 2 : (1 - u) * 2; // 寄り→戻り
      const bc = projFrameBase(tbl, { ...p0, playerFootY, att: { y: attY, env } }, tod);
      tbl = bc.table; tod = bc.todayTable;
      const raw = lRef0 + (20 - lRef0) * env;
      active.push(bc.input.lRef > raw + 1e-9);
      const f = makeProjFrame(bc.input);
      ys.push(projectInto(f, f.cxw, attY, makeProjPoint()).y);
    }
    let checked = 0;
    for (let k = 2; k < N - 1; k++) {
      if (active[k] !== active[k - 1]) {
        const dPrev = ys[k - 1] - ys[k - 2], dCur = ys[k] - ys[k - 1], dNext = ys[k + 1] - ys[k];
        expect(Math.abs(dCur - dPrev)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(dNext - dCur)).toBeLessThanOrEqual(0.5);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  });
});

// ---- 旗を立てるテスト(段1-3・1-4・1-5): 旗は読み込み時に決まる=window を差し替えて読み込み直す ----
const loadWith = async (search: string) => {
  vi.stubGlobal('window', { location: { search } });
  vi.resetModules();
  const flag = await import('./projFlag');
  const gv = await import('./projGameView');
  const cv = await import('./projCamView');
  const bf = await import('./bossFraming');
  const pp = await import('./perspectiveProjection');
  const aim = await import('./projAimSnap');
  const cz = await import('./cameraZoom');
  return { flag, gv, cv, bf, pp, aim, cz };
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const SIZES: [number, number][] = [[405, 878], [375, 667], [1280, 720]];
const STAGES: { id: string; farKey: string }[] = [{ id: 'stage-1', farKey: '' }, { id: 'stage-4', farKey: 'snow' }, { id: 'stage-5', farKey: 'stage5' }];

describe('本物のカメラ版 段1-3: 描画・ゲームの画面・ボスの枠取りが同じ式', () => {
  for (const search of ['?proj=1&cam=1&camfov=std', '?proj=1&cam=1&camfov=wide', '?proj=1']) {
    it(`${search}: 3者の ℓ・表示x・farStart・farEnd が一致・照準の写しで表を作り直さない`, async () => {
      const m = await loadWith(search);
      const cam = search.includes('cam=1');
      expect(m.flag.CAM_ON).toBe(cam);
      for (const [W, H] of SIZES) for (const z of ZS) for (const st of STAGES) {
        const upPx = HORIZON_FOREST_UP_BY_STAGE[st.id] ?? 0;
        const v = m.bf.bossVertFrameFor({ width: W, height: H }, DOWN, st.farKey, upPx, true, PH);
        const bp = m.bf.projVertFrameParams(W, H, v, PH, -120, z);
        const fBoss = m.pp.makeProjFrame(m.gv.projFrameBase(null, bp).input);
        const pix = m.cv.projFrameBaseParamsFor({
          scene: 'outdoor', tutorial: false, camX: bp.camX, camY: bp.camY, screenW: W, screenH: H, farH: farBackdropHeightFor(H),
          viewW: W, viewH: H, shapeH: H, viewY: 0, playerH: PH, playerFootY: bp.playerFootY, camZoom: z, viewZoom: z, camDown: DOWN,
          downFracAt: (zz: number) => m.cz.zoomCameraDownFrac(DOWN, zz), att: null, farRefY: undefined, overscan: PROJ_GAME_OVERSCAN,
          farKey: st.farKey, upPx,
        });
        const fPix = m.pp.makeProjFrame(m.gv.projFrameBase(null, pix).input);
        const tri = m.cv.projCamTriple('outdoor', { viewW: W, viewH: H, playerH: PH, camZoom: z, viewZoom: z, camDown: DOWN, farKey: st.farKey, upPx });
        const hz = m.cv.projOutdoorHorizon(W, H, st.farKey, upPx);
        const views = m.gv.rebuildProjGameViews({
          camX: bp.camX, camY: bp.camY, playerCamX: bp.camX, playerCamY: bp.camY, viewW: W, viewH: H, viewZoom: z, playerH: PH,
          playerFootY: bp.playerFootY, camZoom: z, camDown: DOWN, zref: m.flag.PROJ_ZREF, near: tri.near, farStart: tri.farStart, farEnd: tri.farEnd,
          att: null, horizonLocal: hz.horizonLocal, fadePx: hz.fadePx,
        }, hz.farH);
        const fGame = views.cam.f;
        expect(fBoss.table.p.camR).toBe(cam ? m.flag.CAM_R : undefined);
        expect(fPix.table.p).toBe(fBoss.table.p);
        expect(fGame.table.p).toBe(fBoss.table.p);
        for (const f of [fPix, fGame]) {
          expect(Math.abs(f.farStart - fBoss.farStart)).toBeLessThanOrEqual(1e-9);
          expect(Math.abs(f.farEnd - fBoss.farEnd)).toBeLessThanOrEqual(1e-9);
        }
        if (!cam) { expect(fBoss.farEnd).toBe(m.flag.PROJ_FAR_END); expect(fBoss.farStart).toBe(m.flag.PROJ_FAR_START); }
        // 照準の写し(毎回新しい物)。
        const aim1 = m.aim.projAimFrameFrom(m.aim.projAimFrameScalars(fGame));
        const aim2 = m.aim.projAimFrameFrom(m.aim.projAimFrameScalars(fGame));
        expect(aim2.table).toBe(aim1.table);
        let seed = 12345;
        const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
        const a = m.pp.makeProjPoint(), b = m.pp.makeProjPoint(), c = m.pp.makeProjPoint(), d = m.pp.makeProjPoint();
        for (let k = 0; k < 100; k++) {
          const wx = bp.camX + rnd() * W * 2 - W / 2;
          const wy = bp.playerFootY - fBoss.farEnd * 0.95 + rnd() * (fBoss.farEnd * 0.95 + 300);
          m.pp.projectInto(fBoss, wx, wy, a); m.pp.projectInto(fPix, wx, wy, b); m.pp.projectInto(fGame, wx, wy, c); m.pp.projectInto(aim2, wx, wy, d);
          for (const q of [b, c, d]) {
            expect(Math.abs(q.l - a.l)).toBeLessThanOrEqual(1e-9);
            expect(Math.abs(q.x - a.x)).toBeLessThanOrEqual(1e-9);
          }
        }
      }
    });
  }
  it('チュートリアルはカメラ版の対象外(描画の組み立て口)', async () => {
    const m = await loadWith('?proj=1&cam=1');
    expect(m.cv.projCamSceneOf('outdoor', true)).toBeNull();
    expect(m.gv.projGroundPersp(m.cv.projCamSceneOf('outdoor', true)).camR).toBeUndefined();
    expect(m.gv.projGroundPersp('lab').camR).toBeUndefined(); // ★#5: 研究所は段1では入れない
    expect(m.flag.projNearFor('lab')).toBe(m.flag.PROJ_NEAR);
    expect(m.flag.projNearFor('outdoor')).toBe(false);
  });
  it('画角のつまみ: wide/std/tele と数・camr の上書き・camfar', async () => {
    expect((await loadWith('?proj=1&cam=1')).flag.CAM_R).toBe(1.5);
    expect((await loadWith('?proj=1&cam=1&camfov=wide')).flag.CAM_R).toBe(1.0);
    expect((await loadWith('?proj=1&cam=1&camfov=tele')).flag.CAM_R).toBe(2.2);
    expect((await loadWith('?proj=1&cam=1&camfov=2.2')).flag.CAM_R).toBe(2.2);
    expect((await loadWith('?proj=1&cam=1&camfov=tele&camr=1.8')).flag.CAM_R).toBe(1.8);
    expect((await loadWith('?proj=1&cam=1')).flag.CAM_FAR).toBe('match');
    const m = await loadWith('?proj=1&cam=1&camfar=1500');
    expect(m.flag.CAM_FAR).toBe(1500);
    const far = m.gv.projFarFadeFor('outdoor', {
      viewW: 405, viewH: 878, farH: 300, playerH: PH, camZoom: 1, viewZoom: 1, camDown: DOWN, zref: 2, horizonLocal: 200, fadePx: 120,
    });
    expect(far).toEqual({ farStart: 1200, farEnd: 1500 });
    expect((await loadWith('?cam=1')).flag.CAM_ON).toBe(false); // ?proj が立たない所では立たない
  });
});

describe('本物のカメラ版 段1-4: 北の見える距離(★#2=A)の正解は今のゲームの画面', () => {
  it('ステージ1/4/5 × ズーム 1/0.7/0.4 × 端末3種で差 0.5px・アテンションで変わらない', async () => {
    const m = await loadWith('?proj=1'); // 今のコード(カメラなし)
    for (const [W, H] of SIZES) for (const z of ZS) for (const st of STAGES) {
      const upPx = HORIZON_FOREST_UP_BY_STAGE[st.id] ?? 0;
      const hz = m.cv.projOutdoorHorizon(W, H, st.farKey, upPx);
      const camY = -1000;
      const run = (att: { y: number; env: number } | null) => {
        const views = m.gv.rebuildProjGameViews({
          camX: 0, camY, playerCamX: 0, playerCamY: camY, viewW: W, viewH: H, viewZoom: z, playerH: PH,
          playerFootY: camY + H / 2 + H * m.cz.zoomCameraDownFrac(DOWN, z) + PH / 2, camZoom: z, camDown: DOWN, zref: m.flag.PROJ_ZREF,
          near: m.flag.PROJ_NEAR, farStart: m.flag.PROJ_FAR_START, farEnd: m.flag.PROJ_FAR_END, att, horizonLocal: hz.horizonLocal, fadePx: hz.fadePx,
        }, hz.farH);
        const gp = views.player;
        const foot = camY + H / 2 + H * m.cz.zoomCameraDownFrac(DOWN, z) + PH / 2;
        return foot - m.pp.projWorldYOfLocal(gp.f, m.gv.projGameVisibleRows(gp).lTop);
      };
      const want = run(null);
      const wantAtt = run({ y: camY + 50, env: 1 });
      const far = m.gv.projCamFarFade({
        viewW: W, viewH: H, farH: hz.farH, playerH: PH, camZoom: z, viewZoom: z, camDown: DOWN, zref: 2,
        horizonLocal: hz.horizonLocal, fadePx: hz.fadePx, camFar: 'match', todayFarStart: m.flag.PROJ_FAR_START, todayFarEnd: m.flag.PROJ_FAR_END,
      });
      expect(Math.abs(0.9 * far.farEnd - want)).toBeLessThanOrEqual(0.5);
      expect(wantAtt).toBeCloseTo(want, 9);
      expect(far.farStart).toBeCloseTo(0.8 * far.farEnd, 9);
    }
  });
});

describe('本物のカメラ版 段1-5: 表を作り直さない', () => {
  it('ズーム・アテンションを動かしてもゲームの画面の表と D_today の表が作り直されない・同じ場面で同じ参照', async () => {
    const m = await loadWith('?proj=1&cam=1&camfov=std');
    expect(m.gv.projGroundPersp('outdoor')).toBe(m.gv.projGroundPersp('outdoor'));
    expect(m.gv.projGroundPersp()).toBe(m.gv.projGroundPersp(null));
    const W = 405, H = 878;
    const hz = m.cv.projOutdoorHorizon(W, H, '', 60);
    let tCam: unknown = null, tPlayer: unknown = null, builds0 = -1;
    for (let k = 0; k < 40; k++) {
      const z = 1 - 0.6 * (k / 39);
      const tri = m.cv.projCamTriple('outdoor', { viewW: W, viewH: H, playerH: PH, camZoom: z, viewZoom: z, camDown: DOWN, farKey: '', upPx: 60 });
      const v = m.gv.rebuildProjGameViews({
        camX: 0, camY: -1000 + k, playerCamX: 0, playerCamY: -1000, viewW: W, viewH: H, viewZoom: z, playerH: PH, playerFootY: -500,
        camZoom: z, camDown: DOWN, zref: 2, near: tri.near, farStart: tri.farStart, farEnd: tri.farEnd,
        att: k % 3 === 0 ? null : { y: -900 + k * 5, env: (k % 10) / 10 }, horizonLocal: hz.horizonLocal, fadePx: hz.fadePx,
      }, hz.farH);
      if (k === 0) { tCam = v.cam.f.table; tPlayer = v.player.f.table; builds0 = m.gv.camFarTableBuilds(); }
      expect(v.cam.f.table).toBe(tCam);
      expect(v.player.f.table).toBe(tPlayer);
    }
    expect(m.gv.camFarTableBuilds()).toBe(builds0);
  });
});
