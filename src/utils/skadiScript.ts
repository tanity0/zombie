// PACING_PUZZLE.md §6.28-9 バッチM58: スカジ(stage-4 深層)の技選択=純関数。
// レンダラ非依存・store非依存(useGameLoop.ts からのみ import される。giantScript.tsと同じ流儀)。
// 数値の根拠は PACING_PUZZLE.md §6.28-9 を参照。
//
// 単位: 「壁時計系」(§6.28-1-0)。ここに書くmsは実効msそのもの。
// ==== v0.25.2609(ボス動き横断監査・バッチ1「死に技の解放」) ====================================
// 旧実装の問題(純関数掃引20,000回で実測):
//   - 密着帯で **「候補なし」50% / ice25% / blade25%**。dash/burst/radialは帯ゲートで完全に死んでいた
//     (スカジの中立は moveToward()=直進で速度90×1.2=108 > プレイヤー104.4=必ず密着へ張り付くため)。
//   - **Phase3は cage 100%**(cageが最優先の早期returnで、CD明けの瞬間に必ず選ばれる)。
// 対策: 城ボス裁定(BOSS_RANGE_REWORK.md v0.25.2455)の「ゾーン×重み表」を適用し、
// 「cageの無条件優先」と「氷攻撃50%の専用ロール」を**重みへ畳み込む**(抽選の入口を1本にする)。
import { pickComboFollowup, phaseForHealth, pickWeightedMove, bossZoneForDistance, type BossMoveWeights } from './bossScript';
import { newMovePreRoll, NEW_MOVE_HISTORY_NONE, type NewMoveHistory } from './newMovePreRoll';

export type SkadiMove = 'ice' | 'blade' | 'dash' | 'burst' | 'radial' | 'cage' | 'lattice' | 'volley';

// 3相(§6.28-9フェーズ表): Phase1=100〜70% / Phase2=70〜35% / Phase3=35〜0%。
export const SKADI_PHASE_HP_THRESHOLDS = [0.7, 0.35] as const;
export const skadiPhaseForHealth = (healthFrac: number): 1 | 2 | 3 =>
  phaseForHealth(healthFrac, SKADI_PHASE_HP_THRESHOLDS) as 1 | 2 | 3;

// 連携確率: Phase2=50% / Phase3=60%(§6.28-9フェーズ表・不変)。
export const skadiComboChance = (phase: 1 | 2 | 3): number => (phase >= 3 ? 0.6 : 0.5);

// ==== 6技×距離ゾーンの重み表(v0.25.2609) ====================================================
// 是正の狙い:
//   - 密着の「候補なし50%」を消す(重み表なので候補ゼロにならない)。密着は ice33/blade33/burst17/radial17。
//   - ice/blade は §6.28-9 どおり全帯。合計重みが各ゾーンでおよそ半分=旧 SKADI_ATTACK_CHANCE=0.5
//     (社長指示済みの値)の意味を**重みの配分として保存**する。
//   - burst/radial の帯ゲート(旧320〜620のみ)を撤廃し、密着・遠でも薄く出す=張り付きの安全地帯を消す。
//   - dash は追いつき技として遠で優先(城ボス準拠)。
//   - cage は Phase3 のみ(下の skadiMoveWeight のフェーズ制約)。旧「無条件で最優先」から
//     **重み12(≒11%)**へ格下げ。実頻度は CD 12秒(SKADI_CAGE_CD_MS)が引き続き主に決める。
export const SKADI_MOVE_WEIGHTS: BossMoveWeights<SkadiMove> = {
  ice:    { melee: 30, near: 25, mid: 20, far: 15 },
  blade:  { melee: 30, near: 25, mid: 20, far: 15 },
  burst:  { melee: 15, near: 20, mid: 25, far: 10 },
  radial: { melee: 15, near: 20, mid: 25, far: 15 },
  dash:   { melee: 0,  near: 0,  mid: 20, far: 55 },
  cage:   { melee: 12, near: 12, mid: 12, far: 12 },
  // ★氷の格子(research/SKADI_LATTICE.md・社長指示2026-10-02): 相手の位置に出る技=どの距離でも出す。CD は呼び出し側(readyAt)。
  lattice: { melee: 15, near: 20, mid: 25, far: 25 },
  // ★氷の連射(社長指示2026-11-30「弾を10発連射しながら、3発に一回、氷刃を飛ばす技」): Phase2から(下の skadiMoveWeight)。
  volley: { melee: 10, near: 15, mid: 20, far: 15 },
};

/** 技×距離×フェーズ→実効重み。cageはPhase3限定(§6.28-9)。 */
export const skadiMoveWeight = (
  move: SkadiMove,
  distance: number,
  phase: 1 | 2 | 3,
  weights: BossMoveWeights<SkadiMove> = SKADI_MOVE_WEIGHTS,
): number => {
  if (move === 'cage' && phase < 3) return 0; // 氷結の檻はPhase3で解禁(従来どおり)
  if (move === 'volley' && phase < 2) return 0; // 氷の連射はPhase2で解禁
  return weights[move][bossZoneForDistance(distance)];
};

/** 各技の適格判定=「現在ゾーンの実効重み>0」(旧ハードゲートの後継)。 */
export const skadiMoveEligible = (move: SkadiMove, distance: number, phase: 1 | 2 | 3): boolean =>
  skadiMoveWeight(move, distance, phase) > 0;

const ALL_MOVES: SkadiMove[] = ['ice', 'blade', 'dash', 'burst', 'radial', 'cage', 'lattice', 'volley'];

/** 新技(氷の連射)をいま出せるか: CD明け+Phase2以降(=重み>0)。 */
export const skadiVolleyPickable = (distance: number, phase: 1 | 2 | 3, ready: Record<SkadiMove, boolean>): boolean =>
  ready.volley && skadiMoveWeight('volley', distance, phase) > 0;

/**
 * CD明けかつ現在ゾーンの重み>0の技から重み比例で1つ。該当無しはnull。
 * ★氷の連射は重みの山に混ぜず、出せる時は先に振る(newMovePreRoll・社長指示2026-11-30「ちゃんとバラして」)。
 * 外れたら連射を抜いた山で今までどおり引く。
 */
export const pickSkadiMove = (
  distance: number,
  phase: 1 | 2 | 3,
  ready: Record<SkadiMove, boolean>,
  rand: () => number = Math.random,
  history: NewMoveHistory = NEW_MOVE_HISTORY_NONE,
): SkadiMove | null => {
  const ok = skadiVolleyPickable(distance, phase, ready);
  if (newMovePreRoll({ ready: ok, ...history, rand })) return 'volley';
  // 外れて残りの山が空(ほかの技が全部閉じている)なら連射を出す。
  return pickWeightedMove(ALL_MOVES, m => skadiMoveWeight(m, distance, phase), { ...ready, volley: false }, rand) ?? (ok ? 'volley' : null);
};

// Phase2以降の2連携(§6.28-9): 氷塊→氷刃(逃げた先へ刃) / 突進→氷塊(終点に置く)。
export const SKADI_COMBO_FOLLOWUP: Partial<Record<SkadiMove, SkadiMove>> = {
  ice: 'blade',
  dash: 'ice',
};

export const pickSkadiCombo = (
  justFinished: SkadiMove,
  phase: 1 | 2 | 3,
  distance: number,
  rand: () => number = Math.random,
): SkadiMove | null => {
  if (phase < 2) return null;
  return pickComboFollowup(justFinished, SKADI_COMBO_FOLLOWUP, skadiComboChance(phase), m => skadiMoveEligible(m, distance, phase), rand);
};

// ==== 氷の連射(volley・社長指示2026-11-30) =====================================================
// 弾3連(burst)と同じ弾・同じ狙い・同じ間隔で SKADI_VOLLEY_SHOTS 発。SKADI_VOLLEY_BLADE_EVERY 発ごと
// (3・6・9発目)に、その弾と**同じ時刻に**氷の刃(blade)と同じ刃を1本飛ばす。
// 刃は置いてから bladeDelayMs 後に飛ぶ(既存の blade と同じ)ので、置く時刻=飛ぶ時刻−bladeDelayMs。
// 時刻はすべて「1発目の時刻 t0」から引く(積み上げない=刃と弾がずれない)。
export const SKADI_VOLLEY_SHOTS = 10;
export const SKADI_VOLLEY_BLADE_EVERY = 3;
/** CD(溜めの頭から数える。潰されても残る=格子と同じ作法)。 */
export const SKADI_VOLLEY_CD_MS = 8000; // 10→8秒(社長指示2026-11-30「ちゃんとバラして」)

/** k 発目(1始まり)の発射時刻。 */
/** 10発目の直前の間隔だけ長くする(溜めの一拍・クリエイティブ監査2026-11-30)。 */
export const SKADI_VOLLEY_LAST_GAP_MS = 700;

/** k 発目(1始まり)の発射時刻。最後の1発(k === shots)だけ直前の間隔が lastGapMs。 */
export const skadiVolleyShotAt = (
  t0: number, k: number, gapMs: number,
  lastGapMs: number = SKADI_VOLLEY_LAST_GAP_MS, shots: number = SKADI_VOLLEY_SHOTS,
): number => (k >= shots && shots >= 2 ? t0 + (shots - 2) * gapMs + lastGapMs : t0 + (k - 1) * gapMs);

/** 刃を一緒に飛ばす発(1始まり)。10発・3発ごと → [3, 6, 9]。 */
export const skadiVolleyBladeShots = (
  shots: number = SKADI_VOLLEY_SHOTS, every: number = SKADI_VOLLEY_BLADE_EVERY,
): number[] => {
  const out: number[] = [];
  if (every <= 0) return out;
  for (let k = every; k <= shots; k += every) out.push(k);
  return out;
};

export interface SkadiVolleyBlade {
  /** 一緒に飛ぶ弾(1始まり)。 */
  shot: number;
  /** 刃を置く時刻(=刃の赤い予告の基準。既存の blade と同じく launchAt の手前から流れる)。 */
  spawnAt: number;
  /** 刃が飛ぶ時刻=その弾の発射時刻=刃の赤い予告が消え切る時刻。 */
  launchAt: number;
}

/**
 * 氷の連射の段取り。`windupStart`=溜め(aim-burst)の頭、`t0`=1発目の時刻(=溜めの終わり)。
 * 刃を置く時刻は溜めの頭より前へは行かない(既定値=置いてから1000ms・弾の間隔500msなら3発目の刃は1発目と同時に置く)。
 */
export const skadiVolleyPlan = (
  windupStart: number, t0: number, gapMs: number, bladeDelayMs: number,
  shots: number = SKADI_VOLLEY_SHOTS, every: number = SKADI_VOLLEY_BLADE_EVERY,
): { shotAt: number[]; blades: SkadiVolleyBlade[] } => {
  const shotAt: number[] = [];
  for (let k = 1; k <= shots; k++) shotAt.push(skadiVolleyShotAt(t0, k, gapMs, SKADI_VOLLEY_LAST_GAP_MS, shots));
  const blades = skadiVolleyBladeShots(shots, every).map(shot => {
    const launchAt = skadiVolleyShotAt(t0, shot, gapMs, SKADI_VOLLEY_LAST_GAP_MS, shots);
    return { shot, launchAt, spawnAt: Math.max(windupStart, launchAt - bladeDelayMs) };
  });
  return { shotAt, blades };
};

// ==== 体力が半分を切ったら氷塊と氷の刃を同時に(社長指示2026-11-30) ============================
// 「体力が半分を切ると、氷の刃と氷塊を同時に放つ」。ice か blade が選ばれたら、もう一方も同じ溜めから同時に始める。
// 予告・判定・数・間隔はそれぞれ今の ice / blade のまま(呼び手が両方の置き方をそのまま走らせる)。
export const SKADI_TWIN_HP_FRAC = 0.5;

/** この技を「氷塊+氷の刃の同時」にするか(体力が半分**未満**で、ice か blade の時だけ)。 */
export const skadiTwinIceBlade = (move: SkadiMove, hpFrac: number): boolean =>
  (move === 'ice' || move === 'blade') && hpFrac < SKADI_TWIN_HP_FRAC;

/**
 * 同時に出した後の台本から ice / blade を抜く(同時に出したので、台本で続けて出すと二重になる)。
 * 例: ice の台本 [dash, blade] → [dash] / blade の台本 [burst, ice] → [burst]。
 */
export const skadiTwinQueue = (queue: readonly string[]): string[] =>
  queue.filter(m => m !== 'ice' && m !== 'blade');

// ==== 小技の後の待ちを短く(社長指示2026-11-30「小技の後の待ちを約0.6倍に」) =====================
// 弾3連・全方位・氷の刃・氷の連射の後だけ、次の技までの待ち(bossNeutralDelayMs)を0.6倍。
// 大技(cage・lattice・dash・ice)と、氷塊+氷の刃の同時('ice+blade')の後は今のまま。
export const SKADI_SMALL_MOVE_NEUTRAL_MULT = 0.6;
const SKADI_SMALL_MOVES: ReadonlySet<string> = new Set<SkadiMove>(['burst', 'radial', 'blade', 'volley']);

/** 直前に出した技 → 次の技までの待ちの倍率。記録が無い・知らない技は1(今のまま)。 */
export const skadiNeutralDelayMult = (lastMove: string | undefined, afterCounter = false): number =>
  // カウンターで技を止めた後は掛けない(プレイヤーが取った反撃の時間=体力半分未満のCD7割と同じ考え方)。
  !afterCounter && lastMove !== undefined && SKADI_SMALL_MOVES.has(lastMove) ? SKADI_SMALL_MOVE_NEUTRAL_MULT : 1;

// ==== 見た目(クリエイティブ監査2026-11-30)=判定・時刻は変えない描画のための値 ===================
/** 撃つたびの体の反動(狙いの逆へ・px)。刃が飛ぶ発は大きく沈む。10発目は最大。 */
export const SKADI_VOLLEY_RECOIL_PX = 4;
export const SKADI_VOLLEY_RECOIL_BLADE_PX = 13;
export const SKADI_VOLLEY_RECOIL_BLADE_SINK_PX = 6;
export const SKADI_VOLLEY_RECOIL_RETURN_MS = 120;
/** k 発目の反動(後ろへ px・縦の沈み px)。 */
export const skadiVolleyRecoil = (k: number, shots: number = SKADI_VOLLEY_SHOTS, every: number = SKADI_VOLLEY_BLADE_EVERY): { backPx: number; sinkPx: number } =>
  (k >= shots || (every > 0 && k % every === 0))
    ? { backPx: SKADI_VOLLEY_RECOIL_BLADE_PX, sinkPx: SKADI_VOLLEY_RECOIL_BLADE_SINK_PX }
    : { backPx: SKADI_VOLLEY_RECOIL_PX, sinkPx: 0 };
/** 反動の戻り(1=押し切った直後 → 0=戻った)。ease-out(出だしが速く、止まり際がゆっくり)。 */
export const skadiRecoilAmount = (sinceMs: number, returnMs: number = SKADI_VOLLEY_RECOIL_RETURN_MS): number => {
  if (!(sinceMs >= 0) || sinceMs >= returnMs) return 0;
  const u = sinceMs / returnMs;
  return (1 - u) * (1 - u);
};
/** 連射の刃の出方: 置いてから200msで透明度0→1倍(既存の薄さまで)・外側10pxから滑り込む(ease-out)。 */
export const SKADI_VOLLEY_BLADE_IN_MS = 200;
export const SKADI_VOLLEY_BLADE_IN_PX = 10;
export const skadiBladeSlideIn = (sinceMs: number): { alpha: number; offPx: number } => {
  const u = Math.max(0, Math.min(1, sinceMs / SKADI_VOLLEY_BLADE_IN_MS));
  const e = 1 - (1 - u) * (1 - u);
  return { alpha: e, offPx: SKADI_VOLLEY_BLADE_IN_PX * (1 - e) };
};
/** 刃が飛ぶ瞬間の蹴り出し(刃の向きへ px)。100msで8pxへ ease-out、その後150msで0へ戻す(線から離れたままにしない)。 */
export const SKADI_BLADE_KICK_PX = 8;
export const skadiBladeLaunchKick = (sinceLaunchMs: number): number => {
  if (!(sinceLaunchMs >= 0)) return 0;
  if (sinceLaunchMs < 100) { const u = sinceLaunchMs / 100; return SKADI_BLADE_KICK_PX * (1 - (1 - u) * (1 - u)); }
  if (sinceLaunchMs < 250) { const u = (sinceLaunchMs - 100) / 150; return SKADI_BLADE_KICK_PX * (1 - u * u); }
  return 0;
};

// ==== 体力半分未満の同時: 刃の1本目を氷塊の1個目から遅らせる(クリエイティブ監査2026-11-30) ====
export const SKADI_TWIN_BLADE_FIRST_DELAY_MS = 300;

// ==== ノックバックで止まった間、氷の連射・同時の時計を後ろへずらす ==============================
/**
 * 裏ボスのノックバックの枝(kbOnlyStop)は技の時計を止まった分だけ後ろへずらす。氷の連射の1発目の時刻・溜めの頭・
 * 同時の次の刃の時刻と、このボスが置いたまだ飛んでいない刃の発射時刻も同じだけずらす(ずらさないと、明けた瞬間に
 * 弾と刃の時刻が食い違い、赤い予告の「消え切る=当たる」が崩れる)。
 */
export const skadiKbShift = <B extends { enemyId: string; launched: boolean; launchAt: number }>(
  boss: { id: string; skadiVolleyT0?: number; skadiVolleyStartAt?: number; skadiTwinBladeNextAt?: number },
  blades: readonly B[], dtMs: number,
): { patch: { skadiVolleyT0?: number; skadiVolleyStartAt?: number; skadiTwinBladeNextAt?: number }; blades: B[] | null } => {
  const patch: { skadiVolleyT0?: number; skadiVolleyStartAt?: number; skadiTwinBladeNextAt?: number } = {};
  if (boss.skadiVolleyT0 !== undefined) patch.skadiVolleyT0 = boss.skadiVolleyT0 + dtMs;
  if (boss.skadiVolleyStartAt !== undefined) patch.skadiVolleyStartAt = boss.skadiVolleyStartAt + dtMs;
  if (boss.skadiTwinBladeNextAt !== undefined) patch.skadiTwinBladeNextAt = boss.skadiTwinBladeNextAt + dtMs;
  let changed = false;
  const next = blades.map(b => {
    if (b.enemyId !== boss.id || b.launched) return b;
    changed = true;
    return { ...b, launchAt: b.launchAt + dtMs };
  });
  return { patch, blades: changed ? next : null };
};
