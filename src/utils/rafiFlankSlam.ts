// ★ラフィの挟み斬り(rf-flank)の切り裂きを「帯めがけて振り上げ、叩きつける」絵にする(社長指示2026-12-01
// 「ラフィのその斬撃、帯目掛けて叩きつける 砂埃舞う 技にヴィジュアルを変えて」)。
// **絵だけの値**。判定(帯の形・当たる時刻)・予告・溜めの長さは angelBossTick / rafiScript が持ち、ここは読むだけ。
// 骨の刃は別スプライト(rafi-blade)。角度は「帯の向き」からのずれ(rad)で返す。伸び縮み(スケール)は使わない。
//
// 時刻の約束: **刃が帯に着くのは溜め(sweep-windup)の終わり=当たる瞬間ちょうど**。振り下ろしは溜めの末尾に収め、
// 当たり(州が sweep へ移る瞬間)・音・揺れ・砂埃・地割れ・体の沈みは全部その同じ瞬間から始まる。
// 溜めの末尾は固定の ms で切る(振り下ろし DOWN_MS・その前の止め HOLD_MS)=溜めの長さ(700/1000)によらず同じ速さで落ちる。
// 体のコマも同じ ms で切る(enemySheets の rafiSlamWindupRow)。

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth = (v: number): number => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const easeOut2 = (v: number): number => { const t = clamp01(v); return 1 - (1 - t) * (1 - t); };
const DEG = Math.PI / 180;
/** 角度を (-π, π] へ。 */
const normAng = (a: number): number => {
  let x = a % (2 * Math.PI);
  if (x <= -Math.PI) x += 2 * Math.PI;
  if (x > Math.PI) x -= 2 * Math.PI;
  return x;
};

/** 溜めの頭の振り上げ角(帯の向きから)・持ち上げ。一拍の終わりもこの姿勢へ戻す(3回目の溜めの頭と継ぎ目を作らない)。 */
export const RAFI_SLAM_RAISE_FROM_RAD = 40 * DEG;
export const RAFI_SLAM_RAISE_FROM_LIFT_PX = 8;
/** 振り上げ切った角(帯の向きから)の目安。実際は画面の真上±20°へ寄せる(rafiSlamRaise)。 */
export const RAFI_SLAM_RAISE_TO_RAD = 95 * DEG;
/** 振り上げ切った刃の向きを寄せる範囲(画面の真上 −90° を中心に ±この値)。 */
export const RAFI_SLAM_UP_TOL_RAD = 20 * DEG;
/** 帯が上を向いていて回す角が小さくなる時の最小の回転と、その時の持ち上げ(回さないぶん高く掲げる)。 */
export const RAFI_SLAM_MIN_ROT_RAD = 60 * DEG;
export const RAFI_SLAM_LIFT_PX = 70;
export const RAFI_SLAM_LIFT_HIGH_PX = 110;
/** 振り上げで柄を帯と逆へ引く量(px)。 */
export const RAFI_SLAM_PULL_PX = 6;
/** 振り下ろしの尺(ms)と、その前に引き絞ったまま止める時間(ms)。溜めの終わりから逆算する。 */
export const RAFI_SLAM_DOWN_MS = 80;
export const RAFI_SLAM_HOLD_MS = 70;
/** 振り下ろしの加速の曲線(h^この値)。 */
export const RAFI_SLAM_DOWN_POW = 3;
/** 帯に着いてから刃を動かさずに保つ時間(ms)。以後は跳ね返り。 */
export const RAFI_SLAM_LAND_HOLD_MS = 40;
/** 叩きつけで柄を帯の先へ押し出す量(px)。 */
export const RAFI_SLAM_PUSH_PX = 30;
/** 帯に当たった後の跳ね返り(rad)と、収めるまでの時間(ms)。 */
export const RAFI_SLAM_REBOUND_RAD = 9 * DEG;
export const RAFI_SLAM_REBOUND_MS = 180;
/** 跳ね返りが収まった後、刃を地面へ沈めて止める深さ(px)と時間(ms・ease-out)。 */
export const RAFI_SLAM_SETTLE_PX = 5;
export const RAFI_SLAM_SETTLE_MS = 120;
/** 一拍(flank-pause)の終わりに刃を起こして溜めの頭の姿勢へ戻す時間。 */
export const RAFI_SLAM_REARM_MS = 180;
/** 叩きつけで体を沈める深さ(px・位置のずらし)。下がり(ease-out)と戻り(ease-in-out)の時間。 */
export const RAFI_SLAM_SINK_PX = 12;
export const RAFI_SLAM_SINK_DOWN_MS = 35;
export const RAFI_SLAM_SINK_UP_MS = 220;
/** 帯に沿って走る衝撃波の尺(ms・ease-out)。雪煙・地割れはその先端が通る時刻に出る。 */
export const RAFI_SLAM_WAVE_MS = 260;
/** 帯に沿った雪煙の平均の間隔(px)。 */
export const RAFI_SLAM_DUST_GAP_PX = 34;
/** 刃の頭(いちばん重い所)が帯に着く位置(帯の割合)。白い炸裂と大きな雪煙はここに出す。 */
export const RAFI_SLAM_HEAD_FRAC = 0.7;

export interface RafiSlamRaise {
  /** 振り上げ切った刃の角度(帯の向きからのずれ・符号つき rad)。符号=振り上げる側。 */
  offset: number;
  /** 振り上げ切った時の持ち上げ(px)。 */
  liftPx: number;
}

/**
 * 振り上げ切る形。帯の向きから ±95° 回した2つのうち画面の上を向く方を選び、その向きを**画面の真上(−90°)±20°**へ寄せる
 * (刃が頭の上に縦に立つ=画面の外へ倒れない)。寄せた結果、帯との差が60°未満になる(帯がもともと上向き)時は、
 * 回転を60°で止め、持ち上げを110pxへ上げる(回さないぶん高く掲げて振りかぶりに見せる)。
 */
export const rafiSlamRaise = (fx: number, fy: number, tx: number, ty: number): RafiSlamRaise => {
  const a = Math.atan2(ty - fy, tx - fx);
  const side = Math.sin(a - RAFI_SLAM_RAISE_TO_RAD) <= Math.sin(a + RAFI_SLAM_RAISE_TO_RAD) ? -1 : 1;
  let abs = a + side * RAFI_SLAM_RAISE_TO_RAD;
  const fromUp = normAng(abs + Math.PI / 2);
  if (Math.abs(fromUp) > RAFI_SLAM_UP_TOL_RAD) abs = -Math.PI / 2 + Math.sign(fromUp) * RAFI_SLAM_UP_TOL_RAD;
  let offset = normAng(abs - a);
  // 選んだ側と逆回りになった(真上の範囲へ寄せて符号が反転した)時は、同じ向きをその側から回る角に直す。
  if (offset !== 0 && Math.sign(offset) !== side) offset += side * 2 * Math.PI;
  if (Math.abs(offset) < RAFI_SLAM_MIN_ROT_RAD) return { offset: side * RAFI_SLAM_MIN_ROT_RAD, liftPx: RAFI_SLAM_LIFT_HIGH_PX };
  return { offset, liftPx: RAFI_SLAM_LIFT_PX };
};

/** 振り上げる側(+1/-1)。 */
export const rafiSlamSideOf = (r: RafiSlamRaise): 1 | -1 => (r.offset < 0 ? -1 : 1);

/**
 * 骨の刃の絵の左右(刃の長さの軸に対する鏡映・スプライトの scale.x の符号)。社長指示2026-12-01「左から叩く際に、骨の上下が逆」。
 * 絵の右側(棘が並ぶ側)を**振り下ろしで先に進む側**へ向ける: 振り下ろしの回転は角度が r.offset → 0 へ戻る向き(=−side)で、
 * 回転が正の向きの時に前へ出るのは絵の右側なので、符号は −side。右へ叩く(side=−1)は +1=これまでどおり、左へ叩く(side=+1)は −1。
 * 叩く向きだけで決まる(振りかぶり〜叩きつけ〜硬直の間ずっと同じ=途中で絵が裏返らない)。
 */
export const rafiSlamBladeMirror = (r: RafiSlamRaise): 1 | -1 => (rafiSlamSideOf(r) === 1 ? -1 : 1);

export interface RafiSlamPose {
  /** 帯の向きに足す刃の角度(rad)。 */
  angleOffset: number;
  /** 柄を画面の上へ持ち上げる量(px・負=地面へ押し込む)。 */
  liftPx: number;
  /** 柄を帯の向きへ動かす量(px・負=引く)。 */
  alongPx: number;
}

/** 溜めの頭の姿勢(一拍の終わりもここへ戻す)。 */
export const rafiSlamStartPose = (r: RafiSlamRaise): RafiSlamPose =>
  ({ angleOffset: rafiSlamSideOf(r) * RAFI_SLAM_RAISE_FROM_RAD, liftPx: RAFI_SLAM_RAISE_FROM_LIFT_PX, alongPx: 0 });

/** 振り上げ切る時刻(溜めの頭からの ms)。体のコマ(腕を掲げ切る)もここで切り替える。 */
export const rafiSlamRaiseEndMs = (windupMs: number): number =>
  Math.max(0, windupMs - RAFI_SLAM_DOWN_MS - RAFI_SLAM_HOLD_MS);
/** 振り下ろしを始める時刻(溜めの頭からの ms)。体のコマ(振り下ろす爪)もここで切り替える。 */
export const rafiSlamDownStartMs = (windupMs: number): number => Math.max(0, windupMs - RAFI_SLAM_DOWN_MS);

/** 溜めの中の区切り(体のコマの行を選ぶ)。残り ms で決める=溜めの長さによらず同じ ms で切れる。 */
export type RafiSlamWindupPhase = 'raise' | 'hold' | 'down';
export const rafiSlamWindupPhase = (remainMs: number): RafiSlamWindupPhase =>
  remainMs <= RAFI_SLAM_DOWN_MS ? 'down' : remainMs <= RAFI_SLAM_DOWN_MS + RAFI_SLAM_HOLD_MS ? 'hold' : 'raise';

/**
 * 振りかぶり〜振り下ろし(sweep-windup・溜めの頭からの経過 ms)。
 * 振り上げは加速→減速して止まり(慣性)、HOLD_MS 引き絞ったまま止まり、溜めの末尾 DOWN_MS で h^3 の加速で振り下ろす。
 * 溜めの終わり(=当たる瞬間)で角度0・持ち上げ0=刃が帯に着く。
 */
export const rafiSlamWindupPose = (elapsedMs: number, windupMs: number, r: RafiSlamRaise): RafiSlamPose => {
  const st = rafiSlamStartPose(r);
  const downStart = rafiSlamDownStartMs(windupMs);
  if (elapsedMs >= downStart) {
    const h = clamp01((elapsedMs - downStart) / Math.max(1, windupMs - downStart));
    const e = Math.pow(h, RAFI_SLAM_DOWN_POW);
    return {
      angleOffset: r.offset * (1 - e),
      liftPx: r.liftPx * (1 - e),
      alongPx: -RAFI_SLAM_PULL_PX + (RAFI_SLAM_PUSH_PX + RAFI_SLAM_PULL_PX) * e,
    };
  }
  const e = smooth(elapsedMs / Math.max(1, rafiSlamRaiseEndMs(windupMs)));
  return {
    angleOffset: st.angleOffset + (r.offset - st.angleOffset) * e,
    liftPx: st.liftPx + (r.liftPx - st.liftPx) * e,
    alongPx: -RAFI_SLAM_PULL_PX * e,
  };
};

/** 跳ね返りが収まった後の沈み(0→−SETTLE px・ease-out で止まる)。sinceHitMs=当たってからの経過。 */
const settlePx = (sinceHitMs: number): number =>
  -RAFI_SLAM_SETTLE_PX * easeOut2((sinceHitMs - RAFI_SLAM_LAND_HOLD_MS - RAFI_SLAM_REBOUND_MS) / RAFI_SLAM_SETTLE_MS);

/**
 * 叩きつけた後(当たってからの経過 ms)。着いた形で LAND_HOLD_MS 保ち、小さく跳ね返って収まり、地面へ沈めて止まる。
 * 硬直・一拍もこの続き。pauseRemainMs(一拍の残り・一拍でなければ省略)が REARM_MS を切ったら、溜めの頭の姿勢へ起こす。
 */
export const rafiSlamAfterPose = (sinceHitMs: number, r: RafiSlamRaise, pauseRemainMs?: number): RafiSlamPose => {
  const side = rafiSlamSideOf(r);
  const k = sinceHitMs - RAFI_SLAM_LAND_HOLD_MS;
  const u = clamp01(k / RAFI_SLAM_REBOUND_MS);
  const base: RafiSlamPose = {
    angleOffset: k <= 0 ? 0 : side * RAFI_SLAM_REBOUND_RAD * Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u),
    liftPx: settlePx(sinceHitMs),
    alongPx: RAFI_SLAM_PUSH_PX,
  };
  if (pauseRemainMs === undefined || pauseRemainMs >= RAFI_SLAM_REARM_MS) return base;
  const w = smooth(1 - Math.max(0, pauseRemainMs) / RAFI_SLAM_REARM_MS);
  const st = rafiSlamStartPose(r);
  return {
    angleOffset: base.angleOffset + (st.angleOffset - base.angleOffset) * w,
    liftPx: base.liftPx + (st.liftPx - base.liftPx) * w,
    alongPx: base.alongPx + (st.alongPx - base.alongPx) * w,
  };
};

/** 叩きつけの体の沈み(下へ+px)。35ms で一気に沈み(ease-out)、220ms かけて戻る(ease-in-out)。 */
export const rafiSlamSinkPx = (sinceStrikeMs: number): number => {
  if (sinceStrikeMs < 0) return 0;
  if (sinceStrikeMs < RAFI_SLAM_SINK_DOWN_MS) return RAFI_SLAM_SINK_PX * easeOut2(sinceStrikeMs / RAFI_SLAM_SINK_DOWN_MS);
  const u = (sinceStrikeMs - RAFI_SLAM_SINK_DOWN_MS) / RAFI_SLAM_SINK_UP_MS;
  return u >= 1 ? 0 : RAFI_SLAM_SINK_PX * (1 - smooth(u));
};
export const RAFI_SLAM_SINK_TOTAL_MS = RAFI_SLAM_SINK_DOWN_MS + RAFI_SLAM_SINK_UP_MS;

/** 衝撃波の先端の位置(帯の割合 0..1)。当たってからの経過 ms で ease-out。 */
export const rafiSlamWaveFrac = (sinceHitMs: number): number => easeOut2(sinceHitMs / RAFI_SLAM_WAVE_MS);
/** 衝撃波の先端が帯の割合 f を通る時刻(ms・rafiSlamWaveFrac の逆)。 */
export const rafiSlamWaveAt = (f: number): number => RAFI_SLAM_WAVE_MS * (1 - Math.sqrt(1 - clamp01(f)));

/** 個体・段・叩きつけの時刻から作る種(雪煙・地割れのばらつき。同じ一撃の間は毎フレーム同じ=チラつかない・毎回違う)。 */
export const rafiSlamSeed = (id: string, step: number, t0 = 0): number => {
  let h = 2166136261 ^ step;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (Math.floor(t0) | 0), 16777619);
  h = Math.imul(h ^ Math.floor(t0 / 4294967296), 16777619);
  return h >>> 0;
};
/** 種と番号から 0..1(決定的)。 */
export const rafiSlamRand = (seed: number, n: number): number => {
  let h = Math.imul(seed ^ Math.imul(n + 1, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

export interface RafiSlamPuff {
  /** 帯の上の位置(帯の割合 0..1)と地面の点。 */
  f: number; x: number; y: number;
  /** 大きさ(基準半径の倍率)・上がり量(半径の倍率)・外側へ流れる量(半径の倍率)。 */
  size: number; rise: number; drift: number;
  /** 外側(帯と直交・この雪煙が居る側)の単位ベクトル。 */
  ox: number; oy: number;
  /** 噴く時刻(当たってからの ms)。衝撃波の先端が通る時刻。 */
  delayMs: number;
  /** 濃い2個(根元と刃の頭)か。他は薄い。 */
  strong: boolean;
}

/** 帯の位置ごとの雪煙の大きさの基準: 根元0.8 → 帯の0.6〜0.8で1.6 → 先端0.9。 */
export const rafiSlamPuffSizeAt = (f: number): number => {
  const t = clamp01(f);
  if (t < 0.6) return 0.8 + (1.6 - 0.8) * (t / 0.6);
  if (t <= 0.8) return 1.6;
  return 1.6 + (0.9 - 1.6) * ((t - 0.8) / 0.2);
};

/**
 * 帯に沿った雪煙(根元→先の順)。数は帯の長さに比例。
 * ・根元(接地点)に 0.8 倍を1つ(遅延0)・刃の頭(帯の0.7)に 2 倍を1つ(先端が通る時刻)=この2つだけ濃い。
 * ・間隔は ±60% で散らし、ところどころ2〜3個ずつ固まらせる。
 * ・大きさは位置の基準×(0.85〜1.15)、上がり 0.8〜1.8r、外への流れ 0.3〜1.4r。
 */
export const rafiSlamDustPuffs = (
  fx: number, fy: number, tx: number, ty: number, halfWidth: number, seed: number,
): RafiSlamPuff[] => {
  const len = Math.hypot(tx - fx, ty - fy);
  const ux = len > 0 ? (tx - fx) / len : 1, uy = len > 0 ? (ty - fy) / len : 0;
  const nx = -uy, ny = ux;
  const at = (f: number, off: number) => ({ x: fx + (tx - fx) * f + nx * off, y: fy + (ty - fy) * f + ny * off });
  const out: RafiSlamPuff[] = [
    { f: 0, ...at(0, 0), size: 0.8, rise: 0.9, drift: 0.3, ox: nx, oy: ny, delayMs: 0, strong: true },
  ];
  let d = 0, cluster = 0, n = 0;
  for (let i = 1; ; i++) {
    const g = RAFI_SLAM_DUST_GAP_PX * (0.4 + 1.2 * rafiSlamRand(seed, i * 11));
    if (cluster > 0) { d += g * 0.3; cluster--; } else {
      d += g;
      if (rafiSlamRand(seed, i * 11 + 9) < 0.3) cluster = 1 + (rafiSlamRand(seed, i * 11 + 10) < 0.5 ? 1 : 0);
    }
    if (d > len) break;
    const f = len > 0 ? d / len : 1;
    if (Math.abs(f - RAFI_SLAM_HEAD_FRAC) < 0.03) continue; // 刃の頭の大きな雪煙と重ねない
    const sgn = rafiSlamRand(seed, i * 11 + 1) < 0.5 ? -1 : 1;
    const off = sgn * halfWidth * (0.15 + 0.45 * rafiSlamRand(seed, i * 11 + 2));
    out.push({
      f, ...at(f, off),
      size: rafiSlamPuffSizeAt(f) * (0.85 + 0.3 * rafiSlamRand(seed, i * 11 + 3)),
      rise: 0.8 + 1.0 * rafiSlamRand(seed, i * 11 + 4),
      drift: 0.3 + 1.1 * rafiSlamRand(seed, i * 11 + 5),
      ox: nx * sgn, oy: ny * sgn,
      delayMs: rafiSlamWaveAt(f),
      strong: false,
    });
    if (++n > 64) break;
  }
  const hf = len > 0 ? RAFI_SLAM_HEAD_FRAC : 0;
  out.push({ f: hf, ...at(hf, 0), size: 2, rise: 1.1, drift: 0.5, ox: nx, oy: ny, delayMs: rafiSlamWaveAt(hf), strong: true });
  out.sort((p, q) => p.delayMs - q.delayMs);
  return out;
};

export interface RafiSlamCrack { x: number; y: number; size: number; delayMs: number }

/** 地割れの鎖(接地点=帯の根元から先へ4〜5個)。大きさは先へ行くほど 1.0→0.6、間隔は種で散らす。時刻は衝撃波の先端に連動。 */
export const rafiSlamCracks = (
  fx: number, fy: number, tx: number, ty: number, seed: number,
): RafiSlamCrack[] => {
  const n = rafiSlamRand(seed, 991) < 0.5 ? 4 : 5;
  const out: RafiSlamCrack[] = [];
  for (let i = 0; i < n; i++) {
    const base = i / n;
    const f = i === 0 ? 0.04 : Math.min(0.95, base + (rafiSlamRand(seed, 1000 + i) - 0.3) * (0.6 / n));
    out.push({
      x: fx + (tx - fx) * f, y: fy + (ty - fy) * f,
      size: 1 - 0.4 * (n > 1 ? i / (n - 1) : 0),
      delayMs: rafiSlamWaveAt(f),
    });
  }
  return out;
};

/** 段ごとの強さ(重い打撃音の再生速度・画面の揺れ)。3段目は着地音も重ねる。 */
export const rafiSlamImpactFor = (step: number): { rate: number; shakeMag: number; shakeMs: number; landToo: boolean } =>
  step >= 3 ? { rate: 0.65, shakeMag: 16, shakeMs: 300, landToo: true }
    : step === 2 ? { rate: 0.80, shakeMag: 10, shakeMs: 220, landToo: false }
      : { rate: 0.95, shakeMag: 6, shakeMs: 200, landToo: false };
