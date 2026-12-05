import type { Enemy, EnemyType } from '../types/game';
import { lakeLordDamageMult, LAKE_LORD_POSTURE } from './lakeLordScript'; // 湖の主(research/LAKE_LORD.md)
import { isEngageableBoss } from './bossEngagement';
import { hasStrongIndividualMark, isBountyType, isGuardianPhantom } from './enemyUtils';
import { REAPER2_CONFIG } from '../config/reaper'; // PACING_PUZZLE.md §14-4-5(?rp2post=)
// DPSシミュレーション(開発用): 計測の口だけ(値は変えない)。sim でなければ呼ばない=本編は1bitも変わらない。
import { dpsSimHooks, isDpsSimRun, type DpsSimPostureEvent } from './dpsSimFlag';
// ★削りの台帳(research/dps-sim/POSTURE_SPEC.md): 削りの%・カウンターの重みは postureChip.ts の1か所。
import {
  counterChip, counterMoveKeyOf, counterWeightOf, type CounterSubject, type PostureChip,
} from './postureChip';

// 社長指示v0.25.3295「パンプキンなどの強敵にも紫システムだけ追加」: 交戦ボスに加え、この強敵2体
// (isBossTypeだがボス交戦システム=カメラ/湧き制御を持たない)も体勢値→紫の完全気絶を持つ。
// **「だけ」の意味**: クリ減速(usesBossCrit)・ボスカメラ・湧きリラックス(isEngageableBoss)には
// 入れない。体勢値の蓄積と紫だけをこの表で足す。
//
// PACING_PUZZLE.md §14-4-2(新死神・社長裁定2026-08-28「体勢値あり」): 死神も同じ理由でここへ追加する。
// bossEngagement.tsが明示的に「死神はisEngageableBossへ入れない」と裁定している
// (深層に居る間ずっと湧いている可能性があり、ボス交戦の湧きリラックス/カメラへ入れると
// ペーシング設計が壊れる=既存の意図的な除外)。体勢値だけが欲しいこの型がまさにその用途。
//
// CLAUDE.md「敵の仕様は種類(区分)で固める」(社長指示2026-08-28): 強個体区分(driller/logger)には
// 区分の仕様が全部付く=体勢値もその1つ。検収監査で未登録だった穴の補修(区分整合。パンプキンだけ
// 付いていた状態を是正)。体勢量は既存エリートと同じ60(下のbossPostureMax「強敵区分」分岐に
// 相乗り=専用の値を発明しない)。
export const POSTURE_ELITE_TYPES = new Set<EnemyType>(['pumpkin', 'lab-zombie-3', 'reaper', 'driller', 'logger']);

/**
 * ★この個体は強個体の区分か(型が強個体 || 個体の印=赤い個体・宿敵)。ボス級の型は false(=強個体より上・別の判定)。
 * 個体の印の定義は enemyUtils の `hasStrongIndividualMark` 1本。
 */
export const isStrongIndividual = (e: { type: EnemyType; colorTier?: Enemy['colorTier']; isNamed?: boolean }): boolean =>
  POSTURE_ELITE_TYPES.has(e.type) || hasStrongIndividualMark(e);

/** 体勢システムの判定に必要な最小形(タイプ+色ティア+宿敵)。★v0.25.3547で色が入ったため型で受けない。 */
export type PostureSubject = Pick<Enemy, 'type' | 'colorTier' | 'isNamed'>;

/**
 * 体勢値(→紫の完全気絶)を持つか。
 *
 * ★v0.25.3547(社長裁定「強個体です」): **赤い個体を追加**。引数を `EnemyType` から
 * 「タイプ+色ティア」へ広げたのはこのため——赤は型ではなく**個体の色**なので、型だけでは判定できない。
 * 対象は**ピークの確定赤に限らず、すべての赤い個体**(深いエリアの色抽選で出た赤も同じ)。
 * 色で2種類の赤を作るとプレイヤーに説明できないため。
 */
/**
 * 未起爆の遅延ヒット(=まだ発生していない技の一部。三連射の三拍目・滑空二撃目・氷・爪痕・血溜まりの
 * 未着弾ぶん)だけを捨て、起爆済み(burst=true=床として世界に出た危険物)は残す共通規則。
 * 使う場面は2つ——①紫(体勢ブレイク・v0.25.3037裁定「技そのものはキャンセル・世界に出た危険物は残す」)
 * ②カウンター/気絶の技中断(v0.25.4081・社長報告「まだ技エフェクトがカウンターで残ってる。例えば
 * 城5の3連打ち」——中断はaiPhaseとCDだけ処理して予約済みの三拍目を残しており、気絶中は消化ループも
 * 早期returnで止まるため、帯が凍って残り気絶明けに発火していた)。同じ式を2箇所に書かない。
 */
export const keepBurstDelayedHits = (hits: NonNullable<Enemy['giantDelayedHits']>): Enemy['giantDelayedHits'] =>
  hits.filter(h => h.burst === true);

export const usesPostureSystem = (e: PostureSubject): boolean =>
  // ★research/GHOST_BOSS.md v5/v6(社長裁定「そもそも紫ゲージ無くす」): 幻影は**体勢値を持たない**。
  // プレイヤーには体勢値が無いので、持たせると「全て同条件」が成立しない(紫の5秒フルスタンが
  // 裁定「殴り続けても止まらない」を裏口から壊す)。ここ1箇所で外すと、紫ゲージUI・ブレイク・
  // 紫の報酬予算・5倍処刑は全て postureBoss ガード経由で自動的に出なくなる。
  !isGuardianPhantom(e.type)
  // ★強個体の区分(型・赤い個体・宿敵=社長指示2026-11-14「宿敵化した敵は強個体化」)は isStrongIndividual 1本。
  && (isEngageableBoss(e.type) || isStrongIndividual(e)
    // research/MUTANT_HERO.md §10a: 英雄はボス戦の判定(ENGAGEABLE)の外だが、ボス級の体勢値(紫・処刑)は付ける=名指しで足す。
    || e.type === 'mutant-hero'
    // research/LIBERTY_HORDE.md §7: 解放軍群の旗手も同じ(ボス級・ENGAGEABLE の外)。
    || e.type === 'mutant-liberty'
    // research/ASTRONAUT_HORDE.md: 宇宙飛行群も同じ(ボス級・ENGAGEABLE の外)。
    || e.type === 'mutant-astro'
    // research/WRAITH_MUTANT.md: 亡霊も同じ(ボス級・ENGAGEABLE の外)。
    || e.type === 'mutant-wraith'
    // research/LAKE_LORD.md §8-4: 湖の主も同じ(ボス級・ENGAGEABLE の外)。
    || e.type === 'lake-lord');

/**
 * 当たりの種類(カウンターの旗・対人の体勢 pvpPosture の削り・計測の分類に使う)。
 * ★ボスの体勢の削り量はもうこれでは決めない(postureChip.ts の台帳の % で決める=PostureChip)。
 */
export type BossPostureImpact = 'counter' | 'melee' | 'heavy' | 'gun-crit' | 'reflect';

export const BOSS_POSTURE_BREAK_MS = 5000; // v0.25.3036(社長指示「紫は5秒に延長」・旧2200)
export const BOSS_POSTURE_RECOVERY_DELAY_MS = 8000;
export const BOSS_POSTURE_RECOVERY_PER_SEC = 0.03;
export const BOSS_POSTURE_REBREAK_LOCK_MS = 6000;
export const BOSS_BREAK_REWARD_HP_RATIO = 0.20; // 致命の一撃の上乗せ=最大HPの20%(社長指示2026-12-01・旧25%)

// PACING_PUZZLE.md §7-11c-1: 体勢チップの実機テスト用ツマミ。`?posturechip=<倍率>`で全発生源
// (カウンター/強攻撃/銃クリ/打返し/近接)へ一括で乗算する。適用点はここ(bossPosture適用点)1箇所
// のみ=呼び出し側(damageEnemy/カウンター各種/近接各種)は無改修。既定=1(現行どおり)。
export const DEFAULT_POSTURE_CHIP_MULT = 1;

/** 純関数: URLパラメータ生値→体勢チップ倍率(空/NaN/負値は既定1へフォールバック)。 */
export const parsePostureChipMult = (raw: string | null | undefined): number => {
  if (raw === null || raw === undefined || raw === '') return DEFAULT_POSTURE_CHIP_MULT;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : DEFAULT_POSTURE_CHIP_MULT;
};

const POSTURE_CHIP_MULT = typeof window === 'undefined'
  ? DEFAULT_POSTURE_CHIP_MULT
  : parsePostureChipMult(new URLSearchParams(window.location.search).get('posturechip'));

/** ★SAME_ARENA §9: 対人の体勢削り(pvpPosture)にも同じ `?posturechip=` を掛ける(手綱を1本に保つ)。 */
export const postureChipMult = (): number => POSTURE_CHIP_MULT;


export const bossPostureMax = (e: PostureSubject): number => {
  const type = e.type;
  // ★v0.25.3547: 赤い個体も強個体なので**同じ60**。格ごとに1つの数字にしておく(赤専用のティアを
  // 作らない)。ただし型の強個体区分より先に見る=赤いパンプキンでも60で変わらない。
  // 宿敵(isNamed)も同じ印で60(社長指示2026-11-14「宿敵化した敵は強個体化」・印の定義は hasStrongIndividualMark)。
  if (hasStrongIndividualMark(e)) return 60; // 叩き台(強個体の既存値と同値)
  // PACING_PUZZLE.md §14-4-5(?rp2post=): 死神本体の体勢値は専用ツマミで調整(POSTURE_ELITE_TYPESの
  // 60分岐より先に見る=強敵区分と同値に埋没させない)。
  if (type === 'reaper') return REAPER2_CONFIG.bodyPosture;
  if (POSTURE_ELITE_TYPES.has(type)) return 60; // 強敵区分(pumpkin/lab-zombie-3/driller/logger。v0.25.3295叩き台・城ボス80より軽い)
  if (type === 'giantbat') return 80;
  if (type === 'mimir' || type === 'jormungand' || type === 'skadi' || type === 'thor') return 120;
  // PACING_PUZZLE.md §6.38 v6 D-2(賞金首): パンプキン基準(60)×1.5=90(叩き台・実機調整前提)。
  // POSTURE_ELITE_TYPESには入れない(usesPostureSystemはisEngageableBoss経由で既に付くため。
  // 入れると60分岐に当たって×1.5にならない=このif分岐を専用に足す)。
  if (isBountyType(type)) return 90;
  if (type === 'mutant-hero') return 90; // research/MUTANT_HERO.md §1: 賞金首と同じ90
  if (type === 'mutant-liberty') return 90; // research/LIBERTY_HORDE.md §7: 英雄と同じ90
  if (type === 'mutant-astro') return 90; // research/ASTRONAUT_HORDE.md: 解放軍群と同じ90
  if (type === 'mutant-wraith') return 90; // research/WRAITH_MUTANT.md §8 A1: 宇宙飛行群と同じ90
  if (type === 'lake-lord') return LAKE_LORD_POSTURE; // research/LAKE_LORD.md: 裏ボス4体と同じ120(裏ボスの区分・触手への削りは0.5倍)
  return 100;
};

export const bossPostureNow = (enemy: Enemy): number =>
  Math.max(0, Math.min(bossPostureMax(enemy), enemy.bossPosture ?? bossPostureMax(enemy)));

export const isBossPostureBroken = (enemy: Enemy, gameTime: number): boolean =>
  usesPostureSystem(enemy)
  && enemy.bossFullStunUntil !== undefined
  && gameTime < enemy.bossFullStunUntil;

/**
 * ★体勢値の削りのクールダウン(社長指示2026-09-17「**体勢値について、削りに若干のCDを設ける0.3秒くらい。
 * 意図は、ボスの複数弾系へカウンターすると一気に体勢値が削れるのを防ぐ**」)。
 *
 * ボスの弾幕(複数弾)をカウンターで返すと、**1回の入力で弾の数だけ削りが入って**いた
 * ——同じ1アクションなのに、弾が5発なら5回ぶん削れる。**技の性質(弾数)が体勢削りの量を決めてしまう**のは
 * 意図ではないので、**同じ敵への削りは0.3秒に1回まで**にする。
 *
 * ★全ての `impact` に掛ける(counter/melee/heavy/gun-crit/reflect)。弾数由来の多重ヒットは
 * `reflect`/`counter` で起きるが、**近接の多段や爆発の多重ヒットでも同じことが起きうる**ので、
 * 発生源で分けずに「削りそのもの」へ掛ける=規則が1本で済む。
 * ★CDで弾かれた削りは `bossPostureLastDamageAt` を更新しない(=回復の起点を後ろへずらさない)。
 */
export const POSTURE_CHIP_CD_MS = 300;

/**
 * ★協力プレイの体勢の最大値の倍率(社長「協力プレイの時、体勢値を1.6倍にする。」・値と判定は postureChip.postureCoopMult)。
 * 体勢は今どおり「元の最大値(bossPostureMax)」の単位で持ち、1回の削りを倍率で割って減らす
 * (= 最大値が倍率倍になったのと同じ。削りの量は元の最大値×% のまま=崩しに要る量が倍率倍)。
 * この持ち方なので、途中で守護霊が加わる・抜けても**今の体勢の割合は保たれる**(割合=bossPosture/bossPostureMax)。
 * 回復(最大値に対する3%/秒)・関門(75/50/25%)・表示も割合のまま。対人の体勢(pvpPosture)は通らない。
 * 倍率の出どころは store が1回だけ登録する(utils は store を読まない)。未登録=1。
 */
let postureCoopMultSource: () => number = () => 1;
export const setPostureCoopMultSource = (fn: () => number): void => { postureCoopMultSource = fn; };
export const currentPostureCoopMult = (): number => {
  const m = postureCoopMultSource();
  return Number.isFinite(m) && m > 0 ? m : 1;
};

/**
 * 体勢を削る(research/dps-sim/POSTURE_SPEC.md)。削り = 体勢の最大値 × chip.pct%。
 * - chip.pct が 0 以下なら何もしない(待ちも始めない・§6 A1①)。
 * - chip.family='attack' だけが 0.3秒の待ち(POSTURE_CHIP_CD_MS)を見て、待ちを始める(bossPostureChipCdAt)。
 *   待ちの中でも、待ちの間の最大(bossPostureChipCdMaxPct)より大きい削りは差分だけ入る(小さい削りが後の大きい削りを消さない)。
 *   ただし chip.noCd(待ちを見ない攻撃=台帳の POSTURE_ATTACK_NO_CD)は待ちを見ず、始めもしない。
 * - chip.family='counter'(カウンター・打ち返し・受け流し・居合一閃・ミーミルのレーザー止め)は待ちで捨てず、
 *   待ちを始めもしない(§6 A1②)。回復の起点(bossPostureLastDamageAt)はどちらも打つ。
 */
export const applyBossPostureDamage = (
  enemy: Enemy,
  chipIn: PostureChip,
  gameTime: number,
): { patch: Partial<Enemy>; triggered: boolean } | null => {
  // research/LAKE_LORD.md §8-2: 潜っている湖の主の当たり=触手への削りは0.5倍(HP の0.5倍と同じ倍率・入口はここ1か所)。
  const lakeMult = lakeLordDamageMult(enemy.id);
  const chip = lakeMult !== 1 ? { ...chipIn, pct: chipIn.pct * lakeMult } : chipIn;
  if (!usesPostureSystem(enemy)) return null;
  if (!(chip.pct > 0)) return null;
  // DPSシミュレーションの計測(値は変えない・sim 以外は呼ばない)。
  const simNote = isDpsSimRun() ? dpsSimHooks().onPosture : undefined;
  if (isBossPostureBroken(enemy, gameTime)) { simNote?.(postureSimEvent(enemy, chip, gameTime, 'broken')); return null; }
  if (gameTime < (enemy.bossPostureLockUntil ?? 0)) { simNote?.(postureSimEvent(enemy, chip, gameTime, 'lock')); return null; }
  // ★削りの待ち(社長指示2026-09-17・POSTURE_SPEC §6 A1): 同じ敵への攻撃の削りは POSTURE_CHIP_CD_MS に1回まで。
  // カウンターの仲間はこの待ちを見ない(弾の数・多段の後ろの段の重みは台帳の重みで付けてある)。
  // ★待ちの中の大きい削り(監査2巡目の指摘5): 待ちの間にすでに入った削りの最大より大きければ、**差分だけ**入れる
  // (待ちの起点は変えず、記録している最大を今回の値に上げる)。=0.3秒の中で入る合計は「その中の最大の削り」。
  // 例: 銃1% → 0.1秒後に燕返し5% → 4%を入れて最大5 → 0.2秒後に一閃3% → 捨てる。
  const cdAt = enemy.bossPostureChipCdAt;
  const usesCd = chip.family === 'attack' && chip.noCd !== true; // 待ちを見ない攻撃(chip.noCd)はカウンターの仲間と同じく待ちを見ず・始めない
  const inCd = usesCd && cdAt !== undefined && gameTime < cdAt + POSTURE_CHIP_CD_MS;
  const cdMaxPct = enemy.bossPostureChipCdMaxPct ?? Infinity; // 最大が記録されていない待ち=今どおり全部捨てる
  if (inCd && chip.pct <= cdMaxPct) { simNote?.(postureSimEvent(enemy, chip, gameTime, 'cd')); return null; }
  const appliedPct = inCd ? chip.pct - cdMaxPct : chip.pct;
  const max = bossPostureMax(enemy);
  const before = bossPostureNow(enemy);
  const after = Math.max(0, before - max * (appliedPct / 100) * POSTURE_CHIP_MULT / currentPostureCoopMult()); // 協力プレイ=最大値×1.6 と同じ
  simNote?.({ ...postureSimEvent(enemy, chip, gameTime, null), before, after, triggered: after <= 0 });
  const cdPatch: Partial<Enemy> = !usesCd ? {}
    : inCd ? { bossPostureChipCdMaxPct: chip.pct }
    : { bossPostureChipCdAt: gameTime, bossPostureChipCdMaxPct: chip.pct };
  let recoveryCap = enemy.bossPostureRecoveryCap ?? max;
  for (const checkpoint of [0.75, 0.50, 0.25]) {
    const value = max * checkpoint;
    if (before > value && after <= value) recoveryCap = Math.min(recoveryCap, value);
  }
  if (after > 0) {
    return {
      patch: { bossPosture: after, bossPostureRecoveryCap: recoveryCap, bossPostureLastDamageAt: gameTime, ...cdPatch },
      triggered: false,
    };
  }
  const until = gameTime + BOSS_POSTURE_BREAK_MS;
  return {
    patch: {
      bossPosture: 0,
      bossPostureRecoveryCap: 0,
      bossPostureLastDamageAt: gameTime,
      ...cdPatch,
      bossFullStunUntil: until,
      stunUntil: until,
      bossPostureLockUntil: until + BOSS_POSTURE_REBREAK_LOCK_MS,
      bossBreakRewardRemaining: enemy.maxHealth * BOSS_BREAK_REWARD_HP_RATIO,
      // v0.25.3037(社長裁定・案1「紫になったら全技キャンセル」): 未起爆の遅延ヒット(滑空二撃目/
      // 三連突進の氷/翼撃三拍目/血の弧の未着弾ぶん)は紫の瞬間に破棄する。既に起爆済みで床として
      // 残っている物(burst=true・血溜まり等)は「もう世界に出た危険物」なので残す(裁定=B現状維持)。
      ...(enemy.giantDelayedHits !== undefined
        ? { giantDelayedHits: keepBurstDelayedHits(enemy.giantDelayedHits) }
        : {}),
    },
    triggered: true,
  };
};

/** DPSシミュレーションの計測へ渡す形(削れなかった時=前後とも今の値)。 */
const postureSimEvent = (
  enemy: Enemy, chip: PostureChip, gameTime: number, blocked: 'cd' | 'lock' | 'broken' | null,
): DpsSimPostureEvent => {
  const now = bossPostureNow(enemy);
  return { enemyId: enemy.id, enemyType: enemy.type, impact: chip.src, pct: chip.pct, before: now, after: now, max: bossPostureMax(enemy), triggered: false, blocked, gameTime };
};

/**
 * カウンターの仲間の削り(防いだ敵の技の重み×5%・POSTURE_SPEC §2/§6)を、成立した敵から組む。
 * - `key`: 技のコードのキー。渡さなければ `subject`(=**中断パッチより前**の敵)の state から引く。
 * - `mult`: 格闘の構えの倍率(普通0.5/ジャスト1/弱い0)× 弾幕の王など。25%で頭打ち。
 * 識別できない技は区分の既定(強個体の区分=5・他=1)。手段名は 'counter:<CSVの#>'(識別できない時は 'counter:?<型>')。
 */
export const counterChipFor = (
  subject: CounterSubject & Pick<Enemy, 'colorTier' | 'isNamed'>,
  opts: { key?: string | null; mult?: number; kind?: 'counter' | 'parry' | 'reflect' | 'mimir-laser' } = {},
): PostureChip => {
  const key = opts.key !== undefined ? opts.key : counterMoveKeyOf(subject);
  const { weight, id } = counterWeightOf(key, isStrongIndividual(subject));
  const kind = opts.kind ?? 'counter';
  return counterChip(weight, `${kind}:${id ?? `?${subject.type}${key ? `/${key}` : ''}`}`, opts.mult ?? 1);
};

export const tickBossPosture = (enemy: Enemy, gameTime: number, deltaTime: number): Partial<Enemy> | null => {
  if (!usesPostureSystem(enemy)) return null;
  const max = bossPostureMax(enemy);
  if (enemy.bossFullStunUntil !== undefined) {
    if (gameTime < enemy.bossFullStunUntil) return null;
    return {
      bossPosture: max,
      bossPostureRecoveryCap: max,
      bossFullStunUntil: undefined,
      bossBreakRewardRemaining: undefined,
      stunUntil: enemy.stunUntil === enemy.bossFullStunUntil ? undefined : enemy.stunUntil,
    };
  }
  const posture = bossPostureNow(enemy);
  if (posture >= max || gameTime < (enemy.bossPostureLastDamageAt ?? -Infinity) + BOSS_POSTURE_RECOVERY_DELAY_MS) return null;
  const cap = enemy.bossPostureRecoveryCap ?? max;
  const next = Math.min(cap, posture + max * BOSS_POSTURE_RECOVERY_PER_SEC * deltaTime);
  if (next === posture) return null;
  if (isDpsSimRun()) dpsSimHooks().onPostureRecover?.(enemy.id, next - posture); // 計測だけ(値は変えない)
  return { bossPosture: next };
};

export const applyBrokenGunReward = (
  enemy: Enemy, baseDamage: number, gameTime: number,
): { damage: number; patch: Partial<Enemy> } | null => {
  if (!isBossPostureBroken(enemy, gameTime)) return null;
  const remaining = Math.max(0, enemy.bossBreakRewardRemaining ?? 0);
  const bonus = Math.min(remaining, baseDamage * 4);
  if (isDpsSimRun()) dpsSimHooks().onPostureReward?.({ enemyId: enemy.id, kind: 'gun', base: baseDamage, reward: bonus, maxHp: enemy.maxHealth }); // 計測だけ
  return { damage: baseDamage + bonus, patch: { bossBreakRewardRemaining: remaining - bonus } };
};

// v0.25.3035(社長指示「全ボス、紫killを食らった直後は2秒停止してから活動再開(動きも技も)」):
// 致命の一撃の後、ボスはこの時間だけその場で停止する(stunUntilで表現=全ボスのコントローラが
// 既に尊重している唯一の汎用フリーズ。新フィールドだと4系統の制御器へ個別配線が要る)。
export const BOSS_FATAL_DAZE_MS = 2000;

export const applyBrokenMeleeFatal = (
  enemy: Enemy, baseDamage: number, gameTime: number,
): { damage: number; patch: Partial<Enemy> } | null => {
  if (!isBossPostureBroken(enemy, gameTime)) return null;
  const finishPart = baseDamage * 5;
  const rewardPart = Math.max(0, enemy.bossBreakRewardRemaining ?? 0);
  // 計測だけ(値は変えない): 土台×5 の部分と報酬予算の残りを分けて知らせる(下の damage の2つの項そのもの)。
  if (isDpsSimRun()) dpsSimHooks().onPostureReward?.({ enemyId: enemy.id, kind: 'fatal', base: finishPart, reward: rewardPart, maxHp: enemy.maxHealth });
  return {
    damage: finishPart + rewardPart,
    patch: {
      bossPosture: bossPostureMax(enemy),
      bossPostureRecoveryCap: bossPostureMax(enemy),
      bossFullStunUntil: undefined,
      bossBreakRewardRemaining: undefined,
      // 旧: undefined(=命中と同時に再開)。v0.25.3035で致命後の停止(2秒)に変更。
      // 紫(bossFullStunUntil)は消えるので致命の連鎖はしない(applyBrokenMeleeFatalは紫中のみ発火)。
      stunUntil: gameTime + BOSS_FATAL_DAZE_MS,
      bossPostureLockUntil: gameTime + BOSS_POSTURE_REBREAK_LOCK_MS,
    },
  };
};
