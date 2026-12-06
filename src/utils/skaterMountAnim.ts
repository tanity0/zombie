// ★スケボーに乗る動き(社長指示2026-12-04「スケボーが目の前に現れて小ジャンプして乗る動きにして」)。描画だけ(判定・移動・操作は変えない)。
// 乗った瞬間(store の skaterRideStartAt=ゲーム時刻)からの経過で、板と体の動きを決める純関数。pixiScene が読む。
//   ①板は「物」: 進む向きの前方(横だけ)・少し上から落ちてきて(重力で加速)、地面で1回小さく跳ね返って止まる。置かれた所は世界の座標で固定。
//   ②体: 板が止まる頃に少し沈んで(溜め)踏み切り、上がって減速→下りて加速で板へ跳び乗る。
//   ③着地: 体と板が数px沈んで戻り、板は後ろ側がわずかに沈む傾き→戻す(回転は板だけ)。砂埃は後ろに大きく1つ、少し遅れて前に小さく1つ。

/** 板が地面に着くまで(ms)。 */
export const SKATER_MOUNT_BOARD_FALL_MS = 150;
/** 板の跳ね返りが終わって止まる時刻(ms)。 */
export const SKATER_MOUNT_BOARD_REST_MS = 240;
/** 板の落ち始めの高さ(体の高さに対する割合)。 */
export const SKATER_MOUNT_BOARD_DROP_K = 0.3;
/** 跳ね返りの高さ(落ちた高さに対する割合)。 */
export const SKATER_MOUNT_BOARD_BOUNCE_K = 0.2;
/** 落ち始めに α を立ち上げる長さ(ms)。 */
export const SKATER_MOUNT_BOARD_FADE_MS = 40;
/** 踏み切りの前の溜め(体を沈める)の長さ(ms)。 */
export const SKATER_MOUNT_CROUCH_MS = 60;
/** 踏み切りの時刻(ms)。 */
export const SKATER_MOUNT_TAKEOFF_MS = 210;
/** 着地の時刻(ms)=乗る動きの本体の長さ。 */
export const SKATER_MOUNT_ANIM_MS = 420;
/** 着地の沈み・板の傾きが戻るまで(ms・着地から)。 */
export const SKATER_MOUNT_SETTLE_MS = 120;
/** 跳ねの高さ(体の高さに対する割合)。 */
export const SKATER_MOUNT_HOP_H_K = 0.35;
/** 板が出る距離の下限(体幅に対する割合・進む向きの横の前)。 */
export const SKATER_MOUNT_AHEAD_K = 0.85;
/** 着地の砂埃: 後ろ(大)の後に、前(小)を出すまでのずれ(ms)。 */
export const SKATER_MOUNT_DUST_FRONT_DELAY_MS = 35;
/** DEV の ?skatermount=loop: 乗っている間、この周期で乗る動きを繰り返す(動き+着地の砂埃を見てから次へ)。 */
export const SKATER_MOUNT_LOOP_PERIOD_MS = 1300;

export interface SkaterMountPose {
  /** 乗る動きの最中か(着地の沈みが戻るまで。false=普段どおりの乗車の絵)。 */
  active: boolean;
  /** 板の地面からの高さの割合(1=落ち始め・0=地面)。 */
  boardDropK: number;
  /** 板の不透明度(落ち始めだけ立ち上げる)。 */
  boardAlpha: number;
  /** 板の位置: 0=置かれた世界の点・1=足元(跳び乗る終わりで足元に収める)。 */
  boardFollowK: number;
  /** 体の跳ね(0=地面・1=頂点)。 */
  hopK: number;
  /** 体の沈み(0〜1。踏み切り前の溜めと着地)。 */
  bodySinkK: number;
  /** 着地の板の沈みと傾き(0〜1)。 */
  landK: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (u: number) => u * u * (3 - 2 * u);
/** 着地の沈み: すばやく沈んで(減速)、ゆっくり戻る(加減速)。 */
const landCurve = (t: number) => (t < 0.3 ? 1 - (1 - t / 0.3) ** 2 : 1 - smooth((t - 0.3) / 0.7));

export const skaterMountPose = (elapsedMs: number): SkaterMountPose => {
  const end = SKATER_MOUNT_ANIM_MS + SKATER_MOUNT_SETTLE_MS;
  if (!(elapsedMs >= 0) || elapsedMs >= end) {
    return { active: false, boardDropK: 0, boardAlpha: 1, boardFollowK: 1, hopK: 0, bodySinkK: 0, landK: 0 };
  }
  const t = elapsedMs;
  // 板: 落下(重力=加速)→1回だけ跳ね返る(上がって減速→落ちて加速)→静止。
  let boardDropK = 0;
  if (t < SKATER_MOUNT_BOARD_FALL_MS) {
    const f = t / SKATER_MOUNT_BOARD_FALL_MS;
    boardDropK = 1 - f * f;
  } else if (t < SKATER_MOUNT_BOARD_REST_MS) {
    const b = (t - SKATER_MOUNT_BOARD_FALL_MS) / (SKATER_MOUNT_BOARD_REST_MS - SKATER_MOUNT_BOARD_FALL_MS);
    boardDropK = SKATER_MOUNT_BOARD_BOUNCE_K * 4 * b * (1 - b);
  }
  const boardAlpha = clamp01(t / SKATER_MOUNT_BOARD_FADE_MS);
  // 体の跳ね(放物線=上がって減速→下りて加速)。
  const air = SKATER_MOUNT_ANIM_MS - SKATER_MOUNT_TAKEOFF_MS;
  const u = clamp01((t - SKATER_MOUNT_TAKEOFF_MS) / air);
  const hopK = t <= SKATER_MOUNT_TAKEOFF_MS || t >= SKATER_MOUNT_ANIM_MS ? 0 : 4 * u * (1 - u);
  // 体の沈み: 踏み切り前に沈み(減速しながら)、踏み切ると抜ける。着地でまた沈んで戻る。
  let bodySinkK = 0;
  const crouchAt = SKATER_MOUNT_TAKEOFF_MS - SKATER_MOUNT_CROUCH_MS;
  if (t >= crouchAt && t < SKATER_MOUNT_TAKEOFF_MS) {
    const c = (t - crouchAt) / SKATER_MOUNT_CROUCH_MS;
    bodySinkK = 1 - (1 - c) ** 2;
  } else if (t >= SKATER_MOUNT_TAKEOFF_MS && t < SKATER_MOUNT_TAKEOFF_MS + 40) {
    bodySinkK = 1 - smooth((t - SKATER_MOUNT_TAKEOFF_MS) / 40);
  }
  let landK = 0;
  if (t >= SKATER_MOUNT_ANIM_MS) {
    landK = landCurve((t - SKATER_MOUNT_ANIM_MS) / SKATER_MOUNT_SETTLE_MS);
    bodySinkK = Math.max(bodySinkK, landK);
  }
  // 板は世界に置かれたまま。体が真上に来る跳ねの後半だけ、足元に収める(着地で足元)。
  const boardFollowK = t >= SKATER_MOUNT_ANIM_MS ? 1 : smooth(clamp01((u - 0.45) / 0.55));
  return { active: true, boardDropK, boardAlpha, boardFollowK, hopK, bodySinkK, landK };
};

/**
 * 板を置く世界の X。乗った瞬間の足元から、進む向き(横だけ・fwd=±1)の前へ。
 * 着地までに体が進む分(いまの横の速さ vx px/s のうち進む向きの成分)を見込み、体幅×AHEAD_K を下限にする=体の方が追いついて跳び乗る。
 */
export const skaterMountBoardX = (footX: number, fwd: 1 | -1, vxPxPerS: number, bodyW: number): number => {
  const travel = Math.max(0, vxPxPerS * fwd) * (SKATER_MOUNT_ANIM_MS / 1000);
  return footX + fwd * Math.max(bodyW * SKATER_MOUNT_AHEAD_K, travel);
};

/** 乗ってからの経過(ms)と、何回目の再生か(DEV の繰り返し=周期で巻き戻す。普段は 0)。 */
export const skaterMountClock = (gameTime: number, rideStartAt: number, loop: boolean): { elapsed: number; cycle: number } => {
  const e = gameTime - rideStartAt;
  if (!loop || !(e >= 0)) return { elapsed: e, cycle: 0 };
  return { elapsed: e % SKATER_MOUNT_LOOP_PERIOD_MS, cycle: Math.floor(e / SKATER_MOUNT_LOOP_PERIOD_MS) };
};

/** DEV 限定 `?skatermount=loop`(画面確認用・本番では常に false)。描画と着地の音の両方が読む。 */
export const SKATER_MOUNT_LOOP: boolean = import.meta.env.DEV && typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('skatermount') === 'loop';

/**
 * 着地の音を鳴らす時か。その回(key=乗った時刻+繰り返しの回)の着地から沈みが戻るまでの間で、まだ鳴らしていなければ true。
 * 呼び手(useGameLoop)は true の時に鳴らして key を覚える(1回の着地で1度だけ)。
 */
export const skaterMountLandSfxDue = (elapsedMs: number, key: string, lastKey: string | null): boolean =>
  key !== lastKey && elapsedMs >= SKATER_MOUNT_ANIM_MS && elapsedMs < SKATER_MOUNT_ANIM_MS + SKATER_MOUNT_SETTLE_MS;
