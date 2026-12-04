// 固定設計ビュー(固定FOV)の計算。レンダラ非依存の純粋関数で、描画(Pixi)・シミュレーション(画面外判定)・
// 入力(タップ→ワールド)の3系統が同じ論理座標を共有するための単一の真実。
//
// 基準は 9:16 縦(スマホは縦持ち専用=OrientationGuard が横持ちを止める)。PC の横長は下の VIEW_PC_* の分岐(research/PC_SUPPORT.md)。
// 設計思想(SerialGames「スマホゲーム画面デザイン」+ アクション向けの追加):
//  ・基準は 9:16 の「コア」(VIEW_CORE_W×VIEW_CORE_H)。これは【必ず全部見える】=重要物の安全領域。
//  ・コアを contain した上で、余った軸だけ世界を伸ばして画面を埋める(★黒帯を出さない)。
//    └ 縦長端末(9:19.5〜9:21)=横固定で縦へ伸び / 縦に広い端末(タブレット3:4等)=縦固定で横へ伸びる
//      (記事の「縦長は横固定縦伸ばし・横に広いは縦固定横伸ばし」をそのまま縦持ちに適用)。
//  ・伸ばし軸は VIEW_MAX_W/H で頭打ち(=見せ過ぎ防止)。記事には無い、アクションゲーム固有のFOV公平性。
//    「大画面ほど戦場が広く見えて有利」を防ぎ、どの端末でもほぼ同じ視野にする。
// 出力 scale は「ワールドpx → デバイスpx」。Pixi では app.stage.scale に入れ(端末解像度のまま拡縮=キレ維持)、
// 入力では (clientX-rect.left)/scale で論理座標へ戻す。logicalW/H はシーン(screenW/H)とシム(gameBounds)が使う。

// 必ず見える 9:16 コア(ワールドpx・縦持ち)。CORE_W は中位スマホのCSS幅(~390-430)に近い値=旧来の1:1の見え方を
// ほぼ維持(scale≈1)。社長が実機で微調整可。
import { viewFrameFor, farBandOfScreenH, type Rect } from './viewFrame';

export const VIEW_CORE_W = 405;
export const VIEW_CORE_H = 720;
// 伸ばし軸の上限(ワールドpx)。横=タブレット3:4で見せる横の上限 / 縦=縦長スマホ(~9:21)で見せる縦の上限。
export const VIEW_MAX_W = 540;
export const VIEW_MAX_H = 960;

// ★PC版(横長の画面・research/PC_SUPPORT.md・社長裁定2026-10-02「やってみよか推薦で」→ 2026-11-24 で縦540へ):
//   横長では**縦を 540 に固定**し、横は画面の比率なり(16:9 で 960)。縦持ちの定数(VIEW_CORE_H=720)とは切り離した独立の値
//   (旧は縦720=VIEW_CORE_H で、見える面積がスマホの約2.6倍=敵が小さく遠かった。540 でキャラ約1.33倍・面積は約1.5倍)。
//   16:9 より横に広い画面はゲームの枠そのものを 16:9 に絞る(左右に帯=Game.tsx の .game-frame)ので、横は 960 を超えない
//   (ウルトラワイドで横が見え過ぎて有利になる、を作らない=Vampire Survivors と同じ考え)。
export const VIEW_PC_H = 540;
export const VIEW_PC_MAX_W = Math.round((VIEW_PC_H * 16) / 9); // 960

export interface Viewport {
  scale: number;     // ワールドpx → デバイスpx(= app.stage.scale 兼 入力の割り算係数)
  logicalW: number;  // シーン/シムが使う論理画面幅(ワールドpx)
  logicalH: number;  // 〃 高さ
}

// 実デバイス解像度(CSS px)から、固定ビューの scale と論理寸法を算出する。
export const computeViewport = (realW: number, realH: number): Viewport => {
  // research/VIEWPORT_FRAME.md §9(既定 ON): 「固定の窓がはみ出さない方」の倍率。`?viewframe=0` の時だけ下の今の式。
  const f = viewFrameFor(realW, realH);
  if (f) return { scale: f.scale, logicalW: f.logicalW, logicalH: f.logicalH };
  return computeViewportLegacy(realW, realH);
};

/** 今の式(`?viewframe=0`・窓より前の固定FOV)。並べ比べのテストと逃げ道が使う。 */
export const computeViewportLegacy = (realW: number, realH: number): Viewport => {
  const w = Math.max(1, realW);
  const h = Math.max(1, realH);
  if (w >= h) {
    // 横長(PC・タブレットの横持ち)と正方形: 縦=540 固定。横は比率なり(枠が 16:9 に絞られていれば 960。
    // 万一絞られていなくても 960 で頭打ち=見せ過ぎない)。境目を 1:1 に置くのは、縦持ちの式(3:4 より横に広い所では 横540・縦=540÷比率)と
    // 横長の式(縦540・横=540×比率)が**正方形でちょうど同じ 540×540 で繋がる**から(境目で視野が跳ぶ、を作らない=設計監査 B-3)。
    // 旧(縦720)は 3:4 で両式が 540×720 に揃うので境目が 3:4 だった。幅/高さ 3:4〜1:1 の窓は今は縦持ちの式に入る。
    // 縦持ちのスマホ(9:16〜9:21)・iPad の縦持ち(〜3:4)はこの分岐に入らず、結果も変わらない。
    const scale = Math.max(h / VIEW_PC_H, w / VIEW_PC_MAX_W);
    return { scale, logicalW: w / scale, logicalH: h / scale };
  }
  // コアを contain する最大スケール: scale ≤ これ で「コアが全部見える」。余った軸は世界が伸びる(黒帯なし)。
  const sContain = Math.min(w / VIEW_CORE_W, h / VIEW_CORE_H);
  // 伸ばし軸を MAX 以下に収める最小スケール: scale ≥ これ で「見せ過ぎない」。
  const sCap = Math.max(w / VIEW_MAX_W, h / VIEW_MAX_H);
  // 通常域(縦持ちスマホ 9:16〜9:21 / タブレット 3:4)では sCap ≤ sContain なので scale=sContain(クランプ不発)。
  // 極端アスペクトのみ sCap が勝ち、伸ばし軸を頭打ちにする(その分コアの反対軸が僅かに減るが黒帯は出さない)。
  const scale = Math.max(sContain, sCap);
  return { scale, logicalW: w / scale, logicalH: h / scale };
};

/** 画面の構成(論理画面・遊べる窓・窓の中の遠景の帯)。今の式(`?viewframe=0`)は窓=論理画面全体・帯は今の屋外の式。 */
export interface ViewLayout extends Viewport {
  /** 遊べる窓(論理画面の中の矩形)= store の gameBounds(幅×高さ)と winX/winY。 */
  win: Rect;
  /** 窓の中の遠景の帯の高さ(spawnRefill.farBackdropHeightFor(win.h) と同じ値)。 */
  bandH: number;
}

/** 実画面(CSS px)→ 画面の構成。Game(gameBounds)・PixiStage(描画)・入力が同じこの1本を引く(§9-5 の1)。 */
export const viewLayoutFor = (realW: number, realH: number): ViewLayout => {
  const f = viewFrameFor(realW, realH);
  if (f) return { scale: f.scale, logicalW: f.logicalW, logicalH: f.logicalH, win: f.win, bandH: f.bandH };
  const v = computeViewportLegacy(realW, realH);
  return { ...v, win: { x: 0, y: 0, w: v.logicalW, h: v.logicalH }, bandH: farBandOfScreenH(v.logicalH) };
};

/**
 * PC の横長で HUD・ゲーム中のメニューを拡大する倍率(research/PC_SUPPORT.md 段3・components/HudScale.tsx)。
 * 窓(枠)の高さ 720 基準(枠の高さ/720。ゲーム画面の見える範囲=縦540 とは別の物差し=見える範囲を変えても HUD の大きさは変わらない)を **1 / 1.25 / 1.5 / 2 の段**に丸める(連続値だとドット絵のアイコンの
 * ドットが列ごとに不揃いになる=クリエイティブ監査 #8)。横長だけ。1280×720 は 1、1366×768・1536×864(多いノートPC)と
 * 1600×900 は 1.25、1080p は 1.5、1440p は 2(ノートPCの 1.07〜1.2 を 1 に落とすと 60cm 離れて読む字がスマホの寸法のまま=段3-2 の監査 #5)。
 */
export const hudScaleFor = (frameW: number, frameH: number): number => {
  if (frameW <= frameH) return 1;
  const r = frameH / 720;
  return r >= 2 ? 2 : r >= 1.5 ? 1.5 : r >= 1.05 ? 1.25 : 1;
};
