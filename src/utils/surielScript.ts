// PACING_PUZZLE.md §6.28-18 バッチM62: スリィエル(stage-6 ゲート2)の技選択=純関数。
// レンダラ非依存・store非依存(angelBossTick.ts からのみ import される。giantScript.tsと同じ流儀)。
// 数値の根拠は PACING_PUZZLE.md §6.28-18 を参照。
// 注意: §6.28-18の技表には「帯」列が無い(ジャイアント/ウリと違い距離での出し分けを明示していない)。
// 「近接拒否」(②)「環が離れている間だけ使う」(③)という備考だけが根拠なので、それぞれを既存語彙
// (密着帯=140px・§6.26-6のGIANT_RANGE.MELEE_MAXと同値)で具体化した(★未決事項に記録)。
import { bossZoneForDistance, pickWeightedMove, type BossMoveWeights } from './bossScript';
import { newMovePreRoll, NEW_MOVE_HISTORY_NONE, type NewMoveHistory } from './newMovePreRoll';

export type SurielMove = 'ringshot' | 'ringspin' | 'sweep' | 'gaze' | 'quadring';

export const SURIEL_RINGSPIN_RANGE = 140; // 「近接拒否」=密着帯(流用元は旧GIANT_RANGE.MELEE_MAX=140。城ボス側はBOSS_RANGE_REWORK.mdで120へ再設計されたが、この値は当時の裁定どおり140のまま=仕様不変)
export const SURIEL_PHASE_HP_THRESHOLD = 0.5; // §6.28-18: フェーズ2 = HP50%
export const SURIEL_COMBO_CHANCE = 0.7;   // ①環の射出→③本体の薙ぎ

// phase2で環が2本になる(§6.28-18)。技構成・確率は変えない=数だけ増える。
export const surielRingCount = (phase: 1 | 2): number => phase === 2 ? 2 : 1;

export const surielMoveEligible = (move: SurielMove, distance: number, ringDeployed: boolean, quadReady = false): boolean => {
  switch (move) {
    case 'quadring': return quadReady; // 四重の金環: 全帯・HP100%から。専用CD(surielQuadReadyAt)明けだけ
    case 'ringshot': return true; // 既定技(常時選べる)
    case 'ringspin': return distance <= SURIEL_RINGSPIN_RANGE; // 近接拒否
    case 'sweep':     return ringDeployed; // 環が離れている間だけ使う
    case 'gaze':      return true; // 小技(全帯)
    default: return false;
  }
};

export const SURIEL_MOVE_WEIGHTS: BossMoveWeights<SurielMove> = {
  // 環の射出は中遠距離、本体薙ぎは環が離れた近中距離、回転は密着拒否という役割を固定する。
  ringshot: { melee: 10, near: 30, mid: 50, far: 55 },
  ringspin: { melee: 55, near: 20, mid: 0, far: 0 },
  sweep:    { melee: 15, near: 35, mid: 35, far: 20 },
  gaze:     { melee: 20, near: 15, mid: 15, far: 25 },
  // 四重の金環(社長指示2026-11-30「スリィエル新技」): 全帯で選べる大技。重みは既存技と同程度
  // (各帯の既存の重みの中くらい)。出過ぎは専用CD(SURIEL_QUADRING_CD_MS)が止める。
  quadring: { melee: 25, near: 25, mid: 25, far: 25 },
};

/** 四重の金環の専用CD(技の開始から次に選べるまで・社長指示「CDは15秒」→2026-11-30「ちゃんとバラして」で11秒)。 */
export const SURIEL_QUADRING_CD_MS = 11000; // 15→11秒(社長指示2026-11-30「ちゃんとバラして」)

const ALL_MOVES: SurielMove[] = ['ringshot', 'ringspin', 'sweep', 'gaze', 'quadring'];

/**
 * ★四重の金環は重みの山に混ぜず、出せる時は先に振る(newMovePreRoll・社長指示2026-11-30「ちゃんとバラして」)。
 * 外れたら金環を抜いた4技で今までどおり引く。
 */
export const pickSurielMove = (
  distance: number,
  ringDeployed: boolean,
  rand: () => number = Math.random,
  quadReady = false,
  history: NewMoveHistory = NEW_MOVE_HISTORY_NONE,
): SurielMove | null => {
  const quadOk = surielMoveEligible('quadring', distance, ringDeployed, quadReady)
    && SURIEL_MOVE_WEIGHTS.quadring[bossZoneForDistance(distance)] > 0;
  if (newMovePreRoll({ ready: quadOk, ...history, rand })) return 'quadring';
  return pickWeightedMove(
    ALL_MOVES,
    m => SURIEL_MOVE_WEIGHTS[m][bossZoneForDistance(distance)],
    {
      ringshot: true,
      ringspin: surielMoveEligible('ringspin', distance, ringDeployed),
      sweep: surielMoveEligible('sweep', distance, ringDeployed),
      gaze: true,
      quadring: false,
    },
    rand,
  ) ?? (quadOk ? 'quadring' : null);
};

// §6.28-18 連携: ①環の射出→③本体の薙ぎ(70%)。射出直後は環が必ず離れているため、通常の
// surielMoveEligible('sweep', ..., ringDeployed=true) がそのまま満たされる(rafi/uriと違い
// 追撃側の間合いゲートを別扱いする必要が無い)。
export const pickSurielCombo = (
  justFinished: SurielMove,
  rand: () => number = Math.random,
): SurielMove | null => {
  if (justFinished !== 'ringshot') return null;
  return rand() < SURIEL_COMBO_CHANCE ? 'sweep' : null;
};

// =================================================================================================
// 環の射出 Phase2: 2本目の環は1本目より遅れて動く(社長指示2026-11-30「2本目を0.5秒タイミングずらして出現させて」)
// =================================================================================================
/** 2本目の環の遅れ(展開・ビームの溜め・判定の全部をこの分だけ後ろへずらす)。 */
export const SURIEL_RING2_DELAY_MS = 500;

/** 環の射出の1本ぶんの時刻表(技の開始 t0 からの絶対時刻)。 */
export interface SurielRingshotTimes {
  /** 環が展開先へ動き始める。 */
  moveStart: number;
  /** ビームの溜め(赤い予告)が始まる=環が展開先に着く。 */
  beamWindupStart: number;
  /** 判定が始まる=予告が消え切る。 */
  activeStart: number;
  /** 判定が終わる。 */
  activeEnd: number;
}

/** 1本目は delayMs=0、2本目は SURIEL_RING2_DELAY_MS。判定(angelBossTick)と予告(pixiScene)がこの1本を読む。 */
export const surielRingshotTimes = (
  t0: number, moveMs: number, beamWindupMs: number, activeMs: number, delayMs = 0,
): SurielRingshotTimes => {
  const moveStart = t0 + delayMs;
  const beamWindupStart = moveStart + moveMs;
  const activeStart = beamWindupStart + beamWindupMs;
  return { moveStart, beamWindupStart, activeStart, activeEnd: activeStart + activeMs };
};

// =================================================================================================
// 四重の金環(suriel-quadring・社長指示2026-11-30)
// 「自分を中心に高速一回転の金環→一番サークル縁を高速一周の金環→自分の少し間開けたところを一周→
//  そのもう少し先を一周 の高速で4回転金環攻撃 反撃可能」
// =================================================================================================
export const SURIEL_QUADRING_LAPS = 4;

/** 1周ぶんの判定の形。inner=0 は円(1周目=回転斬と同じ形)、それ以外は輪の帯。 */
export interface SurielQuadLap {
  cx: number; cy: number;
  /** 環が通る半径(絵の環の中心が乗る円)。 */
  radius: number;
  /** 判定の内側の縁(0=中まで塗った円)。 */
  inner: number;
  /** 判定の外側の縁。 */
  outer: number;
}

/**
 * 4周の中心と半径を、技の開始時のスリィエルとサークルの位置から決める(純関数)。
 * 1周目: スリィエル中心・回転斬の半径の円(判定は回転斬と同じ=中まで)。
 * 2周目: サークル中心・サークルの内側の縁に沿う帯(帯の外縁=サークルの縁)。
 * 3周目・4周目: スリィエル中心の帯。帯の外縁がサークルからはみ出さない最大の半径(limit)と
 *   1周目の半径の間を3等分し、内側寄り(1/3)を3周目、外側(2/3)を4周目にする。
 *   スリィエルが縁に寄っていて limit が1周目より小さい時は、収まることを優先して
 *   limit の 1/2・1 を使う(1周目の円の内側を通る=半径の大小 3<4 とはみ出さない、は守る)。
 */
export const surielQuadLaps = (
  bossX: number, bossY: number, arenaX: number, arenaY: number,
  arenaRadius: number, spinRadius: number, halfWidth: number,
): SurielQuadLap[] => {
  const hw = Math.max(1, halfWidth);
  const band = (cx: number, cy: number, r: number): SurielQuadLap =>
    ({ cx, cy, radius: r, inner: Math.max(0, r - hw), outer: r + hw });
  const d = Math.hypot(bossX - arenaX, bossY - arenaY);
  const limit = arenaRadius - d - hw; // 帯の外縁(r+hw)がサークルの縁を越えない最大の r
  let r3: number, r4: number;
  if (limit > spinRadius) {
    r3 = spinRadius + (limit - spinRadius) / 3;
    r4 = spinRadius + (limit - spinRadius) * 2 / 3;
  } else {
    const lim = Math.max(2, limit);
    r3 = lim / 2; r4 = lim;
  }
  return [
    { cx: bossX, cy: bossY, radius: spinRadius, inner: 0, outer: spinRadius },
    band(arenaX, arenaY, Math.max(hw, arenaRadius - hw)),
    band(bossX, bossY, r3),
    band(bossX, bossY, r4),
  ];
};

/** その周の帯全体(金環が通り得る道=予告の帯)に (x,y,半径r) の相手が触れているか。判定には使わない(判定は surielQuadRingHits=金環そのもの)。 */
export const surielQuadLapHits = (lap: SurielQuadLap, x: number, y: number, r: number): boolean => {
  const dd = Math.hypot(x - lap.cx, y - lap.cy);
  return dd <= lap.outer + r && (lap.inner <= 0 || dd >= lap.inner - r);
};

/** スリィエルの金環の絵の画面上の直径(px)。描画(pixiScene.syncSurielRing)もこれを読む。 */
export const SURIEL_RING_VIS_D = 54;
/** 四重の金環の周回中、金環の絵を大きく見せる倍率(描画も同じ値を読む)。 */
export const SURIEL_QUAD_RING_VIS_SCALE = 1.4;
/**
 * 四重の金環の当たり判定の半径=周回中の金環の絵の半径(社長指示2026-11-30「金環に当たり判定」)。
 * 描画の赤い縁取り(1類=判定に揃える絵)も同じ値を読む。
 */
export const SURIEL_QUAD_RING_HIT_R = SURIEL_RING_VIS_D * SURIEL_QUAD_RING_VIS_SCALE / 2;

/**
 * その周の赤い予告の輪(=金環が1周で通る道)。半径 radius ± SURIEL_QUAD_RING_HIT_R(判定=surielQuadRingHits と同じ定数)。
 * inner=0 は中まで塗った円(半径が当たりの半幅より小さい周)。
 * 自機の半径は足さない(ほかの技と同じ作法: 赤は技の形、判定は「赤に体が触れたら当たる」=中心が形+自機の半径の内側)。
 */
export const surielQuadLapTelegraphBand = (lap: SurielQuadLap): { inner: number; outer: number } => ({
  inner: Math.max(0, lap.radius - SURIEL_QUAD_RING_HIT_R),
  outer: lap.radius + SURIEL_QUAD_RING_HIT_R,
});

/**
 * 金環そのものに (x,y,半径r) の相手が触れているか。金環は1フレームに100px以上進むことがあるので、
 * 前のフレームの位置 (ax,ay) から今の位置 (bx,by) までを結んだカプセル(半径 SURIEL_QUAD_RING_HIT_R)で見る
 * (すり抜け防止)。1〜4周目とも同じ。
 */
export const surielQuadRingHits = (
  ax: number, ay: number, bx: number, by: number, x: number, y: number, r: number,
): boolean => {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
  return Math.hypot(x - (ax + dx * t), y - (ay + dy * t)) <= SURIEL_QUAD_RING_HIT_R + r;
};

/** 1周ぶんの時刻(溜めの開始=予告が出る / 判定の開始=予告が消え切る / 判定の終わり)。 */
export interface SurielQuadLapTimes { windupStart: number; hitStart: number; hitEnd: number }

/**
 * 4周の時刻表(技の開始 t0 から)。1周目の溜め=技の溜め(firstWindupMs)。2〜4周目の溜め=周の間(gapMs)。
 * 予告はその周の溜めの開始に出て、判定の開始に消え切る(赤い予告の掟②③・多段は段ごと)。
 */
export const surielQuadTimes = (
  t0: number, firstWindupMs: number, gapMs: number, lapMs: number,
): SurielQuadLapTimes[] => {
  const out: SurielQuadLapTimes[] = [];
  let t = t0;
  for (let i = 0; i < SURIEL_QUADRING_LAPS; i++) {
    const windupStart = t;
    const hitStart = windupStart + (i === 0 ? firstWindupMs : gapMs);
    const hitEnd = hitStart + lapMs;
    out.push({ windupStart, hitStart, hitEnd });
    t = hitEnd;
  }
  return out;
};

/** 周ごとの回る向き(+1=角度が増える向き)。周ごとに反転する(クリエイティブ監査2026-11-30)。 */
export const SURIEL_QUAD_DIRS: readonly number[] = [1, -1, 1, -1];

/**
 * 周の進み t(0..1)→ 1周のうち進んだ割合(0..1)。周をまたいで速度を持ち越す形(慣性の掟):
 * 1周目=止まった環が加速して回り出す(ease-in)/2・3周目=等速に近い/4周目=減速して止まる(ease-out)。
 * 判定の時刻(1周の長さ)は変えない=見た目の進み方だけ。
 */
export const surielQuadLapProgress = (lap: number, t01: number): number => {
  const t = Math.max(0, Math.min(1, t01));
  if (lap <= 0) return t * t;                       // ease-in(終わりの速さ=平均の2倍)
  if (lap >= SURIEL_QUADRING_LAPS - 1) return 1 - (1 - t) * (1 - t); // ease-out(始まりの速さ=平均の2倍)
  return 0.85 * t + 0.15 * t * t * (3 - 2 * t);    // 等速に近い(ほぼ一定・端だけわずかに緩む)
};
/** surielQuadLapProgress の t による微分(割合/1周)。 */
const surielQuadLapProgressRate = (lap: number, t01: number): number => {
  const t = Math.max(0, Math.min(1, t01));
  if (lap <= 0) return 2 * t;
  if (lap >= SURIEL_QUADRING_LAPS - 1) return 2 * (1 - t);
  return 0.85 + 0.15 * 6 * t * (1 - t);
};

/**
 * 各周の回り始めの角度。1周目=相手の方向(firstAng)。2周目以降=**前の周の終点に一番近い点**
 * (どの周も1周して始点へ戻るので、前の周の終点=前の周の始点)。
 */
export const surielQuadStartAngles = (laps: readonly SurielQuadLap[], firstAng: number): number[] => {
  const out: number[] = [firstAng];
  for (let k = 1; k < laps.length; k++) {
    const prev = laps[k - 1], cur = laps[k];
    const px = prev.cx + Math.cos(out[k - 1]) * prev.radius, py = prev.cy + Math.sin(out[k - 1]) * prev.radius;
    const dx = px - cur.cx, dy = py - cur.cy;
    out.push(Math.hypot(dx, dy) > 1e-6 ? Math.atan2(dy, dx) : out[k - 1]);
  }
  return out;
};

/** k周目の t(0..1)での環の角度。 */
export const surielQuadLapAngle = (lap: number, startAng: number, t01: number): number =>
  startAng + (SURIEL_QUAD_DIRS[lap] ?? 1) * Math.PI * 2 * surielQuadLapProgress(lap, t01);

/** k周目の t(0..1)での環の位置。 */
export const surielQuadLapPos = (l: SurielQuadLap, lap: number, startAng: number, t01: number): { x: number; y: number } => {
  const a = surielQuadLapAngle(lap, startAng, t01);
  return { x: l.cx + Math.cos(a) * l.radius, y: l.cy + Math.sin(a) * l.radius };
};

/** k周目の t での環の速度(px/ms)。 */
export const surielQuadLapVel = (
  l: SurielQuadLap, lap: number, startAng: number, t01: number, lapMs: number,
): { x: number; y: number } => {
  const a = surielQuadLapAngle(lap, startAng, t01);
  const w = (SURIEL_QUAD_DIRS[lap] ?? 1) * Math.PI * 2 * surielQuadLapProgressRate(lap, t01) / Math.max(1, lapMs); // rad/ms
  return { x: -Math.sin(a) * l.radius * w, y: Math.cos(a) * l.radius * w };
};

/**
 * 周の間(k周目の溜め・k>=1)の環の位置。前の周の終わりの速度を引き継ぎ、次の周の始まりの速度で入る
 * エルミート補間(慣性の掟: 周の切れ目で速度が飛ばない)。接線の長さは行き過ぎないよう2点間の距離程度に抑える。
 */
export const surielQuadGapPos = (
  laps: readonly SurielQuadLap[], startAngs: readonly number[], lap: number, s01: number, gapMs: number, lapMs: number,
): { x: number; y: number } => {
  const s = Math.max(0, Math.min(1, s01));
  const p0 = surielQuadLapPos(laps[lap - 1], lap - 1, startAngs[lap - 1], 1);
  const p1 = surielQuadLapPos(laps[lap], lap, startAngs[lap], 0);
  const v0 = surielQuadLapVel(laps[lap - 1], lap - 1, startAngs[lap - 1], 1, lapMs);
  const v1 = surielQuadLapVel(laps[lap], lap, startAngs[lap], 0, lapMs);
  const cap = Math.max(60, Math.hypot(p1.x - p0.x, p1.y - p0.y));
  const lim = (vx: number, vy: number): { x: number; y: number } => {
    const m0x = vx * gapMs, m0y = vy * gapMs; const m = Math.hypot(m0x, m0y);
    return m > cap ? { x: m0x / m * cap, y: m0y / m * cap } : { x: m0x, y: m0y };
  };
  const m0 = lim(v0.x, v0.y), m1 = lim(v1.x, v1.y);
  const s2 = s * s, s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
  return {
    x: h00 * p0.x + h10 * m0.x + h01 * p1.x + h11 * m1.x,
    y: h00 * p0.y + h10 * m0.y + h01 * p1.y + h11 * m1.y,
  };
};
