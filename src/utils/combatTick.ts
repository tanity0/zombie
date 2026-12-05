// PACING_PUZZLE.md §5.18 バッチM17: プレイヤー被ダメ経路のヘッドレス化(切り出しリファクタ・
// 挙動変更ゼロ)。src/hooks/useGameLoop.ts に残っていた被ダメ5経路を、レンダラ非依存の関数として
// ここへ移す(useGameLoop/playtestDriver の両方から呼ぶ)。数値・ゲート・分岐・呼び出し順序は
// 元のuseGameLoop.tsの該当ブロックと一切変えていない(コード移動のみ)。
//
// 移した経路(呼び出しは実フレームの実行順=⑤→②→③→④→①。useGameLoop.ts側の呼び出し位置は
// 元のブロックと同じ場所のまま=実機の挙動は完全不変。ヘッドレス側(playtestDriver.ts)もこの
// 順序で呼ぶことで実機と同じゲームになる):
//   ⑤ ジャンプ落下攻撃の爆風(pumpkinBlasts消化) → applyPumpkinBlastDamage
//   ② 敵の発砲(投射物追加) → applyEnemyFire
//   ③ 敵弾→プレイヤー命中(カウンター反射/ボムカウンター込み) → applyEnemyProjectileHits
//   ④ 地雷 → applyMineDamage
//   ① 敵接触ダメージ(カウンター/パリィ丸ごと) → applyContactDamage
//
// 対象外(従来どおり網の外・ここにも移していない): ボス攻撃(ミーミルレーザー/トール各技)・
// ハンター・雪原/ラボ経路。紅き月倍率(rnMult/rnMelee)と叫喚バフ(scMult/scMelee)は
// 呼び出し側から引数で受け取る(useGameLoop側は現行の計算値・playtestDriver側は「発動なし」の
// 入力=redNightActive:false/screamerBuffUntil:0を渡すことで実質1倍になる。挙動を変えず
// 素の値を計算する式自体は一切変えていない)。
//
// 演出呼び出し(playSfx/spawnFlash/spawnRing/spawnBurst/spawnGlow/spawnCallout/spawnDamageNumber/
// spawnEggFluidSplash/triggerHitImpact/addMeleeFinishCombo/死亡演出)は CombatEffects として
// 注入する。useGameLoop.tsは実物のstoreアクション/ローカル関数をそのまま渡し、playtestDriver.tsは
// no-op(何もしない関数)を渡す=ヘッドレスでは判定条件はそのまま評価されるが、見た目/音/
// gameOver遷移だけが起きない。

import { noteCounterCam } from './camLensLink'; // 画角の演出(research/TRUE_CAMERA.md §9)
import { isUriFireRingNoContactState } from './uriFireRing';
import { biteFxRect, playerArtRect, rectsOverlap } from './biteFxHit';
import { biteTelegraphLine } from './biteTelegraph';
import type { Enemy, Player } from '../types/game';
import { scriptResumeFlag, shouldCutBossMove } from './counterCut';
import { counterClashPoint } from './counterClash';
import { GLOW_R_L, GLOW_R_S } from './glowTiers';
import type { SfxKey } from '../audio/audioManager';
import {
  isBossType, isHiddenBoss, isHiddenBossClass, isBountyType, resolveEnemyTarget, getEnemyFireProfile, createEnemyProjectile, isCorpse,
  isGuardianPhantom, isBiteExemptType, isHangedman, isTerminalReaper, isReaperFamily, isTrueBossType, isMutantHero, isPumpkinTier, isLabCrawlerProxyType,
} from './enemyUtils';
// PACING_PUZZLE.md §14-4-8/8b(神付き): ?rp2kami=/?rp2kamims=(判定側=生URLSearchParams・中12の作法)。
import { KAMITSUKI_ENABLED, REAPER2_CONFIG } from '../config/reaper';
import { ALCHEMY_AGGRO_RANGE } from './summonUtils';
import { PHILL_COUNTER_RECOVER_MS } from './phillScript'; // §10-15#2: フィル後追い分岐の硬直長
import { activeFlareTargets } from './flareGun';
import { brawlerStopOnlyNow } from './brawlerCombo'; // 格闘の止めの間は発砲しない
import { getActiveGun, GHOST_REFLECT_WEAPON_KEY, counterMasteryKeyOf } from './weaponUtils';
import { masteryMultOf, guardianMasteryMult } from './mastery';
import { withMastery } from './masteryRun';
import { checkPlayerEnemyCollisions, checkProjectilePlayerCollisions, checkCollision, enemyContactBox } from './collisionUtils';
import { isHeroDogLeaving } from './heroDog';
// ★全敵共通の噛みつき(PACING_PUZZLE.md §12・社長発案2026-08-25)。
import {
  biteSpecFor, biteReachRect, isInBiteRect, isBiteSubject, canStartBite, isBiteResolveDue,
  biteBodyOverlapsPlayer, isBiteInterruptedByMove, isBiteFrozen, BITE_RECOVER_STILL_MS,
  COUNTER_RECOVER_STILL_MS,
  isInBiteCircle, // ★§16-C(転移噛み・C-3-a1): この技だけ判定を円で取る
  counterInterruptPatch, // カウンター成立の技の中断(格闘の大踏み潰しと共有)
} from './enemyBite';
import { LICH_BLINK_RADIUS_PX } from './lichBlink'; // §16-C: 予告円の半径=判定円の半径(C-4)
import { BAT_GRAB_HOLD_MS } from './chaffMoves'; // ★PACING_PUZZLE.md §16-1(bat の掴み)
import { EGG_BLAST_RADIUS } from '../world/mines';
import {
  notifySkillProc,
  isCounterActive, // ★カウンター成立の唯一の判定(v0.25.3926・刃が出ている間だけ)
  isBrawlerGuarding, // ★格闘の構え(research/BRAWLER.md §3-2)
  brawlerGuardReflectsProjectileNow, // ★格闘の構えが弾を打ち返すか(払った構え=全部・弱い構え=ジャストの窓の内だけ)
  useGameStore, isSeekerActive, skillLevel, counterReplyDamage, enemyDeathLabel, combatActorPlayer,
  ENEMY_ATTACK_SPEED_MULT, SCREAMER_BUFF_MULT,
  COUNTER_EXTEND_PER_HIT, COUNTER_HITSTOP_MS, COUNTER_SHAKE_MS, COUNTER_SHAKE_MAG, COUNTER_ZOOM_MAG, MELEE_FINISH_SLOW_MS, MELEE_FINISH_SLOW_HOLD_MS,
  KNOCKBACK_DURATION, KNOCKBACK_SPEED, COUNTER_KNOCKBACK_LAUNCH, COUNTER_KNOCKBACK_SPEED,
  PLAYER_KNOCKBACK_SPEED,
  INVULN_MS, // ★判定時置換ミラー(2026-08-27): 守護霊の接触受け流しi-frame(プレイヤーのinvulnerable相当)
  CRIT_DAMAGE_MULT, BOSS_CRIT_DAMAGE_MULT, STUN_DURATION_MS,
  GIANT_SCRIPT_ENABLED, GIANT_JUMP_RADIUS, GLEN_TRIJUMP_RADIUS, GIANT_GLIDE_HALF_WIDTH,
  bossCritCdMult,
  currentFriendlyShield, noteShieldGuard, shieldGuardsPlayerLine, type PumpkinBlast, // research/SHIELD_BLOCK.md: シールドで技を防ぐ
  REFLECT_DAMAGE_MULTIPLIER, // SKILL_BUILD_REDESIGN.md §28(B7/§28-1): 弾幕の王の倍率計算に使う基準値
  counterMasterAwakenBuffPatch, // v0.25.3303 カウンターマスター覚醒(成立後3秒+30%)
  applyCounterMasterRefund, // カウンターマスター: 成立時に近接・サブウェポン・リロードの残りを前倒し
  playerPvpChipPatch, // ★SAME_ARENA §9(対人体勢): 幻影の弾クリ/弾パリィ返しの被弾でプレイヤー体勢を削る
  brawlerGuardCounterFx, // 格闘の構えの受け(research/BRAWLER.md §8-5)
  brawlerJustStunMult, // 格闘のジャスト構え=カウンターの気絶2倍(research/BRAWLER.md §12-2)
  playerCounterGuardMult, type DamagePostureSpec, // ★体勢の削り(research/dps-sim/POSTURE_SPEC.md)
  spawnPostureBreakFx, // 体勢が崩れた時の合図(紫の輪・光・BREAK!=全経路で同じ1本)
  leverGuardCount, // 格闘のレバーガードで受けた回数(research/BRAWLER.md §12-1c)
  abilityInvulnPatch, // 技の無敵(sourceId 付きの攻撃も弾く)
  applyWeaponSkillReadShot, // 武器の熟練度スキル「見切り」(research/WEAPON_SKILLS.md)
} from '../store/gameStore';
import { markPvpCritSlow, isPvpIncapacitated } from './pvpPosture'; // ★SAME_ARENA §9: クリ被弾の2/3減速+紫中の弾パリィ停止
// v0.25.3496(社長指示「四角の帯に当たりも戻して」): 帯の判定は描いてある四角そのもの。
import { distToBandRect } from './geometry';
import { blastBlockedByShield, splitBeamAtShield, beamStripsHit, shieldContactPoint, type BeamShieldSplit } from '../world/shieldBlock'; // research/SHIELD_BLOCK.md
import { circleHitsFan } from './heroScript';
import { applyBlastToHero, applyHeroBlastToEnemies, markHeroHit, heroAsTarget, damageHeroByEnemy, hitHeroShape, healHeroForHits } from './heroBlast'; // research/MUTANT_HERO.md
import { knockbackUntilAfterStop, blastKnockbackOf, blastPushDir } from './playerHurt'; // 押し出しはヒットストップが明けてから(社長指摘2026-10-08)
import { applyBlastToEscorts, applyEnemyProjectilesToEscorts, hitEscortShape } from './escortHit'; // research/ESCORT_TARGETED.md §3: 進軍NPCも同じ入口で被弾
import { escortBodyRect, escortCenter, ESCORT_BODY_SIZE } from './escortHealth';
import { escortAggroCandidates, hittableEscorts } from './escortView';
import { notifyCounterHit, notifyMoveCounter } from './playerTraits'; // BOT_AND_GHOST.md G1/G4a(計測専用・挙動不変)
import { recordCritHit, recordPostureBroken } from './botTelemetry'; // PACING_PUZZLE.md §7-11c(4): クリ計測口(計測専用・挙動不変)
import { contactDamageMoveKey } from './moveReaction'; // G4a(§2.9): 接触被弾の技キー導出(記録専用)
import { applyGhostCounterMaster } from './actorCounterMaster'; // カウンターマスター(守護霊)
import { peekGhostCounterClaim, consumeGhostCounterClaim, applyGhostCounterEffect, applyGhostReflectCounterFx, ghostCounterBlueLayer, type GhostCounterClaim } from './ghostCounter'; // v0.25.2480: 守護霊カウンターの城ボス系合流 / v0.25.2525: 弾反射の成立演出 / 2026-08-27: 判定時置換ミラー / v0.25.3985: 受け流しも同じ青い成立層
import { npcSfxDistGain } from './npcSfx'; // CRIT-UNIFY §9.3: ゴーストのブラストパリィ成立SEの距離減衰(escort/他ゴースト経路と同流儀)
import { applyBossPostureDamage, counterChipFor, isStrongIndividual } from './bossPosture'; // v0.25.2946: 裏ボス体当たりの受け流し(体幹削り)
import { counterMoveKeyOf, counterMoveRowOf, counterWeightOf } from './postureChip'; // ★体勢の削りの台帳(research/dps-sim/POSTURE_SPEC.md)
import { shouldSkipBossContactParry, skipThorDashRunContactDamage } from './counterReach'; // v0.25.3809(8巡目 重大4): 受け流しへ落とさない州の述語(純関数)
// v0.25.3810(9巡目 重大3): counter-leap の起点/到達点は useGameLoop と**同じ純関数**から出す
// (このファイルに複製の既定式が残っていて、台帳の外なので `* 0`/符号反転が全緑だった)。
import { counterLeapOrigin, counterLeapTarget } from './thorDashPushback';
// SKILL_BUILD_REDESIGN.md §28(B7/§28-1): 弾幕の王(barrage-king)=反射弾のダメ・体勢削り倍率+貫通1。
import { barrageKingMult, BARRAGE_KING_PIERCE } from './skillEffectsB7';
import { PLANT_CLOSE_MS, PLANT_CLOSE_GRACE_MS, usesShotWindup } from './plantShot'; // 社長支給2026-09-21: 花が閉じ切った瞬間に撃つ
import { pickIaiSubject } from './katanaIaiCounter'; // 居合一閃(research/KATANA_TSUBAME.md §5-5)の相手=一番近い主
import { groundBlastCircleHits } from './groundJump'; // 円の爆風の当たり(ジャンプ着地と拳鬼の跳びかかりで共通)

// v0.25.2946(社長裁定「体勢値は削ってあげたら?」): 裏ボス系の**追跡中の体当たり**への受け流し。
// `?bossparry=0` で無効(従来=カウンター窓中でも接触ダメージ素通し)へ完全復帰。
const BOSS_CONTACT_PARRY_ENABLED = typeof window === 'undefined'
  || new URLSearchParams(window.location.search).get('bossparry') !== '0';
// v0.25.2949(社長実機報告「カウンターしてもすぐ食らって死ぬ。もう少しボス硬直した方がいい。逃げられない」):
// 受け流し成立でボスを rootUntil で900ms拘束(=BOSS_RECOVER_FLOOR_MSと同じ「1発ぶんの休符」)。
// rootUntil は3実装経路(useGameLoop裏ボス/angelBossTick/idolTick)全てが移動停止として見る既製の場
// (トラップ拘束と同じ)なので、経路の取りこぼしが構造的に起きない。i-frame(700ms)+拘束900msで
// 張り付きから確実に離脱できる。拘束中は既存仕様どおり銃クリ率+10%(トラップと同じ扱い)。
const BOSS_CONTACT_PARRY_ROOT_MS = 900;

// 演出・音・死亡演出のコールバック注入(ヘッドレスではno-op)。判定条件自体はこのファイル内に残る。
export interface CombatEffects {
  playSfx: (key: SfxKey, gainMult?: number, durationMsOverride?: number) => void;
  spawnFlash: (color: string, duration?: number) => void;
  spawnRing: (x: number, y: number, startRadius: number, endRadius: number, color: string, width?: number, duration?: number, easeOut?: boolean, judge?: boolean) => void;
  spawnBurst: (x: number, y: number, color: string, count?: number) => void;
  spawnGlow: (x: number, y: number, radius: number, color: string, duration?: number) => void;
  spawnCallout: (x: number, y: number, text: string, color: string, opts?: { scale?: number; serif?: boolean; bg?: number; holdMs?: number; duration?: number }) => void;
  spawnDamageNumber: (x: number, y: number, value: number, crit?: boolean, opts?: { enemyId?: string }) => void;
  spawnEggFluidSplash: (x: number, y: number, intensity?: number) => void;
  triggerHitImpact: (stopMs: number, shakeMs: number, shakeMag: number, zoomMag: number) => void;
  addMeleeFinishCombo: (amount?: number) => void;
  triggerPlayerDeath: (x: number, y: number) => void;
  markMeleeSwingFx: () => void;
  // 補修バッチ3次(A-新2): 使者(hangedman)の接触致命にCD無視の最大ズームアテンションを付ける口。
  // gameStore.tsのtriggerFinishImpact(既存の致命演出=幻影/裏ボス等の全致命が通る唯一の経路)と
  // 同じシグネチャ(戻り値は呼び出し側で使わないためvoid化)。
  triggerFinishImpact: (targetX: number, targetY: number, forceMaximumZoom?: boolean) => void;
}

/**
 * ★カウンター(ジャンプ着地の弾き・突進/気絶の弾き)で倒した時の報酬と死亡の絵(社長報告2026-10-12
 * 「ジャンプ攻撃をカウンターしてパンプキン倒すと、消える。報酬も出ない」)。
 * この2経路は damageEnemy を直に呼ぶだけで、銃キル(useGameLoop の弾の命中)や他の非近接キル(ロケットの爆風・錬金の起爆)が
 * 呼び手側で出している **死亡の声・血しぶき・通貨・経験値・強個体の武器箱** を1つも出していなかった
 * =死体が少し飛んで消えるだけ・何も落ちない。ここで同じ一式を出す(既存の非近接キルと同じ並び)。
 */
export const rewardCounterKill = (fx: CombatEffects, e: Enemy): void => {
  const st = useGameStore.getState();
  const ex = e.x + e.width / 2, ey = e.y + e.height / 2;
  if (fx !== NOOP_COMBAT_EFFECTS) void import('../audio/audioManager').then(m => m.playEnemyDeath());
  const heavy = isPumpkinTier(e.type) || e.type === 'giantbat';
  fx.spawnBurst(ex, ey, '#dc2626', heavy ? 30 : 16);
  fx.spawnBurst(ex, ey, '#7f1d1d', heavy ? 13 : 7);
  st.dropEnemyCurrency(e, ex, ey);
  st.dropEnemyXp(e, ex, ey, 'pickup-xp-counter');
  if (heavy) {
    st.addPickup({ id: `pickup-crate-${e.id}`, x: ex - 8, y: ey - 8 - 18, type: 'weapon-crate', value: 0, worldDrop: true });
    fx.spawnRing(ex, ey, 10, 80, 'rgba(96,165,250,0.7)', 3, 500);
  }
};

// ヘッドレス(playtestDriver.ts)用: 全て何もしない(判定条件の評価そのものには影響しない)。
export const NOOP_COMBAT_EFFECTS: CombatEffects = {
  playSfx: () => {},
  spawnFlash: () => {},
  spawnRing: () => {},
  spawnBurst: () => {},
  spawnGlow: () => {},
  spawnCallout: () => {},
  spawnDamageNumber: () => {},
  spawnEggFluidSplash: () => {},
  triggerHitImpact: () => {},
  addMeleeFinishCombo: () => {},
  triggerPlayerDeath: () => {},
  markMeleeSwingFx: () => {},
  triggerFinishImpact: () => {},
};

// ==== G4b(BOT_AND_GHOST.md §2.9・社長裁定「1:は当然当たらないと意味がない」v0.25.2454返信) ====
// ボスの特殊技をゴースト(summons kind='ghost-ally')にも当てる。掟:
//  - 判定式はプレイヤーと同じ幾何(円=中心距離<=半径+当たり半径 / カプセル=distToSegment)。
//    ゴーストの位置・当たり半径はsummonの既存値(中心+max(w,h)/2。矩形判定の弾はsummonの矩形そのまま)。
//  - ダメージはプレイヤーが受けるのと同じ量。HP減算/死亡→解散は既存のdamageSummon(i-frame=INVULN_MS・
//    health<=0でsummonsから除去=解散)に乗せる。新しい死亡処理は作らない。
//  - ノックバック・画面シェイク・被弾音などプレイヤー専用の副作用は付けない。被弾表現は既存の
//    summon被弾と同じ(青バースト#bae6fd×3+描画側がlastHitでシェイク)。
//  - プレイヤーへの判定・ダメージは1bitも変えない(全て独立した追加分岐)。
//  - ゴースト不在時のコストゼロ: 各フックはsummonsのfind(通常0〜2件)だけで即抜ける。

/** 場に居るゴースト(守護霊)。不在ならundefined(全G4bフックの共通ゲート)。 */
const findGhostAlly = () => useGameStore.getState().summons.find(s => s.kind === 'ghost-ally');

/**
 * ゴーストへのボス技ダメージ適用(既存経路に乗せるだけ)。実際にHPが減った時(i-frame外)だけ
 * 既存のsummon被弾表現(青バースト)を出す。死亡時はdamageSummonのfilterが除去=既存の解散経路。
 */
// v0.25.2514(監査項目7): fromX/fromY=ダメージ源(爆心/技の起点/弾の位置)。被弾ノックバックの向きに使う
// (プレイヤーのdamagePlayerと同じ引数の意味)。省略時はノックバックなし=従来挙動。
const damageGhostAllyByBossMove = (
  ghostId: string, amount: number, burst?: (x: number, y: number) => void,
  fromX?: number, fromY?: number, source?: string,
): void => {
  const before = useGameStore.getState().summons.find(s => s.id === ghostId);
  if (!before) return;
  useGameStore.getState().damageSummon(ghostId, amount, fromX, fromY, source);
  const after = useGameStore.getState().summons.find(s => s.id === ghostId);
  if (burst && after && after.health < before.health) {
    burst(after.x + after.width / 2, after.y + after.height / 2);
  }
};

/**
 * 線分カプセル技(トール一閃/突き/払い・ミーミルレーザー)のゴースト被弾。プレイヤー側の判定
 * (線分への射影距離<=halfWidth+当たり半径)と同じ幾何をゴースト中心で評価する。useGameLoopの
 * ボス技ブロック(技のactive中・毎フレーム)から呼ぶ=タイミングも同じ。連続ヒットはdamageSummonの
 * i-frame(INVULN_MS)が間引く(プレイヤーのdamagePlayer i-frameと同型)。
 */
// ★判定時置換ミラー(社長裁定2026-08-27・GHOST_PARITY_LEDGER.md ★仕様v2 §成立地点2/監査R5):
// 戻り値で「何が起きたか」を呼び出し元へ返す——'countered'=窓が生きていた=ダメージを出さずに置換
// (呼び出し元がプレイヤー側と同じ countered を立てて技を中断する)。'hit'=従来どおり被弾。'miss'=圏外。
export type GhostCapsuleHitResult =
  | { kind: 'countered'; claim: GhostCounterClaim; ghostX: number; ghostY: number }
  | { kind: 'hit' }
  | { kind: 'miss' };
export const applyGhostAllyCapsuleHit = (
  fx0: number, fy0: number, tx0: number, ty0: number, halfWidth: number, damage: number,
  burst?: (x: number, y: number) => void, source?: string,
  // 省略時=置換なし(従来挙動)。ボスidを渡した呼び出しだけが判定時置換の対象になる。
  // 呼び出し元はプレイヤー成立フレームでは undefined を渡す(プレイヤー優先=同フレーム二重成立禁止)。
  counterBossId?: string,
): GhostCapsuleHitResult => {
  // research/MUTANT_HERO.md §4-1: 同じ帯は英雄(第三者の的)にも当たる(守護霊の有無と無関係・同じ技から700msに1回)。
  hitHeroShape({ kind: 'capsule', fx: fx0, fy: fy0, tx: tx0, ty: ty0, hw: halfWidth }, damage, counterBossId, source ?? 'capsule');
  hitEscortShape({ kind: 'capsule', fx: fx0, fy: fy0, tx: tx0, ty: ty0, hw: halfWidth }, damage, counterBossId, source ?? 'capsule'); // research/ESCORT_TARGETED.md §3: 進軍NPCも(守護霊=下の分岐/英雄と同じ入口)
  const ghost = findGhostAlly();
  if (!ghost) return { kind: 'miss' };
  const gcx = ghost.x + ghost.width / 2, gcy = ghost.y + ghost.height / 2;
  const gr = Math.max(ghost.width, ghost.height) / 2;
  if (distToBandRect({ x: gcx, y: gcy }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }, halfWidth) <= gr) {
    // カプセルが守護霊に触れた瞬間=判定時。窓が生きていれば置換(ダメージも被弾打刻もしない)。
    // 効果(青Counter!+確定クリ+技中断)は呼び出し元が per-boss ハンドラで適用する。
    if (counterBossId !== undefined) {
      const claim = consumeGhostCounterClaim(counterBossId, Date.now());
      if (claim !== null) return { kind: 'countered', claim, ghostX: gcx, ghostY: gcy };
    }
    // 被弾KBの源=技の起点(ボス側)=プレイヤー側のカプセル技被弾と同じ「飛んできた方から弾かれる」向き。
    damageGhostAllyByBossMove(ghost.id, damage, burst, fx0, fy0, source ?? 'capsule');
    return { kind: 'hit' };
  }
  return { kind: 'miss' };
};

// useGameLoop.ts側のローカル定数(値そのものは元のまま・二重管理を避けるため引数化)。
// - thorOrbitDist/thorCounterLeapMs: トール(裏ボス)のジャンプ攻撃パリィ後の後退旋回に使う値。
// - grenadeBlastRadius/grenadeBlastDamageMult: ボムカウンターで反射弾がランチャー化した時の爆発。
// - counterReflectSlowMs: 弾反射カウンター成立時のリング/グロー演出時間。
export interface CombatTunables {
  thorOrbitDist: number;
  thorCounterLeapMs: number;
  grenadeBlastRadius: number;
  grenadeBlastDamageMult: number;
  counterReflectSlowMs: number;
}

// ★PACING_PUZZLE.md §10-14#2(R2)/§10-15#2: フィルの技14種の州名接頭辞(§10-12#7の命名規約
// `phill-<move>-*`)。パリィ解決の瞬間(blast消化)に「今どの技の途中か」を州名から逆引きするための表。
// 新しい移動を持たない状態(接頭辞が衝突しない=13技名どうしで前方一致の衝突は無い)ので単純な
// startsWith 判定で足りる。
const PHILL_MOVE_SLUGS = [
  'lightrain', 'lancefan', 'wingslash', 'wingthrust', 'wingcombo', 'summon', 'goldring',
  'judgment', 'cage', 'meteor', 'ringtoss', 'dive', 'feathershot',
] as const;
const PHILL_RECOVER_STATE_BY_SLUG: Readonly<Record<(typeof PHILL_MOVE_SLUGS)[number], Enemy['bossState']>> = {
  lightrain: 'phill-lightrain-recover', lancefan: 'phill-lancefan-recover',
  wingslash: 'phill-wingslash-recover', wingthrust: 'phill-wingthrust-recover',
  wingcombo: 'phill-wingcombo-recover', summon: 'phill-summon-recover',
  goldring: 'phill-goldring-recover', judgment: 'phill-judgment-recover',
  cage: 'phill-cage-recover', meteor: 'phill-meteor-recover',
  ringtoss: 'phill-ringtoss-recover', dive: 'phill-dive-recover',
  feathershot: 'phill-feathershot-recover',
};

// ⑤ パンプキン/lab-zombie-3のジャンプ着地爆発(範囲狭め)。store が記録した着地点(pumpkinBlasts)を
// 消化し、爆発FXを出しつつ半径内ならプレイヤーへダメージ(無敵中は無効)。カウンター窓中ならパリィ
// (クリティカル反撃+トールは後退旋回へ移行)。死亡時は triggerPlayerDeath を呼ぶ。
export const applyPumpkinBlastDamage = (fx: CombatEffects, tunables: Pick<CombatTunables, 'thorOrbitDist' | 'thorCounterLeapMs'>): void => {
  const blasts = useGameStore.getState().pumpkinBlasts;
  if (blasts.length === 0) return;
  // スカジ氷=専用SE(社長提供) / それ以外(パンプキン着地等)=heavy-impact。
  // research/MUTANT_HERO.md: 英雄の斬撃・タックルは自分の音(下)。叩きつけ(棹立ち・跳躍)は重い音のまま。
  // ステージ2の這う塊(crawler-slam)は自分の配線(labCrawlerTick)が距離で弱めて鳴らすので、ここでは鳴らさない。
  if (blasts.some(b => !b.ice && !b.moveKey?.startsWith('hero-') && b.moveKey !== 'liberty-flag' && b.moveKey !== 'liberty-arrow' && b.moveKey !== 'crawler-slam' && b.moveKey !== 'astro-flag' && b.moveKey !== 'astro-debris' && b.moveKey !== 'wraith-scream' && b.moveKey !== 'miguel-swordrain' && b.moveKey !== 'lake-dash' && b.moveKey !== 'lake-uppercut')) fx.playSfx('heavy-impact'); // 湖の主の突進(毎フレーム積む体当たり)・突き上げは爆発ではない(音は lakeLordTick が段ごとに1回)
  // ミゲル「剣雨十字」の剣が地面に刺さる音(爆発ではない)。同じフレームに何本刺さっても1回。
  if (blasts.some(b => b.moveKey === 'miguel-swordrain')) fx.playSfx('anchor-plant', 0.6);
  // research/ASTRONAUT_HORDE.md §4: 宇宙飛行群の投げ物。爆発(ミサイル・隕石)は爆発音を重ね、国旗・残骸は地面に刺さる音。
  if (blasts.some(b => b.moveKey === 'astro-missile' || b.moveKey === 'astro-meteor')) fx.playSfx('bomb');
  if (blasts.some(b => b.moveKey === 'astro-flag')) fx.playSfx('anchor-plant', 0.8);
  // 残骸: 周りに降り注ぐ物(§12-1)は本体から離れた所にも落ちるので、聞こえる距離で弱める(画面の外で同じ大きさで鳴り続けない)。
  if (blasts.some(b => b.moveKey === 'astro-debris')) {
    const st0 = useGameStore.getState(), pl = st0.player, pcx = pl.x + pl.width / 2, pcy = pl.y + pl.height / 2;
    const g = Math.max(...blasts.filter(b => b.moveKey === 'astro-debris').map(b => npcSfxDistGain(b.x, b.y, pcx, pcy, st0.camera, st0.gameBounds)));
    if (g > 0.02) fx.playSfx('anchor-plant', 0.45 * g);
  }
  if (blasts.some(b => b.moveKey === 'liberty-arrow')) fx.playSfx('anchor-plant', 0.5); // 矢の雨: 土に突き立つ音(旗振りと耳で区別できるように。同じフレームに何本刺さっても1回)
  if (blasts.some(b => b.moveKey === 'hero-slam')) fx.playSfx('hero-slam');
  if (blasts.some(b => b.moveKey === 'hero-slash')) fx.playSfx('hero-slash');
  if (blasts.some(b => b.moveKey === 'liberty-flag')) fx.playSfx('whip-swing'); // 旗(解放軍群): 刃の風切りではなく布が鳴る音
  if (blasts.some(b => b.moveKey === 'hero-tackle')) fx.playSfx('hero-tackle-hit');
  if (blasts.some(b => b.ice)) fx.playSfx('skadi-ice');
  const bp = useGameStore.getState().player;
  const bpcx = bp.x + bp.width / 2;
  const bpcy = bp.y + bp.height / 2;
  const counterActive = isCounterActive(bp, Date.now());
  // ★v0.25.3591: noDamage=この爆風のパリィは**体勢だけ削ってHPダメージは0**(飛んでくる刃を弾いた時)。
  // postureKey=★体勢の削りの重みを引く技のキー(成立の**前**=中断パッチより前に捕まえる・research/dps-sim/POSTURE_SPEC.md §6 A4)。
  const parriedEnemyIds: { id: string; bx: number; by: number; noDamage?: boolean; postureKey: string | null }[] = [];
  // 持ち主に効果を返さない弾き(矢の雨=parryLocal)。演出・無敵・CD返還はプレイヤー側で通常どおり出す。
  // ★体勢(監査の指摘3): 持ち主へは体勢の削りだけ届ける(重み×5%・構えの倍率・25%で頭打ち・待ちを見ない)。id=持ち主・postureKey=弾いた技のキー。
  const localParries: { bx: number; by: number; id: string; postureKey: string | null }[] = [];
  // G4b: 爆発/カプセルの合流点=ここでゴーストも受ける(タグ付き21箇所超を一括カバー)。対象は
  // **ボス(isEngageableBoss)の爆発のみ**(パンプキン/lab-zombie-3の着地爆発=非ボスは従来どおり
  // プレイヤーのみ)。ゴースト不在ならfind1回で抜ける=コストゼロ。位置/半径はループ前のスナップ
  // ショットでよい(この解決ループ中にゴーストは動かない。多重ヒットはdamageSummonのi-frameが間引く)。
  const ghostAlly = findGhostAlly();
  const enemiesForGhost = ghostAlly ? useGameStore.getState().enemies : [];
  const gacx = ghostAlly ? ghostAlly.x + ghostAlly.width / 2 : 0;
  const gacy = ghostAlly ? ghostAlly.y + ghostAlly.height / 2 : 0;
  const gar = ghostAlly ? Math.max(ghostAlly.width, ghostAlly.height) / 2 : 0;
  // research/SHIELD_BLOCK.md: 味方の盾(最大1枚)。無ければ null=以下の盾の分岐は全部素通り(1bitも変わらない)。
  const shield = currentFriendlyShield();
  const bpRect = { x: bp.x, y: bp.y, width: bp.width, height: bp.height };
  for (const bRaw of blasts) {
    // レーザー(beam 印の帯)は盾が壁: 盾の影(盾の幅だけ)に入る中央の帯は盾の面で止まり、影の外の縁は全長のまま通る(§8 光線の幅)。
    // 割った帯の並び(strips)を プレイヤー・守護霊・英雄・軍人の全員の当たりに使う。先は四角(distToBandRect)なので tipExt。
    let b: PumpkinBlast = bRaw;
    let beamSplit: BeamShieldSplit | null = null;
    if (shield && bRaw.beam && bRaw.capsule) {
      const c = bRaw.capsule;
      beamSplit = splitBeamAtShield(c.fx, c.fy, c.tx, c.ty, c.halfWidth, shield, true);
      if (beamSplit) b = { ...bRaw, strips: beamSplit.strips };
    }
    if (b.ice) {
      // スカジ氷=青版の爆発エフェクト(社長指示。爆発処理自体は流用)。
      fx.spawnFlash('rgba(140,200,255,0.16)', 200);
      fx.spawnRing(b.x, b.y, 6, b.radius, 'rgba(150,210,255,0.9)', 4, 300, false, true);
      fx.spawnBurst(b.x, b.y, '#bfe6ff', 16);
      fx.spawnGlow(b.x, b.y, b.radius, 'rgba(150,210,255,', 280);
    } else if (b.moveKey?.startsWith('hero-')) {
      // research/MUTANT_HERO.md: 英雄の一撃。斬撃の弧は描画(pixiScene)が出す。叩きつけ・タックルは砂埃と土の色の輪
      // (派手さの絵=判定より大きく。全画面の橙のフラッシュは出さない=爆発ではない)。
      if (b.moveKey === 'hero-slam' || b.moveKey === 'hero-tackle') {
        const r0 = b.fan ? b.fan.radius : b.capsule ? b.capsule.halfWidth * 2 : b.radius;
        const sx = b.fan ? b.fan.cx : b.capsule ? b.capsule.tx : b.x, sy = b.fan ? b.fan.cy : b.capsule ? b.capsule.ty : b.y;
        fx.spawnRing(sx, sy, 10, r0 * 1.35, 'rgba(120,96,72,0.85)', 6, 520);
        fx.spawnRing(sx, sy, 6, r0 * 0.9, 'rgba(40,30,26,0.75)', 4, 420);
        fx.spawnBurst(sx, sy, '#6b5444', 22);
      }
    } else if (b.moveKey === 'liberty-flag') {
      // research/LIBERTY_HORDE.md §4b: 旗振り。振りの跡は描画(pixiScene)が旗と同じ道で出す。ここは薙いだ扇の**縁に沿って**
      // 巻き上がる土と骨の粒(派手さの絵=判定より外まで。全周の輪・全画面のフラッシュは出さない=爆発ではない)。
      const f = b.fan;
      if (f) {
        const N = 7;
        for (let i = 0; i < N; i++) {
          const a = f.angle - f.halfArc + (2 * f.halfArc * i) / (N - 1);
          const r = f.radius * (0.92 + 0.12 * ((i * 37) % 5) / 4);
          fx.spawnBurst(f.cx + Math.cos(a) * r, f.cy + Math.sin(a) * r, i % 3 === 1 ? '#7f1d1d' : '#8a6e58', 9);
        }
      }
    } else if (b.moveKey === 'liberty-arrow') {
      // research/LIBERTY_HORDE.md §4c: 矢が刺さる。土が跳ねる粒と小さな土煙の輪(矢の絵と刺さった跡は描画が出す)。全画面フラッシュなし。
      fx.spawnBurst(b.x, b.y, '#a08a70', 12);
      fx.spawnRing(b.x, b.y, 4, b.radius * 0.9, 'rgba(160,138,112,0.6)', 3, 300);
    } else if (b.moveKey === 'astro-missile') {
      // research/ASTRONAUT_HORDE.md §4 ミサイル: 中範囲の爆発(派手さの絵=判定より外まで火と煙)。
      fx.spawnFlash('rgba(255,150,60,0.18)', 220);
      fx.spawnRing(b.x, b.y, 10, b.radius * 1.35, 'rgba(255,170,80,0.95)', 6, 420);
      fx.spawnRing(b.x, b.y, 6, b.radius * 0.95, 'rgba(60,40,32,0.8)', 5, 520);
      fx.spawnBurst(b.x, b.y, '#fb923c', 26);
      fx.spawnBurst(b.x, b.y, '#fde68a', 12);
      fx.spawnBurst(b.x, b.y, '#3f3a36', 14);
      fx.spawnGlow(b.x, b.y, b.radius * 1.4, 'rgba(255,150,60,', 380);
    } else if (b.moveKey === 'astro-meteor') {
      // §4 隕石: 超広範囲(紫=弾けない)。白く焼けた閃光→紫の衝撃の輪が二重→土と岩の破片を縁まで撒く。
      fx.spawnFlash('rgba(236,226,255,0.42)', 420);
      fx.spawnRing(b.x, b.y, 24, b.radius * 1.3, 'rgba(196,160,255,0.95)', 14, 820); // 紫の輪=弾けない一撃だったことの残響(判定の円と同じ色)
      fx.spawnRing(b.x, b.y, 16, b.radius * 0.95, 'rgba(255,214,170,0.9)', 10, 620);
      fx.spawnRing(b.x, b.y, 10, b.radius * 0.55, 'rgba(70,52,44,0.85)', 8, 700);
      for (let i = 0; i < 9; i++) { // 破片は角度も距離も量もばらす(等角に並べない)
        const a = (i / 9) * Math.PI * 2 + Math.random() * 0.6, r = b.radius * (0.25 + Math.random() * 0.7);
        fx.spawnBurst(b.x + Math.cos(a) * r, b.y + Math.sin(a) * r, Math.random() < 0.3 ? '#fdba74' : Math.random() < 0.5 ? '#7c6a58' : '#5a4636', 14 + Math.floor(Math.random() * 16));
      }
      fx.spawnBurst(b.x, b.y, '#fff7ed', 30);
      fx.spawnGlow(b.x, b.y, b.radius * 1.5, 'rgba(196,160,255,', 900);
    } else if (b.moveKey === 'miguel-swordrain') {
      // ミゲル「剣雨十字」の剣が地面に突き刺さる(紫=弾けない)。主役は土煙と土くれ(派手さの絵=判定より大きく外まで):
      // 土煙の輪を二重(太さ・速さを変える)+土くれ+紫の残響の輪。白い粒は切っ先に3〜4粒だけ。全画面の明滅は出さない
      // (何本も続くので爆発扱いにしない)。光は小さく薄く(強glow未満=投影影を落とさない)。
      // 輪は白い芯を持つ(加算)ので2本だけ: 広がる土煙の輪と、判定の円と同じ紫の残響。土は切っ先の周りの数か所から散らす。
      fx.spawnRing(b.x, b.y, 10, b.radius * 2.2, 'rgba(210,190,160,0.85)', 8, 560);
      fx.spawnRing(b.x, b.y, 4, b.radius * 1.15, 'rgba(196,160,255,0.85)', 3, 300); // 判定の円と同じ紫の残響
      fx.spawnBurst(b.x, b.y, '#b9a58c', 18 + Math.floor(Math.random() * 10));
      for (let i = 0; i < 3; i++) { // 土煙の塊を角度も距離もばらして3か所(等間隔に並べない)
        const a = Math.random() * Math.PI * 2, r = b.radius * (0.35 + Math.random() * 0.5);
        fx.spawnBurst(b.x + Math.cos(a) * r, b.y + Math.sin(a) * r * 0.6, i === 0 ? '#c9b593' : '#a08a70', 8 + Math.floor(Math.random() * 8));
      }
      fx.spawnBurst(b.x, b.y, '#5a4636', 10 + Math.floor(Math.random() * 6)); // 土くれ
      fx.spawnBurst(b.x, b.y, '#f5f3ff', 3 + Math.floor(Math.random() * 2));
      fx.spawnGlow(b.x, b.y, 20, 'rgba(110,96,140,', 200); // 加算なので暗い色=薄い光(小glowはαを持たない)
    } else if (b.moveKey === 'wraith-scream') {
      // research/WRAITH_MUTANT.md §4 亡霊の叫び(紫=弾けない): 声の衝撃が紫がかった灰色の輪になって外へ何重にも広がる(派手さの絵=判定より外まで)。
      // 爆発ではない=全画面の橙のフラッシュは出さない。輪は太さ・速さ・色をばらす(等間隔の波紋にしない)。
      // 判定の円の縁より外まで届く一番大きな輪だけここで出す(追い打ちの輪・頭の高さの輪・光は wraithTick が時間をずらして出す)。
      fx.spawnRing(b.x, b.y, 24, b.radius * 1.5, 'rgba(196,160,255,0.85)', 12, 700);
    } else if (b.moveKey === 'lake-dash') {
      // research/LAKE_LORD.md: 湖の主の突進の体当たり。走りの間は毎フレーム積む=ここでは何も出さない(水しぶき・航跡は lakeLordTick が走りに合わせて出す)。
    } else if (b.moveKey === 'lake-uppercut') {
      // research/LAKE_LORD.md §4-4: 突き上げ。水が噴き上がる(爆発ではない=全画面の明滅なし・橙は出さない)。大きな水しぶきは lakeLordTick の splash。
      fx.spawnRing(b.x, b.y, 8, b.radius * 1.6, 'rgba(200,230,245,0.8)', 6, 520);
      fx.spawnBurst(b.x, b.y, '#eaf7ff', 14);
    } else if (b.moveKey === 'wraith-grave') {
      // research/WRAITH_MUTANT.md §11 呪い: 墓石が砕ける。石の破片(明るい灰と苔の暗い緑)と土煙(爆発ではない=全画面の明滅なし)。
      // 派手さの絵=判定の半径より大きく外へ散らす。量は1つずつ揺らす(5つ続くので同じ型を押したように見せない)。
      // 弾いた時は墓石の所で砕く(判定の中心=プレイヤーの体の上で砕けない・大きさも当たった時と同じ・クリエイティブ監査#11)。
      const gx = b.fxAt?.x ?? b.x, gy = b.fxAt?.y ?? b.y;
      fx.spawnBurst(gx, gy, '#a8a29e', 16 + Math.floor(Math.random() * 8));
      fx.spawnBurst(gx, gy, '#57534e', 8 + Math.floor(Math.random() * 6));
      fx.spawnBurst(gx, gy + 8, '#4d5a40', 4 + Math.floor(Math.random() * 4));
      fx.spawnRing(gx, gy, 8, 48 + Math.random() * 16, 'rgba(168,162,158,0.75)', 5, 380);
    } else if (b.moveKey === 'astro-flag') {
      // §4 国旗: 刺さった所に土が跳ね、帯に沿って風に巻かれた土埃(爆発ではない=全画面の明滅なし)。
      const c = b.capsule;
      if (c) {
        fx.spawnBurst(c.tx, c.ty, '#a08a70', 18);
        fx.spawnRing(c.tx, c.ty, 6, 54, 'rgba(160,138,112,0.75)', 4, 360);
        for (let i = 1; i <= 4; i++) {
          const u = (i - 0.5 + Math.random()) / 5;
          fx.spawnBurst(c.fx + (c.tx - c.fx) * u, c.fy + (c.ty - c.fy) * u, '#b9a58c', 4 + Math.floor(Math.random() * 5));
        }
      }
    } else if (b.moveKey === 'astro-debris') {
      // §4 残骸: 外板が地面を打つ火花と土煙(8回続くので全画面の明滅は出さない)。
      // 外板が勢いよく地面に刺さる: 土が上へ噴き、火花が散る(8回続くので全画面の明滅は出さない)。量は1枚ずつ揺らす。
      fx.spawnBurst(b.x, b.y, '#8a7a68', 12 + Math.floor(Math.random() * 8));
      fx.spawnBurst(b.x, b.y, '#fde68a', 6 + Math.floor(Math.random() * 6));
      fx.spawnRing(b.x, b.y, 6, b.radius * (1.1 + Math.random() * 0.4), 'rgba(200,190,176,0.7)', 4, 320);
    } else if (b.moveKey === 'crawler-slam') {
      // ステージ2の這う塊の叩きつけ(world/labCrawler.ts)。爆発ではない=全画面の橙のフラッシュは出さない。
      // 手が地面を打った土煙(シートの砂埃と同じ明るいベージュ)と大きな輪、飛び散る破片(派手さの絵=判定より大きく外へ)。
      // 暗い床に溶けないよう明るい色を主にし、暗い破片は少しだけ混ぜる。
      // 5倍の巨体の手(半径約155)なので、輪は大きく・太く、土煙も多く。
      fx.spawnRing(b.x, b.y, 20, b.radius * 2.0, 'rgba(226,206,168,0.9)', 12, 760);
      fx.spawnRing(b.x, b.y, 14, b.radius * 1.35, 'rgba(196,172,134,0.85)', 9, 600);
      for (const [ox, oy] of [[0, 0], [-0.45, 0.2], [0.45, -0.15], [-0.2, -0.4], [0.25, 0.4]] as const) {
        fx.spawnBurst(b.x + ox * b.radius, b.y + oy * b.radius, '#e3cfa6', 26);
      }
      fx.spawnBurst(b.x, b.y, '#bfa57c', 30);
      fx.spawnBurst(b.x, b.y, '#5a4636', 18); // 土くれ・骨の破片
    } else if (b.moveKey === 'driller-thrust') {
      // 削岩型の突き(検収監査#5): 雑魚の通常攻撃なので**全画面フラッシュは出さない**(3.5秒ごとに
      // 画面全体が明滅するのはうるさい)。判定終端の小さな火花+リングだけ(色はドリル=琥珀寄り)。
      const dcx = b.capsule ? b.capsule.tx : b.x, dcy = b.capsule ? b.capsule.ty : b.y;
      fx.spawnRing(dcx, dcy, 4, 26, 'rgba(255,190,90,0.9)', 3, 240);
      fx.spawnBurst(dcx, dcy, '#fbbf24', 10);
    } else if (b.moveKey === 'logger-sweep') {
      // PACING_PUZZLE.md §14-2(伐採人の薙ぎ払い): driller-thrustと同じく雑魚の通常攻撃なので
      // 全画面フラッシュは出さない。帯の長軸がプレイヤー方向と直交するため(突きと違い帯の端点は
      // 「衝突点」ではない)、火花はプレイヤーの実位置に出す。色はチェーンソー=赤茶寄り。
      fx.spawnRing(bpcx, bpcy, 4, 26, 'rgba(220,90,50,0.9)', 3, 240);
      fx.spawnBurst(bpcx, bpcy, '#c2410c', 10);
    } else {
      fx.spawnFlash('rgba(255,150,60,0.16)', 200);
      fx.spawnRing(b.x, b.y, 6, b.radius, 'rgba(255,170,80,0.9)', 4, 300, false, true);
      fx.spawnBurst(b.x, b.y, '#fb923c', 16);
    }
    const pr = Math.max(bp.width, bp.height) / 2;
    // M51: 薙ぎ払い(capsule付き)は円ではなく直線+半幅のカプセル判定(distToSegment流用)。
    // それ以外(パンプキン着地/スカジ氷等)は既存どおり円形(爆心からの距離<=半径+双方の当たり半径)。
    const playerInBlastOf = (bb: PumpkinBlast): boolean => bb.fan
      ? circleHitsFan(bpcx, bpcy, pr, bb.fan.cx, bb.fan.cy, bb.fan.angle, bb.fan.halfArc, bb.fan.radius)
      : bb.strips
      ? beamStripsHit(bb.strips, bpcx, bpcy, pr, true)
      : bb.capsule
      ? distToBandRect({ x: bpcx, y: bpcy }, { x: bb.capsule.fx, y: bb.capsule.fy }, { x: bb.capsule.tx, y: bb.capsule.ty }, bb.capsule.halfWidth) <= pr
      : groundBlastCircleHits(bpcx, bpcy, pr, bb.x, bb.y, bb.radius); // 円の式は utils/groundJump の1本(拳鬼の跳びかかりも同じ式)
    let inBlast = playerInBlastOf(b);
    // research/SHIELD_BLOCK.md §2: 防いだ当たりは「範囲に入っていない」扱い(カウンター/パリィの分岐より前)。
    // ダメージ・押し出し・英雄の回復・被弾反撃・体勢削り・マーク・ヒットストップ・中断を一切起こさない。
    // 盾が防ぐのはプレイヤーの当たりだけ(守護霊・英雄・軍人は下で従来どおり。ただしレーザーは全員が短い帯)。
    if (shield) {
      if (beamSplit) {
        // 光線: 盾に当たっていれば、後ろに誰も居なくても「防いだ」(接点の演出+その攻撃者の区分の耐久)。1回の命中=1回。
        const owner0 = useGameStore.getState().enemies.find(e => e.id === bRaw.enemyId);
        const c0 = beamSplit.contact;
        noteShieldGuard(shield, { attacker: owner0?.type, kind: 'beam', x: c0.x, y: c0.y, dx: c0.ux, dy: c0.uy, sx: c0.sx, sy: c0.sy });
      } else if (inBlast && blastBlockedByShield(b, bpRect, shield)) {
        inBlast = false;
        const owner0 = useGameStore.getState().enemies.find(e => e.id === b.enemyId);
        const org = b.fan ? { x: b.fan.cx, y: b.fan.cy } : b.capsule ? (b.origin ?? { x: b.capsule.fx, y: b.capsule.fy }) : { x: b.x, y: b.y };
        const cp = shieldContactPoint(org.x, org.y, bpcx, bpcy, shield);
        noteShieldGuard(shield, { attacker: owner0?.type, kind: 'hit', x: cp.x, y: cp.y, dx: cp.dx, dy: cp.dy });
      }
    }
    if (inBlast) {
      if (counterActive && !b.noParry) { // 隕石(noParry)は弾けない=紫の文法(ASTRONAUT_HORDE §8 A5)
        // カウンター成立は無敵中でも弾く(=確実にノックバック+クリ反撃)。
        // ※以前は !invulnerable を前提にしていたため、被弾i-frame中だとパリィが
        //   丸ごとスキップされ「カウンターしたのにノックバックしない」が起きていた。
        if (b.parryLocal) localParries.push({ bx: b.x, by: b.y, id: b.enemyId, postureKey: localParryPostureKey(b) });
        else parriedEnemyIds.push({ id: b.enemyId, bx: b.x, by: b.y, ...(b.parryNoDamage ? { noDamage: true } : {}), postureKey: blastPostureKey(b) });
      } else if (!bp.invulnerable) {
        const blastEnemyType = useGameStore.getState().enemies.find(e => e.id === b.enemyId)?.type;
        // ステージ2の這う塊は敵配列に居ない=型の代わりに持ち主の名札で名前を引く(「変異塊の叩きつけ」)。
        // 宇宙飛行群の投げ物は投げ手が倒れた後も当たる=持ち主が居なくても名前を空にしない(ASTRONAUT_HORDE §9)。
        const blastOwnerLabel = blastEnemyType ?? (b.moveKey === 'crawler-slam' ? b.enemyId : b.moveKey?.startsWith('astro-') ? 'mutant-astro' : b.moveKey === 'wraith-scream' ? 'mutant-wraith' : b.moveKey === 'miguel-swordrain' ? 'miguel' : ''); // 剣の雨はミゲルが倒れた後も降る
        // G4a: b.moveKey=どの技の爆発か(記録専用タグ・未設定なら従来どおりundefined)。
        // 検収監査#6: 死因の技名はmoveKeyで分ける(削岩型の突きが「落下攻撃」と表示されていた)。
        // 検収監査#6の継承(§14-2): 死因の技名はmoveKeyで分ける(伐採人の薙ぎ払いが「落下攻撃」と
        // 表示される取りこぼしを防ぐ)。
        const deathMoveLabel = b.moveKey === 'driller-thrust' ? '突き' : b.moveKey === 'logger-sweep' ? '薙ぎ払い'
          : b.moveKey === 'hero-slash' ? '斬撃' : b.moveKey === 'hero-slam' ? '叩きつけ' : b.moveKey === 'hero-tackle' ? '体当たり'
          : b.moveKey === 'jo-slam' || b.moveKey === 'crawler-slam' ? '叩きつけ' : b.moveKey === 'liberty-flag' ? '旗の一振り' : b.moveKey === 'liberty-arrow' ? '矢の雨'
          : b.moveKey === 'astro-missile' ? 'ミサイル' : b.moveKey === 'astro-flag' ? '国旗' : b.moveKey === 'astro-debris' ? '残骸' : b.moveKey === 'astro-meteor' ? '隕石' : b.moveKey === 'wraith-scream' ? '叫び' : b.moveKey === 'wraith-grave' ? '墓石' : b.moveKey === 'miguel-swordrain' ? '剣の雨' : b.moveKey === 'lake-dash' ? '体当たり' : b.moveKey === 'lake-uppercut' ? '突き上げ' : '落下攻撃'; // jo-slam=ヨルムンガルドの弾幕の導入(research/JORM_DANMAKU.md・検収監査 B-4)
        const hurtAtBefore = useGameStore.getState().player.lastHurtAt; // この一撃で段が付いたかを見分ける(下の押し出し)
        const armoredAtBefore = useGameStore.getState().player.hurtArmoredAt; // B12: アーマーで受けたかを見分ける(下の押し出し)
        const leverGuardBefore = leverGuardCount(useGameStore.getState().player); // 格闘のレバーガードで受けたかを見分ける(下の押し出し・research/BRAWLER.md §12-1c)
        // ★レバーガードの「攻撃の向き」= 爆心(扇の要・帯の根元・塊の中心)から離れる向き(社長2026-11-10「爆発は爆心から離れる向き」)。
        const guardFrom = b.pushFrom ?? (b.fan ? { x: b.fan.cx, y: b.fan.cy } : b.capsule ? (b.origin ?? { x: b.capsule.fx, y: b.capsule.fy }) : { x: b.x, y: b.y });
        const died = useGameStore.getState().damagePlayer(b.damage, `${enemyDeathLabel(blastOwnerLabel)}の${deathMoveLabel}`, undefined, undefined, undefined, undefined, b.moveKey, undefined, b.retaliate ? b.enemyId : undefined, { type: blastEnemyType, id: b.enemyId }, { guardFrom, ...(b.nonLethal ? { nonLethal: true } : {}) }); // 被弾反撃: 近接系の技(retaliate旗つき)だけ窓を開く
        fx.playSfx('player-damage');
        // 弾き出し: 爆心から外向きにプレイヤーをノックバック。
        // v0.25.2653: **技ごとの押し量**(b.kbSpeed/kbMs)があればそれを使う。
        // 技の指定が無ければ**被弾の段の押し出し**(接触で食らった時と同じ表=重い一撃ほど遠くへ飛ぶ)。社長指摘2026-10-09「ジャンプ攻撃食らった時、まだ吹っ飛んでない」。
        // 向き: 爆心の真上で食らった時は向いている方の逆へ(真上だと向きが決まらず一歩も飛ばなかった=社長指摘2026-10-10)。
        const face = useGameStore.getState().player.lastDirection ?? { x: 1, y: 0 };
        const pushOrg = b.pushFrom ?? { x: b.x, y: b.y }; // ステージ2の這う塊=塊の中心から離れる向き
        const push = blastPushDir(bpcx - pushOrg.x, bpcy - pushOrg.y, face.x, face.y);
        // B12 スーパーアーマー(THEONE_ROUND2 §4-3): damagePlayer がアーマーで受けた(hurtArmoredAt が変わった)なら、爆風の押し出しも**書かない**
        // (ここは吹き飛びを書く2箇所のうちの1つ。アーマー時は lastHurtAt を書かない代わりに hurtArmoredAt が変わるので、命中は「どちらかが変わった」で見える)。
        const armoredNow = useGameStore.getState().player.hurtArmoredAt !== armoredAtBefore;
        // ★レバーガードで受けた(受けた回数が増えた)爆風も押し出しを書かない=damagePlayer が載せた小さい押しだけが残る(大きな吹き飛ばしを置き換える)。
        const leverGuardedNow = leverGuardCount(useGameStore.getState().player) !== leverGuardBefore;
        if (!armoredNow && !leverGuardedNow) useGameStore.setState(st => {
          const landed = st.player.lastHurtAt !== hurtAtBefore;
          const { speed: kbSp, ms: kbMs } = blastKnockbackOf(PLAYER_KNOCKBACK_SPEED, landed ? st.player.lastHurtTier : undefined, b.kbSpeed, b.kbMs);
          return { player: {
          ...st.player,
          knockbackVx: push.x * kbSp,
          knockbackVy: push.y * kbSp,
          // 押し出しはヒットストップ(damagePlayer が張った)が明けてから始める(社長指摘2026-10-08「ジャンプ攻撃食らっても押し出されなくなってる」)。
          knockbackUntil: knockbackUntilAfterStop(Date.now(), st.hitstopUntil, kbMs),
          knockbackMs: kbMs,
        } };
        });
        if (died) fx.triggerPlayerDeath(bpcx, bpcy);
        if (b.moveKey?.startsWith('hero-')) {
          markHeroHit(b.enemyId);
          // 社長指示2026-10-17「プレイヤーに当てても回復」: 実際に当たった(段が付いた/アーマーで受けた)時だけ。倒したら500。
          const pNow = useGameStore.getState().player;
          if (died || pNow.lastHurtAt !== hurtAtBefore || pNow.hurtArmoredAt !== armoredAtBefore || leverGuardedNow) healHeroForHits(b.enemyId, died ? 0 : 1, died ? 1 : 0); // レバーガードで受けた当たりも「当たった」(体力は減っている)
        }
      }
    }
    // G4b: 同じ爆発をゴーストにも(プレイヤーと同じ幾何・同じ量・同じ解決ループ内)。
    // CRIT-UNIFY §9.3(ゴーストのパリティ拡張): プレイヤーと同じく「ブラストパリィ」を持たせる。
    // ただしプレイヤーのcounterWindowEnd(400ms)ではなく、ゴースト自身のカウンター請求TTL窓
    // (150ms・GHOST_COUNTER_CLAIM_TTL_MS)で成立させる(ゴーストは狭い側許容=既存の作法)。
    // 成立時は共通変換applyGhostCounterEffect(確定クリ+付与無敵)へ合流し、被弾させない。
    // 請求が無い/期限切れなら従来どおり食らう(ゴーストは弾けない=居れば食らう。i-frameはdamageSummon側)。
    if (ghostAlly) {
      const owner = enemiesForGhost.find(e => e.id === b.enemyId);
      // research/MUTANT_HERO.md §4-2-4(社長「守護霊も含めて当たる様に」): 雑魚の爆風(パンプキン・削岩型・伐採人)と
      // 英雄の技も守護霊に当てる(旧: ボスの爆風だけ)。
      if (owner) {
        const inBlastGhost = b.fan
          ? circleHitsFan(gacx, gacy, gar, b.fan.cx, b.fan.cy, b.fan.angle, b.fan.halfArc, b.fan.radius)
          : b.strips
          ? beamStripsHit(b.strips, gacx, gacy, gar, true)
          : b.capsule
          ? distToBandRect({ x: gacx, y: gacy }, { x: b.capsule.fx, y: b.capsule.fy }, { x: b.capsule.tx, y: b.capsule.ty }, b.capsule.halfWidth) <= gar
          : Math.hypot(gacx - b.x, gacy - b.y) <= b.radius + gar;
        if (inBlastGhost) {
          // v0.25.2597: inAttackZone=この直上の `inBlastGhost` が「ゴーストが爆風/帯の中に居る」ことを
          // ゾーンの幾何で確かめ済み=**ゾーン型**。ボスの体の間合い判定は掛けない(掛けると、ボスが
          // その場から動かず衝撃波だけ飛ばす技を離れた位置でカウンターできなくなる=社長の実運用を壊す)。
          // ★社長裁定v0.25.3167「守護霊パリィは推薦で」= **現状維持**(この `inAttackZone: true` を残す)。
          //   経緯: v0.25.3165 で守護霊のカウンターをプレイヤーへ揃えた際、位置条件を
          //   「矩形が重なる」へ厳しくしたが、**ここだけは揃えなかった**。揃えると踏み鳴らし等の
          //   ゾーン型の技を守護霊が**原理上一度も弾けなくなる**ため。
          //   プレイヤー側もこの技には「ボスの体との距離」判定が無く(ゾーンの幾何だけ)、
          //   **実質すでに同条件**というのが判断の根拠。
          //   ⇒ **「パリティが揃っていない」という理由でここを直さないこと。**
          // ★判定時置換ミラー(2026-08-27): 位置ゲートは既定OFFになった(inAttackZone opts は
          // contactGate へ反転。この経路は inBlastGhost がゾーン幾何で確認済み=opts不要)。
          const gClaim = b.parryLocal || b.noParry ? null : consumeGhostCounterClaim(b.enemyId, Date.now()); // 矢の雨(parryLocal)で旗手への請求を使わない
          if (gClaim) {
            applyGhostCounterEffect(owner, gacx, gacy, { claim: gClaim, sfxGain: npcSfxDistGain(gacx, gacy, bpcx, bpcy, useGameStore.getState().camera, useGameStore.getState().gameBounds) }, (key, gain) => fx.playSfx(key, gain));
          } else {
            damageGhostAllyByBossMove(ghostAlly.id, b.damage, (x, y) => fx.spawnBurst(x, y, '#bae6fd', 3), b.x, b.y,
              `blast:${b.moveKey ?? (b.capsule ? 'capsule' : 'circle')}`);
            if (b.moveKey?.startsWith('hero-')) { markHeroHit(b.enemyId); healHeroForHits(b.enemyId, 1, 0); } // 社長指示2026-10-17「英雄は守護霊や軍人でも回復」
          }
        }
      }
    }
    // research/MUTANT_HERO.md §4: 英雄の一撃は予告の中の敵にも当たる / 英雄以外の爆風は英雄にも当たる(第三者の的)。
    if (b.moveKey?.startsWith('hero-')) {
      if (applyHeroBlastToEnemies(b, fx) > 0) markHeroHit(b.enemyId);
    } else if (b.moveKey !== 'crawler-slam') { // 這う塊はボス級(英雄)に当たっても何も起きない
      applyBlastToHero(b);
    }
    // research/ESCORT_TARGETED.md §3(爆風): 同じ爆発を進軍NPC(見えていて倒れていない軍人)にも。守護霊と同じく英雄の技の爆風も当たる。
    // 軍人にカウンターは無い=窓(counterActive)にも請求にも関係なく、触れたら食らう(無敵の間は damageEscort が弾く)。
    {
      const escortHits = applyBlastToEscorts(b);
      // 社長指示2026-10-17「英雄は守護霊や軍人でも回復」: 当たった軍人1人につき +200。
      if (escortHits > 0 && b.moveKey?.startsWith('hero-')) { markHeroHit(b.enemyId); healHeroForHits(b.enemyId, escortHits, 0); }
    }
  }
  if (parriedEnemyIds.length > 0 || localParries.length > 0) {
    // G4a(§2.9・記録専用): カウンター成立(②ジャンプ着地パリィ)を技への反応表へ通知。
    notifyMoveCounter();
    // ★v0.25.5042(社長報告「グレンの第一と第二を倒したがカウンター率0」): G1(守護霊の記録=counterChance)も
    // ここで数える。城ボス系のカウンターは着地の爆風・薙ぎの帯(=この経路)がほぼ全てなのに、通知が
    // 突進パリィにしか無く、分母(機会)だけ増えて成立が0のまま記録されていた。
    // 持ち主の個体IDを渡す=交戦中のボス本人の爆風だけが窓の外でも数えられる(雑魚の爆風は従来どおり窓の中だけ)。
    // 旧「G1はここに足さない(既存ノブの計測を変えないため)」は本修正で上書き(事実として記す)。
    for (const id of new Set(parriedEnemyIds.map(h => h.id))) notifyCounterHit(id);
    if (localParries.length > 0) notifyCounterHit();
    const pnow = Date.now();
    // ★居合一閃(research/KATANA_TSUBAME.md §5-5): 刀の居合の構えの窓なら、成立の主(刃のパリィ=noDamage は除く)のうち一番近い1体へ居合一閃。
    // その1体だけは弾き返さず(位置の弾き・ノックバック・トールの跳び退きを出さない)、反撃のダメージも出さない(体勢は量0で削る)。中断は出す。残りは今のまま。
    const iaiBlastId = (() => {
      const cands = parriedEnemyIds.filter(h => !h.noDamage)
        .map(h => useGameStore.getState().enemies.find(en => en.id === h.id)).filter((en): en is Enemy => !!en);
      const pick = pickIaiSubject(cands, { x: bpcx, y: bpcy });
      return pick && useGameStore.getState().tryKatanaIaiCounter(pick.id) ? pick.id : null;
    })();
    // 通常カウンター(弾反射)と同じ演出: 「Counter!」表示＋カウンターSE＋ヒットインパクト＋コンボ。
    fx.addMeleeFinishCombo(1);
    // ★格闘の構えの窓の中は通常カウンターの演出(青・スロー・全停止・音)を出さず、白金の受けだけ出す(research/BRAWLER.md §8-5)。効果は残す。
    if (!brawlerGuardCounterFx(bpcx, bpcy, localParries.length > 0 ? [] : parriedEnemyIds.map(h => ({ id: h.id })))) { // 返した相手の区分で成立の効果が決まる(§12-3d)。持ち主の無い弾き(矢の雨など)が混じれば「分からない」
      fx.playSfx('counter');
      fx.spawnGlow(bpcx, bpcy, GLOW_R_L, 'rgba(56,189,248,', 360);
      fx.triggerHitImpact(COUNTER_HITSTOP_MS, COUNTER_SHAKE_MS, 0 /* 揺れは damageEnemy(counter)→registerImpact・v0.25.4286 */, COUNTER_ZOOM_MAG);
      fx.markMeleeSwingFx(); // §5.22-追補(社長決定v0.25.1536): カウンターにも近接スイングを出す
      fx.spawnRing(bpcx, bpcy, 14, 135, 'rgba(56,189,248,0.9)', 3, 360);
      fx.spawnBurst(bpcx, bpcy, '#38bdf8', 14);
      fx.spawnCallout(bpcx, bpcy - 12, 'Counter!', '#e0f2ff', { bg: 0x2563eb, holdMs: MELEE_FINISH_SLOW_HOLD_MS, duration: MELEE_FINISH_SLOW_MS });
      noteCounterCam(bpcx, bpcy); // 画角の演出の合図(TRUE_CAMERA.md §9-3c・`?camfx` 無しは何もしない)
      { const b0 = parriedEnemyIds[0] ?? localParries[0]; const cl = counterClashPoint(bpcx, bpcy, b0.bx, b0.by); useGameStore.getState().spawnCounterShatter(cl.x, cl.y); } // カウンターした地点(弾いた爆風/帯の方へ)
    }
    useGameStore.setState(st => ({
      // 弾いた直後は敵がプレイヤーに重なっている(着地)ので、通常接触ダメージで被弾しないよう
      // 短い無敵(i-frame)を付与。これで「カウンターしたのに被弾」を防ぐ。
      // カウンターマスター: 待ち時間の前倒しは setState の直後の applyCounterMasterRefund(未所持は無変換)。
      player: {
        ...st.player, invulnerable: true, invulnerableTime: pnow, lastCounterSuccessTime: pnow,
        ...abilityInvulnPatch(st.player, pnow, INVULN_MS), // 技の無敵(カウンター成立の1秒=INVULN_MS で外れる被弾の無敵と同じ長さ)=sourceId 付きの攻撃(噛みつき・掴み)も受けない
        // 覚醒(Lv3・v0.25.3303): 成立後3秒間 全攻撃+30%(成立7箇所共通のパッチ)。
        ...counterMasterAwakenBuffPatch(st.player, st.gameTime),
      },
      enemies: st.enemies.map(e => {
        const hit = parriedEnemyIds.find(p => p.id === e.id);
        if (!hit) return e;
        const ecx = e.x + e.width / 2, ecy = e.y + e.height / 2;
        // ジャンプ攻撃はプレイヤーの位置めがけて着地する=敵中心がプレイヤー中心とほぼ重なり、
        // 「プレイヤー→敵」方向だと向きが 0 に潰れてノックバックが効かない(社長報告のバグ)。
        // 距離が小さいときは、敵がジャンプしてきた向き(aiFrom→着地点)の逆=「飛んできた方へ弾き返す」を使う。
        let ndx = ecx - bpcx, ndy = ecy - bpcy;
        let d = Math.hypot(ndx, ndy);
        if (d < 12) {
          const ox = e.x - (e.aiFromX ?? e.x), oy = e.y - (e.aiFromY ?? e.y);
          const od = Math.hypot(ox, oy);
          if (od > 0.001) { ndx = ox; ndy = oy; d = od; }
          else { ndx = 0; ndy = -1; d = 1; } // それも潰れていれば上方へ弾く
        }
        const ux = ndx / d, uy = ndy / d;
        // ★PACING_PUZZLE.md §10-15#2: phillbossは基本patchのKB系(位置飛ばし+knockbackVx/Vy/
        // knockbackUntil)から除外する。フィルはbossState駆動(angel系)で、位置飛ばしはangel tickの
        // 毎フレーム書き戻し(chase/技の位置patch)と衝突する。KB相当は下の「後追い分岐」が
        // bossStateの遷移(硬直)だけで表現する。
        const isPhill = e.type === 'phillboss';
        return {
          ...e,
          // 突進パリィと同じく aiPhase を完全解除して弾き返す。'recover' のままだと
          // ノックバックが乗らない(社長報告)ため undefined に統一+ai系をリセット。
          aiPhase: undefined,
          aiPhaseUntil: undefined, aiStartedAt: undefined,
          aiTargetX: undefined, aiTargetY: undefined, aiFromX: undefined, aiFromY: undefined,
          aiReadyAt: st.gameTime + 1200,
          // ★§16-H #H-6(社長裁定2026-09-20「A」): 突進パリィ(dashParriedEnemyPatch)と同じ硬直を
          // ジャンプ着地パリィにも書く。**カウンターの2経路で揃える**(片方だけだと、同じ
          // 「弾いた」のに型によって硬直の有無が割れる)。長さは #H-7 で 350 → 2000ms
          // (通常の技後硬直より短いとカウンターを取るほど損になるため)。
          biteRecoverUntil: st.gameTime + COUNTER_RECOVER_STILL_MS,
          // ★カウンターで「出していた1手だけ」を終わらせる(社長指示2026-10-01・counterCut.ts)。
          // 上の aiPhase 系は城ボス・雑魚にしか効かない。技を bossState で持つボス(裏ボス/天使/
          // アイドル/賞金首)へは旗を渡し、各ボスの制御が自分の持ち越しを捨てて追跡へ戻す。
          ...(shouldCutBossMove(e, hit.noDamage) ? { bossMoveCutPending: true } : {}),
          // 【ジャンプカウンターのノックバック不発の根治】
          // ① 速度ノックバックは updateEnemies が「翌フレーム以降」に適用する=ジャンプ着地で
          //    付与される stun/lift/recover に上書きされて「その場で痺れる」だけになっていた。
          //    → ここで“即時に”位置を弾き飛ばす(COUNTER_KNOCKBACK_LAUNCH)。
          // ② 凍結系(stun/lift/root)と ノックバック無敵窓を全解除して、続く速度スライドを
          //    何にも邪魔させない。
          ...(isPhill || e.id === iaiBlastId ? {} : {
            x: e.x + ux * COUNTER_KNOCKBACK_LAUNCH,
            y: e.y + uy * COUNTER_KNOCKBACK_LAUNCH,
          }),
          vx: 0, vy: 0,
          // ★v0.25.3127(社長報告「紫ぴより中に、さらにカウンター決めると、黄色に戻っちゃう」):
          // 紫(完全気絶)は `stunUntil` と `bossFullStunUntil` を**同時に**打って成立している。
          // ここで凍結系を一律に解除すると **stunUntil だけ消えて紫の輪が消え**、直後にカウンターが
          // 立てた半減窓(黄)の輪が出るので「格下げされた」ように見えていた(体幹ブレイク自体は
          // 生きていて `bossFullStunUntil` は残る=表示と状態が食い違う)。
          // ⇒ **紫の最中は stunUntil を解除しない**。位置の弾き(COUNTER_KNOCKBACK_LAUNCH)は
          //   この直後に即時で効くので手応えは残り、速度スライドが止まるのは「完全気絶」と整合する。
          stunUntil: (e.bossFullStunUntil !== undefined && st.gameTime < e.bossFullStunUntil)
            ? e.stunUntil : undefined,
          liftUntil: undefined, rootUntil: undefined,
          knockbackImmuneUntil: 0,
          ...(isPhill || e.id === iaiBlastId ? {} : {
            knockbackVx: ux * COUNTER_KNOCKBACK_SPEED,
            knockbackVy: uy * COUNTER_KNOCKBACK_SPEED,
            knockbackUntil: pnow + KNOCKBACK_DURATION,
          }),
        };
      }),
    }));
    applyCounterMasterRefund(pnow); // カウンターマスター: 近接・サブウェポン・リロードの残りを前倒し(未所持は何もしない)
    // ★同じフレームに同じ持ち主への普通の弾きと効果を返さない弾きが両方成立した時も、持ち主ごとに重みの一番大きい1件だけ削る(監査2巡目の指摘6)。
    const parryWinners = parryPostureWinners([...parriedEnemyIds, ...localParries], useGameStore.getState().enemies);
    applyLocalParryPosture(localParries, parryWinners);
    // クリティカル反撃(ヘッドショット): 弾いたジャンプ敵へ。aiPhase 解除済みでダメージが通る。
    const cBase = getActiveGun(bp)?.damage ?? 12;
    const cMk = counterMasteryKeyOf(bp); // 熟練度: カウンターの反撃=装備している近接の手段(格闘=brawler/それ以外=装備している近接武器)
    for (const hit of parriedEnemyIds) {
      const e = useGameStore.getState().enemies.find(en => en.id === hit.id);
      if (!e) continue;
      const boss = isBossType(e.type);
      // ★v0.25.3591(社長指示): 刃を弾いたパリィは**HP 0・体勢は通常どおり**。damageEnemy は体勢
      // (applyBossPostureDamage)を**ダメージ量とは無関係に**適用するので、量だけ0にすればよい。
      const dmg = hit.noDamage || hit.id === iaiBlastId ? 0 : counterReplyDamage(cBase, bp, boss ? BOSS_CRIT_DAMAGE_MULT : CRIT_DAMAGE_MULT) * masteryMultOf(bp, cMk);
      const ex = e.x + e.width / 2, ey = e.y + e.height / 2;
      // CRIT-UNIFY §9.3(社長裁定F): パリィ反撃は確定クリ。ボスは①の効果(半減+CD2倍+紫蓄積)が
      // damageEnemy側で中央適用される。通常敵は現行クリ規則どおり5秒スタン(ノックバックと併存)。
      // ★体勢(POSTURE_SPEC §2/§6): 防いだ技の重み×5%(技のキーは成立の前に捕まえた物)。同じフレームに同じ敵の爆風を複数弾いた時は、
    //   重みの一番大きい1つだけ削る(同時に当たる帯×3等=1つの技の1回の成立。時刻の違う段は別のフレームなので別々に削る)。
    const parryPostureSpec = postureSpecForParry(hit, parryWinners);
    const parryKilled = withMastery(cMk, () => useGameStore.getState().damageEnemy(hit.id, dmg, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, parryPostureSpec));
      recordCritHit('guaranteed', boss); // §7-11c(4): カウンター反撃(確定クリ)
      if (parryKilled) rewardCounterKill(fx, e);
      if (!parryKilled && !boss) {
        const stunMs = STUN_DURATION_MS * (bp.stunDurationMult ?? 1) * brawlerJustStunMult(Date.now()); // ジャスト構えなら2倍(§12-2)
        useGameStore.getState().stunEnemy(hit.id, useGameStore.getState().gameTime + stunMs);
      }
      if (dmg > 0) fx.spawnDamageNumber(ex, e.y, dmg, true, { enemyId: hit.id }); // 0ダメージの「0」は出さない(刃のパリィ)。名指し=空中の倍率も数字へ(案A)
      fx.spawnRing(ex, ey, 8, 46, 'rgba(253,224,71,0.95)', 3, 300);
      fx.spawnBurst(ex, ey, '#fde047', 10);
      fx.spawnGlow(ex, ey, 34, 'rgba(253,224,71,', 240);
    }
    fx.playSfx('headshot');
    // トール(ステージ5裏ボス)のジャンプ攻撃着地がパリィされた場合、他の攻撃と同じ
    // カウンター後退(近接距離ギリギリ外まで高速後退)へ移行させる(社長指示)。
    for (const hit of parriedEnemyIds) {
      const te = useGameStore.getState().enemies.find(en => en.id === hit.id);
      if (!te || te.type !== 'thor') continue;
      if (te.id === iaiBlastId) { // 居合一閃: 跳び退かない(主を通り道から外さない・§5-5 の 2)。技は上の aiPhase 解除で中断済み=追跡へ戻す。
        useGameStore.setState(st => ({ enemies: st.enemies.map(en => en.id === te.id ? { ...en, bossState: 'chase', bossNextActionAt: useGameStore.getState().gameTime + tunables.thorCounterLeapMs, bossScriptResume: scriptResumeFlag(en.bossScriptQueue) } : en) })); // 間=跳び退きと同じ長さ
        continue;
      }
      const tcx = te.x + te.width / 2, tcy = te.y + te.height / 2;
      // ★v0.25.3810(9巡目 重大3): ここは counter-leap の**複製実装**だった——起点と到達点を
      // useGameLoop の共通層と**同じ既定式で直書き**していて、台帳(useGameLoop.ts しか走査しない)の
      // 外にあったため、監査の実測で **`* 0` にする / 符号を反転する のどちらも全緑**だった
      // (=パリィ後の後退が消える/逆方向へ跳ぶ)。さらに §9-10(ease)や §9-6c(起点)が裁定された時に
      // **片方だけ直って挙動が割れる**。⇒ 新設した純関数を通す(**値は1つも変わっていない**:
      // counterLeapOrigin(undefined,…)=そのボス中心 / counterLeapTarget(undefined,…)=旧式と同一)。
      const leapFrom = counterLeapOrigin(undefined, tcx, tcy);
      const leapTo = counterLeapTarget(undefined, bpcx, bpcy, tcx, tcy, tunables.thorOrbitDist);
      useGameStore.setState(st => ({
        enemies: st.enemies.map(en => en.id === hit.id ? {
          ...en,
          bossState: 'counter-leap',
          // ★v0.25.3721(検収監査・時計の混在): bossStateUntilはgameTime基準のフィールド。
          // 旧Date.now()(絶対時刻≒1.7e12)だと出口判定 newGameTime >= bossStateUntil が永久に
          // 到達せず、**counter-leapが導入以来一度も終わっていなかった**(=パリィ後退が機能せず)。
          bossStateUntil: useGameStore.getState().gameTime + tunables.thorCounterLeapMs,
          // ★台本は続ける(社長指示2026-10-01): 跳び退いて間が明けたら、台本の残りから出す。
          bossScriptResume: scriptResumeFlag(en.bossScriptQueue),
          aiFromX: leapFrom.x, aiFromY: leapFrom.y,
          aiTargetX: leapTo.x, aiTargetY: leapTo.y,
        } : en),
      }));
    }
    // ★PACING_PUZZLE.md §10-14#2(R2)/§10-15#2/#4: フィル(bossState駆動)はこのblastレールの
    // パリィpatch(aiPhase系のみ書く)が効かない=技が止まらず赤も消えなかった。**後追い分岐**として
    // bossState='phill-<move>-recover' を明示的に書き(台本の残りは2026-10-01から捨てない)、G1計測(notifyCounterHit)もここで揃える(blastレール側の
    // notifyMoveCounterだけだとフィル戦がcounterChance計測の母数から抜けるため)。
    for (const hit of parriedEnemyIds) {
      const pe = useGameStore.getState().enemies.find(en => en.id === hit.id);
      if (!pe || pe.type !== 'phillboss') continue;
      const slug = PHILL_MOVE_SLUGS.find(k => (pe.bossState ?? '').startsWith(`phill-${k}`));
      const recoverState = slug ? PHILL_RECOVER_STATE_BY_SLUG[slug] : undefined;
      if (!recoverState) continue; // 未知の州(想定外)は何もしない=安全側
      notifyCounterHit(hit.id); // v0.25.5043: 相手IDを渡す(上の爆風経路の通知と同じ窓=通知側で1成立に畳まれる)
      useGameStore.setState(st => ({
        enemies: st.enemies.map(en => en.id === hit.id ? {
          // ★v0.25.3721(検収監査・実バグ級): gameTime基準に修正。旧Date.now()だとrecoverの出口が
          // 永久に来ず、カウンター成立1回でフィルが停止し続けていた(thor分岐の同型バグを写した事故)。
          // ★台本は捨てない(社長指示2026-10-01「その台本の中の1つを終了」)=硬直が明けたら残りから出す。
          ...en, bossState: recoverState, bossStateUntil: useGameStore.getState().gameTime + PHILL_COUNTER_RECOVER_MS,
        } : en),
      }));
    }
  }
  useGameStore.setState({ pumpkinBlasts: [] });
};

// M67(PACING_PUZZLE.md §6.26-12): グレン(stage-7)専用「血の弧」(boon)が置く血溜まりの床。
// giantDelayedHitsのエントリのうちfloorUntil付き(=既に一度burstで爆発済み)を毎フレーム走査し、
// プレイヤーが接触していればdamagePlayerを呼ぶ(applyContactDamageと全く同じ作法=毎フレーム
// 呼ぶだけで、既存の被弾i-frame=INVULN_MSが自然にスロットルする。専用のDoTタイマーは作らない)。
// 1フレーム1ヒットまで(複数の床が重なっていても多重ヒットしない=既存のブラスト系と同じ節度)。
// 重い演出(ring/heavy-impact SFX)は使わず、通常接触被弾と同じ軽いFXに留める(CLAUDE.md負荷方針)。
export const applyGlenFloorDamage = (fx: CombatEffects): void => {
  const { enemies, gameTime, player } = useGameStore.getState();
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const pr = Math.max(player.width, player.height) / 2;
  // G4b: 血溜まり床(g-boon・判定を持つ床)はゴーストも踏むと食らう。プレイヤーと同じ幾何
  // (円: 中心距離<=radius+当たり半径)・同じ量(e.damage)・同じ1フレーム1ヒット節度。連続ヒットは
  // damageSummonのi-frame(INVULN_MS)が間引く=プレイヤーのINVULN_MSと同型。プレイヤー側のループは
  // 下で従来のまま(early return含め1bit不変)なので、ゴーストは独立の先行ループで受ける。
  {
    const ghostAlly = findGhostAlly();
    if (ghostAlly) {
      const gcx = ghostAlly.x + ghostAlly.width / 2, gcy = ghostAlly.y + ghostAlly.height / 2;
      const gr = Math.max(ghostAlly.width, ghostAlly.height) / 2;
      outer: for (const e of enemies) {
        const hits = e.giantDelayedHits;
        if (!hits || hits.length === 0) continue;
        for (const h of hits) {
          if (h.floorUntil === undefined) continue;
          if (gameTime < h.fireAt || gameTime >= h.floorUntil) continue;
          if (Math.hypot(gcx - h.x, gcy - h.y) > h.radius + gr) continue;
          damageGhostAllyByBossMove(ghostAlly.id, e.damage, (x, y) => fx.spawnBurst(x, y, '#bae6fd', 3), h.x, h.y,
            `floor:${h.moveKey ?? 'giant'}`);
          break outer; // 1フレーム1ヒット(プレイヤー側と同じ節度)
        }
      }
    }
  }
  // research/MUTANT_HERO.md §4: 血溜まりの床は英雄も踏めば食らう(同じ床から700msに1回)。
  for (const e of enemies) {
    for (const h of e.giantDelayedHits ?? []) {
      if (h.floorUntil === undefined || gameTime < h.fireAt || gameTime >= h.floorUntil) continue;
      hitHeroShape({ kind: 'circle', cx: h.x, cy: h.y, r: h.radius }, e.damage, e.id, `floor:${h.moveKey ?? 'giant'}`);
      // research/ESCORT_TARGETED.md §3(床): 判定を持つ床(血溜まり)は軍人も踏めば食らう(被弾後1秒の無敵が連続ヒットを止める)。
      hitEscortShape({ kind: 'circle', cx: h.x, cy: h.y, r: h.radius }, e.damage, e.id, `floor:${h.moveKey ?? 'giant'}`);
    }
  }
  for (const e of enemies) {
    const hits = e.giantDelayedHits;
    if (!hits || hits.length === 0) continue;
    for (const h of hits) {
      if (h.floorUntil === undefined) continue;
      if (gameTime < h.fireAt || gameTime >= h.floorUntil) continue;
      if (Math.hypot(pcx - h.x, pcy - h.y) > h.radius + pr) continue;
      const damageWasApplied = !player.invulnerable;
      // G4a: h.moveKey('g-boon')=記録専用タグ。技のエピソード終了から残響(linger)を過ぎた踏み直しは
      // 反応表側で自然に無視される(moveReaction.ts参照)。
      const died = useGameStore.getState().damagePlayer(e.damage, 'グレンの血溜まり', h.x, h.y, undefined, undefined, h.moveKey, undefined, undefined, { type: e.type, id: e.id },
        { leverGuard: 'none' }); // 床(踏んでいる間ダメージを受け続ける物)は格闘のレバーガードの対象外(research/BRAWLER.md §12-1c・検収監査2026-11-10)
      if (damageWasApplied) {
        fx.playSfx('player-damage');
        fx.spawnFlash('rgba(239,68,68,0.18)', 180);
        fx.spawnBurst(pcx, pcy, '#dc2626', 5);
      }
      if (died) fx.triggerPlayerDeath(pcx, pcy);
      return; // 1フレーム1ヒット(既存applyContactDamageと同じ節度=多重ヒット防止)
    }
  }
};

// ② 発火プロファイルを持つ敵の発砲(投射物追加)。ボス(裏ボス)/シーカー中の非表示等は
// 従来どおり除外。ストアから毎回フレッシュに読み直す(updateEnemiesが直前で書き換えているため)。
// now は呼び出し元が捕捉した Date.now() をそのまま渡す(この後の別コード=プロップ衝突判定でも
// 同じ now を参照しているため、ここで独自に Date.now() し直すと僅かにズレる可能性があるのを回避)。
export const applyEnemyFire = (now: number): void => {
  const liveEnemies = useGameStore.getState().enemies;
  const livePlayer = useGameStore.getState().player;
  const liveGameTime = useGameStore.getState().gameTime;
  const firedIds: string[] = [];
  const closeIds: string[] = [];    // これから花を閉じ始める(まだ撃たない)
  // フレアガン(§6.6 M29): 着弾中のフレアを疑似召喚として発砲ターゲットにも合流(召喚と同じ効き方)。
  const liveFlareTargets = activeFlareTargets(useGameStore.getState().flareGunFlares, liveGameTime);
  const liveSummonsForFire = liveFlareTargets.length > 0
    ? [...useGameStore.getState().summons, ...liveFlareTargets]
    : useGameStore.getState().summons;
  const heroForFire = heroAsTarget() ?? null; // research/MUTANT_HERO.md §3-2
  const escortsForFire = escortAggroCandidates(useGameStore.getState()); // research/ESCORT_TARGETED.md §4: 狙われる軍人の候補(見えていて倒れていない)
  liveEnemies.forEach(enemy => {
    // KILL吹き飛び(死体・SKILL_BUILD_REDESIGN.md §26-2-2): 死体は発砲しない。
    if (isCorpse(enemy)) return;
    // 裏ボスの発砲(3連発/全方位16発)は専用コントローラが直接撃つので汎用ループからは除外。
    if (isHiddenBossClass(enemy.type)) return; // 湖の主(裏ボスの区分)も自分の制御が撃つ
    // M51: 新スクリプト有効時の giantbat は咆哮弾(g-bolt-*)を自前で発射する(gameStore.ts の
    // giantBoltFires 経路)。この汎用ゲート(旧: 無予告で3秒おきに自動発砲)は完全に無効化する
    // (`?giantscript=0` の時だけ旧経路のこのチェックへ戻る=フォールバック)。
    if (enemy.type === 'giantbat' && GIANT_SCRIPT_ENABLED) return;
    // Stunned enemies are frozen — they can't spit projectiles either.
    if (enemy.stunUntil !== undefined && liveGameTime < enemy.stunUntil) return;
    // 特殊行動中(ジャンプ/ダッシュの溜め・動作中)は発砲しない(giantbat の弾/ジャンプ/ダッシュを排他に)。
    if (enemy.aiPhase) return;
    // ★格闘の止め(固まり・浮き)の間は撃たない(社長実機2026-11-11「プラントが殴ってても止まらない」)。
    //   固まった敵の移動・産卵などは updateEnemies が止めるが、発砲はこの関数が別に回していたので、殴られている最中も弾が出ていた。
    //   発砲の時計(lastShot・shotWindupAt)は行動の時計の台帳(utils/enemyClocks)に載せた=止まっている間は進まず、明けたら続きから。
    if (brawlerStopOnlyNow(enemy, liveGameTime, now)) return;
    // 狙っていた軍人が倒れた直後の1秒は撃たない(research/ESCORT_TARGETED.md §13b-1: 立ち止まってから次の相手を探す)。
    if (enemy.escortLostUntil !== undefined && liveGameTime < enemy.escortLostUntil) return;
    const profile = getEnemyFireProfile(enemy);
    if (!profile) return;
    // 発砲間隔も攻撃倍速で短縮(1/MULT)=より速く撃つ。1.0で従来等速。
    // CRIT-UNIFY §9.2: クリ窓中のボス(この経路は`?giantscript=0`のgiantbat旧経路のみ到達=
    // isBossType該当)は発砲間隔にも×2(bossCritCdMult。非ボスのplantは1のまま=無改変)。
    const fireInterval = (profile.interval / ENEMY_ATTACK_SPEED_MULT) * bossCritCdMult(enemy, liveGameTime);
    // ★★「閉じ切った瞬間に弾が出る」(社長支給2026-09-21・プラントの弾攻撃)。
    // 従来は interval ちょうどで**即撃ち**だった。これを「**interval − 閉じる尺**で閉じ始め、
    // **interval ちょうどで撃つ**」に置き換える ⇒ **弾が出る時刻は1msも変わらない**。
    // 尺の正本は `utils/plantShot.ts`(描画側も同じ定数を引く=絵と発射がズレない)。
    const closeMs = usesShotWindup(enemy.type) ? PLANT_CLOSE_MS : 0;
    if (now - enemy.lastShot < Math.max(0, fireInterval - closeMs)) return;
    // 錬金術: aggro内の通常召喚を撃つ。いなければ従来どおりプレイヤー。
    // シーカー: 半透明中は通常敵(ボス/死神/イベントボス級を除く)はプレイヤーを撃たない。
    const playerHidden = isSeekerActive(livePlayer, liveGameTime) && !isBossType(enemy.type);
    const tgt = resolveEnemyTarget(enemy, livePlayer, liveSummonsForFire, ALCHEMY_AGGRO_RANGE, playerHidden, liveGameTime, heroForFire, escortsForFire); // 進軍NPC(ESCORT_TARGETED §4): 追っている軍人を撃つ / v0.25.2490: 雑魚ヘイト=ラッチ中の射手はゴーストを撃つ / 英雄を追う雑魚は英雄を撃つ(MUTANT_HERO §3-2)
    if (tgt.hidden) return; // 標的なし=非発砲
    const dx = tgt.x - (enemy.x + enemy.width / 2);
    const dy = tgt.y - (enemy.y + enemy.height / 2);
    if (Math.hypot(dx, dy) > profile.range) return;
    if (closeMs > 0) {
      const since = enemy.shotWindupAt === undefined ? null : now - enemy.shotWindupAt;
      // ★**使い済み**(前回の発射で消費した溜め)/ **古すぎる**(射程外へ出ている間に流れた溜め)は
      // 閉じ直す。これが無いと、射程外から戻ってきた瞬間に**閉じる絵を出さずに撃つ**。
      const stale = enemy.shotWindupAt === undefined
        || enemy.shotWindupAt <= enemy.lastShot
        || (since ?? 0) > closeMs + PLANT_CLOSE_GRACE_MS;
      if (stale) { closeIds.push(enemy.id); return; }   // ここから閉じ始める(まだ撃たない)
      if ((since ?? 0) < closeMs) return;               // まだ閉じ切っていない
    }

    useGameStore.getState().addProjectile(createEnemyProjectile(enemy, livePlayer, tgt.x, tgt.y));
    firedIds.push(enemy.id);
  });
  if (firedIds.length > 0 || closeIds.length > 0) {
    useGameStore.setState(state => ({
      enemies: state.enemies.map(e =>
        // ★発射しても `shotWindupAt` は消さない——**開き直る絵の時計**としてそのまま使う。
        //   `lastShot` が後になるので、次のフレームからは「使い済み」と判定される。
        firedIds.includes(e.id) ? { ...e, lastShot: now }
          : closeIds.includes(e.id) ? { ...e, shotWindupAt: now }
            : e
      )
    }));
  }
};

// ---- ★体勢の削り: 爆風パリィの技のキー(research/dps-sim/POSTURE_SPEC.md §6 A4) -----------------------------
/** 弾いた爆風の技のキー。積む所が段まで持たせた物(postureKey)→ 持ち主の**今の**(中断前の)state → 爆風の技の名札、の順。 */
const blastPostureKey = (b: PumpkinBlast): string | null => {
  if (b.postureKey) return b.postureKey;
  const owner = useGameStore.getState().enemies.find(e => e.id === b.enemyId);
  const fromState = owner ? counterMoveKeyOf(owner) : null;
  return fromState ?? b.moveKey ?? null;
};
/**
 * 持ち主に効果を返さない弾き(parryLocal=旗手の矢の雨・宇宙飛行士の投げ物・亡霊の墓石)の技のキー。
 * 爆風の技の名札(moveKey)が台帳にあればそれ(持ち主の今の state は別の技のことがある)→ 無ければ爆風パリィと同じ順。
 */
const localParryPostureKey = (b: PumpkinBlast): string | null =>
  (b.moveKey && counterMoveRowOf(b.moveKey) ? b.moveKey : blastPostureKey(b));
/**
 * ★体勢の削りで崩れた(紫)時の後始末(監査2巡目の指摘3): ほかの崩れ方(damageEnemy・近接・刀・鞭)と同じ
 * 紫の輪・光・「BREAK!」と、計測(recordPostureBroken)。applyBossPostureDamage を直に呼ぶ口(弾き・受け流し)が使う。
 * setState の外で、崩れた敵の位置(中心)を渡して呼ぶ。
 */
const announcePostureBreaks = (at: readonly { x: number; y: number }[]): void => {
  for (const p of at) {
    recordPostureBroken(); // research/WEAPON_AI_TEST.md S2-a: 体勢崩し(計測のみ)
    spawnPostureBreakFx(useGameStore.getState(), p.x, p.y);
  }
};
const breakPointOf = (e: Enemy): { x: number; y: number } => ({ x: e.x + e.width / 2, y: e.y + e.height / 2 });
/**
 * ★parryLocal の弾き(監査の指摘3): 持ち主へ体勢の削りだけを届ける(ダメージ・ノックバック・中断などは今どおり返さない)。
 * 削り=重み×5%×構えの倍率(25%で頭打ち)=カウンターの仲間(待ちを見ない)。同じフレームに同じ持ち主の弾を複数弾いた時は、
 * 重みの一番大きい1件だけ(爆風パリィと同じ扱い。台帳で perHit の印の付いた技=亡霊の墓石だけは1つごとに削る)。持ち主が居ない(倒れた)・体勢を持たない時は何もしない。
 */
const applyLocalParryPosture = (
  parries: readonly ParryPostureEntry[],
  winners: ReadonlyMap<string, ParryPostureEntry>,
): void => {
  if (parries.length === 0) return;
  // 持ち主ごとの勝ち(重みの一番大きい1件)が、この効果を返さない弾きの側だった持ち主だけ削る(普通の弾きが勝った持ち主は damageEnemy の側で削る)。
  // ★1つごとに数える技(台帳の perHit=亡霊の墓石)は勝ち負けに入らず、弾いた個数ぶんそれぞれ削る(25%の頭打ちは1つごと)。
  const keysById = new Map<string, (string | null)[]>();
  for (const p of parries) {
    if (!p.id) continue;
    if (isPerHitParry(p) || winners.get(p.id) === p) {
      const list = keysById.get(p.id);
      if (list) list.push(p.postureKey); else keysById.set(p.id, [p.postureKey]);
    }
  }
  if (keysById.size === 0) return;
  const broke: { x: number; y: number }[] = [];
  useGameStore.setState(st => {
    const mult = playerCounterGuardMult(st.player, st.gameTime);
    let changed = false;
    const enemies = st.enemies.map(e => {
      const keys = keysById.get(e.id);
      if (!keys) return e;
      let cur = e;
      let triggered = false;
      for (const key of keys) {
        const bump = applyBossPostureDamage(cur, counterChipFor(cur, { key, mult, kind: 'parry' }), st.gameTime);
        if (!bump) continue;
        cur = { ...cur, ...bump.patch };
        if (bump.triggered) triggered = true;
      }
      if (cur === e) return e;
      changed = true;
      if (triggered) broke.push(breakPointOf(e)); // 崩れた合図は持ち主ごとに1フレーム1回
      return cur;
    });
    return changed ? { enemies } : {};
  });
  announcePostureBreaks(broke);
};
type ParryPostureEntry = { id: string; postureKey: string | null };
/** 台帳で「1つごとに数える」印(perHit)の付いた技の弾きか(同じフレームの複数を1件にまとめない)。 */
const isPerHitParry = (h: ParryPostureEntry): boolean => counterMoveRowOf(h.postureKey)?.perHit === true;
/**
 * 同じフレームの弾き(普通の弾き parriedEnemyIds と効果を返さない弾き localParries を合わせた物)から、
 * 持ち主ごとに重みの一番大きい1件を選ぶ(同じ重みなら先に並んだ方=普通の弾き)。
 * 比べる重みは実際に削る重み(counterChipFor と同じ counterWeightOf=台帳に無い技は区分の既定)。
 * 持ち主が見つからない時は雑魚の区分の既定で比べる。
 */
export const parryPostureWinners = (
  all: readonly ParryPostureEntry[],
  owners: readonly Pick<Enemy, 'id' | 'type' | 'colorTier' | 'isNamed'>[],
): Map<string, ParryPostureEntry> => {
  const ownerById = new Map(owners.map(o => [o.id, o] as const));
  const w = (h: ParryPostureEntry): number => {
    const owner = ownerById.get(h.id);
    return counterWeightOf(h.postureKey, owner ? isStrongIndividual(owner) : false).weight;
  };
  const best = new Map<string, ParryPostureEntry>();
  for (const h of all) {
    if (!h.id || isPerHitParry(h)) continue; // 1つごとに数える技は勝ち負けに入らない(それぞれ削る)
    const cur = best.get(h.id);
    if (!cur || w(h) > w(cur)) best.set(h.id, h);
  }
  return best;
};
/** 同じ敵を同じフレームに複数弾いた時、重みの一番大きい1件だけ削り、他は削らない(winners=parryPostureWinners)。 */
const postureSpecForParry = (hit: ParryPostureEntry, winners: ReadonlyMap<string, ParryPostureEntry>): DamagePostureSpec =>
  (isPerHitParry(hit) || winners.get(hit.id) === hit ? { moveKey: hit.postureKey } : { skip: true });

// ---- 弾反射(カウンター家系①)の主語引数化 ----------------------------------------------------
// research/GHOST_PARITY_LEDGER.md §4-1 + 発注A(v0.25.2525・GHOST-REFLECT-MELEE-SUBS)。
// 「窓中に自分へ当たった敵弾を打ち返す」1回分。プレイヤーと守護霊が**同じ1本**を通る
// (BOT_AND_GHOST.md §2.11補足「写すな、共通化しろ」)。差分は主語(窓の宛先)だけ:
//   ghostId 未指定 → プレイヤー(従来と1bitも変わらない: 窓延長+lastCounterSuccessTime+
//                    counter-masterの待ち時間の前倒し)。
//   ghostId 指定   → 守護霊(窓=Summon.ghostCounterWindowEnd を同じ COUNTER_EXTEND_PER_HIT で延長。
//                    プレイヤーのシステム値(CD/成立時刻/コンボ/計測)には触らない=除外4)。
// 反射弾の生成(向き反転/速度/×REFLECT_DAMAGE_MULTIPLIER/貫通なし)とボムカウンター化は共有。
// スキル(bomb-counter)の主語は `subject`=守護霊なら計測時ビルドの疑似Player。
const applyCounterReflect = (
  projId: string,
  now: number,
  subject: Player,
  tunables: Pick<CombatTunables, 'grenadeBlastRadius' | 'grenadeBlastDamageMult'>,
  ghostId?: string,
): void => {
  // SKILL_BUILD_REDESIGN.md §28(B7/§28-1) スキル: 弾幕の王(barrage-king) = 反射弾のダメ・体勢削り
  // ×1.5/1.75/2.0(全Lv)。既存の反射倍率(REFLECT_DAMAGE_MULTIPLIER)に加算(乗算)する。
  const bkLv = skillLevel(subject, 'barrage-king');
  const reflectMult = bkLv ? REFLECT_DAMAGE_MULTIPLIER * barrageKingMult(bkLv) : undefined;
  // 熟練度(守護霊の熟練度の発注): 守護霊の反射弾は、本人の打ち返し(loadout)と同じキーで守護霊の記録の倍率を作る所で確定する。
  useGameStore.getState().reflectProjectile(projId, reflectMult, ghostId !== undefined ? GHOST_REFLECT_WEAPON_KEY : undefined, false,
    ghostId !== undefined ? guardianMasteryMult(subject, 'loadout') : undefined);
  // §28-1追加: 弾幕の王は反射弾に貫通1を持たせ(全Lv共通)、体勢削り倍率も弾へ載せて命中時に運ぶ
  // (postureMult。damageEnemyの呼び出し側=useGameLoopの命中処理がprojectile.postureMultを読む)。
  if (bkLv) {
    if (ghostId === undefined) notifySkillProc('barrage-king'); // スキル発動の表示(本人の打ち返しだけ)
    const postureMult = barrageKingMult(bkLv);
    // 社長指示v0.25.3300 弾幕の王 覚醒(Lv3): 反射弾の貫通が無限になる(通常はBARRAGE_KING_PIERCE=1)。
    const bkPierce = bkLv >= 3 ? Number.POSITIVE_INFINITY : BARRAGE_KING_PIERCE;
    useGameStore.setState(state => ({
      projectiles: state.projectiles.map(p => p.id === projId ? { ...p, pierce: bkPierce, postureMult } : p),
    }));
  }
  // スキル: ボムカウンター = 反射弾がランチャー弾化し、命中で GRENADE_* 爆発。
  const bcLv = skillLevel(subject, 'bomb-counter');
  if (bcLv) {
    if (ghostId === undefined) notifySkillProc('bomb-counter'); // スキル発動の表示(本人の打ち返しだけ)
    const bcRadiusMult = [0, 1, 1.15, 1.3][bcLv];
    const bcDmgMult = [0, 1, 1.25, 1.5][bcLv];
    useGameStore.setState(state => ({
      projectiles: state.projectiles.map(p =>
        p.id === projId
          ? { ...p, explodeOnHit: true, explodeRadius: tunables.grenadeBlastRadius * bcRadiusMult, explodeDamageMult: tunables.grenadeBlastDamageMult * bcDmgMult }
          : p
      ),
    }));
  }
  // Each successful reflect refreshes the window so a barrage
  // can be turned back fully. The cooldown still gates a NEW
  // counter trigger once the chain finally lapses.
  if (ghostId === undefined) {
    useGameStore.setState(state => ({
      player: {
        ...state.player,
        counterWindowEnd: Math.max(
          state.player.counterWindowEnd,
          now + COUNTER_EXTEND_PER_HIT
        ),
        lastCounterSuccessTime: now,
        // 覚醒(Lv3・v0.25.3303): 成立後3秒間 全攻撃+30%(成立7箇所共通のパッチ)。
        ...counterMasterAwakenBuffPatch(state.player, state.gameTime),
      }
    }));
    applyCounterMasterRefund(now); // カウンターマスター: 近接・サブウェポン・リロードの残りを前倒し(未所持は何もしない)
    return;
  }
  // 守護霊: 窓の延長だけ同じ規格で行う(ゴーストにCD/成立時刻の帳簿は無い=ghostDriverのlastMeleeAtが
  // スイング間隔を持つ。プレイヤーのCD/コンボ/計測は触らない)。
  useGameStore.setState(state => ({
    summons: state.summons.map(s => s.id === ghostId
      ? { ...s, ghostCounterWindowEnd: Math.max(s.ghostCounterWindowEnd ?? 0, now + COUNTER_EXTEND_PER_HIT) }
      : s),
  }));
};

// ③ 敵弾→プレイヤー命中。カウンター窓中は反射(+ボムカウンター化)、それ以外はダメージ。
// player は呼び出し元(フレーム冒頭のloopState)のスナップショットをそのまま使う(反射後の
// 被弾バーストの座標に使うだけで、命中判定自体はstoreから読み直したprojectiles/playerを使う)。
// now も呼び出し元のDate.now()をそのまま渡す(applyEnemyFireと同じ理由=後続コードとの時刻ズレ回避)。
export const applyEnemyProjectileHits = (
  now: number,
  player: Player,
  redNightActive: boolean,
  screamerBuffUntil: number,
  gameTime: number,
  fx: CombatEffects,
  tunables: Pick<CombatTunables, 'grenadeBlastRadius' | 'grenadeBlastDamageMult' | 'counterReflectSlowMs'>,
): void => {
  const liveProjectiles = useGameStore.getState().projectiles;
  const incoming = checkProjectilePlayerCollisions(liveProjectiles, player);
  let reflectedAny = false;
  let reflectedAt: { x: number; y: number } | null = null; // 最初に打ち返した弾の位置(カウンターした地点の向き)
  const reflectedOwnerIds = new Set<string | undefined>(); // 打ち返した弾の持ち主(守護霊の記録=G1 の通知用・v0.25.5042)
  const reflectedSources: { id?: string; type?: Enemy['type'] }[] = []; // 打ち返した弾の撃ち主(格闘の構えの成立の効果を区分で決める・research/BRAWLER.md §12-3d)
  for (const proj of incoming) {
    const currentPlayer = useGameStore.getState().player;
    // ★紫の文法(SAME_ARENA O-3): `noCounter` の弾は**打ち返せない**。既定(未設定)は従来どおり反射する
    // ので、この条件は既存の弾を1bitも変えない。
    // ★SAME_ARENA §9(検収監査 重大②): 紫/daze中は弾パリィも成立しない(窓が残っていても)。
    // ★格闘の構え(上・research/BRAWLER.md §3-2): 構えの1秒は弾を全て弾き返す(紫=noCounter も含む・社長指示2026-11-07)。
    // ★弱い構え(払えずに出た構え・社長指示2026-11-12)は打ち返さない(打ち返し=カウンターの成立)。下の被弾の入口(damagePlayer)で構えが防ぎ、押されるだけ。
    const brawlerGuardAny = isBrawlerGuarding(currentPlayer, gameTime);
    const brawlerGuard = brawlerGuardReflectsProjectileNow(currentPlayer, gameTime); // ★弱い構えでもジャストの窓の内は打ち返す(社長指示2026-11-28「ジャストカウンターしたとき、弾を弾き返してない」)
    if (brawlerGuard || (isCounterActive(currentPlayer, now) && !proj.noCounter
      && !isPvpIncapacitated(currentPlayer.pvpPosture, gameTime))) {
      // 反射1回分は共有関数(主語=プレイヤー。ghostId未指定=従来と1bit同値)。
      applyCounterReflect(proj.id, now, currentPlayer, tunables);
      applyWeaponSkillReadShot(); // 武器の熟練度スキル「見切り」(本人がカウンターで敵の弾を消した=打ち返した)
      reflectedAny = true;
      reflectedOwnerIds.add(proj.ownerId);
      reflectedSources.push({ id: proj.ownerId, type: proj.ownerType });
      if (reflectedAt === null) reflectedAt = { x: proj.x + proj.width / 2, y: proj.y + proj.height / 2 };
    } else {
      const wasVulnerable = !useGameStore.getState().player.invulnerable && !brawlerGuardAny; // 弱い構えで防いだ弾は被弾の音・赤い閃光を出さない
      const rnMult = redNightActive ? 2 : 1;
      // 叫喚型の強化窓中は通常敵(ボス/screamer以外)の飛び道具ダメージも×SCREAMER_BUFF_MULT。
      const scMult = (screamerBuffUntil > gameTime && proj.ownerType && proj.ownerType !== 'screamer' && !isBossType(proj.ownerType)) ? SCREAMER_BUFF_MULT : 1;
      // G4a/GHOST-BULLET-TECH(§2.9・記録専用): 技キーは**弾自身が持っている**(発射時に
      // createEnemyProjectile が付ける `srcMoveKey`)。旧実装は「giantbat の弾=g-bolt」という
      // 発射元タイプ推定だったが、弾技を全ボスへ広げたので弾のタグを読むだけにする
      // (giantbat 新スクリプトの咆哮弾は同じ 'g-bolt' が載る=旧挙動と同値)。
      const pvpHpBefore = useGameStore.getState().player.health;
      const playerDied = useGameStore.getState().damagePlayer(proj.damage * rnMult * scMult, '敵の飛び道具', proj.x + proj.width / 2, proj.y + proj.height / 2, undefined, undefined, proj.srcMoveKey, undefined, undefined, { type: proj.ownerType, id: proj.ownerId }, { guardDir: proj.direction, projectile: true }); // projectile=弱い構えで受けた弾も押しは短い(社長指示2026-11-13「ボスの弾の弾かれは少しだけ」) // 末尾=倒した相手の記録(発射元)/ guardDir=★格闘のレバーガードは「弾が飛んできた向き」で見る(社長2026-11-10「弾もガード可能」・research/BRAWLER.md §12-1c)
      if (wasVulnerable) {
        fx.playSfx('player-damage');
        fx.spawnFlash('rgba(239,68,68,0.22)', 200);
      }
      // ★SAME_ARENA §9(対人体勢): 幻影由来の弾が**効いた**(実際にHPが減った=有効打)時だけ体勢に響く
      // (検収監査 軽⑦: ナイト覚醒Lv3の完全無効化など0ダメージ化した弾では削らない。幻影の近接側と同基準)。
      //  - pvpCrit(幻影の銃クリ)= gun-crit 5%削り+移動2/3減速3秒
      //  - reflected(幻影の弾パリィで打ち返された自弾。敵対×reflectedは幻影しか作らない)= reflect 5%削り
      if (useGameStore.getState().player.health < pvpHpBefore) {
        if (proj.pvpCrit === true) {
          useGameStore.setState(st => {
            const chipped = playerPvpChipPatch(st.player, 'gun-crit', st.gameTime);
            return { player: { ...st.player, ...chipped, pvpPosture: markPvpCritSlow(chipped.pvpPosture ?? st.player.pvpPosture, st.gameTime) } };
          });
        } else if (proj.reflected === true) {
          useGameStore.setState(st => ({ player: { ...st.player, ...playerPvpChipPatch(st.player, 'reflect', st.gameTime) } }));
        }
      }
      useGameStore.getState().removeProjectile(proj.id);
      if (brawlerGuardAny) applyWeaponSkillReadShot(); // 武器の熟練度スキル「見切り」(本人の構えが敵の弾を消した)
      if (!brawlerGuardAny) fx.spawnBurst( // 弱い構えで防いだ弾は赤い粒を出さない(受けの白金の絵は構えの受けが出す)
        player.x + player.width / 2,
        player.y + player.height / 2,
        '#ef4444',
        5
      );
      if (playerDied) {
        fx.triggerPlayerDeath(
          player.x + player.width / 2,
          player.y + player.height / 2
        );
      }
    }
  }
  // research/MUTANT_HERO.md §4-2-3: プレイヤーの解決の後に残っている敵弾は、英雄(画面内)にも当たる(英雄自身の弾は無い)。
  {
    const hero = heroAsTarget();
    if (hero) {
      const rnMult = redNightActive ? 2 : 1;
      for (const proj of useGameStore.getState().projectiles) {
        if (!proj.hostile || proj.ownerId === hero.id || !checkCollision(proj, hero)) continue;
        damageHeroByEnemy(hero.id, proj.damage * rnMult, proj.ownerId);
        useGameStore.getState().removeProjectile(proj.id);
        fx.spawnBurst(proj.x + proj.width / 2, proj.y + proj.height / 2, '#7f1d1d', 4);
      }
    }
  }
  // research/HERO_DOG.md §6(監査A-2): 英雄の犬にも敵弾が当たる(犬を狙った射手の弾が犬を素通りして主人へ飛ばない=囮が成立する)。
  // プレイヤー/英雄の解決の後に残っている弾だけ。去りかけの犬(expiresAt あり)は当たらない。手榴弾は信管でのみ爆発(プレイヤーと同じ)。
  {
    const dog = useGameStore.getState().summons.find(s => s.kind === 'hero-dog' && !isHeroDogLeaving(s));
    if (dog) {
      const rnMult = redNightActive ? 2 : 1;
      for (const proj of useGameStore.getState().projectiles) {
        if (!proj.hostile || proj.weaponType === 'grenade' || !checkCollision(proj, dog)) continue;
        const before = useGameStore.getState().summons.find(s => s.id === dog.id);
        if (!before) break; // 直前の弾で倒れた
        useGameStore.getState().damageSummon(dog.id, proj.damage * rnMult, proj.x + proj.width / 2, proj.y + proj.height / 2, `projectile:${proj.ownerType ?? 'unknown'}`);
        useGameStore.getState().removeProjectile(proj.id);
        const after = useGameStore.getState().summons.find(s => s.id === dog.id);
        if (after && after.health < before.health) fx.spawnBurst(after.x + after.width / 2, after.y + after.height / 2, '#b91c1c', 9);
      }
    }
  }
  // G4b: ボス(isEngageableBoss)の弾はゴーストにも当たる(g-bolt=咆哮弾、裏ボスのバースト/全方位、
  // 天使/idolの射撃など、ownerTypeがボスの敵弾全部)。**プレイヤー解決の後**に残っている弾だけを
  // 見る(反射された弾はhostile:false化済み/プレイヤーに当たった弾はremoveProjectile済み)=
  // プレイヤーへの判定・ダメージは1bitも変えない。命中判定はsummonの既存矩形(checkCollision)。
  // ダメージ量はプレイヤーと同式(紅き月×2。scMultはボス弾では常に1のため省略と同値)。
  // 命中した弾はプレイヤー被弾と同じく消える(ゴーストが技を引き受ける=ヘイトの意味を成立させる)。
  {
    const ghostAlly = findGhostAlly();
    if (ghostAlly) {
      const rnMult = redNightActive ? 2 : 1;
      const ghostHits = useGameStore.getState().projectiles.filter(p =>
        // research/MUTANT_HERO.md §4-2-3(社長「守護霊も含めて当たる様に」): 雑魚の弾も守護霊に当てる(旧: ボスの弾だけ)。
        p.hostile && checkCollision(p, ghostAlly));
      // v0.25.2525(発注A・台帳§4-1「弾反射」): 守護霊も**プレイヤーと同じ窓・同じ条件・同じ反射弾生成**で
      // 打ち返す。窓は近接スイング(通常スイング/一閃)起点で開く ghostCounterWindowEnd(=COUNTER_WINDOW)。
      // 反射が成立した弾は当然ダメージにならない(プレイヤーの反射と同じ二択)。
      // 除外1: 停止/スロー/寄りズームは出さない(青い成立層+シェイクのみ=applyGhostReflectCounterFx)。
      // 除外4: 反射弾は 'ghost-reflect' 帰属=プレイヤーの計測を汚さない/ヘイトは'ghost'/SEは距離減衰。
      let ghostReflectedAt: { x: number; y: number } | null = null;
      for (const proj of ghostHits) {
        const liveGhost = useGameStore.getState().summons.find(s => s.id === ghostAlly.id);
        if (!liveGhost) break; // 直前の被弾で解散した=以降の弾は素通り(既存の damageSummon の解散と同じ扱い)
        // ★社長裁定2026-08-27「カウンター弾は再度カウンター不可」: noCounter(紫の文法・反射弾含む)は
        // 守護霊も打ち返せない(プレイヤーの !proj.noCounter ゲートと同じ1本の文法)。
        if (now <= (liveGhost.ghostCounterWindowEnd ?? 0) && !proj.noCounter) {
          // 倍率評価の主語=計測時ビルドの疑似Player(combatActorPlayer)。ビルド無し(旧プロファイル)の
          // 時は本人のプレイヤーで評価する=ghostBuild未搭載でも反射自体は成立する。
          const subject = combatActorPlayer(liveGhost.id) ?? useGameStore.getState().player;
          applyCounterReflect(proj.id, now, subject, tunables, liveGhost.id);
          ghostReflectedAt = { x: liveGhost.x + liveGhost.width / 2, y: liveGhost.y + liveGhost.height / 2 };
          continue;
        }
        damageGhostAllyByBossMove(ghostAlly.id, proj.damage * rnMult, (x, y) => fx.spawnBurst(x, y, '#bae6fd', 3),
          proj.x + proj.width / 2, proj.y + proj.height / 2,
          `proj:${proj.srcMoveKey ?? proj.ownerType ?? 'unknown'}`);
        useGameStore.getState().removeProjectile(proj.id);
      }
      // 成立演出は1フレーム1回(プレイヤー側の reflectedAny と同じ流儀)。SEはゴースト位置で距離減衰。
      if (ghostReflectedAt) {
        const gs = useGameStore.getState();
        const gain = npcSfxDistGain(
          ghostReflectedAt.x, ghostReflectedAt.y,
          gs.player.x + gs.player.width / 2, gs.player.y + gs.player.height / 2,
          gs.camera, gs.gameBounds,
        );
        applyGhostReflectCounterFx(ghostReflectedAt.x, ghostReflectedAt.y, gain, (key, g) => fx.playSfx(key, g));
        applyGhostCounterMaster(ghostAlly.id, now); // カウンターマスター(守護霊の弾の打ち返しも成立=プレイヤーの弾反射と同じ)
      }
    }
  }
  // research/ESCORT_TARGETED.md §3(敵弾): 軍人にも。プレイヤー・守護霊の解決の後に残っている敵弾だけ(反射された弾は hostile:false 化済み)。
  applyEnemyProjectilesToEscorts(redNightActive, screamerBuffUntil, gameTime, (x, y) => fx.spawnBurst(x, y, '#7f1d1d', 4));
  // "Counter!" only when a bullet was actually reflected (once per frame).
  if (reflectedAny) {
    // G4a(§2.9・記録専用): カウンター成立(①弾反射)を技への反応表へ通知(1フレーム1回)。
    notifyMoveCounter();
    // ★v0.25.5042: G1(守護霊の記録)にも数える(城ボスの咆哮弾の打ち返し=間合いの外でも成立する経路)。
    // 持ち主IDを渡す=交戦中のボス本人の弾だけが窓の外でも数えられる。同フレームの複数弾は通知側で1成立に畳む。
    for (const id of reflectedOwnerIds) notifyCounterHit(id);
    fx.addMeleeFinishCombo(1);
    // ★格闘の構えの窓の中は通常カウンターの演出(青・スロー・全停止・音)を出さず、白金の受けだけ出す(research/BRAWLER.md §8-5)。効果は残す。
    if (!brawlerGuardCounterFx(reflectedAt?.x ?? player.x + player.width / 2, reflectedAt?.y ?? player.y + player.height / 2, reflectedSources, { projectile: true })) { // 弾=成立の演出は出すが構えは続き、潰し・反撃の気功は出さない(社長指示2026-11-13)。雑魚の弾=何も出さない/雑魚より上・撃ち主が分からない弾=少しだけ押される(社長指示2026-11-13「あ、少しだけ押される で」)
      fx.playSfx('counter');
      const pcx = player.x + player.width / 2;
      const pcy = player.y + player.height / 2;
      fx.spawnGlow(pcx, pcy, GLOW_R_L, 'rgba(56,189,248,', tunables.counterReflectSlowMs);
      // カウンター: ストップ→(後で)揺れ+寄りズーム(社長指示)。ダンス中はストップ抜きで即時。
      fx.triggerHitImpact(COUNTER_HITSTOP_MS, COUNTER_SHAKE_MS, COUNTER_SHAKE_MAG, COUNTER_ZOOM_MAG);
      fx.markMeleeSwingFx(); // §5.22-追補(社長決定v0.25.1536): カウンターにも近接スイングを出す
      fx.spawnRing(pcx, pcy, 14, 135, 'rgba(56,189,248,0.9)', 3, tunables.counterReflectSlowMs);
      fx.spawnBurst(pcx, pcy, '#38bdf8', 14);
      fx.spawnCallout(pcx, pcy - 12, 'Counter!', '#e0f2ff', { bg: 0x2563eb, holdMs: MELEE_FINISH_SLOW_HOLD_MS, duration: MELEE_FINISH_SLOW_MS });
      noteCounterCam(pcx, pcy); // 画角の演出の合図(TRUE_CAMERA.md §9-3c・`?camfx` 無しは何もしない)
      { const cl = reflectedAt ? counterClashPoint(pcx, pcy, reflectedAt.x, reflectedAt.y) : { x: pcx, y: pcy }; useGameStore.getState().spawnCounterShatter(cl.x, cl.y); } // 弾を打ち返した地点
    }
  }
};

// ④ 地雷(緑卵)。社長仕様v0.25.1846→v0.25.1848改: **起爆範囲(EGG_BLAST_RADIUS)に入ったらアーム**
// (旧: 卵の当たり判定を踏んだら)。赤くプクプク→EGG_FUSE_MS 後に爆発(値は mines.ts が唯一の出どころ。
// 導火時間はこれまで 2秒→1秒→1.5秒 と社長が調整しているので、ここに数値を書き写さない)(爆発処理は
// useGameLoopの起爆ブロック=敵巻き込み/連鎖)。範囲内の未アーム卵は同フレームで全てアームされる。
// 近接で割る従来経路(breakPropsAlong→damageBreakableProp)は不変=アーム中でも無害に解除できる。
export const applyMineDamage = (fx: CombatEffects): void => {
  const currentPlayerForMine = useGameStore.getState().player;
  const gameTimeNow = useGameStore.getState().gameTime;
  const pcx = currentPlayerForMine.x + currentPlayerForMine.width / 2;
  const pcy = currentPlayerForMine.y + currentPlayerForMine.height / 2;
  const triggered = useGameStore.getState().breakableProps.filter(prop =>
    prop.type === 'mine' && prop.armedAt === undefined
    && (prop.footX - pcx) ** 2 + (prop.footY - pcy) ** 2 <= EGG_BLAST_RADIUS * EGG_BLAST_RADIUS
  );
  if (triggered.length === 0) return;
  const ids = new Set(triggered.map(p => p.id));
  useGameStore.setState(state => ({
    breakableProps: state.breakableProps.map(p => ids.has(p.id) ? { ...p, armedAt: gameTimeNow } : p),
  }));
  // アーム開始の合図: 小さな赤リング(SEなし=静かに導火が始まる)。
  for (const m of triggered) fx.spawnRing(m.footX, m.footY - m.height * 0.5, 4, 26, 'rgba(248,113,113,0.85)', 2, 260);
};

// ==== 守護霊カウンターの城ボス系合流(v0.25.2480・DEVELOPMENT_LOG v0.25.2479★未決1解消) ==========
// プレイヤーの「突進/ジャンプ/硬直パリィ」(下の applyContactDamage 内 dashParried)と同じ対象フェーズ表・
// 同じ中断/ノックバック変換を、守護霊のカウンター請求(ghostCounter.ts)にも適用する。

/** giantbat専用のパリィ可能フェーズ(M51受け入れ条件5=W4「予告を出したら必ず実行させる」= windupは
 * 含めない)。applyContactDamage内のdashParried判定と共有する正本リスト。
 * v0.25.3050(社長指示「②直して」): M51期の5技の後に足された技(M65/M66/M67のステージ固有技・大技・
 * グレン専用技)の**硬直(recover)**が取りこぼされていた=W7「硬直中の接触=カウンター可」(§6.28-3)の
 * 反撃報酬が単発ダッシュ等と不揃いだった。全g-*-recoverを追加(硬直はダメージを持たない=報酬窓のみ)。
 * 実行中(active/charge)は従来どおり増やさない——g-quad-chargeは社長裁定v0.25.3049で**カウンター不可**
 * (紫線)として確定済み=ここに加えないこと(ghostBossParry.testで機械化済み)。 */
// ★カウンター憲法(社長裁定2026-08-26「攻撃判定と窓が重なった時だけがカウンター成立」・v0.25.3947):
// **接触ダメージが生きている実行中だけ**を残す。旧リストの g-sweep-active と全 g-*-recover(硬直)は
// 接触判定ゼロ(isBiteSubject=true で「触れても痛くない」)の面成立だった=憲法違反として除去。
// 過去の裁定は事実として: W7(v3128 硬直中の接触=可)/v0.25.3050(全recover追加)は本憲法が上書きする。
// 硬直への反撃は「近づいて殴る」(通常攻撃)で取る=カウンター報酬だけが消える。
const GIANT_PARRYABLE_PHASES: readonly string[] = [
  'g-dash-charge', // 突進の走り=貫通表(enemyMotion)に載る体当たり技=接触ダメージが生きている
];

/** プレイヤーの接触パリィ(dashParried)が成立しうるフェーズか。applyContactDamage内の3分岐
 * (①jump/g-jump-air ②charge/recover/crouch ③giantbatのGIANT_PARRYABLE_PHASES)の合成述語。
 * ※分岐構造そのもの(①はカウンター窓外でも被弾無し等)は applyContactDamage 側が正本。
 *   あちらの当該分岐を変更したら必ずここも同期すること(逆も然り)。
 *   気絶中(stunUntil)のパリィは接触被弾回避の防御目的なので守護霊側には含めない。 */
/**
 * v0.25.2601(社長裁定「その第三案でいい」): 城ボスの**飛び掛かり中(g-jump-air)のカウンターは
 * 「着地したら当たる位置」に居る時だけ成立する**。
 *
 * なぜ: 空中は「体に触れれば取れる」ため、**着地の赤い円と無関係な位置**(ボスの通り道)でも成立して
 * いた=「見たまんまが当たり判定」(CLAUDE.md 攻撃ヴィジュアルの分類①)に反していた。空中で弾ける
 * こと自体は残す(消すとジャンプが「避ける/食らう」の二択になり、硬直を叩くしか残らなくなる)。
 *
 * 幾何は**着地の爆風判定と1バイトも同じ**(中心=ロック済み着地点 aiTarget+半身、半径=gJumpRadius、
 * 相手の当たり半径を足す)。描画の赤円(pixiScene)も同じフィールドを読むので、**赤い円の中=弾ける**が
 * 厳密に一致する。着地点が未確定(旧セーブ等)の時は従来どおり通す=判定を厳しくするのは
 * 「円の外に居る」と確認できた時だけ。
 */
export const inGiantJumpLandingZone = (
  actorCx: number, actorCy: number, actorRadius: number,
  enemy: Pick<Enemy, 'aiTargetX' | 'aiTargetY' | 'width' | 'height' | 'gJumpRadius'>,
): boolean => {
  if (enemy.aiTargetX === undefined || enemy.aiTargetY === undefined) return true;
  const lx = enemy.aiTargetX + enemy.width / 2;
  const ly = enemy.aiTargetY + enemy.height / 2;
  const r = enemy.gJumpRadius ?? GIANT_JUMP_RADIUS;
  return Math.hypot(actorCx - lx, actorCy - ly) <= r + actorRadius;
};

/**
 * v0.25.3050(社長指示「①直して」): グレンの三連跳び(g-trijump-air)を単発の飛び掛かり(g-jump-air)と
 * 同じ扱いにする——**空中の体当たりは被弾しない**+カウンターは**今の跳びの着地円の中**でだけ成立。
 * 従来は g-trijump-air が空中特例のリストに無く、通り道に触れると生の接触ダメージを受けていた
 * (v0.25.3049監査の発見(a))。幾何は着地の爆風判定と同一: 中心=gTriJumpPts[今のidx](中心座標)、
 * 半径=GLEN_TRIJUMP_RADIUS+相手の当たり半径。着地点が未確定(旧データ等)の時は従来どおり通す
 * (inGiantJumpLandingZoneと同じフェイルオープン)。
 */
export const inGlenTriJumpLandingZone = (
  actorCx: number, actorCy: number, actorRadius: number,
  enemy: Pick<Enemy, 'gTriJumpPts' | 'gTriJumpIdx'>,
): boolean => {
  const idx = enemy.gTriJumpIdx ?? 0;
  const lx = enemy.gTriJumpPts?.[idx * 2];
  const ly = enemy.gTriJumpPts?.[idx * 2 + 1];
  if (lx === undefined || ly === undefined) return true;
  return Math.hypot(actorCx - lx, actorCy - ly) <= GLEN_TRIJUMP_RADIUS + actorRadius;
};

/**
 * v0.25.3052(社長裁定「滑空の案はうで」): 滑空(g-glide-active)も空中族に——**通過中の体当たりは
 * 被弾しない**(ダメージは赤い帯のカプセル爆発+終点の二撃目だけ=図形と判定の厳密一致)。
 * カウンターは**赤い帯の中**に居て触れた時だけ成立(帯の外で巨体の端に触れても弾けない=
 * 「赤い円の中=弾ける」のv2601と同じ考え方の帯版)。幾何は帯の爆発判定と同一:
 * 線分=aiFrom中心→aiTarget中心、半幅=GIANT_GLIDE_HALF_WIDTH+相手の当たり半径。
 * 端点未確定(旧データ等)はフェイルオープン(他の着地円と同じ)。
 */
export const inGiantGlideBand = (
  actorCx: number, actorCy: number, actorRadius: number,
  enemy: Pick<Enemy, 'aiFromX' | 'aiFromY' | 'aiTargetX' | 'aiTargetY' | 'width' | 'height'>,
): boolean => {
  if (enemy.aiFromX === undefined || enemy.aiFromY === undefined
    || enemy.aiTargetX === undefined || enemy.aiTargetY === undefined) return true;
  return distToBandRect(
    { x: actorCx, y: actorCy },
    { x: enemy.aiFromX + enemy.width / 2, y: enemy.aiFromY + enemy.height / 2 },
    { x: enemy.aiTargetX + enemy.width / 2, y: enemy.aiTargetY + enemy.height / 2 },
    GIANT_GLIDE_HALF_WIDTH,
  ) <= actorRadius;
};

/** ※ v0.25.2601: `g-jump-air` はこの述語を通ったうえで **inGiantJumpLandingZone** も要る
 *   (位置条件はこの述語に持たせない=主語の座標を受け取らない純粋なフェーズ判定のまま保つ)。 */
// ★カウンター憲法(v0.25.3947): 空中(jump/g-jump-air/g-trijump-air/g-glide-active=「空中は被弾しない」
// と宣言している=判定ゼロ)・recover/crouch(接触ダメージなし)の面成立を除去。残るのは
// **接触ダメージが生きている突進の走りだけ**(charge=貫通表の体当たり技 / giantのg-dash-charge)。
// 過去の裁定は事実として: v2601(着地円内の空中カウンター)/v3050(三連跳び)/v3052(滑空)は本憲法が上書き。
// ジャンプ系への対処は回避+着地爆風のパリィ(pumpkinBlasts経由=判定の瞬間)が残る。
export const isDashParryCounterPhase = (enemy: Pick<Enemy, 'type' | 'aiPhase'>): boolean =>
  enemy.aiPhase === 'charge'
  || (enemy.type === 'giantbat' && enemy.aiPhase !== undefined && GIANT_PARRYABLE_PHASES.includes(enemy.aiPhase));

/** dashParried成立時の敵側変換(技の中断+攻め手から弾き飛ばすノックバック)。
 * applyContactDamageのプレイヤー経路と守護霊経路(applyGhostBossParry)の両方がこの1本を使う
 * (v0.25.2480でプレイヤー経路のインライン実装をここへ切り出し・挙動同一)。 */
/**
 * カウンターを受けても**技を中断しない**フェーズ(社長指示v0.25.3145「尻尾攻撃、カウンターで中断しないで」)。
 * 尻尾の叩きつけ→弾の連射は「叩きつけたら必ず撃ち切る」1つの技として設計されているので、
 * 途中でカウンターが刺さっても**フェーズを消さない**(=残りの連射が出る)。
 * カウンター自体は従来どおり成立する(ダメージ・確定クリ・ノックバックは入る)——**報酬は消さず、
 * 技の完走だけを守る**。「薙ぎ払いは出し切る」(社長指示v0.25.3106)と同じ思想の、判定側での実装。
 */

export const dashParriedEnemyPatch = (
  e: Enemy, originX: number, originY: number, pnow: number, gameTimeNow: number,
  // ★検収監査A-1: 呼び手がこのフレームの解決時点で持ち回った `chaffMove`(setStateより前に捕まえた
  // 値)。渡された時はこちらを優先する——`e.chaffMove` は呼び手のsetState順序次第で既に別の
  // 経路(biteClears等)に書き換えられている場合があるため、技後CD(bat 6000/skeleton 5000/
  // ゾンビ2連 4000)を §12 の 600ms で上書きしないための持ち回し。省略時は従来どおり `e.chaffMove`。
  chaffMoveOverride?: NonNullable<Enemy['chaffMove']>,
): Enemy => {
  const ecx = e.x + e.width / 2, ecy = e.y + e.height / 2;
  // ジャンプ同様、突進中の敵は攻め手に重なって向きが潰れることがある。
  // 距離が小さいときは突進してきた向き(aiFrom→現在)の逆=「来た方へ弾き返す」を使う。
  let ndx = ecx - originX, ndy = ecy - originY;
  let d = Math.hypot(ndx, ndy);
  if (d < 12) {
    const ox = e.x - (e.aiFromX ?? e.x), oy = e.y - (e.aiFromY ?? e.y);
    const od = Math.hypot(ox, oy);
    if (od > 0.001) { ndx = ox; ndy = oy; d = od; }
    else { ndx = 0; ndy = -1; d = 1; }
  }
  const ux = ndx / d, uy = ndy / d;
  return {
    ...e,
    // カウンター成立の「出していた技の中断」は1本(utils/enemyBite.ts の counterInterruptPatch・格闘の大踏み潰しと共有)。
    ...counterInterruptPatch(e, gameTimeNow, chaffMoveOverride),
    // 即時に弾き飛ばし+凍結系/ノックバック無敵を全解除(ジャンプカウンターと同根の対策)。
    // ★中断しない技でも位置は動く(弾き返しの手応えは残す)。帯は溜め開始で焼いた aiFrom→aiTarget を
    //   そのまま使うので、本体が押されても**赤い予告と判定はズレない**(判定の正本は焼いた座標)。
    x: e.x + ux * COUNTER_KNOCKBACK_LAUNCH,
    y: e.y + uy * COUNTER_KNOCKBACK_LAUNCH,
    vx: 0, vy: 0,
    // v0.25.3127: 紫(完全気絶)中は解除しない(上のジャンプ経路と同じ理由・同じ扱い)。
    stunUntil: (e.bossFullStunUntil !== undefined && gameTimeNow < e.bossFullStunUntil)
      ? e.stunUntil : undefined,
    liftUntil: undefined, rootUntil: undefined,
    knockbackImmuneUntil: 0,
    knockbackVx: ux * COUNTER_KNOCKBACK_SPEED,
    knockbackVy: uy * COUNTER_KNOCKBACK_SPEED,
    knockbackUntil: pnow + KNOCKBACK_DURATION,
  };
};

/**
 * 守護霊カウンター請求の城ボス系(giantbat=城ボス/グレン/未確認変異体)での解決(v0.25.2480)。
 * thor/裏ボス3体/idol/天使6体は各自のper-bossハンドラ側で請求を消費するので、ここでは型で弾く。
 * 成立条件=プレイヤーのdashParriedと同じフェーズ表(isDashParryCounterPhase)。
 * 効果=同じ中断/ノックバック(dashParriedEnemyPatch・起点はゴースト)+確定クリ(共通ヘルパ)。
 * プレイヤーの無敵/CDリファンド/コンボ/計測(notify)はプレイヤー専用のため呼ばない。
 * 呼び出し位置は applyContactDamage の直後(プレイヤーの接触カウンターを先に解決=同フレーム競合は
 * プレイヤー優先。プレイヤーが先に弾いた場合は aiPhase 解除済み=下の述語が落ちて請求は流れる)。
 */
export const applyGhostBossParry = (
  nowMs: number,
  playCounterSfx: ((key: 'counter' | 'headshot', gain: number) => void) | null,
  sfxGainAt: (x: number, y: number) => number,
): void => {
  // v0.25.2597: ここは**接触型**(プレイヤー側の対応経路 dashParried は checkPlayerEnemyCollisions=
  // 体が重なっていることが必須)。よって位置ゲートを掛ける(★判定時置換ミラー2026-08-27で既定OFFに
  // なったため contactGate:true を明示)。これが無いと giantbat の飛び掛かり(g-jump-air)/着地硬直
  // (g-jump-recover)を**どんな距離からでも**成立させてしまう(社長報告「赤いサークルとかなり離れた
  // 位置でカウンターを取っていた」=監査R1の再発防止)。
  const claim = peekGhostCounterClaim(nowMs, { contactGate: true });
  if (!claim) return;
  const state = useGameStore.getState();
  const boss = state.enemies.find(e => e.id === claim.bossId);
  if (!boss || boss.type !== 'giantbat') return; // 他ファミリーの請求はそれぞれのハンドラが消費する
  // v0.25.2601(社長裁定・第三案): 飛び掛かり中は**着地したら当たる位置**に居る時だけ弾ける
  // (プレイヤー側 applyContactDamage の同じ条件と対。幾何は着地の爆風判定と同一)。
  // ここは**消費せずに帰る**=円の外なら請求は残し、着地の爆風側(inBlastGhost経路)の判定に回す
  // (円の外なら爆風にも当たらないので実質は流れるだけ。同フレームの正当な弾きを潰さないため)。
  if (boss.aiPhase === 'g-jump-air' || boss.aiPhase === 'g-trijump-air' || boss.aiPhase === 'g-glide-active') {
    const g = state.summons.find(s => s.kind === 'ghost-ally');
    if (!g) return;
    const gcx = g.x + g.width / 2, gcy = g.y + g.height / 2, gr = Math.max(g.width, g.height) / 2;
    // v0.25.3050: 三連跳びはプレイヤー経路と同じく「今の跳びの着地円」で判定(g-jump-airと同じ作法)。
    // v0.25.3052(案う): 滑空は「赤い帯の中」で判定(同じくプレイヤー経路と対)。
    const inZone = boss.aiPhase === 'g-jump-air'
      ? inGiantJumpLandingZone(gcx, gcy, gr, boss)
      : boss.aiPhase === 'g-trijump-air'
        ? inGlenTriJumpLandingZone(gcx, gcy, gr, boss)
        : inGiantGlideBand(gcx, gcy, gr, boss);
    if (!inZone) return;
  }
  if (consumeGhostCounterClaim(boss.id, nowMs, { contactGate: true }) === null) return;
  // プレイヤーが弾けない状態(windup等=W4「予告を出したら必ず実行」)では成立させず請求を流す。
  // ※覗くだけで残さず「消費して流す」: windup中の請求が直後の実行(g-dash-charge等)へ持ち越されて
  //   中断する=実質windupパリィになるのを防ぐ(判定を広げない)。スイング自体は通常近接として落着済み。
  if (!isDashParryCounterPhase(boss)) return;
  // 中断+ノックバック(プレイヤー経路と同じ変換・起点=ゴースト)→ aiPhase解除後にダメージ
  // (プレイヤー経路と同じ順序=ジャンプ中無敵を回避してダメージを通す)。
  useGameStore.setState(st => ({
    enemies: st.enemies.map(e => e.id === boss.id ? dashParriedEnemyPatch(e, claim.ghostX, claim.ghostY, nowMs, st.gameTime) : e),
  }));
  const bcx = boss.x + boss.width / 2, bcy = boss.y + boss.height / 2;
  applyGhostCounterEffect(boss, bcx, bcy, { claim, sfxGain: sfxGainAt(bcx, bcy) }, playCounterSfx);
};

/**
 * ★判定時置換ミラー(社長裁定2026-08-27・GHOST_PARITY_LEDGER.md ★仕様v2 §成立地点6):
 * ボス本体の接触が守護霊にダメージを与える瞬間の「接触受け流し」。**プレイヤーの接触受け流し
 * (applyContactDamage内・v2946/v3947/v3949)の写し**——同じ対象(裏4+天使6+idol+phill+賞金首)・
 * 同じ除外(shouldSkipBossContactParry=専用フル報酬カウンター持ちの技/拘束中/噛みつき台本の対象)・
 * 同じ効果(無傷+体幹'heavy'削り+拘束900ms+ノックバック+i-frame相当+counter SE+軽FX。
 * フル報酬=確定クリ/技中断は付けない=プレイヤーと同じ「防御の動詞」)。
 * 窓はプレイヤーの counterActiveNow の代わりに守護霊の請求(振り始め+300ms・被弾クローズ)。
 * giantbat は対象外(isHiddenBoss/isBountyTypeに含まれない=applyGhostBossParryが担当・監査M4)。
 * 戻り値 true = 受け流した(呼び出し側は damageSummon をスキップする)。
 */
export const tryGhostContactParry = (
  fromEnemy: Enemy, ghost: { id: string; x: number; y: number; width: number; height: number },
  gameTime: number,
  playCounterSfx: ((gain: number) => void) | null,
  sfxGainAt: (x: number, y: number) => number,
): boolean => {
  if (!BOSS_CONTACT_PARRY_ENABLED) return false;
  if (!(isHiddenBoss(fromEnemy.type) || isBountyType(fromEnemy.type))) return false;
  if (shouldSkipBossContactParry(fromEnemy.type, fromEnemy.bossState)) return false;
  if (fromEnemy.rootUntil !== undefined && gameTime < fromEnemy.rootUntil) return false; // 拘束中の再受け流し禁止(プレイヤーと同じ)
  if (isBiteSubject(fromEnemy, isBiteExemptType, gameTime)) return false;
  const nowMs = Date.now();
  const claim = consumeGhostCounterClaim(fromEnemy.id, nowMs);
  if (claim === null) return false;
  // 押す向き=守護霊→ボス(離れる方向)。ゼロ距離の退避は上向き(プレイヤー版と同式)。
  const gcx = ghost.x + ghost.width / 2, gcy = ghost.y + ghost.height / 2;
  const pdx = (fromEnemy.x + fromEnemy.width / 2) - gcx;
  const pdy = (fromEnemy.y + fromEnemy.height / 2) - gcy;
  const plen = Math.hypot(pdx, pdy);
  const ux = plen > 0.001 ? pdx / plen : 0, uy = plen > 0.001 ? pdy / plen : -1;
  const ghostParryBroke: { x: number; y: number }[] = [];
  useGameStore.setState(st => ({
    enemies: st.enemies.map(e => {
      if (e.id !== fromEnemy.id) return e;
      // ★体勢(research/dps-sim/POSTURE_SPEC.md §6 A12): 守護霊の受け流しもプレイヤーと同じ式(その技の重み×5%)。
      const bump = applyBossPostureDamage(e, counterChipFor(e, { kind: 'parry' }), gameTime);
      if (bump?.triggered) ghostParryBroke.push(breakPointOf(e));
      return {
        ...e, ...(bump?.patch ?? {}),
        rootUntil: gameTime + BOSS_CONTACT_PARRY_ROOT_MS, vx: 0, vy: 0,
        knockbackVx: ux * KNOCKBACK_SPEED, knockbackVy: uy * KNOCKBACK_SPEED,
        knockbackUntil: nowMs + KNOCKBACK_DURATION,
        knockbackShoveUntil: nowMs + KNOCKBACK_DURATION,
      };
    }),
    // プレイヤー版の「invulnerable=true」に対応する守護霊のi-frame(専用フィールド=被弾音の誤発火なし)。
    summons: st.summons.map(su => su.id === ghost.id ? { ...su, ghostInvulnUntil: nowMs + INVULN_MS } : su),
  }));
  announcePostureBreaks(ghostParryBroke);
  // ★v0.25.3985(社長指示「カウンターはちゃんと幻影と同じにして。幻影はちゃんと出てるぽいので」):
  // 受け流しの成立演出を幻影パリィ/他の守護霊成立経路と同じフルセット(青リング135+バースト+グロー+
  // **Counter!コールアウト+停止/揺れ/寄りズーム**+counter SE)へ合流。旧: 小さいリング+音のみで、
  // 成立しても「カウンターした」と読めなかった(実測: 2026-08-27スクショの40.8s成立が気づかれなかった)。
  // fx引数は不要になった(ghostCounterBlueLayerがstoreのspawn系を直接呼ぶ=applyGhostCounterEffectと同型)。
  const gain = sfxGainAt(gcx, gcy);
  ghostCounterBlueLayer(gcx, gcy, gain, playCounterSfx ? (key, g) => { if (key === 'counter') playCounterSfx(g); } : null);
  applyGhostCounterMaster(ghost.id, nowMs); // カウンターマスター(受け流しも成立=プレイヤーの接触パリィと同じ)
  return true;
};

// PACING_PUZZLE.md §14-4-8/8b(神付き): 使者(hangedman)の接触致死=KILL!演出。
// 社長追加裁定(2026-08-28)「使者側のKILLは、紫で」=死神本体側のkillFx等(赤/金)とは別の演出族へ
// 色替え(紫〜闇系=カウンター不可の既存文法。白ハイライトのみ残す)。神付き経由の解決(resolveKamitsukiFx)と、
// ヘッドレス/`?rp2kami=0`の即時経路(下のforEach内)の両方から呼ぶ1本(色の二重管理を避ける)。
const hangedmanKillPresentation = (fx: CombatEffects, dx: number, dy: number): void => {
  // PACING_PUZZLE.md §14-4-3(KILL!と死亡演出の順序): showBossFatalPresentation(gameStore.ts)と
  // 同じ「絵の型」をfx経由(ヘッドレス安全)で再現し、700ms(MELEE_FINISH_SLOW_MS)ぶん見せ切ってから
  // 死亡演出タイムラインへ渡す(死亡側のズーム開始を700ms遅延=同フレーム上書きでKILLが潰れるのを防ぐ)。
  fx.spawnBurst(dx, dy, '#a855f7', 30);
  fx.spawnBurst(dx, dy, '#3b0764', 14);
  fx.spawnRing(dx, dy, 10, 92, 'rgba(255,255,255,0.95)', 3, 280);
  fx.spawnRing(dx, dy, 8, 64, 'rgba(216,180,254,0.95)', 4, 380);
  fx.spawnRing(dx, dy, 4, 34, 'rgba(126,34,206,0.75)', 3, 320);
  fx.spawnGlow(dx, dy, GLOW_R_S, 'rgba(192,132,252,', MELEE_FINISH_SLOW_MS);
  // C-2(記述の是正): 社長の言葉・仕様書は「KILL!」(全角/半角問わず大文字)。この経路(死神側)は
  // gameStore.tsのshowBossFatalPresentationとは別の文字列リテラルなので、共通表記を割らずに
  // ここだけ直せる(実在確認済み=あちらの'Kill!'は別裁定圏として触らない)。
  fx.spawnCallout(dx, dy - 6, 'KILL!', '#f3e8ff', { bg: 0x581c87, holdMs: MELEE_FINISH_SLOW_MS - 140, duration: MELEE_FINISH_SLOW_MS });
  fx.triggerFinishImpact(dx, dy, true); // CD無視の最大ズーム(幻影致命と同じ型)
  setTimeout(() => fx.triggerPlayerDeath(dx, dy), MELEE_FINISH_SLOW_MS);
};

// PACING_PUZZLE.md §14-4-8/8b(神付き・A-4): kamitsukiFx予約の解決。setTimeout禁止=applyContactDamage
// (=接触の唯一の合流点)が呼ばれるたびに実時間の期限到来をここで見る。通常は「hitstop明けの最初の
// この関数呼び出し」で解決する(hitstopUntilが覆いの尺と同じ値で立っているため)。
// isPaused中は解決しない(仕様どおり=実際は呼び出し元がisPaused中この関数自体を呼ばない・保険で二重に見る)。
const resolveKamitsukiFx = (fx: CombatEffects): void => {
  const st = useGameStore.getState();
  const kfx = st.kamitsukiFx;
  if (!kfx || st.isPaused) return;
  if (Date.now() - kfx.startAt < kfx.durationMs) return; // まだ覆い中(通常はhitstopが覆っているので来ない)
  useGameStore.setState({ kamitsukiFx: null });
  // ★裁定済み#K-1(社長裁定2026-08-28「aで」=案A・PACING_PUZZLE.md §14-4-8b): 神付きの停止ぶん、
  // 主要な実時間窓を後ろへずらす(=世界が止まる前の状態から続きが再生される)。
  // 「停止明けに一括シフト」方式(1回だけ・二重シフト禁止)。対象はこの列挙が正:
  //   プレイヤー: invulnerableTime(i-frame)・abilityInvulnAt/Until(技の無敵)・counterWindowStart/End(カウンター受付)・
  //               counterCooldownEnd(カウンターCD)・pendingSwingAt/meleeSwingAt(前隙)。
  //   敵: knockbackUntil(使者のKB凍結判定hangedmanKnockbackActiveもこの1フィールドだけを見るため、
  //       ここをシフトすれば連動して直る)。
  // ★記述是正(確認検収): 旧コメントは「全敵のknockbackUntilを無条件シフト」「knockbackMsは
  // 持続時間[相対値]なのでシフト対象外」と書いていたが、どちらも誤りだった。
  //   ・`Enemy`型(src/types/game.ts)に`knockbackMs`は存在しない(Player専用フィールド)。
  //   ・「シミュレーションは停止中は丸ごと凍っている」の前提も偽——triggerCounter等のプレイヤー
  //     入力はrAFループの外(React/DOMハンドラ)を走るため、停止中でも敵へ新規のknockbackUntilが
  //     立つ。無条件シフトは、その新規KBまで一緒にずらして初速を約3.6倍に狂わせていた(実測)。
  //   実際は下のA-3rのとおり「停止開始より前から走っていたKBだけ」を対象にする(起点型フィールドと
  //   同じ扱い)。0/未設定(=窓が閉じている)はシフトしない(ガード)。
  const shiftMs = kfx.durationMs;
  // ★確認検収4巡目(A-2): 「v>0」だけ見ていたシフト条件は、**停止中に新規に立った窓**まで一緒に
  // ずらしていた。ヒットストップはrAFループ(シミュレーション)しか止めないため、停止中のタップ/
  // クリック入力(React/DOMハンドラは走る)が meleeSwingAt/counterWindowStart/pendingSwingAt/
  // invulnerableTime を「今」(=停止開始[kfx.startAt]より後の実時刻)で新規に立てることがあり、
  // それを見境なく+shiftMsすると振りの絵とカウンター窓が実攻撃から最大durationMsぶんズレていた
  // (実測: 停止中+300msに立てた窓が解決後now+300に居るはずが、シフトでnow+300+durationMsへ飛ぶ)。
  // 「停止開始時点(kfx.startAt)より前から走っていた窓」だけをシフト対象にする
  // (PACING_PUZZLE.md §14-4-8bの#K-1裁定=停止中に立った窓は入力した瞬間が起点のまま動かさない)。
  // これらのフィールドは値そのものが「窓が開いた瞬間の実時刻」(=起点)なので、v<=kfx.startAtが
  // そのまま「起点が停止開始より前か」の判定になる。
  const shiftIfStartedBefore = (v: number) => v > 0 && v <= kfx.startAt;
  // ★確認検収(A-2r): 上のshiftIfStartedBeforeは「値=窓が開いた瞬間の起点」という前提で、
  // invulnerableTime/counterWindowStart/pendingSwingAt/meleeSwingAtのような**起点型**フィールドにしか
  // 通用しない。counterWindowEnd/counterCooldownEndは値そのものが**締切(未来のタイムスタンプ)**で、
  // 「起点」を持たないので同じ述語をそのまま当てると壊れる:
  //   ・counterWindowEnd(=counterWindowStart+固定幅)は、この述語だと「v<=kfx.startAt」が
  //     ほぼ常に偽になり(窓の終端は開いた直後には未来なので)、シフトされない側が漏れる。
  //     正しくは「ペアのcounterWindowStartが停止前起点かどうか」で決める(窓は起点と一緒に動かす。
  //     Startだけシフトしてendがそのままだと窓が逆転/伸縮する)。
  //   ・counterCooldownEnd(カウンターCD明けの締切のみ・起点フィールドを持たない)は、
  //     「停止開始時点でまだ生きている締切」=停止直前(kfx生成時)にはv > kfx.startAtだった時だけ
  //     シフトが正しい(実測: 近接直後に神付きへ突入すると、この判定漏れで停止中の820msぶん近接CDが
  //     黙って焼かれていた=社長裁定の案A「停止ぶん延長」が最も普通の状況で効いていなかった)。
  //     過去に切れていた締切(発火時点でv<=kfx.startAt)はシフトしない(既に明けているCDを蒸し返さない)。
  //     ★ただし「発火時点でv>kfx.startAtだったか」を**解決時点の値だけ**では判定できない
  //     (=起点を持たないため、停止中に新規のスイング/リファンドで新しい締切が立った場合も
  //     見た目は同じ「vが未来のタイムスタンプ」になる。停止中に新規に立った締切まで一緒に
  //     シフトすると、起点型フィールドと同じ「入力した瞬間を動かさない」原則が破れる)。
  //     kfx生成時にスナップショット(counterCooldownEndAtStart)を持たせてあるので、
  //     「解決時の値が発火時点のスナップショットと不変=停止中に誰も更新していない」時だけシフトする。
  const counterCooldownEndUnchangedSinceStart = (v: number) => v === kfx.counterCooldownEndAtStart;
  const shiftIfLiveDeadlineAtStart = (v: number) =>
    counterCooldownEndUnchangedSinceStart(v) && kfx.counterCooldownEndAtStart > kfx.startAt;
  useGameStore.setState(s2 => {
    // 窓(Start/End)はペアで動かす: Endの可否はStart自身の起点判定で決める(Endに同じ述語を
    // 当てると常に不成立になり反転窓を作るため。上のA-2rコメント参照)。
    const counterWindowStartShifted = shiftIfStartedBefore(s2.player.counterWindowStart);
    return {
    player: {
      ...s2.player,
      invulnerableTime: shiftIfStartedBefore(s2.player.invulnerableTime) ? s2.player.invulnerableTime + shiftMs : s2.player.invulnerableTime,
      // 技の無敵(締切型)は起点 abilityInvulnAt とペアで動かす: 停止前に付き、停止開始の時点でまだ生きていたものだけ(切れていた無敵を蘇らせない)。
      ...(shiftIfStartedBefore(s2.player.abilityInvulnAt ?? 0) && (s2.player.abilityInvulnUntil ?? 0) > kfx.startAt
        ? { abilityInvulnAt: (s2.player.abilityInvulnAt ?? 0) + shiftMs, abilityInvulnUntil: (s2.player.abilityInvulnUntil ?? 0) + shiftMs }
        : {}),
      counterWindowStart: counterWindowStartShifted ? s2.player.counterWindowStart + shiftMs : s2.player.counterWindowStart,
      counterWindowEnd: counterWindowStartShifted ? s2.player.counterWindowEnd + shiftMs : s2.player.counterWindowEnd,
      counterCooldownEnd: shiftIfLiveDeadlineAtStart(s2.player.counterCooldownEnd) ? s2.player.counterCooldownEnd + shiftMs : s2.player.counterCooldownEnd,
      pendingSwingAt: shiftIfStartedBefore(s2.player.pendingSwingAt) ? s2.player.pendingSwingAt + shiftMs : s2.player.pendingSwingAt,
      meleeSwingAt: shiftIfStartedBefore(s2.player.meleeSwingAt) ? s2.player.meleeSwingAt + shiftMs : s2.player.meleeSwingAt,
      // ナイフの連撃の自分の振りの止め(描画だけ)は振りの起点とペアで動かす(止めの位置が振りの中でずれない)。
      ...(shiftIfStartedBefore(s2.player.knifeHitstopAt ?? 0) ? { knifeHitstopAt: (s2.player.knifeHitstopAt ?? 0) + shiftMs } : {}),
      ...(shiftIfStartedBefore(s2.player.whipHitstopAt ?? 0) ? { whipHitstopAt: (s2.player.whipHitstopAt ?? 0) + shiftMs } : {}),
      ...(shiftIfStartedBefore(s2.player.katanaHitstopSwingAt ?? 0) ? { katanaHitstopSwingAt: (s2.player.katanaHitstopSwingAt ?? 0) + shiftMs } : {}), // 振りの起点と同じずらし=照合が崩れない
    },
    // ★確認検収(A-3r): 「シミュレーションは停止中は丸ごと凍っている」は偽だった——
    // プレイヤー入力(triggerCounter等)はReact/DOMハンドラ経由でrAFループの外を走るため、
    // 停止中でも敵へ新規のknockbackUntilが立つ(例: 神付き中にカウンターで弾いた敵)。
    // 起点型フィールドと同じ「停止開始より前から走っていたKBだけシフトする」判定に統一する。
    // ★実在確認: `Enemy`型(src/types/game.ts)には`knockbackMs`が無い(持続時間の相対値を
    // 保持しているのは`Player`側だけ)。よって`e.knockbackUntil - (e.knockbackMs ?? …)`はそのままでは
    // 型が通らない(tscで実測: TS2551)。敵へのknockbackUntil付与箇所(gameStore.ts)を洗うと
    // 大半(通常被弾・カウンター弾き=このバグの対象そのもの・突進弾き等)は`KNOCKBACK_DURATION`
    // (280ms)で、一部の特殊系(スタン直後の据え置き等)だけ`now+100`のような短い個別値を使っている。
    // 持続時間を敵ごとに保存する新フィールドを増設するのはこのバッチの範囲外(CLAUDE.md「敵の仕様は
    // 種類で固める」= 個別拡張は指示が無い限りしない)なので、代表値`KNOCKBACK_DURATION`で
    // 開始時刻を逆算する(=多数派の経路と、今回の実測バグの発生経路を正しく判定できる。
    // 数十msだけ短い特殊系だけ境界が数十ms甘くなるが、無条件シフト[常に誤り]より厳密に改善)。
    enemies: s2.enemies.map(e => {
      if (e.knockbackUntil === undefined) return e;
      const kbStartedAt = e.knockbackUntil - KNOCKBACK_DURATION;
      return kbStartedAt <= kfx.startAt ? { ...e, knockbackUntil: e.knockbackUntil + shiftMs } : e;
    }),
    };
  });
  const wasAliveBeforeContact = useGameStore.getState().player.health > 0;
  // ④覆い切った瞬間にダメージ適用(§14-4-8③④)。fromX/Y=触れた個体の中心(発火時点・biteHits/通常接触と同型)。
  const playerDied = useGameStore.getState().damagePlayer(
    kfx.damage, kfx.deathLabel, kfx.ex, kfx.ey, undefined, undefined, kfx.moveKey, undefined, kfx.enemyId, // 末尾=被弾反撃の相手(覆いかぶさった死神/使者)
    undefined, { leverGuard: 'damageOnly' }, // 演出つきの技=格闘のレバーガードは半減だけ(演出・押し・怯みは今どおり・research/BRAWLER.md §12-1c)
  );
  fx.playSfx('player-damage');
  fx.spawnFlash('rgba(239,68,68,0.22)', 200);
  fx.spawnBurst(kfx.px, kfx.py, '#ef4444', 6);
  if (playerDied && wasAliveBeforeContact) {
    if (kfx.isHangedman) {
      hangedmanKillPresentation(fx, kfx.px, kfx.py);
    } else {
      fx.triggerPlayerDeath(kfx.px, kfx.py);
    }
  }
};

// ① 敵接触ダメージ。カウンター/パリィ(dashParried)・ワイヤー無効・トール特例・ジャンプ空中/
// 気絶/溜め特例まで丸ごと(本体)。gameTime は呼び出し元(フレーム冒頭のloopState)の値を使う
// (stunUntilとの比較に使うだけで、接触判定自体はstoreから読み直したplayer/enemiesを使う)。
export const applyContactDamage = (
  gameTime: number,
  redNightActive: boolean,
  screamerBuffUntil: number,
  fx: CombatEffects,
): void => {
  // PACING_PUZZLE.md §14-4-8b(A-4): 神付きの予約解決はここが唯一の合流点(setTimeout禁止)。
  // 登録(発火)は下のforEach内。予約が無ければ即return=通常フレームは従来どおり素通り。
  resolveKamitsukiFx(fx);
  // ヘッドレス(playtestDriver.tsがNOOP_COMBAT_EFFECTSを直に渡す経路)判定=神付きは覆いを挟まず
  // 即時適用(現行挙動そのまま・仕様§14-4-8「ヘッドレス」項)。厳密な参照一致で見る
  // (テストがNOOP_COMBAT_EFFECTSをspreadして一部だけ差し替えた場合は「実演出あり」経路として扱う)。
  const isHeadlessFx = fx === NOOP_COMBAT_EFFECTS;
  // 直前のupdateEnemies等でplayer/enemiesの座標が動いた後なので、接触判定は最新状態(getState)で行う。
  // 移動後の位置で当たり/カウンター/ダッシュ弾きを正しく解決する。
  const collState = useGameStore.getState();
  const collPlayer = collState.player;
  const collEnemies = collState.enemies;
  const playerEnemyCollisions = checkPlayerEnemyCollisions(collPlayer, collEnemies, gameTime);
  // ワイヤーアンカーの高速移動中/敵吸着コンボ中は敵接触ダメージを無効化(敵弾は別経路でそのまま当たる)。
  // スラム後ジャンプ離脱(ホップ)中も同じく無効(DEVELOPMENT_LOG v0.25.2487・接触無効の合流点)。
  const wpImmune = collPlayer;
  // ★踏み込み中は「敵への接触ダメージ」だけ無敵(社長指示2026-08-25「敵への接触ダメージのみ無敵」)。
  // **技・弾・予告には無敵ではない**——踏み込みは「速く動いて避ける」道具であって
  // 「判定をすり抜ける」道具ではない(SAME_ARENA.md §7-4)。ここを広げると、今日作った
  // 同条件の土俵(近接/カウンターは無敵を貫通する)が崩れる。
  // 狙い: 前隙の頭で群れへ突っ込んだ瞬間に、避けようのない体当たりで削られるのを防ぐ。
  // ★格闘の構えで受けて押されている間('push'・research/BRAWLER.md §12-3d)は自分の踏み込みではない=この無敵は付けない。
  const lungeContactImmune = Date.now() < (collPlayer.lungeUntil ?? 0) && collPlayer.lungeShape !== 'push';
  const wireDashingNow = Date.now() < wpImmune.wireDashUntil || Date.now() < wpImmune.wireHopUntil || !!wpImmune.wireStuckEnemyId;
  // 突進(ダッシュ)カウンター: 突進中(aiPhase==='charge')の敵にカウンター窓中で接触すると弾く
  // (無傷＋敵へのダメージ無し＋2倍ノックバックで突進中断)。ジャンプ着地と同じ「弾き」挙動。
  const counterActiveNow = isCounterActive(wpImmune, Date.now());
  const dashParried: string[] = [];
  // ★検収監査A-1: 噛みカウンター(dashParried.push(h.id))で弾いた個体の「いま出している技」を
  // 持ち回る。dashParriedEnemyPatch の呼び出し側(下の counterActiveNow ブロック)はこのフレームの
  // 別の setState を経由するので、e.chaffMove を直接読まず、この持ち回った値を渡す(§16-7穴2)。
  const biteChaffMoveById = new Map<string, NonNullable<Enemy['chaffMove']>>();
  // V1(3)(FX_GAP_LEDGER.md・社長指示「敵がプレイヤーに触れてダメージ与える時、強めに前屈みに歪む」):
  // 接触ダメージが実際に入った敵へ lastContactAttackAt(+向き)を打刻する(描画専用・判定不変)。
  // ここが接触ダメージの唯一の合流点(checkPlayerEnemyCollisionsの使用箇所はここだけ)なので、
  // 通常敵・ボスを問わず「接触ダメージを持つ全員」が1箇所で対象になる。
  const contactLunges: { id: string; ang: number }[] = [];
  const bossContactParries: { id: string; ux: number; uy: number }[] = [];
  // PACING_PUZZLE.md §14-4-8b(A-3): 神付きは1tickにつき1体。forEachは物理的にbreakできないため、
  // 発火済みならこのフラグで以降の接触解決を丸ごとno-opにする(下のforEach冒頭で見る)。
  let kamitsukiTriggeredThisTick = false;

  // ==========================================================================================
  // ★噛みつき(PACING_PUZZLE.md §12)。**接触の走査より先**に解決する。
  // 30px圏に入ったら構え→300ms踏み込み→200ms噛み。判定は**発火時に確定した点**の30px円で取り、
  // 敵が実際にどこに居るかは見ない(壁際で「赤い円と違う所で噛まれる」を作らないため)。
  // 対象の敵は**通常の接触ダメージを失う**(下の forEach で isBiteSubject の敵を飛ばす)。
  // ==========================================================================================
  const bcx = collPlayer.x + collPlayer.width / 2;
  const bcy = collPlayer.y + collPlayer.height / 2;
  const biteStarts: { id: string; dirX: number; dirY: number; escortId?: string }[] = [];
  // research/ESCORT_TARGETED.md §3(噛みつき・§16の爪/叩き): 見えていて倒れていない軍人も噛みの的(構え始め・当たりの両方)。軍人が居なければ空=以下は従来どおり。
  const escortBiteTargets = hittableEscorts(collState);
  const escortBiteHits: { id: string; dmg: number; x: number; y: number }[] = [];
  const biteTgtLatches: { id: string; x: number; y: number; at: number }[] = []; // エフェクトの出る点(utils/biteFxHit)
  // ★検収監査A-1: `chaffMove`(と `aiPhase`)は下の setState(biteClears)より前にここで捕まえて
  // 持ち回る。setState後に getState() で読み直すと、biteClears が既に chaffMove を消した後の
  // 値を読んでしまい `counterable:true` が一度も読まれない(=赤い技が全部返せなくなる)。
  const biteHits: { id: string; dmg: number; x: number; y: number; chaffMove: Enemy['chaffMove']; aiPhase: Enemy['aiPhase'] }[] = [];
  const biteClears: string[] = [];
  /**
   * ★**「本当に噛み切った」個体だけ**(当たった/外した)。`biteClears` には**中断**
   * (気絶/拘束/持ち上げ/技へ移行)も入るので、両者を混ぜると「噛んでいないのに噛んだ後の処理」が走る。
   * 品質監査(2026-09-17)の A-4/A-5: リッチの転移を `biteClears` に掛けていたため、
   * **構え中にクリで気絶させただけで転移が予約され**、罠で拘束しただけで**拘束明けに200px先へ飛んだ**。
   * 社長の言葉は「噛みつきを**発動したら**」——溜め中に止められた噛みは発動していない。
   */
  const biteResolved: string[] = [];
  // ★ノックバックの中断とその逓減(kbNow / biteDrIds / BITE_CANCEL_DR_MS)は撤去した
  //   (社長指示2026-09-17「銃撃では攻撃は何も止まらない」=中断しないので逓減も要らない)。
  for (const e of collEnemies) {
    if (isCorpse(e)) continue;
    const biting = e.biteAt !== undefined && e.biteAt > 0;
    // ★構え**始める**条件だけを isBiteSubject で絞る。既に構えている個体は必ずここを通す。
    // (v0.25.3914の穴: 構えた直後に技へ入る=`aiPhase` が付いて対象外になると、`biteAt` が
    //  立ったまま二度と解決されず、**その個体は以後一度も噛めなくなる**。人狼の突進のように
    //  「普段は噛む→技に入る」敵で必ず起きる。)
    if (!biting && !isBiteSubject(e, isBiteExemptType, gameTime)) continue;
    const spec = biteSpecFor(e.type, e.chaffMove);
    // ★こちらの攻撃で**ノックバック中**の敵は噛まない(社長報告2026-08-25「いま攻撃当てても
    // お構いなしに噛みつきが来るから必ず食らう」)。構え中なら中断し、構えていないなら始めない。
    // 時計に注意: `knockbackUntil` は `Date.now()` 系(gameTime系ではない)。
    // ★ただし**逓減する**(社長報告2026-08-25「なんどでもノックバックさせれて攻撃あたらん」):
    // ★PACING_PUZZLE.md §16-4「§16の技だけ knocked を無視し、§12の噛みつきは従来どおり中断する」。
    // §12(chaffMove undefined)はここより下は1bitも変えていない(受け入れ条件1)。
    // ★社長指示2026-09-17「**銃撃では攻撃は何も止まらないようにして。ノックバックはあっても止まらない**」。
    // ⇒ **ノックバックで噛みつきを中断しない**(位置は動くが、台本は最後まで再生される)。
    // 旧: §12の噛みつきだけノックバックで中断していた。§16の技は既に中断しない
    // (社長裁定v0.25.3497「ノックバックもだけど、技だけキャンセルされなければええで」)ので、
    // **§12を§16へ揃える**形=プレイヤーが覚えることが減る。
    // ★残る中断は「クリティカルの気絶」だけ(社長裁定「雑魚はクリティカルで止まる」)。`isBiteFrozen` が担当。
    if (biting) {
      // 構えている最中に**技へ入った**なら、その噛みは中断(技の当たり判定が本体になる)。
      // ★止まっている敵(気絶/拘束/持ち上げ/眠り)は噛み切らない=構え始めと同じ述語で中断する。
      if (!isBiteSubject(e, isBiteExemptType, gameTime) || isBiteInterruptedByMove(e)
        || isBiteFrozen(e, gameTime, Date.now())) {
        biteClears.push(e.id);
        continue;
      }
      // ★雑魚の技(ゾンビ2連・スケルトンの爪・コウモリの叩きつけ)は、エフェクトの出る点(予告の線の終点)を
      //   噛みごとに焼く(社長指示2026-10-06「エフェクトの方に合わせてほしい」・utils/biteFxHit)。
      const fxTarget = e.chaffMove === 'zombie-double' || e.chaffMove === 'skel-bite' || e.chaffMove === 'bat-grab';
      if (fxTarget && e.biteTgtAt !== e.biteAt) {
        const bl0 = biteTelegraphLine(e, gameTime);
        // 焼く点=エフェクトの絵と判定の四角の中心(`fxX/fyY`・線の終点と同じ点。ゾンビ1発目だけ焼いた向きの前方へずれる)。
        if (bl0) biteTgtLatches.push({ id: e.id, x: bl0.fxX, y: bl0.fyY, at: e.biteAt ?? 0 });
      }
      if (!isBiteResolveDue(e, gameTime)) continue;              // まだ台本の途中
      // ★判定=**噛みの瞬間に敵の体とプレイヤーが重なっているか**(社長裁定2026-08-25)。
      // 踏み込み中は壁が開いているので、敵は赤く光ったままプレイヤーへ覆いかぶさる。
      // 専用の四角を持たない=絵と判定が同一(「赤いのに当たらない」が原理的に起きない)。
      const eb = enemyContactBox(e);
      const px = eb.x + eb.width / 2, py = eb.y + eb.height / 2;
      // ★§16-C「転移噛み」(C-3-a1): この技だけ判定は**円**(発火時に焼いた点=`lichBlinkAtX/Y`)。
      // §12の噛みの箱判定(`biteBodyOverlapsPlayer`)は1文字も変えない=この分岐だけ差し替える。
      const lichBlinkHit = e.chaffMove === 'lich-blink'
        && e.lichBlinkAtX !== undefined && e.lichBlinkAtY !== undefined
        && isInBiteCircle(e.lichBlinkAtX, e.lichBlinkAtY, bcx, bcy, LICH_BLINK_RADIUS_PX);
      // ★エフェクトの絵とキャラの絵が重なったら当たり(焼いた点がある時)。無ければ従来の体の重なり。
      const fxRect = fxTarget && e.biteTgtAt === e.biteAt && e.biteTgtX !== undefined && e.biteTgtY !== undefined
        ? biteFxRect(e.chaffMove, e.biteTgtX, e.biteTgtY, (e.biteDirX ?? 1) >= 0) : null;
      const fxHit = fxRect ? rectsOverlap(fxRect, playerArtRect(collPlayer)) : null;
      if (e.chaffMove === 'lich-blink' ? lichBlinkHit : (fxHit ?? biteBodyOverlapsPlayer(eb, collPlayer))) {
        // 接触ダメージと同じ倍率の掛け方(紅き夜×2 / 叫喚の強化窓)。
        const rn = redNightActive ? 2 : 1;
        const sc = (screamerBuffUntil > gameTime && e.type !== 'screamer') ? SCREAMER_BUFF_MULT : 1;
        // ★検収監査A-1: chaffMove/aiPhaseをこのフレームの値のまま持ち回る(setStateより前)。
        biteHits.push({ id: e.id, dmg: e.damage * rn * sc, x: px, y: py, chaffMove: e.chaffMove, aiPhase: e.aiPhase });
      }
      // 軍人にも同じ式で当てる(「赤いのに当たらない/赤くないのに当たる」を作らない=噛みの瞬間に絵/体が重なっていた相手に当たる)。
      for (const esc of escortBiteTargets) {
        const body = escortBodyRect(esc);
        const hitEsc = e.chaffMove === 'lich-blink'
          ? (e.lichBlinkAtX !== undefined && e.lichBlinkAtY !== undefined
            && isInBiteCircle(e.lichBlinkAtX, e.lichBlinkAtY, esc.x, esc.y - ESCORT_BODY_SIZE / 2, LICH_BLINK_RADIUS_PX))
          : (fxRect ? rectsOverlap(fxRect, playerArtRect(body)) : biteBodyOverlapsPlayer(eb, body));
        if (hitEsc) {
          const rn = redNightActive ? 2 : 1;
          const sc = (screamerBuffUntil > gameTime && e.type !== 'screamer') ? SCREAMER_BUFF_MULT : 1;
          escortBiteHits.push({ id: esc.id, dmg: e.damage * rn * sc, x: px, y: py });
        }
      }
      biteClears.push(e.id);                                      // 当たっても外しても台本は終わる
      biteResolved.push(e.id);                                    // ★中断ではない=噛み切った
    } else if (canStartBite(e, gameTime, Date.now()) && !(e.escortLostUntil !== undefined && gameTime < e.escortLostUntil)) {   // ★ノックバック中でも構え始められる(社長指示2026-09-17) / 狙っていた軍人が倒れた直後の1秒は新しい噛みを始めない(ESCORT_TARGETED §13b-1)
      // ★発火も判定と**同じ四角**で見る(v0.25.3904)。中心間の距離で見ていた旧実装は
      // 体の大きい敵ほど発火しなかった(ゾンビは触れても中心間34px>30px=一生噛めない)。
      const eb = enemyContactBox(e);
      const ecx = eb.x + eb.width / 2, ecy = eb.y + eb.height / 2;
      const reachTo = (tx: number, ty: number) => biteReachRect({ cx: ecx, cy: ecy, w: eb.width, h: eb.height }, tx, ty, spec.rangePx);
      const toPlayer = (): { dirX: number; dirY: number; escortId?: string } | null => {
        if (!isInBiteRect(reachTo(bcx, bcy), collPlayer)) return null;
        const dl = Math.max(0.001, Math.hypot(bcx - ecx, bcy - ecy));
        return { dirX: (bcx - ecx) / dl, dirY: (bcy - ecy) / dl };
      };
      // 軍人: 構え始めの範囲(同じ四角)に入っている軍人のうち、この敵が追っている軍人(targetEscortId)を優先、無ければ一番近い軍人。
      const toEscort = (): { dirX: number; dirY: number; escortId?: string } | null => {
        let pick: { id: string; x: number; y: number; d: number } | null = null;
        for (const esc of escortBiteTargets) {
          const c = escortCenter(esc);
          if (!isInBiteRect(reachTo(c.x, c.y), escortBodyRect(esc))) continue;
          const d = Math.hypot(c.x - ecx, c.y - ecy);
          if (esc.id === e.targetEscortId) { pick = { id: esc.id, x: c.x, y: c.y, d: -1 }; break; }
          if (!pick || d < pick.d) pick = { id: esc.id, x: c.x, y: c.y, d };
        }
        if (!pick) return null;
        const dl = Math.max(0.001, Math.hypot(pick.x - ecx, pick.y - ecy));
        return { dirX: (pick.x - ecx) / dl, dirY: (pick.y - ecy) / dl, escortId: pick.id };
      };
      // 軍人を追っている敵は軍人を先に、そうでなければプレイヤーを先に見る(どちらも届くなら追っている相手へ)。軍人が居ない時は従来と1bit同じ。
      const start = e.targetEscortId !== undefined ? (toEscort() ?? toPlayer()) : (toPlayer() ?? toEscort());
      if (start) biteStarts.push({ id: e.id, ...start });
    }
  }
  if (biteTgtLatches.length > 0) {
    const lm = new Map(biteTgtLatches.map(l => [l.id, l] as const));
    useGameStore.setState(st => ({ enemies: st.enemies.map(e => { const l = lm.get(e.id); return l ? { ...e, biteTgtX: l.x, biteTgtY: l.y, biteTgtAt: l.at } : e; }) }));
  }
  if (biteStarts.length > 0 || biteClears.length > 0) {
    useGameStore.setState(st => ({
      enemies: st.enemies.map(e => {
        const st0 = biteStarts.find(b2 => b2.id === e.id);
        if (st0) return {
          // ★踏み込みの向きを焼く(追尾しない=横へ避けられる)。起点は持たない(v0.25.3923)。
          // biteAimEscortId=この噛みが軍人へ向けて構えたか(溜めの間の向きの追尾が同じ相手を見る)。
          ...e, biteAt: gameTime, biteDirX: st0.dirX, biteDirY: st0.dirY, biteAimEscortId: st0.escortId,
        };
        if (biteClears.includes(e.id)) {
          // ★PACING_PUZZLE.md §16-7 穴2(訂正版・検収監査A-4): ここは**正常解決**(当たった/外れた)
          // の経路。`chaffMove` は**消さない・技後CDも書かない**(技はまだ続いている=硬直・後退・
          // ゾンビ2連の2発目)。消すのは**中断**(カウンター成立/クリ気絶/死亡/画面外リサイクル)の
          // 時だけ。技の終わり(後退の終わり)で `chaffMove` を消し技後CDを書くのは**状態機械の仕事**
          // (`chaffMoves.ts` の `endChaffMove`・§16-8b 5〜7=別バッチ)。
          // biteReadyAt(§12連鎖の封じ)は従来どおり「いま出している技」の spec で引く。
          const techSpec = biteSpecFor(e.type, e.chaffMove, e.aiPhase);
          // ★§16-H #H-5(硬直中は時計が止まる・設計で決めた定義): `biteReadyAt` は
          // 「**硬直のあとのCD**」とする。ここでは `biteRecoverUntil`(=本当に動けない硬直)と
          // `biteReadyAt`(=次の噛みを構え始められる時刻)が**同時に**書かれるので、
          // 硬直(b)を凍結に含めた以上、硬直ぶんを引いておかないと噛みの間隔が
          // recoverMs → recoverMs + BITE_RECOVER_STILL_MS へ勝手に延びる。
          // **合計(=recoverMs)を変えない**=意図の維持(社長裁定は要らない)。
          const stillMs = (e.chaffMove === undefined || e.chaffMove === 'lich-blink') && !isTrueBossType(e.type)
            ? BITE_RECOVER_STILL_MS : 0;
          return {
            ...e, biteAt: 0, biteAimEscortId: undefined, biteReadyAt: gameTime + Math.max(0, techSpec.recoverMs - stillMs),
            // ★噛みつき直後の本当の硬直(社長指摘2026-09-17)。**§12の噛みつき**と
            // **§16-C「転移噛み」(lich-blink)**だけ——§16-C以外の§16の技(chaffMove)は
            // 専用の硬直相(z-recover/s-recover/b-release)を既に持っており、二重に止めると
            // 技が終わらない(踏み込み・後退が終点に着けなくなる)。lich-blinkはB-5に丸ごと
            // 後隙を託す設計(専用の硬直相を持たない)なので、§12と同じ経路に乗せる(C-3-b10)。
            // ★整合監査(C-7): `recoverMs` は**技ごとに違う**(bat-grab 4000 / skel-bite 3500 /
            // zombie-double 2500 / 真ボス 1500 / lich-blinkはBITE_BY_TYPE.lichの3000を継承)。
            // 600ms を 350+250 に割る式が成り立つのは**§12の噛み・lich-blink・かつ非ボス**だけ。
            // 真ボスは `updateEnemies` の汎用移動を通らない(専用コントローラが座標を書く)ので、
            // 書いても読まれない=書かない。
            ...(stillMs > 0 ? { biteRecoverUntil: gameTime + stillMs } : {}),
            // ★リッチの転移(§16-B B-5): **硬直の後**に消え始める。噛んだ瞬間に飛ばさない
            // (飛ばすとリッチだけ一度も殴り返せない敵になる=硬直はプレイヤーの取り分)。
            // ★**噛み切った時だけ**(`biteResolved`)。中断(気絶/拘束/持ち上げ)では予約しない。
            // ★§16-C(C-3-b10): lich-blinkで噛み切った時も同じ後隙(B-5)を通す=条件を広げる。
            ...(e.type === 'lich' && (e.chaffMove === undefined || e.chaffMove === 'lich-blink')
              && biteResolved.includes(e.id)
              ? {
                  lichWarpAt: gameTime + BITE_RECOVER_STILL_MS,
                  // ★陣の置き場は**ここで焼く**。床に寝ている陣は、硬直中に殴られて体が滑っても
                  // 一緒に滑らない(品質監査A-7/A-9)。
                  lichWarpFromX: e.x + e.width / 2, lichWarpFromY: e.y + e.height,
                  lichWarpCancelAt: undefined, lichWarpCancelFrom: undefined,
                } : {}),
            // ★§16-C「転移噛み」(C-3-b11): 技を終える。CDは`biteReadyAt`(上で既に書いた)と
            // `chaffMoveCdUntil`の**両方**へ書く(`keepOff`(gameStore.ts)は`biteReadyAt`だけを
            // 見るため、片方だけだと転移後にリッチが帯で待たず即座に詰めてくる)。
            // `lichBlinkAtX/Y`/`lichBlinkFromX/Y`(予告円・見た目の基準点)は役目を終えたので消す。
            ...(e.chaffMove === 'lich-blink'
              ? {
                  chaffMove: undefined, chaffMoveAt: undefined, chaffBlinkAt: undefined, aiPhase: undefined, aiPhaseUntil: undefined,
                  chaffMoveCdUntil: gameTime + techSpec.recoverMs,
                  lichBlinkAtX: undefined, lichBlinkAtY: undefined,
                  lichBlinkFromX: undefined, lichBlinkFromY: undefined,
                }
              : {}),
          };
        }
        return e;
      }),
    }));
  }
  for (const h of biteHits) {
    const he = useGameStore.getState().enemies.find(x => x.id === h.id);
    if (!he) continue;
    // research/SHIELD_BLOCK.md §3(帯の行・起点=噛む敵の中心 h.x,h.y): その影に居れば盾が防ぐ(カウンター/被弾の分岐より前・何も起こさない)。
    if (shieldGuardsPlayerLine(h.x, h.y, he)) continue;
    // ★噛みつきは**紫=カウンター不可**(社長裁定2026-08-25「噛みつきはやはり紫にする」)。
    // 台帳が `counterable: false` なので、下の分岐は**今は通らない**——絵の点滅も紫(pixiScene)で、
    // 判定と色は**必ず一対**で切り替える(片方だけ変えると色の文法が破れる)。
    // 赤(カウンター可)へ戻す時は台帳の1行を true にすればここが生き返る:
    // 窓が開いていれば既存の突進パリィと**同じ1本**へ流す(Counter!表示・確定クリ反撃・
    // ノックバック・CDリファンドまで全部そこで解決済み)。その場合の成立条件は
    // **噛みの区間(最後の200ms)に振った時だけ**——溜めの間の"置き"では通らない。
    // 時計をまたがないよう「窓が開いてから何ms経ったか」で見る
    // (biteAt は gameTime 系 / カウンター窓は Date.now 系なので直接引き算しない)。
    // ★PACING_PUZZLE.md §16-7 穴2(検収監査A-1): 「いま出している技」の spec で counterable を引く。
    // ★`he.chaffMove` ではなく `h.chaffMove`(setStateより前に捕まえた持ち回りの値)を使う——
    // `he` は上の biteClears の setState 後に getState() で読み直した個体なので、正常解決した
    // 個体は既に `chaffMove` が読める(A-4の訂正で消さなくなったので今は実は読めるが、中断経路
    // (dashParriedEnemyPatch等)で既に別の個体が消している可能性もあり、判定の正本は常に
    // 「噛みが解決した瞬間の値」であるべき=持ち回った `h.chaffMove` を使う)。
    // §16の技(bat-grab/skel-bite/zombie-double)は counterable:true=赤カウンター可、§12は従来どおり false。
    const heSpec = biteSpecFor(he.type, h.chaffMove, h.aiPhase);
    const windowOpenedAgo = Date.now() - collPlayer.counterWindowStart;
    if (heSpec.counterable && counterActiveNow && windowOpenedAgo <= heSpec.biteMs) {
      dashParried.push(h.id);
      // ★検収監査A-1: counterable:true になるのは h.chaffMove が定義されている時だけなので、
      // ここでは必ず値が入っている(§12の噛みはcounterable:falseでこの分岐に来ない)。
      if (h.chaffMove !== undefined) biteChaffMoveById.set(h.id, h.chaffMove);
      continue;
    }
    // 無敵中(INVULN_MS=1000)は damagePlayer が弾く=群れで同時に噛まれても食らう量は増えない。
    // 演出も「実際に入った時だけ」出す(弾かれた時に赤フラッシュが出ると嘘になる)。
    const wasVulnerable = !useGameStore.getState().player.invulnerable;
    // ★被弾無敵は「敵ごと」(社長裁定2026-09-17): この敵のidを渡す=別の敵からは同じ秒でも食らう。
    const died = useGameStore.getState().damagePlayer(h.dmg, '噛みつき', h.x, h.y, undefined, undefined, undefined, h.id, h.id, undefined, // 末尾=被弾反撃の相手(噛んだ個体)
      h.chaffMove === 'bat-grab' ? { leverGuard: 'damageOnly' } : undefined); // 掴み=格闘のレバーガードは半減だけ(掴みは今どおり掛かる・research/BRAWLER.md §12-1c)
    if (wasVulnerable) {
      fx.playSfx('player-damage');
      fx.spawnFlash('rgba(239,68,68,0.22)', 200);
      fx.spawnBurst(bcx, bcy, '#ef4444', 5);
    }
    // ★bat の掴み(PACING_PUZZLE.md §16-1・社長裁定2026-09-16「つかみは文字通り...プレイヤーの
    // 時間を止めてダメージ」)。★拘束は「ダメージが実際に入った時だけ」掛ける(社長裁定2026-09-16
    // 「つかまれた直後から1秒無敵時間あるからいいんじゃない?」)。素直に「掴んだ→拘束」を別々に
    // 書くと、無敵で弾かれても拘束だけ掛かる=連続で掴まれる。`wasVulnerable`(=このダメージが
    // 実際に通った)の枝の中に置くことで、既存の1000msの被弾無敵がそのまま連続掴みを防ぐ
    // (爆風のノックバックが`!invulnerable`の枝の中にあるのと同じ作法)。
    if (wasVulnerable && !died && h.chaffMove === 'bat-grab' && !isBrawlerGuarding(useGameStore.getState().player, gameTime)) { // 格闘の構え中は掴みは掛からない(research/BRAWLER.md §3-2)
      useGameStore.setState(st => ({ player: { ...st.player, grabbedUntil: gameTime + BAT_GRAB_HOLD_MS } }));
    }
    if (died) fx.triggerPlayerDeath(bcx, bcy);
  }

  // 軍人への噛み(§12・§16の爪/叩き): プレイヤーと同じ式で当たった軍人へ。カウンターは無い。掴みの拘束はプレイヤーだけ(軍人はダメージと被弾の滑りのみ)。
  for (const h of escortBiteHits) useGameStore.getState().damageEscort(h.id, h.dmg, h.x, h.y, 'bite');

  playerEnemyCollisions.forEach(enemy => {
    // research/LAB_CRAWLER.md §4: ステージ2の変異塊の代理は攻撃を受ける窓口だけ(接触ダメージ0)。触れても何も起きない
    // (塞ぐのは塊の箱=プレイヤーの移動側・当てるのは叩きつけの爆風)。
    if (isLabCrawlerProxyType(enemy.type)) return;
    // 塊の叩き潰しの登場の生け贄が場面の最中(プレイヤーの横を走り抜けるだけ=当たらない・赤も出さない・LAB_CRAWLER §11)。
    if (enemy.labBait?.active) return;
    // research/MUTANT_HERO.md: 英雄は接触ダメージを持たない(damage 0)。ここを通すと0ダメージの被弾が
    // 毎フレーム入り続けていた(社長報告2026-10-04「重なって延々とダメージ受けちゃう」)。当たるのは技だけ。
    if (isMutantHero(enemy.type) || enemy.type === 'mutant-liberty' || enemy.type === 'mutant-astro' || enemy.type === 'mutant-wraith' || enemy.type === 'lake-lord') return; // 解放軍群の旗手・宇宙飛行群も接触ダメージ0(LIBERTY_HORDE §7・ASTRONAUT_HORDE §2c)
    // PACING_PUZZLE.md §14-4-8b(A-3): 神付きは1tickにつき1体。既に発火していたら、この関数呼び出し
    // (=このtick)の残りの接触解決を丸ごと打ち切る(forEachの実質break)。
    if (kamitsukiTriggeredThisTick) return;
    if (wireDashingNow) return;
    // トール(ステージ5裏ボス)専用の攻撃実行中(chase/return以外のbossState)は、通常の接触ダメージを
    // 適用しない=各攻撃(一閃/突き/払い/ジャンプ攻撃)自身の当たり判定/カウンター処理に委ねる
    // (社長指示: 一閃・突きは「もとの当たり判定ではなくライン上のみ」)。
    // ★v0.25.3818(社長裁定 §9-6「突進の走行中の体当たり」= **(B)「当てる」**)= **確定仕様**。突進の走り(thor-dash-move)を
    // **除外から外す**(=走行中に体が触れれば接触ダメージが入る。流用元のミゲルと同じ)。
    //   v0.25.3808 の「除外へ戻す」は**裁定が出るまでの暫定退避**であって結論ではなかったので、
    //   裁定でそのまま解除する。裁定の条件は「当てるなら**①走行中も赤 ②botSkill の帯脅威への登録**を
    //   同時に入れて1セット」:
    //     ① 走行中の赤=**走る道の細い線を走者が根元から食う**(research/TELEGRAPH_FIXES.md 1-0・
    //        `utils/dashTelegraph.dashTelegraphPhase`)。※v0.25.3818 の「体幅ぶんの赤い帯」(thorDashBodyBandTick)は
    //        v0.25.4475 で撤去済み(社長が却下した見せ方)。体の半幅ぶんは体そのものを危険の絵と読む。
    //     ② `botSkill.telegraphDodge` の `banded` に `'thor-dash-move'`
    // 上の3技(一閃/突き/払い)とジャンプは従来どおり除外=「もとの当たり判定ではなくライン上のみ」
    // (社長指示)を維持する。
    if (enemy.type === 'thor' && enemy.bossState && enemy.bossState !== 'chase' && enemy.bossState !== 'return'
      && enemy.bossState !== 'thor-dash-move') return;
    // ★§9-6b(社長裁定2026-08-30=推薦(a)): 走行中でも**カウンター窓が開いている間だけ**は接触を落とす。
    // 「カウンターが成立する1フレーム前に必ず1発もらう」(2箇所が別の時刻の座標を見ている順序依存)を
    // 消すのが目的。窓を開けていなければ従来どおり当たる=§9-6の裁定(当てる)は変えない。
    if (skipThorDashRunContactDamage(enemy.type, enemy.bossState, counterActiveNow)) return;
    // ジャンプ攻撃で敵が空中(aiPhase==='jump')の間はプレイヤーは被弾しない。
    // カウンター窓中ならカウンター成立=クリティカル反撃(ヘッドショット)を返す。
    // M51: ジャイアント新スクリプトの飛び掛かり滞空(g-jump-air)も同じ扱い(既存'jump'と同義)。
    // v0.25.3050(社長指示①): グレンの三連跳び(g-trijump-air)も空中族に追加——空中は被弾しない+
    // カウンターは今の跳びの着地円の中でだけ(単発の飛び掛かりg-jump-airと同じ扱い。監査v3049の発見(a))。
    // v0.25.3052(社長裁定「滑空の案はうで」): 滑空(g-glide-active)も空中族——通過中の体当たりは
    // research/GHOST_BOSS.md(決闘仕様): 幻影は**接触では削らない**(ENEMY_STATS.damage=0)。
    // damage=0 のまま下の damagePlayer へ落とすと i-frame が立たず(gameStore側は amount>0 でのみ
    // invulnerable を立てる)、重なった毎フレーム被弾SE+赤フラッシュ+赤バーストだけが鳴り続ける
    // (v0.25.3632・成果物監査 重大2)。接触は演出ごと素通りさせる(技のダメージは phantomTick 側)。
    if (isGuardianPhantom(enemy.type)) return;
    // ★死神本体は触れても痛くない(社長指示2026-11-08「死神触れるとダメージ は無くす」)。幻影と同じく接触は演出ごと素通り
    // (damage>0 のまま落とすと神付き(§14-4-8)の覆いと被弾が起きるため、ここで返す)。使者(hangedman)は今どおり痛い。
    if (isReaperFamily(enemy.type)) return;
    // ★ウリの炎輪(2026-11-30): 後退と周回の間は本体に当たり判定が無い(位置取りだけ・痛いのは置かれた炎)。
    if (isUriFireRingNoContactState(enemy.type, enemy.bossState)) return;
    // 被弾しない(ダメージ=赤い帯のカプセル爆発+終点二撃目のみ)。カウンターは赤い帯の中でだけ。
    if (enemy.aiPhase === 'jump' || enemy.aiPhase === 'g-jump-air' || enemy.aiPhase === 'g-trijump-air'
      || (enemy.type === 'giantbat' && enemy.aiPhase === 'g-glide-active')
      // 偶像の大ジャンプの空中(社長指示2026-10-20): ただの移動=着地も含めて判定なし。宙にいる体は地上の相手に触れない。
      || (enemy.type === 'idol' && enemy.bossState === 'idol-leap')
      // research/TELEGRAPH_FIXES.md N02(社長裁定 2026-11-22「空中では当たらない」=ほかの跳びと揃える):
      // ラフィの跳びかかりの滞空(jump-attack)と鋏の飛び掛かりの滞空(leap-air)。当たるのは着地円だけ。
      // ★'jump-attack' はトールとも共有の州名なので**型で絞る**(トールは上の早期 return で先に抜けるが、条件は型で書く)。
      || (enemy.type === 'rafi' && enemy.bossState === 'jump-attack')
      || (enemy.type === 'rafi' && enemy.bossState === 'flank-hop') // 挟み斬りの宙(跳びかかりと同じ扱い)
      || (enemy.type === 'bounty-balance' && enemy.bossState === 'leap-air')) {
      // ★カウンター憲法(v0.25.3947): 空中は「被弾しない」と宣言している=接触の攻撃判定ゼロ。
      // よって空中の接触パリィ(旧: 素のjump=どこでも/着地円・帯の中なら成立=v2601/v3050/v3052の裁定)は
      // 憲法違反として除去した(過去の裁定は事実として上書き)。ジャンプ・滑空への対処は
      // **回避+着地/帯の爆風パリィ**(pumpkinBlasts経由=判定の瞬間・従来どおり)が残る。
      return;
    }
    // 突進(charge)/ジャンプの着地硬直(recover)/溜め(crouch)も、カウンター窓中は弾く。
    // パンプキンは空中で重なる窓が一瞬→着地直後は recover で「その場硬直(痺れ)」になり拾えなかったため、
    // recover/crouch も対象にして広い猶予で確実にノックバック+クリ反撃する。
    // M51(受け入れ条件5=W4「中断は気絶/盾ブロック/障害物の既存3経路のみ」): ジャイアント新スクリプトの
    // 溜め(windup)ステートはここに含めない=予告を出したら必ず実行させる。実行中(g-dash-charge/
    // g-sweep-active)と硬直(g-*-recover=既にHITは終わっている)だけを対象にする(g-jump-airは
    // 直上のifで既に処理済み=ここへは到達しない)。
    const giantParryablePhase = enemy.type === 'giantbat' && enemy.aiPhase !== undefined &&
      GIANT_PARRYABLE_PHASES.includes(enemy.aiPhase); // v0.25.2480: リストを守護霊経路と共有
    // ★カウンター憲法(v0.25.3947): recover/crouch は接触ダメージが無い(isBiteSubject=true)=判定ゼロの
    // 面成立だったため除去。残るのは charge(貫通表の体当たり技=接触ダメージが生きている)のみ。
    if ((enemy.aiPhase === 'charge' || giantParryablePhase) && counterActiveNow) {
      dashParried.push(enemy.id);
      return;
    }
    // 気絶中(フィニッシュ受付)の敵に触れても被弾しない。
    // ★カウンター憲法(v0.25.3947): 気絶中のパリィは「棒立ち=攻撃判定ゼロ」への成立だったため除去
    // (ボス側3コントローラの掟「止まっている相手にカウンターは成立しない」と同じ側へ統一)。
    if (enemy.stunUntil !== undefined && gameTime < enemy.stunUntil) {
      return;
    }
    // v0.25.2946(社長裁定「体勢値は削ってあげたら?」): 裏ボス系(裏4体/天使6体/idol=体幹持ち)の
    // **追跡中の体当たり**は、カウンター窓中なら「受け流し」= 無傷+体幹を'heavy'(最大値の0.10)削る。
    // フルカウンター報酬(5倍クリ反撃・攻撃技への成立扱い)は付けない=攻撃ではなく防御の動詞。
    // 削り続ければ体幹ブレイク(紫)で完全に「止まる」= 社長報告「カウンターしても止まらないので食らう」への答え。
    // 連発防止: 被弾と同じi-frame作法(無敵中は成立しない+成立時に無敵を開く)=最短INVULN_MS間隔。
    // W7(溜め/硬直/突進中の体当てカウンター=フル報酬)には触れない(あちらはbossState側の経路)。
    // v0.25.2956(社長報告「ミーミルの体当たりが止まらない。一瞬も止まらない。はじかれもしてない」):
    // 旧条件の連発防止=「プレイヤー無敵中は不成立」は、巨体と重なり続ける状況で受け流しを事実上
    // 不能にしていた——接触被弾のi-frame(700ms)の中にカウンター窓(400ms)が必ず収まるため、
    // **反応でカウンターしても常に無敵中=不成立**(先読みで当てる以外に道がない)。
    // 連発防止はボス側の拘束(rootUntil=900ms)基準へ付け替える: 拘束中の再受け流しだけを禁じ、
    // 被弾直後(無敵中)のカウンターでも受け流しが立つようにする。体幹削りの頻度上限は
    // 旧i-frame基準(700ms)→root基準(900ms)でむしろ厳しくなる=インフレしない。
    const bossParryRooted = enemy.rootUntil !== undefined && gameTime < enemy.rootUntil;
    // ★v0.25.3785(検収監査 重大A): **トールの突進の走り(thor-dash-move)だけは受け流しへ落とさない**。
    // v0.25.3784 で上の除外から thor-dash-move を外した(=接触ダメージをミゲルに揃えた)結果、
    // 同じ forEach の下流にあるこの「ボス接触受け流し」へも突進が流れ込むようになった
    // (isHiddenBoss は 'thor' を含む)。受け流しは rootUntil=900ms を立て、それを useGameLoop の
    // frozen が拾って bossState='chase' にするため、**突進のカウンター(Counter!演出/クリ反撃/
    // counter-leap/弾き返し/専用CD)が丸ごと出ない**。しかも競合順序が固定で不利:
    // ボスtickは**フレーム頭の座標**で重なりを見て、その後に座標を進める/この関数は**進めた後の
    // 座標**で見る ⇒「突進が到達したフレーム」は必ずこちらが先に取る。
    // よって走行中は**接触ダメージだけを通し**、カウンターの解決はトール側(useGameLoop の
    // 共通カウンターブロック=counterReach の宣言表 'hidden:thor-dash-move')の1本に残す。
    // ※v0.25.3808(中7)で上のトール除外へ `thor-dash-move` を戻していた間だけ、この行は
    //   到達不能だった。**★v0.25.3818 の裁定(§9-6「突進の走行中の体当たり」=(B)「当てる」)で除外を外したので、
    //   ここは再び毎フレーム走る現役の分岐に戻っている**(=この除外を消すと、カウンターが
    //   丸ごと消える上記の実バグがそのまま復活する)。
    // ★v0.25.3809(検収監査8巡目 重大4): その「残置する」を守るテストが**1本も無かった**
    //   (宣言ごと削除しても全緑=次のデッドコード掃除で必ず消える導火線)。述語を純関数
    //   `shouldSkipBossContactParry` へ出し、`'thor-dash-move'` で true を**値でアサート**する
    //   ことで、到達可能かどうかと無関係に生き続ける形にした。**挙動は1bitも変えていない。**
    const thorDashRunNow = shouldSkipBossContactParry(enemy.type, enemy.bossState);
    // ★カウンター憲法(v0.25.3947): 受け流しは**接触ダメージが生きている瞬間**(体をぶつけに行く技の
    // 最中=isBiteSubjectがfalse)だけ。平時の追跡中の接触は攻撃判定ゼロ=成立しない
    // (v2946裁定「追跡中の体当たりは受け流し」は本憲法が上書き。isHiddenBossは裏4+天使6+idol+phillの12体)。
    // ★社長報告2026-08-26「鋏変異のジャンプ攻撃がどうしてもカウンターできない」(v0.25.3949):
    // 賞金首も体当たり技の最中(leap-air等=接触判定が生きている)は受け流しの対象へ。
    // 憲法改定で溜め中の着地円成立が消えた後、鋏の飛び掛かりは「飛んでくる体に触れて窓を閉じられ、
    // 着地爆風のパリィも間に合わない」構造になっていた。飛行中の接触を受け流し(無傷+体幹削り+拘束)へ。
    // bm-charge(突進)は bountyTick 側にフル報酬のカウンターがある=受け流しに先取りさせない
    // (shouldSkipBossContactParry・トール突進v3785と同型)。
    if (BOSS_CONTACT_PARRY_ENABLED && counterActiveNow && !bossParryRooted && !thorDashRunNow
      && (isHiddenBoss(enemy.type) || isBountyType(enemy.type))
      && !isBiteSubject(enemy, isBiteExemptType, gameTime)) {
      // v0.25.2954(社長指示「体当たりカウンターしたら少しノックバックしてから硬直にして」):
      // 押す向き=プレイヤー→ボス(離れる方向)。ゼロ距離の退避は上向き。
      const pdx = (enemy.x + enemy.width / 2) - (collPlayer.x + collPlayer.width / 2);
      const pdy = (enemy.y + enemy.height / 2) - (collPlayer.y + collPlayer.height / 2);
      const plen = Math.hypot(pdx, pdy);
      bossContactParries.push(plen > 0.001
        ? { id: enemy.id, ux: pdx / plen, uy: pdy / plen }
        : { id: enemy.id, ux: 0, uy: -1 });
      return;
    }
    // ★噛みつき(§12)の対象になった敵は、**触れてもダメージを与えない**。
    // 攻撃は上の噛みつき台本(30px圏で構える→500ms→予告した点で判定)へ一本化された。
    // ボス・技の最中(aiPhase)はここを通らない=従来どおり触れたら痛い(接触ダメージ0の敵は下の「0の接触は当たりにしない」で止まる)。
    if (isBiteSubject(enemy, isBiteExemptType, gameTime)) return;
    // ★踏み込み中は接触ダメージを通さない(社長指示2026-08-25)。ここは**体当たり(接触)の唯一の
    // 合流点**なので、この1行で「接触だけ無敵」が成立する——技・弾・予告は別経路なので影響しない。
    if (lungeContactImmune) return;
    const rnMelee = redNightActive ? 2 : 1;
    // 叫喚型の強化窓中は通常敵(ボス/screamer以外)の接触ダメージも×SCREAMER_BUFF_MULT。
    const scMelee = (screamerBuffUntil > gameTime && enemy.type !== 'screamer' && !isBossType(enemy.type)) ? SCREAMER_BUFF_MULT : 1;
    // ★接触ダメージ0の接触は「当たり」にしない(社長報告2026-11-12「プラントがダメージ演出が延々と出てくる 画面赤くなる」)。
    // damagePlayer(0) は被弾無敵を張らない(invulnerable=amount>0)ので、下の damageWasApplied が毎フレーム真になり、
    // 被弾音・赤いフラッシュ・赤い粒・前のめりが重なっている間ずっと出ていた(英雄で踏んだのと同じ形)。
    // 型ごとに足さず、この合流点で一般に止める(上のカウンター/受け流しの分岐は通過済み=影響しない)。
    const contactDamage = enemy.damage * rnMelee * scMelee;
    if (!(contactDamage > 0)) return;
    const damageWasApplied = !collPlayer.invulnerable;
    // PACING_PUZZLE.md §14-4-8/8b(神付き・A-1〜A-6): 死神本体(isTerminalReaper)/使者(isHangedman)の
    // 「このtickでダメージが適用される接触」(damageWasApplied=true=i-frame中ではない)を、即時ダメージ+
    // 前かがみ変形(lastContactAttackAt)ではなく、時間停止(hitstop)+覆いかぶさりの予約に差し替える。
    // ヘッドレス(NOOP fx・A-4)・`?rp2kami=0`は素通り=下の即時経路がそのまま走る(現行挙動そのまま)。
    // ★確認検収4巡目(A-1): `collPlayer.health > 0` を追加(v0.25.4013の`wasAliveBeforeContact`と同じ
    // 思想)。無いとHP0の死亡演出中もdamagePlayerがi-frameを張り直すため接触が1000msごとに再登録され、
    // 死亡ズームの最中に600msの停止+紫の影がもう一度入っていた。
    // ★確認検収(A-1r): `collPlayer` はforEach手前のスナップショット(collState.player)なので、
    // 同tickで先行する敵の接触により既にHP0になっていても、このforEachが回っている間は古い正のhealthを
    // 読み続けてしまう(死神/使者が2体同フレームで接触すると後続が素通りする実測穴)。
    // wasAliveBeforeContact(1192行)と同じ流儀で、判定の瞬間にstoreを読み直す。
    if (KAMITSUKI_ENABLED && damageWasApplied && !isHeadlessFx
      && useGameStore.getState().player.health > 0
      && (isTerminalReaper(enemy) || isHangedman(enemy.type))) {
      kamitsukiTriggeredThisTick = true; // A-3: 1tickにつき1体
      const kNow = Date.now();
      useGameStore.setState({
        kamitsukiFx: {
          enemyId: enemy.id,
          ex: enemy.x + enemy.width / 2, ey: enemy.y + enemy.height / 2,
          ew: enemy.width, eh: enemy.height,
          px: collPlayer.x + collPlayer.width / 2, py: collPlayer.y + collPlayer.height / 2,
          startAt: kNow, durationMs: REAPER2_CONFIG.kamitsukiMs,
          damage: contactDamage,
          isHangedman: isHangedman(enemy.type),
          deathLabel: enemyDeathLabel(enemy.type),
          moveKey: contactDamageMoveKey(enemy),
          // ★確認検収(A-2r): 締切型フィールドのシフト可否をresolveKamitsukiFxで判定するための
          // 発火時点(=停止直前)スナップショット。collPlayerはこのforEach手前で読んだ最新state。
          counterCooldownEndAtStart: collPlayer.counterCooldownEnd,
        },
        hitstopUntil: kNow + REAPER2_CONFIG.kamitsukiMs,
      });
      return; // A-1: lastContactAttackAtを打刻しない(前かがみ排除)。ダメージ・被弾FXは解決時まで出さない。
    }
    // G4a(§2.9・記録専用): 体当たりそのものが技のダメージであるフェーズ(g-dash-charge/g-quad-charge)
    // だけ技キーを付ける(純関数contactDamageMoveKey)。それ以外の接触は従来どおりタグ無し。
    // ※g-glide-activeはv0.25.3052(案う)で空中族へ移動=ここへは到達しない(タグ表は記録専用なので残置)。
    // ★確認検収3巡目(A)・v0.25.4013: 「生存→死亡の遷移」検知。致死後もhealth=0のまま接触が続くと
    // damagePlayerは毎回died=trueを返すため、i-frame明け(約1秒)ごとにKILL!+最大ズームが再発火して
    // 死亡ズームを2回潰していた。演出は遷移の1回だけ撃つ(同フレーム複数接触の二重発火もこれで塞がる)。
    const wasAliveBeforeContact = useGameStore.getState().player.health > 0;
    // ★被弾無敵は「敵ごと」(社長裁定2026-09-17)。
    const playerDied = useGameStore.getState().damagePlayer(contactDamage, enemyDeathLabel(enemy.type), enemy.x + enemy.width / 2, enemy.y + enemy.height / 2, undefined, undefined, contactDamageMoveKey(enemy), enemy.id, enemy.id); // 末尾=被弾反撃の相手(体当たりした個体)
    if (damageWasApplied) {
      fx.playSfx('player-damage');
      fx.spawnFlash('rgba(239,68,68,0.22)', 200);
      fx.spawnBurst(
        collPlayer.x + collPlayer.width / 2,
        collPlayer.y + collPlayer.height / 2,
        '#ef4444',
        6
      );
      // V1(3): 前のめり変形の打刻(既存の被弾SE/赤フラッシュと同じ「ダメージが入った」条件に揃える)。
      contactLunges.push({
        id: enemy.id,
        ang: Math.atan2(
          (collPlayer.y + collPlayer.height / 2) - (enemy.y + enemy.height / 2),
          (collPlayer.x + collPlayer.width / 2) - (enemy.x + enemy.width / 2),
        ),
      });
    }
    if (playerDied && wasAliveBeforeContact) {
      const dx = collPlayer.x + collPlayer.width / 2;
      const dy = collPlayer.y + collPlayer.height / 2;
      if (isHangedman(enemy.type)) {
        // ★神付き(§14-4-8)がヘッドレス/`?rp2kami=0`で無効な時だけ通る即時経路(上のKAMITSUKI
        // 分岐でreturn済みのため通常はここへ来ない)。演出は resolveKamitsukiFx と同じ1本を共有。
        hangedmanKillPresentation(fx, dx, dy);
      } else {
        fx.triggerPlayerDeath(dx, dy);
      }
    }
  });
  // v0.25.2946: 受け流しの反映=体幹削り+プレイヤーi-frame+軽い成立FX(重い演出は使わない=負荷方針)。
  if (bossContactParries.length > 0) {
    const parryNow = Date.now();
    // ★居合一閃(research/KATANA_TSUBAME.md §5-5 の 3「裏ボス/賞金首の体当たりの受け流し」): 刀の居合の構えの窓なら一番近い主へ居合一閃。
    // その1体は押し返さない(体勢の削り・拘束は残す)。
    const iaiContactId = (() => {
      const cands = bossContactParries.map(c => useGameStore.getState().enemies.find(en => en.id === c.id)).filter((en): en is Enemy => !!en);
      const pc = useGameStore.getState().player;
      const pick = pickIaiSubject(cands, { x: pc.x + pc.width / 2, y: pc.y + pc.height / 2 });
      return pick && useGameStore.getState().tryKatanaIaiCounter(pick.id) ? pick.id : null;
    })();
    const contactParryBroke: { x: number; y: number }[] = [];
    useGameStore.setState(st => ({
      enemies: st.enemies.map(e => {
        const parry = bossContactParries.find(c => c.id === e.id);
        if (!parry) return e;
        // ★体勢(research/dps-sim/POSTURE_SPEC.md §2): 体当たりの受け流し=その技の重み×5%(格闘の構えの窓なら普通0.5/ジャスト1)。e は中断前。
        const bump = applyBossPostureDamage(e, counterChipFor(e, { kind: 'parry', mult: playerCounterGuardMult(st.player, st.gameTime) }), gameTime);
        if (bump?.triggered) contactParryBroke.push(breakPointOf(e));
        // 体幹削り+拘束900ms(v0.25.2949)。vx/vyも止める(トラップのroot付与と同じ作法)。
        // v0.25.2954: 拘束の前に**少しノックバック**(社長指示)。近接カウンターの押し(KNOCKBACK_SPEED
        // 133px/s・280ms減衰)と同じ量。isHiddenBoss はupdateEnemiesのノックバック適用が
        // knockbackShoveUntil(押し道具ガード)を要求するので同期限で開ける。位置スライドは
        // updateEnemies側・拘束(rootUntil)は3コントローラ側=同時に効いて「押されてから固まる」になる。
        return {
          ...e, ...(bump?.patch ?? {}),
          rootUntil: gameTime + BOSS_CONTACT_PARRY_ROOT_MS, vx: 0, vy: 0,
          ...(e.id === iaiContactId ? {} : {
            knockbackVx: parry.ux * KNOCKBACK_SPEED, knockbackVy: parry.uy * KNOCKBACK_SPEED,
            knockbackUntil: parryNow + KNOCKBACK_DURATION,
            knockbackShoveUntil: parryNow + KNOCKBACK_DURATION,
          }),
        };
      }),
      player: { ...st.player, invulnerable: true, invulnerableTime: parryNow, ...abilityInvulnPatch(st.player, parryNow, INVULN_MS) }, // 技の無敵(被弾の無敵と同じ INVULN_MS)=sourceId 付きの攻撃も受けない
    }));
    announcePostureBreaks(contactParryBroke);
    const pp = useGameStore.getState().player;
    const ppx = pp.x + pp.width / 2, ppy = pp.y + pp.height / 2;
    // ★格闘の構えの窓の中は通常カウンターの演出(青・スロー・全停止・音)を出さず、白金の受けだけ出す(research/BRAWLER.md §8-5)。効果は残す。
    if (!brawlerGuardCounterFx(ppx, ppy, bossContactParries.map(c => ({ id: c.id })))) { // 弾いた相手の区分で成立の効果が決まる(§12-3d)
      fx.playSfx('counter');
      fx.spawnRing(ppx, ppy, 10, 60, 'rgba(56,189,248,0.85)', 3, 260);
      fx.spawnBurst(ppx, ppy, '#38bdf8', 8);
    }
  }
  // V1(3): 打刻の反映(視覚専用フィールドのみ更新・判定/ダメージ/移動は1bitも変えない)。
  // i-frameで接触ダメージは高々1回/無敵窓なので、このsetStateはダメージが入ったtickにしか走らない。
  if (contactLunges.length > 0) {
    const lungeAt = Date.now(); // レンダラの時計(lastHitと同じDate.now基準)
    useGameStore.setState(st => ({
      enemies: st.enemies.map(e => {
        const l = contactLunges.find(c => c.id === e.id);
        return l ? { ...e, lastContactAttackAt: lungeAt, lastContactAttackDir: l.ang } : e;
      }),
    }));
  }
  if (dashParried.length > 0) {
    // ★体勢(research/dps-sim/POSTURE_SPEC.md §6 A4): 中断パッチより前に、弾いた技(突進・噛み)のキーを捕まえておく。
    const dashPostureKeys = new Map(dashParried.map(id => {
      const e0 = useGameStore.getState().enemies.find(en => en.id === id);
      return [id, e0 ? counterMoveKeyOf(e0) : null] as const;
    }));
    const dashPostureDone = new Set<string>(); // 同じ敵が2回並んでも削りは1回
    // BOT_AND_GHOST.md G1(計測専用・挙動不変): カウンター成立をplayerTraitsへ通知する。v0.25.5043: 相手IDを渡す。
    for (const id of new Set(dashParried)) notifyCounterHit(id);
    notifyMoveCounter(); // G4a(§2.9・記録専用): カウンター成立(③突進パリィ)を技への反応表へも通知

    const pnow = Date.now();
    const ppx = collPlayer.x + collPlayer.width / 2, ppy = collPlayer.y + collPlayer.height / 2;
    // ★居合一閃(research/KATANA_TSUBAME.md §5-5): 刀の居合の構えの窓なら、弾いた主(突進の体当たり・赤い噛み)のうち一番近い1体へ居合一閃。
    // その1体は弾き返さず(技の中断だけ)、反撃のダメージも出さない(体勢・会心の数えは量0で残す)。残りは今のまま。
    const iaiDashId = (() => {
      const cands = [...new Set(dashParried)].map(id => useGameStore.getState().enemies.find(en => en.id === id)).filter((en): en is Enemy => !!en);
      const pick = pickIaiSubject(cands, { x: ppx, y: ppy });
      return pick && useGameStore.getState().tryKatanaIaiCounter(pick.id) ? pick.id : null;
    })();
    // 通常カウンターと同じ演出: 「Counter!」表示＋カウンターSE＋ヒットインパクト＋コンボ。
    fx.addMeleeFinishCombo(1);
    // ★格闘の構えの窓の中は通常カウンターの演出(青・スロー・全停止・音)を出さず、白金の受けだけ出す(research/BRAWLER.md §8-5)。効果は残す。
    if (!brawlerGuardCounterFx(ppx, ppy, dashParried.map(id => ({ id })))) { // 弾いた相手の区分で成立の効果が決まる(雑魚の突進・噛み=潰し/雑魚より上=自分がノックバック・§12-3d)
      fx.playSfx('counter');
      fx.spawnGlow(ppx, ppy, GLOW_R_L, 'rgba(56,189,248,', 360);
      fx.triggerHitImpact(COUNTER_HITSTOP_MS, COUNTER_SHAKE_MS, 0 /* 揺れは damageEnemy(counter)→registerImpact・v0.25.4286 */, COUNTER_ZOOM_MAG);
      fx.markMeleeSwingFx(); // §5.22-追補(社長決定v0.25.1536): カウンターにも近接スイングを出す
      fx.spawnRing(ppx, ppy, 14, 135, 'rgba(56,189,248,0.9)', 3, 360);
      fx.spawnBurst(ppx, ppy, '#38bdf8', 14);
      fx.spawnCallout(ppx, ppy - 12, 'Counter!', '#e0f2ff', { bg: 0x2563eb, holdMs: MELEE_FINISH_SLOW_HOLD_MS, duration: MELEE_FINISH_SLOW_MS });
      noteCounterCam(ppx, ppy); // 画角の演出の合図(TRUE_CAMERA.md §9-3c・`?camfx` 無しは何もしない)
      {
        const de = useGameStore.getState().enemies.find(e => e.id === dashParried[0]);
        const cl = de ? counterClashPoint(ppx, ppy, de.x + de.width / 2, de.y + de.height / 2) : { x: ppx, y: ppy };
        useGameStore.getState().spawnCounterShatter(cl.x, cl.y); // カウンターした地点(弾いた敵の方へ)
    }
    }
    useGameStore.setState(st => ({
      // 弾いた直後は突進してきた敵が重なっているので、短い無敵で次フレームの接触被弾を防ぐ。
      // カウンターマスター: 待ち時間の前倒しは setState の直後の applyCounterMasterRefund(未所持は無変換)。
      player: {
        ...st.player, invulnerable: true, invulnerableTime: pnow, lastCounterSuccessTime: pnow,
        ...abilityInvulnPatch(st.player, pnow, INVULN_MS), // 技の無敵(カウンター成立の1秒=INVULN_MS で外れる被弾の無敵と同じ長さ)=sourceId 付きの攻撃(噛みつき・掴み)も受けない
        // 覚醒(Lv3・v0.25.3303): 成立後3秒間 全攻撃+30%(成立7箇所共通のパッチ)。
        ...counterMasterAwakenBuffPatch(st.player, st.gameTime),
      },
      // v0.25.2480: 中断+ノックバック変換を dashParriedEnemyPatch へ切り出し(守護霊経路と共有・挙動同一)。
      enemies: st.enemies.map(e => !dashParried.includes(e.id) ? e
        : e.id === iaiDashId ? { ...e, ...counterInterruptPatch(e, st.gameTime, biteChaffMoveById.get(e.id)), vx: 0, vy: 0 } // 居合一閃: 中断だけ(弾き返さない)
          : dashParriedEnemyPatch(e, ppx, ppy, pnow, st.gameTime, biteChaffMoveById.get(e.id))),
    }));
    applyCounterMasterRefund(pnow); // カウンターマスター: 近接・サブウェポン・リロードの残りを前倒し(未所持は何もしない)
    // クリティカル反撃(ヘッドショット): aiPhase を解除済みなのでダメージが通る(ジャンプ中無敵を回避)。
    // 威力は装備中の銃ダメージ基準 × クリ倍率(通常×1.5 / ボス×5)× スキル/装備補正。
    const counterBase = getActiveGun(collPlayer)?.damage ?? 12;
    const counterMk = counterMasteryKeyOf(collPlayer); // 熟練度: カウンターの反撃=装備している近接の手段(格闘=brawler/それ以外=装備している近接武器)
    let counterKill = false;
    for (const eid of dashParried) {
      const e = useGameStore.getState().enemies.find(en => en.id === eid);
      if (!e) continue;
      const boss = isBossType(e.type);
      const dmg = eid === iaiDashId ? 0 : counterReplyDamage(counterBase, collPlayer, boss ? BOSS_CRIT_DAMAGE_MULT : CRIT_DAMAGE_MULT) * masteryMultOf(collPlayer, counterMk);
      const ex = e.x + e.width / 2, ey = e.y + e.height / 2;
      // CRIT-UNIFY §9.3(社長裁定F): 突進/気絶パリィの反撃も確定クリ。ボスは①の効果(半減+CD2倍+
      // 紫蓄積)がdamageEnemy側で中央適用される。通常敵は現行クリ規則どおり5秒スタン(ノックバックと併存)。
      const dashSpec: DamagePostureSpec = dashPostureDone.has(eid) ? { skip: true } : { moveKey: dashPostureKeys.get(eid) ?? null };
      dashPostureDone.add(eid);
      const dashParryKilled = withMastery(counterMk, () => useGameStore.getState().damageEnemy(eid, dmg, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, dashSpec));
      recordCritHit('guaranteed', boss); // §7-11c(4): カウンター反撃(確定クリ)
      if (dashParryKilled) rewardCounterKill(fx, e);
      counterKill = dashParryKilled || counterKill;
      if (!dashParryKilled && !boss) {
        const stunMs = STUN_DURATION_MS * (collPlayer.stunDurationMult ?? 1) * brawlerJustStunMult(Date.now()); // ジャスト構えなら2倍(§12-2)
        useGameStore.getState().stunEnemy(eid, useGameStore.getState().gameTime + stunMs);
      }
      if (dmg > 0) fx.spawnDamageNumber(ex, e.y, dmg, true, { enemyId: eid }); // 金色クリ表示。名指し=空中の倍率も数字へ(案A)。居合一閃の主は数字を出さない(当たりは居合一閃の側)
      fx.spawnRing(ex, ey, 8, 46, 'rgba(253,224,71,0.95)', 3, 300);
      fx.spawnBurst(ex, ey, '#fde047', 10);
      fx.spawnGlow(ex, ey, 34, 'rgba(253,224,71,', 240);
    }
    fx.playSfx('headshot'); // ヘッドショット反撃音(Counter SE と重ねる)
    void counterKill;
  }
};
