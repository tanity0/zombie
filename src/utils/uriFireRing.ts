// ウリの炎の床(社長指示2026-11-30)。炎輪(uri-firering)と、HP50%以下の大薙ぎが置く炎の**1本の部品**。
//
//  - 炎輪: 一番近い縁まで下がる(retreat)→ 縁に沿って1周を高速で回る(orbit)→ 通った道の縁の帯に炎を並べる。
//  - 大薙ぎ(HP50%以下): 斬撃が当たる瞬間から、判定の帯(内径の外の帯)に沿って始まり→終わりの順に炎を置く。
//  - 炎の一生(どちらも同じ): 置かれた瞬間に紫の流星の予告 → TELEGRAPH_MS で燃え上がる(=判定の始まり)
//    → BURN_MS 燃える → 消え始めた瞬間に判定を切る → FADE_MS でフェード+縮みで消える。置かれた順に消える。
//  - 炎は**判定を持つ床=1類**(危険を伝える絵)。カウンターできない=紫。
//
// ★依存ゼロの葉(型だけ import)。判定(angelBossTick)と描画(pixiScene)はここの同じ値を読む。
import type { UriFlame, UriFlameSrc } from '../types/game';

/** 炎の床の数値(ボスメーカーの調整欄から ANGEL_URI_TUNING.firering 経由で同じ実体を書き換える=live)。 */
export interface UriFireTuning {
  arenaR: number; bandPx: number; ringCount: number; telegraphMs: number; burnMs: number; fadeMs: number;
  quietMs: number; retreatMs: number; orbitMs: number; orbitAccelFrac: number; orbitDecelFrac: number; cdMs: number;
  maxLive: number; maxTotal: number;
}
export const URI_FIRE: UriFireTuning = {
  /** 拘束サークルの半径(useGameLoop / angelBossTick の GATE_ARENA_RADIUS と同値)。 */
  arenaR: 300,
  /** 縁の帯の幅(縁から内側へ)。炎の中心は縁から帯の半分だけ内側=炎の円が帯をちょうど埋める。 */
  bandPx: 70,
  /** 1周で置く数。帯の中心の円周(2π×265≒1665px)を約59pxごと=隣どうしが少し重なって途切れない輪になる。 */
  ringCount: 28,
  /** 置かれてから燃え上がるまで(=紫の流星の予告の長さ)。 */
  telegraphMs: 400,
  /** 燃え上がってから消え始めるまで(判定の続く長さ)。 */
  burnMs: 5000,
  /** 消え始めてから消え切るまで(縮み→フェード・判定なし)。絵の尺は炎ごとに±15%ずれる(配列からは最長で消す)。 */
  fadeMs: 450,
  /** 上限で消された「一度も燃えていない」炎が、予告ごと静かに消える尺。 */
  quietMs: 150,
  /** 後退(今の位置→一番近い縁)の長さ。 */
  retreatMs: 400,
  /** 周回(1周)の長さ。 */
  orbitMs: 1200,
  /** 周回の速さの形: 走り始めの加速の割合 / 終わりの減速の割合(台形の速さ)。止まり際を長めに取る。 */
  orbitAccelFrac: 0.22,
  orbitDecelFrac: 0.32,
  /** 炎輪のクールダウン。 */
  cdMs: 12000, // 16→12秒(社長指示2026-11-30「ちゃんとバラして」)
  /** 燃えている(消え始めていない)炎の上限。超えたら古い順に消え始める(負荷のため)。 */
  maxLive: 48,
  /** 配列の総数の上限(消えかけを含む)。超えたら古い順に捨てる(保険)。 */
  maxTotal: 80,
};
/** 絵の消える尺のずれ幅(±)。配列からは fadeMs×(1+この値)で消す。 */
export const URI_FLAME_FADE_JITTER = 0.15;

/** 炎輪の重み(距離帯)。中・遠で既存の技と同程度。 */
export const URI_FIRERING_WEIGHTS = { melee: 0, near: 0, mid: 25, far: 20 } as const;

/** 炎1つの判定の半径(=絵の足元の円の半径)。帯の幅の半分(既定35)。 */
export const uriFlameR = (): number => URI_FIRE.bandPx / 2;
/** 炎の中心が並ぶ円の半径(縁から帯の半分だけ内側)。 */
export const uriFlameRingRadius = (): number => URI_FIRE.arenaR - URI_FIRE.bandPx / 2;
/** 帯の外側/内側の線の半径(燃えている間の縁=判定の帯の端)。 */
export const uriFlameBandEdges = (): { inner: number; outer: number } =>
  ({ inner: uriFlameRingRadius() - uriFlameR(), outer: uriFlameRingRadius() + uriFlameR() });
/** 炎どうしの間隔(炎輪の密度)。大薙ぎの炎もこの密度に揃える。 */
export const uriFlameSpacing = (): number => (2 * Math.PI * uriFlameRingRadius()) / URI_FIRE.ringCount;

// ---------------------------------------------------------------------------------------------
// 炎1つ
// ---------------------------------------------------------------------------------------------
export const makeUriFlame = (
  x: number, y: number, placedAt: number, src: UriFlameSrc, ownerId = 'uri', damage = 0,
  extra?: Pick<UriFlame, 'ringCx' | 'ringCy' | 'closer'>,
): UriFlame => {
  const igniteAt = placedAt + URI_FIRE.telegraphMs;
  const fadeAt = igniteAt + URI_FIRE.burnMs;
  return {
    x, y, r: uriFlameR(), placedAt, igniteAt, fadeAt, goneAt: fadeAt + URI_FIRE.fadeMs * (1 + URI_FLAME_FADE_JITTER), src,
    ownerId, damage, ...(extra ?? {}),
  };
};

export type UriFlameStage = 'telegraph' | 'burn' | 'fade' | 'quiet' | 'gone';
export const uriFlameStage = (f: UriFlame, t: number): UriFlameStage =>
  t >= f.goneAt ? 'gone' : f.quiet && t >= f.fadeAt ? 'quiet' : t >= f.fadeAt ? 'fade' : t >= f.igniteAt ? 'burn' : 'telegraph';
/** 判定を持つか(燃え上がった瞬間から、消え始める瞬間の手前まで)。 */
export const uriFlameHot = (f: UriFlame, t: number): boolean => t >= f.igniteAt && t < f.fadeAt;
/** 予告の進み(0=置かれた瞬間 → 1=燃え上がる瞬間)。流星の位相に渡す。 */
export const uriFlameTelegraphProgress = (f: UriFlame, t: number): number =>
  Math.max(0, Math.min(1, (t - f.placedAt) / Math.max(1, f.igniteAt - f.placedAt)));

/**
 * 新しい炎を足す(炎輪・大薙ぎの両方がここを通る)。
 *  ①消え切った炎を捨てる ②近すぎる炎(既にある炎と半径の半分以内)は置かない
 *  ③燃えている炎が maxLive を超えたら古い順に消え始めさせる(フェードあり・判定はその瞬間に切れる)。
 *    まだ一度も燃えていない(予告の段階の)炎は「消える炎」にせず、予告ごと quietMs で静かに消す
 *  ④総数が maxTotal を超えたら古い順に捨てる(保険)。
 */
export const mergeUriFlames = (existing: readonly UriFlame[], incoming: readonly UriFlame[], now: number): UriFlame[] => {
  const out: UriFlame[] = existing.filter(f => now < f.goneAt);
  const minD = uriFlameR() / 2;
  for (const f of incoming) {
    if (out.some(o => Math.hypot(o.x - f.x, o.y - f.y) <= minD)) continue;
    out.push(f);
  }
  const live = out.filter(f => now < f.fadeAt).sort((a, b) => a.placedAt - b.placedAt);
  const over = live.length - URI_FIRE.maxLive;
  if (over > 0) {
    const force = new Set(live.slice(0, over));
    for (let i = 0; i < out.length; i++) {
      const f = out[i];
      if (!force.has(f)) continue;
      out[i] = now < f.igniteAt
        ? { ...f, fadeAt: now, goneAt: now + URI_FIRE.quietMs, quiet: true }
        : { ...f, fadeAt: now, goneAt: now + URI_FIRE.fadeMs * (1 + URI_FLAME_FADE_JITTER) };
    }
  }
  if (out.length > URI_FIRE.maxTotal) {
    out.sort((a, b) => a.placedAt - b.placedAt);
    out.splice(0, out.length - URI_FIRE.maxTotal);
  }
  return out;
};

// ---------------------------------------------------------------------------------------------
// 炎輪の動き
// ---------------------------------------------------------------------------------------------
/**
 * 後退先=今の位置から一番近い縁(中心から今の位置の向きに rimR)。
 * 中心ちょうどに居る時は、プレイヤーと反対の向き(=後ろ)へ下がる。
 */
export const uriRetreatTarget = (
  hx: number, hy: number, x: number, y: number, rimR: number, awayFromX: number, awayFromY: number,
): { x: number; y: number; theta: number } => {
  let dx = x - hx, dy = y - hy;
  if (Math.hypot(dx, dy) < 1e-3) { dx = hx - awayFromX; dy = hy - awayFromY; }
  if (Math.hypot(dx, dy) < 1e-3) { dx = 0; dy = -1; }
  const theta = Math.atan2(dy, dx);
  return { x: hx + Math.cos(theta) * rimR, y: hy + Math.sin(theta) * rimR, theta };
};

/** 後退の進み(0→1)。動き出しと止まり際に加減速(慣性)。 */
export const uriRetreatEase = (u: number): number => {
  const k = Math.max(0, Math.min(1, u));
  return k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
};

/**
 * 周回の進み s(u)(0→1)。速さが台形=走り始めに加速→巡航→減速して止まる。
 * 減速の区間を加速より長く取る(走ってきた体が止まりきるまでの方が長い)。
 */
export const uriOrbitProgress = (u: number): number => {
  const a = URI_FIRE.orbitAccelFrac, d = URI_FIRE.orbitDecelFrac;
  const v = 1 / (1 - (a + d) / 2);
  const k = Math.max(0, Math.min(1, u));
  if (k < a) return (v * k * k) / (2 * a);
  if (k <= 1 - d) return v * (a / 2 + (k - a));
  const r = 1 - k;
  return 1 - (v * r * r) / (2 * d);
};

/** uriOrbitProgress の逆(進み s に届く時刻の割合 u)。 */
export const uriOrbitProgressInverse = (s: number): number => {
  const a = URI_FIRE.orbitAccelFrac, d = URI_FIRE.orbitDecelFrac;
  const v = 1 / (1 - (a + d) / 2);
  const p = Math.max(0, Math.min(1, s));
  const sa = (v * a) / 2;            // 加速の終わりの進み
  const sd = 1 - (v * d) / 2;        // 減速の始まりの進み
  if (p <= sa) return Math.sqrt((2 * a * p) / v);
  if (p <= sd) return a + (p - sa) / v;
  return 1 - Math.sqrt((2 * d * (1 - p)) / v);
};

/** 周回の位置(中心 hx,hy・半径 rimR・始点の角度 theta0・向き dir・時刻の割合 u)。 */
export const uriOrbitPosition = (
  hx: number, hy: number, rimR: number, theta0: number, dir: 1 | -1, u: number,
): { x: number; y: number } => {
  const th = theta0 + dir * 2 * Math.PI * uriOrbitProgress(u);
  return { x: hx + Math.cos(th) * rimR, y: hy + Math.sin(th) * rimR };
};

/**
 * 周回中の進む向き(接線・単位ベクトル)と、今の速さの割合(0=止まっている〜1=最高速)。描画の先行・速度線が読む。
 */
export const uriOrbitMotion = (theta0: number, dir: 1 | -1, u: number): { tx: number; ty: number; speedFrac: number } => {
  const a = URI_FIRE.orbitAccelFrac, d = URI_FIRE.orbitDecelFrac;
  const k = Math.max(0, Math.min(1, u));
  const th = theta0 + dir * 2 * Math.PI * uriOrbitProgress(k);
  const speedFrac = k < a ? k / a : k <= 1 - d ? 1 : (1 - k) / d;
  return { tx: -Math.sin(th) * dir, ty: Math.cos(th) * dir, speedFrac };
};
/** 周回中、体の絵を進む向きへ先行させる量(最高速で8px・伸び縮みはしない=位置だけ)。 */
export const URI_ORBIT_LEAD_PX = 8;

export interface UriFlamePlanEntry { x: number; y: number; dt: number; src: UriFlameSrc; closer?: true }

/**
 * 炎輪の炎の置き場所と置く時刻(周回の始まりからの経過 dt)。
 * k 番目の炎は、ウリがその角度(theta0 + dir·2πk/N)を通る瞬間に、帯の中心の円の上へ置かれる。
 */
export const planUriRingFlames = (hx: number, hy: number, theta0: number, dir: 1 | -1): UriFlamePlanEntry[] => {
  const N = URI_FIRE.ringCount;
  const R = uriFlameRingRadius();
  const out: UriFlamePlanEntry[] = [];
  for (let k = 0; k < N; k++) {
    const th = theta0 + dir * 2 * Math.PI * (k / N);
    out.push({
      x: hx + Math.cos(th) * R, y: hy + Math.sin(th) * R,
      dt: Math.round(URI_FIRE.orbitMs * uriOrbitProgressInverse(k / N)), src: 'ring',
      ...(k === N - 1 ? { closer: true as const } : {}),
    });
  }
  return out;
};

// ---------------------------------------------------------------------------------------------
// 薙ぎ払い系(HP50%以下)
// ---------------------------------------------------------------------------------------------
/** 薙ぎ払いに炎が付くか(体力が最大の50%以下)。 */
export const uriSweepFlamesEnabled = (healthFrac: number): boolean => healthFrac <= 0.5;

/**
 * 大薙ぎの炎の置き場所と置く時刻(斬撃の始まりからの経過 dt)。
 * 判定の帯(始点=内径の位置 → 終点=届く端)に沿って、炎輪の密度で始まり→終わりの順に並べる。
 * 数は帯の長さに比例(長さ/間隔 + 1)。斬撃の判定が出ている間(activeMs)に順に置く。
 */
export const planUriSweepFlames = (
  fx: number, fy: number, tx: number, ty: number, activeMs: number,
): UriFlamePlanEntry[] => {
  const len = Math.hypot(tx - fx, ty - fy);
  const n = Math.max(2, Math.round(len / uriFlameSpacing()) + 1);
  const out: UriFlamePlanEntry[] = [];
  for (let k = 0; k < n; k++) {
    const f = k / (n - 1);
    out.push({ x: fx + (tx - fx) * f, y: fy + (ty - fy) * f, dt: Math.round(activeMs * f), src: 'sweep' });
  }
  return out;
};

/**
 * 置く時刻の来た分を炎にする(placedAt=始まり+dt=決まった時刻)。残りは plan に返す。
 */
export const takeDueUriFlames = (
  plan: readonly UriFlamePlanEntry[], planAt: number, now: number,
  owner: { id: string; damage: number; ringCx?: number; ringCy?: number } = { id: 'uri', damage: 0 },
): { due: UriFlame[]; rest: UriFlamePlanEntry[] } => {
  const due: UriFlame[] = [];
  const rest: UriFlamePlanEntry[] = [];
  for (const p of plan) {
    if (now >= planAt + p.dt) {
      due.push(makeUriFlame(p.x, p.y, planAt + p.dt, p.src, owner.id, owner.damage,
        p.src === 'ring' ? { ringCx: owner.ringCx, ringCy: owner.ringCy, ...(p.closer ? { closer: true as const } : {}) } : undefined));
    } else rest.push(p);
  }
  return { due, rest };
};

/**
 * 炎を置ける場所へ寄せる(拘束サークルの中 → 行ける帯の中)。
 *  - 炎輪の炎: サークルからはみ出す分は中心へ寄せ、その後 `clampPlayable`(行ける帯)へ寄せる。
 *  - 大薙ぎの炎: サークルの外に出るもの(中心が「半径−炎の半径」より外)は置かない。
 * 寄せた結果、他の炎と近すぎるものは mergeUriFlames が間引く。
 */
export const fitUriFlamesToArena = (
  flames: readonly UriFlame[], hx: number, hy: number,
  clampPlayable: (x: number, y: number, r: number) => { x: number; y: number },
): UriFlame[] => {
  const out: UriFlame[] = [];
  const lim = URI_FIRE.arenaR - uriFlameR();
  for (const f of flames) {
    let x = f.x, y = f.y;
    const d = Math.hypot(x - hx, y - hy);
    if (d > lim + 0.5) {
      if (f.src === 'sweep') continue;
      x = hx + ((x - hx) / d) * lim; y = hy + ((y - hy) / d) * lim;
    }
    const c = clampPlayable(x, y, f.r);
    out.push(c.x === f.x && c.y === f.y ? f : { ...f, x: c.x, y: c.y });
  }
  return out;
};

/** そのウリの炎輪の炎がまだ燃えているか(最後の炎が消え始めるまで=カメラの引きを保つ)。 */
export const uriRingFlamesBurning = (flames: readonly UriFlame[], ownerId: string, t: number): boolean =>
  flames.some(f => f.src === 'ring' && f.ownerId === ownerId && t < f.fadeAt);

// ---------------------------------------------------------------------------------------------
// 見た目(描画だけが読む・判定とは無関係)
// ---------------------------------------------------------------------------------------------
/** 炎ごとのばらつきの種(位置と置いた時刻から決まる=フレーム間で飛ばない)0..1。 */
export const uriFlameSeed = (f: Pick<UriFlame, 'x' | 'y' | 'placedAt'>): number =>
  ((Math.abs(Math.round(f.x * 7 + f.y * 13 + f.placedAt * 3)) * 2654435761) % 1000) / 1000;
/** 炎ごとのばらつき: 高さ×0.82〜1.18 / 幅×0.95〜1.05 / 揺れの周期×0.8〜1.2 / 消える尺×0.85〜1.15。判定の円は変えない。 */
export const uriFlameLook = (seed: number): { h: number; w: number; period: number; fade: number } => {
  const a = seed, b = (seed * 7.13) % 1, c = (seed * 13.7) % 1, d = (seed * 3.31) % 1;
  return { h: 0.82 + 0.36 * a, w: 0.95 + 0.1 * b, period: 0.8 + 0.4 * c, fade: 1 - URI_FLAME_FADE_JITTER + 2 * URI_FLAME_FADE_JITTER * d };
};
/**
 * 消える間の形(判定はもう無い)。前半(0〜0.6)は高さだけ 1→0.55(αは1のまま)、後半(0.6〜1)でα 1→0。
 * 尺は fadeMs×fadeMul(炎ごとに±15%)。終わったら done。
 */
export const uriFlameFadeShape = (f: UriFlame, t: number, fadeMul: number): { h: number; alpha: number; done: boolean } => {
  const k = (t - f.fadeAt) / Math.max(1, URI_FIRE.fadeMs * fadeMul);
  if (k >= 1) return { h: 0.55, alpha: 0, done: true };
  if (k <= 0) return { h: 1, alpha: 1, done: false };
  if (k < 0.6) { const u = k / 0.6; const e = u * u * (3 - 2 * u); return { h: 1 - 0.45 * e, alpha: 1, done: false }; }
  const u = (k - 0.6) / 0.4;
  return { h: 0.55, alpha: 1 - u * u * (3 - 2 * u), done: false };
};

/** 炎輪をもう一度選べるか(クールダウン明け・炎輪の炎が1つも残っていない)。 */
export const uriFireRingReady = (
  readyAt: number | undefined, flames: readonly UriFlame[] | undefined, now: number, ownerId?: string,
): boolean =>
  now >= (readyAt ?? 0) && !(flames ?? []).some(f => f.src === 'ring' && now < f.goneAt && (ownerId === undefined || f.ownerId === ownerId));

/** 炎輪の州のうち、本体に当たり判定(接触)が無い州(後退・周回)。 */
export const isUriFireRingNoContactState = (type: string, bossState: string | undefined): boolean =>
  type === 'uri' && (bossState === 'firering-retreat' || bossState === 'firering-orbit');
