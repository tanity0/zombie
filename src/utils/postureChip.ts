// ★体勢値(posture)の削りの台帳(research/dps-sim/POSTURE_SPEC.md v1+§6・社長「一旦そのまま実装してみよう。実装後、体感を見て判断」)。
// **値はすべて叩き台**。削りの%(体勢の最大値に対する%)と、敵の技ごとのカウンターの重みは、このファイルだけに持つ。
// 実機を見て変える時はここを書き換える(呼び出し側に数字を直書きしない)。
//
// ★純関数だけ(store・描画・時計に依存しない)。体勢を実際に減らすのは utils/bossPosture.applyBossPostureDamage。
// 敵の state を読んで「どの技か」を決めるのは counterMoveKeyOf(ここ)と、その結果をCSVの#へ引く counterMoveRowOf。
import type { Enemy } from '../types/game';
import { anyMoveKeyForEnemy } from './moveReaction';

// ---------------------------------------------------------------------------------------------
// 1. 削りの形
// ---------------------------------------------------------------------------------------------
/**
 * 削りの仲間。
 * - `counter`: カウンター・打ち返し・受け流し・居合一閃・ミーミルのレーザー止め(§6 A1/A3)。
 *   **0.3秒の待ちで捨てず、待ちを始めもしない**。1回は最大 COUNTER_CHIP_CAP_PCT で頭打ち(§6 A6)。
 * - `attack`: それ以外(攻撃の表 §3)。0.3秒の待ち(POSTURE_CHIP_CD_MS)が掛かる(待ちの中で入る合計は、その中の最大の削り=大きい削りは差分だけ入る)。
 */
export type PostureChipFamily = 'counter' | 'attack';
export interface PostureChip {
  /** 体勢の最大値に対する%(10 = 10%)。0以下は入口を呼ばない(§6 A1①)。 */
  pct: number;
  family: PostureChipFamily;
  /** 計測(DPSシミュレーター)へ渡す手段名。例: 'katana-issen' / 'counter:D1' / 'gun-crit-slow'。 */
  src: string;
  /**
   * 待ちを見ない攻撃(family='attack' だけが意味を持つ)。0.3秒の待ちで捨てず、待ちを始めもしない。
   * 1回きりの大きい削り(殺陣・秘奥義の着地・投げ・振り回しのぶつかり・地割り・土竜)。台帳は POSTURE_ATTACK_NO_CD。
   */
  noCd?: boolean;
}

// ---------------------------------------------------------------------------------------------
// 2. 攻撃の削り(仕様 §3 の表・§6 A7)。体勢の最大値に対する%。
// ---------------------------------------------------------------------------------------------
export const POSTURE_ATTACK_PCT = {
  // 刀
  'katana-satsujin': 10, // 殺陣(1回の殺陣で1回。斬ごとにしない)
  'katana-tsubame': 5, // 燕返し
  'katana-issen': 3, // 一閃(居合一閃の一閃もこの値・待ちで捨てない=カウンターの仲間)
  'katana-auto': 0, // 自動の斬り
  'katana-shukuchi': 0, // 縮地の斬撃
  'katana-retaliate': 5, // 刀の被弾反撃(表に無い→被弾反撃と同じ5・§6 A7)
  // 格闘
  'brawler-secret-land': 15, // 秘奥義(着地の1回だけ)
  'brawler-secret-chain': 0, // 秘奥義の段の連打・蹴り3・踏み(§6 A7)
  'brawler-stomp': 10, // 地割り(威力と連動させず固定)
  'brawler-mogura': 10, // 土竜(カウンターマスターの返しの土竜も同じ・§6 A7)
  'brawler-chain-1-4': 0, // 1〜4段目
  'brawler-chain-5': 2, // 5段目(掌底の突き抜け)
  'brawler-gouge': 3, // 抉り打ち
  'brawler-throw': 5, // 投げ・スープレックス(投げ1回につき1回・相手がボス級/強個体の時。着地の爆発ではなく投げ技として・社長承認)
  'brawler-kick': 1, // 飛び蹴り1〜3・踵落とし・蹴り上げ・蹴りバク宙(社長「格闘の蹴りも技なので重み1はつけて」)
  // ナイフ・近接全般
  'knife-swing': 0, // ナイフの1・2段目(縮地・スラッシャーの追い打ちも0)
  'melee-retaliate': 5, // 被弾反撃(格闘・鞭・ナイフ)
  // 鞭
  'whip-tip': 5, // 3連撃の先端の当たり
  'whip-body': 0, // 3連撃の先端以外
  'whip-swing-bump': 10, // 振り回し(掴んだ敵をボスへぶつける・ぶつかるごと)
  'whip-wire': 5, // ワイヤーの斬り下ろし
  'whip-hurricane': 0, // 鞭のハリケーンの巻き込み(表の0の近接の技=クリティカル中(当たる前の敵)は+5・§6 A8・監査2巡目の指摘4)
  // 爆発(社長「爆発は一律1で入れておく。燃焼は入れない」): グレネード・グレネードガン等の爆風・地雷/罠・スキルの誘爆・
  // 鞭の投げや叩きつけの着地の爆発。燃焼・火炎瓶などの継続ダメージは0(入口を呼ばない)。シグナルランチャーは下の10。
  blast: 1,
  'dot-crit': 1, // 継続ダメージ(燃焼・延焼・火炎瓶)がクリティカル中の敵に当たった時だけ(普段は0・社長「クリティカル時は延焼も入る」)
  // 銃
  piledriver: 5, // パイルドライバー(1発ごと)
  'gunblade-melee': 3, // ガンブレード(至近)
  'signal-launcher': 10, // シグナルランチャー
  'gun-crit-slow': 3, // 撃つ間隔0.8秒以上の銃の会心(ショットガンの種類は除く)
  'gun-crit': 1, // その他の銃の会心(ショットガン等)
  // 武器の技(research/WEAPON_TECHNIQUES.md §2・§5 #3・叩き台): 1回の技で1回ずつ入る(待ちを見ない)。
  'gun-tech-blast': 5, // 衝撃弾・地面撃ち・呪い殺す が強個体・ボスに当たった1発ごと
  'gun-tech-finishing': 15, // 画竜点睛
  'gun-tech-charge-slash': 10, // 溜め斬り
  'gun-tech-meteor': 5, // 流星(第2便・§5 #3 の線): 強個体・ボスに落ちた光弾1つごと
  // 弱点の銃種(research/GUN_WEAKNESS.md §1-2・§4-1/§4-2・いまは弱点実験室だけ=utils/weaknessLab): 体勢値持ちに弱点で当たった1発(散弾は1粒・延焼は1回の刻み)ごと。
  // 待ちを見ない(下の POSTURE_ATTACK_NO_CD)。銃の当たりの既存の削り(会心・爆風)とは大きい方を取る(weaknessPostureChip)。
  'gun-weakness-shotgun': 1,
  'gun-weakness-handgun': 1,
  'gun-weakness-rifle': 5,
  'gun-weakness-glauncher': 7,
  'gun-weakness-phill': 5,
  'gun-weakness-burn': 1,
} as const;
export type PostureAttackKey = keyof typeof POSTURE_ATTACK_PCT;

/**
 * ★待ちを見ない攻撃(監査の指摘4): 1回の技で1回だけ入る大きい削り。直前の銃1%などの待ち(0.3秒)で消されず、
 * 自分も待ちを始めない(=直後の削りを消さない)。クリティカル中の+5 が付いても同じ扱い。
 * カウンターマスターの返し(土竜)は 'brawler-mogura' の行を通るのでここに含まれる。
 */
export const POSTURE_ATTACK_NO_CD: ReadonlySet<PostureAttackKey> = new Set<PostureAttackKey>([
  'katana-satsujin', // 殺陣(最初の1斬)
  'brawler-secret-land', // 秘奥義の着地
  'brawler-throw', // 投げ・スープレックス
  'whip-swing-bump', // 鞭の振り回しのぶつかり(1回ごと)
  'brawler-stomp', // 地割り
  'brawler-mogura', // 土竜(カウンターマスターの返しも)
  'gun-tech-blast', 'gun-tech-finishing', 'gun-tech-charge-slash', 'gun-tech-meteor', // 武器の技(1回の技で1回)
  // 弱点の銃種(§4-2「1発ごとに必ず入る」=0.3秒の待ちを掛けない)。
  'gun-weakness-shotgun', 'gun-weakness-handgun', 'gun-weakness-rifle', 'gun-weakness-glauncher', 'gun-weakness-phill', 'gun-weakness-burn',
]);

/** 銃の会心で3%になる、武器の**元の**撃つ間隔(ms・以上)。ショットガンの種類は間隔によらず1%(§6 A9)。 */
export const GUN_CRIT_SLOW_COOLDOWN_MS = 800;
/** 銃の会心の削りの行(元の cooldown と種類で決める・§6 A9)。 */
export const gunCritAttackKey = (def: { category?: string; cooldown: number } | undefined): PostureAttackKey =>
  def && def.category !== 'shotgun' && def.cooldown >= GUN_CRIT_SLOW_COOLDOWN_MS ? 'gun-crit-slow' : 'gun-crit';

// ---------------------------------------------------------------------------------------------
// 2b. 協力プレイの体勢の最大値(社長「協力プレイの時、体勢値を1.6倍にする。」)
// ---------------------------------------------------------------------------------------------
/** 協力プレイの時の体勢の最大値の倍率。削りの量は「元の最大値×%」のまま=崩しに要る量が1.6倍になる。 */
export const POSTURE_COOP_MAX_MULT = 1.6;
/**
 * 協力プレイの倍率(純関数)。協力プレイ=守護霊が同行している(場に ghost-ally が居る)か、人との協力(オンライン)。
 * 対人の体勢(pvpPosture)・致命の一撃のダメージには使わない。
 */
export const postureCoopMult = (c: { ghostAllyPresent: boolean; onlineCoop?: boolean }): number =>
  (c.ghostAllyPresent || c.onlineCoop === true ? POSTURE_COOP_MAX_MULT : 1);

// ---------------------------------------------------------------------------------------------
// 3. クリティカル中の敵(仕様 §4・§6 A2/A8)
// ---------------------------------------------------------------------------------------------
/** クリティカル中の近接に足す%(プレイヤー本人の近接の振り・技だけ)。 */
export const CRIT_STATE_MELEE_BONUS_PCT = 5;
/** クリティカル中の、プレイヤー本人の銃弾の最低%(表の削りがあれば大きい方)。 */
export const CRIT_STATE_GUN_MIN_PCT = 1;
/** クリティカル中か(気絶 stunUntil か、ボス式のクリティカル bossSlowUntil が有効)。gameStore.isEnemyInCritState の正本。 */
export const isEnemyInCritState = (e: Pick<Enemy, 'stunUntil' | 'bossSlowUntil'>, gameTime: number): boolean =>
  (e.stunUntil !== undefined && gameTime < e.stunUntil) || (e.bossSlowUntil !== undefined && gameTime < e.bossSlowUntil);

/**
 * 攻撃の削り(§3)。
 * - `meleeCrit`: プレイヤー本人の近接の振り・技で、**当たる前の**敵がクリティカル中なら +5(§6 A8)。
 * - `gunCrit`: プレイヤー本人の銃弾で、当たる前の敵がクリティカル中なら最低1(§6 A2)。
 * - `scanMult`: スキャンの印(近接の削りだけ・今どおり ×2.25)。表の値にだけ掛け、+5 には掛けない。
 */
export const attackChip = (
  key: PostureAttackKey,
  opts: { meleeCrit?: boolean; gunCrit?: boolean; scanMult?: number } = {},
): PostureChip => {
  let pct: number = POSTURE_ATTACK_PCT[key] * (opts.scanMult ?? 1);
  if (opts.meleeCrit) pct += CRIT_STATE_MELEE_BONUS_PCT;
  if (opts.gunCrit) pct = Math.max(CRIT_STATE_GUN_MIN_PCT, pct);
  return { pct, family: 'attack', src: key, ...(POSTURE_ATTACK_NO_CD.has(key) ? { noCd: true } : {}) };
};
/**
 * プレイヤー本人の銃弾の削り(§3・§4・§6 A2)。key=表の行(会心の行・パイルドライバー等)/null=その弾は表では削らない(会心でない)。
 * critState=当たる前の敵がクリティカル中なら最低1(表の削りがあれば大きい方=足さない)。
 */
export const gunShotChip = (key: PostureAttackKey | null, critState: boolean): PostureChip => {
  const base = key ? POSTURE_ATTACK_PCT[key] : 0;
  return { pct: critState ? Math.max(CRIT_STATE_GUN_MIN_PCT, base) : base, family: 'attack', src: key ?? 'gun-crit-state' };
};
/** 弱点の銃種の削りの行(research/GUN_WEAKNESS.md §4-1)。 */
export const gunWeaknessAttackKey = (kind: 'handgun' | 'shotgun' | 'rifle' | 'glauncher' | 'phill' | 'burn'): PostureAttackKey =>
  `gun-weakness-${kind}`;
/**
 * 弱点で当たった1発の削り(§4-2): 弱点の行(待ちを見ない)と、その当たりの既存の削り(会心・爆風・燃焼のクリティカル中 等)の**大きい方**
 * (足さない)。既存の方が大きければ既存の削りをそのまま返す(待ちの扱いも既存のまま)。
 */
export const weaknessPostureChip = (existing: PostureChip | null, kind: 'handgun' | 'shotgun' | 'rifle' | 'glauncher' | 'phill' | 'burn'): PostureChip => {
  const weak = attackChip(gunWeaknessAttackKey(kind));
  return existing && existing.pct > weak.pct ? existing : weak;
};
/** 削らない当たり(秘奥義の段・殺陣の2斬目以降など=クリティカル中でも乗せない)。 */
export const NO_POSTURE_CHIP: PostureChip = { pct: 0, family: 'attack', src: 'none' };

// ---------------------------------------------------------------------------------------------
// 4. カウンターの削り = 防いだ敵の技の重み × 5%(仕様 §2・§6)
// ---------------------------------------------------------------------------------------------
export const COUNTER_PCT_PER_WEIGHT = 5;
/** カウンターの仲間の1回の削りの頭打ち(%・弾幕の王込み・§6 A6)。 */
export const COUNTER_CHIP_CAP_PCT = 25;
/** 識別できない技の既定の重み(§6 A5): 強個体の区分(強個体・赤い個体・宿敵)は5、それ以外は1。 */
export const COUNTER_DEFAULT_WEIGHT = 1;
export const COUNTER_DEFAULT_WEIGHT_STRONG = 5;
/** CSV に無い技の弾を打ち返した時の重み(§6 A13)。 */
export const REFLECT_UNKNOWN_WEIGHT = 1;
/** ミーミルのレーザー止めの重み(§6 A11: 4=20%=今と同じ)。 */
export const MIMIR_LASER_BREAK_WEIGHT = 4;

/** 格闘の構えの窓で成立したカウンター(打ち返し・体当たりの受け流しも)の倍率(§2・§6 A10)。 */
export const BRAWLER_GUARD_COUNTER_MULT = { just: 1.0, normal: 0.5, weak: 0 } as const;
/** 成立した瞬間の構えから倍率を決める(構えていない=通常のカウンター=1)。 */
export const brawlerGuardCounterMult = (g: { guarding: boolean; weak: boolean; just: boolean }): number =>
  !g.guarding ? 1 : g.weak ? BRAWLER_GUARD_COUNTER_MULT.weak : g.just ? BRAWLER_GUARD_COUNTER_MULT.just : BRAWLER_GUARD_COUNTER_MULT.normal;

/**
 * カウンターの仲間の削り。pct = min(25, 重み×5 × 構えの倍率 × 他の倍率(弾幕の王))。
 * 居合一閃の一閃(3%)もこの仲間(待ちで捨てない)なので `pct` を直接渡せる。
 */
export const counterChip = (weight: number, src: string, mult = 1): PostureChip => ({
  pct: Math.min(COUNTER_CHIP_CAP_PCT, Math.max(0, weight * COUNTER_PCT_PER_WEIGHT * mult)),
  family: 'counter',
  src,
});
/**
 * 打ち返した弾が当たった時の削り(§2・§6 A13): 弾が持つ「撃った技」の重み×5%(当たった相手に関係なく)。
 * CSV に無い技の弾は重み1。mult=打ち返した時の構えの倍率×弾幕の王。1発ごと・待ちで捨てない・25%で頭打ち。
 */
export const reflectChip = (key: string | null | undefined, mult = 1): PostureChip => {
  const r = counterMoveRowOf(key);
  return counterChip(r?.weight ?? REFLECT_UNKNOWN_WEIGHT, `reflect:${r?.id ?? `?${key ?? '-'}`}`, mult);
};
/** カウンターの仲間に数える固定%の削り(居合一閃の一閃)。頭打ちは同じ。 */
export const counterFamilyPctChip = (pct: number, src: string): PostureChip => ({
  pct: Math.min(COUNTER_CHIP_CAP_PCT, Math.max(0, pct)), family: 'counter', src,
});

// ---------------------------------------------------------------------------------------------
// 5. 技の台帳: COUNTER_WEIGHTS.csv の# → 重み・コードのキー(§6 A4「対応表を1本で持つ」)
// ---------------------------------------------------------------------------------------------
export interface CounterMoveRow {
  /** CSV の#(B1・Gl3・K6 など)。 */
  id: string;
  /** CSV の技の名(読み手用)。 */
  name: string;
  /** 重み(1〜5)。社長が COUNTER_WEIGHTS.csv に記入した値。 */
  weight: number;
  /** この技を指すコードのキー(counterMoveKeyOf が返すもの)。 */
  keys: readonly string[];
  /**
   * 1つごとに数える技(持ち主へ効果を返さない弾き=parryLocal のとき)。同じフレームに同じ持ち主の弾を複数弾いたら、
   * 「重みの一番大きい1件だけ」にせず、弾いた個数ぶんそれぞれ削る(25%の頭打ちは1つごと)。印の無い技は今どおり1件だけ。
   */
  perHit?: boolean;
}
const row = (id: string, name: string, weight: number, ...keys: string[]): CounterMoveRow => ({ id, name, weight, keys });
/** 1つごとに数える技の行(perHit)。 */
const rowPerHit = (id: string, name: string, weight: number, ...keys: string[]): CounterMoveRow => ({ ...row(id, name, weight, ...keys), perHit: true });

export const COUNTER_MOVE_ROWS: readonly CounterMoveRow[] = [
  // 城ボス(giantbat)
  row('B1', '踏み鳴らし', 4, 'g-stomp'),
  row('B2', '薙ぎ払い(P2から)', 3, 'g-sweep'),
  row('B3', '飛び掛かり', 2, 'g-jump'),
  row('B4', '突進(走り)', 1, 'g-dash'),
  row('B5', '咆哮弾', 1, 'g-bolt'),
  row('B6', '噛みつき', 5, 'g-bite'),
  row('B7', '翼撃', 5, 'g-wing'),
  row('B8', '滑空薙ぎ 一撃目', 1, 'g-glide'),
  row('B9', '滑空薙ぎ 二撃目(遅延円)', 3, 'g-glide#2'),
  row('B10', '急降下', 5, 'g-dive'),
  row('B11', '氷の横薙ぎ(三連突進の締め)', 3, 'g-quad'),
  row('B12', '三連突進が残す氷×3', 3, 'g-quad#ice'),
  row('B13', '氷結波', 5, 'g-nova'),
  row('B14', '三連射 1・2本目', 3, 'g-trishot'),
  row('B15', '三連射 三拍目(遅延帯)', 3, 'g-trishot#3'),
  row('B16', '掃射', 5, 'g-sweepbeam'),
  // グレン
  row('Gl1', '血の爪痕', 3, 'g-talon'),
  row('Gl2', '伸びる触手(1本ごと)', 3, 'g-reach'),
  row('Gl3', '虚無の三唱(P2から)', 5, 'g-nihil'),
  row('Gl4', '連続ジャンプ 1跳び目', 1, 'g-trijump#1'),
  row('Gl5', '連続ジャンプ 2跳び目', 3, 'g-trijump#2'),
  row('Gl6', '連続ジャンプ 3跳び目', 3, 'g-trijump#3'),
  row('Gl7', '尻尾の叩きつけ(第二形態)', 2, 'g-tailslam'),
  row('Gl8', '尻尾の叩きつけ→弾の連射', 1, 'g-tailslam#volley'),
  // 裏ボス
  row('C1', '弾3連', 1, 'mimir-burst', 'skadi-burst'),
  row('C2', '全方位', 1, 'mimir-radial', 'skadi-radial'),
  row('C3', '突進', 1, 'mimir-dash', 'jormungand-dash', 'skadi-dash'),
  row('C4', '群体の噛みつき', 5, 'mimir-bite'),
  row('C5', '紫の車輪の追跡弾(車輪の変化)', 1, 'mimir-wheel-shot'),
  row('C6', '3-way扇', 1, 'jormungand-burst'),
  row('C7', '螺旋の全方位', 1, 'jormungand-radial'),
  row('C8', 'うねり', 5, 'jormungand-coil'),
  row('C9', '叩きつけ 1段目', 3, 'jo-slam#1'),
  row('C10', '叩きつけ 2段目', 3, 'jo-slam#2'),
  row('C11', '叩きつけ 3段目(3連の時だけ)', 3, 'jo-slam#3'),
  row('C12', '弾幕A 波と粒の境界', 1, 'jormungand-wave'),
  row('C13', '弾幕B 降り注ぐ星弓', 1, 'jormungand-rain'),
  row('C14', '弾幕C 凍てつく牙', 1, 'jormungand-freeze'),
  row('C15', '氷塊', 2, 'skadi-ice'),
  row('C16', '氷結の檻(氷塊の環)', 2, 'skadi-cage'),
  row('C17', '氷の刃', 1, 'skadi-blade'),
  row('C18', '氷の連射(10連射+3発ごとに氷刃)', 1, 'skadi-volley'),
  // トール
  row('D1', '一閃', 5, 'thor-issen'),
  row('D2', '突き', 3, 'thor-tsuki'),
  row('D3', '払い', 2, 'thor-harai'),
  row('D4', '飛び掛かり', 1, 'thor-jump'),
  row('D5', '突進', 1, 'thor-dash'),
  // 天使
  row('E1', 'ミゲル 払い', 2, 'miguel-harai'),
  row('E2', 'ミゲル 縦払い', 3, 'miguel-tate'),
  row('E3', 'ミゲル 弾幕', 1, 'miguel-volley'),
  row('E4', 'ミゲル 踏み込み', 2, 'miguel-mdash'),
  row('E5', 'ジブリール 連射', 1, 'jibril-volley'),
  // 三位の槍(3本同時)も同じキー。同じフレームに3本弾いた時は、ほかの技と同じく重み最大の1件。
  row('E6', 'ジブリール ランス(1本ごと)', 4, 'jibril-lance'),
  row('E7', 'ラファエル 骨刃', 1, 'rafi-bone'),
  row('E8', 'ラファエル 跳びかかり', 1, 'rafi-jump'),
  row('E9', 'ラファエル 薙ぎ', 2, 'rafi-sweep'),
  row('E10', 'ラファエル ロール→刃2連', 2, 'rafi-quickblades'),
  row('E11', 'ウリエル 大薙ぎ', 3, 'uri-sweep'),
  row('E12', 'ウリエル 振り下ろし', 2, 'uri-downslash'),
  row('E13', 'ウリエル 踏み込み突き', 3, 'uri-thrust'),
  row('E14', 'ウリエル 雷弾', 1, 'uri-bolt'),
  row('E15', 'スリエル 環の射出(環ごと)', 2, 'suriel-ring'),
  row('E16', 'スリエル 環の回転斬', 3, 'suriel-ring#spin'),
  row('E17', 'スリエル 本体の薙ぎ', 2, 'suriel-sweep'),
  row('E18', 'スリエル 凝視', 1, 'suriel-gaze'),
  row('E27', 'スリエル 四重の金環(1周ごと)', 3, 'suriel-quadring'), // 社長指示2026-11-30「スリィエル新技」(重み=回転斬と同じ3)
  row('E19', 'アクラシエル 放射棘', 1, 'acrasiel-spike'),
  row('E20', 'アクラシエル 結晶の槍(1本ごと)', 1, 'acrasiel-spear'),
  row('E21', 'アクラシエル 結晶の槍の起爆の破片弾', 1, 'acrasiel-spear#shard'),
  row('E22', 'アクラシエル 転移衝撃', 1, 'acrasiel-warp'),
  row('E23', 'アクラシエル 転移の破片弾', 1, 'acrasiel-warp#shard'),
  row('E24', 'アクラシエル 爆発', 1, 'acrasiel-burst'),
  row('E25', 'アクラシエル 爆発の破片弾', 1, 'acrasiel-burst#shard'),
  row('E26', 'アクラシエル 凝視', 1, 'acrasiel-gaze'),
  // フィル
  row('F1', '祝福(光の雨)(柱ごと)', 3, 'phill-lightrain'),
  row('F2', '光槍の扇', 1, 'phill-lancefan'),
  row('F3', '羽斬り', 2, 'phill-wingslash'),
  row('F4', '羽突き', 2, 'phill-wingthrust'),
  row('F5', '羽連撃 1撃目', 2, 'phill-wingcombo'),
  row('F6', '羽連撃 2撃目', 4, 'phill-wingcombo#2'),
  row('F7', '金環', 2, 'phill-goldring'),
  row('F8', '裁きの光', 3, 'phill-judgment'),
  row('F9', '羽根の檻', 2, 'phill-cage'),
  row('F10', 'エルデの流星', 3, 'phill-meteor'),
  row('F11', '光輪投げ 往', 3, 'phill-ringtoss'),
  row('F12', '光輪投げ 復', 5, 'phill-ringtoss#back'),
  row('F13', '急降下', 2, 'phill-dive'),
  row('F14', '羽根散弾', 3, 'phill-feathershot'),
  // 偶像
  row('G1', '狙い撃ち', 3, 'idol-aim'),
  row('G2', '連射扇', 1, 'idol-fan'),
  row('G3', '追尾弾', 3, 'idol-orb'),
  row('G4', '殴り', 4, 'idol-punch'),
  row('G5', '大ジャンプ→追尾弾', 3, 'idol-orb#leap'),
  // 賞金首
  row('H1', 'バス停 押しのけ', 4, 'br-push'),
  row('H2', 'バス停 三段突き 1段目', 3, 'br-triple#1'),
  row('H3', 'バス停 三段突き 2段目', 4, 'br-triple#2'),
  row('H4', 'バス停 三段突き 3段目', 5, 'br-triple#3'),
  row('H5', 'バス停 通常射撃', 1, 'br-shot'),
  row('H6', '馬乗り 突進', 2, 'bm-charge'),
  row('H7', '馬乗り 360度ムチ', 3, 'bm-whip360'),
  row('H8', '馬乗り 3段コンボ 1段目', 2, 'bm-combo1'),
  row('H9', '馬乗り 3段コンボ 2段目', 4, 'bm-combo2'),
  row('H10', '馬乗り 3段コンボ 3段目', 2, 'bm-combo3'),
  row('H11', '鋏 薙ぎ払い', 2, 'bb-sweep'),
  row('H12', '鋏 薙ぎ3連 1発目', 2, 'bb-triple1'),
  row('H13', '鋏 薙ぎ3連 2発目', 5, 'bb-triple2'),
  row('H14', '鋏 薙ぎ3連 3発目', 3, 'bb-triple3'),
  row('H15', '鋏 ロール→高速弾', 2, 'bb-quickshot'),
  row('H16', '鋏 跳びかかり', 3, 'bb-leap'),
  row('H17', '舞妓 毬の薙ぎ 型A', 2, 'mk-naginata'),
  row('H18', '舞妓 毬の薙ぎ 型B 1段', 2, 'mk-naginata1'),
  row('H19', '舞妓 毬の薙ぎ 型B 2段', 2, 'mk-naginata2'),
  row('H20', '舞妓 毬回し', 2, 'mk-spin'),
  row('H21', '舞妓 水鳥乱舞 1ホップ', 2, 'mk-suiu#1'),
  row('H22', '舞妓 水鳥乱舞 2ホップ', 2, 'mk-suiu#2'),
  row('H23', '舞妓 水鳥乱舞 3ホップ(最終)', 2, 'mk-suiu#3'),
  row('H24', '舞妓 手毬打ち(往・復)', 2, 'mk-boom'),
  // 徘徊(変異体)
  row('M1', '英雄 振り下ろし', 2, 'hero-overhead'),
  row('M2', '英雄 三連 1段(縦)', 2, 'hero-combo#1'),
  row('M3', '英雄 三連 2段(横)', 3, 'hero-combo#2'),
  row('M4', '英雄 三連 3段(縦)', 2, 'hero-combo#3'),
  row('M5', '英雄 払い上げ', 3, 'hero-upper'),
  row('M6', '英雄 横薙ぎ', 2, 'hero-sweep'),
  row('M7', '英雄 棹立ち', 2, 'hero-rear'),
  row('M8', '英雄 跳躍', 1, 'hero-leap'),
  row('M9', '英雄 突進', 3, 'hero-charge'),
  row('M10', '英雄 タックル', 5, 'hero-tackle'),
  row('M11', '英雄 跳躍→突進 1段', 1, 'hero-leapcharge#1'),
  row('M12', '英雄 跳躍→突進 2段', 2, 'hero-leapcharge#2'),
  row('M13', '旗手 旗振り', 4, 'liberty-flag'),
  row('M14', '旗手 矢の雨(矢ごと)', 3, 'liberty-arrow'),
  row('M15', '宇宙飛行士 ミサイル', 2, 'astro-missile'),
  row('M16', '宇宙飛行士 国旗', 5, 'astro-flag'),
  row('M17', '宇宙飛行士 残骸(1枚ごと)', 1, 'astro-debris'),
  rowPerHit('M18', '亡霊 呪いの墓石(1つごと)', 2, 'wraith-grave'), // 社長「10%でいいかも」: 1つ10%・同じフレームの複数も1つごとに削る
  // research/LAKE_LORD.md §8-13: 湖の主(重み1=叩き台)。突進=段ごと・突き上げ・触手の散弾の打ち返し。
  row('M19', '湖の主 突進(段ごと)', 1, 'lake-dash'),
  row('M20', '湖の主 突き上げ', 1, 'lake-uppercut'),
  row('M21', '湖の主 触手の散弾(打ち返し)', 1, 'lake-shot'),
  // 強個体(型)
  row('S1', 'パンプキン 跳び', 5, 'pumpkin-jump'),
  row('S2', '研究所ゾンビ3 跳び', 5, 'lab-zombie-3-jump'),
  row('S3', '削岩型 突き', 5, 'driller-thrust'),
  row('S4', '伐採人 薙ぎ払い', 5, 'logger-sweep'),
  // 赤い個体・宿敵の共通技
  row('K1', 'ゾンビ 2連噛み 1発目', 5, 'z-bite1'),
  row('K2', 'ゾンビ 2連噛み 2発目', 5, 'z-bite2'),
  row('K3', '骸骨 噛み', 5, 'skel-bite'),
  row('K4', 'コウモリ 掴み', 5, 'bat-grab'),
  row('K5', 'リッチ 転移噛み', 5, 'lich-blink'),
  row('K6', '犬・研究所ゾンビ2 突進', 5, 'chaff-charge'),
];

const ROW_BY_KEY: ReadonlyMap<string, CounterMoveRow> = new Map(
  COUNTER_MOVE_ROWS.flatMap(r => r.keys.map(k => [k, r] as const)),
);
/** コードのキー → CSV の行(無ければ null=識別できない技)。 */
export const counterMoveRowOf = (key: string | null | undefined): CounterMoveRow | null =>
  (key ? ROW_BY_KEY.get(key) ?? null : null);

/**
 * 技の重み。識別できない技(キーが無い・台帳に無い)は区分の既定(§6 A5)。
 * `strong`=強個体の区分(強個体の型・赤い個体・宿敵)か。
 */
export const counterWeightOf = (key: string | null | undefined, strong: boolean): { weight: number; id: string | null } => {
  const r = counterMoveRowOf(key);
  if (r) return { weight: r.weight, id: r.id };
  return { weight: strong ? COUNTER_DEFAULT_WEIGHT_STRONG : COUNTER_DEFAULT_WEIGHT, id: null };
};

// ---------------------------------------------------------------------------------------------
// 6. 敵の state → コードのキー(成立の**前**の state で呼ぶ=中断パッチより前・§6 A4)
// ---------------------------------------------------------------------------------------------
export type CounterSubject = Pick<Enemy, 'type' | 'aiPhase' | 'bossState'>
  & Partial<Pick<Enemy, 'gTriJumpIdx' | 'heroMove' | 'heroStep' | 'chaffMove' | 'skadiVolley'>>;

const BOSS_STATE_KEYS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  skadi: { cage: 'skadi-cage' },
  // 計測(DPSシミュレーター)で識別できなかった実行中の州(moveReaction の表は溜め/硬直だけ持つ)。
  acrasiel: { 'spear-active': 'acrasiel-spear', 'gaze-active': 'acrasiel-gaze', 'warp-active': 'acrasiel-warp' },
  jibril: {
    'lance-windup': 'jibril-lance', lance: 'jibril-lance', 'lance-recover': 'jibril-lance',
    'trinity-windup': 'jibril-lance', 'trinity-recover': 'jibril-lance', // 三位の槍=ランスの技(E6)
  },
  rafi: { backroll: 'rafi-quickblades', 'quickblades-windup': 'rafi-quickblades', 'quickblades-recover': 'rafi-quickblades' },
  suriel: {
    'ring-spin-windup': 'suriel-ring#spin', 'ring-spin': 'suriel-ring#spin', 'ring-spin-recover': 'suriel-ring#spin',
    'quadring-windup': 'suriel-quadring', 'quadring-spin': 'suriel-quadring', 'quadring-recover': 'suriel-quadring',
  },
  phillboss: {
    'phill-wingcombo-gap': 'phill-wingcombo#2', 'phill-wingcombo-active2': 'phill-wingcombo#2',
    'phill-ringtoss-back': 'phill-ringtoss#back',
  },
  'bounty-ranged': { 'br-triple-1': 'br-triple#1', 'br-triple-2': 'br-triple#2', 'br-triple-3': 'br-triple#3', 'br-triple-windup': 'br-triple#1' },
  'bounty-balance': {
    'bb-triple1-windup': 'bb-triple1', 'bb-triple1-recover': 'bb-triple2', 'bb-triple2-windup': 'bb-triple2',
    'bb-triple2-recover': 'bb-triple3', 'bb-triple3-windup': 'bb-triple3',
    'bb-backroll': 'bb-quickshot', 'bb-quickshot-windup': 'bb-quickshot', 'bb-quickshot-recover': 'bb-quickshot',
  },
  'bounty-maiko': { 'mk-suiu-windup': 'mk-suiu#1', 'mk-suiu-hop1': 'mk-suiu#1', 'mk-suiu-hop2': 'mk-suiu#2', 'mk-suiu-hop3': 'mk-suiu#3', 'mk-suiu-recover': 'mk-suiu#3' },
};

/** 雑魚の技(chaffMove・aiPhase)→ 赤い個体・宿敵の共通技のキー。 */
const CHAFF_PHASE_KEYS: Readonly<Record<string, string>> = {
  'z-lunge-in': 'z-bite1', 'z-bite1': 'z-bite1', 'z-stagger': 'z-bite2', 'z-bite2': 'z-bite2',
  's-crouch': 'skel-bite', 's-arc': 'skel-bite', 's-bite': 'skel-bite',
  'b-windup': 'bat-grab', 'b-lunge': 'bat-grab', 'b-grab': 'bat-grab',
  'lich-blink': 'lich-blink',
};

/**
 * 敵の **今の** state から、成立した技のコードのキーを引く(識別できなければ null)。
 * 必ず中断のパッチ(aiPhase/bossState を消す書き込み)より**前**の敵で呼ぶこと。
 */
export const counterMoveKeyOf = (e: CounterSubject): string | null => {
  const ph = e.aiPhase;
  if (e.type === 'giantbat') {
    if (!ph) return null;
    if (ph.startsWith('g-trijump')) return `g-trijump#${Math.min(3, Math.max(1, (e.gTriJumpIdx ?? 0) + 1))}`;
    if (ph === 'g-tailslam-volley') return 'g-tailslam#volley';
    if (ph === 'g-quad-charge') return null; // 三連突進の走り=紫(返せない)
    if (ph.startsWith('g-quad')) return 'g-quad';
    const k = anyMoveKeyForEnemy(e);
    return k ?? null;
  }
  if (e.type === 'mutant-hero' && e.heroMove) {
    const step = (e.heroStep ?? 0) + 1;
    if (e.heroMove === 'combo') return `hero-combo#${Math.min(3, step)}`;
    if (e.heroMove === 'leapcharge') return `hero-leapcharge#${Math.min(2, step)}`;
    return `hero-${e.heroMove}`;
  }
  const st = e.bossState;
  // スカジの氷の連射は弾3連と同じ州を通る=印(skadiVolley)で分ける(打ち返した弾・弾いた刃・カウンターが C18 を指す)。
  if (e.type === 'skadi' && e.skadiVolley && (st === 'aim-burst' || st === 'burst' || st === 'burst-recover')) return 'skadi-volley';
  if (st) {
    const special = BOSS_STATE_KEYS[e.type]?.[st];
    if (special) return special;
    if (e.type === 'jormungand' && st.startsWith('jslam')) return null; // 段は爆風が持つ(jo-slam#k)
    if (e.type === 'jormungand' && st.startsWith('jburrow')) return null; // 潜行(潜る・地中・出現)は攻撃ではない=台帳の技を返さない
    const k = anyMoveKeyForEnemy(e);
    if (k) return k;
  }
  if ((e.type === 'pumpkin' || e.type === 'lab-zombie-3') && (ph === 'crouch' || ph === 'jump' || ph === 'recover')) return `${e.type}-jump`;
  if (ph?.startsWith('driller-thrust')) return 'driller-thrust';
  if (ph?.startsWith('logger-sweep')) return 'logger-sweep';
  if (ph === 'windup' || ph === 'charge') {
    if (e.type === 'werewolf' || e.type === 'lab-zombie-2') return 'chaff-charge';
  }
  if (ph && CHAFF_PHASE_KEYS[ph]) return CHAFF_PHASE_KEYS[ph];
  return null;
};

/**
 * 敵が撃った弾に持たせるキー(§6 A4)。撃った瞬間の state から引く。
 * 破片弾・通常射撃など、弾だけの行がある型はここで弾の行へ寄せる。
 */
export const projectilePostureKeyOf = (e: CounterSubject): string | undefined => {
  if (e.type === 'acrasiel') {
    const st = e.bossState ?? '';
    if (st.startsWith('spear')) return 'acrasiel-spear#shard';
    if (st.startsWith('warp')) return 'acrasiel-warp#shard';
    if (st.startsWith('burst')) return 'acrasiel-burst#shard';
  }
  // 偶像の大ジャンプの後の追尾弾(G5)と通常の追尾弾(G3)は state では分けられない=重みが同じ(3)なので G3 で持つ。
  const k = counterMoveKeyOf(e);
  if (k) return k;
  if (e.type === 'bounty-ranged') return 'br-shot';
  return undefined;
};

/**
 * 遅延起爆(giantDelayedHits)を爆風へ書き写す時のキー。
 * 遅延で起爆するのは二撃目・三拍目・氷など「後ろの段」なので、ここで段の行へ寄せる。
 */
export const delayedHitPostureKeyOf = (h: { moveKey?: string; ice?: boolean }): string | undefined => {
  if (h.ice) return 'g-quad#ice';
  if (h.moveKey === 'g-glide') return 'g-glide#2';
  if (h.moveKey === 'g-trishot') return 'g-trishot#3';
  return h.moveKey;
};
