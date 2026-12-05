// research/GHOST_BOSS.md v6(守護霊ボス「幻影」v2「守護霊ミラー」): 頭脳+攻撃のコントローラ。
//
// ## 何をするファイルか
// 社長ゴール(言葉のまま):「めちゃくちゃ弱いなー。やはりプレイヤーと条件を一緒にしないと」
// 「全てプレイヤーと同条件。じゃないと意味がないので。最終的にオンライン対戦を意識してください。」
// 裁定(v5):「そもそも紫ゲージ無くす。予告無し。全て同じ。」
//
// ## 形(v6でこの形に確定)
//  - **頭脳**: 既存 `decideGhost`(ghostDriver)を「対プレイヤー」アダプタで流用する(自前ステアを
//    書かない)。preferredDist・counterChance・reactionMs・移動リズムが台帳のまま生きる。
//  - **近接**: **即発ミラー**。予告(windup)も硬直(recover)も無い=プレイヤーのタップ近接と同条件。
//    発火は**自前の周期タイマー**で、周期は `GHOST_COUNTER_MELEE_PERIOD_MS`(=プレイヤーの
//    COUNTER_WINDOW+COUNTER_COOLDOWN)を import して流用する(数字を写経しない)。
//  - **銃**: 守護霊(ghost-ally)の霊体武器ループと同じ部品(createWeapon / effectiveFireCooldown /
//    begin・finishWeaponReload(リザーブ∞)/ zoomedGunRange)で、**台帳武器の実性能**を撃つ。
//  - **被弾**: `phantomGate`(gameStore側)が無敵とパリィを裁く。ここはパリィ成立の**合図を消費**して
//    即反撃を1回割り込ませるだけ(二重書き手を作らない)。
//  - **止まらない**: 通常被弾のノックバック・固めでは技も移動も止まらない(プレイヤーと同条件)。
//    押し道具(鞭・シールドバッシュ)の shove 窓だけは自分で座標を上書きしない=押される。
//
// ## 掟(CLAUDE.md)
//  - 移動は必ず ①障害物衝突(resolveBountyMove) → ②`clampRectToPlayableArea` の順で通す。
//  - **時計の混在**(ENGINEERING_NOTES.md): 周期タイマー・gp*打刻は `gameTime`、
//    `knockbackShoveUntil` / `liftUntil` / decideGhost の内部CD・リロードは `Date.now()`。
//    **混ぜて比較しない**。このファイルは両方を引数で受け取り、それぞれの世界の中だけで比較する。
//  - 慣性: 振りの絵(踏み込み→戻り)は描画側(pixiScene)がイーズで出す。判定は即発の1回。
import { noteCounterCam } from './camLensLink'; // 画角の演出(research/TRUE_CAMERA.md §9)
import { brawlerHeldNow, brawlerHoldRemainMs } from './brawlerCombo'; // 格闘の食らいの固まり(ボス級も・research/BRAWLER.md §11-1)
import { withMastery } from './masteryRun';
import { counterClashPoint } from './counterClash';
import type { Enemy, EnemyType, Player, Projectile, SubWeaponKey, Weapon, EnemyClockStash } from '../types/game';
// ★§16-H: 硬直中は行動の時計を止める(述語と預かりの仕組みは全敵で1本を共有する)。
import { isEnemyFrozenForClocks, tickModuleClockFreeze } from './enemyClocks';
import {
  isCounterActive, // ★カウンター成立の唯一の判定(v0.25.3926・刃が出ている間だけ)
  useGameStore, resolveBountyMove, CRIT_DAMAGE_MULT,
  COUNTER_HITSTOP_MS, COUNTER_SHAKE_MS, COUNTER_SHAKE_MAG, COUNTER_ZOOM_MAG,
  MELEE_FINISH_SLOW_MS, MELEE_FINISH_SLOW_HOLD_MS,
  // ★research/SAME_ARENA.md O-2: 幻影の攻撃力を**プレイヤーと同じ純関数**で評価する
  // (式を複製しない=「写すな、共通化しろ」)。主語だけ幻影の疑似Playerに差し替える。
  combatActorPlayer, skillCritMult, skillOutgoingDamageMult,
  playerMoveStatMult, PLAYER_BASE_SPEED, // 幻影の足の速さ=記録の装備・スキル(phantomMoveSpeed・2026-11-10)
  // ★SAME_ARENA.md §7(前隙・社長裁定2026-08-24)
  MELEE_WINDUP_MS,                              // 近接の前隙(プレイヤーと同じ1本を読む)
  KNOCKBACK_SPEED, KNOCKBACK_DURATION,          // カウンターされた側のノックバック=**敵と同じ量**(社長指示)
  meleeLungePx, MELEE_LUNGE_MS, knockbackSpeedFor, // ★踏み込み(プレイヤーと同じ関数=武器別も揃う)
  meleeReachOf, // research/LUNGE_DODGE.md §4(b): プレイヤーの近接の届く距離(武器別・ハンティングの伸びを含む)
  counterAcceptMsOf,                            // GHOST_BOSS.md v10: 弾を打ち返す振りを出す時機=着弾が窓(プレイヤーの受付と同じ長さ)以内
  playerPvpChipPatch,                           // ★SAME_ARENA §9: プレイヤー体勢の削り(紫入りの破棄込み)
  showPvpFatalOnPlayerPresentation,             // ★2026-08-27: 幻影→プレイヤーの致命もKILL演出(ズーム)
  skillBenkeiCritBonus, skillKnifeMasterMeleeCrit, // ★裁定①: 近接クリ式のミラー(検収監査 中⑥)
  resolveShieldWalls, shieldPlayableCtx, // ★B6(盾押し・§6)
  spawnShadowCloneOnSwing, // ★O-3b-2(SAME_ARENA §3-d-4): 分身の生成入口。player/ghost-allyと同じ1本
  shieldGuardsPlayerLine, // research/SHIELD_BLOCK.md: シールドで技を防ぐ
  brawlerGuardCounterFx, // 格闘の構えの受け(research/BRAWLER.md §8-5)
  enqueueBrawlerSfx, // research/BRAWLER_PHANTOM.md §14: 拳鬼の縮地の音
} from '../store/gameStore';
import { phantomAsOwner } from './subWeaponOwner'; // ★O-3b-2: 分身の生成入口へ渡すオーナー形
import { softCapCritChance } from './critSoftCap'; // ★§13-3d: 近接クリ式のミラーに同じソフトキャップ
// ★SAME_ARENA §9(対人体勢): 幻影・プレイヤーが対称に持つ隠し体勢の純関数。
import {
  tickPvpPosture, isPvpIncapacitated, isPvpFatalTarget, pvpFatalDamage, pvpAfterFatal,
  markPvpCritSlow, pvpMoveMult,
} from './pvpPosture';
import { HUMAN_REACTION_MS } from './bossSkeleton'; // ★人の反応時間(このゲームの正本)。幻影の反応下限に使う
import { clampRectToPlayableArea, type PlayableAreaCtx } from '../world/playableArea';
import { rectsOverlap, segmentBlocked, type Rect } from '../world/obstacles'; // ★B6(盾押し・§6) / §17-6b: 炎が壁で止まる
import { pushShieldRect } from '../world/shieldPush'; // ★B6(盾押し・§6): 純関数
import { createEnemyProjectile } from './enemyUtils';
import { distToBandRect } from './geometry';
import { hitThirdParties } from './heroBlast'; // research/MUTANT_HERO.md §4-2: 守護霊と英雄にも同じ形で当てる
import {
  createWeapon, effectiveFireCooldown, beginWeaponReload, finishWeaponReload,
  projectileFlightStats, gunEffectiveRangePx,
  gunShotCritChance, GUNBLADE_WEAPON_KEY,
  isManualOnlyGunKey, manualOnlyFallbackWeapon, // UNIQUE_WEAPONS.md §16-3b(検収B-2是正): 幻影も守護霊/ボットと同じフォールバックを踏む
  isPhantomTargetBullet, // GHOST_BOSS.md v10: 弾パリィ(ゲート)と同じ「プレイヤーの直接銃の弾」の1本
  FLAMER_WEAPON_KEY, // UNIQUE_WEAPONS.md §17-6b: 非投射武器のうち火炎放射器だけは幻影も撃つ
} from './weaponUtils';
import {
  FLAMER_RANGE_PX, FLAMER_HALF_ANGLE_RAD, FLAMER_BURN_TICK_DAMAGE, PHANTOM_FLAMER_PULSES,
  phantomFlamerPulseAt, flamerBurnPatch,
} from './flamerCone';
import { shapeHitsCircle, type ThirdPartyShape } from './thirdPartyShape';
// UNIQUE_WEAPONS.md §16-2/§17-5(バッチC-2・ガンブレード): 幻影の至近モード距離ゲート
// (「撃たないだけ」・実装者の裁量=最終報告に記載)。
import { GUNBLADE_MELEE_RANGE_PX } from './gunbladeMelee';
import { GRAVITY_SHOT_BOSS_SLOW_MULT, INCENDIARY_BURN_TICK_MS } from './skillEffectsB7';
import {
  decideGhost, GHOST_COUNTER_MELEE_PERIOD_MS, type GhostDecision, type GhostProfile,
  shouldGhostClaimSub, withSynthesizedMicroRhythm, ghostIsMovingNow,
} from './ghostDriver';
import { hashSeed } from './microRhythmReplay'; // research/AI_HUMANIZE.md B3(§4専用乱数流のシード)
import { rampVelocity, snapStoppedVelocity } from './motionRamp'; // research/AI_HUMANIZE.md B3(§4慣性=速度状態モデル)
import { strongestGuardian } from '../data/fixedGuardians';
import { PLAYER_PROFILES } from '../data/playerProfiles';
import { GUARDIAN_PHANTOM_LABEL } from './bossPractice';
import { actorBuildFor } from './ghostBuild';
import { getPhantomIdentity, phantomDisplayLabel, phantomClassId } from './phantomIdentity'; // SAME_ARENA O-5: その回の人格 // SAME_ARENA: 記録どおりの武器を守護霊と同じ道具で引く
import { GUARDIAN_PHANTOM_TUNING as GP_T, PVP_DAMAGE_SCALE } from './phantomScript';
import {
  phantomEscapeStyleOf, phantomEscapeDir, closeInEtaMs, phantomBulletLungeDir, PHANTOM_CLOSE_IN_SPEED_FRAC,
  bulletEtaMs, bulletPlanRates, pickBulletPlan,
  type PhantomEscapeStyle, type BulletPlan, type BulletPlanRates,
} from './phantomLunge'; // research/LUNGE_DODGE.md §4(段L3): 幻影の踏み込み回避 / GHOST_BOSS.md v10: 弾への対処
import { BULLET_MOVE_KEYS } from './moveReaction'; // GHOST_BOSS.md v10: 弾への対処の割合=人格の「弾の技」への反応
import { isTrapDebuffed, trapMoveMult, TRAP_ROOT_CRIT_BONUS } from './trapDebuff';
import { critDecayOnHit } from './critDecay'; // ★§13-3e クリ減衰(SAME_ARENA対称)
import {
  createPhantomBrawlerRuntime, stepPhantomBrawler, phantomBrawlerCancelled, phantomBrawlerHoldClock, phantomBrawlerBossState,
  phantomBrawlerCancelPrep, phantomBrawlerDamageLevelOf, type PhantomBrawlerRuntime,
} from './phantomBrawlerTick'; // research/BRAWLER_PHANTOM.md: 格闘の幻影(拳鬼)の格闘
import { phantomBrawlerHolding } from './phantomBrawlerAi';
import { kenkiRetreating, kenkiRetreatDirNow, kenkiRetreatStop, kenkiLeverOf } from './kenkiRetreat'; // 拳鬼の後ろへ下がる歩きとレバー(§16-10)
import { isBrawlerBusy, brawlerCounterInterrupt, brawlerBaseDamage } from './brawler';
import { applyPhantomCounterMaster } from './actorCounterMaster'; // カウンターマスター(幻影自身の帳簿へ)

/** 制御対象の型(判定の出どころを1箇所に)。 */
export const GUARDIAN_PHANTOM_TYPE: EnemyType = 'guardian-phantom';

/** 被弾の出どころ表示(死亡ログ等)。名前は台帳1箇所から作る(人物名を写経しない)。 */
// ★O-5: 人格が変わると名前も変わるので関数にする(旧: モジュール定数)。
// 未設定なら従来と同じ文字列=1bit不変。
export const guardianPhantomMeleeSource = (): string => `${phantomDisplayLabel()}の斬撃`;
/** 互換: 旧定数(未設定時の表示=従来値)。 */
export const GUARDIAN_PHANTOM_MELEE_SOURCE = `${GUARDIAN_PHANTOM_LABEL}の斬撃`;

// =================================================================================================
// 台帳から効かせるデータ(research/GHOST_BOSS.md「台帳から効かせるデータ」)
// =================================================================================================
/**
 * 幻影の頭脳へ渡すプロファイル。**守護霊台帳の最強データ(strongestGuardian)そのもの**を
 * `GhostProfile` の形へ写すだけ(値を発明しない)。
 */
// ★research/SAME_ARENA.md O-5: 幻影の癖は**その回の人格**(`phantomIdentity`)から取る。
// 人格はスポーンで1回決まり、以後ランタイムで変わらないので**人格ごとに1回だけ**組んで使い回す。
// 人格が未設定(旧経路)なら従来どおり台帳の最強データ=**1bit同じ**。
let profileCache: { key: string; value: GhostProfile } | null = null;
export const phantomProfile = (): GhostProfile => {
  const identity = getPhantomIdentity();
  const key = identity?.name ?? '__strongest__';
  if (profileCache && profileCache.key === key) return profileCache.value;
  const p = identity?.profile ?? strongestGuardian().profile;
  const built: GhostProfile = {
    // ★人間の反応下限でクランプ(社長裁定2026-08-24「原則同じ条件にして」・SAME_ARENA.md §7)。
    // 台帳の値は 100〜130ms で、**人間には出せない速さ**(このゲーム自身が
    // `bossSkeleton.HUMAN_REACTION_MS = 250` を「人の反応時間」として持ち、カウンター可能な
    // 予告の下限 550ms をそこから導いて機械検査している)。近接に前隙200msが入った今、
    // クランプしないと**幻影だけが前隙に「反応で後出し」でき、社長は予測しかできない**という
    // 最悪の不公平になる。下限を入れれば両者とも予測=対等。
    reactionMs: Math.max(HUMAN_REACTION_MS, p.reactionMs),
    counterChance: p.counterChance,
    preferredDist: p.preferredDist,
    meleeBias: p.meleeBias,
    mobility: p.mobility,
    hitsPerMin: p.hitsPerMin,
    subUsesPerMin: p.subUsesPerMin,
    stationaryFrac: p.stationaryFrac,
    approachPerMin: p.approachPerMin,
    // 技への反応表は**ここには渡さない**(頭脳 decideGhost は技キーで引くが、幻影から見た相手はプレイヤー=技キーが引けない)。
    // 弾への対処の割合(GHOST_BOSS.md v10)は currentBulletPlanRates が人格の表から直接作る。
  };
  // ★AI_HUMANIZE.md B3(§3大原則「幻影は対幻影戦の数値だけ」): 台帳の`microRhythm`(対ボス戦の実測)は
  // **上のbuiltへ複製しない**(守護霊専用のまま)。幻影は既存スカラーからの合成既定分布のみを持つ
  // (第2弾で対幻影戦の実測が入るまでの叩き台=★確認#11(a)と同じ段階移行の考え方)。
  const value = withSynthesizedMicroRhythm(built);
  profileCache = { key, value };
  return value;
};

/**
 * ★v6の帰結(明記): 近接の発火は**周期タイマー単独**になったので、台帳の `meleeBias` は
 * 近接の頻度には効かない(decideGhost の melee 意図は縁74px以内でしか立たず、reach160の外側が
 * 死ぬため使わない)。個性は**間合いの取り方**(preferredDist / 移動リズム)として残る。
 */
export const PHANTOM_MELEE_PERIOD_MS = GHOST_COUNTER_MELEE_PERIOD_MS;

/**
 * ★幻影が**主語になれるサブウェポン**(research/SAME_ARENA.md O-3)。
 *
 * 社長報告2026-08-24(実機): 「幻影が自分のデコイに消されてたり、自分のトラップにハマってる」。
 * 真因は**この白リストが無かったこと**——サブの主語ディスパッチ(useGameLoop)は「その種を持っていて
 * 自前CDが明けていれば幻影が主語」という汎用の式なので、**まだ実装していない種まで幻影が使えていた**。
 *
 * 設置系(トラップ/デコイ/タレット/盾/地雷)は例外なく **「`enemies` を走査して敵を捕まえる」** 形で
 * 書かれている。幻影は `enemies` の一員なので、幻影が置くと:
 *  - **宛先にプレイヤーが入らない**(プレイヤーは `enemies` に居ない)=そもそも機能しない
 *  - **自分自身が唯一の候補になる**=自分のトラップで拘束され、自分のデコイに処理される(=自爆)
 * つまり「所有者判定が抜けている」のではなく、**設置系はまだ幻影に対応していない**のが正しい理解
 * (SAME_ARENA §3-d「残りのサブは同型の繰り返しではない」がまさにこれを指していた)。
 *
 * ⇒ **実装済みの種だけをここに列挙する。**新しい種を O-3b-2 で実装したら、その時ここへ足す
 * (白リストを増やすのが「実装した」の定義になる=取りこぼしが構造的に起きない)。
 */
export const PHANTOM_SUPPORTED_SUBS: readonly SubWeaponKey[] = [
  'heavy-grenade', // O-3a(v0.25.3856)
  'fire-knife',    // O-3b-1(v0.25.3859)
  // ★O-3b-2 設置系(社長指示2026-08-25「とりあえず幻影も設置してください」)。
  // 解禁の前提だった「プレイヤーが壊せる」は v0.25.3880(PLACED_DURABILITY)で揃った。
  // 解禁と同時に**置いた物へ `hostile: true` を焼く**(=宛先がプレイヤー側になる)ので、
  // v0.25.3879 の自爆(自分しか対象がいない)は再発しない。
  'marksman-trap',
  'decoy',
  'turret',
  'shield',
  'sensor-mine',
  // ★O-3b-2 召喚系(社長裁定2026-08-25「4種ともやる」)。ドッグは**拾わずに消す**
  // (社長「犬は触れて消すだけ…要は邪魔だけするっていう」)=取得ではないので
  // 「霊は世界の物を自分の物にしない」線を跨がない。仕様=SAME_ARENA §3-d-4。
  'dog',
  // ★O-3b-2 召喚系・残り2種(社長裁定2026-08-25「そのまま」/「そのままプレイヤーに、
  // プレイヤーから一番遠い隅からtier1のマグナム仕様」・仕様確定=SAME_ARENA §3-d-4)。
  // 分身=既存の器をそのまま鏡に(狙いだけプレイヤーへ)。援護射撃=既存の武器仕様のまま、
  // 出現点だけ「プレイヤーから一番遠い隅」(computeSupportSniperFarCorner)。
  'shadow-clone',
  'support-sniper',
];
/** その種を幻影が主語として使えるか(未実装の種は必ずプレイヤーへフォールバックする)。 */
export const phantomSupportsSub = (key: SubWeaponKey): boolean =>
  PHANTOM_SUPPORTED_SUBS.includes(key);


// ★旧 PHANTOM_PARRY_SHOVE_PX/MS(幻影専用の小さい叩き台)は撤去した。
// 社長指示2026-08-24「カウンターされた側はノックバックも敵と同じく」により、
// 敵と共通の KNOCKBACK_SPEED / KNOCKBACK_DURATION を使う(対称性のため専用値を持たない)。

/**
 * ★社長裁定v0.25.3641「いまってスキルまだ無いんだよね?そしたら武器とかも初期で」:
 * スキル・サブウェポンの再現は第3弾=未実装なので、**装備も初期に揃える**(初期プレイヤー vs
 * 初期状態の幻影の決闘)。銃=台帳クラスの**初期銃**(rogue=handgun-t1)。
 * 旧: snapshot.activeGunKey(handgun-t3=計測時の装備)——スキル再現が入る第3弾で戻す候補。
 */
const phantomGunKey = (): string | undefined =>
  PLAYER_PROFILES[phantomClassId()]?.gunKey; // ★O-5: フォールバックの初期銃も**その回の人格のクラス**

/**
 * 近接ダメージ=台帳クラスの**初期近接武器の実ダメージ**(rogue=machete-t3)。同裁定。
 * 判定の形(reach/halfWidth)は GP_T のまま(見た目が読める判定を優先・叩き台)。クリは未適用(叩き台)。
 * research/GROWTH.md v4(社長裁定Q4「幻影も反映」): 永続育成の攻撃力を掛ける。**モジュールキャッシュは
 * 廃止**した——初回値を焼くと、強化画面で段数を変えてもリロードするまで反映されないため
 * (呼び出し側はスポーン時に焼いた倍率を渡す。既定1=育成なしと同値)。
 */
export const phantomMeleeDamage = (growthAtkMult = 1, phantomId?: string): number => {
  // ★社長裁定2026-08-23: 記録に近接武器があれば**記録どおり**。無い時だけ従来のクラス初期近接。
  const recorded = phantomId !== undefined ? actorMeleeFor(phantomId) : undefined;
  const key = PLAYER_PROFILES[phantomClassId()]?.meleeKey; // ★O-5: 同上
  const base = recorded?.damage ?? ((key ? createWeapon(key).damage : null) ?? GP_T.melee.damage);
  return phantomBaseTimesMults(base, growthAtkMult, phantomId);
};
/**
 * ★格闘の幻影(孫悟空)の素ダメージ(社長指示2026-11-29「ナイフの影響の外にしよう」)。phantomMeleeDamage の「近接武器の damage」の1項だけを
 * 格闘自身のLvの土台(BRAWLER_BASE_DAMAGE_BY_LEVEL)へ替えたもの。倍率(記録のスキル/装備・育成)は同じ。Lv=記録の格闘のLv(phantomBrawlerLevelOf)。
 */
export const phantomBrawlerDamage = (growthAtkMult: number, phantomId: string, brawlerLv: number): number =>
  phantomBaseTimesMults(brawlerBaseDamage(brawlerLv), growthAtkMult, phantomId);
const phantomBaseTimesMults = (base: number, growthAtkMult: number, phantomId: string | undefined): number => {
  // ★SAME_ARENA O-2: 記録どおりのスキル/装備の倍率を乗せる(主語=幻影の疑似Player)。
  // `phantomId` 未指定 or ビルド無し=倍率1で従来と1bit同じ。※クリ倍率はこの関数では掛けない
  // ——v0.25.3970(裁定①)で近接クリが新設されたが、抽選と倍率は swingPhantomMelee 側が掛ける
  // (この関数は「素ダメージ」の唯一の式のまま)。
  const outgoing = phantomId !== undefined
    ? phantomAtkMults(phantomId, undefined, useGameStore.getState().gameTime).outgoingMult
    : 1;
  return base * outgoing * growthAtkMult;
};

/**
 * ★research/SAME_ARENA.md O-2: 幻影の攻撃倍率を**プレイヤーとまったく同じ式**で出す。
 *
 * 主語(`combatActorPlayer(phantom.id)`)は `Enemy.phantomBuild` のスキル/装備/クリ率を着た疑似Player。
 * ビルドが無い(旧来の決闘)場合は `null` が返るので、**倍率は素通し=従来と1bit同じ**。
 *
 * ★育成倍率の二重掛け防止(重要): `skillOutgoingDamageMult` は内部で `player.growthAtkMult` を
 * 掛ける。一方この系統の育成は **research/GROWTH.md v4 の裁定「幻影も反映」= プレイヤー本人の育成**を
 * スポーン時に焼いて `s.growthAtkMult` で持っている(記録主の育成ではない=既存仕様)。
 * よって疑似Playerの `growthAtkMult` は **1 に潰し**、呼び出し側の `× s.growthAtkMult` を残す。
 * これで**掛かる回数は従来どおり1回**=挙動の意図を変えない。
 */
export interface PhantomAtkMults {
  /** クリ判定に使う確率(武器+本体クリ率+装備critBonus+スキル)。ビルド無しは武器の素の確率。 */
  critChance: number;
  /** クリ時に掛ける倍率(crit-upスキル込み)。ビルド無しは CRIT_DAMAGE_MULT。 */
  critMult: number;
  /** 常時掛かる倍率(バーサーカー/錬金/カウンターマスター覚醒 × 装備damageMult)。ビルド無しは1。 */
  outgoingMult: number;
}
/**
 * ★社長裁定2026-08-23: 幻影は**記録されたその人そのもの**。銃・近接武器も記録どおりにする。
 * `resolveGhostBuild` が既にスナップショットから `gun` / `melee` を復元しているので、
 * **守護霊とまったく同じ道具**をそのまま引くだけ(武器復元の式を複製しない)。
 * 記録が無い(旧データ/ビルド未設定)場合は undefined を返し、呼び出し側が従来の初期武器へ落ちる。
 */
const actorBuildOf = (phantomId: string) => {
  const st = useGameStore.getState();
  const e = st.enemies.find(x => x.id === phantomId && x.type === 'guardian-phantom');
  if (!e?.phantomBuild) return null;
  return actorBuildFor(e.id, e.phantomBuild, st.player);
};
export const actorGunFor = (phantomId: string): Weapon | undefined => actorBuildOf(phantomId)?.gun;
export const actorMeleeFor = (phantomId: string): Weapon | undefined => actorBuildOf(phantomId)?.melee;

export const phantomAtkMults = (
  phantomId: string, gun: Pick<Weapon, 'critChance'> | undefined, gameTime: number,
): PhantomAtkMults => {
  // ★対人トラップ効果中は「クリティカル率アップ」(社長指示2026-08-25)。**貰う側が貰いやすくなる**
  // 向きで、敵側の `TRAP_ROOT_CRIT_BONUS`(拘束中の敵は+10%クリを貰う)の鏡。同じ +0.10 を使う
  // =数字を2組に持たない。※v0.25.3970(裁定①): 幻影の近接クリは swingPhantomMelee 側が
  // **プレイヤーの近接式のミラー**(ソフトキャップ込み)で別に組む=この関数(銃の式)は銃専用のまま。
  const trapBonus = isTrapDebuffed(useGameStore.getState().player) ? TRAP_ROOT_CRIT_BONUS : 0;
  const raw = combatActorPlayer(phantomId);
  if (!raw) {
    return {
      critChance: gun ? Math.min(1, (gun.critChance ?? 0) + trapBonus) : 0,
      critMult: CRIT_DAMAGE_MULT, outgoingMult: 1,
    };
  }
  const actor: Player = { ...raw, growthAtkMult: 1, levelAtkMult: 1 }; // 上のコメント=二重掛け防止(ラン内の攻撃力カードも幻影には乗せない)
  return {
    critChance: gun ? Math.min(1, gunShotCritChance(gun, actor, gameTime) + trapBonus) : 0,
    critMult: skillCritMult(actor, CRIT_DAMAGE_MULT),
    outgoingMult: skillOutgoingDamageMult(actor) * (actor.equipBonus?.damageMult ?? 1),
  };
};

// =================================================================================================
// SFX の注入口(bountyTick.BountySfx と同型・headless では audioManager を import しない)
// =================================================================================================
export interface PhantomSfx {
  /** 近接を振った(空振り含む)。 */
  swing: () => void;
  /** 発砲。`category`+`key` で呼び出し側が**プレイヤーの自動発砲と完全に同じ**銃種SEへ写像する
   * (handgun-t3=SMGは'smg-fire'。同じ銃なのに音が違う、を禁止・v0.25.3640監査B)。 */
  shot: (category: string, key: string) => void;
  /** パリィ成立(既存 'counter' を流用=新規素材なし)。 */
  parry: () => void;
  /** 幻影の攻撃がプレイヤーへ当たった(既存 'player-damage')。damagePlayer 直は音を出さないため。 */
  hurt: () => void;
}
export const NOOP_PHANTOM_SFX: PhantomSfx = {
  swing: () => {}, shot: () => {}, parry: () => {}, hurt: () => {},
};

// =================================================================================================
// ラン内状態(useGameLoop がラン開始時に作り直す・BountyTickState と同じ流儀)
// =================================================================================================
export interface PhantomTickState {
  /** 直前tickで制御していた個体id(切り替わったら下を全部リセット)。 */
  activeId: string | null;
  /** decideGhost が次tickへ持ち越す自己状態(Date.now基準の内部CD・オービット向き等)。 */
  ghost: {
    facing: 1 | -1;
    lastShotAt: number;
    lastMeleeAt: number;
    counterPendingAt?: number;
    counterWillAttempt?: boolean;
    lastCounterAttemptAt?: number;
    dangerSeenAt?: number;
    dangerLastAt?: number;
    orbitSign?: 1 | -1;
    // ---- research/AI_HUMANIZE.md B3(§4マイクロリズムの写し。ghostDriver.GhostSelf/GhostDecisionと同形) ----
    microDrawIndex?: number;
    microIdleUntil?: number;
    microMeleeCooldownMs?: number;
    microDrawnDist?: number;
    microDrawnDistSig?: string;
    microOrbitRedrawAt?: number;
    microHitReactMode?: 0 | 1 | 2;
    microHitReactUntil?: number;
    microHitReactAnchor?: number;
    microPunishDelayUntil?: number;
    microDecisionMode?: 'approach' | 'retreat' | 'orbit-base' | 'orbit-tank' | 'orbit-idle';
    microDecisionUntil?: number;
  };
  /** 次に近接を振ってよい時刻(gameTime基準)。プレイヤーの近接CDと同じ周期で進む。 */
  nextMeleeAt: number;
  /** 消費済みのパリィ打刻(gameTime)。`enemy.gpParriedAt` がこれより新しければ即反撃を1回出す。 */
  lastParryConsumedAt: number;
  /** カウンターマスターを当てた最後の成立打刻(gameTime・近接 gpParriedAt / 弾 gpBulletParriedAt の新しい方)。成立1回につき1回。 */
  lastCounterMasterAt?: number;
  /** カウンターマスターの吹き飛ばしを最後に出した gameTime(同じフレームで2回出さない・utils/actorCounterMaster)。 */
  counterMasterBlowAt?: number;
  /** 銃の実体(台帳武器)。リザーブは∞(=弾薬は尽きない。息継ぎ=リロードだけがある)。 */
  gun: Weapon | null;
  /** リロードの状態(Date.now基準=weaponUtils と同じ時計)。 */
  reloadEndsAt: number;
  reloadingWeaponId: string;
  /**
   * 永続育成の攻撃力倍率(research/GROWTH.md v4)。**個体がスポーンした瞬間に1回だけ焼く**
   * (敵tickはPlayer主語を持たないので、その時点の player.growthAtkMult=ランの焼き値を読む)。
   */
  growthAtkMult: number;
  /**
   * ★PACING_PUZZLE.md §16-H(硬直中は全ての時計が止まる)。**Enemy に無い時計**
   * (`nextMeleeAt` / `reloadEndsAt` / `ghost.lastShotAt` / `ghost.lastMeleeAt`)を
   * 硬直の間だけ預かる袋。書き手は `tickModuleClockFreeze` だけ。
   */
  clockFreeze?: EnemyClockStash;
  /**
   * research/LUNGE_DODGE.md §4(段L3): 踏み込み回避の持ち越し。
   * closingSince=プレイヤーが詰め始めた時刻(gameTime・詰めていなければ null) / closeInJudged=この詰めで抽選済み /
   * bulletPlans=弾ごとに1回決めた対処(GHOST_BOSS.md v10・'done'=実行済み)。**盤面から消えた弾だけ掃除する**
   * (上限で古いものから捨てると、弾が多い時に同じ弾で2回決め直す=品質監査 A-3)。
   */
  lunge?: { closingSince: number | null; closeInJudged: boolean; bulletPlans: Map<string, BulletPlan | 'done'> };
  /**
   * ★プレイヤーが近接の間合いに入った時刻(gameTime・間合いの外なら null)。間合いに入ってから
   * 人の反応の下限(`phantomProfile().reactionMs`≥250ms)が経つまで、間合いを理由には振り始めない
   * (社長「幻影があり得ない反応速度で近接をカウンターしてる」2026-10-26・`reachSwingReady`)。
   */
  reachEnteredAt?: number | null;
  /** research/BRAWLER_PHANTOM.md: 格闘の幻影(拳鬼)の頭脳と踏み込みの持ち越し。印の無い幻影では使わない。 */
  brawler?: PhantomBrawlerRuntime;
}

export const createPhantomTickState = (): PhantomTickState => ({
  activeId: null,
  ghost: { facing: 1, lastShotAt: 0, lastMeleeAt: 0 },
  nextMeleeAt: 0,
  lastParryConsumedAt: 0,
  gun: null,
  reloadEndsAt: 0,
  reloadingWeaponId: '',
  growthAtkMult: 1,
});

/** 個体が入れ替わった/ランが変わった時の全消し。 */
const resetPhantomRunState = (s: PhantomTickState): void => {
  s.ghost = { facing: 1, lastShotAt: 0, lastMeleeAt: 0 };
  s.nextMeleeAt = 0;
  s.lastParryConsumedAt = 0;
  s.lastCounterMasterAt = undefined;
  s.counterMasterBlowAt = undefined;
  s.gun = null;
  s.reloadEndsAt = 0;
  s.reloadingWeaponId = '';
  s.growthAtkMult = 1;
  s.lunge = undefined;
  s.reachEnteredAt = null;
  s.brawler = undefined;
};

/**
 * ★間合いを理由に振ってよいか(純関数)。幻影の振りは攻撃であると同時にパリィの窓でもあるので、
 * 間合いに入った**その瞬間**に振ると、踏み込んで斬ったプレイヤーの一撃(前隙200ms)を反応0msで弾けてしまう
 * (社長「幻影があり得ない反応速度で近接をカウンターしてる」2026-10-26。SAME_ARENA §8 で見つけていた
 * 「人に反応できない攻撃を弾く」と同じ根)。⇒ 間合いに入ってから反応の下限が経つまでは振らない。
 * 間合いの外に出たら数え直し。弾への対処・詰めを避ける踏み込みは別の門(既に反応の下限が掛かっている)。
 */
export const reachSwingReady = (
  inReach: boolean, enteredAt: number | null | undefined, gameTime: number, reactionMs: number,
): { enteredAt: number | null; ready: boolean } => {
  if (!inReach) return { enteredAt: null, ready: false };
  const at = enteredAt ?? gameTime;
  return { enteredAt: at, ready: gameTime - at >= reactionMs };
};

/** 人格ごとの抜け方(記録から写す・人格は個体ごとに固定なので名前で1回だけ組む)。 */
let escapeStyleCache: { key: string; value: PhantomEscapeStyle } | null = null;
const currentEscapeStyle = (): PhantomEscapeStyle => {
  const identity = getPhantomIdentity();
  const key = identity?.name ?? '__strongest__';
  if (escapeStyleCache && escapeStyleCache.key === key) return escapeStyleCache.value;
  const value = phantomEscapeStyleOf(identity?.profile ?? strongestGuardian().profile);
  escapeStyleCache = { key, value };
  return value;
};
/**
 * GHOST_BOSS.md v10: 弾への対処の割合(人格の技への反応表の弾の技から・人格は個体ごとに固定なので名前で1回だけ組む)。
 * 人格未設定(旧経路)は台帳の最強データの表。
 */
let bulletRatesCache: { key: string; value: BulletPlanRates } | null = null;
const currentBulletPlanRates = (): BulletPlanRates => {
  const identity = getPhantomIdentity();
  const key = identity?.name ?? '__strongest__';
  if (bulletRatesCache && bulletRatesCache.key === key) return bulletRatesCache.value;
  const value = bulletPlanRates((identity?.profile ?? strongestGuardian().profile).moveReactions, BULLET_MOVE_KEYS);
  bulletRatesCache = { key, value };
  return value;
};

/**
 * research/LUNGE_DODGE.md §4: 今のtickで抜けの踏み込みを出すなら、その向き(単位ベクトル)。
 * (a)弾が優先(線から外れる向き)、(b)詰め(人格の記録どおりの割合・向き・先読み)。
 * 振れる時(周期明け・前隙中でない)だけ呼ぶ。状態(s.lunge)はここで進める。
 */
const pickPhantomEscapeLunge = (
  phantom: Enemy, s: PhantomTickState, player: Player, projectiles: readonly Projectile[],
  bcx: number, bcy: number, walkSpeed: number, gt: number, nowMs: number, rand: () => number, canSwing: boolean,
): { kind: 'escape'; dir: { x: number; y: number } } | { kind: 'counter' } | null => {
  const L = s.lunge ?? (s.lunge = { closingSince: null, closeInJudged: false, bulletPlans: new Map() });
  const reactionMs = phantomProfile().reactionMs;
  // ---- (b)詰め: 状態は振れない時も進める(詰め始めの時刻を取りこぼさない) ----
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const tx = bcx - pcx, ty = bcy - pcy;
  const tl = Math.hypot(tx, ty);
  const closing = tl > 1e-6 ? ((player.vx ?? 0) * tx + (player.vy ?? 0) * ty) / tl : 0;
  const isClosing = player.health > 0 && closing >= player.speed * PHANTOM_CLOSE_IN_SPEED_FRAC;
  if (!isClosing) { L.closingSince = null; L.closeInJudged = false; }
  else if (L.closingSince === null) L.closingSince = gt;
  const lungePx = meleeLungePx(combatActorPlayer(phantom.id) ?? player);
  // ---- (a)弾(GHOST_BOSS.md v10): 弾ごとに1回「振って返す/避ける/食らう」を人格の記録の割合で決め、
  //      決めた弾は着弾/通過まで毎tick見て、振れる時に実行する。**決めるのは振れない時も**(判断と実行は別)。
  const radius = Math.max(phantom.width, phantom.height) / 2;
  const alive = new Set<string>();
  let act: { kind: 'escape'; dir: { x: number; y: number } } | { kind: 'counter' } | null = null;
  let actId: string | null = null;
  for (const p of projectiles) {
    if (!isPhantomTargetBullet(p)) continue; // ゲートが弾として扱うのと同じ1本(品質監査 A-2)
    alive.add(p.id);
    if (nowMs - p.createdAt < reactionMs) continue; // 出てから人の反応の下限が経っていない
    let plan = L.bulletPlans.get(p.id);
    if (plan === undefined) {
      if (bulletEtaMs(bcx, bcy, radius, p) === null) continue; // まだ当たる弾ではない=決めない(当たる向きになったら決める)
      plan = pickBulletPlan(currentBulletPlanRates(), rand());
      L.bulletPlans.set(p.id, plan);
    }
    if (act || !canSwing || plan === 'done' || plan === 'take') continue;
    if (plan === 'counter') {
      // 着弾までが振りの窓(COUNTER_ACCEPT_MS=プレイヤーの受付と同じ長さ)以内になったら普通の振り=窓の中で着く→ゲートが打ち返す。
      const eta = bulletEtaMs(bcx, bcy, radius, p);
      if (eta !== null && eta <= counterAcceptMsOf(combatActorPlayer(phantom.id))) { act = { kind: 'counter' }; actId = p.id; }
    } else {
      const dir = phantomBulletLungeDir(bcx, bcy, radius, walkSpeed, lungePx, MELEE_LUNGE_MS, p);
      if (dir) { act = { kind: 'escape', dir }; actId = p.id; }
    }
  }
  for (const id of [...L.bulletPlans.keys()]) if (!alive.has(id)) L.bulletPlans.delete(id); // 盤面から消えた弾だけ忘れる
  if (act) { if (actId) L.bulletPlans.set(actId, 'done'); return act; }
  if (!canSwing) return null;
  // ---- (b)詰め ----
  if (isClosing && !L.closeInJudged && L.closingSince !== null && gt - L.closingSince >= reactionMs) {
    const style = currentEscapeStyle();
    // 届く距離=プレイヤーの近接の届く距離(刀=katanaReach・鞭=whipReach・ほか=huntingMeleeRadius。ハンティングの伸びを含む=meleeReachOf)
    // +走りの踏み込み(武器別)。プレイヤーと同じ関数(社長裁定2026-11-22)。
    const reachP = meleeReachOf(player) + meleeLungePx(player);
    const eta = closeInEtaMs(edgeDistTo(pcx, pcy, phantom), closing, reachP);
    if (eta <= style.leadMs) {
      L.closeInJudged = true;
      if (rand() < style.chance) {
        const dir = phantomEscapeDir(style, rand(), bcx, bcy, pcx, pcy, s.ghost.orbitSign ?? 1);
        if (dir) return { kind: 'escape', dir };
      }
    }
  }
  return null;
};

// =================================================================================================
// 銃(守護霊の霊体武器ループの写し。**2つ目のリロード実装を生やさない**)
// =================================================================================================
/**
 * 銃の計算に渡す「中立の主語」。**プレイヤーのビルドは読まない**(読むと幻影の銃が
 * プレイヤーの装備で強くなる=台帳武器の実性能、という決定が壊れる)。スキル無し・装備無しなので
 * effectiveMagSize/effectiveReloadMs/effectiveFireCooldown は武器の生値をそのまま返す。
 * ★例外(research/GROWTH.md v4・社長裁定Q4 2026-08-20「幻影も反映」・乱入敵構想が理由): **永続育成の
 * 攻撃力だけ**はこの中立主語の外側で掛ける(s.growthAtkMult=スポーン時に焼いた値)。
 * 中立主語は維持しつつ、育成だけは裁定により写す。
 */
const NEUTRAL_GUN_OWNER = {
  skills: [], skillLevels: {}, magBonus: 0, reloadMult: 1,
  health: 1, maxHealth: 1, weapons: [], activeWeaponId: '',
  reloadEndsAt: 0, reloadingWeaponId: '', quickMagCritUntil: 0,
} as unknown as Player;

/**
 * ★幻影の装備・スキルの総点検(社長「なぜ装備のステータス上乗せされてないの?ちゃんとして」2026-11-10・社長承認で幻影全体へ):
 * 記録(ビルド)がある幻影は、**その人の疑似Player(combatActorPlayer)**を主語にする=装備の連射(fireRateMult)・
 * リロード(reloadMult・スキル)・弾倉(magBonus・スキル)がプレイヤーと同じ式で効く(playerBuild「装備の効果は100%持ち物から引ける」)。
 * 旧: 中立の主語(スキル・装備なし)だった=O-2 で幻影が「記録されたその人」になった後も、銃の連射・リロード・弾倉だけ取り残されていた。
 * 記録が無い旧データだけ中立の主語へ落ちる(従来どおり)。弾・武器・リロードの帳簿は幻影自身の物(s)を重ねる。
 */
const gunOwner = (s: PhantomTickState, trapDebuffUntil = 0, phantomId?: string): Player => ({
  ...((phantomId !== undefined ? combatActorPlayer(phantomId) : null) ?? NEUTRAL_GUN_OWNER),
  quickMagCritUntil: 0,
  trapDebuffUntil, // 対人トラップ中はリロード1.5倍=プレイヤーと同じ式(weaponUtils.effectiveReloadMs)を通る
  weapons: s.gun ? [s.gun] : [],
  activeWeaponId: s.gun?.id ?? '',
  reloadEndsAt: s.reloadEndsAt,
  reloadingWeaponId: s.reloadingWeaponId,
});

/**
 * リロードを1tick進める(プレイヤー/守護霊と同じ純関数・リザーブ∞)。
 * 「リロード中/マガジン0は射程0=撃たない」も守護霊と同じ形にする。
 */
/**
 * 幻影の足の速さ(px/s・敵の速さの単位)。記録(ビルド)がある幻影は、プレイヤーと同条件(SAME_ARENA)で
 * 「素の足(プレイヤー並み=ENEMY_STATS の 130 に敵の係数が掛かった値)× 記録の速さ/プレイヤーの素の速さ × 装備・スキルの足の速さ」。
 * 足の速さの倍率は格闘の「足の速さの能力値」と同じ playerMoveStatMult(装備の moveSpeedMult・ランナー・英雄・標準装備…の足し算+頭打ち)。
 * プレイヤーの「走り続けると上がる段(cruise)」は入れない(歩き続ける操作が無い)。記録が無い旧データは従来どおり素の足。
 * (社長「なぜ装備のステータス上乗せされてないの?ちゃんとして」2026-11-10・幻影全体)
 */
export const phantomMoveSpeed = (phantom: Pick<Enemy, 'id' | 'speed'>, gameTime: number): number => {
  const actor = combatActorPlayer(phantom.id);
  if (!actor) return phantom.speed;
  return phantom.speed * phantomSpeedRatio(actor.speed) * playerMoveStatMult(actor, gameTime);
};
/** 記録の素の速さとプレイヤーの素の速さの比(記録が無い・壊れた値は1)。 */
export const phantomSpeedRatio = (recordedSpeed: number | undefined): number =>
  recordedSpeed !== undefined && Number.isFinite(recordedSpeed) && recordedSpeed > 0 ? recordedSpeed / PLAYER_BASE_SPEED : 1;

const stepPhantomGun = (s: PhantomTickState, nowMs: number, phantomId?: string, trapDebuffUntil = 0): void => {
  if (!s.gun) {
    // ★社長裁定2026-08-23「**とにかくオンラインにある他人の実データなので、初期か初期じゃないか
    // とかの議論があるのがおかしい**」: 幻影は**記録されたその人そのもの**。記録に銃があれば
    // 記録の銃を持つ(旧v0.25.3641「スキルがまだ無いから武器も初期で」は、その前提=スキル未実装が
    // O-2で消えたので失効)。記録が無い(旧データ/ビルド未設定)時だけ従来のクラス初期銃へ落ちる。
    const recorded = phantomId !== undefined ? actorGunFor(phantomId) : undefined;
    if (recorded) { s.gun = { ...recorded }; }
    else {
      const key = phantomGunKey();
      if (!key) return;
      s.gun = createWeapon(key);
    }
  }
  const owner = gunOwner(s, trapDebuffUntil, phantomId);
  const finished = finishWeaponReload(s.gun, owner, Number.POSITIVE_INFINITY, nowMs);
  if (finished) {
    s.gun = finished.weapon;
    s.reloadEndsAt = finished.reloadEndsAt;
    s.reloadingWeaponId = finished.reloadingWeaponId;
  }
  if ((s.gun.magazine ?? 0) <= 0 && !s.reloadingWeaponId) {
    const started = beginWeaponReload(s.gun, gunOwner(s, trapDebuffUntil, phantomId), Number.POSITIVE_INFINITY, nowMs);
    if (started) {
      s.reloadEndsAt = started.reloadEndsAt;
      s.reloadingWeaponId = started.reloadingWeaponId;
    }
  }
};

/** いま撃てるか(=頭脳へ渡す銃射程。撃てないなら0で「銃を選ばせない」)。 */
const phantomGunRangePx = (s: PhantomTickState): number =>
  // UNIQUE_WEAPONS.md §17-6(検収監査A-2の是正): 非投射武器(アイレーザー/火炎放射器)は幻影も
  // 撃たない(等価実装はしない)。判定は`nonProjectile`フラグ1本(キー直書きにしない)。
  // §17-6b P1: 火炎放射器だけは撃つ(炎の射程を渡す)。
  s.gun && !s.reloadingWeaponId && (s.gun.magazine ?? 0) > 0 && (!s.gun.nonProjectile || s.gun.key === FLAMER_WEAPON_KEY)
    ? gunEffectiveRangePx({ category: s.gun.ammoType, rangeOverride: s.gun.rangeOverride })
    : 0;

// =================================================================================================
// store を触るヘルパ(bountyTick.ts と同じ作法)
// =================================================================================================
const applyPatch = (id: string, patch: Partial<Enemy>): void => {
  if (Object.keys(patch).length === 0) return;
  useGameStore.setState(stt => ({ enemies: stt.enemies.map(e => (e.id === id ? { ...e, ...patch } : e)) }));
};

const playableCtx = (): PlayableAreaCtx => {
  const st = useGameStore.getState();
  return {
    farBackdrop: st.farBackdrop,
    labTheme: st.stageTheme === 'lab' && !st.indoorMode,
    corridorMode: st.corridorMode,
    m0AdvanceLimitX: st.m0AdvanceLimitX, m0LeftLimitX: st.m0LeftLimitX,
    corridorRunInActive: st.corridorRunInActive,
  };
};

/**
 * 希望移動量を「実際に立てる場所」へ解決する。**必ず ①障害物 → ②行ける帯 の順**
 * (CLAUDE.md「アクターを動かす時は必ず clampRectToPlayableArea を通す」)。
 */
const resolveMove = (nx: number, ny: number, e: Enemy): { x: number; y: number } => {
  const collided = resolveBountyMove(nx, ny, { width: e.width, height: e.height });
  return clampRectToPlayableArea(collided.x, collided.y, e.width, e.height, playableCtx());
};

/**
 * 動きを止める効果(気絶・拘束・浮き)。
 * ★**通常被弾のノックバック(knockbackUntil)は入れない**(v6裁定1): プレイヤーが被弾しても
 * 行動が止まらないのと同条件=「殴り続けても止まらない」。押し道具の shove だけは下で別に扱う。
 * bossFullStunUntil/stunUntil/rootUntil は gameTime基準、liftUntil は Date.now基準
 * ——**時計が違う**ので引数を2本受け取る(ENGINEERING_NOTES.md「時計の混在」)。
 */
const isFrozen = (e: Enemy, newGameTime: number, nowMs: number): boolean =>
  (e.bossFullStunUntil !== undefined && newGameTime < e.bossFullStunUntil)
  || (e.stunUntil !== undefined && newGameTime < e.stunUntil)
  || (e.rootUntil !== undefined && newGameTime < e.rootUntil)
  || (e.liftUntil !== undefined && nowMs < e.liftUntil);

/**
 * 移動速度に掛かる鈍足。★**クリティカル由来(bossSlowUntil)は幻影では無視する**(v6・D4):
 * 「クリで動きが半減する」はボスの文法で、プレイヤーには無い=同条件にならない。
 * 一方 **グラビティ/アイスショットの鈍足は残す**(これはプレイヤーの攻撃効果=当たれば効く)。
 * クリのダメージ倍率側は damageEnemy が持つので、プレイヤー弾のクリはちゃんと痛いまま。
 */
const phantomSlowMult = (e: Enemy, gameTime: number): number => {
  const grav = (e.gravitySlowUntil !== undefined && gameTime < e.gravitySlowUntil) ? GRAVITY_SHOT_BOSS_SLOW_MULT : 1;
  const ice = (e.iceSlowUntil !== undefined && gameTime < e.iceSlowUntil)
    ? Math.max(0, 1 - (e.iceSlowPct ?? 0)) : 1;
  // 対人トラップ(プレイヤーの罠を踏んだ)は移動7割=プレイヤーと同じ(社長指示2026-10-10)。
  return Math.min(grav, ice) * trapMoveMult({ trapDebuffUntil: e.gpTrapDebuffUntil });
};

// =================================================================================================
// 頭脳(decideGhost の対プレイヤーアダプタ)
// =================================================================================================
/**
 * プレイヤーを decideGhost が読める「疑似 Enemy」にする。
 * **型は 'zombie'**(見た目にも判定にも使わない・decideGhost 内で isBossType の分岐に落ちないため)。
 * この個体は store には**入れない**=盤面に存在しない一時オブジェクト。
 */
const playerAsTarget = (p: Player): Enemy => ({
  id: 'gp-target-player',
  x: p.x, y: p.y, width: p.width, height: p.height,
  speed: 0, health: Math.max(1, p.health), maxHealth: Math.max(1, p.maxHealth),
  damage: 0, type: 'zombie', experienceValue: 0, lastHit: 0, lastShot: 0,
});

/** 矩形の縁までの距離(プレイヤーと同じ AABB 最近点。decideGhost の meleeDist 注入口へ渡す)。 */
export const edgeDistTo = (cx: number, cy: number, r: { x: number; y: number; width: number; height: number }): number => {
  const nx = Math.max(r.x, Math.min(cx, r.x + r.width));
  const ny = Math.max(r.y, Math.min(cy, r.y + r.height));
  return Math.hypot(cx - nx, cy - ny);
};

/**
 * 幻影の1tickぶんの意思決定。**decideGhost をそのまま呼ぶ**(自前ステアを書かない)。
 * 渡すのは「プレイヤー=狙う相手」「プレイヤーの弾=避ける脅威」だけ。
 *
 * ★弾回避(v4): `botSkill.projectileDodge` は1行目 `if (!p.hostile) return null;` で
 * プレイヤー弾を全部捨てる(テストボット共用なので触らない)。**幻影側で hostile を立てて写す**。
 */
export const decidePhantom = (
  phantom: Enemy, s: PhantomTickState, player: Player, projectiles: readonly Projectile[],
  gameTime: number, nowMs: number,
): GhostDecision => {
  const target = playerAsTarget(player);
  const profile = phantomProfile();
  return decideGhost({
    ghost: {
      x: phantom.x, y: phantom.y, width: phantom.width, height: phantom.height,
      maxHealth: phantom.maxHealth,
      facing: s.ghost.facing,
      lastShotAt: s.ghost.lastShotAt,
      lastMeleeAt: s.ghost.lastMeleeAt,
      counterPendingAt: s.ghost.counterPendingAt,
      counterWillAttempt: s.ghost.counterWillAttempt,
      lastCounterAttemptAt: s.ghost.lastCounterAttemptAt,
      dangerSeenAt: s.ghost.dangerSeenAt,
      dangerLastAt: s.ghost.dangerLastAt,
      orbitSign: s.ghost.orbitSign,
      // ★AI_HUMANIZE.md B3(§4マイクロリズムの写し): 自分の被弾打刻(⑥)・HP割合(⑤)+専用乱数流の持ち越し。
      lastHit: phantom.lastHit,
      hpFrac01: phantom.maxHealth > 0 ? phantom.health / phantom.maxHealth : 1,
      microDrawIndex: s.ghost.microDrawIndex,
      microIdleUntil: s.ghost.microIdleUntil,
      microMeleeCooldownMs: s.ghost.microMeleeCooldownMs,
      microDrawnDist: s.ghost.microDrawnDist,
      microDrawnDistSig: s.ghost.microDrawnDistSig,
      microOrbitRedrawAt: s.ghost.microOrbitRedrawAt,
      microHitReactMode: s.ghost.microHitReactMode,
      microHitReactUntil: s.ghost.microHitReactUntil,
      microHitReactAnchor: s.ghost.microHitReactAnchor,
      microPunishDelayUntil: s.ghost.microPunishDelayUntil,
      microDecisionMode: s.ghost.microDecisionMode,
      microDecisionUntil: s.ghost.microDecisionUntil,
    },
    // ★AI_HUMANIZE.md B3(§4「専用乱数流」・シード=敵id): 既存randとは別系統。
    microSeed: hashSeed(phantom.id),
    counterAcceptMs: counterAcceptMsOf(combatActorPlayer(phantom.id)), // 記録の装備で受付が延びる(プレイヤーと同条件)
    // 「標的が居ない時はプレイヤーへ寄る」フォールバック用の座標。幻影に守るべき主は居ないので
    // 自分自身を渡す=そのフォールバックは実質何もしない(標的は常に居るので通らない)。
    player: { x: phantom.x, y: phantom.y, width: phantom.width, height: phantom.height },
    enemies: [target],
    boundBossId: target.id,
    // **プレイヤーの弾だけ**を脅威として渡し、hostile を立てて写す(上の★)。
    projectiles: projectiles.filter(p => !p.hostile).map(p => ({ ...p, hostile: true })),
    meleeDist: (cx, cy, e) => edgeDistTo(cx, cy, e),
    profile,
    weapon: {
      gunDamage: s.gun?.damage ?? 0,
      gunIntervalMs: s.gun ? effectiveFireCooldown(s.gun, gunOwner(s, phantom.gpTrapDebuffUntil ?? 0, phantom.id)) : 500,
      gunRangePx: phantomGunRangePx(s),
      meleeDamage: phantomMeleeDamage(s.growthAtkMult, phantom.id), // 初期近接武器の実ダメージ(v0.25.3641裁定)+育成+O-2の倍率
    },
    gameTime,
    nowMs,
  });
};

// =================================================================================================
// 攻撃(即発。予告も硬直も無い=プレイヤーと同条件)
// =================================================================================================
/**
 * 近接を1回振る。**判定はこの瞬間の1回だけ**(即発ミラー)。
 * 重なり判定式は共有純関数 `distToBandRect(点, 始点, 終点, halfWidth) <= プレイヤー半径`
 * ——counterReach / combatTick と同じ1本(写経しない)。
 *
 * ★汎用爆風(applyPumpkinBlastDamage)は使わない: ①全画面オレンジフラッシュ+リングが判定と
 *   一致しない ②爆風経路の帯はプレイヤーがカウンターで弾ける=裁定「カウンターは幻影に成立
 *   しない」が裏口から破れる(GHOST_BOSS.md v6 2.)。
 */
/**
 * ★幻影の近接がプレイヤーのカウンター窓に入った時の解決(社長裁定2026-08-24)。
 * **プレイヤーが敵をカウンターした時と同じ扱い**にする(既存の文法から外さない):
 *  - 幻影のダメージは通らない(0)
 *  - 幻影は**振りが中断**され(`gpPendingSwingAt` を落とす)、**敵と同じノックバック**を受ける
 *    (社長指示「カウンターされた側はノックバックも敵と同じく」= `KNOCKBACK_SPEED`/`KNOCKBACK_DURATION`)
 *  - 青いカウンター成立の絵+SE(既存プールのみ・新規素材なし)
 * ダメージ量は幻影側の合流点(`damageEnemy` → `phantomHitGate`)に任せる=対人スケールもパリィも
 * そこで一度に裁かれる(ここで独自に減算しない=写経しない)。
 */
const counteredByPlayer = (
  bcx: number, bcy: number, player: Player, sfx: PhantomSfx, patch: Partial<Enemy>, phantomId: string,
): void => {
  const g = useGameStore.getState();
  patch.gpPendingSwingAt = undefined; // 振りは出ない(中断)
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const dl = Math.max(0.001, Math.hypot(bcx - pcx, bcy - pcy));
  const now = Date.now();
  // ★居合一閃(research/KATANA_TSUBAME.md §5-5 の 3「幻影」): 刀の居合の構えの窓なら幻影の手前へ移って抜ける一閃で返す。その時は押し返さない。
  const iai = g.tryKatanaIaiCounter(phantomId);
  // 敵がカウンターされた時と同じノックバック(量・時間とも同じ定数)。
  if (!iai) useGameStore.setState(st => ({ enemies: st.enemies.map(e => e.id === phantomId ? {
    ...e,
    knockbackVx: ((bcx - pcx) / dl) * KNOCKBACK_SPEED,
    knockbackVy: ((bcy - pcy) / dl) * KNOCKBACK_SPEED,
    knockbackUntil: now + KNOCKBACK_DURATION,
    knockbackShoveUntil: now + KNOCKBACK_DURATION,
  } : e) }));
  // ★社長指示2026-08-27「幻影との闘いで、近接カウンターはカウンターされた側の体勢値だけ削れる」:
  // 旧: meleeSwingBaseDamage の確定クリ(HPダメージ)+体勢0.20。新: **HPダメージ0・体勢0.20のみ**。
  // amount=0 でも damageEnemy 中央の pvp chip は resolvedImpact==='counter' で削る(newHealth>0ゲートのみ)。
  // crit=false(確定クリ廃止に伴い、クリ付随の移動半減=bossCritSlowPatchも発生させない)。
  // gpSource='counter' は維持=幻影ゲートで「近接カウンター」(パリィ不可・i-frame貫通)のまま。
  withMastery('none', () => g.damageEnemy(phantomId, 0, false, false, false, 'other', 'player', 'counter', 1, 'counter')); // 熟練度: 量0(体勢だけ)=none
  // ★格闘の構えの窓の中は通常カウンターの演出(青・スロー・全停止・音)を出さず、白金の受けだけ出す(research/BRAWLER.md §8-5)。効果は残す。
  if (!brawlerGuardCounterFx(bcx, bcy)) {
    sfx.parry();
    g.spawnRing(bcx, bcy, 14, 135, 'rgba(56,189,248,0.9)', 3, 360);
    g.spawnBurst(bcx, bcy, '#38bdf8', 14);
    g.spawnGlow(bcx, bcy, 43, 'rgba(56,189,248,', 360);
    g.spawnCallout(bcx, bcy - 12, 'Counter!', '#e0f2ff', { bg: 0x2563eb, holdMs: MELEE_FINISH_SLOW_HOLD_MS, duration: MELEE_FINISH_SLOW_MS });
    noteCounterCam(bcx, bcy); // 画角の演出の合図(TRUE_CAMERA.md §9-3c・`?camfx` 無しは何もしない)
    { const cl = counterClashPoint(pcx, pcy, bcx, bcy); g.spawnCounterShatter(cl.x, cl.y); } // カウンターした地点
    g.triggerHitImpact(COUNTER_HITSTOP_MS, COUNTER_SHAKE_MS, COUNTER_SHAKE_MAG, COUNTER_ZOOM_MAG, bcx, bcy);
  }
};

const swingPhantomMelee = (
  bcx: number, bcy: number, player: Player, sfx: PhantomSfx, patch: Partial<Enemy>,
  // ★SAME_ARENA O-2: `phantomId` を受け取り、近接ダメージにも記録どおりのスキル/装備倍率を乗せる。
  _newGameTime: number, growthAtkMult: number, phantomId: string,
): void => {
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const ang = Math.atan2(pcy - bcy, pcx - bcx);
  const tx = bcx + Math.cos(ang) * GP_T.melee.reach;
  const ty = bcy + Math.sin(ang) * GP_T.melee.reach;
  // ★gpSwingAt / gpSwingAngle は**振り始め**で打ってある(=幻影のカウンター窓の起点)。
  // ここで打ち直すと窓が前隙ぶん後ろへずれ、「後出しが勝つ」が壊れる(v0.25.3869で踏んだ実バグ)。
  sfx.swing(); // 刃が走る音は判定と同時(プレイヤーの近接SEも解決地点で鳴らしている)
  const playerRadius = Math.max(player.width, player.height) / 2;
  // research/MUTANT_HERO.md §4-2: 同じ帯で守護霊と英雄にも当てる(プレイヤーの判定・カウンター・クリは不変)。
  // 量は基準(クリ抽選前)の近接ダメージ=乱数を引かない(プレイヤー側の抽選順を変えない)。
  hitThirdParties({ kind: 'capsule', fx: bcx, fy: bcy, tx, ty, hw: GP_T.melee.halfWidth },
    phantomMeleeDamage(growthAtkMult, phantomId) * PVP_DAMAGE_SCALE, phantomId, GUARDIAN_PHANTOM_TYPE);
  if (distToBandRect({ x: pcx, y: pcy }, { x: bcx, y: bcy }, { x: tx, y: ty }, GP_T.melee.halfWidth) > playerRadius) return;
  landPhantomMeleeOnPlayer(bcx, bcy, player, sfx, patch, phantomId, phantomMeleeDamage(growthAtkMult, phantomId), {});
};

/** 近接の当たりがプレイヤーに入った結果。 */
export type PhantomMeleeLanding = 'shield' | 'countered' | 'hit' | 'nodamage';
export interface PhantomMeleeLandOpts {
  /** 素ダメージに掛ける倍率(格闘の段・技の倍率)。既定1。 */
  mult?: number;
  /** 死因の表示名。既定=幻影の斬撃。 */
  sourceLabel?: string;
  /** 技キー(死因の記録)。 */
  moveKey?: string;
  /** プレイヤーの押しの差し替え(damagePlayer の opts.knockback)。未指定=組み込みの押し。 */
  knockback?: 'none' | { speed: number; dirX: number; dirY: number; ms?: number };
  /** カウンター成立の時に呼ぶ(格闘の幻影は行動を取り消す)。 */
  onCountered?: () => void;
  /**
   * 範囲技(予告ありの着地の爆風=拳鬼の跳びかかり・research/BRAWLER_PHANTOM.md §15)。プレイヤーの被弾無敵を**守る**
   * (近接扱い=無敵無視にしない=ハンターの着地の爆風と同じ扱い)。型名を渡さず、倒した相手の記録だけ残す。
   */
  area?: boolean;
}
/**
 * 幻影の近接(周期の振り・格闘の段と技)が**プレイヤーの体に掛かった後**の解決(盾 → カウンター → 会心・致命 → damagePlayer → 体勢)。
 * 汎用の幻影の近接と格闘の幻影が同じ1本を通る(research/BRAWLER_PHANTOM.md・写経しない)。
 */
export const landPhantomMeleeOnPlayer = (
  bcx: number, bcy: number, player: Player, sfx: PhantomSfx, patch: Partial<Enemy>, phantomId: string,
  baseDamage: number, o: PhantomMeleeLandOpts,
): PhantomMeleeLanding => {
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  // research/SHIELD_BLOCK.md §1-1: 帯の起点=幻影の中心 bcx,bcy。その影に居れば盾が防ぐ(カウンター判定より前・何も起こさない)。守護霊・英雄は上の hitThirdParties で従来どおり。
  if (shieldGuardsPlayerLine(bcx, bcy, 'guardian-phantom')) return 'shield';
  // fromX/fromY を渡さないとプレイヤーのノックバックが出ない(GHOST_BOSS.md 監査4周目#1)。
  // ★v0.25.3640(成果物監査Q1-3): damagePlayer の戻り値は「プレイヤーが死んだか」であって
  // 「当たったか」ではない(旧実装はこれを landed と誤読し、被弾SEが一度も鳴らなかった)。
  // 実際にHPが減ったか(=i-frame中でない有効打か)を前後比較で判定して鳴らす。
  // ★プレイヤーのカウンター(社長裁定2026-08-24「原則同じ条件にして」・SAME_ARENA.md §7)。
  // これ以前は**プレイヤーが幻影の近接を止める手段が1つも存在しなかった**(幻影の近接は
  // damagePlayer 直呼びで、カウンター成立域の宣言表 COUNTER_REACH_DECL に幻影の項が1行も無い)。
  // 一方 幻影はプレイヤーの近接を窓で弾き反撃まで出していた=最大の非対称。ここで対称にする。
  // ※事実として、GHOST_BOSS.md v6 では「カウンターは幻影に成立しない」と裁定されていた。
  //   2026-08-24 の「原則同じ条件」でその前提が変わったので、今はこちらが正。
  // 判定はプレイヤー側の窓1本(`counterWindowEnd`)。窓は指を離した瞬間に開くので、
  // **幻影より後に振った(=後出しした)プレイヤーだけが間に合う**=「後出しが勝つ」。
  const gNow = useGameStore.getState();
  const gt = gNow.gameTime;
  // ★SAME_ARENA §9: プレイヤーが紫(行動不能)中はカウンター判定を通さない(窓は紫入りで破棄済み+
  // 新しく開けない、の二重化。ここは三重目の保険=「紫→致命」がカウンターで潰れない)。
  if (!isPvpIncapacitated(gNow.player.pvpPosture, gt) && isCounterActive(gNow.player, Date.now())) {
    counteredByPlayer(bcx, bcy, player, sfx, patch, phantomId);
    o.onCountered?.();
    return 'countered';
  }
  // ★裁定①(社長2026-08-26): 幻影の近接にもクリを新設(記録どおりの武器クリ率で抽選=プレイヤーと対称)。
  // 旧「クリは近接では未適用(叩き台)」はこの裁定で置き換え。クリ成立=ダメージ×critMult+
  // 相手(プレイヤー)に2/3減速3秒(§9)。
  // ★検収監査 中⑥: クリ率は**プレイヤーの近接式のミラー**で組む(meleeHitCritChanceと同じ項:
  // 武器クリ率+本体critChance+対人トラップ+弁慶+ナイフマスター→ソフトキャップ§13-3d)。
  // 銃の式(phantomAtkMults=quickMag/装備クリが乗り・ソフトキャップ無し)を流用しない。
  // 対象がプレイヤーなので弱点/敵補正の項は無し(=対称)。
  const meleeW = actorMeleeFor(phantomId);
  const mActor = combatActorPlayer(phantomId);
  const meleeCritChance = meleeW !== undefined && mActor
    ? softCapCritChance(
        (meleeW.critChance ?? 0) + mActor.critChance
        + (isTrapDebuffed(gNow.player) ? TRAP_ROOT_CRIT_BONUS : 0)
        + skillBenkeiCritBonus(mActor, gt) + skillKnifeMasterMeleeCrit(mActor),
      )
    : 0;
  const mm = phantomAtkMults(phantomId, meleeW, gt); // critMult(クリ倍率)はここから(倍率の対称化は(B))
  const crit = Math.random() < meleeCritChance;
  let dmg = baseDamage * (o.mult ?? 1) * (crit ? mm.critMult : 1) * PVP_DAMAGE_SCALE;
  // ★SAME_ARENA §9: 紫中のプレイヤーへの近接=致命の一撃(×5+最大HP25%・裁定②)。
  const fatalHit = isPvpFatalTarget(gNow.player.pvpPosture, gt);
  if (fatalHit) dmg = pvpFatalDamage(dmg, gNow.player.maxHealth);
  const hpBefore = gNow.player.health;
  useGameStore.getState().damagePlayer(
    // 対人スケール(社長裁定2026-08-20)は上のdmgで適用済み。
    dmg, o.sourceLabel ?? guardianPhantomMeleeSource(), bcx, bcy, o.area ? undefined : GUARDIAN_PHANTOM_TYPE,
    // ★被弾反撃の相手(社長指示2026-10-10「幻影との戦いの近接後は反撃できない?できるようにして」)。
    // 旧: 対人の体勢と絡むので対象外にしていた。反撃の一撃は普通の近接と同じ関所(phantomGate の窓パリィ・対人体勢)を通る。
    undefined, o.moveKey, undefined, phantomId, o.area ? { type: GUARDIAN_PHANTOM_TYPE, id: phantomId } : undefined,
    // guardFrom=★格闘のレバーガードの「攻撃の向き」の基準(research/BRAWLER.md §12-1c)。この一撃の出どころ(近接=幻影の体・気功=爆心・跳びかかり=着地点)。
    { ...(o.knockback !== undefined ? { knockback: o.knockback } : {}), guardFrom: { x: bcx, y: bcy } },
  );
  // 被弾SEはここで鳴らす: damagePlayer 直呼びは「本当に何も出ない」前例がある(gameStore の注記)。
  const landed = useGameStore.getState().player.health < hpBefore;
  if (landed) {
    sfx.hurt();
    // ★社長指示2026-08-27「幻影戦での致命はちゃんと双方、KILL演出して。(ズームする方)」:
    // 幻影→プレイヤーの致命もプレイヤー→幻影と同じ演出(Kill!の赤い層+CD無視の最大ズーム)。
    if (fatalHit) showPvpFatalOnPlayerPresentation(pcx, pcy, gNow.player.y - 6);
    // ★SAME_ARENA §9: 有効打のみ体勢に響く——melee(0.04)の削り+クリなら2/3減速。致命なら満タン+daze2秒。
    useGameStore.setState(st => {
      if (fatalHit) {
        return { player: { ...st.player, pvpPosture: pvpAfterFatal(st.player.pvpPosture, st.gameTime) } };
      }
      const chipped = playerPvpChipPatch(st.player, 'melee', st.gameTime);
      const merged = crit
        ? { ...chipped, pvpPosture: markPvpCritSlow(chipped.pvpPosture ?? st.player.pvpPosture, st.gameTime) }
        : chipped;
      return { player: { ...st.player, ...merged } };
    });
  }
  return landed ? 'hit' : 'nodamage';
};

/** 弾を1発撃つ(全ボス共通の赤い二重丸=絵替えしない)。飛翔特性はプレイヤーの実弾と同じ共通ヘルパ。 */
const firePhantomShot = (
  phantom: Enemy, s: PhantomTickState, bcx: number, bcy: number, sfx: PhantomSfx, patch: Partial<Enemy>,
  newGameTime: number, rand: () => number,
): void => {
  const gun = s.gun;
  // 「リロード中/マガジン0は撃たない」(守護霊=プレイヤーと同じ息継ぎ)。頭脳側でも射程0で
  // 撃たせない形にしてあるが、**発射の入口でも閉じる**(2箇所のどちらが先に変わっても弾が漏れない)。
  // UNIQUE_WEAPONS.md §17-6(検収監査A-2の是正): 非投射武器は`nonProjectile`フラグ1本で判定。
  if (!gun || s.reloadingWeaponId !== '' || (gun.magazine ?? 0) <= 0 || gun.nonProjectile) return;
  // UNIQUE_WEAPONS.md §16-3b(検収B-2是正): 手動専用銃(シグナルランチャー)は守護霊/ボットと同じく
  // 既定の同カテゴリ銃(glauncher-t3)へ差し替えて撃つ。マガジン/クールダウンの帳簿は`gun`(写した
  // 実体=手動専用銃自身の数値)のまま進める——effGunはこの1発の「ダメージ・飛翔特性・クリ率」だけに使う
  // (buildGhostGunShotsと同じ役割分担。フォールバック先が無い=PHILLはeffGun===gunで従来どおり)。
  const effGun = isManualOnlyGunKey(gun.key) ? manualOnlyFallbackWeapon(gun) : gun;
  const st = useGameStore.getState();
  const p = st.player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  // UNIQUE_WEAPONS.md §16-2/§17-5(バッチC-2・ガンブレード): 幻影も至近モード域では「撃たないだけ」
  // (実装者の裁量・最終報告に記載。近接系の強攻撃ダメージ/ノックバック/heavy体勢削りは
  // プレイヤー本体だけが持つ)。bcx/bcy=幻影自身の中心(呼び出し元から受け取り済み)、
  // pcx/pcy=対象(プレイヤー)の中心。
  if (gun.key === GUNBLADE_WEAPON_KEY && Math.hypot(bcx - pcx, bcy - pcy) <= GUNBLADE_MELEE_RANGE_PX) return;
  const flight = projectileFlightStats(effGun);
  // ★SAME_ARENA O-2: クリ率も倍率も**プレイヤーと同じ純関数**で出す(主語=幻影の疑似Player)。
  // ビルドが無ければ従来どおり「武器の素のクリ率 × CRIT_DAMAGE_MULT・倍率1」=1bit不変。
  // 弾の見た目は変えない(全ボス共通の赤い二重丸=CLAUDE.mdの弾の文法)。
  const m = phantomAtkMults(phantom.id, effGun, newGameTime);
  // ★§13-3e クリ減衰(社長裁定2026-08-26・SAME_ARENA対称): 幻影の銃もプレイヤーと同じ減衰を受ける
  // (相手=プレイヤー1人・武器を持ち替えれば戻る)。発射時ロールなので時刻は発射時で近似。
  const crit = rand() < critDecayOnHit(`gp:${phantom.id}`, gun.key ?? 'gp-gun', newGameTime, m.critChance);
  st.addProjectile({
    ...createEnemyProjectile(
      phantom, p, pcx, pcy, bcx, bcy,
      // research/GROWTH.md v4: 幻影の銃にも育成の攻撃力を掛ける(スポーン時に焼いた倍率)。
      // 対人1/10(社長裁定2026-08-20)も弾の生成時に掛ける(被弾側=combatTickは共通経路なので触らない)。
      { speed: flight.speed, damage: Math.max(1, Math.round(
        effGun.damage * (crit ? m.critMult : 1) * m.outgoingMult * s.growthAtkMult * PVP_DAMAGE_SCALE,
      )), size: flight.size },
    ),
    // ★SAME_ARENA §9: クリ旗を弾に載せる(被弾側=combatTickが体勢削り(gun-crit)+2/3減速の合図に使う)。
    ...(crit ? { pvpCrit: true } : {}),
    pvpScaled: true, // 対人スケール焼き込み済み(打ち返されて自分に当たる時に2回掛けない)
  });
  s.gun = { ...gun, magazine: Math.max(0, (gun.magazine ?? 0) - 1), lastFired: Date.now() };
  patch.gpShotAt = newGameTime;
  patch.gpShotAngle = Math.atan2(pcy - bcy, pcx - bcx);
  sfx.shot(effGun.category ?? 'handgun', effGun.key ?? '');
};

/**
 * パリィ成立の合図(gameStore の phantomGate が立てた `gpParriedAt`)を消費して、
 * 成立の絵+カウンターされた側(プレイヤー)の中断/ノックバックを出す。
 * ★社長指示2026-08-27「体勢値だけ削れる」: 旧D3の「周期無視の即反撃」は撤去(実質カウンター確定
 * ダメージだった)。体勢0.20の削りは gameStore の gp.parried 側で適用済み。
 */
const consumePhantomParry = (
  phantom: Enemy, s: PhantomTickState, player: Player, bcx: number, bcy: number,
  sfx: PhantomSfx, _patch: Partial<Enemy>, _newGameTime: number,
): boolean => {
  const at = phantom.gpParriedAt;
  if (at === undefined || at <= s.lastParryConsumedAt) return false;
  s.lastParryConsumedAt = at;
  sfx.parry();
  const g = useGameStore.getState();
  // ★GHOST_BOSS.md v9 §3(社長指摘「カウンター取ったらカウンターのエフェクトは出ないとおかしい」):
  // 成立の絵は**プレイヤーのカウンター成立と同じ色文法**(青)+停止/揺れ/寄り(triggerHitImpact)。
  // 既存プールのみ・新規素材なし。SEは上の sfx.parry()('counter')のまま=二重に鳴らさない。
  // **弾かれた側=プレイヤーが得をする副作用**(コンボ加算・無敵付与・CDリファンド・成立打刻・
  // 計測notify)は1つも呼ばない(applyGhostCounterEffect の前例と同じ扱い)。
  g.spawnRing(bcx, bcy, 14, 135, 'rgba(56,189,248,0.9)', 3, 360);
  g.spawnBurst(bcx, bcy, '#38bdf8', 14);
  // glow も青文法の構成要素(検収監査v9指摘: 主語を持たない光なので callout と違い裁定不要)。
  // 半径43=守護霊成立(ghostCounterBlueLayer)と同じ。
  g.spawnGlow(bcx, bcy, 43, 'rgba(56,189,248,', 360);
  // 「Counter!」の文字も出す(社長裁定2026-08-20「幻影パリィにも文字出して」=v9未決の決着)。
  // 体裁はプレイヤー/守護霊成立と同値(combatTick 289 / ghostCounterBlueLayer)。
  g.spawnCallout(bcx, bcy - 12, 'Counter!', '#e0f2ff', { bg: 0x2563eb, holdMs: MELEE_FINISH_SLOW_HOLD_MS, duration: MELEE_FINISH_SLOW_MS });
  { const cl = counterClashPoint(bcx, bcy, player.x + player.width / 2, player.y + player.height / 2); g.spawnCounterShatter(cl.x, cl.y); } // 幻影が弾いた地点
  g.triggerHitImpact(COUNTER_HITSTOP_MS, COUNTER_SHAKE_MS, COUNTER_SHAKE_MAG, COUNTER_ZOOM_MAG, bcx, bcy);
  // ★v0.25.3665(社長報告「すごい距離から斬撃っぽいの」): パリィされるのは**分身・守護霊の近接**の
  // こともあり、その時プレイヤー本人は遠くにいる。反撃スイング(絵は距離無関係に出る)と
  // プレイヤーへの押し返しを距離ゲート無しで出すと、**遠距離のプレイヤーへ空振りの斬撃弧が飛ぶ+
  // 殴っていない本人が押される**という意味不明な絵になる。どちらも近接射程内の時だけ出す
  // (「見たまんまが当たり判定」文法。パリィ自体のスパーク・SEは幻影の位置の演出なので無条件)。
  // ★格闘の当たりを返した時(社長指示2026-11-26「格闘技はカウンターされるとノックバックで。」): 返された一撃はプレイヤー本人の格闘
  //   (triggerCounter の関所が同じ時刻を打つ)=距離の門は通さない(格闘の届く距離・ハンティング・5段目の突き抜けは近接の間合いより遠い)。
  const brawlerCountered = useGameStore.getState().player.brawlerCounteredAt === at;
  if (brawlerCountered || edgeDistTo(bcx, bcy, player) <= GP_T.melee.reach) {
    // ★カウンターされた側の扱い(社長指示2026-08-24「カウンターされた側はノックバックも敵と同じく」)。
    // 弾かれたのだから **前隙中の振りは出ない(中断)** し、**敵がカウンターされた時と同じ量**の
    // ノックバックを受ける(`KNOCKBACK_SPEED`/`KNOCKBACK_DURATION`)。旧実装は幻影専用の
    // 小さい叩き台(46px/…)だったので、対称性のために共通定数へ揃えた。
    // 格闘の技(連撃・技・飛び蹴りの連続・秘奥義・先行入力)も同じく断ち切る(空中なら落ちる=brawlerCounterInterrupt)。
    // 格闘の踏み込み・突き抜けの器も空ける(押しの方が強いが、押しが明けた後に残りの詰めが走らないように)。
    const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
    const dl = Math.max(0.001, Math.hypot(pcx - bcx, pcy - bcy));
    const kbNow = Date.now();
    useGameStore.setState(stt => ({ player: {
      ...stt.player,
      pendingSwingAt: 0, // 振りは出ない(中断)
      knockbackVx: ((pcx - bcx) / dl) * KNOCKBACK_SPEED,
      knockbackVy: ((pcy - bcy) / dl) * KNOCKBACK_SPEED,
      knockbackUntil: kbNow + KNOCKBACK_DURATION,
      knockbackMs: KNOCKBACK_DURATION,
      ...(brawlerCountered && stt.player.brawler ? {
        brawler: brawlerCounterInterrupt(stt.player.brawler, stt.gameTime),
        brawlerCounteredAt: undefined,
        lungeVx: 0, lungeVy: 0, lungeUntil: 0, lungeHoldUntil: 0,
      } : {}),
    } }));
    // ★社長指示2026-08-27「近接カウンターはカウンターされた側の体勢値だけ削れる」: 旧「周期無視の
    // 即反撃(swingPhantomMelee)」を撤去——KBと同フレームの即反撃は実質「カウンターの確定ダメージ」
    // だった。体勢0.20はパリィ成立時(gameStoreのgp.parried側)で削り済み。以後の攻撃は通常周期で。
  }
  return true;
};

// =================================================================================================
// 本体
// =================================================================================================
/**
 * 幻影1体を1tick進める。
 *
 * @param newGameTime シミュ時刻(ms)。周期タイマー・gp*打刻はこの時計。
 * @param nowMs       `Date.now()`。リロード・shove窓・decideGhost の内部CDはこの時計。
 * @param rand        [0,1) の乱数(テストで固定できるよう注入口。既定 Math.random)。
 */
// =================================================================================================
// 火炎放射器(UNIQUE_WEAPONS.md §17-6b P2〜P6): 溜め(紫の扇の予告・向き固定)→噴射(炎12回・向き固定)
// =================================================================================================

/** 溜め〜噴射を打ち切る(紫も同時に消える=描画は gpFlamerWindupAt を見ている)。 */
const abortPhantomFlamer = (phantom: Enemy, patch: Partial<Enemy>): void => {
  if (phantom.gpFlamerWindupAt === undefined) return;
  patch.gpFlamerWindupAt = undefined;
  patch.gpFlamerPulses = undefined;
};

/** 炎の扇(判定・紫の予告・第三者の当たりの全部が同じこの形)。 */
export const phantomFlamerFan = (cx: number, cy: number, angle: number): Extract<ThirdPartyShape, { kind: 'fan' }> => ({
  kind: 'fan', cx, cy, angle, halfArc: FLAMER_HALF_ANGLE_RAD, radius: FLAMER_RANGE_PX,
});

/** 幻影の炎の死因の文字。 */
export const phantomFlamerSource = (): string => `${phantomDisplayLabel()}の火炎`;

/**
 * 一続きの中で、予定時刻が来た炎を1回出す(1tickに1回まで=フレーム落ちでは一続きが少し延びるが、
 * 紫の縁はその間ずっと出ているので「紫が消えている間は当たらない」は崩れない)。
 */
const stepPhantomFlamer = (
  phantom: Enemy, s: PhantomTickState, bcx: number, bcy: number, sfx: PhantomSfx, patch: Partial<Enemy>,
  newGameTime: number, wallsNear: (cx: number, cy: number, pad: number) => Rect[],
): void => {
  const windupAt = phantom.gpFlamerWindupAt;
  if (windupAt === undefined) return;
  const done = phantom.gpFlamerPulses ?? 0;
  if (newGameTime < phantomFlamerPulseAt(windupAt, done)) return;
  const gun = s.gun;
  if (!gun || gun.key !== FLAMER_WEAPON_KEY || s.reloadingWeaponId !== '' || (gun.magazine ?? 0) <= 0) {
    abortPhantomFlamer(phantom, patch);
    return;
  }
  const angle = phantom.gpFlamerAngle ?? 0;
  const fan = phantomFlamerFan(bcx, bcy, angle);
  const m = phantomAtkMults(phantom.id, gun, newGameTime);
  // 量=プレイヤーの炎と同じ素の1回ぶん×幻影の倍率×育成×対人倍率。クリ無し(プレイヤーの炎の脈もクリ無し)。
  const dmg = gun.damage * m.outgoingMult * s.growthAtkMult * PVP_DAMAGE_SCALE;
  hitThirdParties(fan, dmg, phantom.id, `${GUARDIAN_PHANTOM_TYPE}:flamer`);
  const st = useGameStore.getState();
  const p = st.player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  const walls = wallsNear(bcx, bcy, FLAMER_RANGE_PX + 40);
  if (p.health > 0
    && shapeHitsCircle(fan, pcx, pcy, Math.max(p.width, p.height) / 2)
    && !(walls.length > 0 && segmentBlocked(bcx, bcy, pcx, pcy, walls))
    && !shieldGuardsPlayerLine(bcx, bcy, 'guardian-phantom')) {
    // 延焼は被弾無敵で弾かれた炎でも付ける(プレイヤーの炎も扇に入った全員に付ける)。強さは対人倍率ぶん。
    const burn = flamerBurnPatch(p, newGameTime, false, FLAMER_BURN_TICK_DAMAGE * PVP_DAMAGE_SCALE);
    useGameStore.setState(st2 => ({
      player: { ...st2.player, burnUntil: burn.burnUntil, burnDpsTick: burn.burnDpsTick, burnSourceId: phantom.id },
    }));
    const hpBefore = useGameStore.getState().player.health;
    // 怯ませない持続ダメージ(プレイヤーの炎が幻影に当たる時と同じ扱い)。damagerType は渡さない
    // (渡すと幻影の近接だけの「被弾無敵を素通り」に入る)。この幻影ごとの被弾無敵=1秒に1回まで。
    useGameStore.getState().damagePlayer(
      dmg, phantomFlamerSource(), undefined, undefined, undefined, undefined, undefined, phantom.id, undefined,
      { type: GUARDIAN_PHANTOM_TYPE, id: phantom.id }, { dot: true },
    );
    if (useGameStore.getState().player.health < hpBefore) sfx.hurt();
  }
  s.gun = { ...gun, magazine: Math.max(0, (gun.magazine ?? 0) - 1), lastFired: Date.now() };
  const pulses = done + 1;
  patch.gpFlamerLastPulseAt = newGameTime;
  if (done === 0) patch.gpFlamerSprayStartAt = newGameTime;
  if (pulses >= PHANTOM_FLAMER_PULSES) abortPhantomFlamer(phantom, patch); // 最後の炎=ここで紫の縁も消える
  else patch.gpFlamerPulses = pulses;
};

/**
 * §17-6b P5: プレイヤーの延焼(幻影の炎で付く)を500msごとに刻む。敵の延焼(tickBurningEnemies)と同じ間隔・
 * 同じ「持続ダメージ=怯まない」扱い。燃やした幻影ごとの被弾無敵で間引かれる(炎の脈と同じ相手)。
 * 幻影が倒れた後も燃え尽きるまで続く。
 */
export const tickPlayerFlamerBurn = (): void => {
  const st = useGameStore.getState();
  const p = st.player;
  if (p.burnUntil === undefined) return;
  const gt = st.gameTime;
  if (gt >= p.burnUntil || p.health <= 0) {
    useGameStore.setState(s2 => ({ player: { ...s2.player, burnUntil: undefined, burnDpsTick: undefined, lastBurnTickAt: undefined, burnSourceId: undefined } }));
    return;
  }
  if (gt - (p.lastBurnTickAt ?? -Infinity) < INCENDIARY_BURN_TICK_MS) return;
  useGameStore.setState(s2 => ({ player: { ...s2.player, lastBurnTickAt: gt } }));
  const dmg = p.burnDpsTick ?? 0;
  if (dmg <= 0) return;
  useGameStore.getState().damagePlayer(
    dmg, phantomFlamerSource(), undefined, undefined, undefined, undefined, undefined, p.burnSourceId, undefined,
    { type: GUARDIAN_PHANTOM_TYPE, id: p.burnSourceId }, { dot: true },
  );
};

/** 拳鬼の「レバー」(§16-10)を下ろす(動けない間はレバーガードを張れない)。書いてある時だけ書く。 */
const clearKenkiLever = (phantom: Enemy, patch: Partial<Enemy>): void => {
  if (phantom.gpLeverX !== undefined || phantom.gpLeverY !== undefined) { patch.gpLeverX = undefined; patch.gpLeverY = undefined; }
};
/** 格闘の幻影の出かかった行動を取り消す(紫・気絶・拘束・浮き)。印の無い幻影には何もしない。 */
const cancelPhantomBrawler = (phantom: Enemy, patch: Partial<Enemy>, gameTime: number, rt?: PhantomBrawlerRuntime): void => {
  clearKenkiLever(phantom, patch); // 動けない=レバーガードも張れない(research/BRAWLER_PHANTOM.md §16-10)
  if (rt) { kenkiRetreatStop(rt.mind); rt.counterKikoFollow = null; } // 下がりも打ち切る・カウンターマスターの気功の2発目も捨てる(プレイヤーの「撃てない時は残りごと捨てる」と同じ)
  // 跳びかかりの溜め(research/BRAWLER_PHANTOM.md §15)も出かかった行動として取り消す(跳んだ後・着地後は続ける)。
  if (phantom.phantomUnique === 'brawler' && phantom.aiPhase === 'crouch') {
    patch.aiPhase = undefined; patch.aiPhaseUntil = undefined; patch.bossState = 'chase';
  }
  // 技の予備動作(§16-5)も出かかった行動として取り消す(技は出ない・ポイントは払わない)。
  if (phantomBrawlerCancelPrep(rt, patch) && !isBrawlerBusy(phantom.phantomBrawler)) patch.bossState = 'chase';
  const b = phantom.phantomBrawler;
  if (!b || !isBrawlerBusy(b)) return;
  const next = phantomBrawlerCancelled(b);
  patch.phantomBrawler = next;
  patch.gpGuardUntil = undefined;
  patch.bossState = phantomBrawlerBossState(next, gameTime);
};

/**
 * 孫悟空(拳鬼)が技の最中か(utils/kenkiLeave の「2分で帰る」は、これが true の間は跳び始めない=殴っている途中で消さない)。
 * 段・技・踏み込み・跳びかかり(溜め・跳び・着地後)・技の予備動作・構えで受けて下がる間・固まり(気絶・拘束・浮き・食らい・紫)。
 * 届く距離の外の「様子見」と後ろへ下がる歩きは技ではない=含めない。
 */
export const phantomBrawlerMidAction = (phantom: Enemy, s: PhantomTickState, gameTime: number, nowMs: number): boolean =>
  isBrawlerBusy(phantom.phantomBrawler) || s.brawler?.move != null || s.brawler?.prep != null
  || (s.brawler != null && gameTime < s.brawler.guardKbUntil)
  || phantom.aiPhase === 'crouch' || phantom.aiPhase === 'jump' || phantom.aiPhase === 'recover'
  || isFrozen(phantom, gameTime, nowMs) || brawlerHeldNow(phantom, gameTime, nowMs)
  || isPvpIncapacitated(phantom.pvpPosture, gameTime);

/**
 * 汎用の幻影(phantomUnique なし)が技の最中か(utils/kenkiLeave の「2分で帰る」は、これが true の間は跳び始めない)。
 * 孫悟空と共通の分(固まり・紫・格闘の段)に加えて、近接の前隙(振り始め〜判定)・踏み込みの滑り・火炎放射の溜め〜噴射。
 * 銃の1発は一瞬なので含めない(リロードも技ではない)。
 */
export const phantomGenericMidAction = (phantom: Enemy, s: PhantomTickState, gameTime: number, nowMs: number): boolean =>
  phantomBrawlerMidAction(phantom, s, gameTime, nowMs)
  || phantom.gpPendingSwingAt !== undefined
  || phantom.gpFlamerWindupAt !== undefined
  || (phantom.knockbackShoveUntil ?? -Infinity) > nowMs;

export const runPhantomTick = (
  phantom: Enemy,
  s: PhantomTickState,
  newGameTime: number,
  deltaTime: number,
  moveSpeedMult: number,
  nowMs: number,
  sfx: PhantomSfx = NOOP_PHANTOM_SFX,
  rand: () => number = Math.random,
  // §17-6b: 炎を止める壁(useGameLoop の beamWalls=プレイヤーの炎と同じ壁)。既定=壁なし(テスト用)。
  wallsNear: (cx: number, cy: number, pad: number) => Rect[] = () => [],
): void => {
  const st0 = useGameStore.getState();
  const player = st0.player;
  // 個体が入れ替わった=スポーン。育成の攻撃力(research/GROWTH.md v4)はこの瞬間に1回だけ焼く。
  if (s.activeId !== phantom.id) {
    resetPhantomRunState(s);
    s.activeId = phantom.id;
    s.growthAtkMult = player.growthAtkMult ?? 1;
  }

  const bcx = phantom.x + phantom.width / 2, bcy = phantom.y + phantom.height / 2;
  const patch: Partial<Enemy> = {};

  // ★本編の孫悟空の「2分で跳んで帰る」(utils/kenkiLeave)の最中は頭脳も攻撃も止める(去り始めたら何もしない)。
  //   歩いていた勢いは慣性で落とす(瞬間停止にしない=CLAUDE.md 慣性MUST)。跳ぶ絵は描画側(kenkiLeavePose)。
  if (phantom.kenkiLeaveAt !== undefined) {
    const d = Math.exp(-deltaTime / 0.08);
    const nvx = (phantom.vx ?? 0) * d, nvy = (phantom.vy ?? 0) * d;
    if (Math.abs(nvx) > 1 || Math.abs(nvy) > 1) {
      const c = resolveMove(phantom.x + nvx * deltaTime, phantom.y + nvy * deltaTime, phantom);
      patch.x = c.x; patch.y = c.y;
    }
    patch.vx = Math.abs(nvx) > 1 ? nvx : 0; patch.vy = Math.abs(nvy) > 1 ? nvy : 0;
    abortPhantomFlamer(phantom, patch);
    clearKenkiLever(phantom, patch);
    patch.gpSubClaim = undefined;
    applyPatch(phantom.id, patch);
    return;
  }

  // ---- ★SAME_ARENA §9(対人体勢): 経過(紫明け=満タンへ/回復8秒後3%毎秒)+紫・daze中は完全停止 ----
  // 紫は専用フィールド(pvpPosture.breakUntil)。isFrozen(stun/root/lift)と混ぜない=トラップ拘束で
  // 致命が出る誤爆を構造的に防ぐ(§9)。被弾側の素通し(i-frame/パリィ無効)は phantomHitGate が持つ。
  {
    const pvpTick = tickPvpPosture(phantom.pvpPosture, newGameTime, deltaTime);
    if (pvpTick) patch.pvpPosture = pvpTick;
    if (isPvpIncapacitated(pvpTick ?? phantom.pvpPosture, newGameTime)) {
      // ★慣性MUST(検収監査 中⑤): 瞬間停止にせず、プレイヤーの紫(skaterStop型)と同じ
      // 「入力無視+残速度の減衰」で滑って止まる(tau≈50ms)。
      const d = Math.exp(-deltaTime / 0.05);
      const nvx = (phantom.vx ?? 0) * d, nvy = (phantom.vy ?? 0) * d;
      if (Math.abs(nvx) > 1 || Math.abs(nvy) > 1) {
        const c = resolveMove(phantom.x + nvx * deltaTime, phantom.y + nvy * deltaTime, phantom);
        patch.x = c.x; patch.y = c.y;
      }
      patch.vx = nvx; patch.vy = nvy;
      abortPhantomFlamer(phantom, patch); // §17-6b P6: 紫(体勢崩れ)で溜めも噴射も打ち切る
      cancelPhantomBrawler(phantom, patch, newGameTime, s.brawler); // 格闘の幻影: 出かかった行動を取り消す
      applyPatch(phantom.id, patch);
      return;
    }
  }

  /**
   * ★PACING_PUZZLE.md §16-H(社長指示2026-09-19「硬直中はタイマーがゼロのままストップ」)。
   * 幻影の内部CD(近接の周期・decideGhostのDate.now系CD・リロード)は `Enemy` ではなくこの state に
   * あるので、台帳が届かない。ここで1本預ける——**早期returnの手前**に置くこと(下の `isFrozen` で
   * 抜けた後だと、硬直が明けた最初のフレームに書き直しが走らない)。
   * 述語は全敵共通の `isEnemyFrozenForClocks`(ノックバックは含めない=H-4 (f)。
   * この型の `isFrozen` も元からノックバックを含んでいない=v6裁定1と同じ並び)。
   */
  tickModuleClockFreeze(s, [
    { key: 'nextMeleeAt', kind: 'deadline', base: 'game', get: () => s.nextMeleeAt, set: v => { s.nextMeleeAt = v; } },
    // 拳鬼の技の予備動作(research/BRAWLER_PHANTOM.md §16-7): 固まり・凍結の間は予備動作の時計も止める(明けたら残りから)。
    { key: 'brawler.prepUntil', kind: 'deadline', base: 'game', get: () => s.brawler?.prep?.until, set: v => { if (s.brawler?.prep) s.brawler.prep.until = v; } },
    { key: 'reloadEndsAt', kind: 'deadline', base: 'now', get: () => (s.reloadEndsAt > 0 ? s.reloadEndsAt : undefined), set: v => { s.reloadEndsAt = v; } },
    { key: 'ghost.lastShotAt', kind: 'start', base: 'now', get: () => (s.ghost.lastShotAt > 0 ? s.ghost.lastShotAt : undefined), set: v => { s.ghost.lastShotAt = v; } },
    { key: 'ghost.lastMeleeAt', kind: 'start', base: 'now', get: () => (s.ghost.lastMeleeAt > 0 ? s.ghost.lastMeleeAt : undefined), set: v => { s.ghost.lastMeleeAt = v; } },
  ], isEnemyFrozenForClocks(phantom, newGameTime, nowMs), newGameTime, nowMs);

  // ---- 気絶・拘束・浮き: 何もしない(★ノックバックは含めない=殴っても止まらない) ----------------
  if (isFrozen(phantom, newGameTime, nowMs)) { abortPhantomFlamer(phantom, patch); cancelPhantomBrawler(phantom, patch, newGameTime, s.brawler); applyPatch(phantom.id, patch); return; }
  // ★格闘の食らいの固まり(research/BRAWLER.md §11-1・社長指示2026-11-08「ボスも、雑魚と共通の止まりにしよう」): 止まるだけ
  //   (移動も撃ち始めもしない)。幻影には技の最中の概念が無いので、流しっぱなしの火炎放射だけは浮きと同じく打ち切る。
  if (brawlerHeldNow(phantom, newGameTime, nowMs)) {
    abortPhantomFlamer(phantom, patch);
    clearKenkiLever(phantom, patch); // 固まっている間はレバーガードを張れない(§16-10)
    // 格闘の幻影の戻り(硬直)を固めている間は、格闘の時計も止める=明けたら戻りの続きから(research/BRAWLER_PHANTOM.md §4-1)。
    // ★固まりの残りは2つの時計の長い方(壁時計の欄・確定の固まり=gameTime の欄・§19-3 ⑥)。
    if (phantom.phantomBrawler) {
      patch.phantomBrawler = phantomBrawlerHoldClock(phantom.phantomBrawler, newGameTime, brawlerHoldRemainMs(phantom, newGameTime, nowMs));
    }
    // 跳びかかりの着地後の停止(戻り=固まる区分)を固めている間は、その時計も止める(明けたら残りから)。
    if (phantom.phantomUnique === 'brawler' && phantom.aiPhase === 'recover' && phantom.aiPhaseUntil !== undefined) {
      patch.aiPhaseUntil = phantom.aiPhaseUntil + deltaTime * 1000;
    }
    applyPatch(phantom.id, patch);
    return;
  }

  // ---- パリィの即反撃(周期を無視した割り込み) ---------------------------------------------------
  const parried = consumePhantomParry(phantom, s, player, bcx, bcy, sfx, patch, newGameTime);
  if (parried) abortPhantomFlamer(phantom, patch); // §17-6b P6: パリィされたら打ち切る
  // カウンターマスター(記録にスキルがある幻影だけ・プレイヤーと同じ純関数・utils/actorCounterMaster): 成立(近接の窓・構えの受け・弾の打ち返し)の
  // 新しい打刻1つにつき1回、幻影自身の近接の周期・サブ・リロードを前倒し+覚醒の+30%+周りのプレイヤー・守護霊・英雄の吹き飛ばし(予告なし・同じフレームで1回)。
  {
    const cmAt = Math.max(phantom.gpParriedAt ?? -Infinity, phantom.gpBulletParriedAt ?? -Infinity);
    if (Number.isFinite(cmAt) && cmAt > (s.lastCounterMasterAt ?? -Infinity)) {
      s.lastCounterMasterAt = cmAt;
      applyPhantomCounterMaster(phantom.id, s, newGameTime, nowMs, phantom.phantomUnique === 'brawler');
    }
  }
  // 格闘の幻影: 構えで受けた時の絵の合図(guardHitAt)だけ打つ。★技ポイントの全回復は撤去(社長指示2026-11-10「まず格闘のカウンターをすると、
  // ポイント全回復 は削除」・research/BRAWLER_PHANTOM.md §16-9)。受けた後に拳鬼が大きく下がるのは制御(phantomBrawlerTick)の側。
  if (parried && phantom.phantomUnique === 'brawler' && phantom.phantomBrawler) {
    patch.phantomBrawler = { ...phantom.phantomBrawler, guardHitAt: Date.now() };
  }

  // ---- 銃の状態(リロード)を進める --------------------------------------------------------------
  stepPhantomGun(s, nowMs, phantom.id, phantom.gpTrapDebuffUntil ?? 0);
  // ★research/SAME_ARENA.md O-3: サブウェポン使用の**予約**。守護霊(G2.6)と同じ純関数・同じ考え方
  // (「CDが明けていて交戦中なら使う」)。実際の発動はサブ入口(useGameLoop)がCD明けに解決して
  // 予約を下ろす。頻度は**記録の癖**(profile.subUsesPerMin)=誰と戦っているかがここにも出る。
  // ★v0.25.3881: **持っていても幻影がまだ使えない種(白リスト外)しか無いなら予約しない**。
  // v0.25.3879 で白リストを入れた時の抜け——予約は「サブを使いたい」だけを見ていたので、
  // 設置系しか持っていない幻影は**予約を上げたまま永久に発動できず**、`gpLastSubUseAt` も
  // 更新されないので**毎tick予約し続ける**状態になっていた(実害は小さいが、予約が主語を
  // 押さえ続ける=将来の取り合いで事故る形)。使える種を1つも持っていないなら最初から予約しない。
  const canUseAnySub = (combatActorPlayer(phantom.id)?.subWeapons ?? []).some(k => phantomSupportsSub(k));
  if (canUseAnySub
    && !phantom.gpSubClaim
    && shouldGhostClaimSub(phantom.gpLastSubUseAt ?? 0, nowMs, phantomProfile().subUsesPerMin)) {
    patch.gpSubClaim = true;
  }

  // ---- 頭脳(★技中の概念が無くなったので毎tick呼ぶ=弾回避・危険記憶が常時効く) -------------------
  const decision = decidePhantom(phantom, s, player, st0.projectiles, newGameTime, nowMs);
  s.ghost.facing = decision.facing;
  s.ghost.lastShotAt = decision.lastShotAt;
  s.ghost.lastMeleeAt = decision.lastMeleeAt;
  s.ghost.counterPendingAt = decision.counterPendingAt;
  s.ghost.counterWillAttempt = decision.counterWillAttempt;
  s.ghost.lastCounterAttemptAt = decision.lastCounterAttemptAt;
  s.ghost.dangerSeenAt = decision.dangerSeenAt;
  s.ghost.dangerLastAt = decision.dangerLastAt;
  s.ghost.orbitSign = decision.orbitSign;
  // ★AI_HUMANIZE.md B3: マイクロリズムの持ち越し状態。
  s.ghost.microDrawIndex = decision.microDrawIndex;
  s.ghost.microIdleUntil = decision.microIdleUntil;
  s.ghost.microMeleeCooldownMs = decision.microMeleeCooldownMs;
  s.ghost.microDrawnDist = decision.microDrawnDist;
  s.ghost.microDrawnDistSig = decision.microDrawnDistSig;
  s.ghost.microOrbitRedrawAt = decision.microOrbitRedrawAt;
  s.ghost.microHitReactMode = decision.microHitReactMode;
  s.ghost.microHitReactUntil = decision.microHitReactUntil;
  s.ghost.microHitReactAnchor = decision.microHitReactAnchor;
  s.ghost.microPunishDelayUntil = decision.microPunishDelayUntil;
  s.ghost.microDecisionMode = decision.microDecisionMode;
  s.ghost.microDecisionUntil = decision.microDecisionUntil;
  // ★O-3b-2(SAME_ARENA §3-d-4): 援護射撃(support-sniper)の「移動中のみ進む」専用タイマーが読む
  // 主語判定。守護霊(ghostIsMoving)と同じしきい値・同じ純関数(ghostIsMovingNow)。
  patch.gpIsMoving = ghostIsMovingNow(decision.moveX, decision.moveY);

  // ---- 移動 ---------------------------------------------------------------------------------------
  // 押し道具(鞭・シールドバッシュ)の shove 窓の間は**自分の移動で x/y を上書きしない**
  // =押されるがままになる(プレイヤーも押し合いの対象になる世界=同条件の範囲内)。
  const shoved = nowMs < (phantom.knockbackShoveUntil ?? 0);
  // research/BRAWLER_PHANTOM.md: 格闘の幻影は行動中(段・技・踏み込み)は歩かない(格闘の硬直=プレイヤーと同じ)。
  const isBrawlerPhantom = phantom.phantomUnique === 'brawler';
  if (isBrawlerPhantom && !s.brawler) s.brawler = createPhantomBrawlerRuntime();
  // 届く距離の外の「様子見」(phantomBrawlerAi・社長指示2026-11-10「人間味を入れること」)の間も歩かない(速度は慣性で落ちる)。
  const brawlerBusy = isBrawlerPhantom && (isBrawlerBusy(phantom.phantomBrawler) || s.brawler?.move != null
    || (s.brawler != null && phantomBrawlerHolding(s.brawler.mind, newGameTime))
    // 跳びかかり(ハンターの跳びの流用・research/BRAWLER_PHANTOM.md §15)の溜め・跳び・着地後の停止の間も歩かない。
    || phantom.aiPhase === 'crouch' || phantom.aiPhase === 'jump' || phantom.aiPhase === 'recover'
    // 技の予備動作(§16-5)の間も歩かない(動かず・技は出ていない)。
    || s.brawler?.prep != null
    // 構えで受けて下がっている間(§16-9)も歩かない(壁で早く止まっても、下がり切る時間までは次の行動を始めない)。
    || (s.brawler != null && newGameTime < s.brawler.guardKbUntil));
  if (brawlerBusy) { decision.moveX = 0; decision.moveY = 0; }
  // ★後ろへ下がる歩き(レバーガード・research/BRAWLER_PHANTOM.md §16-10): 頭脳(phantomBrawlerAi)が下がると決めた短い間(300〜500ms)は、
  //   下がる向き(プレイヤーから離れる向き/弾の飛んできた向き)へ歩く。歩きの加減速は下の慣性のまま。動作の最中は下がらない。
  if (isBrawlerPhantom && s.brawler && !brawlerBusy && kenkiRetreating(s.brawler.mind, newGameTime)) {
    const rd = kenkiRetreatDirNow(s.brawler.mind, bcx, bcy, player.x + player.width / 2, player.y + player.height / 2);
    decision.moveX = rd.x; decision.moveY = rd.y;
  }
  if (!shoved) {
    // ★SAME_ARENA §9: クリ被弾の2/3減速(pvpMoveMult)。ボスのbossSlowUntil無視(D4)はそのまま。
    const dt = deltaTime * moveSpeedMult * phantomSlowMult(phantom, newGameTime) * pvpMoveMult(phantom.pvpPosture, newGameTime);
    // ★AI_HUMANIZE.md B3(§4「慣性」・CLAUDE.md動きの絶対ルール): 速度ベクトル状態(Enemy.vx/vy)を
    // 目標速度へイーズで近づける(旧: 方向が無ければ即vx=vy=0の瞬間停止=CLAUDE.md違反だった)。
    const gpSpeed = phantomMoveSpeed(phantom, newGameTime);
    const targetVx = decision.moveX * gpSpeed;
    const targetVy = decision.moveY * gpSpeed;
    const rawRamped = rampVelocity({ vx: phantom.vx ?? 0, vy: phantom.vy ?? 0 }, targetVx, targetVy, dt);
    // ★検収是正(中6): 停止判定閾値(4px/s)未満まで減衰したら即0へスナップする(漸近減衰の長い尾を
    // 切る=スナイパー「停止敵」ボーナスの判定が長く尾を引かない。ブール判定自体は既にそのtickで
    // 真になっている=旧`decision.moveX/Y===0`即ゼロとの差は同tick=1フレーム以内)。
    const ramped = snapStoppedVelocity(rawRamped);
    // ★検収是正(軽6): 実質静止(|v|が無視できるほど小さい)まで減衰したらresolveMove(衝突解決+
    // 行ける帯クランプ)自体を呼ばない旧来の節約へ復帰(同じ節約は上のPVP気絶枝[中⑤]が既に持っている
    // パターン=`Math.abs(nvx) > 1 || Math.abs(nvy) > 1`と同型)。
    if (Math.abs(ramped.vx) > 1 || Math.abs(ramped.vy) > 1) {
      const c = resolveMove(phantom.x + ramped.vx * dt, phantom.y + ramped.vy * dt, phantom);
      patch.x = c.x; patch.y = c.y;
    }
    patch.vx = ramped.vx; patch.vy = ramped.vy;
  }

  // ★B6(盾押し機構・research/AI_HUMANIZE.md §6・裁定済み#8): 幻影も自分の盾を押せる
  // (写しの口=プレイヤー/守護霊と同じ純関数)。所有者以外は押せない。敵は見ない=動く盾は
  // 従来どおり敵を押し出す(ブルドーザー存続)。
  // ★検収監査・軽6: 新たにgetState().projectilesを取り直さず、decidePhantomへ既に渡している
  // st0.projectiles(このtickの先頭で1回だけ取得済み)へ相乗りする(新規の毎フレーム走査を増やさない)。
  {
    const pnMoveDx = (patch.x ?? phantom.x) - phantom.x;
    const pnMoveDy = (patch.y ?? phantom.y) - phantom.y;
    if (pnMoveDx !== 0 || pnMoveDy !== 0) {
      const pnRect = {
        x: patch.x ?? phantom.x, y: patch.y ?? phantom.y, width: phantom.width, height: phantom.height,
      };
      for (const sh of st0.projectiles) {
        if (sh.weaponType !== 'shield') continue;
        if (sh.shieldOwnerKind !== 'phantom' || sh.shieldOwnerId !== phantom.id) continue;
        if (!rectsOverlap(pnRect, { x: sh.x, y: sh.y, width: sh.width, height: sh.height })) continue;
        const candidate = { x: sh.x + pnMoveDx, y: sh.y + pnMoveDy, width: sh.width, height: sh.height };
        const wallResolved = resolveShieldWalls(candidate);
        const placed = pushShieldRect(
          { x: wallResolved.x, y: wallResolved.y, width: sh.width, height: sh.height },
          shieldPlayableCtx(),
          sh.x,
        );
        useGameStore.setState(st => ({
          projectiles: st.projectiles.map(pr => pr.id === sh.id ? { ...pr, x: placed.x, y: placed.y } : pr),
        }));
      }
    }
  }

  // ---- 格闘の幻影(拳鬼): 銃と周期の近接の代わりに格闘の状態機械を回す(research/BRAWLER_PHANTOM.md §4) ----
  if (isBrawlerPhantom && s.brawler) {
    const actor = combatActorPlayer(phantom.id) ?? player;
    const stepBusy = stepPhantomBrawler({
      // 同じ tick で上が書いた格闘の状態(構えで受けた時の技ポイントの全回復)も渡す=下で上書きして消さない。
      phantom: { ...phantom, ...('x' in patch ? { x: patch.x! } : {}), ...('y' in patch ? { y: patch.y! } : {}),
        ...(patch.phantomBrawler ? { phantomBrawler: patch.phantomBrawler } : {}) },
      rt: s.brawler, player, projectiles: st0.projectiles, actor,
      profile: getPhantomIdentity()?.profile ?? strongestGuardian().profile,
      t: newGameTime, nowMs, deltaTime, rand, patch,
      baseDamage: phantomBrawlerDamage(s.growthAtkMult, phantom.id, phantomBrawlerDamageLevelOf(phantom)),
      land: (ox, oy, mult, o) => landPhantomMeleeOnPlayer(ox, oy, useGameStore.getState().player, sfx, patch, phantom.id,
        phantomBrawlerDamage(s.growthAtkMult, phantom.id, phantomBrawlerDamageLevelOf(phantom)), { mult, moveKey: o.moveKey, sourceLabel: o.sourceLabel, knockback: o.knockback, onCountered: o.onCountered, area: o.area }),
      resolveMove: (nx, ny) => resolveMove(nx, ny, phantom),
      // 縮地のきっかけ=カウンター成立(近接の窓・構えの受け=gpParriedAt / 弾の打ち返し=gpBulletParriedAt)。research/BRAWLER_PHANTOM.md §14。
      counterAt: Math.max(phantom.gpParriedAt ?? -Infinity, phantom.gpBulletParriedAt ?? -Infinity, patch.gpParriedAt ?? -Infinity, patch.gpBulletParriedAt ?? -Infinity),
      // 構えでプレイヤーの近接を受けた時刻(弾の打ち返しは含めない)=拳鬼が大きく下がるきっかけ(§16-9)。
      meleeCounterAt: Math.max(phantom.gpParriedAt ?? -Infinity, patch.gpParriedAt ?? -Infinity),
      shukuchiSfx: () => enqueueBrawlerSfx('whip-swing', 0.5, 1.4, 90),
      label: phantomDisplayLabel(),
    });
    // ★拳鬼の「レバー」(§16-10)= この tick に頭脳が決めた歩く向き。動作の最中(この tick に始めた段・技・予備動作・ステップ・跳びかかり・
    //   押されている最中も含む)・押し道具で押されている間・歩いていない時は下ろす。被弾の関所(gameStore.gatePhantomHit)がこれを読んで
    //   プレイヤーと同じ純関数(brawlerLeverGuard)でレバーガードを裁く。変わった時だけ書く。
    {
      const lever = kenkiLeverOf(decision.moveX, decision.moveY, brawlerBusy || stepBusy || shoved);
      if (phantom.gpLeverX !== lever?.x || phantom.gpLeverY !== lever?.y) { patch.gpLeverX = lever?.x; patch.gpLeverY = lever?.y; }
    }
    applyPatch(phantom.id, patch);
    return;
  }

  // ---- 銃撃(bossState 機械から独立。プレイヤーが移動しながら撃つのと同じ層) ----------------------
  // §17-6b P2: 火炎放射器は「撃つ」で溜めを始め(向きをプレイヤーへ固定)、以後は一続きが自分で進む。
  const flamerOn = !parried && phantom.gpFlamerWindupAt !== undefined;
  if (flamerOn) {
    stepPhantomFlamer(phantom, s, bcx, bcy, sfx, patch, newGameTime, wallsNear);
  } else if (decision.action === 'shoot') {
    if (s.gun?.key === FLAMER_WEAPON_KEY) {
      // 振りの前隙の最中は始めない(踏み込みで根元が滑る)。
      if (!s.reloadingWeaponId && (s.gun.magazine ?? 0) > 0 && phantom.gpPendingSwingAt === undefined) {
        patch.gpFlamerWindupAt = newGameTime;
        patch.gpFlamerPulses = 0;
        patch.gpFlamerAngle = Math.atan2((player.y + player.height / 2) - bcy, (player.x + player.width / 2) - bcx);
      }
    } else {
      firePhantomShot(phantom, s, bcx, bcy, sfx, patch, newGameTime, rand);
    }
  }
  // 溜め・噴射の間は振らない・踏み込まない(扇の根元が滑ると「紫を見て抜ける」が崩れる・P2)。
  const flamerBusy = ('gpFlamerWindupAt' in patch ? patch.gpFlamerWindupAt : phantom.gpFlamerWindupAt) !== undefined;

  // ---- 近接(即発ミラー・自前周期タイマー単独) -----------------------------------------------------
  // ★`decision.action==='melee'` は門番にしない: decideGhost が melee 意図を返すのは縁74px以内だけで、
  //   reach160の外側が死ぬ(GHOST_BOSS.md v6 2.)。距離は decideGhost へ注入したのと同じ edgeDistTo。
  // ★前隙(社長裁定2026-08-24・SAME_ARENA.md §7): 振り**始め**にカウンター窓(gpSwingAt)を開き、
  // 判定は MELEE_WINDUP_MS 後に解決する=プレイヤーと同条件。
  const canSwing = !parried && !flamerBusy && phantom.gpPendingSwingAt === undefined && newGameTime >= s.nextMeleeAt;
  // research/LUNGE_DODGE.md §4(段L3): 抜けの踏み込み(弾/詰め)。振りそのものなので届かなくても振る。
  const bulletAct = pickPhantomEscapeLunge(
    phantom, s, player, st0.projectiles, bcx, bcy,
    phantomMoveSpeed(phantom, newGameTime) * moveSpeedMult * phantomSlowMult(phantom, newGameTime) * pvpMoveMult(phantom.pvpPosture, newGameTime),
    newGameTime, nowMs, rand, canSwing,
  );
  const escapeDir = bulletAct?.kind === 'escape' ? bulletAct.dir : null;
  // GHOST_BOSS.md v10: 弾を打ち返すための振り=普通の振り(踏み込みはプレイヤーの方・間合いの外なら空振り=プレイヤーが弾を返す時と同じ操作)。
  const counterSwing = bulletAct?.kind === 'counter';
  // 間合いを理由に振るのは、間合いに入ってから人の反応の下限が経ってから(reachSwingReady)。
  const reachGate = reachSwingReady(edgeDistTo(bcx, bcy, player) <= GP_T.melee.reach, s.reachEnteredAt, newGameTime, phantomProfile().reactionMs);
  s.reachEnteredAt = reachGate.enteredAt;
  if (canSwing && (escapeDir !== null || counterSwing || reachGate.ready)) {
    // 振り始め: 窓・絵・SE だけ(プレイヤーの beginMeleeSwing と同じ分割)。
    patch.gpSwingAt = newGameTime;
    patch.gpSwingAngle = Math.atan2((player.y + player.height / 2) - bcy, (player.x + player.width / 2) - bcx);
    patch.gpPendingSwingAt = newGameTime;
    // ★踏み込み(社長裁定2026-08-24・同条件原則): プレイヤーと**同じ距離・同じ時間**で、
    // 振る向き(=プレイヤーの方)へ短く鋭く滑る。無敵は無い。減衰は敵共通のノックバックの器
    // (knockbackVx/Vy/Until)へ載せる=updateEnemies 側の壁・「行ける帯」のクランプをそのまま通る
    // (v0.25.3875 で帯クランプを足した経路。自前で座標を書くとまた同じ穴を開ける)。
    {
      const lspd = knockbackSpeedFor(meleeLungePx(combatActorPlayer(phantom.id) ?? player), MELEE_LUNGE_MS);
      // 抜けの踏み込みは滑る向きだけ抜ける向き(振る向き=当たりはプレイヤーの方のまま・§4-3)。
      const la = escapeDir ? Math.atan2(escapeDir.y, escapeDir.x) : (patch.gpSwingAngle ?? 0);
      patch.gpLungeAngle = escapeDir ? la : undefined; // 描画の踏み込みも滑る向きへ(体と絵が割れない)
      const lnow = Date.now();
      patch.knockbackVx = Math.cos(la) * lspd;
      patch.knockbackVy = Math.sin(la) * lspd;
      patch.knockbackUntil = lnow + MELEE_LUNGE_MS;
      patch.knockbackShoveUntil = lnow + MELEE_LUNGE_MS; // ボス扱いの押しガードを自前の踏み込みには開ける
    }
    s.nextMeleeAt = newGameTime + PHANTOM_MELEE_PERIOD_MS;
  }
  // 前隙の解決(カウンターされていれば gpPendingSwingAt は既に消えている=ここへ来ない)。
  const pend = phantom.gpPendingSwingAt;
  if (pend !== undefined && newGameTime - pend >= MELEE_WINDUP_MS) {
    patch.gpPendingSwingAt = undefined;
    swingPhantomMelee(bcx, bcy, player, sfx, patch, newGameTime, s.growthAtkMult, phantom.id);
    // ★O-3b-2(SAME_ARENA §3-d-4「そのままの仕様で」): 分身(shadow-clone)は近接スイングへ
    // 相乗りする「相乗り型サブ」——プレイヤーの triggerCounter / 守護霊の fireGhostMeleeSwingSubs
    // が通るのと**同じ1本**(spawnShadowCloneOnSwing)。プレイヤー/守護霊もヒット結果を見ずに
    // 毎スイングで通しているので、ここも swingPhantomMelee の結果(命中/カウンター)を見ない。
    const cloneActor = combatActorPlayer(phantom.id);
    if (cloneActor) {
      spawnShadowCloneOnSwing(
        () => useGameStore.getState(), cloneActor,
        phantomAsOwner(phantom, { x: s.ghost.facing, y: 0 }), newGameTime,
      );
    }
  }

  applyPatch(phantom.id, patch);
};

/** 盤面から幻影を1体拾う(pickActiveBounty と同じ作法・通常運用は同時1体)。 */
export const pickActivePhantom = (enemies: readonly Enemy[]): Enemy | undefined =>
  enemies.find(e => e.type === GUARDIAN_PHANTOM_TYPE);
