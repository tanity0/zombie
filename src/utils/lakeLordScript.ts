// 湖の主(ステージ4の湖のレアボス・research/LAKE_LORD.md)の値と純関数(React/PixiJS/store 非依存)。
// 動かす所: utils/lakeLordTick(useGameLoop が毎フレーム呼ぶ)。描く所: pixiScene(読むだけ)。
// 湖の楕円の内外は world/lakeArea。
//
// 体の Enemy は1体。触手は1本(社長支給の絵・人の姿の疑似餌の付いた曲がった触手・§8-1)。潜っている間は Enemy の当たり(位置)を
//   その触手へ動かす。照準・弾・近接の敵選びはその触手を選ぶ。体力は1本(本体と共有)・1回の攻撃が入るのも1回だけ(§8-2)。
//   触手が受けたダメージ・体勢の削りは LAKE_LORD_TENTACLE_DAMAGE_MULT 倍(入口=gameStore.damageEnemy・近接の各経路の enemyHealthAfterHit・bossPosture)。
//   突き上げで触手ごと潜っている間は何も当たらない(isUntouchable・damageEnemy)。
import { lakeContains, lakeRayExit, clampIntoLake, LAKE_AREA_ASPECT, type LakeEllipse } from '../world/lakeArea';
import { LAKE_RADIUS_X } from './lakeRare';
import { lakeFishFrame, lakeFishLiftPx, lakeFishStageAt, LAKE_FISH_LIFT_PX, LAKE_FISH_CAM_NEAR_TOP_PX, LAKE_FISH_SWIM_ALPHA } from './lakeLordFish'; // 鞭の釣り上げ(§9-1)

/** 敵の型。 */
export const LAKE_LORD_TYPE = 'lake-lord' as const;
/** 表示名(仮・§8-4)。 */
export const LAKE_LORD_NAME = '湖の主';

// ---- 体力・体勢(§5・§8-4) ----
// 体力は裏ボスの固定の表(config/bossHealth.ts の HIDDEN_BOSS_HEALTH['lake-lord'])。
/** 体勢値(裏ボス4体=ミーミル・ヨルムンガンド・スカディ・トールと同じ120・裏ボスの区分に揃えた)。触手への削りは0.5倍なので、崩すまでの手数は自然に増える。 */
export const LAKE_LORD_POSTURE = 120;
/**
 * 立ち絵(浮上した本体・技の絵)の表示の倍率(renderSpec の ENEMY_VISUAL_SCALE['lake-lord'] はこれを読む=描画とカメラの被写体が同じ値)。
 * 社長指示2026-12-01「本体も2倍くらい大きく」で 3.0 → 6.0、同日「浮上した本体 8割くらいに」で 6.0 → 4.8(背丈 約504 → 約403px)。
 */
export const LAKE_LORD_VISUAL_SCALE = 4.8;
/**
 * 当たりの箱(水上の本体。潜っている間は触手の箱=LAKE_LORD_TENT_HIT_*)。
 * 箱の縦(56)は絵の背丈の基準なので変えない。横は絵の胴の幅に合わせる(2倍の時に 100 → 200、8割にした時に 200 → 160)。
 * 絵の大きさは縦で決まるので横を変えても絵は変わらない。
 */
export const LAKE_LORD_HIT_W = 160;
export const LAKE_LORD_HIT_H = 56;

// ---- 触手(§8-1・社長「本体が水面下にいる時用の触手部分です。これ一体だけ。」) ----
/** 触手の本数(1本だけ)。 */
export const LAKE_LORD_TENTACLES = 1;
/** 触手のシート(社長支給2026-12-01・1570×130・10コマ×157)。人の姿の疑似餌の付いた曲がった触手。 */
export const LAKE_LORD_TENT_SHEET = 'lake-lord-tentacle';
export const LAKE_LORD_TENT_FRAMES = 10;
/** 待機(コマ4〜10=腕を組んだ姿で髪が流れる)のピンポン・1コマの長さ。 */
export const LAKE_LORD_TENT_IDLE: readonly number[] = [3, 4, 5, 6, 7, 8, 9];
export const LAKE_LORD_TENT_FRAME_MS = 110;
/** 散弾の溜め(コマ3→2→1=腕を差し伸べる)。 */
export const LAKE_LORD_TENT_REACH: readonly number[] = [2, 1, 0];
/** 表示の大きさ(素材1px あたりの世界 px)=絵の高さ約120px(社長指示2026-12-01「潜ってる時の触覚部分 8割くらいに」で 1.15 → 0.92)。 */
export const LAKE_LORD_TENT_PX = 0.92;
/** 絵の疑似餌の下の横の位置(0..1)=当たりの箱の中心。 */
export const LAKE_LORD_TENT_ANCHOR_X = 0.7;
/**
 * 触手の根元(左下の茎の巻きの底・絵を4倍に拡大して決めた・右向きの絵で 0..1)。描画はここを錨にして、泳ぐ姿の頭の上へ付ける
 * (社長指示2026-12-01「触手の下にくっついてないと」)。左右を返しても錨は根元のまま。
 */
export const LAKE_LORD_TENT_ROOT_U = 0.2;
export const LAKE_LORD_TENT_ROOT_V = 0.97;
export const LAKE_LORD_TENT_FRAME_W = 157;
export const LAKE_LORD_TENT_FRAME_H = 130;
/** 根元から疑似餌の下(当たりの箱の底の中心)までの横・縦(世界 px・右向き・奥行きの倍率1の時)。 */
export const LAKE_LORD_TENT_LURE_DX = (LAKE_LORD_TENT_ANCHOR_X - LAKE_LORD_TENT_ROOT_U) * LAKE_LORD_TENT_FRAME_W * LAKE_LORD_TENT_PX;
export const LAKE_LORD_TENT_LURE_DY = (1 - LAKE_LORD_TENT_ROOT_V) * LAKE_LORD_TENT_FRAME_H * LAKE_LORD_TENT_PX;
/** 根元が頭へ追いつく時定数(s)=ばねのような少しの遅れ(泳ぐ速さ×これ ≒ 4〜10px)。 */
export const LAKE_LORD_TENT_FOLLOW_TAU_S = 0.07;
/** 当たりの箱(触手の絵=疑似餌の足元の大きさ)。潜っている間は Enemy の箱をこの大きさにする(絵を8割にした時に 64×36 → 51×29)。 */
export const LAKE_LORD_TENT_HIT_W = 51;
export const LAKE_LORD_TENT_HIT_H = 29;
/** 出る・引っ込む長さ(慣性つき)と、沈む深さ(絵の px)。 */
export const LAKE_LORD_TENT_OUT_MS = 520;
export const LAKE_LORD_TENT_IN_MS = 360;
export const LAKE_LORD_TENT_SINK_PX = 160;
/** 触手が受けるダメージ・体勢の削りの倍率(社長確定)。 */
export const LAKE_LORD_TENTACLE_DAMAGE_MULT = 0.5;
/** 泳ぐ姿は縁からこの幅だけ内側をうろつく(社長指示2026-12-01「シルエットが泳いでないような?」=姿が主・触手が付いて回る)。 */
export const LAKE_LORD_TENTACLE_INSET = 40;
export const LAKE_LORD_SWIM_INSET = 150;
/**
 * 泳ぐ姿の絵は足元から上へ約390px 伸びる(2倍の大きさ)。奥の縁に寄ると絵の大半が水の縁(見える水の楕円)で切れて見えなくなるので、
 * 潜っている間にうろつく所は、足元が奥の縁からこれだけ手前の所に限る(突き上げで足元へ寄る間は限らない)。
 */
export const LAKE_LORD_SWIM_TOP_CLEAR_PX = 300;
/** 泳ぐ姿のうろつく行き先(湖の中・縁から LAKE_LORD_SWIM_INSET 内側・奥の縁から LAKE_LORD_SWIM_TOP_CLEAR_PX 手前)。 */
export const lakeLordSwimWanderPoint = (lake: LakeEllipse, rng: () => number): LakeLordPt => {
  const q = lakeLordWanderPoint(lake, rng, LAKE_LORD_SWIM_INSET);
  return lakeLordSwimKeep(lake, q);
};
/** 泳ぐ姿の足元を、奥の縁から LAKE_LORD_SWIM_TOP_CLEAR_PX 手前・縁から内側へ寄せる。 */
export const lakeLordSwimKeep = (lake: LakeEllipse, q: LakeLordPt): LakeLordPt => {
  const yMin = lake.cy - lake.r * LAKE_AREA_ASPECT + LAKE_LORD_SWIM_TOP_CLEAR_PX - LAKE_LORD_HIT_H / 2;
  return clampIntoLake(lake, q.x, Math.max(q.y, yMin), 90);
};
/** 当たりを別の触手へ移すのは、今の触手よりこれだけ近い時だけ(行き来を止める)。 */
export const LAKE_LORD_TENTACLE_SWITCH_PX = 60;

// ---- 交戦(§8-7) ----
/** 交戦の範囲=湖の中、または縁からこの幅の中(叩き台)。 */
export const LAKE_LORD_ENGAGE_MARGIN_PX = 200;

// ---- 台本(§8-6・★叩き台) ----
/** 潜行から浮上までの間(ms・★未決 #1)。社長指示2026-12-01「突き上げとメイルシュトロームと散弾が多い」で 12000〜18000 → 7000〜10000(浮上の技を見せる)。 */
export const LAKE_LORD_SURFACE_GAP_MS: readonly [number, number] = [7000, 10000];
/**
 * 潜行の技の途中で浮上の時刻が来ていた時は、技が終わって潜行へ戻ってからこれだけ後に浮上する(浮上の予兆 0.8 秒を含む)。
 * 潜行の技と技の間(LAKE_LORD_SUB_GAP_MS の下限)より短い=次の潜行の技より先に浮上する。
 */
export const LAKE_LORD_SURFACE_AFTER_SUB_MS = 2000;
/**
 * 潜行へ戻る時の次の浮上の時刻(純関数)。
 * - rearm(浮上した・崩されて浮いた後): 新しい間(gapMs)を取る。
 * - それ以外(潜行の技が終わった・交戦の外で取りやめた): 時計はそのまま。技の途中で時刻が過ぎていたら、戻ってから
 *   LAKE_LORD_SURFACE_AFTER_SUB_MS 後に浮上する(★2026-12-01 の不具合: ここで新しい間を取り直していたため、
 *   潜行の技の最中に浮上の時刻が来るたびに浮上が先送りされ、湖の中で戦うと突進・水鉄砲がほとんど出なかった)。
 */
export const lakeLordNextSurfaceAt = (prevAt: number, gt: number, rearm: boolean, gapMs: number): number =>
  rearm ? gt + gapMs : Math.max(prevAt, gt + LAKE_LORD_SURFACE_AFTER_SUB_MS);
/** 浮上して立ち尽くす長さ(ms)。2026-12-01 から浮上の技の選択肢に立ち尽くしは無い(開発用の ?lakeskill=stand だけが使う)。 */
export const LAKE_LORD_STAND_MS = 5000;
/** 突き上げの後の立ち尽くし(ms・★未決 #7)。 */
export const LAKE_LORD_UPPER_STAND_MS = 2000;
/** 潜行中の技と技の間(ms)。社長指示2026-12-01「突き上げとメイルシュトロームと散弾が多い」で 4000〜6000 → 6000〜9000。 */
export const LAKE_LORD_SUB_GAP_MS: readonly [number, number] = [6000, 9000];
/** 浮上・潜行の長さ(ms)と、沈む深さ(絵の px・本体を2倍にした時に 260 → 520、8割にした時に 520 → 416)。 */
export const LAKE_LORD_RISE_MS = 700;
export const LAKE_LORD_SINK_MS = 600;
export const LAKE_LORD_SINK_PX = 416;
/** 崩された時の強制の浮上(速く)。 */
export const LAKE_LORD_FORCE_RISE_MS = 300;
/**
 * 浮上の技(突進・水鉄砲)の後の立ち尽くし(コマ 15→16 を出してから潜る)。本体を叩ける隙。
 * 2026-12-01 に浮上の技の選択肢から立ち尽くし(5秒)を外した代わりに 700 → 2000(突き上げの後の2秒と揃える)。
 */
export const LAKE_LORD_AFTER_SKILL_STAND_MS = 2000;
/**
 * 1回の浮上で出す水上の技の数(社長指示2026-12-02「もう少し水上の時間を増やした方がいい」)。1 → 2:
 * 浮上 → 技(突進/水鉄砲)→ 短い立ち尽くし → もう一方の技 → 立ち尽くし(2秒)→ 潜る。水上の間は本体を叩ける。
 */
export const LAKE_LORD_SURF_SKILLS_PER_RISE = 2;
/** 水上の技と技の間の立ち尽くし(ms)。最後の技の後(LAKE_LORD_AFTER_SKILL_STAND_MS)より短い=まだ潜らないと分かる間。 */
export const LAKE_LORD_BETWEEN_SKILL_STAND_MS = 1200;

// ---- 立ち絵・技のコマ(シート 16コマ・0始まり) ----
export const LAKE_LORD_SHEET = 'lake-lord-sheet';
/**
 * 水の下を泳ぐ本体の絵(社長支給2026-12-01「湖の主 本体が潜ってる絵」・1530×130・10コマ×153・右向き)=水中の姿の差し替え口(この1か所)。
 * 潜っている間ずっと、本体の位置(浮上・突き上げの出る所)に薄く描く(当たりは無い)。ループ・1コマ LAKE_LORD_SWIM_FRAME_MS。
 */
export const LAKE_LORD_UNDERWATER_TEX = 'lake-lord-swim';
export const LAKE_LORD_SWIM_FRAMES = 10;
export const LAKE_LORD_SWIM_FRAME_MS = 110;
/** 表示の大きさ(素材1px あたりの世界 px)=幅約460px(立ち絵の背丈約504pxと釣り合う・本体を2倍にした時に 1.5 → 3.0)。 */
export const LAKE_LORD_SWIM_PX = 3.0;
export const LAKE_LORD_SWIM_FRAME_W = 153;
export const LAKE_LORD_SWIM_FRAME_H = 130;
/** 泳ぐ姿の頭の上(右向きの絵の 0..1・絵を4倍に拡大して決めた)。描画はここを錨にする=奥行きの倍率が変わっても頭の位置は動かない。 */
export const LAKE_LORD_SWIM_HEAD_U = 0.82;
export const LAKE_LORD_SWIM_HEAD_V = 0.74;
/** 本体の中心(body)から頭の上までの横(×向き)・縦(上が負)。body の足元 = body.y + LAKE_LORD_HIT_H/2 = 泳ぐ姿の絵の底。 */
export const LAKE_LORD_SWIM_HEAD_DX = (LAKE_LORD_SWIM_HEAD_U - 0.5) * LAKE_LORD_SWIM_FRAME_W * LAKE_LORD_SWIM_PX;
export const LAKE_LORD_SWIM_HEAD_DY = -(1 - LAKE_LORD_SWIM_HEAD_V) * LAKE_LORD_SWIM_FRAME_H * LAKE_LORD_SWIM_PX;
/**
 * 濃さ(社長「薄めて使ってください」=水の底にうっすら → 2026-12-01「40%透明度にして(少しハッキリ)」で 0.3 → 0.4)と、
 * 突き上げで追う間の濃さ(気付けるように・慣性つきで上げる・普段との差が読めるよう 0.45 → 0.5)。
 */
export const LAKE_LORD_SWIM_ALPHA = 0.4;
export const LAKE_LORD_SWIM_ALPHA_UPPER = 0.5;
export const LAKE_LORD_SWIM_ALPHA_RISE_MS = 600;
/** 浮上の予兆(社長「浮上してくる時に濃くして」): 浮上・突き上げの約0.8秒前から 普段(0.4)→0.7 へ慣性つきで濃くし、立ち絵との入れ替えへつなぐ。潜る時は逆(入れ替わった後 0.7→普段)。 */
export const LAKE_LORD_SWIM_ALPHA_DARK = 0.7;
export const LAKE_LORD_SWIM_OMEN_MS = 800;
/** 水の色へ沈める掛け色。 */
export const LAKE_LORD_SWIM_TINT = 0xb8cce4;
/**
 * 泳ぐ速さ(px/s)・加速度(慣性)。潜っている間は止まらず、行き先ごとに巡航の速さ(範囲)を選んでうろつく。
 * 加速度を小さくして向きを変える弧を大きくする(速さ100で半径 約180px)。行き先の手前 RETARGET で次の行き先へ(減速し切らない)。
 * 突き上げで足元へ寄る間は速く。
 */
export const LAKE_LORD_SWIM_CRUISE: readonly [number, number] = [55, 125];
export const LAKE_LORD_SWIM_ACCEL = 55;
export const LAKE_LORD_SWIM_RETARGET_PX = 150;
export const LAKE_LORD_SWIM_SPEED_UPPER = 380;
export const LAKE_LORD_SWIM_ACCEL_UPPER = 900;
/** コマ送りの速さ(泳ぐ速さ ÷ これ・下限/上限)=止まりかけは遅く、速く泳ぐと速く。 */
export const LAKE_LORD_SWIM_FRAME_REF_PX_S = 100;
export const LAKE_LORD_SWIM_FRAME_RATE_MIN = 0.3;
export const LAKE_LORD_SWIM_FRAME_RATE_MAX = 1.8;
/** 泳ぐ速さ → コマ送りの倍率。 */
export const lakeLordSwimFrameRate = (speed: number): number =>
  Math.max(LAKE_LORD_SWIM_FRAME_RATE_MIN, Math.min(LAKE_LORD_SWIM_FRAME_RATE_MAX, speed / LAKE_LORD_SWIM_FRAME_REF_PX_S));
/** 泳ぐ姿の頭の上(触手の根元を付ける所)。face=泳ぐ向き(+1=右)。 */
export const lakeLordSwimHead = (body: { x: number; y: number }, face: number): { x: number; y: number } => ({
  x: body.x + (face >= 0 ? 1 : -1) * LAKE_LORD_SWIM_HEAD_DX,
  y: body.y + LAKE_LORD_HIT_H / 2 + LAKE_LORD_SWIM_HEAD_DY,
});
/** 触手の根元から当たりの箱の中心(疑似餌)。face=触手の向き(+1=右)。 */
export const lakeLordTentHitFromRoot = (root: { x: number; y: number }, face: number): { x: number; y: number } => ({
  x: root.x + (face >= 0 ? 1 : -1) * LAKE_LORD_TENT_LURE_DX,
  y: root.y + LAKE_LORD_TENT_LURE_DY - LAKE_LORD_TENT_HIT_H / 2,
});
/** 立ち絵と入れ替える浮上の量(この前後で泳ぐ絵を薄くし、立ち絵を出す)。 */
export const LAKE_LORD_SWAP_FROM = 0.12;
export const LAKE_LORD_SWAP_TO = 0.26;
export const LAKE_LORD_FRAMES = 16;
/** 立ち絵のピンポン(コマ1〜6=0..5)。1コマの長さ。 */
export const LAKE_LORD_STAND_FRAME_MS = 170;
/** 立ち絵の端のコマ(1と6)の長さ(折り返しで溜める)・個体ごとに固定のばらつき(各コマ ±)。 */
export const LAKE_LORD_STAND_EDGE_MS = 340;
export const LAKE_LORD_STAND_JITTER_MS = 20;
/** 立っている間の浮き沈み(描画の y・px と Hz)。 */
export const LAKE_LORD_BOB_PX = 6.4; // 本体の大きさに比例(2倍の時に 4 → 8、8割にした時に 8 → 6.4)
export const LAKE_LORD_BOB_HZ = 0.33;
/** 構える(立ちから頭を低く前へ・コマ7〜9=6..8)。 */
export const LAKE_LORD_POSE_IN: readonly number[] = [6, 7, 8];
export const LAKE_LORD_POSE_IN_MS = 300;
/** 突進の走り・突き上げ(体を伸ばし切った姿・コマ10〜12=9..11 のピンポン)。 */
export const LAKE_LORD_LUNGE: readonly number[] = [9, 10, 11];
export const LAKE_LORD_LUNGE_FRAME_MS = 90;
/** 水鉄砲(口を開いた姿・コマ13〜14=12..13)。溜め=12で止め・撃つ間=12/13の往復。 */
export const LAKE_LORD_JET: readonly number[] = [12, 13];
export const LAKE_LORD_JET_FRAME_MS = 80;
/** 戻る(頭を起こして立ちへ・コマ15〜16=14..15)。 */
export const LAKE_LORD_POSE_OUT: readonly number[] = [14, 15];
export const LAKE_LORD_POSE_OUT_MS = 240;

// ---- 1: 突進(§4-1・§8-9) ----
/** 本数(★未決 #2)。 */
export const LAKE_LORD_DASH_SEGMENTS = 4;
/** 段ごとの溜め(1本目は長く)。 */
export const LAKE_LORD_DASH_WINDUP_FIRST_MS = 900;
export const LAKE_LORD_DASH_WINDUP_MS = 650;
/** 走りの速さ(px/s)と最短の長さ。走りは加速→減速(折り返しの減速→加速)。 */
export const LAKE_LORD_DASH_SPEED = 950;
export const LAKE_LORD_DASH_MIN_RUN_MS = 320;
/** 体当たりの半幅(px)・ダメージ。 */
export const LAKE_LORD_DASH_HALF_W = 72; // 体の幅の半分−8(LAKE_LORD_HIT_W/2−8。2倍の時に 46 → 92、8割にした時に 92 → 72)
export const LAKE_LORD_DASH_DAMAGE = 25;
/** 走りの終点は縁からこれだけ内側。 */
export const LAKE_LORD_DASH_INSET = 50;
/** 突進を弾かれた時の気絶(浮上したまま・§8-13)。 */
export const LAKE_LORD_DASH_COUNTER_STUN_MS = 2500; // 社長指示2026-12-02「カウンター食らったら、もう少し立ち尽くして」で 1500 → 2500

// ---- 2: メイルシュトローム(§4-2・§8-14) ----
/** 受け入れ条件の材料: 歩く速さ(store の PLAYER_BASE_SPEED と同じ値・テストで揃える)。 */
export const LAKE_LORD_WALK_REF_PX_S = 87;
/**
 * 溜め(社長指示2026-12-01「メイルシュトロームは6秒に」=固定値。湖の大きさから式で延ばさない)。
 * 受け入れ条件(§8-14 を最短距離に読み替え)= 中心から一番近い縁(縦の半径)÷歩く速さ+0.6秒 ≤ これ(テストで確かめる)。
 */
export const LAKE_LORD_MAEL_WINDUP_MS = 6000;
/** 続く長さ(社長確定5秒)・1回のダメージ(刻みは被弾無敵1秒に任せる)・使った後の待ち。 */
export const LAKE_LORD_MAEL_ACTIVE_MS = 5000;
export const LAKE_LORD_MAEL_DAMAGE = 10;
export const LAKE_LORD_MAEL_CD_MS = 30000;

/*
 * メイルシュトロームの超常の見せ方(社長指示2026-12-01「湖の絵を重ねて、低めに上下に高速振動させることで超常現象が起きていることを
 * アピール 画面も揺らす あとできるなら湖の上に湖の範囲だけ大量の雨を降らせる」「予備中に雨が降り出し、発動時にピーク」)。
 * 全部が判定を持たない派手さの絵。強さは1本の曲線(lakeMaelFxLevel)=溜めの始まりにぱらぱら → 後半ほど速く強まる → 発動の瞬間がピーク →
 * 渦の5秒はピークのまま → 渦が終わったら慣性つきで弱めて止める(lakeMaelFxFade)。
 */
/** 溜めの始まりの強さ(ぱらぱら)。 */
export const LAKE_MAEL_FX_START = 0.08;
/** 溜めの強まり方の指数(>1=後半ほど速く強まる)。 */
export const LAKE_MAEL_FX_POW = 2.4;
/** 渦が終わってから止むまで(ms・加速→減速)。 */
export const LAKE_MAEL_FX_OUT_MS = 1100;
/** 重ねる湖の絵の上下の振れ(画面px・ピーク)と速さ(Hz)・乱れの2本目(Hz・振れの割合)。 */
export const LAKE_MAEL_QUAKE_PX = 3;
export const LAKE_MAEL_QUAKE_HZ = 30;
export const LAKE_MAEL_QUAKE_HZ2 = 47;
export const LAKE_MAEL_QUAKE_MIX2 = 0.3;
/** 重ねる湖の絵の濃さ(ピーク・水面の濃さに掛ける)。 */
export const LAKE_MAEL_QUAKE_ALPHA = 0.55;
/** 画面の揺れ: 渦の間ずっと(この間隔で・この長さ・この強さ)。溜めは今の 2→6 のまま。 */
export const LAKE_MAEL_SHAKE_EVERY_MS = 250;
export const LAKE_MAEL_SHAKE_MS = 320;
export const LAKE_MAEL_SHAKE_PX = 6;
/** 段の始まりからの経過 t(ms)の強さ(0..1)。溜め=ぱらぱら→後半ほど速く強まる→発動でピーク・渦の間=1。渦の後は0(止む所は lakeMaelFxFade)。 */
export const lakeMaelFxLevel = (t: number, windupMs = LAKE_LORD_MAEL_WINDUP_MS, activeMs = LAKE_LORD_MAEL_ACTIVE_MS): number => {
  if (!(t >= 0)) return 0;
  if (t < windupMs) return LAKE_MAEL_FX_START + (1 - LAKE_MAEL_FX_START) * Math.pow(t / windupMs, LAKE_MAEL_FX_POW);
  return t < windupMs + activeMs ? 1 : 0;
};
/** 止む途中の強さ: 止み始めの強さ level0 から、経過 t(ms)で加速→減速して0へ。 */
export const lakeMaelFxFade = (level0: number, t: number): number => {
  const u = Math.max(0, Math.min(1, t / LAKE_MAEL_FX_OUT_MS));
  const e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
  return Math.max(0, level0 * (1 - e));
};
/** 重ねる湖の絵の上下のずれ(画面px・上=負)。速い本振動+少し乱れ(別の周波数)。level=強さ。 */
export const lakeMaelQuakePx = (nowMs: number, level: number): number => {
  const s = nowMs / 1000;
  const w = (1 - LAKE_MAEL_QUAKE_MIX2) * Math.sin(2 * Math.PI * LAKE_MAEL_QUAKE_HZ * s) + LAKE_MAEL_QUAKE_MIX2 * Math.sin(2 * Math.PI * LAKE_MAEL_QUAKE_HZ2 * s + 1.3);
  return LAKE_MAEL_QUAKE_PX * Math.max(0, Math.min(1, level)) * w;
};

// ---- 3: 水鉄砲(§4-3・§8-10)。ミーミルのレーザーの作法(溜め3秒・照準の物理・ロック・カラオケ塗り)に倣う ----
export const LAKE_LORD_JET_WINDUP_MS = 3000;
export const LAKE_LORD_JET_FIRE_MS = 1500;
export const LAKE_LORD_JET_HALF_W = 34;
/** 届く長さ=湖の横幅(湖の外へ大きく出ない・★)。 */
export const LAKE_LORD_JET_RANGE = LAKE_RADIUS_X * 2;
export const LAKE_LORD_JET_DAMAGE = 18;

// ---- 4: 突き上げ(§4-4・§8-11・§8-12) ----
/** 赤い円が追う長さ・止まる長さ(合わせて3秒=社長の「3秒後」)。 */
export const LAKE_LORD_UPPER_FOLLOW_MS = 2400;
export const LAKE_LORD_UPPER_LOCK_MS = 600;
export const LAKE_LORD_UPPER_RADIUS = 72;
/** 円が追う速さの上限(px/s)と寄せの時定数(s)=慣性つきで張り付く。 */
export const LAKE_LORD_UPPER_FOLLOW_MAX = 320;
export const LAKE_LORD_UPPER_FOLLOW_TAU_S = 0.12;
export const LAKE_LORD_UPPER_DAMAGE = 18;
export const LAKE_LORD_UPPER_FALL_DAMAGE = 14;
/** 体が上を向く角(rad)と、傾ける/戻す長さ。 */
export const LAKE_LORD_UPPER_TILT_RAD = 0.5;
/** 突き上げの傾きの行き過ぎ(社長指示2026-12-01「突き上げもっと勢いよく」: 一気に 0.75 まで振って 0.5 へ戻す)。 */
export const LAKE_LORD_UPPER_TILT_PEAK = 0.75;
export const LAKE_LORD_UPPER_TILT_PEAK_MS = 90;
export const LAKE_LORD_UPPER_TILT_SETTLE_MS = 240;
/** 突き上げの浮上(ease-out-back・はみ出し LAKE_LORD_UPPER_RISE_BACK で 100ms=水面を突き破って高く跳ねる)。 */
export const LAKE_LORD_UPPER_RISE_MS = 100;
export const LAKE_LORD_UPPER_RISE_BACK = 1.3;
/**
 * 突き上げで水面より上へ飛び出す高さ(描画の y・px)。ease-out-back の行き過ぎ(1.3=沈む深さ520の約6%=約32px)に重ねる上への跳ね(上がって減速→戻る)。
 * 合わせて約48px=背丈に対する割合で前(1.15・深さ260=約13px/背丈252)の約1.8倍(社長「飛び出す高さは今の約1.8倍」)。
 */
export const LAKE_LORD_UPPER_JUMP_PX = 16;
export const LAKE_LORD_UPPER_JUMP_MS = 420;
/** 突き上げの瞬間の水柱(縦の粒の列・高さ・幅・立ち上げの長さ)と、間(ヒットストップ風)の長さ。 */
export const LAKE_LORD_UPPER_COLUMN_H = 300;
export const LAKE_LORD_UPPER_COLUMN_W = 60;
export const LAKE_LORD_UPPER_COLUMN_MS = 160;
export const LAKE_LORD_UPPER_HITSTOP_MS = 70;
/** uprise のコマ送り(1コマ)。 */
export const LAKE_LORD_UPRISE_FRAME_MS = 60;
/** uprise のコマ(1始まりの9→10→11=0始まりの8,9,10・11で保つ)。 */
export const LAKE_LORD_UPRISE_SEQ: readonly number[] = [8, 9, 10];
export const LAKE_LORD_UPPER_TILT_IN_MS = 220;
export const LAKE_LORD_UPPER_TILT_OUT_MS = 520;
/**
 * 振り向き(社長指示2026-12-02「振り向く時、斜めにしつつ、慣性入れて振り向く感じ」)。巨体なので普通の敵(120ms)よりゆっくり。
 * 返す face=左右の裏返りの進み(0=元の向き → 1=新しい向き・少し行き過ぎて戻る)、lean=体の傾き(rad・新しい向きへ頭を倒す=正)。
 * 小さく反ってから、なめらかに返す → 行き過ぎて戻る。傾きは返す途中で最大、返し終わりに反対へ少し揺り戻して収まる。
 */
export const LAKE_LORD_TURN_MS = 820;
export const LAKE_LORD_TURN_LEAN = 0.26;
export const lakeLordTurnLook = (ms: number): { face: number; lean: number } => {
  const u = Math.max(0, Math.min(1, ms / LAKE_LORD_TURN_MS));
  if (u >= 1) return { face: 1, lean: 0 };
  // 進み(★社長「まだ唐突」2026-12-02 で 560ms・三次の S字 → 820ms・正弦の S字): 0〜0.78 で 0→1.06(真ん中でも急に跳ばない)、
  //   0.78〜1 で 1.06→1 へ戻る(行き過ぎ)。
  const a = Math.min(1, u / 0.78);
  const io = (1 - Math.cos(Math.PI * a)) / 2;
  const face = u < 0.78 ? io * 1.06 : 1.06 - 0.06 * Math.sin(((u - 0.78) / 0.22) * Math.PI / 2);
  // 傾き: 出だしに一度だけ元の向きへ小さく反って(予備動作)、新しい向きへ大きく倒れ、最後に反対へ少し揺り戻して 0 へ。
  const lean = u < 0.15
    ? -LAKE_LORD_TURN_LEAN * 0.2 * Math.sin((u / 0.15) * Math.PI)
    : u < 0.75
      ? LAKE_LORD_TURN_LEAN * Math.sin(((u - 0.15) / 0.6) * Math.PI)
      : -LAKE_LORD_TURN_LEAN * 0.25 * Math.sin(((u - 0.75) / 0.25) * Math.PI);
  return { face, lean };
};
/** 突き上げた姿のまま居る長さ(その後に立ち尽くし)。 */
export const LAKE_LORD_UPPER_HOLD_MS = 650;
/** 突き上げを弾かれた時の気絶(その場で浮上・§8-13)。 */
export const LAKE_LORD_UPPER_COUNTER_STUN_MS = 3000; // 社長指示2026-12-02「カウンター食らったら、もう少し立ち尽くして」で 2000 → 3000
/** 打ち上げ(描画だけの持ち上げ・§8-12)の長さと頂点の高さ(px)。 */
export const LAKE_LAUNCH_MS = 900;
/** 頂点(社長指示2026-12-01「突き上げもっと勢いよく」で 170 → 260)。空中の長さ(0.9秒)は変えず、上りを速く・滞空を短く。 */
export const LAKE_LAUNCH_PEAK_PX = 260;
/**
 * 口の位置(体の当たりの中心から・右向きの時の絵の px=立ち絵のコマ1の u0.72/v0.46 を表示の大きさへ写した値)。水鉄砲の水の柱(派手さの絵)の出どころ。
 * 本体を2倍にした時(背丈 約504px・幅 約537px)に 59/−108 → 118/−244(=(0.72−0.5)×537、箱の半分28 − 504×0.54)。
 * 8割にした時(背丈 約403px・幅 約430px)に 118/−244 → 95/−190(=(0.72−0.5)×430、28 − 403×0.54)。
 */
export const LAKE_LORD_MOUTH_DX = 95;
export const LAKE_LORD_MOUTH_DY = -190;
/** 落下の2発目の技キー(damagePlayer はこのキーだけ被弾無敵を通り抜けさせる)。 */
export const LAKE_LAUNCH_FALL_MOVE = 'lake-fall';

// ---- 5: 触手の散弾(§4-5) ----
export const LAKE_LORD_SHOT_VOLLEYS = 5;
/** 1回ごとの溜め(=赤の流星が出てから撃つまで)。次の溜めは前の発射と同時に始まる(段ごとに別々の時刻)。 */
export const LAKE_LORD_SHOT_WINDUP_MS = 520;
/** 1回の散弾の弾数・広がり(片側 rad)・弾の速さ・ダメージ・大きさ・予告の線の長さ。 */
export const LAKE_LORD_SHOT_PELLETS = 5;
export const LAKE_LORD_SHOT_SPREAD_RAD = 0.36;
export const LAKE_LORD_SHOT_SPEED = 250;
export const LAKE_LORD_SHOT_DAMAGE = 10;
export const LAKE_LORD_SHOT_SIZE = 14;
export const LAKE_LORD_SHOT_LINE_PX = 240;

// ---- 型(依存ゼロの葉 utils/lakeLordTypes.ts へ移した=types/game.ts からの循環importを作らない) ----
export type { LakeLordPhase, LakeLordSkill, LakeLordPt, LakeLordMover, LakeLordEase, LakeLordTween, LakeLordVolley, LakeLordFields } from './lakeLordTypes';
import type { LakeLordPhase, LakeLordSkill, LakeLordPt, LakeLordMover, LakeLordEase, LakeLordTween, LakeLordFields } from './lakeLordTypes';

// ---- 曲線 ----
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
export const easeInOutCubic = (t: number): number => { const u = clamp01(t); return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2; };
export const easeOutCubic = (t: number): number => 1 - (1 - clamp01(t)) ** 3;
export const easeInQuad = (t: number): number => clamp01(t) ** 2;
export const easeOutQuad = (t: number): number => { const u = clamp01(t); return 1 - (1 - u) * (1 - u); };
/** ease-out-back(行き過ぎて戻る・s=1.15)。 */
export const easeOutBack = (t: number, s = 1.15): number => { const u = clamp01(t) - 1; return 1 + (s + 1) * u * u * u + s * u * u; };
const easeOf = (e: LakeLordEase | undefined, t: number): number =>
  e === 'outCubic' ? easeOutCubic(t) : e === 'inQuad' ? easeInQuad(t) : e === 'outQuad' ? easeOutQuad(t) : e === 'outBack' ? easeOutBack(t) : e === 'outBackUpper' ? easeOutBack(t, LAKE_LORD_UPPER_RISE_BACK) : easeInOutCubic(t);
/** 寄せの今の値(既定=加速→減速。ease で曲線を選ぶ)。 */
export const lakeTweenAt = (tw: LakeLordTween, gt: number): number =>
  tw.ms <= 0 ? tw.to : tw.from + (tw.to - tw.from) * easeOf(tw.ease, (gt - tw.at) / tw.ms);
export const lakeTween = (from: number, to: number, at: number, ms: number, ease?: LakeLordEase): LakeLordTween => ({ from, to, at, ms, ...(ease ? { ease } : {}) });

// ---- 見た目(描画が読む) ----
/** 個体ごとの固定の種(id の文字から・0..1)。 */
export const lakeLordSeed = (id: string): number => {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10007) / 10007;
};
/** 立ち絵の1周(0,1,2,3,4,5,4,3,2,1)の各コマの長さ(端は長く・個体ごとの固定のばらつき)。 */
export const lakeLordStandDurations = (seed: number): number[] => {
  const seq = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1];
  return seq.map((f, i) => {
    const base = f === 0 || f === 5 ? LAKE_LORD_STAND_EDGE_MS : LAKE_LORD_STAND_FRAME_MS;
    const j = Math.sin((seed * 97.13 + i * 12.9898) * 43758.5453);
    return base + LAKE_LORD_STAND_JITTER_MS * (2 * (j - Math.floor(j)) - 1);
  });
};
/** 立ち絵のピンポン(0,1,2,3,4,5,4,3,2,1,…)。端のコマ(1と6)は長く溜める。 */
export const lakeLordStandFrame = (tMs: number, seed = 0.5): number => {
  const seq = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1];
  const ds = lakeLordStandDurations(seed);
  const cyc = ds.reduce((a, b) => a + b, 0);
  let t = Math.max(0, tMs) % cyc;
  for (let i = 0; i < seq.length; i++) { if (t < ds[i]) return seq[i]; t -= ds[i]; }
  return 0;
};
const pingpong = (seq: readonly number[], tMs: number, frameMs: number): number => {
  if (seq.length <= 1) return seq[0] ?? 0;
  const cyc = (seq.length - 1) * 2;
  const k = Math.floor(Math.max(0, tMs) / frameMs) % cyc;
  return seq[k < seq.length ? k : cyc - k];
};
const poseIn = (tMs: number): number => LAKE_LORD_POSE_IN[Math.min(LAKE_LORD_POSE_IN.length - 1, Math.floor(Math.max(0, tMs) / (LAKE_LORD_POSE_IN_MS / LAKE_LORD_POSE_IN.length)))];

/** 今のコマ(0始まり)。 */
export const lakeLordFrame = (ll: LakeLordFields, gt: number, seed = 0.5): number => {
  if (ll.poseOutAt !== undefined) {
    const t = gt - ll.poseOutAt;
    if (t >= 0 && t < LAKE_LORD_POSE_OUT_MS) return LAKE_LORD_POSE_OUT[Math.min(LAKE_LORD_POSE_OUT.length - 1, Math.floor(t / (LAKE_LORD_POSE_OUT_MS / LAKE_LORD_POSE_OUT.length)))];
  }
  const t = gt - ll.at;
  switch (ll.phase) {
    case 'dash': {
      if (ll.segRunAt !== undefined && gt >= ll.segRunAt) return pingpong(LAKE_LORD_LUNGE, gt - ll.segRunAt, LAKE_LORD_LUNGE_FRAME_MS);
      return (ll.seg ?? 0) === 0 ? poseIn(t) : LAKE_LORD_POSE_IN[LAKE_LORD_POSE_IN.length - 1];
    }
    case 'jet': {
      // 撃つ間はコマ14で保ち、250msに1回だけコマ13を40ms挟む(脈打つ水圧)。
      if (ll.fireAt !== undefined && gt >= ll.fireAt) return ((gt - ll.fireAt) % 250) < 40 ? LAKE_LORD_JET[0] : LAKE_LORD_JET[1];
      return t < LAKE_LORD_POSE_IN_MS ? poseIn(t) : LAKE_LORD_JET[0];
    }
    // 突き上げ: コマ9→10→11を60msずつ送って11で保つ。
    // 鞭の釣り上げ(§9-1): 吊り上がる間・落ちる間は頭を突き出した技の絵。潜る・引っ張り合いは立ち絵のまま(水の下で入れ替わる)。
    case 'fish': { const f = lakeFishFrame(gt - (ll.fishAt ?? ll.at)); return f ?? lakeLordStandFrame(t, seed); }
    case 'uprise': return LAKE_LORD_UPRISE_SEQ[Math.min(LAKE_LORD_UPRISE_SEQ.length - 1, Math.floor(Math.max(0, t) / LAKE_LORD_UPRISE_FRAME_MS))];
    default: return lakeLordStandFrame(gt - (ll.poseOutAt !== undefined ? ll.poseOutAt + LAKE_LORD_POSE_OUT_MS : ll.at), seed);
  }
};

export interface LakeLordLook {
  frame: number;
  /** 水上に出ている量(0..1)。 */
  surf: number;
  /** 沈み込み(絵を下へずらす px)。 */
  sinkPx: number;
  /** 濃さ(本体・影・光。潜り切ったら0=影・投影影・映り込みも消える)。 */
  alpha: number;
  /** 上向きの傾き(rad・正=頭が上)。 */
  tilt: number;
  /** 立っている間の浮き沈み(描画の y・上=正)。水面(切り取りの線)は動かさない。 */
  bobPx: number;
}
/** 突き上げ(uprise)の傾き: ease-out-quad で行き過ぎ(0.62)→0.5へ戻して保つ。 */
export const lakeLordUpriseTilt = (t: number): number => {
  if (t <= 0) return 0;
  if (t < LAKE_LORD_UPPER_TILT_PEAK_MS) return LAKE_LORD_UPPER_TILT_PEAK * easeOutQuad(t / LAKE_LORD_UPPER_TILT_PEAK_MS);
  const u = (t - LAKE_LORD_UPPER_TILT_PEAK_MS) / LAKE_LORD_UPPER_TILT_SETTLE_MS;
  return LAKE_LORD_UPPER_TILT_PEAK + (LAKE_LORD_UPPER_TILT_RAD - LAKE_LORD_UPPER_TILT_PEAK) * easeInOutCubic(u);
};
/** 突き上げの跳ね(px・上=正): 35%で頂点(ease-out-cubic=飛び出して減速)→ 残りで戻る(加速→減速)。 */
export const lakeLordUpriseJumpPx = (t: number): number => {
  const u = t / LAKE_LORD_UPPER_JUMP_MS;
  if (!(u > 0 && u < 1)) return 0;
  return u < 0.35 ? LAKE_LORD_UPPER_JUMP_PX * easeOutCubic(u / 0.35) : LAKE_LORD_UPPER_JUMP_PX * (1 - easeInOutCubic((u - 0.35) / 0.65));
};
export const lakeLordLook = (ll: LakeLordFields, gt: number, seed = 0.5): LakeLordLook => {
  // 浮上の量は行き過ぎ(ease-out-back)を許す=1を少し超えると水面より少し上へ跳ねる。
  const surfRaw = lakeTweenAt(ll.surf, gt);
  const surf = Math.max(0, surfRaw);
  const standing = ll.phase === 'stand' || ll.phase === 'stun';
  return {
    frame: lakeLordFrame(ll, gt, seed),
    surf: Math.min(1, surf),
    sinkPx: (1 - surf) * LAKE_LORD_SINK_PX,
    // 濃さは水面で泳ぐ絵と入れ替える所(浮上の量 0.12〜0.26)だけ変わる(それより上は水面の切り取りで沈む)。0=潜っている(影・投影影・映り込みも消える)。
    alpha: Math.max(0, Math.min(1, (surf - LAKE_LORD_SWAP_FROM) / (LAKE_LORD_SWAP_TO - LAKE_LORD_SWAP_FROM))),
    tilt: ll.phase === 'uprise' ? lakeLordUpriseTilt(gt - ll.at) : lakeTweenAt(ll.tilt, gt),
    bobPx: standing ? LAKE_LORD_BOB_PX * Math.sin(2 * Math.PI * LAKE_LORD_BOB_HZ * (gt / 1000) + seed * 6.283)
      : ll.phase === 'uprise' ? lakeLordUpriseJumpPx(gt - ll.at)
      : ll.phase === 'fish' ? lakeFishLiftPx(gt - (ll.fishAt ?? ll.at)) : 0, // 鞭の釣り上げの吊り上げ(描画だけ・判定は動かさない)
  };
};

/** 触手の見た目(コマ・出ている量・沈み込み・濃さ)。 */
export const lakeLordTentLook = (ll: LakeLordFields, gt: number, seed = 0.5): { frame: number; surf: number; sinkPx: number; alpha: number } => {
  const surf = Math.max(0, Math.min(1, ll.tent ? lakeTweenAt(ll.tent, gt) : 1));
  let frame = pingpong(LAKE_LORD_TENT_IDLE, gt + seed * 3000, LAKE_LORD_TENT_FRAME_MS);
  if (ll.phase === 'shot' && ll.volleys) {
    // 散弾の各回の溜め: 腕を差し伸べる(3→2→1)・撃った後はコマ1のまま次の溜めへ。
    const v = ll.volleys.find(q => gt >= q.windupAt && gt < q.fireAt);
    if (v) frame = LAKE_LORD_TENT_REACH[Math.min(2, Math.floor(((gt - v.windupAt) / Math.max(1, v.fireAt - v.windupAt)) * 3))];
    else if (ll.volleys.length) frame = LAKE_LORD_TENT_REACH[2];
  }
  return { frame, surf, sinkPx: (1 - surf) * LAKE_LORD_TENT_SINK_PX, alpha: surf >= 0.05 ? 1 : 0 };
};
/** 水の下を泳ぐ本体の見た目(コマ・濃さ・向き)。浮上の量で立ち絵と入れ替える。止まっている時もコマは回す。 */
export const lakeLordSwimLook = (ll: LakeLordFields, gt: number, seed = 0.5): { frame: number; alpha: number } => {
  const surf = Math.max(0, lakeTweenAt(ll.surf, gt));
  const swap = 1 - Math.max(0, Math.min(1, (surf - LAKE_LORD_SWAP_FROM) / (LAKE_LORD_SWAP_TO - LAKE_LORD_SWAP_FROM)));
  const A = LAKE_LORD_SWIM_ALPHA, D = LAKE_LORD_SWIM_ALPHA_DARK, OM = LAKE_LORD_SWIM_OMEN_MS;
  let base = A;
  if (ll.phase === 'sub' && ll.swimDarkAt !== undefined) base = A + (D - A) * easeInOutCubic((gt - ll.swimDarkAt) / OM); // 浮上の予兆
  else if (ll.phase === 'sub' && ll.swimFadeFrom !== undefined) base = ll.swimFadeFrom + (A - ll.swimFadeFrom) * easeInOutCubic((gt - (ll.swimFadeAt ?? ll.at)) / OM); // 潜った後・予兆を解いた後に薄れる
  else if (ll.phase === 'upper') {
    const hitAt = ll.hitAt ?? ll.at + OM;
    base = gt < hitAt - OM
      ? A + (LAKE_LORD_SWIM_ALPHA_UPPER - A) * easeInOutCubic((gt - ll.at) / LAKE_LORD_SWIM_ALPHA_RISE_MS) // 追う間は気付ける程度に
      : LAKE_LORD_SWIM_ALPHA_UPPER + (D - LAKE_LORD_SWIM_ALPHA_UPPER) * easeInOutCubic((gt - (hitAt - OM)) / OM); // 突き上げの予兆
  } else if (ll.phase === 'fish') base = LAKE_FISH_SWIM_ALPHA; // 鞭の釣り上げ: 引っ張り合いの相手を濃く見せる(§9-1)
  else if (ll.phase !== 'sub' && ll.phase !== 'shot' && ll.phase !== 'mael') base = D; // 浮上・潜行の途中(立ち絵と入れ替わる所)
  const acc = ll.swimFrame ?? (gt + seed * 5000) / LAKE_LORD_SWIM_FRAME_MS;
  const frame = ((Math.floor(acc) % LAKE_LORD_SWIM_FRAMES) + LAKE_LORD_SWIM_FRAMES) % LAKE_LORD_SWIM_FRAMES;
  return { frame, alpha: base * swap };
};
/** 触手を出す段か(潜行・メイルシュトローム・散弾)。 */
export const lakeLordTentOut = (phase: LakeLordPhase): boolean => phase === 'sub' || phase === 'mael' || phase === 'shot';
/** 触手を水面に出したいか(潜行の段でも、浮上の待ち=riseAt の間は引っ込める)。 */
export const lakeLordTentWanted = (ll: Pick<LakeLordFields, 'phase' | 'riseAt'>): boolean => lakeLordTentOut(ll.phase) && ll.riseAt === undefined;

// ---- 立ち絵と触手の出し分け(社長報告2026-12-01「ボスが2体になっちゃった。おそらく触手と分離してる」) ----
// 立ち絵(浮上の姿)と触手(潜行の姿)は同じ1体の別の姿=同時に見せない。描画はこの2つだけを読む。
/** 立ち絵の濃さ(0..1)。水上に出る段(lakeLordBodyExposed)の外では、浮上の量に関わらず必ず0(潜行の技の間に立ち絵が残らない)。 */
export const lakeLordStandAlpha = (ll: LakeLordFields, gt: number): number =>
  lakeLordBodyExposed(ll.phase) || ll.phase === 'fish' ? lakeLordLook(ll, gt).alpha : 0; // 釣り上げは潜る段・吊り上げの段で立ち絵を見せる(浮上の量で入れ替わる)
/** 触手の濃さ(0 or 1)。立ち絵が少しでも見えている間は必ず0。 */
export const lakeLordTentAlpha = (ll: LakeLordFields, gt: number, seed = 0.5): number =>
  lakeLordStandAlpha(ll, gt) > 0 ? 0 : lakeLordTentLook(ll, gt, seed).alpha;

// ---- 判定(制御が読む) ----
/** 交戦の範囲か(§8-7)。 */
export const lakeLordEngaged = (lake: LakeEllipse, px: number, py: number): boolean =>
  lakeContains(lake, px, py, LAKE_LORD_ENGAGE_MARGIN_PX);

/** 体が当たる(等倍)段か=水上に出ている。出切る前・潜る途中も当たる(絵が水上に見えている)。 */
export const lakeLordBodyExposed = (phase: LakeLordPhase): boolean =>
  phase === 'rise' || phase === 'stand' || phase === 'sink' || phase === 'stun' || phase === 'dash' || phase === 'jet' || phase === 'uprise';
/** 何も当たらない段(突き上げで触手も潜っている間)。 */
export const lakeLordHidden = (phase: LakeLordPhase): boolean => phase === 'upper' || phase === 'fish'; // 釣り上げの間も判定を持たない(§9-1)

/**
 * 足元の壁(プレイヤーが体をすり抜けない・裏ボスの区分の仕様)を出す浮上の量の下限。浮上・潜水の途中で、体の大半が水面下に
 * 沈んでいる間は壁を出さない(見えない壁を作らない)。1=出切った所(浮上の ease-out-back の行き過ぎで一瞬1を超える)。
 */
export const LAKE_LORD_WALL_SURF_MIN = 0.9;
/**
 * 足元の壁を今出すか(裏ボスの区分=ほかの裏ボスと同じ足元の壁 biteWallRect を生の帯に当てる・gameStore.playerEnemyBodyBlockers が読む)。
 * - 水上に姿を見せている段(lakeLordBodyExposed)で、体が出切っている(浮上の量 ≥ LAKE_LORD_WALL_SURF_MIN)間だけ。
 *   潜行(触手だけ)・突き上げで潜っている間・浮上/潜水の途中で体が水面下にある間は出さない。
 * - 体をぶつける技の最中は外す(裏ボスの isBodySlamNow と同じ考え方): 突進の走り(溜めの間は出す)・突き上げで飛び出す間(uprise)。
 */
export const lakeLordBodyWallOn = (ll: Pick<LakeLordFields, 'phase' | 'surf' | 'segRunAt'>, gt: number): boolean => {
  if (!lakeLordBodyExposed(ll.phase)) return false;
  if (ll.phase === 'uprise') return false;
  if (ll.phase === 'dash' && ll.segRunAt !== undefined) return false;
  return lakeTweenAt(ll.surf, gt) >= LAKE_LORD_WALL_SURF_MIN;
};

// ---- 触手の足元の壁(社長指示2026-12-02「触手にも壁判定入れて」) ----
/**
 * 触手の絵の中で、根元(茎が水面を割っている所=絵の下端の茎の真ん中)の横の位置(0..1・右向きの絵)。
 * 絵の画素で測った値(待機のコマ4〜10と差し伸べのコマ1〜3で、下端の行の不透明な画素の重心が 37〜42px / 157px)。
 * 描画の錨(LAKE_LORD_TENT_ROOT_U=0.2=茎の巻きの左の底)より少し右=泳ぐ波の起点・触手の壁はこちらに置く。
 */
export const LAKE_LORD_TENT_CUT_U = 0.255;
/** 根元の切り口の、錨(tentRoot)からの横のずれ(世界 px・向き +1 の時・奥行きの倍率1の時)。 */
export const LAKE_LORD_TENT_CUT_DX = (LAKE_LORD_TENT_CUT_U - LAKE_LORD_TENT_ROOT_U) * LAKE_LORD_TENT_FRAME_W * LAKE_LORD_TENT_PX;
/**
 * 触手の足元の壁を今出すか: 潜行中に水面へ出ている触手が見えていて(lakeLordTentAlpha)、出切っている(出ている量 ≥ 本体と同じ下限)間だけ。
 * 引っ込んでいる間・出てくる途中で絵がほとんど見えていない間・本体が水上にいる間・突き上げで潜っている間は出さない。
 */
export const lakeLordTentWallOn = (ll: LakeLordFields, gt: number): boolean => {
  if (lakeLordBodyExposed(ll.phase) || lakeLordHidden(ll.phase)) return false;
  if (lakeLordTentAlpha(ll, gt) <= 0) return false;
  return lakeLordTentLook(ll, gt).surf >= LAKE_LORD_WALL_SURF_MIN;
};
/**
 * 触手の足元の壁を作る元の箱(=触手の当たりの箱と同じ大きさ・足元の真ん中が根元の切り口)。壁は本体と同じく biteWallRect をこの箱に当てる
 * (gameStore.playerEnemyBodyBlockers)。錨が無い時(作った直後)は null。
 */
export const lakeLordTentFootBox = (ll: Pick<LakeLordFields, 'tentRoot' | 'tentFace'>): { x: number; y: number; width: number; height: number } | null => {
  if (!ll.tentRoot) return null;
  const cx = ll.tentRoot.x + (ll.tentFace ?? 1) * LAKE_LORD_TENT_CUT_DX;
  return { x: cx - LAKE_LORD_TENT_HIT_W / 2, y: ll.tentRoot.y - LAKE_LORD_TENT_HIT_H, width: LAKE_LORD_TENT_HIT_W, height: LAKE_LORD_TENT_HIT_H };
};

// ---- 泳ぐ波の起点(社長指示2026-12-02「潜ってる時の波、もう少し後ろ。触手の根本が発生源なので」) ----
/** 泳ぐ波の絵(左向き=左へ進む)の先頭の端(不透明な画素の一番左=2〜3px / 157px)。ここを起点に置くと、波は全部が進む向きの後ろへ伸びる。 */
export const LAKE_SPLASH_SWIM_LEAD_U = 0.015;
/** 泳ぐ波の起点(世界 x)=触手の根元の切り口。tentScale=描画の触手の拡大(LAKE_LORD_TENT_PX×奥行き×ステージの倍率)。 */
export const lakeSwimWaveOriginX = (root: LakeLordPt, tentFace: number, tentScale: number): number =>
  root.x + (tentFace >= 0 ? 1 : -1) * (LAKE_LORD_TENT_CUT_U - LAKE_LORD_TENT_ROOT_U) * LAKE_LORD_TENT_FRAME_W * tentScale;

// ---- 触手を近接で叩いて浮上させる(社長指示2026-12-02「触手を近接で5回攻撃すると強制的に水面に上がってくるようにして(1度くらうと、30秒間耐性CD 上がってこない)」) ----
/** 潜行中に触手へ近接で当てた回数がこれに届いたら、その場から強制で浮上する。 */
export const LAKE_LORD_TENT_MELEE_SURFACE_HITS = 5;
/** 強制で浮上した時から、触手を叩いても数えない(浮上もしない)長さ(ゲーム時間 ms)。 */
export const LAKE_LORD_TENT_MELEE_IMMUNE_MS = 30000;
/** 叩いて浮上させた時の、水上に居る長さ(浮上の立ち尽くしと同じ LAKE_LORD_STAND_MS)。 */
export const LAKE_LORD_TENT_MELEE_SURFACE_MS = 6500; // 社長指示2026-12-02「引きずり出されたら、もう少し立ち尽くして」で 5000(=LAKE_LORD_STAND_MS)→ 6500
/** 数えるのは1秒に1回まで(社長指示2026-12-05「この条件にCDを設ける。1秒に1回カウントまで」)。前に数えてからこの長さ(ゲーム時間 ms)は当たっても数えない。 */
export const LAKE_LORD_TENT_MELEE_COUNT_CD_MS = 1000;
export interface LakeTentMelee { count: number; immuneUntil: number; lastCountAt?: number }
export const createLakeTentMelee = (): LakeTentMelee => ({ count: 0, immuneUntil: -Infinity });
/** 触手への近接の当たりを数える(1秒に1回まで=同じフレームの多段・連撃も1回)。耐性の間は数えない。届いたら surface=true(数は0・耐性の30秒が始まる)。 */
export const stepLakeTentMelee = (st: LakeTentMelee, hits: number, gt: number): { state: LakeTentMelee; surface: boolean } => {
  if (hits <= 0 || gt < st.immuneUntil) return { state: st, surface: false };
  if (st.lastCountAt !== undefined && gt - st.lastCountAt < LAKE_LORD_TENT_MELEE_COUNT_CD_MS) return { state: st, surface: false };
  const count = st.count + 1;
  if (count >= LAKE_LORD_TENT_MELEE_SURFACE_HITS) return { state: { count: 0, immuneUntil: gt + LAKE_LORD_TENT_MELEE_IMMUNE_MS, lastCountAt: gt }, surface: true };
  return { state: { count, immuneUntil: st.immuneUntil, lastCountAt: gt }, surface: false };
};
/** 浮上のたびに数を0へ戻す(耐性の時刻・最後に数えた時刻は残す)。 */
export const resetLakeTentMeleeCount = (st: LakeTentMelee): LakeTentMelee => (st.count === 0 ? st : { ...st, count: 0 });
// 近接の当たりの受け口(store の近接の振り・刀・鞭が当たった敵を渡す・制御が毎フレーム取り出す)。触手(lakeLordDamageMult<1)への当たりだけ数える。
let pendingTentMeleeHits = 0;
export const noteLakeLordTentacleMeleeHits = (hits: readonly { enemy: { id: string } }[]): void => {
  for (const h of hits) if (lakeLordDamageMult(h.enemy.id) < 1) pendingTentMeleeHits++;
};
export const takeLakeLordTentacleMeleeHits = (): number => { const n = pendingTentMeleeHits; pendingTentMeleeHits = 0; return n; };

// ---- クリティカル中は潜らない(社長指示2026-12-02「クリティカル中は潜らないようにして。攻撃は可」) ----
/**
 * 潜る遷移(予定の潜水・技の後の潜水・交戦の外での潜水)を待たせるか。クリティカル中=気絶(stunUntil)・ボス式のクリティカル(bossSlowUntil)
 * (utils/postureChip.isEnemyInCritState と同じ定義・銃弾×1.2の窓)と、体勢の崩れ(bossFullStunUntil)の間。
 */
export const lakeLordHoldSurface = (e: { stunUntil?: number; bossSlowUntil?: number; bossFullStunUntil?: number }, gt: number): boolean =>
  (e.stunUntil !== undefined && gt < e.stunUntil) || (e.bossSlowUntil !== undefined && gt < e.bossSlowUntil)
  || (e.bossFullStunUntil !== undefined && gt < e.bossFullStunUntil);

/** 当たりを置く触手(今の触手より LAKE_LORD_TENTACLE_SWITCH_PX 以上近い触手が在れば移す)。 */
export const lakeLordPickTentacle = (ts: readonly LakeLordPt[], cur: number, px: number, py: number): number => {
  if (ts.length === 0) return 0;
  const d = ts.map(t => Math.hypot(t.x - px, t.y - py));
  let best = 0;
  for (let i = 1; i < d.length; i++) if (d[i] < d[best]) best = i;
  const c = cur >= 0 && cur < d.length ? cur : best;
  return d[best] + LAKE_LORD_TENTACLE_SWITCH_PX < d[c] ? best : c;
};

/** 慣性つきで目標へ寄る(最高速・加速度の上限・到着で減速)。 */
export const stepMover = (m: LakeLordMover, tx: number, ty: number, dtS: number, maxSpeed: number, accel: number): LakeLordMover => {
  const dx = tx - m.x, dy = ty - m.y;
  const dist = Math.hypot(dx, dy);
  const want = Math.min(maxSpeed, Math.sqrt(2 * accel * dist));
  const wvx = dist > 1e-6 ? (dx / dist) * want : 0, wvy = dist > 1e-6 ? (dy / dist) * want : 0;
  let ax = wvx - m.vx, ay = wvy - m.vy;
  const al = Math.hypot(ax, ay), maxDv = accel * dtS;
  if (al > maxDv) { ax *= maxDv / al; ay *= maxDv / al; }
  const vx = m.vx + ax, vy = m.vy + ay;
  return { x: m.x + vx * dtS, y: m.y + vy * dtS, vx, vy };
};

// ---- 水しぶきの絵(社長支給2026-12-01・4種・高さ66・横1列・拡大はドットのまま) ----
// 描画(pixiScene.syncLakeSplashes)だけが読む。どの瞬間に何を出すかはここの純関数(段の変わり目・泳ぐ速さ)。
export const LAKE_SPLASH_RISE = 'fx/lake-splash-rise';     // 水中から浮上・突き上げ(1回)
export const LAKE_SPLASH_SWIM = 'fx/lake-splash-swim';     // 泳ぐ・突進の波(繰り返し・絵は左向き)
export const LAKE_SPLASH_DIVE = 'fx/lake-splash-dive';     // 潜る(1回)
export const LAKE_SPLASH_RIPPLE = 'fx/lake-splash-ripple'; // 水上で止まっている間の足元の波紋(繰り返し)
export const LAKE_SPLASH_FRAMES = { rise: 16, swim: 16, dive: 16, ripple: 15 } as const;
/** 1コマの長さ(ms)。1回物は約0.9秒で崩れ切る。泳ぐ波は速さで変える(下の lakeSplashSwimLook)。 */
export const LAKE_SPLASH_FRAME_MS = { rise: 55, swim: 70, dive: 60, ripple: 95 } as const;
/**
 * 表示の幅(world px・奥行きの倍率1の時)。本体の足元(立ち絵 約430px 幅・泳ぐ姿 約460px 幅)に合わせる。高さはコマの縦横比のまま。
 * 突き上げは浮上の1.4倍(水面を突き破る勢い)。突進の波は泳ぐ波の1.2倍。
 */
export const LAKE_SPLASH_W = { rise: 300, swim: 360, dive: 320, ripple: 330 } as const;
export const LAKE_SPLASH_UPPER_MULT = 1.4;
export const LAKE_SPLASH_DASH_MULT = 1.2;
export type LakeSplashOneShot = 'rise' | 'rise-big' | 'dive';
/**
 * 段の変わり目で出す1回物。浮上(潜行→浮上)・突き上げ(→uprise=大きめ)・崩しの強制の浮上(水の下から→気絶)=浮上のしぶき、
 * 水上から潜る(→sink)=潜るしぶき。それ以外は null。
 */
export const lakeLordSplashOnPhase = (prev: LakeLordPhase | null, next: LakeLordPhase): LakeSplashOneShot | null => {
  if (prev === null || prev === next) return null;
  if (prev === 'fish' && next === 'stun') return 'rise-big'; // 鞭の釣り上げの叩きつけ
  if (next === 'uprise') return 'rise-big';
  if (next === 'rise') return 'rise';
  if (next === 'stun' && !lakeLordBodyExposed(prev)) return 'rise';
  if (next === 'sink') return 'dive';
  if (next === 'fish') return 'dive'; // 鞭の釣り上げ: 水中へ引き込まれる
  return null;
};
/**
 * 段の変わり目で鳴らす浮上の音(社長支給「水面に浮かび上がる」を編集で使い分け・2026-12-06)。
 * 突き上げで飛び出す=upper / 水面に浮上する(予定の浮上・崩しや触手5回の強制浮上)=surface。一本釣りの吊り上げは振り上げの段で別に鳴らす(fish)。
 * 潜る(sink・一本釣りで引き込まれる fish の始まり)=dive(社長「水中に潜る時もさっきのseと、少しヅラしてこれ」=浮上の音+少し遅れて泡の音)。
 */
export const lakeLordRiseSfxOnPhase = (prev: LakeLordPhase, next: LakeLordPhase): 'upper' | 'surface' | 'dive' | null => {
  if (prev === next) return null;
  if (next === 'sink' || next === 'fish') return 'dive';
  if (next === 'uprise') return 'upper';
  if (next === 'rise') return 'surface';
  if (next === 'stun' && prev !== 'fish' && !lakeLordBodyExposed(prev)) return 'surface';
  return null;
};
/** 鞭の釣り上げの段の変わり目の1回物(振り上げ=水面を割って吊り上がる)。段は lakeFishStageAt。 */
export const lakeLordSplashOnFishStage = (prevT: number | null, t: number): LakeSplashOneShot | null => {
  if (prevT === null) return null;
  return lakeFishStageAt(prevT).stage !== 'hoist' && lakeFishStageAt(t).stage === 'hoist' ? 'rise-big' : null;
};
/** 泳ぐ波の濃さとコマ送りの倍率(速さ px/s → 止まりかけは薄く遅く・巡航の上限で濃く速く)。 */
export const lakeSplashSwimLook = (speed: number): { alpha: number; rate: number } => {
  const k = Math.max(0, Math.min(1, speed / LAKE_LORD_SWIM_CRUISE[1]));
  return { alpha: 0.15 + 0.6 * k, rate: 0.35 + 1.15 * k };
};
/** 水上で止まっている(足元に波紋を出す)段か。突進の走り・浮上・潜行の途中は出さない。 */
export const lakeLordStillOnSurface = (phase: LakeLordPhase, dashRunning: boolean): boolean =>
  phase === 'stand' || phase === 'stun' || phase === 'jet' || phase === 'uprise' || (phase === 'dash' && !dashRunning);

// ---- 浮上・潜行の位置の連動(社長指示2026-12-01「遠くにいたのに、いきなりワープして違うところから浮上してくる」) ----
// 立ち絵の足元=泳ぐ姿の足元(どちらも本体の位置 body が足元の真ん中)。浮上は必ず泳ぐ姿の居る所から(位置を寄せない)。
// 浮上に向かない所(可視域の外・地平線に近い・行ける帯の外)に居る時は、予兆より前に泳ぐ姿を向いた所へ泳がせ、着いてから予兆→浮上。
/** 泳ぐ姿が「浮上に向いた所」に着いたと見なす距離(px)。浮上はこの誤差を含んだまま泳ぐ姿の居る所から(寄せない)。 */
export const LAKE_LORD_SURFACE_FIT_PX = 12;
/** 浮上に向いた所(spot)へ泳ぐ時の速さの上限・加速度(=潜っている間の巡航の上限・慣性はうろつきと同じ)。 */
export const LAKE_LORD_SURFACE_SEEK_SPEED = LAKE_LORD_SWIM_CRUISE[1];
export const LAKE_LORD_SURFACE_SEEK_ACCEL = LAKE_LORD_SWIM_ACCEL_UPPER / 4;
/** 泳ぐ姿が浮上に向いた所に居るか。 */
export const lakeLordSurfaceFits = (body: LakeLordPt, spot: LakeLordPt): boolean =>
  Math.hypot(spot.x - body.x, spot.y - body.y) <= LAKE_LORD_SURFACE_FIT_PX;
// ---- 浮上する所はプレイヤーの奥(社長指示2026-12-02「飛び出てくる時できるだけプレイヤーの裏の位置を意識してほしい(前だと常に透けちゃうので)」) ----
// 立ち絵は足元から上へ約400px 伸びる。主の足元がプレイヤーの足元より手前(画面の下)だと、浮上した主の絵がプレイヤーを隠して
// 裏回りの透け(bossBehindTarget)が掛かり続ける。主の足元がプレイヤーの足元より奥(world の y が小さい)なら、プレイヤーが手前に立つ=透けない。
// 浮上の前に泳いで向かう所(浮上に向いた所)を、奥 → 横 → 手前の順に選ぶ。突き上げ(真下から)と崩しの強制浮上(その場)は対象外。
/** 浮上する所とプレイヤーの適度な距離(px・足元どうし)。立ち絵の半幅(約215px)より少し遠い=絵がプレイヤーに大きく被らず、突進・水鉄砲が届く。 */
export const LAKE_LORD_SURFACE_DIST_PX = 280;
/** 候補の距離(適度な距離の何倍か)と向き(何等分)。 */
export const LAKE_LORD_SURFACE_DIST_MULTS: readonly number[] = [1, 0.75, 1.35];
export const LAKE_LORD_SURFACE_DIRS = 24;
/** 「奥」と見なす足元の差(px)。これより奥なら、プレイヤーは手前に立つ=透けない。 */
export const LAKE_LORD_SURFACE_BEHIND_MIN_PX = 8;
/** 「横」と見なす足元の差(px)。手前でもこれ以内なら、絵の足元だけがプレイヤーに掛かる(透けの①=自分の身長の半分ほどまでは不透明)。 */
export const LAKE_LORD_SURFACE_SIDE_MAX_PX = 30;
/** 泳ぐ距離の重み(遠い所を選んで浮上が遅れすぎないよう、近い候補を少し優先する)。 */
export const LAKE_LORD_SURFACE_SWIM_W = 0.35;
/** 一度決めた所を、プレイヤーがこれだけ動いたら決め直す。 */
export const LAKE_LORD_SURFACE_REPICK_PX = 140;
export type LakeLordSurfaceSide = 'behind' | 'side' | 'front';
/** 浮上する所の、プレイヤーとの前後(足元どうし)。 */
export const lakeLordSurfaceSide = (spot: LakeLordPt, playerFoot: LakeLordPt): LakeLordSurfaceSide => {
  const dy = playerFoot.y - (spot.y + LAKE_LORD_HIT_H / 2); // 正=主の足元がプレイヤーより奥
  if (dy >= LAKE_LORD_SURFACE_BEHIND_MIN_PX) return 'behind';
  if (dy > -LAKE_LORD_SURFACE_SIDE_MAX_PX) return 'side';
  return 'front';
};
/**
 * 浮上する所を選ぶ(純関数)。候補=プレイヤーの足元の周り(適度な距離×向き)+今の泳ぐ姿の所。各候補は place(湖の中・可視域・
 * 地平線の薄れ・手前の薄れ・行ける帯へ寄せる=制御の placeBody)を通してから比べる=Y方向の副作用にかからない所だけを選ぶ。
 * 比べ方: 奥 → 横 → 手前の順(手前は最後の手段)。同じ順位なら「プレイヤーとの距離が適度か」+「泳ぐ距離」の小さい方。
 */
export const lakeLordSurfaceSpot = (
  body: LakeLordPt, playerFoot: LakeLordPt, place: (p: LakeLordPt) => LakeLordPt,
): { spot: LakeLordPt; side: LakeLordSurfaceSide } => {
  const rank: Record<LakeLordSurfaceSide, number> = { behind: 0, side: 1, front: 2 };
  let best: { spot: LakeLordPt; side: LakeLordSurfaceSide; r: number; cost: number } | null = null;
  const consider = (raw: LakeLordPt): void => {
    const spot = place(raw);
    const side = lakeLordSurfaceSide(spot, playerFoot);
    const foot = { x: spot.x, y: spot.y + LAKE_LORD_HIT_H / 2 };
    const dist = Math.hypot(foot.x - playerFoot.x, foot.y - playerFoot.y);
    const cost = Math.abs(dist - LAKE_LORD_SURFACE_DIST_PX) + LAKE_LORD_SURFACE_SWIM_W * Math.hypot(spot.x - body.x, spot.y - body.y);
    const r = rank[side];
    if (!best || r < best.r || (r === best.r && cost < best.cost - 1e-6)) best = { spot, side, r, cost };
  };
  consider(body);
  for (const m of LAKE_LORD_SURFACE_DIST_MULTS) {
    for (let k = 0; k < LAKE_LORD_SURFACE_DIRS; k++) {
      const a = (k / LAKE_LORD_SURFACE_DIRS) * Math.PI * 2;
      const d = LAKE_LORD_SURFACE_DIST_PX * m;
      // 足元をプレイヤーの足元の周りへ置く(奥行きは画面の見え方に合わせて半分=湖の楕円と同じ潰れ)。
      consider({ x: playerFoot.x + Math.cos(a) * d, y: playerFoot.y + Math.sin(a) * d * LAKE_AREA_ASPECT - LAKE_LORD_HIT_H / 2 });
    }
  }
  const b = best as unknown as { spot: LakeLordPt; side: LakeLordSurfaceSide };
  return { spot: b.spot, side: b.side };
};
/**
 * 突き上げの追いの後半(円が止まった後): 泳ぐ姿を円の真下へ、当たる時刻ちょうどに着くよう寄せる(残りの距離 × 経った時間 ÷ 残りの時間)。
 * 当たる時刻(msLeft<=0)では円の真下そのもの=浮上の瞬間に位置が飛ばない。水の下の動き(慣性は前半の追いで付いている)。
 */
export const lakeLordUpperApproach = (body: LakeLordPt, target: LakeLordPt, dtMs: number, msLeft: number): LakeLordPt => {
  const k = msLeft <= 0 ? 1 : Math.min(1, Math.max(0, dtMs) / msLeft);
  return { x: body.x + (target.x - body.x) * k, y: body.y + (target.y - body.y) * k };
};
/**
 * 死体の箱(倒れた所)=本体の位置の本体の箱。潜っている間の当たりは触手の箱なので、そのままだと死体が触手の所から浮上して
 * 泳ぐ姿の所から飛んで見える。body が無ければ当たりの箱のまま。
 */
export const lakeLordCorpseBox = (e: { x: number; y: number; width: number; height: number; lakeLord?: Pick<LakeLordFields, 'body'> }): { x: number; y: number; w: number; h: number } => {
  const b = e.lakeLord?.body;
  return b ? { x: b.x - LAKE_LORD_HIT_W / 2, y: b.y - LAKE_LORD_HIT_H / 2, w: LAKE_LORD_HIT_W, h: LAKE_LORD_HIT_H }
    : { x: e.x, y: e.y, w: e.width, h: e.height };
};

/** 触手の次の行き先(湖の中・縁から内側)。乱数は注入。 */
export const lakeLordWanderPoint = (lake: LakeEllipse, rng: () => number, inset = LAKE_LORD_TENTACLE_INSET): LakeLordPt => {
  const a = rng() * Math.PI * 2, d = Math.sqrt(rng());
  return clampIntoLake(lake, lake.cx + Math.cos(a) * d * lake.r, lake.cy + Math.sin(a) * d * lake.r * LAKE_AREA_ASPECT, inset);
};

/** 潜行中の技を選ぶ(散弾/突き上げ/メイルシュトローム)。同じ技は続けない・メイルシュトロームは待ちが明けた時だけ。プレイヤーが湖の外なら突き上げとメイルシュトロームは選ばない(当たらない技を出さない)。 */
export const pickLakeLordSubSkill = (
  rng: () => number, o: { last: LakeLordSkill | null; maelReady: boolean; playerInLake: boolean },
): LakeLordSkill => {
  const all: LakeLordSkill[] = ['shot'];
  if (o.playerInLake) all.push('upper');
  if (o.playerInLake && o.maelReady) all.push('mael');
  const cands = all.length > 1 ? all.filter(s => s !== o.last) : all;
  return cands[Math.min(cands.length - 1, Math.floor(rng() * cands.length))];
};
/**
 * 浮上した時の技(突進/水鉄砲の2つ・社長指示2026-12-01)。同じ技は続けない=1回目だけ乱数・以後は交互。
 * 技の後に LAKE_LORD_AFTER_SKILL_STAND_MS だけ立ち尽くす(叩ける隙)。
 */
export const pickLakeLordSurfaceSkill = (rng: () => number, last: LakeLordSkill | null): LakeLordSkill => {
  const all: LakeLordSkill[] = ['dash', 'jet'];
  const cands = all.filter(s => s !== last);
  return cands[Math.min(cands.length - 1, Math.floor(rng() * cands.length))];
};

/** 突進の1本の終点: 起点からプレイヤーの方へ走り、湖の縁(内側 LAKE_LORD_DASH_INSET)で止まる。真上なら前の向きを返す。 */
export const lakeLordDashEnd = (lake: LakeEllipse, from: LakeLordPt, target: LakeLordPt, prevDir?: LakeLordPt): LakeLordPt => {
  let ux = target.x - from.x, uy = target.y - from.y;
  if (Math.hypot(ux, uy) < 8) { ux = -(prevDir?.x ?? 1); uy = -(prevDir?.y ?? 0); }
  return lakeRayExit(lake, from.x, from.y, ux, uy, LAKE_LORD_DASH_INSET);
};
/**
 * 縦横無尽の1本(社長指示2026-12-02「端から端まで縦横無尽感・最後の一発はかならずプレイヤーがいる方」): 最後の1本以外は、
 * 湖の縁まで走れる向きを候補(16方向)から選ぶ。place=置ける所へ寄せる関数(画面の幅・地平線・行ける帯)。
 * 前の向きから LAKE_LORD_DASH_TURN_MIN〜MAX 度曲がる向きのうち、実際に走れる距離が長い上位 3 本から乱数で選ぶ(同じ線を往復しない・短い本を選ばない)。
 */
export const LAKE_LORD_DASH_TURN_MIN = 50;
export const LAKE_LORD_DASH_TURN_MAX = 160;
export const lakeLordDashWanderEnd = (
  lake: LakeEllipse, from: LakeLordPt, prevDir: LakeLordPt | null | undefined, rng: () => number, place: (p: LakeLordPt) => LakeLordPt,
): LakeLordPt => {
  const cands: { p: LakeLordPt; len: number; turnOk: boolean }[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + (rng() - 0.5) * (Math.PI / 16);
    const ux = Math.cos(a), uy = Math.sin(a);
    const p = place(lakeRayExit(lake, from.x, from.y, ux, uy, LAKE_LORD_DASH_INSET));
    const dx = p.x - from.x, dy = p.y - from.y;
    const len = Math.hypot(dx, dy);
    let turnOk = true;
    if (prevDir && len > 1) {
      const cos = (dx * prevDir.x + dy * prevDir.y) / len;
      const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
      turnOk = deg >= LAKE_LORD_DASH_TURN_MIN && deg <= LAKE_LORD_DASH_TURN_MAX;
    }
    cands.push({ p, len, turnOk });
  }
  const pool = cands.some(c => c.turnOk) ? cands.filter(c => c.turnOk) : cands;
  pool.sort((x, y) => y.len - x.len);
  const top = pool.slice(0, Math.min(3, pool.length));
  return top[Math.min(top.length - 1, Math.floor(rng() * top.length))].p;
};
/** 突進の走りの長さ(距離÷速さ・最短 LAKE_LORD_DASH_MIN_RUN_MS)。 */
export const lakeLordDashRunMs = (from: LakeLordPt, to: LakeLordPt): number =>
  Math.max(LAKE_LORD_DASH_MIN_RUN_MS, (Math.hypot(to.x - from.x, to.y - from.y) / LAKE_LORD_DASH_SPEED) * 1000);
/** 走りの途中の位置(加速→減速)。 */
export const lakeLordDashPos = (from: LakeLordPt, to: LakeLordPt, u: number): LakeLordPt => {
  const k = easeInOutCubic(u);
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
};

/** 触手の散弾の5回ぶんの時刻(段ごとに溜めの始まりと発射)。 */
export const lakeLordVolleyTimes = (startAt: number): { windupAt: number; fireAt: number }[] =>
  Array.from({ length: LAKE_LORD_SHOT_VOLLEYS }, (_, i) => ({
    windupAt: startAt + i * LAKE_LORD_SHOT_WINDUP_MS, fireAt: startAt + (i + 1) * LAKE_LORD_SHOT_WINDUP_MS,
  }));
/** 散弾の向き(狙いの向きを中心に LAKE_LORD_SHOT_PELLETS 本を等間隔に)。 */
export const lakeLordShotDirs = (from: LakeLordPt, target: LakeLordPt): LakeLordPt[] => {
  const a0 = Math.atan2(target.y - from.y, target.x - from.x);
  const n: number = LAKE_LORD_SHOT_PELLETS;
  return Array.from({ length: n }, (_, i) => {
    const a = a0 + (n <= 1 ? 0 : -LAKE_LORD_SHOT_SPREAD_RAD + (2 * LAKE_LORD_SHOT_SPREAD_RAD * i) / (n - 1));
    return { x: Math.cos(a), y: Math.sin(a) };
  });
};

/** 突き上げの赤い円の1フレーム(追う間は慣性つきで張り付く・止まった後は動かない)。 */
export const stepLakeLordRing = (ring: LakeLordMover, px: number, py: number, dtS: number, locked: boolean): LakeLordMover => {
  if (locked) return { ...ring, vx: 0, vy: 0 };
  const k = 1 - Math.exp(-dtS / LAKE_LORD_UPPER_FOLLOW_TAU_S);
  let vx = ((px - ring.x) * k) / Math.max(1e-6, dtS), vy = ((py - ring.y) * k) / Math.max(1e-6, dtS);
  const sp = Math.hypot(vx, vy);
  if (sp > LAKE_LORD_UPPER_FOLLOW_MAX) { vx *= LAKE_LORD_UPPER_FOLLOW_MAX / sp; vy *= LAKE_LORD_UPPER_FOLLOW_MAX / sp; }
  return { x: ring.x + vx * dtS, y: ring.y + vy * dtS, vx, vy };
};

/** 打ち上げの持ち上げ(px)。上がって減速→落ちて加速(放物線)。0..LAKE_LAUNCH_MS の外は0。 */
export const lakeLaunchHeightPx = (sinceMs: number): number => {
  const u = sinceMs / LAKE_LAUNCH_MS;
  if (!(u > 0 && u < 1)) return 0;
  // 上り25%(ease-out-cubic=撃ち出されて減速)→ 滞空5% → 下り70%(ease-in=落ちて加速)。2026-12-01「もっと勢いよく」で上りを速く・滞空を短く。
  if (u < 0.25) return LAKE_LAUNCH_PEAK_PX * easeOutCubic(u / 0.25);
  if (u < 0.3) return LAKE_LAUNCH_PEAK_PX;
  return LAKE_LAUNCH_PEAK_PX * (1 - easeInQuad((u - 0.3) / 0.7));
};

/** 交戦中のズームの目標(湖の横幅+余白が画面の幅に入る引き・§8-16)。null=交戦していない。 */
export const LAKE_LORD_ZOOM_PAD = 1.12;
export const lakeLordZoomTarget = (engaged: boolean, viewW: number, lakeR: number, minZoom: number): number | null => {
  if (!engaged || !(viewW > 0) || !(lakeR > 0)) return null;
  return Math.max(minZoom, Math.min(1, viewW / (lakeR * 2 * LAKE_LORD_ZOOM_PAD)));
};

/** 盤面から交戦中の湖の主を見て、ズームの目標を出す(useGameLoop のカメラ推定と pixiScene の描画が同じ式を読む)。 */
export const lakeLordViewZoom = (
  enemies: readonly { type: string; libAlerted?: boolean; health: number; corpseUntil?: number }[],
  lake: { r: number } | null, viewW: number, minZoom: number,
): number | null => {
  if (!lake) return null;
  const e = enemies.find(q => q.type === LAKE_LORD_TYPE && q.health > 0 && q.corpseUntil === undefined);
  return lakeLordZoomTarget(e?.libAlerted === true, viewW, lake.r, minZoom);
};

// ---- ボス戦のカメラの被写体(2026-12-01・社長指示「見切れるか見切れないかくらい寄って」「それ主が下にいるからでしょ」) ----
// 交戦中(気づいている間)は、ほかのボスと同じカメラ(cameraZoom.bossDistanceZoomTarget・縦横の先読み)で主とプレイヤーを収める。
// 「湖の横幅を画面に入れる」常時の引き(上の lakeLordViewZoom)はカメラから外した。メイルシュトローム(湖全体の紫)の間だけ湖全体へ引く。
/** 湖の主をボス戦のカメラの被写体にするか(気づいている・生きている・死体でない)。 */
export const lakeLordCameraSubject = (e: { type: string; libAlerted?: boolean; health: number; corpseUntil?: number; lakeLord?: unknown }): boolean =>
  e.type === LAKE_LORD_TYPE && e.libAlerted === true && e.health > 0 && e.corpseUntil === undefined && !!e.lakeLord;
/** 水上の立ち絵の寸法(world px・描画と同じ: 本体の箱(縦56)を表示の倍率 LAKE_LORD_VISUAL_SCALE×ENEMY_SIZE_MULT 1.5 の枠へ、コマ 162×152 を内接)。 */
export const LAKE_LORD_STAND_ART_H = LAKE_LORD_HIT_H * LAKE_LORD_VISUAL_SCALE * 1.5;
export const LAKE_LORD_STAND_ART_W = LAKE_LORD_STAND_ART_H * (162 / 152);
/**
 * カメラが写す湖の主(本体の位置=潜っている間は泳ぐ姿・水上は本体)。box=判定の帯に当たる箱(底=絵の足元)、
 * artHalfW=絵の半幅、artTopUp=箱の中心から絵の上端まで(world px・上=正)。触手(潜っている間の当たり)は写す基準にしない。
 * 泳ぐ姿は描画(pixiScene の泳ぐ姿)と同じく、本体の位置が絵の底の真ん中。
 */
export const lakeLordCameraFrame = (
  e: { x: number; y: number; width: number; height: number; lakeLord?: LakeLordFields },
  playerY?: number,
): { box: { x: number; y: number; width: number; height: number }; artHalfW: number; artTopUp: number } => {
  const ll = e.lakeLord;
  const body = ll?.body ?? { x: e.x + e.width / 2, y: e.y + e.height / 2 };
  // 鞭の釣り上げ(§9-1)の間は水上の立ち絵の枠で写し、吊り上げの高さぶん絵の上端を上げる(吊り上げた主が見切れない)。
  const fishing = ll?.phase === 'fish';
  const up = ll ? lakeLordBodyExposed(ll.phase) || fishing : false;
  // 潜る/引っ張り合いは水面とプレイヤーへ寄せ(絵の上端を低く)、振り上げ以降は頂点の高さまで写す(段の変わり目でカメラが一気に引く)。
  const fishFar = fishing && (ll?.fishStage === 'hoist' || ll?.fishStage === 'hang' || ll?.fishStage === 'fall');
  const fishLift = fishFar ? LAKE_FISH_LIFT_PX : 0;
  const box = up
    ? { x: body.x - LAKE_LORD_HIT_W / 2, y: body.y - LAKE_LORD_HIT_H / 2, width: LAKE_LORD_HIT_W, height: LAKE_LORD_HIT_H }
    : { x: body.x - LAKE_LORD_HIT_W / 2, y: body.y - LAKE_LORD_HIT_H, width: LAKE_LORD_HIT_W, height: LAKE_LORD_HIT_H };
  // 奥行きの倍率(手前=南ほど大きく描かれる・実測: プレイヤーの 362px 南で立ち絵が 1.38 倍)。描画の遠近の近似。
  const foot = box.y + box.height;
  const d = playerY === undefined ? 1
    : Math.max(LAKE_LORD_CAMERA_DEPTH_MIN, Math.min(LAKE_LORD_CAMERA_DEPTH_MAX, 1 + (foot - playerY) * LAKE_LORD_CAMERA_DEPTH_K));
  const w = up ? LAKE_LORD_STAND_ART_W : LAKE_LORD_SWIM_FRAME_W * LAKE_LORD_SWIM_PX;
  const h = up ? LAKE_LORD_STAND_ART_H : LAKE_LORD_SWIM_FRAME_H * LAKE_LORD_SWIM_PX;
  if (fishing && !fishFar) return { box, artHalfW: (w * d) / 2, artTopUp: LAKE_FISH_CAM_NEAR_TOP_PX };
  return { box, artHalfW: (w * d) / 2, artTopUp: h * d - box.height / 2 + fishLift };
};
/** 上の奥行きの倍率の近似(1px 南へ行くごとの増え方・上下限=描画の ENEMY_DEPTH_MIN/MAX と同じ値)。 */
export const LAKE_LORD_CAMERA_DEPTH_K = 0.00105;
export const LAKE_LORD_CAMERA_DEPTH_MIN = 0.55;
export const LAKE_LORD_CAMERA_DEPTH_MAX = 1.85;
/** 技で決まる引き: メイルシュトローム(溜め〜渦)の間だけ、湖の横幅を画面に入れる(湖全体の紫と、逃げる先の縁が見える)。null=引かない。 */
export const lakeLordWideZoom = (phase: LakeLordPhase | undefined, viewW: number, lakeR: number, minZoom: number): number | null =>
  phase === 'mael' ? lakeLordZoomTarget(true, viewW, lakeR, minZoom) : null;

// ---- 触手へのダメージの倍率(制御が毎フレーム書く・damageEnemy/bossPosture の入口が読む) ----
let tentacleHitId: string | null = null;
/** 潜っている(当たり=触手)の湖の主の id。null=居ない/水上。 */
export const setLakeLordTentacleHitId = (id: string | null): void => { tentacleHitId = id; };
/** その id への1発の倍率(触手なら0.5・それ以外は1)。 */
export const lakeLordDamageMult = (id: string): number => (tentacleHitId !== null && id === tentacleHitId ? LAKE_LORD_TENTACLE_DAMAGE_MULT : 1);

/** 立ち上げ(湧いた瞬間・潜行・触手を湖の中に散らす)。 */
export const createLakeLordFields = (lake: LakeEllipse, gt: number, rng: () => number): LakeLordFields => {
  // 泳ぐ姿(主)を湖の中に置き、触手はその頭の上(根元)から(社長指示2026-12-01「シルエットに触手がくっついてるイメージ」)。
  const body = lakeLordSwimWanderPoint(lake, rng);
  const face: 1 | -1 = body.x <= lake.cx ? 1 : -1; // 湖の中心の方を向いて泳ぎ出す
  const root = lakeLordSwimHead(body, face);
  const hit = lakeLordTentHitFromRoot(root, face);
  return {
    phase: 'sub', at: gt,
    surf: lakeTween(0, 0, gt, 0), tilt: lakeTween(0, 0, gt, 0),
    tentacles: Array.from({ length: LAKE_LORD_TENTACLES }, () => ({ ...hit, vx: 0, vy: 0 })),
    hitTentacle: 0, body, swimFace: face, tentRoot: root, tentFace: face, swimFrame: 0,
  };
};

// ---- 死体(品質監査 A4・描画の時計=Date.now の diedAt から) ----
/** 死体の強制の浮上(ms)・沈む長さ(ms)。 */
export const LAKE_LORD_CORPSE_RISE_MS = 300;
export const LAKE_LORD_CORPSE_SINK_MS = 1600;
/** 撃破から死体が沈み切るまで(ms)。湖の干上がりはここから始まる(社長指示「湖の主倒したら湖も干上がり」)。 */
export const lakeLordCorpseSunkMs = (holdMs?: number): number => Math.max(LAKE_LORD_CORPSE_RISE_MS, holdMs ?? 0) + LAKE_LORD_CORPSE_SINK_MS;
/** 撃破の瞬間に出ていた泳ぐ姿が薄れて消えるまで(ms・死体の浮上と入れ替わる)。 */
export const LAKE_LORD_CORPSE_SWIM_FADE_MS = 300;
