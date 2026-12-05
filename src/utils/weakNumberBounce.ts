// 弱点で当たったダメージの数字の「飛び出して跳ねる」動き(research/GUN_WEAKNESS.md §5-2・社長「数字の出方がFFみたいに飛び出して跳ねる感じ」)。
// ★純関数だけ(依存ゼロの葉)。描くのは pixi/pixiScene(drawDamageNumber)・数字を作るのは store の spawnDamageNumber(opts.weak)。
// 慣性の掟(CLAUDE.md MUST): 等速で動かさない。上へ勢いよく出て重力で減速→出た点を通り過ぎて少し下の床へ落ち、
// 反発で減衰しながら小さく跳ねて止まる。床に着くたびに潰れ、出だしは縦に伸びる。横は空気抵抗で減っていく(指数の減衰)。
// 消える間も止まったまま消さず、少しだけ浮きながら(動き出しと止まりに加減速)薄れる。

/** 上へ飛び出す初速(px/s)・重力(px/s²)・床での反発(速さの残る割合)など。 */
export const WEAK_NUMBER_BOUNCE = {
  /** 基準の初速。高さ ≒ launchVy²/(2·gravity) ≈ 58px。 */
  launchVy: 430,
  gravity: 1600,
  /** 床での反発。床(出た点より floorPx 下)から測って 約74px → 約18px → 約5px と跳ねる。 */
  restitution: 0.5,
  /** これより遅い跳ね返りは止まったとみなす(px/s)。 */
  restVy: 70,
  /** 床=出た点より何px下か(出た点を通り過ぎて落ちてから跳ねる)。 */
  floorPx: 16,
  /** 出る点を頭よりさらに上へ(px)。最初のコマが敵の絵に重ならないように。 */
  spawnLiftPx: 13,
  /** 横の減衰の速さ(1/s)。 */
  sideDrag: 5,
  /** 横の初速の幅(±px/s)。数字ごとに作る所で乱数を引く(最終の横ずれ=±sideVxMax/sideDrag ≈ ±35px)。 */
  sideVxMax: 175,
  /** 数字の寿命(ms・初速の倍率に比例して伸びる=速く高く出た数字も跳ね終わってから消える)。止まった後に読める間を残し、最後の fadeFrom 以降で消える。 */
  durationMs: 1400,
  /** 寿命の揺らぎ(±ms)。 */
  durationJitterMs: 80,
  /** 初速の揺らぎ(±割合)。 */
  launchJitter: 0.12,
  /** 大きい数字ほど初速を上げる上限(割合)。 */
  launchSizeBoost: 0.12,
  fadeFrom: 0.78,
  /** 消える間に上へ浮く量(px)。 */
  fadeLiftPx: 8,
  /** 着地の潰れ(横に伸びて縦に縮む量)と戻るまでの ms。 */
  squashAmt: 0.15,
  squashMs: 72,
  /** 飛び出しの縦の伸び(量)と戻るまでの ms。 */
  stretchAmt: 0.2,
  stretchMs: 110,
  /** 同じ敵に続けて出た数字を縦にずらす量(px)と、何段で一巡するか・何 ms 空いたら0段目へ戻すか。 */
  staggerPx: 10,
  staggerSteps: 4,
  staggerResetMs: 700,
} as const;

/** 大きさの幅(ダメージの大きさで 1.4〜1.8・会心は一段大きい)。 */
export const WEAK_NUMBER_SCALE_MIN = 1.4;
export const WEAK_NUMBER_SCALE_MAX = 1.8;
const WEAK_NUMBER_CRIT_SCALE_BONUS = 0.15;

/** ダメージの大きさ(0..1)。10 以下=0・1000 以上=1(対数)。 */
export const weakNumberSizeK = (value: number): number => {
  const v = Math.max(1, value);
  return Math.max(0, Math.min(1, (Math.log10(v) - 1) / 2));
};

/** ダメージの値と会心 → 数字の大きさ(1.4〜1.8)。 */
export const weakNumberScale = (value: number, crit = false): number => {
  const base = WEAK_NUMBER_SCALE_MIN + (WEAK_NUMBER_SCALE_MAX - WEAK_NUMBER_SCALE_MIN - WEAK_NUMBER_CRIT_SCALE_BONUS) * weakNumberSizeK(value);
  return Math.min(WEAK_NUMBER_SCALE_MAX, base + (crit ? WEAK_NUMBER_CRIT_SCALE_BONUS : 0));
};

/**
 * 1つの数字の揺らぎ(作る所で1回だけ引いて effect に載せる)。r1/r2/r3 は 0..1 の乱数。
 * launchMult=初速の倍率(大きい数字ほど速い×±揺らぎ)・durationMs=寿命・sideVx=横の初速。
 */
export const weakNumberJitter = (
  value: number, r1: number, r2: number, r3: number,
): { launchMult: number; durationMs: number; sideVx: number } => {
  const B = WEAK_NUMBER_BOUNCE;
  const launchMult = (1 + B.launchSizeBoost * weakNumberSizeK(value)) * (1 + (r1 * 2 - 1) * B.launchJitter);
  return {
    launchMult,
    durationMs: Math.round((B.durationMs + (r2 * 2 - 1) * B.durationJitterMs) * launchMult),
    sideVx: (r3 * 2 - 1) * B.sideVxMax,
  };
};

/** 同じ敵に続けて出た n 番目(0〜)の数字の縦のずれ(px・上が負)。一巡したら0へ戻る。 */
export const weakNumberStaggerY = (n: number): number => {
  const { staggerPx, staggerSteps } = WEAK_NUMBER_BOUNCE;
  const k = ((Math.floor(n) % staggerSteps) + staggerSteps) % staggerSteps;
  return k === 0 ? 0 : -k * staggerPx;
};

interface BounceState {
  dy: number;
  /** 最後に床へ着いてからの ms(まだ1度も着いていない=null)。 */
  sinceContactMs: number | null;
  /** 最後に床へ着いた時の速さ ÷ 最初の着地の速さ(潰れの強さ)。 */
  contactStrength: number;
}

const bounceState = (ms: number, launchMult: number): BounceState => {
  const { launchVy, gravity, restitution, restVy, floorPx } = WEAK_NUMBER_BOUNCE;
  let t = Math.max(0, ms) / 1000;
  const v0 = launchVy * Math.max(0.1, launchMult);
  // 最初の弧: 出た点(dy=0)から上へ出て、床(dy=floorPx)まで落ちる。
  const vImpact = Math.sqrt(v0 * v0 + 2 * gravity * floorPx);
  const t0 = (v0 + vImpact) / gravity;
  if (t < t0) return { dy: -(v0 * t - 0.5 * gravity * t * t), sinceContactMs: null, contactStrength: 0 };
  t -= t0;
  // 以降は床から跳ねる弧(1回の長さ=2v/g)。
  let v = vImpact * restitution;
  let strength = 1;
  for (let i = 0; i < 8 && v >= restVy; i++) {
    const arc = (2 * v) / gravity;
    if (t < arc) return { dy: floorPx - (v * t - 0.5 * gravity * t * t), sinceContactMs: t * 1000, contactStrength: strength };
    t -= arc;
    strength = v / vImpact;
    v *= restitution;
  }
  return { dy: floorPx, sinceContactMs: t * 1000, contactStrength: strength };
};

/**
 * 出てからの経過 ms → 出た点からのずれ(dx 右が正・dy 下が正=上は負)。床は出た点より floorPx 下。
 * 跳ね返るたびに速さが restitution 倍になり、restVy を下回ったら床で止まる。launchMult=初速の倍率(数字ごとの揺らぎ)。
 */
export const weakNumberBounceOffset = (ms: number, sideVx = 0, launchMult = 1): { dx: number; dy: number } => {
  const { sideDrag } = WEAK_NUMBER_BOUNCE;
  const t = Math.max(0, ms) / 1000;
  const dx = (sideVx / sideDrag) * (1 - Math.exp(-sideDrag * t));
  return { dx, dy: bounceState(ms, launchMult).dy };
};

/**
 * 出てからの経過 ms → 絵の伸び縮み(sx 横・sy 縦の倍率)。出だしは縦に伸び、床に着くたびに横へ潰れて戻る
 * (戻りは減速=二乗の ease。潰れの強さは着いた時の速さに比例=小さい跳ねほど小さく潰れる)。
 */
export const weakNumberBounceSquash = (ms: number, launchMult = 1): { sx: number; sy: number } => {
  const B = WEAK_NUMBER_BOUNCE;
  const st = bounceState(ms, launchMult);
  let sx = 1, sy = 1;
  // 出だしの縦の伸び(上へ出る勢いで伸び、減速しながら戻る)。
  const ks = Math.max(0, 1 - Math.max(0, ms) / B.stretchMs);
  if (ks > 0) { sy *= 1 + B.stretchAmt * ks * ks; sx *= 1 - B.stretchAmt * 0.4 * ks * ks; }
  if (st.sinceContactMs !== null && st.sinceContactMs < B.squashMs) {
    const k = 1 - st.sinceContactMs / B.squashMs;
    const a = B.squashAmt * st.contactStrength * k * k;
    sx *= 1 + a; sy *= 1 - a;
  }
  return { sx, sy };
};

/** 何回跳ねるか(最初の飛び出しを除く・床で止まるまで)。テストと説明用。 */
export const weakNumberBounceCount = (launchMult = 1): number => {
  const { launchVy, gravity, restitution, restVy, floorPx } = WEAK_NUMBER_BOUNCE;
  const v0 = launchVy * launchMult;
  let n = 0;
  for (let v = Math.sqrt(v0 * v0 + 2 * gravity * floorPx) * restitution; v >= restVy && n < 8; v *= restitution) n++;
  return n;
};

/** 経過の割合 t(0..1)→ 不透明度。止まって読める間は満のまま、最後だけ減速しながら消える。 */
export const weakNumberAlpha = (t: number): number => {
  const f = WEAK_NUMBER_BOUNCE.fadeFrom;
  if (t <= f) return 1;
  const k = Math.min(1, (t - f) / (1 - f));
  return Math.max(0, 1 - k * k);
};

/**
 * 経過の割合 t(0..1)→ 消える間に上へ浮く量(px・上が負)。動き出しと止まりの速さは0
 * (f(k)=1-(1-k)³(1+3k)=前寄りに速くなって減速)。
 */
export const weakNumberFadeLift = (t: number): number => {
  const f = WEAK_NUMBER_BOUNCE.fadeFrom;
  if (t <= f) return 0;
  const k = Math.min(1, (t - f) / (1 - f));
  const e = 1 - (1 - k) ** 3 * (1 + 3 * k);
  return -WEAK_NUMBER_BOUNCE.fadeLiftPx * e;
};
