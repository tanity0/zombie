// 遠景森1(地平の森)の縦の配置と、そこから出る「地平線フェードの境目」(森の足元の行)の純関数(PixiJS を読まない)。
// 設計書: research/PERSPECTIVE_PROJECTION.md §3-9d「utils へ移す物」(森の足元の行を出す純関数)・§3-9o エ。
//
// pixiScene の horizonForestY / horizonForestHeight / horizonActorHideScreenY はこの関数を呼ぶ(値は1本)。
// ゲーム側の「ゲームの画面」(utils/projGameView・★#38)も同じ関数で地平線フェードの境目を出す。
// 定数・ツマミ(?northscale= 等)は pixiScene から移した(値と式は元のまま)。
import { projTsNum } from './projFlag';

export const HORIZON_FOREST_HEIGHT_RATIO = 0.22;
export const HORIZON_FOREST_MIN_HEIGHT = 120;
export const HORIZON_FOREST_MAX_HEIGHT = 185;
/** 遠景森1(地平の森)のサイズ倍率(社長指示v0.25.1884「1.5倍」)。通常ステージのみ(stage5/tutorialは実寸固定)。 */
export const FAR_FOREST_SIZE_SCALE = 1.5;
export const HORIZON_FOREST_OVERLAP_RATIO = 0.18;
export const HORIZON_FOREST_Y_OFFSET_PX = -100;
/** ステージ2だけ遠景森1を下げる量(px)。他ステージは0。 */
export const LAB_HORIZON_FOREST_EXTRA_DOWN = 20;
/** ステージ5の森1の高さ(px・社長指示v0.25.1743で150→130)。 */
export const STAGE5_HORIZON_FOREST_HEIGHT_PX = 130;
/** ステージ5の森1の底=境界線から下へ(px)。 */
export const STAGE5_HORIZON_FOREST_DOWN_PX = 20;
/** チュートリアル: 遠景内の水面下端(クロップ後710px基準)。 */
export const TUTORIAL_HORIZON_WATER_BOTTOM_FRAC = 516 / 710;
/** チュートリアル: 帯上端が水面に被る量(v0.25.1819: 社長指示「10px上へ」で44→54)。 */
export const TUTORIAL_HORIZON_HEAD_PX = 54;
/** チュートリアル: v0.25.1819: 社長指示「高さを10px縮める」+上移動10px分で20→40(下端=境界線−40px)。 */
export const TUTORIAL_HORIZON_HEIGHT_TRIM_PX = 40;
export const HORIZON_ACTOR_HIDE_OFFSET_PX = 0;
// 北部(stage-4=snow)の遠景森1(氷壁)の拡大/上移動/高さトリム。?northscale= /?northup= /?northtrim= で現地調整可。
export const NORTH_FAR_FOREST_EXTRA_SCALE = projTsNum('northscale', 1.5);   // 全体1.5倍にさらに上乗せ(=元base比2.25倍)
export const NORTH_FAR_FOREST_UP_PX = projTsNum('northup', 50);            // 位置を上へ(px。上=Y減算)。v1890で-50、v1891で50に確定(社長・下-50から100px上=+50)
export const NORTH_FAR_FOREST_HEIGHT_TRIM_PX = projTsNum('northtrim', 100); // 高さを戻す(px)
/** エンディング: 奥(遠景森1・地平帯)。既定=等倍。 */
export const ENDING_HORIZON_SCALE = Math.max(0.2, projTsNum('endhz', 1));
// 遠景森1(地平の森)の縦「上移動」px を全ステージ個別に持たせる(上=Y減算)。ミッションコード名の ?mXup= で現地調整
// (m0up=tutorial 〜 m7up, ex1up/ex2up)。社長指示v0.25.1901。経緯は pixiScene の旧い定義のコメント(git の履歴)。
export const HORIZON_FOREST_UP_BY_STAGE: Readonly<Record<string, number>> = {
  'stage-tutorial': projTsNum('m0up', 0),
  'stage-1': projTsNum('m1up', 60), // 40→60(社長v0.25.1942「森1を20px上へ」)
  'stage-2': projTsNum('m2up', 60),
  'stage-3': projTsNum('m3up', 50),
  'stage-4': projTsNum('m4up', 0),
  'stage-5': projTsNum('m5up', 0),
  'stage-6': projTsNum('m6up', 0),
  'stage-7': projTsNum('m7up', 60), // M1と同じく40→60(社長v0.25.1942「m7のも同時に」)
  'stage-ex1': projTsNum('ex1up', 0), // v0.25.3718(社長「EXステージは6だよ」): stage-6と同じ既定0へ
  'stage-ex2': projTsNum('ex2up', 0),
};

/** 森1の配置を決める入力(pixiScene の状態の写し)。 */
export interface HorizonForestInput {
  /** 論理画面の高さ。 */
  screenH: number;
  /** 遠景の帯の高さ(pixiScene.farBackdropHeight)。 */
  farH: number;
  /** 遠景の鍵(pixiScene.currentFarKey: 'tutorial' / 'snow' / 'ending' / 'lab' / 'forest' 等)。 */
  farKey: string;
  /** ステージ5(遠景 'stage5')。 */
  stage5: boolean;
  /** 研究所のテーマ。 */
  lab: boolean;
  /** ステージ別の上移動(HORIZON_FOREST_UP_BY_STAGE)。 */
  upPx: number;
}

/** 森1の高さ(pixiScene.horizonForestHeight の式)。 */
export const horizonForestHeightFor = (i: HorizonForestInput): number => {
  const base = Math.min(
    HORIZON_FOREST_MAX_HEIGHT,
    Math.max(HORIZON_FOREST_MIN_HEIGHT, i.screenH * HORIZON_FOREST_HEIGHT_RATIO)
  );
  if (i.farKey === 'tutorial') {
    return i.farH * (1 - TUTORIAL_HORIZON_WATER_BOTTOM_FRAC) + TUTORIAL_HORIZON_HEAD_PX - TUTORIAL_HORIZON_HEIGHT_TRIM_PX;
  }
  const northExtra = i.farKey === 'snow' ? NORTH_FAR_FOREST_EXTRA_SCALE : 1;
  const northTrim = i.farKey === 'snow' ? NORTH_FAR_FOREST_HEIGHT_TRIM_PX : 0;
  const endingScale = i.farKey === 'ending' ? ENDING_HORIZON_SCALE : 1;
  return i.stage5 ? STAGE5_HORIZON_FOREST_HEIGHT_PX : base * FAR_FOREST_SIZE_SCALE * northExtra * endingScale - northTrim;
};

/** 森1の上端のローカルY(pixiScene.horizonForestY の式)。 */
export const horizonForestYFor = (i: HorizonForestInput, horizonH: number): number => {
  const up = i.upPx;
  if (i.stage5) return i.farH + STAGE5_HORIZON_FOREST_DOWN_PX - horizonH - up;
  if (i.farKey === 'tutorial') return i.farH * TUTORIAL_HORIZON_WATER_BOTTOM_FRAC - TUTORIAL_HORIZON_HEAD_PX - up;
  return i.farH - horizonH * HORIZON_FOREST_OVERLAP_RATIO + HORIZON_FOREST_Y_OFFSET_PX + (i.lab ? LAB_HORIZON_FOREST_EXTRA_DOWN : 0)
    - (i.farKey === 'snow' ? NORTH_FAR_FOREST_UP_PX : 0)
    - up;
};

/**
 * 地平線フェードの境目(森1の足元)のローカルY(ズーム前・camera.y からの差)。
 * pixiScene.horizonActorHideScreenY と同じ値(= 森1の上端 + 高さ − HORIZON_ACTOR_HIDE_OFFSET_PX)。
 */
export const horizonForestFootLocalY = (i: HorizonForestInput): number => {
  const h = horizonForestHeightFor(i);
  return horizonForestYFor(i, h) + h - HORIZON_ACTOR_HIDE_OFFSET_PX;
};

/**
 * 地平線フェードの濃さ(pixiScene.horizonActorAlpha の式を、ズーム前のローカルY で書いた物)。
 * localY = 足元のローカルY(表示Y − camera.y)、footLocal = horizonForestFootLocalY、zoom = worldGroup のズーム、fadePx = 帯の幅(画面px)。
 * postZoomFadeAlpha の (localY·z + off − (footLocal·z + off)) / fadePx と同じ(オフセットは打ち消し合う)。
 */
export const horizonFadeAlphaAt = (localY: number, footLocal: number, zoom: number, fadePx: number): number => {
  const d = (localY - footLocal) * zoom;
  if (fadePx <= 0) return d >= 0 ? 1 : 0;
  return Math.max(0, Math.min(1, d / fadePx));
};

// ---------------------------------------------------------------------------------------------
// 森の遠景(ステージ1・ステージ7)の「地面の絵の上端の延長」(社長裁定2026-12-01・ステージ7へ広げたのも同日の社長指示)。
// 横長(PC)では論理の高さが小さく、森1(高さの下限120×1.5で固定)の下端と地面の上端(farH)の間を森2が覆い切れず、
// 奥の城と山の絵の青い霧が湖のように見えていた(ステージ7は同じ森1・森2・地面の配置で、奥の星雲の明るい帯が見えていた)。隙間が開く画面の時だけ、地面の絵の上端を森1の不透明な下端の少し上
// (森1の下に潜る位置)まで伸ばす。森1の不透明な下端は「絵の不透明な下端」と「森1の下端のフェード(マスク)の始まり」の上の方
// (フェードの中は絵が不透明でも透ける=実測でそこに青い線が残った)。森1・森2・城・月の位置と大きさ、farH(歩ける範囲・湧き・カメラ・判定の基準)は変えない=絵だけ。
// 重なっている画面(スマホ)は null=延長しない。

/** 森1の絵(horizon-forest-band.png・高さ941)の不透明な下端の割合(実測: 876行目まで不透明・877行目から半透明の裾)。絵を差し替えたら測り直す。 */
export const HORIZON_FOREST_OPAQUE_BOTTOM_FRAC = 877 / 941;
/** 森2の絵(stage1-near-forest.png・高さ512)の不透明な地面の上端の割合(実測: 381行目から95%以上が不透明)。絵を差し替えたら測り直す。 */
export const STAGE1_NEAR_FOREST_OPAQUE_TOP_FRAC = 381 / 512;
/** 伸ばした地面の上端を、森1の不透明な下端よりこれだけ上(森1の下)に潜らせる(px・論理)。 */
export const FOREST_GROUND_CAP_TUCK_PX = 3;
/**
 * 地面の延長を掛けるステージ(森1・森2・地面の絵と配置がステージ1と同じ森の遠景のもの)。
 * ステージ7は遠景(星雲)だけが違い、森1(horizon-forest-band)・森2(nearHorizon 'forest')・地面(森の地面)・上移動(60)はステージ1と同じ。
 */
export const FOREST_GROUND_CAP_STAGES: readonly string[] = ['stage-1', 'stage-7'];
export const forestGroundCapStage = (stageId: string | null | undefined): boolean =>
  !!stageId && FOREST_GROUND_CAP_STAGES.includes(stageId);

/** 森1が見た目の上で不透明な下端(絵の不透明な下端と、下端のフェードの始まりの上の方)。 */
export const horizonForestVisibleOpaqueBottom = (farTop: number, farHeight: number, opaqueBottomFrac: number, bottomFadePx: number): number =>
  farTop + Math.min(farHeight * opaqueBottomFrac, farHeight - Math.max(0, bottomFadePx));

/** 地面の延長の判定に使う配置値(すべて同じ座標系=worldGroup のローカル)。 */
export interface GroundCapInput {
  /** 森1の上端・高さ・不透明な下端の割合。 */
  farTop: number;
  farHeight: number;
  farOpaqueBottomFrac: number;
  /** 森1の下端に掛かる透明へのフェード(pixiScene.updateHorizonForestFadeMask)の幅(px)。ここから下は絵が不透明でも透けて見える。 */
  farBottomFadePx: number;
  /** 森2の上端・高さ・不透明な地面の上端の割合。 */
  nearTop: number;
  nearHeight: number;
  nearOpaqueTopFrac: number;
  /** 地面の絵の今の上端(groundBase の位置)。 */
  groundTop: number;
  /** 潜らせる量(px)。 */
  tuckPx: number;
}

/**
 * 伸ばした地面の上端(同じ座標系)。隙間が開かない(森2の不透明な地面が森1の不透明な下端まで届いている/地面がすでに
 * 森1の下に入っている)時は null=延長しない。
 */
export const groundCapTopFor = (i: GroundCapInput): number | null => {
  const farOpaqueBottom = horizonForestVisibleOpaqueBottom(i.farTop, i.farHeight, i.farOpaqueBottomFrac, i.farBottomFadePx);
  const nearOpaqueTop = i.nearTop + i.nearHeight * i.nearOpaqueTopFrac;
  if (nearOpaqueTop <= farOpaqueBottom) return null; // 森2が森1の下端まで覆っている=隙間なし
  const top = farOpaqueBottom - i.tuckPx;
  return top < i.groundTop ? top : null;
};
