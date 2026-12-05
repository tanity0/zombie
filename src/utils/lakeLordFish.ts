// 湖の主の「鞭の釣り上げ」と「ハリケーンの引き出し」(research/LAKE_LORD.md §9)の値と純関数(React/PixiJS/store 非依存・依存ゼロの葉)。
// 動かす所: utils/lakeLordTick(段・ダメージ・プレイヤーの拘束)。描く所: pixiScene(鞭の線・プレイヤーの絵のずれ・主の持ち上げ)。
// 受け口: store の performWhipStrike が「紫の主の本体へプレイヤーの鞭が入った」を noteLakeLordFishHook で積み、制御が毎フレーム取り出す。
//
// 流れ(合計 LAKE_FISH_TOTAL_MS・各段は加減速つき):
//   潜る(dive) → 引っ張り合い(tug) → 振り上げ(hoist=水柱とともに吊り上がる) → 頂点で止まる(hang) → 叩きつけ(fall=加速して落ちる) → done(ダメージ)。

// ---- 数値(叩き台・§9-1。社長が実機で決める=ここ1か所で変える) ----
/** 潜る(主が水中へ沈む)。 */
export const LAKE_FISH_DIVE_MS = 400;
/** 引っ張り合い。 */
export const LAKE_FISH_TUG_MS = 1200;
/** 振り上げ(水面から吊り上がって頂点へ・減速して止まる)。 */
export const LAKE_FISH_HOIST_MS = 350;
/** 頂点で一瞬止まる。 */
export const LAKE_FISH_HANG_MS = 110;
/** 叩きつけ(加速しながら落ちる)。 */
export const LAKE_FISH_FALL_MS = 240;
export const LAKE_FISH_TOTAL_MS = LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS + LAKE_FISH_HOIST_MS + LAKE_FISH_HANG_MS + LAKE_FISH_FALL_MS;
/** 叩きつけのダメージ=主の最大体力×これ。 */
export const LAKE_FISH_SLAM_HP_RATIO = 0.08;
/** 吊り上げの頂点の高さ(world px・描画だけの持ち上げ=判定は動かさない)。 */
export const LAKE_FISH_LIFT_PX = 160; // 社長裁定2026-12-05(230→160)
/** 引っ張り合いで水面の一点(泳ぐ影)が左右に暴れる幅(world px)と上下(横の何割)。 */
export const LAKE_FISH_THRASH_PX = 54;
export const LAKE_FISH_THRASH_Y_K = 0.22;
/** プレイヤーの体が前へ引かれる量(絵だけ・world px)と、引かれて沈む量(下=正)。踏ん張る時は少し後ろへ。 */
export const LAKE_FISH_PULL_PX = 18;
export const LAKE_FISH_PULL_Y_PX = 5;
/** プレイヤーの振り上げ・振り下ろしは主より先に動く(ms)。主は遅れて水を割る・落ちる。 */
export const LAKE_FISH_PLAYER_LEAD_MS = 80;
/** 振り上げの前の予備動作(後ろへ沈む・ms)。 */
export const LAKE_FISH_ANTIC_MS = 150;
/** 終わった後、プレイヤーの絵のずれが戻るまで(ms)。 */
export const LAKE_FISH_END_DECAY_MS = 200;
/** 傾きは持ち上げより遅れて付いてくる(ms・余韻)。 */
export const LAKE_FISH_TILT_LAG_MS = 120;
/** 叩きつけの後の弾み(浮上の量 1→約0.4→1 を減衰つきで繰り返す)の長さ(ms)。 */
export const LAKE_FISH_BOUNCE_MS = 720;
/** 引っ張り合いの間の水の下の姿の濃さ(相手が見える・普段の潜行より濃い)。 */
export const LAKE_FISH_SWIM_ALPHA = 0.92;
/** 釣り上げ中のカメラ: 右の武器欄の幅ぶん(world px)も収める・潜る/引っ張り合いで写す主の絵の上端(近く狭く)。 */
export const LAKE_FISH_CAM_HUD_PX = 150; // 武器欄(画面で約70px)は引いた画角(約0.5倍)で world 約140px
export const LAKE_FISH_CAM_NEAR_TOP_PX = 110;
/** 潜る/引っ張り合いの間の寄り(既存の triggerZoom・振り上げの瞬間に戻る=一気に引く)。 */
export const LAKE_FISH_NEAR_ZOOM = { mag: 0.22, rampMs: 160, margin: 0.2 } as const; // mag=寄りの上限・margin=二人とも画面の左右この割合より内側に収める
/** 吊り上げた主から水が落ちる横の幅(world px・立ち絵の横幅ほど)。 */
export const LAKE_FISH_DRIP_W = 320;
/** 叩きつけの大きい白(しぶき・水柱)を遅らせる長さ(ms)=叩いた瞬間の主のシルエットを先に見せる。 */
export const LAKE_FISH_SLAM_FX_DELAY_MS = 60;
/** 弾みの後、釣り上げのカメラの枠から通常の枠へ戻す長さ(ms)。 */
export const LAKE_FISH_CAM_RELEASE_MS = 450;
/** 掛かった瞬間の止め(ms)。 */
export const LAKE_FISH_HOOK_HITSTOP_MS = 60;
/** 振り上げの時、手元(鞭の根元)を頭上へ上げる高さ(world px)。 */
export const LAKE_FISH_HAND_UP_PX = 30;
/** 吊り上げの上向きの傾き(rad・正=頭が上)と、叩きつけで頭から落ちる傾き。 */
export const LAKE_FISH_TILT_UP = 0.45;
export const LAKE_FISH_TILT_DOWN = -0.32;
/** 吊り上げ中・落ちる間に使う立ち絵のコマ(0始まり・頭を前へ突き出した技の絵)。 */
export const LAKE_FISH_FRAME_HOIST = 10;
export const LAKE_FISH_FRAME_FALL = 9;
/** 叩きつけのカメラ(既存の triggerZoom/triggerHitstop/揺れだけ)。 */
export const LAKE_FISH_SLAM_ZOOM = { mag: 0.1, ms: 460, holdMs: 90 } as const;
export const LAKE_FISH_SLAM_HITSTOP_MS = 110;
export const LAKE_FISH_SLAM_SHAKE = { ms: 420, mag: 14 } as const;
/** 引っ張り合いの小さな飛沫の間隔(ms)。 */
export const LAKE_FISH_TUG_FX_MS = 70;

const clamp01 = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t);
const outCubic = (t: number): number => 1 - (1 - clamp01(t)) ** 3;
const inQuad = (t: number): number => clamp01(t) ** 2;
const inOutCubic = (t: number): number => { const x = clamp01(t); return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2; };
const outQuart = (t: number): number => 1 - (1 - clamp01(t)) ** 4;
const inCubic = (t: number): number => clamp01(t) ** 3;
const outBack = (t: number): number => { const x = clamp01(t), c = 1.6; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };
const HOIST_AT = LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS;
const FALL_AT = HOIST_AT + LAKE_FISH_HOIST_MS + LAKE_FISH_HANG_MS;

export type LakeFishStage = 'dive' | 'tug' | 'hoist' | 'hang' | 'fall' | 'done';
/** t=釣り上げの始まりからの経過(ms)。stage と、その段の中の進み u(0..1)。 */
export const lakeFishStageAt = (t: number): { stage: LakeFishStage; u: number } => {
  let r = Math.max(0, t);
  if (r < LAKE_FISH_DIVE_MS) return { stage: 'dive', u: r / LAKE_FISH_DIVE_MS };
  r -= LAKE_FISH_DIVE_MS;
  if (r < LAKE_FISH_TUG_MS) return { stage: 'tug', u: r / LAKE_FISH_TUG_MS };
  r -= LAKE_FISH_TUG_MS;
  if (r < LAKE_FISH_HOIST_MS) return { stage: 'hoist', u: r / LAKE_FISH_HOIST_MS };
  r -= LAKE_FISH_HOIST_MS;
  if (r < LAKE_FISH_HANG_MS) return { stage: 'hang', u: r / LAKE_FISH_HANG_MS };
  r -= LAKE_FISH_HANG_MS;
  if (r < LAKE_FISH_FALL_MS) return { stage: 'fall', u: r / LAKE_FISH_FALL_MS };
  return { stage: 'done', u: 1 };
};

/**
 * 主の持ち上げ(描画だけ・px・上=正)。プレイヤーの振り上げより遅れて、より急な曲線で水を割って飛び出し(減速)、
 * 頂点では止め切らずに少し揺れ(振り子)、加速して落ちる。
 */
export const lakeFishLiftPx = (t: number): number => {
  const { stage, u } = lakeFishStageAt(t);
  if (stage === 'hoist') return LAKE_FISH_LIFT_PX * outQuart(u);
  if (stage === 'hang') return LAKE_FISH_LIFT_PX * (1 - 0.03 * Math.sin(Math.PI * u));
  if (stage === 'fall') return LAKE_FISH_LIFT_PX * (1 - inCubic(u));
  return 0;
};

/** 水上に出ている量(0..1)。潜る=吸い込まれる(ease-in)・引っ張り合い=水の下・振り上げ=最初の35%で一気に水面を割る。 */
export const lakeFishSurf = (t: number, from = 1): number => {
  const { stage, u } = lakeFishStageAt(t);
  if (stage === 'dive') return from * (1 - inQuad(u));
  if (stage === 'tug') return 0;
  if (stage === 'hoist') return outQuart(u / 0.3);
  return 1;
};
/** 叩きつけの後の浮上の量(弾み)。tAfter=叩きつけからの経過(ms)。1→約0.4→1→約0.75→1(減衰)。 */
export const lakeFishSlamSurf = (tAfter: number): number => {
  if (!(tAfter > 0) || tAfter >= LAKE_FISH_BOUNCE_MS) return 1;
  const fade = 1 - inQuad(tAfter / LAKE_FISH_BOUNCE_MS); // 終わりで1へ寄せ切る
  // 減衰つきの (1-cos) 型=沈み切りも浮き切りも頂点が滑らか(折れない)。
  return 1 - 0.9 * Math.exp(-tAfter / 300) * 0.5 * (1 - Math.cos((2 * Math.PI * tAfter) / 240)) * fade;
};

/**
 * 傾き(rad・正=頭が上)。吊り上げで頭が上がり(持ち上げより LAKE_FISH_TILT_LAG_MS 遅れて・少し行き過ぎる)、
 * 頂点の前後は振り子のように揺れ、落ちる間に頭から水へ。
 */
export const lakeFishTilt = (t: number, from = 0): number => {
  const { stage, u } = lakeFishStageAt(t);
  if (stage === 'dive') return from * (1 - outCubic(u));
  if (stage === 'tug') return 0;
  const tl = t - HOIST_AT - LAKE_FISH_TILT_LAG_MS; // 遅れた時計
  const swing = tl > 0 ? 0.1 * Math.sin((2 * Math.PI * tl) / 320) * Math.exp(-tl / 380) : 0; // 振り子の揺れ(減衰)
  const upK = outBack(tl / LAKE_FISH_HOIST_MS);
  const tf = t - FALL_AT - LAKE_FISH_TILT_LAG_MS * 0.5;
  const downK = tf > 0 ? inOutCubic(tf / LAKE_FISH_FALL_MS) : 0;
  return LAKE_FISH_TILT_UP * upK * (1 - downK) + LAKE_FISH_TILT_DOWN * downK + swing * (1 - downK);
};

/** 立ち絵のコマ(null=いつもの選び方)。 */
export const lakeFishFrame = (t: number): number | null => {
  const { stage } = lakeFishStageAt(t);
  if (stage === 'hoist' || stage === 'hang') return LAKE_FISH_FRAME_HOIST;
  if (stage === 'fall' || stage === 'done') return LAKE_FISH_FRAME_FALL;
  return null;
};

/**
 * 引っ張り合いの水面の一点(泳ぐ影)の暴れ(world px)。出だしと終わりは0へ寄せる(振り上げへ位置が飛ばない=慣性)。
 * 2つの揺れを重ねる(機械的な等間隔にしない)。
 */
export const lakeFishThrash = (t: number): { x: number; y: number } => {
  const { stage, u } = lakeFishStageAt(t);
  if (stage !== 'tug') return { x: 0, y: 0 };
  // 出だしは0から寄せ、終わりに向けて振れ幅を増やす(凪を作らない。振り上げの起点は最後の暴れの位置=制御が引き継ぐ)。
  const env = inOutCubic(Math.min(1, u / 0.16)) * (0.55 + 0.45 * u);
  const s = (u * LAKE_FISH_TUG_MS) / 1000;
  const x = LAKE_FISH_THRASH_PX * env * (0.68 * Math.sin(2 * Math.PI * 2.3 * s) + 0.32 * Math.sin(2 * Math.PI * 5.1 * s + 1.1));
  const y = LAKE_FISH_THRASH_PX * LAKE_FISH_THRASH_Y_K * env * Math.sin(2 * Math.PI * 3.4 * s + 0.6);
  return { x, y };
};

/** 鞭(釣り糸)の張り(0=緩む・1=張る)。引っ張り合いで張る/緩むを繰り返し、振り上げ以降は張り切る。 */
export const lakeFishTension = (t: number): number => {
  const { stage, u } = lakeFishStageAt(t);
  if (stage === 'dive') return 0.25 + 0.55 * outCubic(u);
  if (stage === 'tug') {
    const s = (u * LAKE_FISH_TUG_MS) / 1000;
    return clamp01(0.55 + 0.5 * Math.sin(2 * Math.PI * 1.7 * s + 0.4) + 0.12 * Math.sin(2 * Math.PI * 4.3 * s));
  }
  return 1;
};
/** 線のたわみ(rad・whipTetherShape の bow)=緩むほど大きい。張り切った時は細かく震える。 */
export const lakeFishBow = (t: number): number => {
  const k = lakeFishTension(t);
  return 0.03 + 0.42 * (1 - k) + (k > 0.9 ? 0.018 * Math.sin(t * 0.11) : 0);
};
/** 水の下の姿の回り(rad): 暴れる向きへ体を倒す(暴れの速さから・上限つき)。 */
export const lakeFishSwimRot = (t: number): number => {
  const v = (lakeFishThrash(t + 8).x - lakeFishThrash(t - 8).x) / 16; // px/ms
  return Math.max(-0.35, Math.min(0.35, v * 0.3));
};

export type LakeFishPlayerPosture = 'ready' | 'swing' | null;
/**
 * プレイヤーの絵のずれ(dx=主の方を正とした前へ・dy=下へ)・手元を頭上へ上げる量(raise 0..1)・体の絵(既存の鞭の振りのコマ:
 * ready=構え/振り下ろしのしゃがみ・swing=頭上)。描画だけ・位置は動かさない。
 * 引っ張り合い=張った時に前へ引かれて沈み、緩むと踏ん張って少し後ろ。終わりの LAKE_FISH_ANTIC_MS は後ろへ沈む予備動作。
 * 振り上げ・振り下ろしは主より LAKE_FISH_PLAYER_LEAD_MS 先に動く。終わった後は LAKE_FISH_END_DECAY_MS で元へ戻る。
 */
export const lakeFishPlayerPose = (t: number): { dx: number; dy: number; raise: number; pose: LakeFishPlayerPosture } => {
  const P = LAKE_FISH_PULL_PX, PY = LAKE_FISH_PULL_Y_PX;
  const raiseAt = HOIST_AT - LAKE_FISH_PLAYER_LEAD_MS;
  const anticAt = raiseAt - LAKE_FISH_ANTIC_MS;
  const downAt = FALL_AT - LAKE_FISH_PLAYER_LEAD_MS;
  const tug = (tt: number): { dx: number; dy: number } => {
    const k = lakeFishTension(tt);
    return { dx: P * k * k - P * 0.35 * (1 - k), dy: PY * k * k };
  };
  if (t < 0) return { dx: 0, dy: 0, raise: 0, pose: null };
  if (t < LAKE_FISH_DIVE_MS) { const q = outCubic(t / LAKE_FISH_DIVE_MS); const a = tug(LAKE_FISH_DIVE_MS); return { dx: a.dx * q, dy: a.dy * q, raise: 0, pose: 'ready' }; }
  if (t < anticAt) { const a = tug(t); return { dx: a.dx, dy: a.dy, raise: 0, pose: 'ready' }; }
  if (t < raiseAt) {
    const a = tug(anticAt), q = inOutCubic((t - anticAt) / LAKE_FISH_ANTIC_MS);
    return { dx: a.dx + (-1.2 * P - a.dx) * q, dy: a.dy + (PY * 1.4 - a.dy) * q, raise: 0, pose: 'ready' };
  }
  if (t < downAt) {
    const q = outCubic((t - raiseAt) / LAKE_FISH_HOIST_MS);
    return { dx: -1.2 * P + 0.3 * P * q, dy: PY * 1.4 * (1 - q), raise: q, pose: 'swing' };
  }
  const endAt = downAt + LAKE_FISH_FALL_MS;
  if (t < endAt) {
    const q = inQuad((t - downAt) / LAKE_FISH_FALL_MS);
    return { dx: -0.9 * P + 1.6 * P * q, dy: PY * q, raise: 1 - q, pose: 'ready' };
  }
  if (t < LAKE_FISH_TOTAL_MS) return { dx: 0.7 * P, dy: PY, raise: 0, pose: 'ready' };
  const q = (t - LAKE_FISH_TOTAL_MS) / LAKE_FISH_END_DECAY_MS;
  if (q >= 1) return { dx: 0, dy: 0, raise: 0, pose: null };
  const k = 1 - outCubic(q);
  return { dx: 0.7 * P * k, dy: PY * k, raise: 0, pose: 'ready' };
};

/** 叩きつけのダメージ。 */
export const lakeFishSlamDamage = (maxHealth: number): number => Math.max(0, maxHealth) * LAKE_FISH_SLAM_HP_RATIO;

/**
 * 釣り上げを始めてよいか: 主の本体が水上(浮上・気絶など)・釣り上げの最中ではない・この気絶でまだ釣っていない(1回の気絶につき1回)。
 * key=気絶を見分ける値(鞭が入った時の紫の終わりの時刻)。
 */
export const lakeFishCanStart = (bodyExposed: boolean, fishing: boolean, lastKey: number | null, key: number): boolean =>
  bodyExposed && !fishing && lastKey !== key;

// ---- 受け口(store の鞭の当たり → 制御) ----
let pendingFish: { id: string; key: number } | null = null;
/** プレイヤーの鞭が紫の主の本体に入った(performWhipStrike が呼ぶ)。 */
export const noteLakeLordFishHook = (id: string, key: number): void => { pendingFish = { id, key }; };
/** 制御が毎フレーム取り出す(取ったら空にする)。 */
export const takeLakeLordFishHook = (): { id: string; key: number } | null => { const p = pendingFish; pendingFish = null; return p; };

// ---- ハリケーンの引き出し(§9-2) ----
/** 潜っている主の本体(泳ぐ影)がハリケーンの吸引の範囲に入ったか。 */
export const lakeHurricaneCatches = (
  submerged: boolean, body: { x: number; y: number }, h: { rootX: number; rootY: number; radius: number; endsAt: number } | null, nowMs: number,
): boolean => !!h && submerged && nowMs < h.endsAt && (body.x - h.rootX) ** 2 + (body.y - h.rootY) ** 2 <= h.radius * h.radius;

/**
 * 潜る/引っ張り合いの寄りの量(既存の triggerZoom の mag)。寄る先=プレイヤーと刺さった一点の中点。
 * 画面の寄せ(pixiScene: 拡大は画面中央基準・寄り先を中央へ寄せる並進は (1-1/z)×画面半分まで)と同じ式で、
 * 二人の画面 x(寄る前)が寄った後も左右 margin の内側に収まる一番大きい mag を返す(上限 maxMag・収まらなければ 0)。
 */
export const lakeFishNearZoomMag = (screenW: number, playerSx: number, hookSx: number, maxMag = LAKE_FISH_NEAR_ZOOM.mag, margin = LAKE_FISH_NEAR_ZOOM.margin): number => {
  const c = screenW / 2, t = (playerSx + hookSx) / 2;
  const lo = screenW * margin, hi = screenW * (1 - margin);
  for (let m = maxMag; m > 0.0001; m -= 0.01) {
    const z = 1 + m, lim = (1 - 1 / z) * c;
    const pan = Math.max(-lim, Math.min(lim, c - (c + (t - c) * z)));
    const f = (x: number): number => c + (x - c) * z + pan;
    const a = f(playerSx), b = f(hookSx);
    if (a >= lo && a <= hi && b >= lo && b <= hi) return m;
  }
  return 0;
};

// ---- 引っ張り合いで竿(張った鞭)が左右へ振られる(社長指示2026-12-05「少し左右に竿を振られる演出」) ----
/** 竿の中ほどが横へ持っていかれる最大(px)。 */
export const LAKE_FISH_ROD_SWAY_MAX_PX = 34; // 設計チャット: 26 では張りのたわみに紛れて差が中程度=「動きは大きく」で 34
/** 刺さった一点の横の振れ(px)→竿の振れ(px)の掛け。 */
export const LAKE_FISH_ROD_SWAY_K = 0.7;
/** 持っていかれる遅れ(ms)と、踏ん張って戻す遅さ(戻りの時定数 ms)。 */
export const LAKE_FISH_ROD_ATTACK_MS = 30;
export const LAKE_FISH_ROD_RELEASE_MS = 180;
/**
 * 竿の振れ(world px のベクトル)。主(刺さった一点)が走った側へ引かれる: 一点の振れを少し遅れて追い(急に持っていかれる)、
 * 反対へ走り出しても前の側の引きは時定数 LAKE_FISH_ROD_RELEASE_MS でゆっくり抜ける(左右それぞれの「減衰つきの最大」を足す)。
 * 状態を持たない純関数=どのフレームから読んでも同じ。引っ張り合いの間だけ(振り上げの直前で戻し切る)。
 */
export const lakeFishRodSway = (t: number): { x: number; y: number } => {
  const { stage, u } = lakeFishStageAt(t);
  if (stage !== 'tug') return { x: 0, y: 0 };
  const peak = (axis: 'x' | 'y'): number => {
    let pos = 0, neg = 0;
    for (let tau = 0; tau <= LAKE_FISH_ROD_RELEASE_MS * 3; tau += 10) {
      const d = lakeFishThrash(t - LAKE_FISH_ROD_ATTACK_MS - tau)[axis] * Math.exp(-tau / LAKE_FISH_ROD_RELEASE_MS);
      if (d > pos) pos = d; else if (d < neg) neg = d;
    }
    return pos + neg;
  };
  const env = inOutCubic(Math.min(1, (1 - u) / 0.1)); // 振り上げの直前で戻し切る(振り上げ以降は今のまま)
  let x = peak('x') * LAKE_FISH_ROD_SWAY_K * env, y = peak('y') * LAKE_FISH_ROD_SWAY_K * env;
  const m = Math.hypot(x, y);
  if (m > LAKE_FISH_ROD_SWAY_MAX_PX) { x *= LAKE_FISH_ROD_SWAY_MAX_PX / m; y *= LAKE_FISH_ROD_SWAY_MAX_PX / m; }
  return { x, y };
};
/** 竿の曲がりの形 f(x)(x=手元0〜先1・手元から中ほどが大きく・両端0)。最大1へ正規化。 */
const rodBend = (x: number): number => Math.sin(Math.PI * x) * (1 - x) ** 0.6;
const ROD_BEND_MAX = (() => { let m = 0; for (let i = 0; i <= 200; i++) m = Math.max(m, rodBend(i / 200)); return m; })();
/**
 * 線の各区間の向き(rad・whipTetherShape の angles)に、横へ swayPx 持っていかれる曲がりを足す。両端は軸の上のまま(先は刺さった一点・手元は手)。
 * swayPx の符号=線の局所の y の向き(描画の drawWhipTetherLine の局所座標)。len=線の長さ(px)。
 */
export const lakeFishRodAngles = (angles: readonly number[], swayPx: number, len: number): number[] => {
  const n = angles.length;
  if (!(len > 1) || n === 0 || swayPx === 0) return [...angles];
  return angles.map((a, i) => {
    const x0 = i / n, x1 = (i + 1) / n;
    const slope = ((rodBend(x1) - rodBend(x0)) / ROD_BEND_MAX) * swayPx / (len / n);
    return a + Math.atan(slope);
  });
};
