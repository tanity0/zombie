// 湖の主の状態の型だけ(依存ゼロの葉=循環importを作らない)。types/game.ts の Enemy.lakeLord が読む。
// 中身は utils/lakeLordScript.ts から移しただけ(lakeLordScript は同じ名前で再輸出する)。
// ---- 型 ----
export type LakeLordPhase =
  | 'sub'    // 潜行(既定・触手だけ)
  | 'rise'   // 浮上の途中
  | 'stand'  // 水上で立ち尽くす
  | 'sink'   // 潜る途中
  | 'stun'   // 崩し/カウンターで浮上して気絶
  | 'dash' | 'jet' | 'mael' | 'shot' | 'upper' | 'uprise'
  | 'fish';  // 鞭の釣り上げ(§9-1・utils/lakeLordFish)=潜る→引っ張り合い→吊り上げ→叩きつけ。この間は判定を持たない
export type LakeLordSkill = 'dash' | 'jet' | 'stand' | 'mael' | 'shot' | 'upper';

export interface LakeLordPt { x: number; y: number }
export interface LakeLordMover { x: number; y: number; vx: number; vy: number }
/** 0..1 の値を時刻で寄せる(浮上の量・傾き)。 */
export type LakeLordEase = 'inout' | 'outCubic' | 'inQuad' | 'outQuad' | 'outBack' | 'outBackUpper';
export interface LakeLordTween { from: number; to: number; at: number; ms: number; ease?: LakeLordEase }

export interface LakeLordVolley { from: LakeLordPt; dirs: readonly LakeLordPt[]; windupAt: number; fireAt: number; fired: boolean }

/** Enemy.lakeLord(制御だけが書く・描画は読むだけ)。 */
export interface LakeLordFields {
  phase: LakeLordPhase;
  /** 今の段の始まり(gameTime)。 */
  at: number;
  /** 終わりの決まっている段の終わり(stand/stun/rise/sink)。 */
  until?: number;
  /** 水上に出ている量(0=潜っている・1=出切っている)。 */
  surf: LakeLordTween;
  /** 上向きの傾き(rad・正=頭が上)。 */
  tilt: LakeLordTween;
  /** 戻る姿(コマ15〜16)を出し始めた時刻。 */
  poseOutAt?: number;
  /** 触手(当たりの部品・§8-1)。 */
  tentacles: LakeLordMover[];
  /** 当たりを置いている触手の番号(潜っている間・1本だけ=0)。 */
  hitTentacle: number;
  /** 触手が水面に出ている量(0=引っ込んでいる・1=出ている)。本体が浮上している間・突き上げで潜っている間は引っ込める。 */
  tent?: LakeLordTween;
  /** 本体の中心(水上に出ている間の当たりの位置・浮上した所。潜っている間は泳ぐ位置=次に浮上・突き上げで出る所)。 */
  body?: LakeLordPt;
  /** 潜っている間の泳ぐ速さ(慣性)と向き(+1=右)。 */
  swimV?: { vx: number; vy: number }; swimFace?: 1 | -1;
  /** 泳ぐ姿のコマ送りの累計(コマ・泳ぐ速さで速さが変わる)。 */
  swimFrame?: number;
  /** 触手の根元(泳ぐ姿の頭の上へ少し遅れて付く・描画の錨)と触手の向き(+1=右)。当たりの箱(tentacles[0])は根元から疑似餌の所。 */
  tentRoot?: LakeLordPt; tentFace?: 1 | -1;
  /** 浮上の予兆で濃くし始めた時刻(潜行の間だけ)・薄れ始めの濃さ(潜った直後・取りやめ・交戦の外へ出た時 → 普段の濃さへ)とその時刻(無ければ段の始まり)。 */
  swimDarkAt?: number; swimFadeFrom?: number; swimFadeAt?: number;
  /** 突進: 何本目・段の溜めの始まり・走り出し・走りの長さ・起点・終点。 */
  seg?: number; segAt?: number; segRunAt?: number; segRunMs?: number; segWindupMs?: number; segFrom?: LakeLordPt; segTo?: LakeLordPt;
  /** 水鉄砲: 照準と、撃ち始め(=溜め明け)。 */
  aim?: LakeLordMover; fireAt?: number;
  /** メイルシュトローム: 渦の始まり(=溜め明け)。 */
  maelAt?: number;
  /** 浮上の待ち(潜行の間だけ): 触手を引っ込め切ってから浮上する時刻(立ち絵と触手を同時に出さない)。 */
  riseAt?: number;
  /** 突き上げ: 赤い円(足元の中心)と、突き上げる時刻。 */
  ring?: LakeLordMover; hitAt?: number;
  /** 鞭の釣り上げ(§9-1): 始まり(gameTime)・鞭の先が刺さった水面の一点(=主の居た所)・始めた時の浮上の量と傾き(潜る段の起点)。 */
  fishAt?: number; fishFrom?: LakeLordPt; fishSurf0?: number; fishTilt0?: number;
  /** 釣り上げの今の段(制御が毎フレーム書く・カメラの枠が読む=潜る/引っ張り合いは近く・振り上げ以降は頂点まで)。 */
  fishStage?: 'dive' | 'tug' | 'hoist' | 'hang' | 'fall' | 'done';
  /** 釣り上げの枠を外す間の残り(1→0・制御が書く・カメラの枠が補間に読む)。外し終わったら undefined。 */
  fishCamK?: number;
  /** 触手の散弾: 5回ぶんの時刻と向き。 */
  volleys?: LakeLordVolley[];
}
