// 画面の構成(research/VIEWPORT_FRAME.md §9 段階2+本採用・既定で ON・`?viewframe=0` で今の式へ戻す)。レンダラ非依存の純関数。
//
// 決まった形(§1): 遊べる窓(画面上の論理矩形=幅×(遠景の帯+奥行き))を全端末で固定し、端末ごとの倍率は
// 「窓がはみ出さない方」(= min(実幅/窓幅, 実高/窓高))に合わせる。余り(横長=左右 / 縦長=下)は外側。
// 窓は外側に対して左右中央。縦に長い画面は上下の真ん中(§9-6 案1)・縦の短い画面は窓の下が削れる。帯の高さは窓の高さから今の式で出す。
//
// 基準の値(★未決 #1 の試作の既定): 標準の iPhone 縦持ち 393×852(★#4 の裁定)の今の見え方から逆算する。
//  ・窓の幅 = 今の式(viewport.computeViewport)の 393×852 の論理幅(405)
//  ・窓の高さ(帯+奥行き)= 同じく論理高(≈878.0)
//  ・帯の高さ = 今の遠景の帯の式(pixiScene.farBackdropHeight の屋外=0.26×高さ・下限168・上限0.38×高さ)を 878 に当てた値(≈228.3)
// ⇒ 393×852 では倍率・論理寸法・帯の高さが今と同じ(=見え方が1pxも動かない・テストで固定)。

/** 基準の端末(標準の iPhone 縦持ち・論理 CSS px)。 */
export const VF_BASE_REAL_W = 393;
export const VF_BASE_REAL_H = 852;
/** 今の式の 393×852 の倍率(= 393/405)。viewport.VIEW_CORE_W=405 の contain がそのまま効く(高さ側は 852/720 で余裕)。 */
const BASE_SCALE = VF_BASE_REAL_W / 405;
/** 窓の幅(論理px)= 393×852 の今の見え方そのまま。社長裁定2026-12-03「ズームで見せるべきだな」で 360 から 405 へ戻した
 *  (窓を小さくして大きく見せるのは見える範囲を削るだけ=本末転倒。大きく見せたい分はカメラのズームで足す)。 */
export const VF_DEFAULT_WIN_W = 405;
/** 窓の高さ(遠景の帯+奥行き・論理px)= 852 / (393/405)。 */
export const VF_DEFAULT_WIN_TOTAL_H = VF_BASE_REAL_H / BASE_SCALE;
/** 今の屋外の遠景の帯の式(pixiScene の FAR_BACKDROP_* の写し)。 */
export const farBandOfScreenH = (h: number): number => Math.min(h * 0.38, Math.max(168, h * 0.26));
/** 帯の高さ(論理px)の既定 = 今の式を基準の高さに当てた値。 */
export const VF_DEFAULT_BAND_H = farBandOfScreenH(VF_DEFAULT_WIN_TOTAL_H);
/** 窓の奥行き(帯の下〜窓の下端・論理px)の既定(≈650)。 */
export const VF_DEFAULT_DEPTH_H = VF_DEFAULT_WIN_TOTAL_H - VF_DEFAULT_BAND_H;
/**
 * 縦の窓で必ず見せる高さ(論理px)= 今の縦持ちの式の VIEW_CORE_H(720)。縦の短い画面(SE 375×667 等)は窓を丸ごと収めて縮めず、
 * 横幅に合わせて手前(窓の下)を削る=キャラの大きさは今のまま(社長 2026-12-03「はい」=縦の窓 405・短い画面は横幅合わせ)。
 */
export const VF_CORE_H = 720;

export interface ViewFrameParams {
  /** 窓の幅(論理px)。 */
  winW: number;
  /** 遠景の帯の高さ(論理px・絶対)。 */
  bandH: number;
  /** 窓の奥行き(帯の下〜窓の下端・論理px)。窓の高さ = bandH + depthH。 */
  depthH: number;
  /** 外側の暗さ(0=暗くしない〜1=真っ黒)。 */
  dark: number;
  /** 外側の境目のぼかし幅(論理px・0=くっきり)。 */
  edge: number;
  /** 帯と地面の継ぎ目を「奥へ遠ざかるコピー」で埋めるか(社長「コピーで増やす作戦」)。 */
  recede: boolean;
}

export const VF_DEFAULT_PARAMS: ViewFrameParams = {
  winW: VF_DEFAULT_WIN_W, bandH: VF_DEFAULT_BAND_H, depthH: VF_DEFAULT_DEPTH_H, dark: 0, edge: 0, recede: false, // 外側は暗くしない(社長2026-12-03「この境界の黒い部分やめて！」=画面の縁は今までどおりの楕円の周辺減光だけ)。`?vfdark=` で試せる
};

export interface Rect { x: number; y: number; w: number; h: number }

export interface ViewFrame {
  /** ワールド(論理)px → デバイスpx(= app.stage.scale)。 */
  scale: number;
  /** 論理画面(= 実画面 / scale)。描画の範囲(★物差し②)。 */
  logicalW: number;
  logicalH: number;
  /**
   * 遊べる窓(論理画面の中の矩形・左右中央)。★物差し①(= store の gameBounds)。
   * 縦: 縦の短い画面は窓の下が削れて画面の高さ(y=0)/縦に長い画面は窓を上下の真ん中(y=余りの半分・§9-6 案1)。
   */
  win: Rect;
  /** 窓の中の遠景の帯の高さ(論理px)= 窓の高さに今の屋外の帯の式を当てた値(spawnRefill.farBackdropHeightFor と同じ1本・§9-6)。 */
  bandH: number;
  /** 外側(窓の外の論理画面)。左・右・上・下の順。幅か高さが 0 のものは入れない。 */
  outside: Rect[];
}

/** 窓の高さ(帯+奥行き)。 */
export const viewFrameWinH = (p: ViewFrameParams): number => p.bandH + p.depthH;

/** 丸めの端数(0.5論理px未満)は余りと呼ばない(窓=画面の端末で gameBounds が今と1bitも変わらないように画面に揃える)。 */
const VF_SNAP_EPS = 0.5;

/**
 * 実画面(CSS px)から倍率・論理寸法・窓・外側を出す(はみ出さない方に合わせる)。
 * 帯の高さは窓の高さから今の屋外の式で出す(縦の短い画面=削れた窓の高さ=今の SE と同じ 187・標準=228・縦に長い画面=窓の全高の 228)。
 */
export const computeViewFrame = (realW: number, realH: number, p: ViewFrameParams = VF_DEFAULT_PARAMS): ViewFrame => {
  const w = Math.max(1, realW);
  const h = Math.max(1, realH);
  const winFullH = viewFrameWinH(p);
  // 縦の窓: 横幅 と「必ず見せる高さ(VF_CORE_H・窓より低ければ窓の高さ)」の収まる方。縦の短い画面は窓の下が削れる。
  // 横の窓: 窓が丸ごと収まる方(今のまま)。
  const portraitWin = p.winW < winFullH;
  const needH = portraitWin ? Math.min(winFullH, VF_CORE_H) : winFullH;
  const scale = Math.min(w / p.winW, h / needH);
  const logicalW = w / scale;
  const logicalH = h / scale;
  // 横: 窓の幅(余りが 0.5 未満なら画面の幅そのもの)。縦: 縦に長い画面は上下の真ん中・短い画面は下が削れる(= 画面の高さ)。
  const winW = logicalW - p.winW < VF_SNAP_EPS ? logicalW : p.winW;
  const surplusH = logicalH - winFullH;
  const winH = surplusH < VF_SNAP_EPS ? logicalH : winFullH;
  const win: Rect = { x: (logicalW - winW) / 2, y: (logicalH - winH) / 2, w: winW, h: winH };
  const outside: Rect[] = [];
  if (win.x > 0) {
    outside.push({ x: 0, y: 0, w: win.x, h: logicalH });
    outside.push({ x: win.x + win.w, y: 0, w: logicalW - (win.x + win.w), h: logicalH });
  }
  if (win.y > 0) {
    outside.push({ x: win.x, y: 0, w: win.w, h: win.y });
    outside.push({ x: win.x, y: win.y + win.h, w: win.w, h: logicalH - (win.y + win.h) });
  }
  return { scale, logicalW, logicalH, win, bandH: farBandOfScreenH(winH), outside };
};

/**
 * URL の検索文字列からツマミを読む(`?viewframe=0` の時だけ null=今の式へ戻す逃げ道)。純関数(テスト可)。
 * 既定(ツマミ無し)は窓(VF_DEFAULT_PARAMS)。試作のツマミ(?vfw 等)はそのまま生かす(§9-6 (B) の未決=今は残す)。
 */
export const parseViewFrameParams = (search: string): ViewFrameParams | null => {
  const q = new URLSearchParams(search);
  if (q.get('viewframe') === '0') return null;
  const num = (k: string, def: number, lo: number, hi: number): number => {
    const v = q.get(k);
    if (v === null || v === '') return def;
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
  };
  return {
    winW: num('vfw', VF_DEFAULT_PARAMS.winW, 200, 1200),
    bandH: num('vfband', VF_DEFAULT_PARAMS.bandH, 60, 600),
    depthH: num('vfdepth', VF_DEFAULT_PARAMS.depthH, 200, 1200),
    dark: num('vfdark', VF_DEFAULT_PARAMS.dark, 0, 1),
    edge: num('vfedge', VF_DEFAULT_PARAMS.edge, 0, 200),
    recede: q.get('vfrecede') === '1',
  };
};

/** 横画面(PC・タブレット/折りたたみの横持ち)の窓(社長 2026-12-03「横持ち推薦で進めて」=横960×縦540・今の PC の見える範囲と同じ)。 */
export const VF_LAND_WIN_W = 960;
export const VF_LAND_WIN_H = 540;
/** 横画面の帯の高さ = 今の屋外の遠景の帯の式を縦540に当てた値(=今の PC の帯と同じ 168)。 */
export const VF_LAND_BAND_H = farBandOfScreenH(VF_LAND_WIN_H);

/**
 * 画面の向きで窓を選ぶ(純関数)。縦持ち=そのまま(窓360×≈780)/横長=横の窓(960×540・帯168)。
 * 外側の見せ方(dark・edge・recede)は縦持ちと同じツマミを使う。横の窓は `?vflw=` `?vflh=` で試せる。
 */
export const viewFrameParamsFor = (p: ViewFrameParams, landscape: boolean, search = ''): ViewFrameParams => {
  if (!landscape) return p;
  const q = new URLSearchParams(search);
  const num = (k: string, def: number, lo: number, hi: number): number => {
    const v = q.get(k);
    if (v === null || v === '') return def;
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
  };
  const winW = num('vflw', VF_LAND_WIN_W, 300, 2000);
  const winH = num('vflh', VF_LAND_WIN_H, 200, 1200);
  const bandH = farBandOfScreenH(winH);
  return { ...p, winW, bandH, depthH: winH - bandH };
};

let pageParams: ViewFrameParams | null | undefined;
/** テスト用の差し込み口(undefined=ページのツマミ/null=今の式/値=その窓)。テストは window が無いので既定は今の式。 */
let paramsOverride: ViewFrameParams | null | undefined;
export const setViewFrameParamsOverride = (p: ViewFrameParams | null | undefined): void => { paramsOverride = p; };

/**
 * 実行中のページの窓のツマミ(縦持ちの値・向きは viewFrameFor が毎回選ぶ)。`?viewframe=0`=null(今の式)。
 * ブラウザ以外(テスト)は null=今の式のまま(差し込み口 setViewFrameParamsOverride で窓を試せる)。
 */
export const getViewFrameParams = (): ViewFrameParams | null => {
  if (paramsOverride !== undefined) return paramsOverride;
  if (pageParams !== undefined) return pageParams;
  pageParams = typeof window === 'undefined' || !window.location ? null : parseViewFrameParams(window.location.search);
  return pageParams;
};

const pageSearch = (): string => (typeof window !== 'undefined' && window.location ? window.location.search : '');

/**
 * 実画面(CSS px)の今の窓(resize のたびに選び直す・§9-5 の1)。向きは computeViewport と同じ `w >= h`(正方形は横の窓)。
 * null=`?viewframe=0`(今の式)。PixiStage・Game・入力が同じこの1か所を引く。
 */
export const viewFrameFor = (realW: number, realH: number): ViewFrame | null => {
  const p = getViewFrameParams();
  if (!p) return null;
  return computeViewFrame(realW, realH, viewFrameParamsFor(p, realW >= realH, pageSearch()));
};
