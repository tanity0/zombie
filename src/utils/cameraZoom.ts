import type { EnemyType } from '../types/game';
import { DPS_SIM_URL, isDpsSimRun } from './dpsSimFlag'; // 依存ゼロの葉(循環importにならない)
import { camLensQuantR } from './camLensLink'; // 画角の演出の今の r(projFlag だけを読む葉)

// 文脈カメラズーム: 敵が多い/大型がいるほど「少し」引く。当たり/射程は変えないが、スポーンと
// ボスの交戦・離脱・画面外判定は、引いた分の実可視域に合わせる(=同じ target をゲームロジックも読む)。
// この純関数を pixiScene(カメラ)と useGameLoop/store(判定)の両方から使う。
//
// 社長指示の効き幅(私案・実機調整前提):
//  ・引きは「一回り」= 最大 CONTEXT_ZOOM_MIN(0.9)。
//  ・敵数 7体までは固定(引かない)、8体以上で線形に引き、20体で最大。
//  ・通常の大型(reaper/hunter)は従来どおり0.7。正規ボスは体格と距離に応じた専用値を使う。

export const CONTEXT_ZOOM_MIN = 0.8;        // 最大の引き(社長指示で引き幅2倍: 1.0→0.9 の 0.1 → 0.2)
export const CONTEXT_ZOOM_COUNT_FLOOR = 7;  // この体数までは引かない
export const CONTEXT_ZOOM_COUNT_CEIL = 20;  // この体数で最大引き

// 通常戦闘の引き(体数ドリブン=CONTEXT_ZOOM_MIN)は**据え置き**。`?bosszoom=0.65` 等を
// 指定した時は距離/体格プロファイルを固定値で上書きできる(0.3〜1)。指定無しなら下記の既定値。
const BOSS_ZOOM_OVERRIDE: number | null = (() => {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('bosszoom');
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0.3 && n <= 1 ? n : null;
})();
export const BOSS_ZOOM_MIN = BOSS_ZOOM_OVERRIDE ?? 0.7;

// Boss camera v3(社長指示v0.25.2947「ボスの足元では等倍。そこからの引き倍率」):
// 近(足元)=**等倍1.0** → 中距離=**1.7倍引き(1/1.7≈0.59)** → 遠距離(離脱帯まで)=**2.5倍引き(0.40)**。
// 3倍引き(0.33)は保留: 新ドット素材(1ドット≈2.24ワールドpx)が1画面px を割って間引きチラつきが
// 出る領域のため、まず2.5倍で実機確認(社長)。Distances are AABB-edge gaps, not centre-to-centre,
// so a very wide boss does not zoom out merely because its centre is far away.
export const BOSS_DISTANCE_ZOOM_NEAR_PX = 180;   // ここまで=足元(等倍)
export const BOSS_DISTANCE_ZOOM_MID_PX = 500;    // 中距離アンカー(旧FAR)
// ★2026-11-26(社長指示「ボス戦のズーム引きやカメラ位置が余裕があり過ぎる。プレイヤーとボスが大きく表示される目一杯の画角に」):
// 1200→1800。距離アンカーは「収まるかどうか」と無関係に距離だけで引く項なので、余白の出どころの1つだった
// (例: PC で真横600pxのボス=横は等倍でも収まるのに0.82まで引いていた)。傾きを2/3に寝かせ、引きは
// 主にフレーミング項(収まらない時だけ引く)に任せる。足元=等倍(NEAR)と床(profile.far)は不変。
export const BOSS_DISTANCE_ZOOM_FAR_PX = 1800;   // 遠距離アンカー(以遠は張り付き。離脱判定は画面px基準で別途換算)
export const BOSS_ZOOM_NEAR = 1.0;               // 足元=等倍(社長指示)
export const BOSS_ZOOM_MID = 1 / 1.7;            // ≈0.588=「中距離で1.7倍引き」
export const BOSS_DISTANCE_ZOOM_MIN = BOSS_ZOOM_OVERRIDE ?? 0.40;
export const BOSS_DISTANCE_ZOOM_TAU = 0.45;
export const BOSS_DISTANCE_ZOOM_RETURN_TAU = 1.0;

// v0.25.3019(社長裁定「案2で少し慣性を入れたら?」): 交戦中の距離ズーム追従を1次イージング
// (τ=0.45s・目標変化に常にワンテンポ遅れる)から**臨界減衰バネ(2次・慣性つき)**へ変更。
// バネは速度を持つので、連続的な距離変化(ボスが離れていく等)にはほぼ直結で張り付き、
// ノックバック等の瞬間的な距離ノイズだけを慣性で吸収する(オーバーシュートは臨界減衰で出ない)。
// 敵視解除後の「通常画角へ戻る」側は従来の1次(RETURN_TAU=1.0s)のまま。
// デバッグ: ?zoomspring=8 等でωを上書き(大=直結寄り・小=慣性強め)。
const ZOOM_SPRING_OVERRIDE: number | null = (() => {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('zoomspring');
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
})();
export const BOSS_ZOOM_SPRING_OMEGA = ZOOM_SPRING_OVERRIDE ?? 12; // rad/s。整定≈4.7/ω≈0.4s

/** 臨界減衰バネの1ステップ(厳密解=どんなdtでも発散しない)。zは現在値、vは現在速度(1/s)。 */
export const springSmoothZoom = (
  current: number, velocity: number, target: number, dtSec: number,
  omega: number = BOSS_ZOOM_SPRING_OMEGA,
): { z: number; v: number } => {
  const dt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
  if (dt === 0) return { z: current, v: velocity };
  const e = Math.exp(-omega * dt);
  const a = current - target;
  const b = velocity + omega * a;
  return {
    z: target + (a + b * dt) * e,
    v: (b - omega * (a + b * dt)) * e,
  };
};

export type BossZoomClass = 'compact' | 'standard' | 'giant';
export interface BossZoomProfile { near: number; mid: number; far: number }

// far のみ体格で差を付ける(人型ボスまで2.5倍で引くと絵が米粒になるため浅め)。near/mid は全級共通。
export const BOSS_ZOOM_PROFILES: Record<BossZoomClass, BossZoomProfile> = {
  compact: { near: BOSS_ZOOM_NEAR, mid: BOSS_ZOOM_MID, far: 0.48 },
  standard: { near: BOSS_ZOOM_NEAR, mid: BOSS_ZOOM_MID, far: 0.44 },
  giant: { near: BOSS_ZOOM_NEAR, mid: BOSS_ZOOM_MID, far: 0.40 },
};

const COMPACT_BOSS_TYPES = new Set<EnemyType>([
  'miguel', 'jibril', 'rafi', 'uri', 'suriel', 'acrasiel', 'idol',
  // research/GHOST_BOSS.md(幻影): 体格はプレイヤー級(40×56)=人型ボスの中でも小さい。
  // giant級の2.5倍引きだと絵が米粒になるので compact(far=0.48)。
  'guardian-phantom',
]);
// PACING_PUZZLE.md §10-14#12(フィル・監査是正): phillbossはGIANT_BOSS_TYPES(far=0.40)に登録する
// (COMPACT_BOSS_TYPES=0.48ではない=旧監査の誤記を訂正した値)。isStoryBoss経由にせず型で直接判定する
// (§10-15#8「交戦距離はphillboss型でgiant級の距離を返す分岐を1行足す。isStoryBoss経由にしない」)。
// 湖の主(2026-12-01): 立ち絵が約 540×500(手前ではさらに大きい)=巨大ボスの床(0.40)。
const GIANT_BOSS_TYPES = new Set<EnemyType>(['mimir', 'jormungand', 'skadi', 'phillboss', 'lake-lord']);
// ★収まる所そのもので決める型(2026-12-01): 従来の式(足元=等倍・距離の曲線)を持たない被写体。湖の主は湖の中=プレイヤーの手前に
// 大きく描かれるので、従来の式の「足元は等倍」だと絵が画面からはみ出す(実測: 立ち上がった主が画面幅の1.5倍)。
const FIT_ONLY_BOSS_TYPES = new Set<EnemyType>(['lake-lord']);

/**
 * ★研究所(ステージ2・stageTheme 'lab')でボス戦のカメラ(寄り・引き・先読み)を使う型(2026-12-01・社長「亡霊とアイドルも入れて」)。
 * 研究所はステージごとボス戦のカメラの外(PACING_PUZZLE.md §6.37 v4-3「専用背景構造と深い引きの相性問題を根から断つ」)だが、
 * アイドル(stage-2 の隠しボス)と交戦している間だけ入れる。研究所の他の場面のカメラは変えない。
 * 描画(pixiScene)・カメラの推定(useGameLoop)・湧きの可視域(useGameLoop)が同じこの1本を読む。
 */
export const LAB_BOSS_CAMERA_TYPES: ReadonlySet<EnemyType> = new Set<EnemyType>(['idol']);
export const bossCameraLabExcluded = (stageTheme: string | undefined, type: EnemyType): boolean =>
  stageTheme === 'lab' && !LAB_BOSS_CAMERA_TYPES.has(type);
/**
 * 研究所でのボス戦のカメラの引きの床(2026-12-01)。研究所の奥の壁は「画面に固定の遠景(天井と什器の列)」と「床と一緒に縮む窓の帯」の2枚で、
 * 引くと窓の帯が縮んで、その上に遠景の什器の列がもう1段うっすらのぞく(実測の描画倍率: 0.79 ではのぞかない・0.71〜0.72 でうっすら・0.66 ではっきり・0.52 で二重)。
 * 研究所で普段から使っている引き(群衆の引き CONTEXT_ZOOM_MIN=0.8・同値をテストで固定)より引かない。寄り(>1)はそのまま。
 */
export const LAB_BOSS_ZOOM_FLOOR = 0.8;
export const labBossZoomFloor = (stageTheme: string | undefined, target: number): number =>
  (stageTheme === 'lab' ? Math.max(LAB_BOSS_ZOOM_FLOOR, target) : target);

export const bossZoomClassFor = (type: EnemyType, isStoryBoss = false): BossZoomClass => {
  if (type === 'giantbat' && isStoryBoss) return 'giant';
  if (GIANT_BOSS_TYPES.has(type)) return 'giant';
  if (COMPACT_BOSS_TYPES.has(type)) return 'compact';
  return 'standard';
};

const smooth01 = (raw: number): number => {
  const t = Math.max(0, Math.min(1, raw));
  return t * t * (3 - 2 * t);
};

// v0.25.2954(社長指示「引きになる位置が遅い。ボスが見えない位置で引きになってる」): フレーミング項。
// 被写体(ボス中心)が画面端に近づいたら、距離アンカー曲線を待たずに「映るのに必要なズーム」まで先に引く。
//
// ★何倍まで引けるかの算定(社長依頼の答え):
//  - 床は現行の**2.5倍引き(0.40)が上限**。根拠1: 新ドット素材は1ドット≈2.24wpx で、0.40だと
//    1ドット≈0.90画面px。これ未満(3倍引き0.33≈0.75px)は間引きチラつき領域(v0.25.2947で3倍引きを
//    保留したのと同じ根拠)。根拠2: ZOOM_MIN_ABS=0.40 で監査済みのオーバースキャン/湧き/回収/マスク系を
//    そのまま使える(床を下げると全レイヤー再監査=CLAUDE.mdズーム掟)。
//  - 床0.40で縦に捉えられる限界=中心距離 (H/2−マージン)/0.40(800×600なら約610wpx)。横は約860wpx。
//    それより遠い被写体は物理的に映せない(=そこは交戦域の広さ側で扱う)。
export const BOSS_FRAME_EDGE_MARGIN_PX = 40; // 縦: 被写体中心を可視窓(帯)の端からこの画面px内側に保つ
// ★2026-11-26(社長指示「目一杯の画角」): 横の端の余白は縦と分けて 40→24。横は絵の端(下の BOSS_FRAME_FAR_HALF_FRAC)で
// 測るので、端に残す余白は少しでよい。縦(帯・地平線・霧の都合)は従来の40のまま。
// ★2026-12-03(社長「横に離れた時、お互いカメラすれすれでいい」): 24→8。プレイヤーも絵の端も画面の端すれすれまで使う。
export const BOSS_FRAME_EDGE_MARGIN_X_PX = 8;
// ★2026-11-26(社長指示「ボスをある程度捉えつつ、プレイヤーの周辺は少し捉えてるくらい」): 横で画面に収める絵の範囲。
// 中心からプレイヤーと反対側へ「半幅×この割合」まで(1=絵の遠い端まで全部=2026-10-01「ボスが見切れてる。できるだけ収めたい」の値)。
// 0.5=プレイヤー側の半身+反対側の半分=絵の幅の約3/4。巨大ボス(ミーミル=絵の幅405px≒スマホの画面幅)を
// 端まで入れようとして2倍引き(0.50)まで引いていたのが、余白の一番大きな出どころだった。予告はプレイヤーへ向かって出るので、
// 切れるのはプレイヤーから一番遠い側の端だけ。
export const BOSS_FRAME_FAR_HALF_FRAC = 0.5;
// ただし小さいボス(絵の半幅がこれ以下)は全身を収める=割合で切るのは大きいボスだけ(world px)。
// 例: 城ボス(絵の半幅≈69)=全身 / トール(140)=80 / ミーミル(203)=101。
export const BOSS_FRAME_FULL_HALF_PX = 80;
// v0.25.2969(Sonnetのヘッドレス実写で確定): 実機は**縦持ち(例390×844)**で、アクターが実際に見えるのは
// 画面全体ではなく**中央の帯**(上≈1/3は遠景アート・下≈1/4は前景の霧)。フレーミングの縦基準を
// 画面全高にすると「縦は余裕」と誤認して引かず(社長報告「上下がボス見えない」)、横は幅が狭いので
// 過剰に引く(「豆粒」)。縦の基準は**帯の高さ=画面高×この係数**で測る。
// ★2026-11-26(社長指示「目一杯の画角」): 0.45→0.55。PC(論理 960×540)では帯の半径が81px しかなく、斜め上の城ボスで0.54まで
// 引いていた。投影(遠近)で北の距離は画面上で縮む(実測 約13%)ので、帯を広げても北のボスは上の目標ライン(0.50H)付近に残る。
export const BOSS_FRAME_BAND_H_FRAC = 0.55;

/**
 * 画角の詰め具合のつまみ一式(2026-11-26)。カメラ(描画 pixiScene・カメラの推定 useGameLoop)は `BOSS_FRAMING_TUNING`(今の値)を使う。
 * **ボスの帰巣(離脱)判定だけは `BOSS_LEGACY_FRAMING_TUNING`(詰める前の値)で固定**する: 帰巣の圏内半径
 * (bossEngagement.bossRetreatKeepRadiusPx)は目標ズームで 1/z に広がるので、画角を詰めると判定まで縮む
 * (試算: PC の真横で、帰巣が始まる距離が 1365→710px に半減。スマホは変わらない)。画角の調整で
 * 「逃げ切れる距離」というゲームの判定を動かさないため、判定は旧の式のまま読む。
 * **銃の射程(weaponUtils.zoomedGunRange)も同じ**: 射程は「画面上で一定」の作りなので、カメラが寄ると
 * ワールド距離で縮む(試算: スマホ・真横300pxのミーミルでハンドガン 約355→約240px)。ボス戦中の射程は
 * この詰める前の式で推定した画角(store.gunRangeZoom)で決める(カメラの見え方は今の値のまま)。
 */
export interface BossFramingTuning {
  farPx: number;        // 距離アンカーが床(profile.far)に届く隙間距離
  /** 2人を収めるための引きの床(BOSS_FRAME_PULL_FLOOR)。0=床は profile.far だけ(従来)。 */
  pullFloor: number;
  /** 縦を「絵の上端・足元・プレイヤー」の実際の画面位置で解く(bossVerticalFitZoom)。false=見える帯の式(従来)。 */
  vertFit: boolean;
  edgeFrac: number;     // 横: プレイヤーを画面端からこの幅比より内側に置く(=横の寄せの上限)
  marginXPx: number;    // 横: 収める範囲の端を画面端からこの画面px内側に
  bandFrac: number;     // 縦: 見える帯の画面高比
  farHalfFrac: number;  // 横: 絵の中心からプレイヤーと反対側へ、半幅×この割合まで収める
  fullHalfPx: number;   // 横: ただし半幅がこれ以下なら全部収める(=max(半幅×割合, これ)・半幅は超えない)
  useArtHalfW: boolean; // 横: 絵の表(BOSS_SPRITE_FIT)に無い型も描画の枠(enemyFootBox)の半幅で測る(false=当たり判定の半幅)
  /** 収まる所まで寄る(bossFitZoom)を使うか。false=従来の式だけ(足元=等倍が上限)。 */
  fitIn: boolean;
  /** 寄りの上限(fitIn の時だけ効く)。 */
  maxIn: number;
  /** ボスを収めるための引きの最大(この値より引かない・BOSS_FRAME_PULL_MAX_ZOOM)。0=上限なし(profile.far まで・従来)。 */
  pullMaxZoom: number;
}
export const BOSS_FRAMING_TUNING: BossFramingTuning = {
  farPx: BOSS_DISTANCE_ZOOM_FAR_PX,
  pullFloor: 0.62, // = BOSS_FRAME_PULL_FLOOR(下で定義・同値をテストで固定)
  vertFit: true,
  edgeFrac: 0.10, // = BOSS_LEAD_X_PLAYER_EDGE_FRAC(下で定義・同値をテストで固定)
  marginXPx: BOSS_FRAME_EDGE_MARGIN_X_PX,
  bandFrac: BOSS_FRAME_BAND_H_FRAC,
  farHalfFrac: BOSS_FRAME_FAR_HALF_FRAC,
  fullHalfPx: BOSS_FRAME_FULL_HALF_PX,
  // 2026-11-26: 城ボス等(絵の表に無い型)は当たり判定の半幅(30)で測っていたため、絵(描画の枠は判定の2.3倍)が
  // 横の端で切れていた(スマホで真横300pxの城ボスが右端の装備欄の下に半分隠れていた)。
  useArtHalfW: true,
  // ★2026-12-01(社長指示「ボス全体的にですが、見切れるか見切れないかくらい寄って欲しい。ボスの大きさが伝わらない」):
  // 絵とプレイヤーが画面に収まる所まで寄る(bossFitZoom)。足元で等倍に止めていたのが「小さい」の一番の出どころだった
  // (スマホで足元のラフィの絵が画面幅の35%・幻影は20%)。上限は BOSS_ZOOM_IN_MAX。
  fitIn: true,
  maxIn: 1.5, // = BOSS_ZOOM_IN_MAX(下で定義・同値をテストで固定)
  pullMaxZoom: 1 / 1.4, // = BOSS_FRAME_PULL_MAX_ZOOM(下で定義・同値をテストで固定)
};
// 詰める前(2026-11-26 以前)の画角の式。カメラの見え方には使わない=ゲームの判定(帰巣・銃の射程)だけが読む。
export const BOSS_LEGACY_FRAMING_TUNING: BossFramingTuning = {
  farPx: 1200, pullFloor: 0, vertFit: false, edgeFrac: 0.28, marginXPx: 40, bandFrac: 0.45, farHalfFrac: 1, fullHalfPx: 0, useArtHalfW: false,
  fitIn: false, maxIn: 1, pullMaxZoom: 0,
};

// ★2026-12-01(社長指示「見切れるか見切れないかくらい寄って」): ボス戦の寄りの上限。等倍(1.0)を超えて寄る。
// 1.5 で、スマホ(論理 405×878)の足元のラフィは「プレイヤー+絵」が画面幅の約8割になる。絵は拡大されるので、
// これ以上はドットが粗く見え始める(実機で決める値)。
export const BOSS_ZOOM_IN_MAX = 1.5;
// 縦: プレイヤーの中心から絵の上端までに使ってよい高さ(画面高の比)。寄った時(プレイヤーは画面の高さ6割前後)に、
// 絵の上端が画面の上の端の少し内側に来る値。引いている時の縦の構図(帯・先読み)には触らない。
export const BOSS_FRAME_TOP_AVAIL_FRAC = 0.5;
// ★2026-12-03(社長「カメラワーク時 縦でも横でも、ボスと上部に余裕がありすぎる」「無駄に映してる範囲が広大」「結構離れても捉えようとするので広大」):
// 2人(プレイヤーとボス)を画面に収めるための引きは、ここより深く引かない。これ以上離れたら、ボスは画面の外へ出てよい
// (画面端のボスの方角マークが受け持つ)。技で決まる引き(bossWideShotZoom・湖の主の渦・亡霊の指差し/叫び・隕石)はこの床の外。
export const BOSS_FRAME_PULL_FLOOR = 0.62;
// ★2026-12-05(社長裁定「戦闘範囲の考えは変えず、カメラの仕様のみ」): ボスを収めるための引きの最大=1.4倍(ズーム 1/1.4≈0.714)。
// 上下・横・ボスの大きさ(profile.far の giant/standard/compact)・引きの床(BOSS_FRAME_PULL_FLOOR)のどれでも、ボスを収めるための引きはここで止める
// (これより離れたボスは画面の外へ出てよい=画面端の方角マークの受け持ち)。カメラの見え方だけ: 判定(帰巣・銃の射程)が読む
// BOSS_LEGACY_FRAMING_TUNING には掛けない(pullMaxZoom=0)。技で決まる引き(bossWideShotZoom・湖の主の渦・亡霊の指差し/叫び・隕石=呼び手が後から
// min で掛ける物、と技の範囲を被写体にする間 fullHalfW)はこの上限の外。ZOOM_MIN_ABS(0.40)はそれらのために残す。
export const BOSS_FRAME_PULL_MAX_ZOOM = 1 / 1.4;
/** ボスを収めるための引きの最大を掛ける(tuning.pullMaxZoom・技の範囲を被写体にしている間 fullHalfW は掛けない)。 */
const capBossPull = (z: number, framing: BossFramingInput | undefined, tuning: BossFramingTuning): number =>
  (tuning.pullMaxZoom > 0 && framing?.fullHalfW !== true ? Math.max(tuning.pullMaxZoom, z) : z);
// ★2026-12-03(社長合意「近い時は大きいボスの全身を入れに引かない。見切れてよい=大きさを見せる」): 近接の段。
// プレイヤーとボスの体の隙間がここ以内に入ったら近接(抜けるのは EXIT を超えた時=境目でばたつかない)。
// 近接の間は等倍より引かない(小さいボスの寄り=bossFitZoom が 1 を超えるならそちら)。絵は画面の端で切れてよい。
// 技で決まる引き(bossWideShotZoom 等・呼び手が後から min で掛ける)と、技の範囲を被写体にする間(fullHalfW)は近接より優先。
export const BOSS_NEAR_TIER_ENTER_PX = 200;
export const BOSS_NEAR_TIER_EXIT_PX = 260;
/** 近接の段か(履歴つき)。wasNear=前のフレームで近接だったか。 */
export const bossNearTier = (gapPx: number, wasNear: boolean): boolean =>
  gapPx <= (wasNear ? BOSS_NEAR_TIER_EXIT_PX : BOSS_NEAR_TIER_ENTER_PX);
// 縦(上にボス): 絵の上端を画面の上端からこの画面px より下に置く(上の HUD の列の下)。絵が遠景(空)に重なるのは構わない。
export const BOSS_FRAME_TOP_SAFE_PX = 56;
// 縦(上にボス): 足元の地平線フェードの濃さをこれ以上に保つ(足元が森の奥へ溶けない)。
export const BOSS_FRAME_FEET_ALPHA_MIN = 0.9;

/** 横で画面に収める「絵の中心からプレイヤーと反対側への幅」(world px)。引きの要求と横の先読みが同じ値を使う。 */
export const bossFramedHalfW = (
  framing: { halfW?: number; artHalfW?: number; fullHalfW?: boolean }, tuning: BossFramingTuning = BOSS_FRAMING_TUNING,
): number => {
  const base = Math.max(0, (tuning.useArtHalfW ? (framing.artHalfW ?? framing.halfW) : framing.halfW) ?? 0);
  if (framing.fullHalfW === true) return base; // 技の範囲を被写体にしている間(亡霊の叫びの円)は遠い側も切らない
  return Math.min(base, Math.max(tuning.farHalfFrac * base, tuning.fullHalfPx));
};

export const bossFramingZoom = (
  dxCenter: number, dyCenter: number, viewport: { width: number; height: number },
  tuning: BossFramingTuning = BOSS_FRAMING_TUNING,
): number => {
  // 役割分担(社長スクショ3枚+実写から):
  // ・**縦=ズーム担当**: 帯の半径で全量を測る=上下に離れたら素直に引いてボスを小さく映す。
  // ・**横=寄せ+ズーム**(v0.25.3066・社長報告「横のズーム引きがボスを捉えきれてない。画面外にいる」):
  //   旧needX(中心差の半分+MID床)は退役済みの描画側パン(bossViewBiasX=寄せ50%負担)前提だった。
  //   現行の横先読み(bossCameraLeadX)の寄せは画面幅の(0.5−PLAYER_EDGE)(2026-11-26〜 0.30W)が上限なので、
  //   可視条件は |dx|·z ≤ (1−PLAYER_EDGE)·W − margin。これをそのまま要求にし、MID床は撤去
  //   (最終床は縦と同じく bossDistanceZoomTarget の profile.far=縦横で引ける深さを揃える)。
  const bandHalfY = (viewport.height * tuning.bandFrac) / 2;
  const needY = Math.max(0.01, bandHalfY - BOSS_FRAME_EDGE_MARGIN_PX) / Math.max(1, Math.abs(dyCenter));
  return Math.min(bossVisibilityZoomX(dxCenter, viewport.width, tuning), needY);
};

// v0.25.3067(社長報告2回目「まだ捉えきれてない。城ボス程度だとまったく画面内に入ってない」):
// **横の可視条件だけを切り出した硬い上限**。これを bossDistanceZoomTarget で「薄めずに」掛ける。
//
// v3066で可視条件そのものは正しくしたが、bossDistanceZoomTarget 側がフレーミング要求を
// 重み w(NEAR→MIDの滑らかな立ち上がり・v2964)で**薄めて**混ぜていたため、中距離では必要な引きの
// 6〜7割しか出ていなかった(例: 横400px・W390 で 必要0.60 に対し実際0.67=ボスは画面外)。
// さらに w の物差しが **AABBの隙間距離** なので、**体が大きいボスほど隙間が小さく=薄まったまま
// 飽和しない**(城ボス/ミーミルで症状が強く出た理由。中心距離500pxでも隙間は380px程度)。
// ⇒ 「見えるか見えないか」は構図の好みではなく可視の必要条件なので、重みで薄めてはいけない。
//
// 連続性: この上限は |dx| の連続関数(近いほど1を超えて効かない)なので、NEAR帯にそのまま掛けても
// 段差が出ない=足元の等倍(社長裁定v2947)も、上限が1を超えている限り従来どおり保たれる。
// 縦(needY)は「見える帯0.45H に収める」という**構図の好み**なので従来どおり w で薄めて混ぜる
// (社長が何度も調整した縦の絵作りには触れない)。
export const bossVisibilityZoomX = (
  dxCenter: number, viewW: number, tuning: BossFramingTuning = BOSS_FRAMING_TUNING,
): number => Math.max(0.01,
  (1 - tuning.edgeFrac) * viewW - tuning.marginXPx,
) / Math.max(1, Math.abs(dxCenter));

// ★横は「絵の端」まで画面に収める(社長指示2026-10-01「ボスとの戦いでズームが引の時、ボスが見切れてる。
// 画面にできるだけ収めたい」)。実測(縦持ち390×844・ミーミル): ボスが真横500pxで**絵の33%しか映っていなかった**
// (真上・真下は100%)。旧式は「判定の帯の中心が端から40px内側」しか見ておらず、絵の幅(ミーミル≈405wpx)の
// 半分以上が外へ出ていた。`halfW`=絵の半幅(world px)・`dxCenter`=**絵の中心**の横差で渡すと、
// 横の可視条件と横の寄せが「絵の遠い方の端」で効く。省略(halfW=0)=従来どおり。縦は従来どおり(社長が調整した構図)。
// artHalfW(2026-11-26)= 描画の枠の半幅。絵の表(BOSS_SPRITE_FIT)に在る型は halfW と同じ、無い型(城ボス等)は enemyFootBox の半幅。
// artTopUp(2026-12-01)= 判定の帯の中心(dyCenter の基準)から絵の上端までの高さ(world px・上=正)。寄り(bossFitZoom)の縦の条件だけが読む。
// fullHalfW(2026-12-01)= true なら横の幅を割合で切らない(bossFramedHalfW)。artBottomDown(2026-12-01)= 判定の帯の中心から被写体の下端まで
// (world px・下=正)。どちらも技の範囲を被写体にする間(亡霊の叫びの円)だけ渡す。省略=従来どおり。
export interface BossFramingInput {
  dxCenter: number; dyCenter: number; viewport: { width: number; height: number };
  halfW?: number; artHalfW?: number; artTopUp?: number; fullHalfW?: boolean; artBottomDown?: number;
  /** 判定の帯の中心から足元(判定の下端)まで(world px・下=正)。縦の足元の条件(bossVerticalFitZoom)が読む。 */
  feetDown?: number;
  /** 画面の縦の写し方(屋外の本編だけ渡す)。省略=縦は見える帯の式(従来)。 */
  vert?: BossVertFrame;
}
/**
 * 画面の縦の写し方(2026-12-03)。描画(pixiScene)の引きは縦の支点=地平線(farH)・寄りは画面中央、カメラは
 * プレイヤーの中心から「画面高×zoomCameraDownFrac(downBase, z)+縦の先読み(bossCameraLeadY)」だけ北に置かれる。
 * 地平線フェードは「足元のローカルY − footLocal」を z 倍した画面px が fadePx の幅で 0→1(pixiScene.horizonActorAlpha)。
 */
export interface BossVertFrame {
  /** 引きの縦の支点(遠景の帯の高さ farH・画面px)。 */
  pivotY: number;
  /** カメラの下げ量の基準(store の CAMERA_DOWN_OFFSET_FRAC)。 */
  downBase: number;
  /** 地平線フェードの境目のローカルY(utils/horizonForestLine.horizonForestFootLocalY)。 */
  footLocal: number;
  /** 地平線フェードの帯の幅(画面px・renderSpec.horizonActorFadePx)。 */
  fadePx: number;
  /** 投影(?proj=1・既定)の時の画面の縦(bossFraming.bossVertFrameFor が描画と同じ投影の1本で作る)。省略=平らな写し方(bossVerticalScreen)。 */
  screenAt?: (dyCenter: number, artTopUp: number, feetDown: number, z: number, rNow?: number) => BossVertScreen;
}
/** 縦の画面位置(画面px)と足元の濃さ。player=プレイヤーの中心・playerFoot=プレイヤーの足元。 */
export interface BossVertScreen { player: number; playerFoot: number; top: number; feet: number; feetAlpha: number }
/** 縦の解法のプレイヤーの判定の高さの既定(world px・store の PLAYER_HITBOX=player.height と同じ値。呼び手は実値を渡す)。 */
export const BOSS_FRAME_PLAYER_H = 28;
/**
 * プレイヤーの足元を置いてよい一番下(画面高の比・2026-12-03)。実写(投影・既定)で、従来のボス戦の構図でもプレイヤーの足元は
 * 画面高の 0.81〜0.83 に来ていた(縦の先読みでカメラを北へ寄せると、主人公は基準行より南=手前で大きく描かれる)。
 * その従来の一番下の少し下まで=手前の霧(画面の下 1 割)に掛からない線。
 */
export const BOSS_FRAME_PLAYER_FOOT_MAX_FRAC = 0.85;

/** 縦の画面位置(画面px)。z = カメラのズーム。描画の写し方そのもの(投影 ?proj は北を縮めるので、これより下=安全側に出る)。 */
export const bossVerticalScreen = (
  dyCenter: number, artTopUp: number, feetDown: number, H: number, v: BossVertFrame, z: number,
): BossVertScreen & { center: number; horizon: number } => {
  const piv = z < 1 ? v.pivotY : H / 2;
  const shift = bossCameraLeadY(dyCenter, H, z) * z; // 縦の先読み(カメラを北へ=全員が画面の下へ)
  const player = piv + (H / 2 + H * zoomCameraDownFrac(v.downBase, z) - piv) * z + shift;
  const center = player + dyCenter * z;
  const feet = center + feetDown * z;
  const horizon = piv + (v.footLocal - piv) * z;
  const feetAlpha = v.fadePx <= 0 ? (feet >= horizon ? 1 : 0) : Math.max(0, Math.min(1, (feet - horizon) / v.fadePx));
  return { player, playerFoot: player + (BOSS_FRAME_PLAYER_H / 2) * z, center, top: center - artTopUp * z, feet, horizon, feetAlpha };
};

/**
 * ★縦の収まり(2026-12-03・社長「まず縦に離れた時、広大すぎる」)。旧式は「判定の帯の中心が画面高×0.55の帯の内側(余白40px)」で
 * 測っていたため、上のボスに対して空と地面を大きく余らせて引いていた。今は実際の画面位置で次の2つを満たす一番寄ったズームを解く:
 *  ・絵の上端が画面の上端から BOSS_FRAME_TOP_SAFE_PX 以上下(遠景の空に重なってよい)。
 *  ・足元の地平線フェードの濃さが BOSS_FRAME_FEET_ALPHA_MIN 以上。
 *  ・寄り(>1)の時だけ: プレイヤーの足元が画面高×BOSS_FRAME_PLAYER_FOOT_MAX_FRAC(等倍の構図の方が低ければそこ)より上。上から順に 0.01 刻みで探し、境目は二分で詰める。
 */
// 解の作り置き(描画・推定・同じ呼び出しの中の2回目が同じ答えを引く)。縦の差は 2px 刻みに丸めて引く(解の揺れ ≤ 2px の差)。
const vertFitMemo = new Map<string, number>();
/** 計器・テスト: 縦の収まりを解き直した回数(作り置きに無かった回数)。 */
let vertFitSolves = 0;
export const bossVerticalFitSolveCount = (): number => vertFitSolves;
export const bossVerticalFitZoom = (framing: BossFramingInput, maxIn: number): number => {
  const v = framing.vert;
  if (!v) return Infinity;
  const H = framing.viewport.height;
  const top = Math.max(0, framing.artTopUp ?? 0), feet = Math.max(0, framing.feetDown ?? 0);
  // 画角の演出(TRUE_CAMERA.md §9-4e): 投影の写し方の時だけ、今の r を 0.02 刻みに丸めて鍵に足し、解く時もその丸めた r で枠を組む
  // (`?camfx` が無い時は undefined=鍵は今と1文字も同じ)。
  const rq = v.screenAt ? camLensQuantR() : undefined;
  const key = `${Math.round(framing.dyCenter / 2)}|${top.toFixed(1)}|${feet.toFixed(1)}|${framing.viewport.width.toFixed(1)}|${H.toFixed(1)}|${v.pivotY.toFixed(1)}|${v.footLocal.toFixed(1)}|${v.fadePx}|${v.downBase}|${v.screenAt ? 1 : 0}|${maxIn}${rq === undefined ? '' : `|r${rq.toFixed(2)}`}`;
  const hit = vertFitMemo.get(key);
  if (hit !== undefined) return hit;
  vertFitSolves++;
  const res = bossVerticalFitZoomSolve(framing, v, H, top, feet, maxIn, rq);
  if (vertFitMemo.size > 256) vertFitMemo.clear();
  vertFitMemo.set(key, res);
  return res;
};
/** テスト用: 作り置きを通さず、与えた r でそのまま解く(画角の演出の受け入れ条件 §9-5 段A-11 の「直接の解」)。 */
export const bossVerticalFitZoomDirect = (framing: BossFramingInput, maxIn: number, r?: number): number => {
  const v = framing.vert;
  if (!v) return Infinity;
  return bossVerticalFitZoomSolve(framing, v, framing.viewport.height, Math.max(0, framing.artTopUp ?? 0), Math.max(0, framing.feetDown ?? 0), maxIn, r);
};
const bossVerticalFitZoomSolve = (framing: BossFramingInput, v: BossVertFrame, H: number, top: number, feet: number, maxIn: number, rq?: number): number => {
  const at = (z: number): BossVertScreen => (v.screenAt ? v.screenAt(framing.dyCenter, top, feet, z, rq) : bossVerticalScreen(framing.dyCenter, top, feet, H, v, z));
  // プレイヤーの足元の下限(寄り>1 の時だけ): 画面高×BOSS_FRAME_PLAYER_FOOT_MAX_FRAC か、等倍の時の構図の低い方まで。
  // 引き(≤1)のプレイヤーの高さは従来の構図(縦の先読みの上限 BOSS_LEAD_PLAYER_MAX_FRAC)のまま=ここでは縛らない
  // (先読みの上限は画面pxで一定=引いても足元の高さはほぼ変わらない)。寄りでは先読みが z 倍に効いて沈むのを止める。
  const footMax = Math.max(H * BOSS_FRAME_PLAYER_FOOT_MAX_FRAC, at(1).playerFoot + 0.5);
  const ok = (z: number): boolean => {
    const s = at(z);
    // プレイヤーの足元は手前の森・霧に沈む高さより上(寄り>1 では先読みが画面pxで z 倍に効くため、ここで止める)。
    return s.top >= BOSS_FRAME_TOP_SAFE_PX && s.feetAlpha >= BOSS_FRAME_FEET_ALPHA_MIN && (z <= 1 || s.playerFoot <= footMax);
  };
  if (ok(maxIn)) return maxIn;
  // 粗く 0.05 刻みで上から探し、境目を二分で 0.05/64 まで詰める(投影の枠を組むので回数を抑える=1回の解で約30回)。
  const MIN = ZOOM_MIN_ABS, STEP = 0.05;
  let z = maxIn - STEP;
  while (z > MIN && !ok(z)) z -= STEP;
  if (z <= MIN) return MIN;
  let lo = z, hi = Math.min(maxIn, z + STEP); // lo=満たす・hi=満たさない
  for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  return lo;
};
/**
 * ★下にボス(2026-12-05・社長「プレイヤーが上でボスや敵が下の場合、カメラの画角、もう少し上をプレイヤーに詰めれるのでは?」):
 * 下側の引きの要求を、**縦の先読み(bossCameraLeadY)でプレイヤーを上げた後の**実際の画面位置で解く。
 * 旧式(見える帯の式 y1・下の余り y3)はプレイヤーが均衡構図(≈0.63H)に居る前提で下の高さを測っていたため、
 * 先読みでプレイヤーを上げて空いた下の余白を数えず、必要以上に引いていた。
 * 条件: ボスの足元(下の被写体の下端)が画面高×この比より上(手前の霧に掛からない線=プレイヤーの足元の線 BOSS_FRAME_PLAYER_FOOT_MAX_FRAC と同じ)。
 */
export const BOSS_FRAME_SOUTH_FEET_MAX_FRAC = 0.85;
// 解の作り置き(縦の収まりと同じ作り)。
const southFitMemo = new Map<string, number>();
/**
 * 下の被写体の下端(判定の帯の中心から downPx 下・world px)の画面位置が limitPx 以内に収まる一番寄ったズーム(≤maxIn)。
 * ★先読みとズームの循環: 先読みは z を引数に取り、z は先読み後の位置で決まる。ここでは z ごとに「その z の先読みを入れた画面位置」
 * (縦の写し方 v.screenAt/bossVerticalScreen の at(z)=描画とカメラの推定が読む同じ式)を評価し、条件を満たす一番大きい z を探す。
 * 下のボスでは、z を上げると先読み(上限まで)でプレイヤーが上がっても下端の画面位置は単調に画面の下へ動く(画面Y が増える。先読みの量はボスの中心を
 * 目標ラインへ寄せる分=下端との差は z と共に広がる)ので、上から粗く探して二分で詰める解き方で一致点が1つに決まる(反復なし=循環しない)。
 * 渡した縦の写し方が無い(屋内・研究所=先読み無し)時は Infinity(呼び手は従来の式のまま)。
 */
const bossSouthBottomFitZoom = (framing: BossFramingInput, downPx: number, limitPx: number, maxIn: number): number => {
  const v = framing.vert;
  if (!v) return Infinity;
  const H = framing.viewport.height;
  const top = Math.max(0, framing.artTopUp ?? 0);
  const rq = v.screenAt ? camLensQuantR() : undefined;
  const key = `${Math.round(framing.dyCenter / 2)}|${downPx.toFixed(1)}|${limitPx.toFixed(1)}|${top.toFixed(1)}|${framing.viewport.width.toFixed(1)}|${H.toFixed(1)}|${v.pivotY.toFixed(1)}|${v.footLocal.toFixed(1)}|${v.fadePx}|${v.downBase}|${v.screenAt ? 1 : 0}|${maxIn}${rq === undefined ? '' : `|r${rq.toFixed(2)}`}`;
  const hit = southFitMemo.get(key);
  if (hit !== undefined) return hit;
  const bottomAt = (z: number): number => (v.screenAt
    ? v.screenAt(framing.dyCenter, top, downPx, z, rq).feet
    : bossVerticalScreen(framing.dyCenter, top, downPx, H, v, z).feet);
  const ok = (z: number): boolean => bottomAt(z) <= limitPx;
  let res: number;
  if (ok(maxIn)) res = maxIn;
  else {
    const MIN = ZOOM_MIN_ABS, STEP = 0.05;
    let z = maxIn - STEP;
    while (z > MIN && !ok(z)) z -= STEP;
    if (z <= MIN) res = MIN;
    else {
      let lo = z, hi = Math.min(maxIn, z + STEP);
      for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
      res = lo;
    }
  }
  if (southFitMemo.size > 256) southFitMemo.clear();
  southFitMemo.set(key, res);
  return res;
};
// 縦: プレイヤーの中心から被写体の下端までに使ってよい高さ(画面高の比)。均衡構図のプレイヤーの画面比(≈0.63)の下の余り。
export const BOSS_FRAME_BOTTOM_AVAIL_FRAC = 1 - (1 + 0.26) / 2; // = 1 − (1+CAMERA_HORIZON_FRAC)/2(下で定義・同値をテストで固定)

/**
 * ★収まる所までの寄り(2026-12-01・社長指示「ボス全体的にですが、見切れるか見切れないかくらい寄って欲しい。ボスの大きさが伝わらない」)。
 * 「これより寄ると何かが画面から出る」ズーム=硬い可視条件の最小。距離の曲線(アンカー)も縦の構図の薄め(w)も入れない。
 *  ・横1: プレイヤーを端から edgeFrac に置き、絵の遠い側の端(半幅×farHalfFrac)が余白の内側(bossVisibilityZoomX と同じ)。
 *  ・横2: 絵の幅(近い側は全部・遠い側は割合)が左右の余白の内側に入る。
 *  ・横3: 絵がプレイヤーの背中側へはみ出す分が、画面の半分の内側に入る(寄せが要らない時の左右)。
 *  ・縦1: 判定の帯の中心が見える帯の内側(bossFramingZoom の needY と同じ式・ただし薄めない)。
 *  ・縦2: 絵の上端が、プレイヤーの中心から画面高×BOSS_FRAME_TOP_AVAIL_FRAC の内側。
 *  ・縦3(artBottomDown を渡した時だけ): 被写体の下端が、プレイヤーの中心から画面高×BOSS_FRAME_BOTTOM_AVAIL_FRAC−余白 の内側。
 * bossDistanceZoomTarget は「従来の式」とこれの**寄る方**を採る=従来より引くことは無い(見切れる方向には動かない)。
 */
export const bossFitZoom = (framing: BossFramingInput, tuning: BossFramingTuning = BOSS_FRAMING_TUNING): number => {
  const W = framing.viewport.width;
  const adx = Math.abs(framing.dxCenter);
  const hFar = bossFramedHalfW(framing, tuning);
  const hNear = Math.max(0, (tuning.useArtHalfW ? (framing.artHalfW ?? framing.halfW) : framing.halfW) ?? 0);
  const m = tuning.marginXPx;
  const x1 = bossVisibilityZoomX(adx + hFar, W, tuning);
  const x2 = Math.max(0.01, W - 2 * m) / Math.max(1, hNear + hFar);
  const x3 = hNear > adx ? Math.max(0.01, 0.5 * W - m) / (hNear - adx) : Infinity;
  return Math.min(x1, x2, x3, bossVerticalNeedZoom(framing, tuning));
};

/** bossFitZoom の縦の条件だけ(2026-12-03)。引きの床(pullFloor)を横にだけ掛けるため、縦の要求を切り出す。 */
export const bossVerticalNeedZoom = (framing: BossFramingInput, tuning: BossFramingTuning = BOSS_FRAMING_TUNING): number => {
  const H = framing.viewport.height;
  const y1raw = Math.max(0.01, (H * tuning.bandFrac) / 2 - BOSS_FRAME_EDGE_MARGIN_PX) / Math.max(1, Math.abs(framing.dyCenter));
  const topUp = -framing.dyCenter + Math.max(0, framing.artTopUp ?? 0); // プレイヤーの中心から絵の上端まで(上=正)
  const y2raw = topUp > 1 ? (H * BOSS_FRAME_TOP_AVAIL_FRAC) / topUp : Infinity;
  // ★2026-12-03: 縦の写し方が渡された時は、上側(絵の上端・足元)を実際の画面位置で解く(bossVerticalFitZoom)。
  // ★2026-12-05: 下にボスが居る時の下側も、縦の先読みでプレイヤーを上げた後の実際の画面位置で解く(bossSouthBottomFitZoom)。
  // 旧式(y1raw・y3raw)より引くことは無い(max)=下のボスは以前と同じか浅い引き。北・横(dyCenter ≤ 0)は従来のまま。
  const vertFit = tuning.vertFit && framing.vert != null;
  const south = vertFit && framing.dyCenter > 0;
  const y1 = vertFit && framing.dyCenter < 0 ? Infinity
    : south ? Math.max(y1raw, bossSouthBottomFitZoom(framing, Math.max(0, framing.feetDown ?? 0), H * BOSS_FRAME_SOUTH_FEET_MAX_FRAC, tuning.maxIn))
      : y1raw;
  const y2 = vertFit ? bossVerticalFitZoom(framing, tuning.maxIn) : y2raw;
  const downB = framing.artBottomDown == null ? 0 : framing.dyCenter + Math.max(0, framing.artBottomDown); // プレイヤーの中心から被写体の下端まで(下=正)
  const y3raw = downB > 1 ? Math.max(0.01, H * BOSS_FRAME_BOTTOM_AVAIL_FRAC - BOSS_FRAME_EDGE_MARGIN_PX) / downB : Infinity;
  // 下の被写体(亡霊の叫びの円)の下端=画面の下端から余白の内側(旧式の下の余り 0.37H の基準と同じ線)。
  const y3 = south && downB > 1
    ? Math.max(y3raw, bossSouthBottomFitZoom(framing, Math.max(0, framing.artBottomDown ?? 0), H - BOSS_FRAME_EDGE_MARGIN_PX, tuning.maxIn))
    : y3raw;
  return Math.min(y1, y2, y3);
};

// 入力の組み立て(絵の寸法を引く)は `bossFraming.ts` の `bossFramingFor`(renderSpec→cameraZoom の循環を避けて別ファイル)。

export const bossDistanceZoomTarget = (
  type: EnemyType, bodyDistancePx: number, isStoryBoss = false,
  framing?: BossFramingInput,
  tuning: BossFramingTuning = BOSS_FRAMING_TUNING, // 帰巣の判定・銃の射程は BOSS_LEGACY_FRAMING_TUNING(上の説明)
  near = false, // ★近接の段(bossNearTier・呼び手が履歴を持つ)。今の式(fitIn)の時だけ効く=従来の式(帰巣・射程)は読まない
): number => {
  if (BOSS_ZOOM_OVERRIDE != null) return BOSS_ZOOM_OVERRIDE;
  // ★2026-12-05(社長「湖の主だけ、近くても全体を捉えようとしちゃってる」): 湖の主(FIT_ONLY)も近接の段はほかのボスと同じ=等倍より引かない。
  // 近接でない間は従来どおり収まる所で決める(下の FIT_ONLY の分岐)。
  if (near && tuning.fitIn && framing && framing.fullHalfW !== true) {
    return Math.max(1, bossDistanceZoomTarget(type, bodyDistancePx, isStoryBoss, framing, tuning, false));
  }
  const profile = BOSS_ZOOM_PROFILES[bossZoomClassFor(type, isStoryBoss)];
  if (framing && tuning.fitIn && FIT_ONLY_BOSS_TYPES.has(type)) {
    return capBossPull(Math.max(profile.far, Math.min(tuning.maxIn, bossFitZoom(framing, tuning))), framing, tuning);
  }
  const core = bossDistanceZoomCore(profile, bodyDistancePx, framing, tuning);
  if (tuning.pullFloor <= 0 && !tuning.vertFit) return core; // 従来の式(帰巣・射程)
  // ★2026-12-03(設計チャット裁定「ボスは画面の中で見えなくなってはいけない」): 引きの床(BOSS_FRAME_PULL_FLOOR)は**横の離れ**にだけ掛ける。
  // 縦の要求(bossVerticalNeedZoom=絵の上端・足元の地平線フェード・プレイヤー)は床より深く引いてよい(下限は profile.far)。
  // = min(縦の要求, max(横の要求, 床)) と同じ。距離の曲線・横の可視条件が床より引こうとしても、縦が要らなければ床で止まる
  // (ボスは画面の外へ出てよい=方角マークの受け持ち)。技の範囲を被写体にしている間(fullHalfW=亡霊の叫び)は床を掛けない。
  const zV = framing ? Math.min(tuning.maxIn, bossVerticalNeedZoom(framing, tuning)) : Infinity;
  const floorH = framing?.fullHalfW === true ? 0 : tuning.pullFloor;
  let z = Math.max(core, Math.min(floorH, zV));
  // 縦の写し方がある時は、縦の要求より寄らない(足元が地平線フェードに沈んだまま画面に残らない)。
  if (tuning.vertFit && framing?.vert) z = Math.min(z, zV);
  return capBossPull(Math.max(profile.far, z), framing, tuning);
};

/** 従来の合成(距離の曲線+横の可視条件+縦の帯+収まる所までの寄り)。床は profile.far。 */
const bossDistanceZoomCore = (
  profile: BossZoomProfile, bodyDistancePx: number, framing: BossFramingInput | undefined, tuning: BossFramingTuning,
): number => {
  // v0.25.3013(社長指示「一定の距離を越えると一気にグイッとカーブがかかる。そうではなく常に一定に
  // 離れていくように」): 旧「2段スムーズステップ(足元→中1.7倍引き→遠)」は、足元の平坦帯を抜けた
  // 直後の区間(NEAR→MID)だけ勾配が急=「グイッ」の正体だった。**足元(NEAR以内)=等倍(v2947不変)、
  // そこから最深(FAR)まで距離に比例した一直線**へ変更=どの距離でも同じ割合で引けていく。
  // 中間アンカー(BOSS_ZOOM_MID)は距離カーブからは撤去(フレーミングの横床としては存続)。
  const anchor = bodyDistancePx <= BOSS_DISTANCE_ZOOM_NEAR_PX
    ? profile.near
    : profile.near + (profile.far - profile.near) * Math.min(1,
        (bodyDistancePx - BOSS_DISTANCE_ZOOM_NEAR_PX)
        / (tuning.farPx - BOSS_DISTANCE_ZOOM_NEAR_PX));
  if (!framing) return anchor;
  // v0.25.3067: 横の可視条件は**薄めずに**掛ける硬い上限(bossVisibilityZoomX の説明を参照)。
  // |dx|の連続関数なので NEAR帯へそのまま掛けても段差は出ない(近ければ1を超えて効かない=
  // 足元の等倍はそのまま)。床(profile.far)は従来どおりこれより優先=引きすぎない。
  // ★横は絵の**遠い方の端**で測る(|中心差|+半幅・2026-10-01)。2026-11-26: 半幅は BOSS_FRAME_FAR_HALF_FRAC 倍まで(絵の約3/4)。
  const farDx = Math.abs(framing.dxCenter) + bossFramedHalfW(framing, tuning);
  const hardX = bossVisibilityZoomX(farDx, framing.viewport.width, tuning);
  // 足元(NEAR以内)は等倍のまま(社長裁定v0.25.2947「足元では等倍」不変)。それより外では
  // アンカー曲線とフレーミング要求の**引きが強い方**を採る(=見えなくなるより早めに引く)。床はfar。
  // v0.25.2964: 縦のフレーミング項はNEAR→MIDの間で滑らかに効かせる(旧: NEAR境界の外側で即フル適用=
  // 境界をまたぐたびに目標が段差で飛び、ぎこちなさの一因だった)。
  // ★2026-12-01: 従来の式(base)と「収まる所までの寄り」(bossFitZoom・上限 maxIn)の**寄る方**。
  // 寄り方向にしか動かない=従来より引くことは無い。足元の等倍の上限(v0.25.2947)と、距離の曲線が収まる位置でも引いていた分を外す。
  const fitIn = (base: number): number => (tuning.fitIn
    ? Math.max(base, Math.min(tuning.maxIn, bossFitZoom(framing, tuning))) : base);
  if (bodyDistancePx <= BOSS_DISTANCE_ZOOM_NEAR_PX) return fitIn(Math.max(profile.far, Math.min(anchor, hardX)));
  const frame = bossFramingZoom(farDx, framing.dyCenter, framing.viewport, tuning);
  const w = smooth01((bodyDistancePx - BOSS_DISTANCE_ZOOM_NEAR_PX)
    / (BOSS_DISTANCE_ZOOM_MID_PX - BOSS_DISTANCE_ZOOM_NEAR_PX));
  const blended = anchor + (Math.min(anchor, frame) - anchor) * w; // frameが強い分だけwで効かせる
  return fitIn(Math.max(profile.far, Math.min(blended, hardX)));
};

// v0.25.3081(社長指示「この飛んでくる刃は画面内に収めたいので、この技の時は距離に関わらず引きにして」):
// **技で決まる引き**。距離カーブ(bossDistanceZoomTarget)より優先して上限を掛ける=近くても引く。
// 対象は「本体から離れた場所へ長く飛ぶ刃」を撒く技だけ:
//   スカジの氷刃(溜め skadi-blade-windup / 発射 skadi-blade)・ラフィの骨刃(bone)。
// ※氷塊/氷檻(地面に置く)や、他の突進・薙ぎ払いは対象外(画面内に収める必要が無い)。
export const BOSS_WIDE_SHOT_ZOOM = 0.55; // この技の間はここまで引く(1.8倍引き)
export const bossWideShotZoom = (type: EnemyType, bossState?: string, uriRingBurning = false): number | null => {
  // ウリの炎輪の炎が燃えている間(最後の炎が消え始めるまで)も引いたまま=輪の全体を画面に収め続ける。
  if (type === 'uri' && uriRingBurning) return BOSS_WIDE_SHOT_ZOOM;
  if (bossState === undefined) return null;
  if (type === 'skadi' && (bossState === 'skadi-blade' || bossState === 'skadi-blade-windup')) return BOSS_WIDE_SHOT_ZOOM;
  if (type === 'rafi' && bossState === 'bone') return BOSS_WIDE_SHOT_ZOOM;
  // ウリの炎輪(2026-11-30): 拘束サークル(半径300=幅600)の縁を1周して炎を並べる=縦持ちの画面幅(430)に輪が収まらない。
  // 後退〜周回〜硬直の間は引いて、輪が描かれていく所を画面に収める。
  if (type === 'uri' && (bossState === 'firering-retreat' || bossState === 'firering-orbit' || bossState === 'firering-recover')) return BOSS_WIDE_SHOT_ZOOM;
  return null;
};

export interface Aabb { x: number; y: number; width: number; height: number }
export const aabbGapDistance = (a: Aabb, b: Aabb): number => {
  const dx = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), 0);
  const dy = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height), 0);
  return Math.hypot(dx, dy);
};

/** ズーム後も画面上の距離を一定に保つため、画面pxをワールドpxへ戻す。寄り方向では拡縮しない。 */
export const zoomCompensatedWorldDistance = (screenPx: number, zoom: number): number => {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? Math.min(1, zoom) : 1;
  return screenPx / safeZoom;
};

export interface ZoomedViewportBounds { left: number; top: number; right: number; bottom: number }

/** 引きズーム後に実際に見えるワールド矩形。余白は画面pxの見た目を保ったまま換算する。
 * marginXScreenPx(省略時=marginScreenPx)で左右だけ余白を変えられる(v0.25.3005・社長指摘
 * 「左右だけズーム射程と撤退ラインが短くない?」対応: 縦長画面の左右不足分を呼び出し側が足す)。 */
export const zoomedViewportBounds = (
  camera: { x: number; y: number }, viewport: { width: number; height: number },
  zoom: number, marginScreenPx = 0, marginXScreenPx = marginScreenPx,
): ZoomedViewportBounds => {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? Math.min(1, zoom) : 1;
  const visibleW = viewport.width / safeZoom;
  const visibleH = viewport.height / safeZoom;
  const extraX = (visibleW - viewport.width) / 2;
  const extraY = (visibleH - viewport.height) / 2;
  const marginWorldY = marginScreenPx / safeZoom;
  const marginWorldX = marginXScreenPx / safeZoom;
  return {
    left: camera.x - extraX - marginWorldX,
    top: camera.y - extraY - marginWorldY,
    right: camera.x + viewport.width + extraX + marginWorldX,
    bottom: camera.y + viewport.height + extraY + marginWorldY,
  };
};

export const isPointInZoomedViewport = (
  x: number, y: number,
  camera: { x: number; y: number }, viewport: { width: number; height: number },
  zoom: number, marginScreenPx = 0, marginXScreenPx = marginScreenPx,
): boolean => {
  const b = zoomedViewportBounds(camera, viewport, zoom, marginScreenPx, marginXScreenPx);
  return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
};

// (v3005の bossOffscreenExtraMarginX/Y は v0.25.3018 の案A「プレイヤー中心の一律距離」
//  (bossEngagement.ts の bossRetreatKeepRadiusPx)への置き換えで撤去。)

// ★**安全マージンの基準はこの絶対最小値**(v0.25.2412)。
// 背景のオーバースキャン(ZOOM_OVERSCAN)・敵の回収/湧き距離・カリングは「**一番引いた時でも
// 破綻しない**」ことが条件なので、`CONTEXT_ZOOM_MIN` ではなく必ずこちらを見ること。
// CLAUDE.md の「ズーム引き考慮(必須)」で言及している v0.25.1324/1325 の潜伏バグは、
// 引きの値とマージンの基準がズレると再発する(レイヤーごとに漏れて潜伏するので気づきにくい)。
export const ZOOM_MIN_ABS = Math.min(CONTEXT_ZOOM_MIN, BOSS_ZOOM_MIN, BOSS_DISTANCE_ZOOM_MIN); // ★走りの引き(RUN_ZOOM_MIN 0.85)は 0.4 より浅いのでここに影響しない

// 大型敵(即・最大引き対象)。パンプキン/screamer は含めない(社長指示)。
const LARGE_ZOOM_TYPES = new Set<string>(['reaper', 'giantbat', 'mimir', 'jormungand', 'skadi', 'thor', 'hunter']);
export const isLargeForZoom = (type: string): boolean => LARGE_ZOOM_TYPES.has(type);

// デバッグ: ?zoomlock=1 で常時最大引き(CONTEXT_ZOOM_MIN)に固定、?zoomlock=0.9 等の数値でその倍率に固定。
// ズーム引き対応漏れ(v0.25.1324/1325で修正した潜伏バグの類)を意図的に炙り出すための開発用フラグ。
// 描画(pixiScene)と湧き/回収(useGameLoop)の両方が contextZoomTarget を読むため、ここで固定すれば
// 全系統が一貫する。通常プレイ(パラメータ無し)は完全に従来どおり(社長承認 v0.25.1331)。
const ZOOM_LOCK: number | null = (() => {
  if (typeof window === 'undefined') return null; // ヘッドレス(テスト)では常に無効
  const v = new URLSearchParams(window.location.search).get('zoomlock');
  // DPS部屋(?dpssim=1・開発用)は既定で最大の引き(ZOOM_MIN_ABS)に固定(社長指示「DPS部屋、ずーむを最大の引きにしておいて」)。
  // ?zoomlock= が明示されていればそちらを優先。本編(?dpssim 無し)は DPS_SIM_URL=false で従来どおり。
  if (v == null) return DPS_SIM_URL ? ZOOM_MIN_ABS : null;
  if (v === '1') return CONTEXT_ZOOM_MIN;
  const n = Number(v);
  return Number.isFinite(n) && n > 0.3 && n <= 1 ? n : CONTEXT_ZOOM_MIN;
})();

/**
 * DPS部屋の間、描画の最終的な倍率をこの値に固定する(null=固定しない)。ボスの距離ズーム・登場の等倍・寄りのパンチ等で
 * 別のズームへ切り替わっても引きのまま保つため、pixiScene が最終倍率をこれで上書きする。本編では常に null。
 */
export const dpsSimZoomHold = (): number | null => (isDpsSimRun() ? ZOOM_LOCK : null);

// ★B9 走りのズーム引き(社長裁定2026-10-16「3秒かけてじわじわ広がる で」・まとめHTML B9)。
//   同じ向きに RUN_ZOOM_START_MS 以上走り続け(速度ランプの sustainMs=utils/speedRamp と同じ状態を読む)、近くに敵が居なければ
//   RUN_ZOOM_MIN まで引く。戻る条件=止まる・75°以上の切り返し(sustain が0に戻る)・敵が近づく。撃つことでは戻さない
//   (速いまま撃つ方が爽快=B3の監査の推薦と揃える)。
//   ★0.85 の根拠: 群衆ズームの最大(CONTEXT_ZOOM_MIN=0.8)より浅くして、走りの引きが「敵が多い時の引き」を越えないようにした
//   (可視域は面積で約1.38倍)。プレイヤーの絵(約28px)が24px程度に収まり、スマホでドットが潰れない範囲。`?runzoom=` で上書き可。
//   進み: 位相を等速で動かし smoothstep(加速→減速のS字)で倍率にする。引き3秒・戻り1秒。敵が視界から消えて0.4秒は引き始めない(鋸歯よけ)。
const RUN_ZOOM_OVERRIDE: number | null = (() => {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('runzoom');
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0.3 && n <= 1 ? n : null;
})();
export const RUN_ZOOM_MIN = RUN_ZOOM_OVERRIDE ?? 0.85;
export const RUN_ZOOM_START_MS = 1000;
export const RUN_ZOOM_OUT_S = 3.0;    // 引き切るまで(S字)
export const RUN_ZOOM_IN_S = 1.0;     // 戻るまで(S字)
export const RUN_ZOOM_HOLD_S = 0.4;   // 敵が視界から消えてから引き始めるまでの保持
export const runZoomTarget = (sustainMs: number, enemiesNear: boolean): number => {
  if (ZOOM_LOCK != null) return 1; // 固定ズームの実機確認(?zoomlock=)では走りの引きを足さない
  return (!enemiesNear && sustainMs >= RUN_ZOOM_START_MS) ? RUN_ZOOM_MIN : 1;
};

// 目標ズーム(1.0=等倍)。敵数・大型・交戦中ボスのうち「最も深い引き」を採用。
export const contextZoomTarget = (
  enemyCount: number, hasLarge: boolean, engagedBossTarget: number | null = null,
): number => {
  if (ZOOM_LOCK != null) return ZOOM_LOCK;
  const t = Math.min(1, (enemyCount - CONTEXT_ZOOM_COUNT_FLOOR) / (CONTEXT_ZOOM_COUNT_CEIL - CONTEXT_ZOOM_COUNT_FLOOR));
  const crowdTarget = enemyCount <= CONTEXT_ZOOM_COUNT_FLOOR
    ? 1
    : 1 + (CONTEXT_ZOOM_MIN - 1) * t;
  const others = Math.min(crowdTarget, hasLarge ? BOSS_ZOOM_MIN : 1);
  // ★2026-12-01: ボス戦の寄り(>1・BOSS_ZOOM_IN_MAX まで)は、群衆/大型の引きが無い時だけそのまま通す(引きがあれば引きが勝つ)。
  if (engagedBossTarget != null && engagedBossTarget > 1 && others >= 1) return Math.min(BOSS_ZOOM_IN_MAX, engagedBossTarget);
  return Math.min(others, engagedBossTarget ?? 1);
};

// §6.37 v6(社長指示2026-08-07「ズームが引になったら上下の幅を揃える方向に調整」):
// ボス交戦の引きズームに応じてカメラの下げ量(camdown)を増やし、プレイヤーの画面位置を
// 「地平線と画面下端のちょうど中間」へ寄せる=プレイヤーから上(地平線まで)と下(画面下端まで)の
// 地面の幅が等しくなる。
// 導出: 引きの縦支点=地平線(farH)のとき プレイヤー画面比 p(z) = (0.5+off)·z + f·(1-z)
// (f=地平線の画面比)。これを p = (1+f)/2(=地平線と下端の中間)に置くと off = [0.5(1-z) - f(0.5-z)] / z。
// z=1 では off=f/2 < 従来カメラ下げの想定域 → max() で従来値がそのまま勝つ(等倍の構図は不変)。
// CAMERA_HORIZON_FRAC は描画側 FAR_BACKDROP_HEIGHT_RATIO(pixiScene・0.26)の写し(clamp前の近似)。
// 値を変える時は両方を揃えること。スポーン帯(spawnViewOffsetY)もカメラと同じこの値を読むこと
// (v0.25.2148の教訓: カメラとズレると上端で湧きが見える)。
export const CAMERA_HORIZON_FRAC = 0.26;
export const zoomCameraDownFrac = (baseFrac: number, zoom: number): number => {
  if (zoom >= 1) return baseFrac;
  const z = Math.max(ZOOM_MIN_ABS, zoom);
  const eq = (0.5 * (1 - z) - CAMERA_HORIZON_FRAC * (0.5 - z)) / z;
  return Math.max(baseFrac, eq);
};

// §6.37 v7(社長指示2026-08-08「左右みたいに、上下もカメラをそちらに寄せれないの？」):
// ボス方向への**縦のカメラ先読み(store側)**。縦は描画側のパン(worldGroupずらし)だと床の上端が
// 地平線から剥がれて「上の地面切れ」が再発するため、**カメラ本体を寄せる**(床帯はカメラ非追従=
// 地平線に貼り付いたまま。スポーン/回収/フェードは全部カメラ基準なので自動で一貫)。
// 返り値は「カメラをボス側へ寄せる世界px」(正=北/上へ寄せる)。
//
// v0.25.3002(社長報告「まだボスが上の被写体深度の中にいるのが基準になっちゃってる」):
// 北のボスは「中心差の半分・上限クランプ」(v2995〜)をやめ、**「ボスを目標の画面高さ
// (BOSS_LEAD_TARGET_SCREEN_FRAC=上のボケ/フェード帯の下)まで引き込む」を直接解く**。
// 旧方式は遠いボスで必ず上限に張り付き、毎回同じ高さ(=ボケ帯の中)に収束していた(報告の正体)。
// プレイヤーは BOSS_LEAD_PLAYER_MAX_FRAC までしか下げない(そこまで寄せても届かない超遠距離は
// 素直に諦める=画面外/上帯のまま)。南のボスは従来どおり中間寄せ+上限(下側にボケ帯問題は無い)。
// v0.25.3022(社長裁定「1」=南も北と同じ目標ライン方式): 旧「中間寄せ+上限18%」は深い引きでは
// 相対的に小さく、南のボスに対しカメラが実質プレイヤー中心のままだった(社長報告v0.25.3020
// 「縦だけプレイヤー中心で広がり続ける」)。北と対称の目標ライン解きに置き換える。
export const BOSS_LEAD_SOUTH_TARGET_SCREEN_FRAC = 0.76; // 南側: ボスをこの画面高さまで引き上げる(北0.50の鏡映=均衡0.63から等距離)
// v0.25.3045(社長指示・スクショ赤丸「地平線とプレイヤーの間の空きフィールドにプレイヤーを置いて、
// その分ボスとの距離(下の視界)を広げる」): 0.50→0.40。DoFのシャープ帯はプレイヤー追従(v1758)
// なのでボケない。地平線フェード帯(森1の足元+画面px幅)には掛からない下限として0.40を採用。
// ★2026-12-05(社長「プレイヤーが上でボスが下の場合、もう少し上をプレイヤーに詰めれるのでは?」): 0.40→0.33。
// 0.33/0.36 を実写で撮り比べ(スマホ 430×932・ステージ1/5)、0.33 でもプレイヤーは地平線のフェード帯(森の足元・CAMERA_HORIZON_FRAC 0.26 付近)に
// 掛からなかった(投影の写しでは平らな近似の 0.33 より下=画面高の 0.36〜0.46 に来る)。
export const BOSS_LEAD_PLAYER_MIN_FRAC = 0.33;          // 南側: プレイヤーをこの画面高さまでしか上げない
// v0.25.3015(社長指示): ①ターゲットは寄り引きに関わらず遠景・被写界深度に掛からない位置へ
// (0.36=ギリギリ掛かる→0.44へ下げ) ②かなり引いた時のプレイヤーが近景(手前の茂み)に隠れるため、
// 下限を少し上へ(0.84→0.78)。
export const BOSS_LEAD_TARGET_SCREEN_FRAC = 0.50;     // 北側: ボスをこの画面高さまで引き込む(0.36→0.44→0.50・社長指示「上の位置だけさらに下げたい」)
export const BOSS_LEAD_PLAYER_MAX_FRAC = 0.78;        // 北側: プレイヤーをこの画面高さまでしか下げない
// v0.25.3063(社長裁定「2をまず揃えるべきでは?」): **横のボス先読み**を縦と同じ目標ライン式で新設。
// 従来の横は描画側パン(bossViewBiasX=中心差の半分)だったが、寄せ予算が (1/ZOOM_MIN_ABS − 1/zoom) に
// 比例=**引きが深いほど0に潰れる**ため、ボス戦の深い引きで横だけ先読みが消えていた(縦横の体感差の真因②)。
// 縦と同じくカメラ本体で寄せる。左右対称: ボスが居る側の画面幅比 BOSS_LEAD_X_TARGET_SCREEN_FRAC の
// ラインへボスを引き込み、プレイヤーは反対側 BOSS_LEAD_X_PLAYER_EDGE_FRAC までしか寄せない。
export const BOSS_LEAD_X_TARGET_SCREEN_FRAC = 0.76; // ボス側の目標ライン(縦の南0.76と同値)
// ★2026-11-26(社長指示「プレイヤーの周辺は少し捉えてる」): 0.28→0.20。プレイヤーの外側に画面幅の2割(スマホで約80画面px)を残し、
// その分ボス側へ寄せて寄れるようにする(横の引きの要求 bossVisibilityZoomX もこの値を読む)。
// ★2026-12-03(社長「お互いカメラすれすれでいい」): 0.20→0.10。
export const BOSS_LEAD_X_PLAYER_EDGE_FRAC = 0.10;   // プレイヤーを画面端からこの幅比より外に出さない
export const bossCameraLeadX = (dxCenter: number, viewW: number, zoom: number, halfW = 0): number => {
  // 横の支点は引きでも寄りでも画面中央(pixiScene)=式は1を超えても同じ。2026-12-01: ボス戦の寄り(>1)を通す。
  const z = Math.max(ZOOM_MIN_ABS, Math.min(BOSS_ZOOM_IN_MAX, zoom));
  const bossBasePx = 0.5 * viewW + dxCenter * z;      // 先読み無しのボス画面X(プレイヤー=中央)
  // ★絵の遠い方の端(2026-10-01): 中心を目標ラインへ寄せても、幅の広い絵は端が画面外に残る。
  // 端が「画面端からマージン内側」へ入るまでのシフトも求め、**大きい方**を採る(上限は従来どおり)。
  const hw = Math.max(0, halfW) * z; // halfW=収める幅(呼び出し側が bossFramedHalfW で出す=引きの要求と同じ値)
  // カメラを東(正)へSだけ寄せると、ボスの画面Xは bossBasePx − S·z へ動く(縦とは向きが逆なことに注意)。
  if (dxCenter >= 0) {
    // ボスが右: ボスを右目標ライン(0.76W)まで引き込む東シフト(正)。プレイヤーは左端 BOSS_LEAD_X_PLAYER_EDGE_FRAC(0.20W)まで。
    // 目標ラインより内側に居るボスには寄せない(want<0→0)。
    const wantCenterPx = bossBasePx - BOSS_LEAD_X_TARGET_SCREEN_FRAC * viewW;
    const wantEdgePx = (bossBasePx + hw) - (viewW - BOSS_FRAME_EDGE_MARGIN_X_PX);
    const wantShiftPx = Math.max(wantCenterPx, wantEdgePx);
    const maxShiftPx = (0.5 - BOSS_LEAD_X_PLAYER_EDGE_FRAC) * viewW;
    return Math.max(0, Math.min(maxShiftPx, wantShiftPx)) / z;
  }
  // ボスが左: 鏡映(左目標ライン=(1−0.76)W。西シフト=負)。
  const wantCenterPx = bossBasePx - (1 - BOSS_LEAD_X_TARGET_SCREEN_FRAC) * viewW;
  const wantEdgePx = (bossBasePx - hw) - BOSS_FRAME_EDGE_MARGIN_X_PX;
  const wantShiftPx = Math.min(wantCenterPx, wantEdgePx);
  const minShiftPx = -(0.5 - BOSS_LEAD_X_PLAYER_EDGE_FRAC) * viewW;
  return Math.max(minShiftPx, Math.min(0, wantShiftPx)) / z;
};

export const bossCameraLeadY = (dyCenter: number, viewH: number, zoom: number): number => {
  const z = Math.max(ZOOM_MIN_ABS, Math.min(1, zoom));
  const pBal = (1 + CAMERA_HORIZON_FRAC) / 2;           // 均衡構図のプレイヤー画面比(≈0.63)
  const bossBasePx = pBal * viewH + dyCenter * z;       // 先読み無しのボス画面Y(近似)
  if (dyCenter >= 0) {
    // 南(ボスが下): 北と対称の目標ライン方式(v0.25.3022・社長裁定「1」)。ボスが南目標ラインへ
    // 来る画面上方向シフト(負)を解き、プレイヤー上限(画面比0.50)までの余地でクランプする。
    const wantShiftPx = BOSS_LEAD_SOUTH_TARGET_SCREEN_FRAC * viewH - bossBasePx; // 負=カメラ南
    const minShiftPx = (BOSS_LEAD_PLAYER_MIN_FRAC - pBal) * viewH;               // ≈-0.13H
    return Math.max(minShiftPx, Math.min(0, wantShiftPx)) / z;
  }
  // 北(ボスが上): 均衡構図を基準に、ボスが目標ラインへ来る画面下方向シフトSを解き、
  // プレイヤー下限までの余地でクランプする。
  const wantShiftPx = BOSS_LEAD_TARGET_SCREEN_FRAC * viewH - bossBasePx;
  const maxShiftPx = (BOSS_LEAD_PLAYER_MAX_FRAC - pBal) * viewH; // ≈0.15H
  return Math.max(0, Math.min(maxShiftPx, wantShiftPx)) / z;
};
