// 画面の構成の試作(research/VIEWPORT_FRAME.md 段階1・URLツマミ `?viewframe=1` の時だけ効く)。レンダラ非依存の純関数。
//
// 決まった形(§1): 遊べる窓(画面上の論理矩形=幅×(遠景の帯+奥行き))を全端末で固定し、端末ごとの倍率は
// 「窓がはみ出さない方」(= min(実幅/窓幅, 実高/窓高))に合わせる。余り(横長=左右 / 縦長=下)は外側。
// 窓は外側に対して上寄せ・左右中央。遠景の帯は画面の上から絶対高(倍率を掛けた後の論理px)。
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
  /** 遊べる窓(論理画面の中の矩形・上寄せ・左右中央)。★物差し①。 */
  win: Rect;
  /** 遠景の帯の高さ(論理px)。 */
  bandH: number;
  /** 外側(窓の外の論理画面)。左・右・下の順。幅か高さが 0 のものは入れない。 */
  outside: Rect[];
}

/** 窓の高さ(帯+奥行き)。 */
export const viewFrameWinH = (p: ViewFrameParams): number => p.bandH + p.depthH;

/** 実画面(CSS px)から倍率・論理寸法・窓・外側を出す(はみ出さない方に合わせる)。 */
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
  const winH = Math.min(winFullH, logicalH);
  const win: Rect = { x: (logicalW - p.winW) / 2, y: 0, w: p.winW, h: winH };
  const outside: Rect[] = [];
  const EPS = 0.5; // 丸めの端数(0.5論理px未満)は外側と呼ばない
  if (win.x > EPS) {
    outside.push({ x: 0, y: 0, w: win.x, h: logicalH });
    outside.push({ x: win.x + win.w, y: 0, w: logicalW - (win.x + win.w), h: logicalH });
  }
  if (logicalH - winH > EPS) outside.push({ x: win.x, y: winH, w: win.w, h: logicalH - winH });
  return { scale, logicalW, logicalH, win, bandH: p.bandH, outside };
};

/** URL の検索文字列からツマミを読む(`?viewframe=1` でなければ null)。純関数(テスト可)。 */
export const parseViewFrameParams = (search: string): ViewFrameParams | null => {
  const q = new URLSearchParams(search);
  if (q.get('viewframe') !== '1') return null;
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

let cached: ViewFrameParams | null | undefined;
/** 実行中のページのツマミ(1回だけ読む)。ブラウザ以外(テスト)は null=今の式のまま。 */
export const getViewFrameParams = (): ViewFrameParams | null => {
  if (cached !== undefined) return cached;
  cached = typeof window === 'undefined' || !window.location ? null : parseViewFrameParams(window.location.search);
  // 横長で開いたページは横の窓(960×540)へ(開いた時の向きで1回だけ決める)。旧: 縦の窓をそのまま横画面に収めて引き過ぎた(社長 2026-12-03 折りたたみの横持ち)。
  if (cached) cached = viewFrameParamsFor(cached, window.innerWidth > window.innerHeight, window.location.search);
  return cached;
};
