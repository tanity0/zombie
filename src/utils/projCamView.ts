// 本物のカメラ版(`?cam=1`・research/TRUE_CAMERA.md §5 段1-3)の「描画・ゲームの画面・ボスの枠取りが同じ式」の組み立て口(純関数・PixiJS を読まない)。
//
// 描画(pixiScene.projFrameBaseParams)の中身をここへ出し、地面の曲線(projGroundPersp)・手前を抑える案の旗(projNearFor)・
// 描く距離のフェード(projFarFadeFor)の3関数を、ゲームの画面(useGameLoop.rebuildProjGameViews の入力)・ボスの枠取り(bossFraming)と
// 同じ引数の作り方で呼ぶ。`?cam` が無い時は今の値(projGroundPersp=今の曲線・PROJ_NEAR・PROJ_FAR_START/END)と同じ。
//
// projGameView から spawnRefill(→ enemyUtils → projGameView)を読むと循環するので、屋外の遠景の帯と森の足元の行はここで出す。
import { horizonActorFadePx } from '../pixi/renderSpec';
import { farBackdropHeightFor } from './spawnRefill';
import { horizonForestFootLocalY } from './horizonForestLine';
import { PROJ_ZREF, projNearFor, projCamOn, PROJ_FAR_START, PROJ_FAR_END } from './projFlag';
import { projFarFadeFor, projGroundPersp, type ProjFrameBaseParams, type ProjScene } from './projGameView';
import { camLensRFor } from './camLensLink';

/** 屋外のゲームの画面の地平線の値(useGameLoop.rebuildProjGameViews・bossFraming.bossVertFrameFor と同じ式)。 */
export const projOutdoorHorizon = (
  viewW: number, viewH: number, farKey: string, upPx: number,
): { farH: number; horizonLocal: number; fadePx: number } => {
  const farH = farBackdropHeightFor(viewH);
  return {
    farH,
    horizonLocal: horizonForestFootLocalY({ screenH: viewH, farH, farKey, stage5: farKey === 'stage5', lab: false, upPx }),
    fadePx: horizonActorFadePx(viewH, viewW),
  };
};

/**
 * カメラの場面(描画と判定で同じ規則): チュートリアル(M0)は投影の枠を立てても カメラ版の対象外(TRUE_CAMERA.md §0)。
 * 返り値は projCamOn / projGroundPersp / projNearFor / projFarFadeFor へ渡す場面。
 */
export const projCamSceneOf = (scene: ProjScene | null, tutorial: boolean): ProjScene | null => (tutorial ? null : scene);

/** ゲームの画面側の3つの値(地面の曲線・手前を抑える案・描く距離のフェード)。useGameLoop と bossFraming もこれを呼ぶ。 */
export const projCamTriple = (
  camScene: ProjScene | null,
  g: { viewW: number; viewH: number; playerH: number; camZoom: number; viewZoom: number; camDown: number; farKey: string; upPx: number },
) => {
  if (!projCamOn(camScene)) {
    // カメラでない場面: 今の値そのもの(地平線の値は読まない)。
    return { persp: projGroundPersp(camScene), near: projNearFor(camScene), farStart: PROJ_FAR_START, farEnd: PROJ_FAR_END, rNow: undefined };
  }
  const hz = projOutdoorHorizon(g.viewW, g.viewH, g.farKey, g.upPx);
  const far = projFarFadeFor(camScene, {
    viewW: g.viewW, viewH: g.viewH, farH: hz.farH, playerH: g.playerH, camZoom: g.camZoom, viewZoom: g.viewZoom,
    camDown: g.camDown, zref: PROJ_ZREF, horizonLocal: hz.horizonLocal, fadePx: hz.fadePx,
  });
  // 画角の演出(TRUE_CAMERA.md §9-2b): 今の r は描画・ゲームの画面が同じここから受け取る(`?camfx` が無い時は undefined=基準 r)。
  return { persp: projGroundPersp(camScene), near: projNearFor(camScene), farStart: far.farStart, farEnd: far.farEnd, rNow: camLensRFor(camScene) };
};

/** 描画の組み立ての入力(pixiScene の状態の写し)。 */
export interface ProjFrameBaseParamsForInput {
  /** 投影の枠の場面(pixiScene.projSceneOf の outdoor/lab)。 */
  scene: ProjScene | null;
  /** チュートリアル(store の farBackdrop === 'tutorial')。 */
  tutorial: boolean;
  camX: number; camY: number;
  /** 描く範囲(実画面)。 */
  screenW: number; screenH: number;
  /** 描画の遠景の帯の高さ(窓の上端+窓の中の帯)。 */
  farH: number;
  /** store の gameBounds(=窓)。 */
  viewW: number; viewH: number;
  /** §9-6 の1: 遠近の形の下端(窓の下端の実画面Y)と窓の上端。 */
  shapeH: number; viewY: number;
  playerH: number; playerFootY: number;
  camZoom: number; viewZoom: number; camDown: number;
  downFracAt: (z: number) => number;
  att: { y: number; env: number } | null;
  farRefY: number | undefined;
  overscan: number;
  /** 森の足元の行の入力(store.farBackdrop・ステージ別の上移動)。 */
  farKey: string; upPx: number;
}

/** 描画の組み立ての入力(pixiScene.projFrameBaseParams の中身)。 */
export const projFrameBaseParamsFor = (i: ProjFrameBaseParamsForInput): ProjFrameBaseParams => {
  const t = projCamTriple(projCamSceneOf(i.scene, i.tutorial), {
    viewW: i.viewW, viewH: i.viewH, playerH: i.playerH, camZoom: i.camZoom, viewZoom: i.viewZoom, camDown: i.camDown,
    farKey: i.farKey, upPx: i.upPx,
  });
  return {
    persp: t.persp, camX: i.camX, camY: i.camY, screenW: i.screenW, screenH: i.screenH, farH: i.farH,
    viewH: i.viewH,
    shapeH: i.shapeH, viewY: i.viewY,
    playerH: i.playerH, playerFootY: i.playerFootY,
    camZoom: i.camZoom, camDown: i.camDown, zref: PROJ_ZREF, near: t.near,
    downFracAt: i.downFracAt,
    att: i.att, farRefY: i.farRefY, farStart: t.farStart, farEnd: t.farEnd, overscan: i.overscan,
    ...(t.rNow !== undefined ? { rNow: t.rNow } : {}),
  };
};
