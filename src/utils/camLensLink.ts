// 画角の演出(research/TRUE_CAMERA.md §9-2b)の「今の r」を、描画・ゲームの画面・ボスの枠取り・照準へ同じ値で渡す窓口。
// cameraZoomLink と同じ形のモジュールの値(store を通さない=毎フレーム変わる数で購読者を起こさない)。書き手は useGameLoop の1か所
// (utils/camLensTick)。`?camfx` が切れている時は誰も読まない(camLensRFor が undefined を返す=段1とビット単位で同じ)。
import { CAM_FX_MODE, CAM_FX_BASE_R, projCamOn } from './projFlag';

/** 保持の尺(spawnRefill.RETIRE_ZOOM_HOLD_MS と同じ値・テストで固定。spawnRefill は enemyUtils を読むので循環を避けて写す)。 */
export const CAM_LENS_HOLD_MS = 3000;

let rNow = CAM_FX_BASE_R;
/** 湧き・回収の保持(§9-4c): 直近 CAM_LENS_HOLD_MS(実時間)の r の最小と最大。 */
let holdMin = CAM_FX_BASE_R, holdMinAt = 0, holdMax = CAM_FX_BASE_R, holdMaxAt = 0;
/** カウンター成立(§9-3c の合図)の実時間。 */
let counterAt = -Infinity;

/** 演出が立っているか(`?cam=1&camfx=on|demo`)。 */
export const camLensActive = (): boolean => CAM_FX_MODE !== 'off';

/** useGameLoop(camLensTick)が毎フレーム1回書く。保持も同じ所で進める(時計は実時間)。 */
export const setCamLensLink = (r: number, nowReal: number): void => {
  if (!(Number.isFinite(r) && r > 0)) return;
  rNow = r;
  // 一番小さい/大きい r を CAM_LENS_HOLD_MS 保持(holdMinZoom と同じ形: 外側は即採用・戻りは保持が明けてから)。
  if (r <= holdMin || nowReal - holdMinAt > CAM_LENS_HOLD_MS) { holdMin = r; holdMinAt = nowReal; }
  if (r >= holdMax || nowReal - holdMaxAt > CAM_LENS_HOLD_MS) { holdMax = r; holdMaxAt = nowReal; }
  if (holdMin > r) holdMin = r;
  if (holdMax < r) holdMax = r;
};

/** 今の r(演出が切れていれば基準 r)。 */
export const getCamLensLink = (): number => rNow;

/**
 * 枠へ渡す今の r(§9-2b)。`?camfx` が立っていて、かつ屋外(projCamOn('outdoor'))の場面だけ数を返す。それ以外は undefined(=基準 r のまま)。
 * 描画(projCamView.projFrameBaseParamsFor)・ゲームの画面(useGameLoop.rebuildProjGameViews)が同じこれを通す。
 */
export const camLensRFor = (camScene: string | null | undefined): number | undefined =>
  (CAM_FX_MODE !== 'off' && projCamOn(camScene) ? rNow : undefined);

/** ボスの縦の収まり(cameraZoom.vertFitMemo)の鍵と解に使う r(0.02 刻みに丸めた今の r)。演出が切れていれば undefined。 */
export const CAM_LENS_R_QUANT = 0.02;
export const camLensQuantR = (): number | undefined =>
  (CAM_FX_MODE !== 'off' ? Math.round(rNow / CAM_LENS_R_QUANT) * CAM_LENS_R_QUANT : undefined);

/**
 * 湧き・回収の2枚の画面に使う r(§9-4c)。今の r と違う保持の端だけを返す(差 1e-4 未満は同じとみなす)。
 * 演出が切れている時・保持が今の r だけの時は空=ゲームの画面は1枚のまま(既定は1ビットも同じ)。
 */
export const camLensHoldAlts = (): number[] => {
  if (CAM_FX_MODE === 'off') return [];
  const out: number[] = [];
  if (Math.abs(holdMin - rNow) > 1e-4) out.push(holdMin);
  if (Math.abs(holdMax - rNow) > 1e-4) out.push(holdMax);
  return out;
};
/** 計器・テスト用: 保持の最小と最大。 */
export const camLensHold = (): { min: number; max: number } => ({ min: holdMin, max: holdMax });

/** プレイヤーのカウンター成立(「Counter!」の帯を出す所から呼ぶ・§9-3c)。演出が切れていれば何もしない。 */
export const noteCounterCam = (_x?: number, _y?: number): void => {
  if (CAM_FX_MODE === 'off') return;
  counterAt = Date.now();
};
/** 直近のカウンター成立の実時間(camLensTick が読む)。 */
export const camLensCounterAt = (): number => counterAt;

/** 出撃の始め(resetGame): 今の r=基準・保持を空・合図を消す。 */
let resetGen = 0;
/** resetCamLensLink を呼んだ回数(camLensTick が台本とバネを戻す合図=gameStore から camLensTick を読まない=循環しない)。 */
export const camLensResetGen = (): number => resetGen;
export const resetCamLensLink = (): void => {
  resetGen++;
  rNow = CAM_FX_BASE_R;
  holdMin = holdMax = CAM_FX_BASE_R; holdMinAt = holdMaxAt = 0;
  counterAt = -Infinity;
};
