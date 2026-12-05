// 遊べる窓と実画面(research/VIEWPORT_FRAME.md §9-5・§9-6)。レンダラ非依存の純関数(store・湧き・回収・入力が同じ1本を引く)。
//
// 物差しは2本: ①窓(store の gameBounds・カメラ=窓の左上)=遊びの判定 / ②実画面(窓の外側も含む論理画面)=描く範囲・湧き・回収。
// 窓は実画面の中で左右中央・(縦に長い画面は)上下の真ん中に置く(縦の短い画面は窓=画面の高さ)。だから実画面は
// 「窓を左右に winX・上下に winY ずつ広げた矩形」で、中心は窓と同じ。store の winX/winY の既定は 0(テスト・ボットは今の経路のまま)。

export interface ViewWindowSrc {
  gameBounds: { width: number; height: number };
  winX?: number;
  winY?: number;
}

export interface WorldRect { x: number; y: number; w: number; h: number }

/** 実画面が窓より左右(各辺)・上下(各辺)に広い量(論理px・負にしない)。 */
export const realScreenSurplus = (v: ViewWindowSrc): { x: number; y: number } => ({
  x: Math.max(0, v.winX ?? 0),
  y: Math.max(0, v.winY ?? 0),
});

/**
 * 実画面の矩形(world)= store のカメラ(窓の左上)−(winX, winY)・幅 viewW・高さ viewH(§9-6 の2)。
 * 湧き・回収の全呼び出しはこれ(と同じ量を広げる realScreenSurplus)を通す。
 */
export const realScreenRect = (camX: number, camY: number, v: ViewWindowSrc): WorldRect => {
  const s = realScreenSurplus(v);
  return { x: camX - s.x, y: camY - s.y, w: v.gameBounds.width + 2 * s.x, h: v.gameBounds.height + 2 * s.y };
};

/** 実画面の大きさ(幅・高さ)。窓=画面なら gameBounds と同じ値。 */
export const realScreenSize = (v: ViewWindowSrc): { width: number; height: number } => {
  const s = realScreenSurplus(v);
  return { width: v.gameBounds.width + 2 * s.x, height: v.gameBounds.height + 2 * s.y };
};

/**
 * 窓で測った矩形の半幅・半高を、実画面が窓より広い分だけ広げる(k=その矩形に掛かっている倍率・例 1/ZOOM_MIN_ABS)。
 * 窓=画面なら何も足さない(=今の値と1bitも変わらない)。湧き・回収の「窓の外 margin」を「実画面の外 margin」にする。
 */
export const growHalfToRealScreen = (halfW: number, halfH: number, v: ViewWindowSrc, k = 1): { halfW: number; halfH: number } => {
  const s = realScreenSurplus(v);
  return { halfW: halfW + s.x * k, halfH: halfH + s.y * k };
};

/**
 * 描画のカメラ(§9-5 の2): store のカメラ −(winX, winY)。描画は実画面の左上をこのカメラに置く。
 */
export const renderCameraOf = (camX: number, camY: number, v: ViewWindowSrc): { x: number; y: number } => {
  const s = realScreenSurplus(v);
  return { x: camX - s.x, y: camY - s.y };
};

/**
 * 画面→世界の換算の規則(§9-6 の3): 入力は実画面の論理座標のまま。描画のカメラ基準の「世界 − 描画のカメラ」(local)を、
 * store のカメラ基準(= 世界 − store のカメラ = local − (winX, winY))へ直す。
 */
export const renderLocalToCameraLocal = (lx: number, ly: number, winX: number, winY: number): { x: number; y: number } => ({
  x: lx - winX,
  y: ly - winY,
});

/**
 * 湧きの矩形(spawnBounds=窓×1/目標ズーム)に、実画面が窓より広い分(倍率 k=1/目標ズーム)を「湧く距離の足し分」として添える
 * (enemyUtils.generateEnemy・研究所の左右の湧きが読む)。辺の重み・辺に沿った散らばりは窓の寸法のまま(バランスは変えない)。
 * 窓=画面なら元の物をそのまま返す(=今と同じ)。
 */
export const withRealScreenReach = <T extends { width: number; height: number }>(
  b: T, v: ViewWindowSrc, k = 1,
): T & { realPadX?: number; realPadY?: number } => {
  const s = realScreenSurplus(v);
  if (s.x === 0 && s.y === 0) return b;
  return { ...b, realPadX: s.x * k, realPadY: s.y * k };
};

/**
 * 窓で測った「描画が映すワールド矩形」(spawnRefill.renderedViewRect=横は中央・縦は地平線を支点に 1/z 倍)を実画面へ広げる。
 * 実画面は窓を上下左右に (winX, winY) 広げた物=ズーム z では world で (winX/z, winY/z) 広い(支点の位置に依らない)。
 */
export const growViewRectToRealScreen = <R extends { left: number; top: number; right: number; bottom: number }>(
  r: R, v: ViewWindowSrc, zoom: number,
): R => {
  const s = realScreenSurplus(v);
  if (s.x === 0 && s.y === 0) return r;
  const z = Number.isFinite(zoom) && zoom > 0 ? Math.min(1, zoom) : 1;
  return { ...r, left: r.left - s.x / z, right: r.right + s.x / z, top: r.top - s.y / z, bottom: r.bottom + s.y / z };
};
