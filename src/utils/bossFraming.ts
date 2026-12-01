// ★ボスのフレーミング入力の組み立て(社長指示2026-10-01「ボスが見切れてる。画面にできるだけ収めたい」)。
// `cameraZoom.ts` に置くと renderSpec(ZOOM_MIN_ABS を読む)と循環するので別ファイル。
import { BOSS_SPRITE_FIT, bossArtCenter, enemyFootBox } from '../pixi/renderSpec';
import type { Enemy } from '../types/game';
import type { BossFramingInput } from './cameraZoom';
import { lakeLordCameraFrame, LAKE_LORD_TYPE, type LakeLordFields } from './lakeLordScript';
import { WRAITH_SCREAM_RADIUS } from './wraithScript';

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
): BossFramingInput => {
  if (e.type === LAKE_LORD_TYPE) {
    // 湖の主(2026-12-01): 本体の箱と絵の寸法(潜行=泳ぐ姿・水上=立ち絵)。
    const lf = lakeLordCameraFrame(e, pcy);
    return {
      dxCenter: lf.box.x + lf.box.width / 2 - pcx, dyCenter: lf.box.y + lf.box.height / 2 - pcy, viewport,
      halfW: lf.artHalfW, artHalfW: lf.artHalfW, artTopUp: lf.artTopUp,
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
