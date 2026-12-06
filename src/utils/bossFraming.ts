// ★ボスのフレーミング入力の組み立て(社長指示2026-10-01「ボスが見切れてる。画面にできるだけ収めたい」)。
// `cameraZoom.ts` に置くと renderSpec(ZOOM_MIN_ABS を読む)と循環するので別ファイル。
import { BOSS_SPRITE_FIT, bossArtCenter, enemyFootBox, horizonActorFadePx } from '../pixi/renderSpec';
import type { Enemy } from '../types/game';
import { bossCameraLeadY, zoomCameraDownFrac, BOSS_FRAME_PLAYER_H, type BossFramingInput, type BossVertFrame, type BossVertScreen } from './cameraZoom';
import { projFrameBase, projGameZoomPlacement, projGroundPersp, projGameAlphaAt, projFarFadeFor, PROJ_GAME_OVERSCAN, type ProjFrameBaseParams } from './projGameView';
import { makeProjFrame, makeProjPoint, projectInto, type ProjTable } from './perspectiveProjection';
import { PROJ_ON, PROJ_ZREF, projNearFor } from './projFlag';
import { farBackdropHeightFor } from './spawnRefill';
import { horizonForestFootLocalY } from './horizonForestLine';
import { lakeLordCameraFrame, LAKE_LORD_TYPE, type LakeLordFields } from './lakeLordScript';
import { WRAITH_SCREAM_RADIUS } from './wraithScript';
import { LAKE_FISH_CAM_HUD_PX } from './lakeLordFish';

type CamSubject = { type: string; x: number; y: number; width: number; height: number; lakeLord?: LakeLordFields; wraithScreamAt?: number };
/**
 * カメラが写す箱(2026-12-01)。ふつうのボスは当たりの箱そのもの。湖の主は潜っている間の当たりが触手なので、
 * 本体(泳ぐ姿/水上の本体)の箱にする(lakeLordCameraFrame)。距離(aabbGapDistance)とフレーミングが同じ箱を読む。
 */
export const bossCameraBox = (e: CamSubject): { x: number; y: number; width: number; height: number } =>
  (e.type === LAKE_LORD_TYPE ? lakeLordCameraFrame(e).box : e);
/**
 * ボスのフレーミング入力(横=絵の中心と半幅・縦=判定の帯の中心=従来どおり)。描画(pixiScene)・
 * カメラの推定と先読み(useGameLoop)が**同じ1本**を使う(絵の幅を片方だけ見ると、引きと寄せが食い違う)。
 * 絵の寸法は `BOSS_SPRITE_FIT`(描画と同じ表)。表に無い型(城ボス等)は当たり判定の半幅を使う。
 */
export const bossFramingFor = (
  e: CamSubject,
  pcx: number, pcy: number, viewport: { width: number; height: number },
  vert?: BossVertFrame | null,
): BossFramingInput => {
  if (e.type === LAKE_LORD_TYPE) {
    // 湖の主(2026-12-01): 本体の箱と絵の寸法(潜行=泳ぐ姿・水上=立ち絵)。
    const lf = lakeLordCameraFrame(e, pcy);
    // 鞭の釣り上げ(research/LAKE_LORD.md §9-1): 主役はプレイヤーと吊り上げ点の中点。横は両者+主の絵の半幅+右の武器欄の幅まで収める。
    // 叩きつけの後の弾みの間(fishStage='done')も同じ枠で写す(引いた画角から急に寄らない・叩きつけた主が見切れない)。
    const normal: BossFramingInput = {
      dxCenter: lf.box.x + lf.box.width / 2 - pcx, dyCenter: lf.box.y + lf.box.height / 2 - pcy, viewport,
      halfW: lf.artHalfW, artHalfW: lf.artHalfW, artTopUp: lf.artTopUp,
    };
    const ll = e.lakeLord;
    const inFish = ll?.phase === 'fish' || ll?.fishStage === 'done';
    if (!ll || (!inFish && ll.fishCamK === undefined)) return normal;
    const bx = lf.box.x + lf.box.width / 2, by = lf.box.y + lf.box.height / 2;
    const halfW = Math.abs(bx - pcx) / 2 + lf.artHalfW + LAKE_FISH_CAM_HUD_PX;
    // 振り上げ以降(吊り上げた主が高い所に居る間)は、近接の段の「等倍より引かない」より優先して収める(fullHalfW=技の範囲を被写体にする時と同じ扱い)。
    // 潜る/引っ張り合いは今の近接の扱いのまま(近く狭く・寄りは制御が triggerZoom で足す)。
    const far = ll.fishStage === 'hoist' || ll.fishStage === 'hang' || ll.fishStage === 'fall' || ll.fishStage === 'done' || ll.fishCamK !== undefined;
    const fish: BossFramingInput = { dxCenter: (bx - pcx) / 2, dyCenter: (by - pcy) / 2, viewport, halfW, artHalfW: halfW, artTopUp: lf.artTopUp + Math.abs(by - pcy) / 2, ...(far ? { fullHalfW: true } : {}) };
    if (inFish) return fish;
    // 枠を外す間(fishCamK: 1→0・制御が LAKE_FISH_CAM_RELEASE_MS で書く)は、釣り上げの枠から通常の枠へ補間する(1フレームで外さない)。
    const k = Math.max(0, Math.min(1, ll.fishCamK ?? 0));
    const mix = (a: number, b2: number): number => b2 + (a - b2) * k;
    return {
      ...normal, fullHalfW: true,
      dxCenter: mix(fish.dxCenter, normal.dxCenter), dyCenter: mix(fish.dyCenter ?? 0, normal.dyCenter ?? 0),
      halfW: mix(fish.halfW ?? 0, normal.halfW ?? 0), artHalfW: mix(fish.artHalfW ?? 0, normal.artHalfW ?? 0), artTopUp: mix(fish.artTopUp ?? 0, normal.artTopUp ?? 0),
    };
  }
  const fit = BOSS_SPRITE_FIT[e.type];
  const art = bossArtCenter(e);
  const halfW = fit ? (e.width / fit.w) / 2 : e.width / 2;
  const base: BossFramingInput = {
    dxCenter: art.x - pcx,
    dyCenter: e.y + e.height / 2 - pcy,
    viewport,
    halfW,
    // 2026-11-26: 表に無い型(城ボス等)の絵の半幅=描画の枠(enemyFootBox・判定の幅×倍率)の半分。halfW(判定の半幅)は離脱判定の式が読むので残す。
    artHalfW: fit ? halfW : enemyFootBox(e as Enemy).boxW / 2,
    // 2026-12-01(寄り=bossFitZoom の縦の条件): 判定の帯の中心から絵の上端まで。表に在る型は描画と同じ幅基準
    // (絵の高さ=絵の幅×aspect・帯の中心は絵の上から cy の位置)、無い型は描画の枠(足元から boxH 上へ)。
    artTopUp: fit
      ? fit.cy * (e.width / fit.w) * fit.aspect
      : enemyFootBox(e as Enemy).boxH - e.height / 2,
    feetDown: e.height / 2,
    ...(vert ? { vert } : {}),
  };
  // 亡霊の叫び(2026-12-01・社長「亡霊とアイドルも入れて」): 溜め〜余韻の間は被写体を「紫の円」(体の判定の中心・半径 WRAITH_SCREAM_RADIUS)
  // まで広げる=円の全体とプレイヤーが画面に収まる所まで引く(横の遠い側も切らない・下端も測る)。絵がはみ出す分は絵の端を採る。
  if (e.type === 'mutant-wraith' && e.wraithScreamAt !== undefined) {
    const bodyDx = e.x + e.width / 2 - pcx;
    const R = WRAITH_SCREAM_RADIUS;
    const artHalf = Math.abs(base.dxCenter - bodyDx) + (base.artHalfW ?? 0);
    return {
      ...base, dxCenter: bodyDx, halfW: Math.max(R, artHalf), artHalfW: Math.max(R, artHalf),
      artTopUp: Math.max(R, base.artTopUp ?? 0), artBottomDown: R, fullHalfW: true,
    };
  }
  return base;
};

/**
 * 屋外の本編の縦の写し方(2026-12-03・cameraZoom.bossVerticalFitZoom の入力)。描画(pixiScene)とカメラの推定(useGameLoop)が同じ1本で作る。
 * 遠景の帯は屋外の式(farBackdropHeightFor)・地平線フェードの境目は horizonForestLine の1本。屋内・研究所・洋館・チュートリアルは呼ばない(null=従来の式)。
 */
export const bossVertFrameFor = (
  viewport: { width: number; height: number }, downBase: number, farKey: string, upPx: number,
  proj: boolean = PROJ_ON, playerH = BOSS_VERT_PLAYER_H,
): BossVertFrame => {
  const farH = farBackdropHeightFor(viewport.height);
  const v: BossVertFrame = {
    pivotY: farH,
    downBase,
    footLocal: horizonForestFootLocalY({ screenH: viewport.height, farH, farKey, stage5: farKey === 'stage5', lab: false, upPx }),
    fadePx: horizonActorFadePx(viewport.height, viewport.width),
  };
  if (proj) v.screenAt = projVertScreenAt(viewport.width, viewport.height, v, playerH);
  return v;
};

/** 主人公の判定の高さ(縦の写し方の基準行。描画は s.player.height=この値)。 */
export const BOSS_VERT_PLAYER_H = BOSS_FRAME_PLAYER_H;

// 縦の解法専用の作り置きの表(updateProjTable は渡した表を書き換える=描画・ゲームの画面の表とは別に持つ)。
let vertTable: ProjTable | null = null;
const vertPt = makeProjPoint();
const vertPt2 = makeProjPoint();

/**
 * ボスの枠取りの投影の組み立ての入力(projVertScreenAt の中身・本物のカメラ版 TRUE_CAMERA.md 段1-3 のテストが読む)。
 * 地面の曲線・手前を抑える案・描く距離のフェードは描画(projCamView.projFrameBaseParamsFor)・ゲームの画面と同じ3関数から('outdoor' 固定=
 * ボスの枠取りは屋外の引きの計算)。`?cam` なしは今の値(今の曲線・PROJ_NEAR・PROJ_FAR_START/END)。
 */
export const projVertFrameParams = (
  W: number, H: number, v: BossVertFrame, playerH: number, dyCenter: number, z: number,
  rNow?: number, // 画角の演出(TRUE_CAMERA.md §9-2b): 今の r(cameraZoom.bossVerticalFitZoom が 0.02 刻みに丸めて渡す)。省略=基準 r
): ProjFrameBaseParams => {
  const lead = bossCameraLeadY(dyCenter, H, z);
  const camY = -H / 2 - (H * zoomCameraDownFrac(v.downBase, z) + lead);
  const far = projFarFadeFor('outdoor', {
    viewW: W, viewH: H, farH: v.pivotY, playerH, camZoom: z, viewZoom: z, camDown: v.downBase, zref: PROJ_ZREF,
    horizonLocal: v.footLocal, fadePx: v.fadePx,
  });
  return {
    persp: projGroundPersp('outdoor'), camX: -W / 2, camY, screenW: W, screenH: H, farH: v.pivotY, viewH: H,
    playerH, playerFootY: playerH / 2, camZoom: z, camDown: v.downBase, zref: PROJ_ZREF,
    near: PROJ_ON ? projNearFor('outdoor') : true, // 投影を外から立てた時(テスト・計算)は ?projnear の既定(true)
    att: null, farStart: far.farStart, farEnd: far.farEnd, overscan: PROJ_GAME_OVERSCAN,
    ...(rNow !== undefined ? { rNow } : {}),
  };
};

/**
 * ★投影(?proj=1・既定)の画面の縦(2026-12-03)。描画(pixiScene.updateProjFrame)・ゲームの画面(projGameView)と同じ1本
 * (projFrameBase → makeProjFrame → projectInto → projGameAlphaAt)で、プレイヤーの中心を原点にした world で組む。
 * カメラ = プレイヤーの中心 − 画面高/2 − (画面高×zoomCameraDownFrac + 縦の先読み)。ズームの写し = projGameZoomPlacement。
 * 足元の濃さ = 描く距離のフェード × 投影後の Y の地平線フェード(描画の projLooseFade と同じ項)。絵の高さは足元の行の倍率 s で縮む。
 */
const projVertScreenAt = (W: number, H: number, v: BossVertFrame, playerH: number) =>
  (dyCenter: number, artTopUp: number, feetDown: number, z: number, rNow?: number): BossVertScreen => {
    const params = projVertFrameParams(W, H, v, playerH, dyCenter, z, rNow);
    const camY = params.camY;
    const base = projFrameBase(vertTable, params);
    vertTable = base.table;
    const wg = projGameZoomPlacement(z, W, H, v.pivotY);
    const f = makeProjFrame({ ...base.input, ...wg, shakeX: 0, shakeY: 0 });
    const toScreen = (dy: number): number => wg.wgY + wg.wgScale * (dy - camY);
    const feetP = projectInto(f, 0, dyCenter + feetDown, vertPt); // 列はプレイヤーの中心(=画面中央の列・縦だけ読む)
    const feet = toScreen(feetP.y);
    const feetAlpha = projGameAlphaAt({ f, horizonLocal: v.footLocal, fadePx: v.fadePx }, feetP);
    const playerP = projectInto(f, 0, playerH / 2, vertPt2);
    const playerFoot = toScreen(playerP.y);
    return { player: playerFoot - (playerH / 2) * playerP.s * z, playerFoot, top: feet - (artTopUp + feetDown) * feetP.s * z, feet, feetAlpha };
  };

/** 場面つきの入口: 屋外の本編だけ縦の写し方を返す(屋内・洋館の通路・研究所・チュートリアル=null=従来の式)。描画と推定が同じこれを呼ぶ。 */
export const bossVertFrameForScene = (sc: {
  viewport: { width: number; height: number }; downBase: number; farKey: string; upPx: number;
  indoor: boolean; corridor: boolean; lab: boolean; playerH: number;
}): BossVertFrame | null => {
  if (sc.indoor || sc.corridor || sc.lab || sc.farKey === 'tutorial' || sc.farKey === 'lab') return null;
  return bossVertFrameFor(sc.viewport, sc.downBase, sc.farKey, sc.upPx, PROJ_ON, sc.playerH);
};
