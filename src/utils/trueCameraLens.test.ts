// 画角の演出(`?cam=1&camfx=`)段A「r を動かす配線」の受け入れ条件(research/TRUE_CAMERA.md §9-5 段A)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { farBackdropHeightFor, RETIRE_ZOOM_HOLD_MS } from './spawnRefill';
import { HORIZON_FOREST_UP_BY_STAGE } from './horizonForestLine';

const DOWN = 0.08;
const PH = 28;
const ZS = [1, 0.7, 0.4];
const SIZES: [number, number][] = [[405, 878], [375, 667], [1280, 720]];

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
  const link = await import('./camLensLink');
  return { flag, gv, cv, bf, pp, aim, cz, link };
};
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

type M = Awaited<ReturnType<typeof loadWith>>;

/** ゲームの画面(屋外・ステージ1)を今の r で組む。 */
const gameViews = (m: M, W: number, H: number, z: number, rNow: number | undefined, rAlts?: number[]) => {
  const tri = m.cv.projCamTriple('outdoor', { viewW: W, viewH: H, playerH: PH, camZoom: z, viewZoom: z, camDown: DOWN, farKey: '', upPx: HORIZON_FOREST_UP_BY_STAGE['stage-1'] ?? 0 });
  const hz = m.cv.projOutdoorHorizon(W, H, '', HORIZON_FOREST_UP_BY_STAGE['stage-1'] ?? 0);
  const camY = -H / 2 - H * m.cz.zoomCameraDownFrac(DOWN, z);
  return m.gv.rebuildProjGameViews({
    camX: -W / 2, camY, playerCamX: -W / 2, playerCamY: camY, viewW: W, viewH: H, viewZoom: z, playerH: PH, playerFootY: PH / 2,
    camZoom: z, camDown: DOWN, zref: m.flag.PROJ_ZREF, near: tri.near, farStart: tri.farStart, farEnd: tri.farEnd, att: null,
    horizonLocal: hz.horizonLocal, fadePx: hz.fadePx,
    ...(rNow !== undefined ? { rNow } : {}), ...(rAlts ? { rAlts } : {}),
  }, hz.farH);
};

describe('画角の演出 段A-10: camfx の読み', () => {
  it('1/true/on=台本・demo=試し・0/無し/それ以外=切る・?cam が無ければ切る', async () => {
    expect((await loadWith('?proj=1&cam=1&camfx=1')).flag.CAM_FX_MODE).toBe('on');
    expect((await loadWith('?proj=1&cam=1&camfx=true')).flag.CAM_FX_MODE).toBe('on');
    expect((await loadWith('?proj=1&cam=1&camfx=on')).flag.CAM_FX_MODE).toBe('on');
    expect((await loadWith('?proj=1&cam=1&camfx=demo')).flag.CAM_FX_MODE).toBe('demo');
    expect((await loadWith('?proj=1&cam=1&camfx=0')).flag.CAM_FX_MODE).toBe('off');
    expect((await loadWith('?proj=1&cam=1&camfx=x')).flag.CAM_FX_MODE).toBe('off');
    expect((await loadWith('?proj=1&cam=1')).flag.CAM_FX_MODE).toBe('off');
    expect((await loadWith('?proj=1&camfx=1')).flag.CAM_FX_MODE).toBe('off');
    // 基準 r: ★#6=A 広角 1.0(camr/camfov を明示した時はその値)。
    expect((await loadWith('?proj=1&cam=1&camfx=1')).flag.CAM_FX_BASE_R).toBe(1.0);
    expect((await loadWith('?proj=1&cam=1&camfx=1&camfov=std')).flag.CAM_FX_BASE_R).toBe(1.5);
    // ★#18(遠景も動く版で決定): camfx が立っていれば既定 0.3 乗・?camfxbg=0 で切れる・数はその指数・camfx が切れていれば 0。
    expect((await loadWith('?proj=1&cam=1&camfx=1')).flag.CAM_FX_BG_EXP).toBe(0.3);
    expect((await loadWith('?proj=1&cam=1&camfx=demo')).flag.CAM_FX_BG_EXP).toBe(0.3);
    expect((await loadWith('?proj=1&cam=1&camfx=1&camfxbg=1')).flag.CAM_FX_BG_EXP).toBe(0.3);
    expect((await loadWith('?proj=1&cam=1&camfx=1&camfxbg=0.5')).flag.CAM_FX_BG_EXP).toBe(0.5);
    expect((await loadWith('?proj=1&cam=1&camfx=1&camfxbg=0')).flag.CAM_FX_BG_EXP).toBe(0);
    expect((await loadWith('?proj=1&cam=1&camfx=1&camfxbg=false')).flag.CAM_FX_BG_EXP).toBe(0);
    expect((await loadWith('?proj=1&cam=1&camfxbg=1')).flag.CAM_FX_BG_EXP).toBe(0);
    expect((await loadWith('?proj=1&cam=1')).flag.CAM_FX_BG_EXP).toBe(0);
    expect((await loadWith('')).flag.CAM_FX_BG_EXP).toBe(0);
  });
});

describe('画角の演出 段A-9: 場面の門と戻し', () => {
  it('?camfx 無しは rNow が undefined(段1とビット単位で同じ枠)', async () => {
    const m = await loadWith('?proj=1&cam=1');
    expect(m.link.camLensRFor('outdoor')).toBeUndefined();
    expect(m.link.camLensQuantR()).toBeUndefined();
    expect(m.link.camLensHoldAlts()).toEqual([]);
    expect(m.cv.projCamTriple('outdoor', { viewW: 405, viewH: 878, playerH: PH, camZoom: 1, viewZoom: 1, camDown: DOWN, farKey: '', upPx: 0 }).rNow).toBeUndefined();
    const v = gameViews(m, 405, 878, 1, undefined);
    expect(Number.isNaN(v.cam.f.rNow)).toBe(true);
    expect(v.cam.alts).toBeUndefined();
  });
  it('屋外以外(研究所・洋館・屋内・チュートリアル)は rNow が undefined・resetCamLensLink で基準へ', async () => {
    const m = await loadWith('?proj=1&cam=1&camfx=1');
    m.link.setCamLensLink(1.8, 1000);
    expect(m.link.camLensRFor('outdoor')).toBe(1.8);
    for (const sc of ['lab', 'corridor', 'indoor', null]) expect(m.link.camLensRFor(sc)).toBeUndefined();
    expect(m.cv.projCamSceneOf('outdoor', true)).toBeNull(); // M0
    m.link.resetCamLensLink();
    expect(m.link.getCamLensLink()).toBe(1.0);
    expect(m.link.camLensHoldAlts()).toEqual([]);
    expect(m.link.CAM_LENS_HOLD_MS).toBe(RETIRE_ZOOM_HOLD_MS);
  });
});

describe('画角の演出 段A-2/3: 表を作り直さない・主人公は動かない', () => {
  it('r を 1.0↔2.2 で 20 往復しても表は同じ参照・D_today の表も作り直さない', async () => {
    const m = await loadWith('?proj=1&cam=1&camfx=1');
    const W = 405, H = 878;
    const v0 = gameViews(m, W, H, 1, 1.0);
    const t0 = v0.cam.f.table;
    const far0 = m.gv.camFarTableBuilds();
    for (let k = 0; k < 40; k++) {
      const r = k % 2 === 0 ? 2.2 : 1.0 + (k % 7) * 0.15;
      const v = gameViews(m, W, H, 1, r);
      expect(v.cam.f.table).toBe(t0);
    }
    expect(m.gv.camFarTableBuilds() - far0).toBe(0);
  });
  it('r ∈ [1,2.2] の 50 点 × ズーム {1,0.7,0.4}: 主人公の行の倍率 1±0.001・足元の画面Y の差 ≤0.5px', async () => {
    const m = await loadWith('?proj=1&cam=1&camfx=1');
    for (const [W, H] of SIZES) for (const z of ZS) {
      const ref = gameViews(m, W, H, z, 1.0).player.f;
      const pt = m.pp.makeProjPoint();
      const yRef = m.pp.projectInto(ref, ref.cxw, ref.wRef, pt).y;
      for (let k = 0; k < 50; k++) {
        const r = 1.0 + (1.2 * k) / 49;
        const f = gameViews(m, W, H, z, r).player.f;
        expect(Math.abs(m.pp.projScaleAtLocal(f, f.lRef) - 1)).toBeLessThanOrEqual(0.001);
        const p = m.pp.projectInto(f, f.cxw, f.wRef, pt);
        expect(Math.abs((f.wgY + z * (p.y - f.camY)) - (ref.wgY + z * (yRef - ref.camY)))).toBeLessThanOrEqual(0.5);
      }
    }
  });
});

describe('画角の演出 段A-4: 描画・ゲームの画面・ボスの枠取り・照準が同じ r で一致', () => {
  it('r ∈ {1.0,1.3,1.77,2.2} × 端末3種 × ズーム3種: ℓ と表示x の差 ≤1e-9', async () => {
    const m = await loadWith('?proj=1&cam=1&camfx=1');
    for (const r of [1.0, 1.3, 1.77, 2.2]) {
      m.link.resetCamLensLink();
      m.link.setCamLensLink(r, 0);
      for (const [W, H] of SIZES) for (const z of ZS) {
        const upPx = HORIZON_FOREST_UP_BY_STAGE['stage-1'] ?? 0;
        const v = m.bf.bossVertFrameFor({ width: W, height: H }, DOWN, '', upPx, true, PH);
        const bp = m.bf.projVertFrameParams(W, H, v, PH, -120, z, r);
        const fBoss = m.pp.makeProjFrame(m.gv.projFrameBase(null, bp).input);
        const pix = m.cv.projFrameBaseParamsFor({
          scene: 'outdoor', tutorial: false, camX: bp.camX, camY: bp.camY, screenW: W, screenH: H, farH: farBackdropHeightFor(H),
          viewW: W, viewH: H, shapeH: H, viewY: 0, playerH: PH, playerFootY: bp.playerFootY, camZoom: z, viewZoom: z, camDown: DOWN,
          downFracAt: (zz: number) => m.cz.zoomCameraDownFrac(DOWN, zz), att: null, farRefY: undefined, overscan: m.gv.PROJ_GAME_OVERSCAN,
          farKey: '', upPx,
        });
        expect(pix.rNow).toBe(r);
        const fPix = m.pp.makeProjFrame(m.gv.projFrameBase(null, pix).input);
        const tri = m.cv.projCamTriple('outdoor', { viewW: W, viewH: H, playerH: PH, camZoom: z, viewZoom: z, camDown: DOWN, farKey: '', upPx });
        const hz = m.cv.projOutdoorHorizon(W, H, '', upPx);
        const views = m.gv.rebuildProjGameViews({
          camX: bp.camX, camY: bp.camY, playerCamX: bp.camX, playerCamY: bp.camY, viewW: W, viewH: H, viewZoom: z, playerH: PH,
          playerFootY: bp.playerFootY, camZoom: z, camDown: DOWN, zref: m.flag.PROJ_ZREF, near: tri.near, farStart: tri.farStart, farEnd: tri.farEnd,
          att: null, horizonLocal: hz.horizonLocal, fadePx: hz.fadePx, rNow: tri.rNow,
        }, hz.farH);
        const fGame = views.cam.f;
        const fAim = m.aim.projAimFrameFrom(m.aim.projAimFrameScalars(fGame));
        let seed = 777;
        const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
        const a = m.pp.makeProjPoint(), q = m.pp.makeProjPoint();
        for (let k = 0; k < 100; k++) {
          const wx = bp.camX + rnd() * W * 2 - W / 2;
          const wy = bp.playerFootY - fBoss.farEnd * 0.95 + rnd() * (fBoss.farEnd * 0.95 + 300);
          m.pp.projectInto(fBoss, wx, wy, a);
          for (const f of [fPix, fGame, fAim]) {
            m.pp.projectInto(f, wx, wy, q);
            expect(Math.abs(q.l - a.l)).toBeLessThanOrEqual(1e-9);
            expect(Math.abs(q.x - a.x)).toBeLessThanOrEqual(1e-9);
          }
        }
      }
    }
  });
});

describe('画角の演出 段A-6: アテンションの下限が今の r で効く', () => {
  it('r ∈ {1.0,1.5,2.2}: 押さえた基準行は rNow の r で出す(基準 r と違う時は結果が違う)', async () => {
    const m = await loadWith('?proj=1&cam=1&camfx=1&camfov=std');
    const W = 405, H = 878, farH = farBackdropHeightFor(H);
    for (const r of [1.0, 1.5, 2.2]) {
      const base = {
        persp: m.gv.projGroundPersp('outdoor'), camX: 0, camY: -500, screenW: W, screenH: H, farH, viewH: H, playerH: PH, playerFootY: 0,
        camZoom: 1, camDown: DOWN, zref: 2 as const, near: false, att: { y: -420, env: 1 }, farStart: 1200, farEnd: 1500, overscan: m.gv.PROJ_GAME_OVERSCAN,
      };
      const withR = m.gv.projFrameBase(null, { ...base, rNow: r });
      const persp = m.gv.projCamPersp(r);
      const direct = m.gv.projFrameBase(null, { ...base, persp });
      expect(Math.abs(withR.input.lRef - direct.input.lRef)).toBeLessThanOrEqual(1e-9);
      const f = m.pp.makeProjFrame(withR.input), fd = m.pp.makeProjFrame(direct.input);
      expect(Math.abs(f.syRef - fd.syRef)).toBeLessThanOrEqual(1e-9);
    }
  });
});

describe('画角の演出 段A-7: 湧き・回収(2枚の画面)', () => {
  it('r 1.0↔2.2 の途中16点で濃さ0.5以上に映る点を、保持の2枚(1.0/2.2)が「見えていない」と言わない', async () => {
    const m = await loadWith('?proj=1&cam=1&camfx=1');
    let missedBelow05 = 0, singleMiss = 0;
    for (const [W, H] of SIZES) for (const z of [1, 0.4]) {
      const union = gameViews(m, W, H, z, 1.6, [1.0, 2.2]).cam;
      expect(union.alts?.length).toBe(2);
      const mids = Array.from({ length: 16 }, (_, k) => 1.0 + (1.2 * (k + 0.5)) / 16);
      const views = mids.map(r => gameViews(m, W, H, z, r).cam);
      // 画面の外の縁のまわりの候補 1,000 点(画面の矩形を逆投影した箱の外周 ± 帯)。
      const f = union.f;
      const cx = f.cxw, cy = f.wRef;
      let bad = 0;
      for (let k = 0; k < 1000; k++) {
        const ang = (k / 1000) * Math.PI * 2;
        const rad = 150 + ((k * 37) % 1000);
        const x = cx + Math.cos(ang) * rad * (W / 400) / z, y = cy + Math.sin(ang) * rad / z;
        const seenMid = views.some(v => m.gv.projGameViewContains(v, x, y, 0, 0.5));
        if (seenMid && !m.gv.projGameViewContains(union, x, y, 0, 0.5)) bad++;
        if (seenMid && !m.gv.projGameViewContains({ ...union, alts: undefined }, x, y, 0, 0.5)) singleMiss++;
        const seenFaint = views.some(v => m.gv.projGameViewContains(v, x, y, 0, 0.05));
        if (seenFaint && !m.gv.projGameViewContains(union, x, y, 0, 0.05)) missedBelow05++;
      }
      expect(bad, `${W}x${H} z=${z}`).toBe(0);
    }
    expect(singleMiss).toBeGreaterThan(0); // 1枚(今の r だけ)では取りこぼす=2枚が効いている
    // 濃さ 0.05〜0.5 の取りこぼしは数を記録するだけ(合否にしない)。
    console.info(`[camfx A-7] 濃さ0.05〜0.5 で取りこぼした点: ${missedBelow05} / 1枚だけなら取りこぼす点: ${singleMiss}`);
  });
  it('保持: r の最小と最大を 3 秒保持し、今の r と違う端だけを2枚目に出す', async () => {
    const m = await loadWith('?proj=1&cam=1&camfx=1');
    m.link.resetCamLensLink();
    m.link.setCamLensLink(1.0, 1000);
    m.link.setCamLensLink(2.2, 1500);
    m.link.setCamLensLink(1.4, 2000);
    expect(m.link.camLensHoldAlts().sort()).toEqual([1.0, 2.2]);
    m.link.setCamLensLink(1.4, 5000); // 3 秒を過ぎた
    expect(m.link.camLensHoldAlts()).toEqual([]);
  });
});

describe('画角の演出 段A-11: ボスの縦の収まり', () => {
  const framingOf = (m: M, W: number, H: number, dist: number, artH: number) => {
    const v = m.bf.bossVertFrameFor({ width: W, height: H }, DOWN, '', HORIZON_FOREST_UP_BY_STAGE['stage-1'] ?? 0, true, PH);
    return { dxCenter: 0, dyCenter: -dist, viewport: { width: W, height: H }, halfW: 30, artHalfW: 40, artTopUp: artH - 20, feetDown: 20, vert: v };
  };
  it('鍵に丸めた r が入り、直接の解と ±0.5%・1.0→1.7 の 0.5 秒で単調・最後は r=1.7 の直接の解と ±0.5%', async () => {
    const m = await loadWith('?proj=1&cam=1&camfx=1');
    const { newCamLensSpring, stepCamLens, camLensR } = await import('./camLens');
    for (const [W, H] of [[430, 932], [1280, 720]] as [number, number][]) for (const artH of [140, 210, 372]) for (const dist of [300, 600, 1000]) {
      const fr = framingOf(m, W, H, dist, artH);
      for (const r of [1.0, 1.7, 2.2]) {
        m.link.resetCamLensLink(); m.link.setCamLensLink(r, 0);
        const z = m.cz.bossVerticalFitZoom(fr, 1);
        const zd = m.cz.bossVerticalFitZoomDirect(fr, 1, r);
        expect(Math.abs(z / zd - 1), `${W} ${artH} ${dist} r=${r}`).toBeLessThanOrEqual(0.005);
      }
      m.link.resetCamLensLink();
      let s = newCamLensSpring(1.0);
      const seq: number[] = [];
      for (let k = 0; k < 30; k++) {
        s = stepCamLens(s, 1.7, 0.5, 1000 / 60);
        m.link.setCamLensLink(camLensR(s), k * 16);
        const before = m.cz.bossVerticalFitSolveCount();
        seq.push(m.cz.bossVerticalFitZoom(fr, 1));
        m.cz.bossVerticalFitZoom(fr, 1); // 同じフレームの2回目は作り置き
        expect(m.cz.bossVerticalFitSolveCount() - before).toBeLessThanOrEqual(1);
      }
      let sign = 0;
      for (let k = 1; k < seq.length; k++) {
        const d = seq[k] - seq[k - 1];
        if (Math.abs(d) < 1e-4) continue;
        if (sign === 0) sign = Math.sign(d);
        expect(Math.sign(d), `${W} ${artH} ${dist}`).toBe(sign);
      }
      // 最後の値(r ≈ 1.68)が r=1.7 の直接の解と ±0.5%。
      const zEnd = m.cz.bossVerticalFitZoomDirect(fr, 1, 1.7);
      expect(Math.abs(seq[seq.length - 1] / zEnd - 1)).toBeLessThanOrEqual(0.005);
    }
  });
});

describe('画角の演出 段A-8/9: 毎フレームの配線(camLensTick・実時間)', () => {
  it('アテンションの間も r が実時間で寄る・resetCamLensLink の後の最初のフレームで基準・速度0・ヘリは最初のフレームで 2.2', async () => {
    vi.stubGlobal('window', { location: { search: '?proj=1&cam=1&camfx=1' }, addEventListener: () => {}, removeEventListener: () => {} });
    vi.resetModules();
    const { useGameStore, ATTENTION_IN_MS } = await import('../store/gameStore');
    const tick = await import('./camLensTick');
    const link = await import('./camLensLink');
    const { CAM_LENS_SCENES } = await import('./camLens');
    useGameStore.setState({ indoorMode: false, corridorMode: false, stageTheme: 'forest', farBackdrop: '', introUntil: 0, enemies: [] } as never);
    tick.resetCamLens();
    const t0 = 1_000_000;
    const a = { x: 0, y: 0, startReal: t0, fromCamX: 0, fromCamY: 0, holdMs: 950, cutinMs: 1100, cutin: true };
    useGameStore.setState({ attention: a } as never);
    let t = t0;
    for (; t < t0 + ATTENTION_IN_MS; t += 16) tick.camLensTick(t);
    expect(link.getCamLensLink()).toBeCloseTo(1.0, 6);
    const hold0 = t;
    for (; t < hold0 + CAM_LENS_SCENES.attention.inT * 1000; t += 16) tick.camLensTick(t);
    expect(link.getCamLensLink()).toBeGreaterThan(2.2 * 0.97); // 1.2 秒で 98% 近く
    // 出撃の始め: resetGame は葉の resetCamLensLink を呼ぶ → 次の tick で台本とバネも戻る。
    useGameStore.setState({ attention: null, introUntil: -1 } as never);
    link.resetCamLensLink();
    expect(link.getCamLensLink()).toBe(1.0);
    expect(link.camLensHoldAlts()).toEqual([]);
    tick.camLensTick(t + 16);
    expect(link.getCamLensLink()).toBe(2.2); // ⑤ ヘリ: 最初のフレームから望遠(移行なし)
    expect(tick.camLensAudit().reason).toBe('heli');
  }, 120_000); // store を読み込み直す(変換に時間がかかる)
});

describe('画角の演出 ⑥ プレイヤーが空中: 合図の集め(camLensPlayerAirborne)と配線', () => {
  it('空中の出どころ(格闘の自分の高さ・STAY GOLD・幻影の打ち上げ・湖の主の突き上げ・浮かせる攻撃)を拾い、地面では拾わない', async () => {
    vi.stubGlobal('window', { location: { search: '?proj=1&cam=1&camfx=1' }, addEventListener: () => {}, removeEventListener: () => {} });
    vi.resetModules();
    const tick = await import('./camLensTick');
    const { notePlayerLaunched, resetPlayerLaunch } = await import('./playerAirFollow');
    const { LAKE_LAUNCH_MS } = await import('./lakeLordScript');
    const air = tick.camLensPlayerAirborne;
    const gt = 50_000, now = 2_000_000;
    resetPlayerLaunch();
    const ground = { health: 100 } as never;
    expect(air(ground, true, gt, now, 0)).toBe(false);
    // 浮かせる攻撃で浮いている間(p.brAir・実時間)。
    expect(air({ health: 100, brAir: { brLiftUntil: now + 300 } } as never, false, gt, now, 0)).toBe(true);
    expect(air({ health: 100, brAir: { brLiftUntil: now - 1 } } as never, false, gt, now, 0)).toBe(false);
    // 湖の主の突き上げ(gameTime の時計)。
    expect(air({ health: 100, lakeLaunch: { at: gt - LAKE_LAUNCH_MS * 0.3, until: gt + 1000, fallDmg: 0, srcId: 'x' } } as never, false, gt, now, 0)).toBe(true);
    expect(air({ health: 100, lakeLaunch: { at: gt - LAKE_LAUNCH_MS - 1, until: gt, fallDmg: 0, srcId: 'x' } } as never, false, gt, now, 0)).toBe(false);
    // STAY GOLD の宙(描画と同じ高さ h)。
    expect(air(ground, false, gt, now, 30)).toBe(true);
    expect(air(ground, false, gt, now, 0)).toBe(false);
    // 幻影に打ち上げられた浮き(実時間)。
    notePlayerLaunched(now - 100, 600);
    expect(air(ground, false, gt, now, 0)).toBe(true);
    expect(air(ground, false, gt, now + 600, 0)).toBe(false);
    resetPlayerLaunch();
    // 格闘の自分の高さ(待機の落下)。格闘の時だけ・生きている間だけ。
    const falling = { phase: 'idle', airFall: { fromPx: 60, v0: 0, at: gt } };
    expect(air({ health: 100, brawler: falling } as never, true, gt + 10, now, 0)).toBe(true);
    expect(air({ health: 100, brawler: falling } as never, false, gt + 10, now, 0)).toBe(false);
    expect(air({ health: 0, brawler: falling } as never, true, gt + 10, now, 0)).toBe(false);
  }, 120_000);
  it('ステップ撃ちの側転で浮いている間も拾う(STAY GOLD と同じ扱い・描画と同じ高さ)・回り込みの前後(高さ0)は拾わない', async () => {
    vi.stubGlobal('window', { location: { search: '?proj=1&cam=1&camfx=1' }, addEventListener: () => {}, removeEventListener: () => {} });
    vi.resetModules();
    const tick = await import('./camLensTick');
    const { stepShotPose } = await import('./weaponTechniques');
    const { resetPlayerLaunch } = await import('./playerAirFollow');
    resetPlayerLaunch();
    const air = tick.camLensPlayerAirborne;
    const ground = { health: 100 } as never;
    const gt = 50_000, now = 2_000_000;
    expect(air(ground, false, gt, now, 0, stepShotPose(0.5).h)).toBe(true);
    expect(air(ground, false, gt, now, 0, stepShotPose(0.2).h)).toBe(true);
    expect(air(ground, false, gt, now, 0, stepShotPose(0).h)).toBe(false);
    expect(air(ground, false, gt, now, 0, stepShotPose(1).h)).toBe(false);
  }, 120_000);
  it('配線: 浮いている間 目標 1.7(理由 air)・着地から 250ms 保ってから基準へ', async () => {
    vi.stubGlobal('window', { location: { search: '?proj=1&cam=1&camfx=1' }, addEventListener: () => {}, removeEventListener: () => {} });
    vi.resetModules();
    const { useGameStore } = await import('../store/gameStore');
    const tick = await import('./camLensTick');
    const { CAM_LENS_SCENES } = await import('./camLens');
    useGameStore.setState({ indoorMode: false, corridorMode: false, stageTheme: 'forest', farBackdrop: '', introUntil: 0, enemies: [], attention: null } as never);
    tick.resetCamLens();
    const t0 = 3_000_000;
    const land = t0 + 600;
    useGameStore.setState(s => ({ player: { ...s.player, brAir: { brLiftUntil: land } } }) as never);
    let t = t0;
    for (; t < land; t += 16) tick.camLensTick(t);
    expect(tick.camLensAudit().target).toBe(CAM_LENS_SCENES.air.r);
    expect(tick.camLensAudit().reason).toBe('air');
    expect(tick.camLensAudit().r).toBeGreaterThan(1.7 * 0.97); // 0.6 秒で寄り切る
    for (; t < land + CAM_LENS_SCENES.air.holdMs - 16; t += 16) tick.camLensTick(t);
    expect(tick.camLensAudit().target).toBe(1.7); // 着地の後 250ms は保つ
    for (; t < land + CAM_LENS_SCENES.air.holdMs + 32; t += 16) tick.camLensTick(t);
    expect(tick.camLensAudit().target).toBe(1.0);
    expect(tick.camLensAudit().reason).toBe('base');
  }, 120_000);
});
