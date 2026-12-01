// PACING_PUZZLE.md §6.28-4 バッチM53: ミゲル(stage-1 ゲート2)の技選択=純関数。
// 「間合いから次の技を選ぶ」判断ロジック(実装精度の規律4)。レンダラ非依存・store非依存
// (読む側=angelBossTick.ts / pixiScene.ts / botSkill.ts / gameStore の型。ここから store・描画を import しない=循環回避。
//  import してよいのは依存の軽い葉 angelScript.ts だけ=剣雨十字の数値テーブル)。
// 数値の根拠は PACING_PUZZLE.md §6.28-4 を参照。

import { ANGEL_MIGUEL_TUNING, ANGEL_MIGUEL_TUNING_DEFAULTS } from './angelScript';
import { newMovePreRoll, NEW_MOVE_HISTORY_NONE, type NewMoveHistory } from './newMovePreRoll';

export type MiguelMove = 'volley' | 'harai' | 'dash';

// 斬り系(harai→tate)を出せる距離(既存 HARAI_TRIGGER_DIST と同値=angelBossTick.ts側で共有)。
export const MIGUEL_HARAI_TRIGGER_DIST = 250;

// ≤250pxの時、弾3連(volley)を選ぶ確率(既存 MIGUEL_VOLLEY_CHANCE と同値)。残りは横払い(harai)。
export const MIGUEL_VOLLEY_CHANCE = 0.6;

// §6.28-4「#4 踏み込みを足す理由」: >250pxかつdashReadyの時、弾ではなく踏み込みを選ぶ確率。
// 設計書はdashの発生条件のみを定め、volleyとの配分比までは明記していない(★未決事項に記録)。
// ≤250側の配分(volley 60% / harai 40%)と対称になるよう、同じ MIGUEL_VOLLEY_CHANCE から
// 導出する(新しい確率を発明しない=既存値の再利用)。
export const MIGUEL_DASH_CHANCE = 1 - MIGUEL_VOLLEY_CHANCE; // 0.4

// chase中の技選択(既存スケジューラと同じ「等確率」ではなく重み付き=現行 volley/harai の配分をそのまま継承)。
export const pickMiguelMove = (
  distance: number,
  dashReady: boolean,
  rand: () => number = Math.random,
): MiguelMove => {
  if (distance <= MIGUEL_HARAI_TRIGGER_DIST) {
    return rand() < MIGUEL_VOLLEY_CHANCE ? 'volley' : 'harai';
  }
  if (dashReady && rand() < MIGUEL_DASH_CHANCE) return 'dash';
  return 'volley';
};

// §6.28-4 連携: 踏み込み(dash)の後、相手が250px以内に居れば確率100%で横払いへ直結する。
export const miguelDashFollowupEligible = (distanceAfterDash: number): boolean =>
  distanceAfterDash <= MIGUEL_HARAI_TRIGGER_DIST;

// =================================================================================================
// 新技「剣雨十字」(内部キー miguel-swordrain・社長指示2026-11-30
// 「ミゲル、HP半分以下で新技。ランダムに7本の少し小さくした剣が天から降り注ぎ、同時に十文字に縦横切りコンボ」)
// =================================================================================================
// ①剣の雨(紫=カウンター不可) と ②十文字(縦払い→横払いの2段・既存の赤) を同時に出す。
// ここは落下点・時刻・抽選の**純関数だけ**(状態機械は angelBossTick.ts、描画は pixiScene.ts)。
// 本数・半径・ばらす時間・威力はボスメーカーで動かせる(angelScript.ts の ANGEL_MIGUEL_TUNING.swordrain が正本)。
// 予約した剣は store の配列(miguelSwordRain)に置く=ボスの体・州とは独立に、時計だけで降る(倒れた後も降り切る)。

const SR = (): typeof ANGEL_MIGUEL_TUNING.swordrain => ANGEL_MIGUEL_TUNING.swordrain;

/** 出る条件: 体力が最大のこの割合以下の時だけ。 */
export const MIGUEL_SWORDRAIN_HP_FRAC = 0.5;
/** 専用CD(剣雨十字を出してから次に出せるまで)。 */
export const MIGUEL_SWORDRAIN_CD_MS = 10000; // 14→10秒(社長指示2026-11-30「ちゃんとバラして」)
/** 降る剣のうちプレイヤーの近くへ落とす本数・「近く」の半径。 */
export const MIGUEL_SWORDRAIN_NEAR_COUNT = 2;
export const MIGUEL_SWORDRAIN_NEAR_RADIUS = 100;
/** 既定値(テーブルの既定の写し=テスト・説明用。実際の値は毎回テーブルを読む)。 */
export const MIGUEL_SWORDRAIN_COUNT = ANGEL_MIGUEL_TUNING_DEFAULTS.swordrain.count;
export const MIGUEL_SWORDRAIN_RADIUS = ANGEL_MIGUEL_TUNING_DEFAULTS.swordrain.radius;
export const MIGUEL_SWORDRAIN_SPREAD_MS = ANGEL_MIGUEL_TUNING_DEFAULTS.swordrain.spreadMs;
export const MIGUEL_SWORDRAIN_DAMAGE_MULT = ANGEL_MIGUEL_TUNING_DEFAULTS.swordrain.damageMult;
/** 剣どうしの最小間隔(中心間)=当たりの円が重ならない幅(2×半径)。 */
export const miguelSwordRainMinSpacing = (radius: number): number => radius * 2;
export const MIGUEL_SWORDRAIN_MIN_SPACING = miguelSwordRainMinSpacing(MIGUEL_SWORDRAIN_RADIUS);
/**
 * 剣の溜めの最短(=1本目の予告が出てから刺さるまで)。払いの溜め(1000)を流用。全部の剣が技の開始(=十文字の
 * 1段目の溜めの開始)に予告を出し、命中だけを spreadMs の中でばらす=2本目以降の溜めはこれより長い。
 * 半径40の円から歩いて出るのに要る最短は約383ms(bossTelegraph.minWindupMs)=見てから避けられる。
 */
export const MIGUEL_SWORDRAIN_WINDUP_MS = 1000;
/** 刺さった剣が残る時間と、その後のフェード(当たり判定なし=見た目だけ)。 */
export const MIGUEL_SWORDRAIN_LINGER_MS = 500;
export const MIGUEL_SWORDRAIN_FADE_MS = 260;
/**
 * 見た目だけのばらつき(判定には無関係)。剣ごとに引く:
 * 落下の時間 / 降り始めの高さ(描画は可視域の上端より上から出す) / 刺さった後の揺れの振れ幅と減衰 / 傾き。
 * 傾きは BIG_TILT_COUNT 本だけ大きく(±0.35rad)、残りは小さく(±0.16rad)。
 */
export const MIGUEL_SWORDRAIN_FALL_MS_RANGE = [260, 400] as const;
export const MIGUEL_SWORDRAIN_DROP_PX_RANGE = [320, 560] as const;
export const MIGUEL_SWORDRAIN_WOBBLE_RAD_RANGE = [0.05, 0.14] as const;
export const MIGUEL_SWORDRAIN_WOBBLE_DECAY_MS_RANGE = [80, 160] as const;
export const MIGUEL_SWORDRAIN_BIG_TILT_COUNT = 2;
export const MIGUEL_SWORDRAIN_BIG_TILT_RAD = 0.35;
export const MIGUEL_SWORDRAIN_SMALL_TILT_RAD = 0.16;

export interface MiguelSwordRainPoint { x: number; y: number }
/** 剣1本の予約(純関数の出力)。startAt=予告が出る / impactAt=刺さる=当たる=予告が消え切る。 */
export interface MiguelSwordRainSword extends MiguelSwordRainPoint {
  startAt: number;
  impactAt: number;
  /** 当たりの半径(予約した時点のテーブル値。紫の円も同じ値を読む)。 */
  radius: number;
  /** 見た目: 落下の時間・降り始めの高さ・刺さった後の揺れ(振れ幅rad/減衰ms)・傾き(rad)。 */
  fallMs: number;
  dropPx: number;
  wobbleRad: number;
  wobbleDecayMs: number;
  tilt: number;
}
/** store に積む形(持ち主と威力を焼く=持ち主が倒れても当たりの値は変わらない)。 */
export interface MiguelSwordRainLive extends MiguelSwordRainSword {
  /** 1本ごとの通し番号(描画のスプライトの鍵・同じ点に2本落ちても取り違えない)。 */
  id: number;
  enemyId: string;
  damage: number;
  /** 当たりを積んだか(1本につき1回)。 */
  landed?: boolean;
}

/** 体力と専用CDから、剣雨十字を出せるか。 */
export const miguelSwordRainReady = (
  health: number, maxHealth: number, now: number, readyAt: number | undefined,
): boolean => maxHealth > 0 && health <= maxHealth * MIGUEL_SWORDRAIN_HP_FRAC && now >= (readyAt ?? 0);

/**
 * chase中の技選択(剣雨十字込み)。剣雨十字が出せない時は既存の pickMiguelMove と1バイトも変わらない。
 * ★出せる時は先に振る(newMovePreRoll=全新技共通の確率・社長指示2026-11-30「ちゃんとバラして」)。外れたら既存の抽選をそのまま通す。
 */
export const pickMiguelMoveWithRain = (
  distance: number,
  dashReady: boolean,
  rainReady: boolean,
  rand: () => number = Math.random,
  history: NewMoveHistory = NEW_MOVE_HISTORY_NONE,
): MiguelMove | 'swordrain' => {
  if (newMovePreRoll({ ready: rainReady, ...history, rand })) return 'swordrain';
  return pickMiguelMove(distance, dashReady, rand);
};

const minDistTo = (p: MiguelSwordRainPoint, pts: readonly MiguelSwordRainPoint[]): number =>
  pts.reduce((m, q) => Math.min(m, Math.hypot(p.x - q.x, p.y - q.y)), Infinity);

/**
 * 落下点。center/arenaRadius=拘束サークル。count/radius の既定はテーブルの今の値。
 * - 全部、当たりの円がサークルの内側に収まる(中心が arenaRadius − 半径 以内)。
 * - 先頭の NEAR_COUNT 本は溜め開始時のプレイヤーから NEAR_RADIUS 以内(必ず避ける動きが要る)。
 * - 剣どうしは最小間隔(2×半径)以上離す(何度引いても置けない時だけ、一番離れた候補を採る=本数は必ず count)。
 * 返す配列の並び: [近い本, 残り]。
 */
export const planMiguelSwordRainPoints = (
  center: MiguelSwordRainPoint, arenaRadius: number, player: MiguelSwordRainPoint,
  rand: () => number = Math.random,
  count: number = SR().count, radius: number = SR().radius,
): MiguelSwordRainPoint[] => {
  const n = Math.max(1, Math.round(count));
  const spacing = miguelSwordRainMinSpacing(radius);
  const maxR = Math.max(0, arenaRadius - radius);
  // 近くの剣はプレイヤーの周りで引き、サークルの外へ出た候補は捨てる(縁ぎわに立っていても内側の点は必ずある)。
  // プレイヤーがサークルの外に居る時だけ(拘束中は起きない保険)、狙いの中心を縁の内側へ寄せる。
  const prx = player.x - center.x, pry = player.y - center.y;
  const pd = Math.hypot(prx, pry);
  const aim = pd > arenaRadius && pd > 0
    ? { x: center.x + (prx / pd) * maxR, y: center.y + (pry / pd) * maxR }
    : { x: player.x, y: player.y };
  const aimFallback = pd > maxR && pd > 0
    ? { x: center.x + (prx / pd) * maxR, y: center.y + (pry / pd) * maxR }
    : { x: player.x, y: player.y };
  const inside = (p: MiguelSwordRainPoint): boolean => Math.hypot(p.x - center.x, p.y - center.y) <= maxR + 1e-6;
  const pts: MiguelSwordRainPoint[] = [];
  const place = (sample: () => MiguelSwordRainPoint, fallback: MiguelSwordRainPoint): void => {
    let best: MiguelSwordRainPoint | null = null, bestD = -1;
    for (let i = 0; i < 600; i++) { // 技の開始に1回だけ(14秒に1回)=重さは無視できる
      const p = sample();
      if (!inside(p)) continue;
      const d = minDistTo(p, pts);
      if (d >= spacing) { pts.push(p); return; }
      if (d > bestD) { best = p; bestD = d; }
    }
    pts.push(best ?? fallback);
  };
  const near = Math.min(n, MIGUEL_SWORDRAIN_NEAR_COUNT);
  for (let i = 0; i < near; i++) {
    place(() => {
      const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * MIGUEL_SWORDRAIN_NEAR_RADIUS;
      return { x: aim.x + Math.cos(a) * d, y: aim.y + Math.sin(a) * d };
    }, aimFallback);
  }
  for (let i = near; i < n; i++) {
    place(() => {
      const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * maxR;
      return { x: center.x + Math.cos(a) * d, y: center.y + Math.sin(a) * d };
    }, { x: center.x, y: center.y });
  }
  return pts;
};

/**
 * 時刻。予告は全部が技の開始 t0 に出る(=縦払いの赤と同時に紫が並ぶ)。
 * 命中は t0+WINDUP 〜 t0+WINDUP+spreadMs の間にばらける(両端は固定・間はゆらぎ付きで単調)。
 * 剣ごとに自分の命中(impactAt=予告が消え切る)を別々に持つ(赤い予告の掟③=1本の予告で複数の命中をまとめない)。
 */
export const planMiguelSwordRainTimes = (
  t0: number, rand: () => number = Math.random,
  count: number = SR().count, spreadMs: number = SR().spreadMs,
): { startAt: number; impactAt: number }[] => {
  const n = Math.max(1, Math.round(count));
  const step = n > 1 ? Math.max(0, spreadMs) / (n - 1) : 0;
  const out: { startAt: number; impactAt: number }[] = [];
  for (let i = 0; i < n; i++) {
    // 中の本は自分の枠の中で ±35% 揺らす(等間隔に落とさない・順番は崩さない)。
    const jitter = i === 0 || i === n - 1 ? 0 : (rand() - 0.5) * 0.7;
    out.push({ startAt: t0, impactAt: t0 + MIGUEL_SWORDRAIN_WINDUP_MS + (i + jitter) * step });
  }
  return out;
};

const between = (r: readonly [number, number], u: number): number => r[0] + (r[1] - r[0]) * u;

/** 落下点・時刻・見た目のばらつきを組んだ予約。近い本がいつ降るかも混ぜる(先頭に固めない)。 */
export const planMiguelSwordRain = (
  t0: number, center: MiguelSwordRainPoint, arenaRadius: number, player: MiguelSwordRainPoint,
  rand: () => number = Math.random,
): MiguelSwordRainSword[] => {
  const { count, radius, spreadMs } = SR();
  const pts = planMiguelSwordRainPoints(center, arenaRadius, player, rand, count, radius);
  const times = planMiguelSwordRainTimes(t0, rand, pts.length, spreadMs);
  const shuffled = (): number[] => {
    const o = pts.map((_, i) => i);
    for (let i = o.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [o[i], o[j]] = [o[j], o[i]];
    }
    return o;
  };
  // 点の並びを混ぜる。時刻の並び(早い順)はそのまま。
  const order = shuffled();
  // 大きく傾ける本(BIG_TILT_COUNT 本)を選ぶ。
  const bigTilt = new Set(shuffled().slice(0, MIGUEL_SWORDRAIN_BIG_TILT_COUNT));
  return times.map((t, i) => {
    const side = rand() < 0.5 ? -1 : 1;
    const tilt = bigTilt.has(i)
      ? side * MIGUEL_SWORDRAIN_BIG_TILT_RAD * (0.85 + 0.15 * rand())
      : (rand() * 2 - 1) * MIGUEL_SWORDRAIN_SMALL_TILT_RAD;
    return {
      ...pts[order[i]], startAt: t.startAt, impactAt: t.impactAt, radius,
      fallMs: between(MIGUEL_SWORDRAIN_FALL_MS_RANGE, rand()),
      dropPx: between(MIGUEL_SWORDRAIN_DROP_PX_RANGE, rand()),
      wobbleRad: between(MIGUEL_SWORDRAIN_WOBBLE_RAD_RANGE, rand()),
      wobbleDecayMs: between(MIGUEL_SWORDRAIN_WOBBLE_DECAY_MS_RANGE, rand()),
      tilt,
    };
  });
};

/** 予告の進み(0=溜めの開始で出る → 1=刺さる瞬間に消え切る)。描画が読む。範囲外は null(描かない)。 */
export const miguelSwordRainTelegraphProg = (s: { startAt: number; impactAt: number }, now: number): number | null =>
  now < s.startAt || now >= s.impactAt ? null : (now - s.startAt) / Math.max(1, s.impactAt - s.startAt);

/** この剣の見た目が終わったか(刺さって、残り+フェードも終わった=予約を片付けてよい)。 */
export const miguelSwordRainSwordDone = (s: { impactAt: number }, now: number): boolean =>
  now >= s.impactAt + MIGUEL_SWORDRAIN_LINGER_MS + MIGUEL_SWORDRAIN_FADE_MS;

/** 全部終わったか。 */
export const miguelSwordRainDone = (swords: readonly { impactAt: number }[], now: number): boolean =>
  swords.every(s => miguelSwordRainSwordDone(s, now));

/**
 * 1フレームぶんの消化(純関数)。刺さる時刻を越えた剣を landed にして「今積む当たり」を返し、
 * 見た目が終わった剣を外す。何も変わらなければ next は同じ配列(参照)を返す=store を書かない判断に使える。
 */
export const stepMiguelSwordRain = (
  swords: readonly MiguelSwordRainLive[], now: number,
): { next: readonly MiguelSwordRainLive[]; due: MiguelSwordRainLive[] } => {
  if (swords.length === 0) return { next: swords, due: [] };
  const due = swords.filter(sw => !sw.landed && now >= sw.impactAt);
  const anyDone = swords.some(sw => sw.landed && miguelSwordRainSwordDone(sw, now));
  if (due.length === 0 && !anyDone) return { next: swords, due };
  const next = swords
    .filter(sw => !(sw.landed && miguelSwordRainSwordDone(sw, now)))
    .map(sw => (!sw.landed && now >= sw.impactAt ? { ...sw, landed: true } : sw));
  return { next, due };
};
