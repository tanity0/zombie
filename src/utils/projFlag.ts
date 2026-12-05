// `?proj=1`(投影)の旗と、投影の式が読む定数・ツマミの正本(純関数側・PixiJS を読まない)。
// 設計書: research/PERSPECTIVE_PROJECTION.md §3-9d「utils へ移す物」・§3-9o カ・ケ9。
//
// pixiScene もここを読む(値は1本)。★既定(`?proj` 省略)はブラウザでは PROJ_ON=true(新方式・社長承認2026-11-25
// 「旧版はもう残さなくていいよ」の段1)。`?proj=0` で旧方式に戻せる(段2で旧方式のコードを消すまでの控え)。
// ★ユニットテスト(window が無い環境)では今まで通り false=旧方式。テストの前提を一斉に変えないための決まり
// (新方式を試すテストは今まで通り自分で旗を立てる)。
import { parseObjDepthMode, OBJ_DEPTH_TILT_TRAP_FAR, OBJ_DEPTH_TILT_GFAR } from './groundDepthScale';

const urlParam = (key: string): string | null =>
  typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(key);

/** URLクエリの数(pixiScene の tsNum と同じ読み方)。 */
export const projTsNum = (key: string, def: number): number => {
  const v = urlParam(key);
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : def;
};

/** URLクエリの真偽(pixiScene の tsBool と同じ読み方)。 */
export const projTsBool = (key: string, def: boolean): boolean => {
  const v = urlParam(key);
  return v == null ? def : (v === '1' || v === 'true');
};

/**
 * 既定の投影。ブラウザ=true。ユニットテスト=false(window が無い、または vitest の MODE='test'。
 * window を stubGlobal してから読み込むテストでも旧方式のまま=テストの前提を変えない)。
 */
const PROJ_DEFAULT_ON = typeof window !== 'undefined' && import.meta.env?.MODE !== 'test';
/**
 * 投影(新方式)。★ブラウザの既定は ON(`?proj=0` で旧方式)。★ユニットテスト(window が無い)では既定 OFF のまま。
 */
export const PROJ_ON = projTsBool('proj', PROJ_DEFAULT_ON);
/** 手前の地面の伸びを抑える(基準行より南だけ「縦の伸び ≤ 横の倍率」)。社長裁定2026-11-23「抑えた案で」=既定ON。`?projnear=0` で旧い伸び方(比較用)。 */
export const PROJ_NEAR = PROJ_ON && projTsBool('projnear', true);
/** ★#20 裁定②=2(既定)。1=比べるための控え(ℓ_ref をズーム1の値の定数のまま)。 */
export const PROJ_ZREF: 1 | 2 = projTsNum('projzref', 2) === 1 ? 1 : 2;
/** ★#4「描く距離の上限」(叩き台): 主人公から北へこの距離で alpha 0。0=上限なし。 */
export const PROJ_FAR_END = Math.max(0, projTsNum('projfar', 1500));
/** フェードの始まり(叩き台 1,200→1,500 の比のまま ?projfar に付いて動く)。 */
export const PROJ_FAR_START = PROJ_FAR_END * (1200 / 1500);

// ---- 本物のカメラ版(`?cam=1`・research/TRUE_CAMERA.md §3-2 C1/C1b) ----
/** 本物のカメラ版(ピンホール)。`?proj=1` の上でだけ立つ。省略=今の `?proj=1` のまま(1ビットも変えない)。 */
export const CAM_ON = PROJ_ON && projTsBool('cam', false);
/** 画角の3段(★#1・r = f / ℓ_ref)。 */
export const CAM_FOV_R: Readonly<Record<'wide' | 'std' | 'tele', number>> = { wide: 1.0, std: 1.5, tele: 2.2 };
/** `?camfov=wide|std|tele`(数でも可: 1.0 / 1.5 / 2.2)→ r。読めない値・省略=標準。 */
export const parseCamFovR = (v: string | null): number => {
  if (v === 'wide' || v === 'std' || v === 'tele') return CAM_FOV_R[v];
  const n = v == null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : CAM_FOV_R.std;
};
/** 画角のつまみ r。`?camr=<数>` が `?camfov=` より勝つ(数値の上書き)。 */
export const CAM_R: number = (() => {
  const r = projTsNum('camr', NaN);
  return Number.isFinite(r) && r > 0 ? r : parseCamFovR(typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('camfov'));
})();
/**
 * 画角の演出(research/TRUE_CAMERA.md §9-5)。`camfx` は文字列で読む(projTsBool は 'demo' を false と読むため)。
 * '1'/'true'/'on'=台本・'demo'=試し(基準↔2.2 を4秒ごとに往復)・それ以外/省略=切る。`?cam` が立たない所では常に 'off'。
 */
export const parseCamFxMode = (v: string | null): 'off' | 'on' | 'demo' =>
  (v === '1' || v === 'true' || v === 'on' ? 'on' : v === 'demo' ? 'demo' : 'off');
export const CAM_FX_MODE: 'off' | 'on' | 'demo' = CAM_ON ? parseCamFxMode(urlParam('camfx')) : 'off';
/**
 * 画角の演出の「ふだんの r」(★#6=A 広角 1.0)。`?camr=`/`?camfov=` を明示した時はその値を基準にする(試しで基準を変えるため)。
 * `?camfx` が切れている時は読まない(=段1の CAM_R のまま)。
 */
export const CAM_FX_BASE_R: number = urlParam('camr') !== null || urlParam('camfov') !== null ? CAM_R : CAM_FOV_R.wide;
/**
 * ★#18=B(社長「遠景も動くバージョンで決定」2026-12-05): 遠景の帯を r の何乗で拡大するか(地平線の行を支点)。
 * `?camfx` が立っていれば既定 0.3(遠景も r に連動)。`?camfxbg=0`/`false`=拡大しない・`1`/`true`=0.3・数(0〜1・1 以外)=その指数・
 * それ以外(省略・読めない値)=既定 0.3。`?camfx` が切れている時は 0。
 */
export const CAM_FX_BG_EXP_DEFAULT = 0.3;
export const CAM_FX_BG_EXP: number = (() => {
  if (CAM_FX_MODE === 'off') return 0;
  const v = urlParam('camfxbg');
  if (v === '0' || v === 'false') return 0;
  if (v === '1' || v === 'true') return CAM_FX_BG_EXP_DEFAULT;
  const n = v == null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : CAM_FX_BG_EXP_DEFAULT;
})();
/** ★#2: 'match'=今のゲームの画面の濃さ 0.5 の線に合わせる(A)/数=その数を farEnd・0.8 倍を farStart(B を試す `?camfar=<数>`)。 */
export const CAM_FAR: 'match' | number = (() => {
  const n = projTsNum('camfar', NaN);
  return Number.isFinite(n) && n > 0 ? n : 'match';
})();
/** 場面の門(★#5=B: 屋外だけ)。カメラの扱いはすべてここを通す。 */
export const projCamOn = (scene: string | null | undefined): boolean => CAM_ON && scene === 'outdoor';
/** 手前を抑える案の旗の場面版(★#3=A: カメラの場面では抑えない)。カメラでない場面は今の PROJ_NEAR。 */
export const projNearFor = (scene: string | null | undefined): boolean => (projCamOn(scene) ? false : PROJ_NEAR);

// ---- 地面の曲線(pixiScene から移した・値と式は元のまま) ----
/** ?objdepth=: ?proj=1 が勝つ(★#19・§3-1: objdepth=2 の地面の傾きも効かない)。 */
export const OBJ_DEPTH_MODE = PROJ_ON ? 0 : parseObjDepthMode(projTsNum('objdepth', 0));
export const GROUND_TILE_SCALE_X = 0.82;
export const GROUND_TILE_SCALE_Y_NEAR = 0.82;
/** 床の遠景効果(奥の縦圧縮)。?gfar=。 */
export const GROUND_TILE_SCALE_Y_FAR = projTsNum('gfar', OBJ_DEPTH_MODE === 2 ? OBJ_DEPTH_TILT_GFAR : 0.055);
/** 床の遠近カーブ。?gcurve=。 */
export const GROUND_PERSPECTIVE_CURVE = projTsNum('gcurve', 2.6);
/** 床の台形化(0=従来・1=フル)。?g3d=。 */
export const GROUND_TRAPEZOID = Math.max(0, Math.min(1, projTsNum('g3d', 1)));
/** 最奥での横倍率(手前=1)。?g3dfar=。 */
export const GROUND_TRAPEZOID_FAR = Math.max(0.05, Math.min(1, projTsNum('g3dfar', OBJ_DEPTH_MODE === 2 ? OBJ_DEPTH_TILT_TRAP_FAR : 0.10)));
/** 1=直線(既定)。?g3dc=。 */
export const GROUND_TRAPEZOID_CURVE = Math.max(0.2, Math.min(3, projTsNum('g3dc', 1)));

// ---- ゲーム側の旗(★ごと・§3-9d「旗」・§3-9o カ・ケ9) ----
/**
 * ゲーム側の「見えている」の画面(★#38)が組めるか。森の足元の行の純関数(utils/horizonForestLine)ができたので true。
 * これが偽の間は湧き・回収も `?proj=0` の式のまま(ケ9)。
 */
export const PROJ_GAME_VIEW_READY = true;
/** ★#38/★#9=A: ゲーム側の「見えている」を投影のゲームの画面で測る。 */
export const PROJ_GAME_VIEW = PROJ_ON && PROJ_GAME_VIEW_READY;
/** ★#36: 湧く範囲(縦横で使い回す矩形)と湧きのフェードイン。 */
export const PROJ_GAME_SPAWN = PROJ_ON && PROJ_GAME_VIEW_READY;
/** ★#37: 回収の範囲(縦横で使い回す矩形)と回収のフェードアウト。 */
export const PROJ_GAME_RECYCLE = PROJ_ON && PROJ_GAME_VIEW_READY;
/** ★#40=B: 照準の吸い付きを描かれた頭の画面点で測る(PC マウスだけ)。 */
export const PROJ_GAME_SNAP = PROJ_ON;
/** ★#41: 推薦 B(今の式のまま)=立てない。A に決まった時だけ PROJ_ON に繋ぐ。 */
export const PROJ_GAME_LEAD = false;
