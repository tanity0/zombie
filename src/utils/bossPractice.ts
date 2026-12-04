// ボスラッシュ(練習モード)の台帳と判定。BOSS_MAKER.md §20。
//
// 社長仕様: 「ラッシュは連戦じゃない。1体」「一度ステージで出会ったことがあれば解放される。
// 練習モードの位置づけ」「死神とハンターはボスに含まない」「ステージボスは全員含める」。
//
// ★このモジュールが持つのは**台帳と判定だけ**。UIは components/BossRush.tsx、
//   遭遇の記録は utils/bossEncounter.ts。ボスの挙動・HP・技には一切触らない。
import { HERO_MAX_HP } from './heroScript';
import type { CharacterClass, EnemyType } from '../types/game';
import { bossCutinName } from '../data/bossCutin';
import { GHOST_DOSSIER_SLOTS, type GhostDossierSlot } from './ghostDossier';
import { stageIdForGateBoss } from '../config/gateBoss';
import { getStage, STAGES } from '../data/campaign';
import {
  STAGE_BOSS_HEALTH_BY_STAGE, GATE_BOSS_HEALTH, HIDDEN_BOSS_HEALTH, guardianPhantomHealth,
} from '../config/bossHealth';
// research/GHOST_BOSS.md(幻影): 表示名の出どころ=守護霊台帳の人物名(名前を写経しない)。
import { strongestGuardian } from '../data/fixedGuardians';
import { uniquePhantomSpec } from '../data/uniquePhantoms';
// ★research/GROWTH.md v4「唯一の例外=ラン外のメニュー表示」: 出撃前は焼き値が存在しないので、
// 幻影HPの**表示に限り**有効段数を直読みする。読み先は保存を読む純関数だけ(store経由は
// gameStore → bossPractice の循環importになるので不可)。ゲームプレイの参照は焼き値のみ。
import { PLAYER_PROFILES } from '../data/playerProfiles';
import { activeUpgradeLevel, growthMaxHpBonus, loadPlayerUpgrades } from './playerUpgrades';
import { isBountyType } from './enemyUtils';
// ★HP基準値は依存ゼロの葉(bountyDims.ts)から直接読む。bountyTick.ts経由にすると
// 「gameStore → bossPractice → bountyTick → gameStore」の循環importになる(v0.25.3390の教訓と同型)。
import { BOUNTY_BASE_HP, MUTANT_FIELD_BASE_HP, WRAITH_BASE_HP } from './bountyDims';
import { GLEN_FORM1_HP_MULT } from './glenChain';
// research/STAGE_DIFFICULTY.md: ステージ難度の階段(HP係数)。**生の台帳を直接読む**——表示は常に
// 「プレイヤーが見る実戦の値」で、計測路の中立化(utils/stageDiffMults)は一覧を出さない場面の話なので
// ここでは通さない。config/stageDifficulty.ts は依存ゼロの葉=循環importにならない。
import { BOUNTY_HOME_STAGE } from '../config/stageDifficulty';
import { isUnlockAllOn } from './unlockAll';
import { LAKE_RARE_ENCOUNTER_KEY } from './lakeRare'; // 湖の主の出会いの記録のキー(本編の初浮上・撃破で付く)
import { registerNoProgressChecker } from './noProgressGate'; // 依存ゼロの葉
import { isDpsSimRun } from './dpsSimFlag'; // DPSシミュレーションモード(依存ゼロの葉) // 開発用「すべて解放」(対策室の枠を全部えらべる。遭遇記録は書き換えない)

// ---------------------------------------------------------------------------------------------
// 出撃の種類(ランのフラグ)
// ---------------------------------------------------------------------------------------------
const param = (k: string): string | null =>
  typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(k);

/**
 * 練習ラン(ボスラッシュ)か。**モジュールロード時に1回だけ**読む(他のデバッグフラグと同じ作法)。
 *
 * ★`BOSS_TEST_RUN` に相乗りしない理由(BOSS_MAKER.md §20-6-a): `giantbat@stage-7 / @stage-ex1` は
 * **強制出現パラメータ無しで出撃する**(storyBoss経路で勝手に出るため)ので、相乗りだと
 * **枠によって安全弁が効いたり効かなかったりする**。進行を止める判定は必ずこの1つで行う。
 */
// URL経由の練習(直リンク/テスト用)。**通常の導線はURLを使わない**(下記 beginPracticeRun)。
export const PRACTICE_RUN_URL = param('practice') === '1';

// ---------------------------------------------------------------------------------------------
// ★実行中の練習ラン(v0.25.2862・社長指摘「この導線おかしいでしょ。ゲームからそのまま
//   シームレスに戦闘に入らないと」)
//
// 旧実装は出撃を `window.location.search` の差し替え=**ページ再読込**で行っていた。
// 強制出現フラグ(`?castlenow` 等)が useGameLoop の**モジュールロード時定数**だったため。
// 結果、メニューから戦闘へ入るのに「全画面リロード → 起動ローディング」を挟んでいた。
// ⇒ **練習ランの指定を実行時の状態に持ち替える**。通常の出撃(`startGame`)と同じ経路で入るので
//   リロードは起きない。URL版(`?practice=1`)は直リンク用に残す。
// ※ボスメーカー(別ページ)は引き続きURL方式(あちらは入口ごと分かれているので再読込で構わない)。
let activeSlot: PracticeSlot | null = null;

/** 練習ランに入る。`restore` は終了時に呼び出し側へ返す「元に戻すための値」。 */
export const beginPracticeRun = (slot: PracticeSlot, restore: PracticeRestore): void => {
  activeSlot = slot;
  practiceRestore = restore;
};
/** 練習ランを抜ける。呼び出し側は返り値で選択状態を元に戻す。 */
export const endPracticeRun = (): PracticeRestore | null => {
  const r = practiceRestore;
  activeSlot = null;
  practiceRestore = null;
  return r;
};
export interface PracticeRestore { stageId: string; mission: string; free: boolean }
let practiceRestore: PracticeRestore | null = null;

/** いま練習ラン中か(実行時の指定 or URL直リンク)。 */
export const isPracticeRun = (): boolean => activeSlot !== null || PRACTICE_RUN_URL;

// ★社長指示2026-09-05「ストーリーモード以外は全て練習なので何も手に入ってはいけない。年表にも載らない」。
// フリー(周回)出撃やボス戦テストも「練習」として扱い、**進行の書き込みを丸ごと止める**
// (実際に止めるのは practiceGuard.ts の関所)。
// ★なぜ「ラン中だけ」の旗にするのか: フリー出撃の旗(`getSelectedFreeMode`)は**メニューで選んだまま
// 端末に残る**ので、それを直接見て封じると**タイトルに戻った後の購入・装備設定・設定変更まで飲まれる**。
// よって「今このランがストーリーではない」を**出撃中だけ**立てる。立てる/降ろすのは App の1箇所。
let noProgressRun = false;
/** 出撃が「ストーリーではない」かを設定する(App: gameState の遷移で1箇所から呼ぶ)。 */
export const setNoProgressRun = (on: boolean): void => { noProgressRun = on; };
/** 進行を1つも残してはいけない出撃か(練習ラン ∪ ストーリー以外の出撃)。 */
// ★DPSシミュレーションモード(開発用・research/DPS_SIM_PLAN.md 監査の反映 1)も記録の関所に入れる。
export const isNoProgressRun = (): boolean => isPracticeRun() || noProgressRun || isDpsSimRun();
registerNoProgressChecker(isNoProgressRun); // 葉(noProgressGate)へ登録=playerTraits が循環importなしで読む

/**
 * 練習で狙っているボスの型(`?practiceboss=`)。**「ラッシュは1体」(社長)の実現に使う。**
 * 練習ランは `?nospawn=1` を必ず付けて雑魚も他のボスも止めるが、**城ボス/ストーリーボスを
 * 練習する時だけは nospawn を上書きして出す**必要があるので、その判定にこれを使う。
 */
const PRACTICE_BOSS_URL: EnemyType | null = (param('practiceboss') as EnemyType | null) || null;
/** 練習で狙っているボスの型。 */
export const practiceBossType = (): EnemyType | null => activeSlot?.bossType ?? PRACTICE_BOSS_URL;
/** 現在選択中の練習枠。リザルトの形態名・専用アイコンにも同じ指定を渡す。 */
export const practiceActiveSlot = (): PracticeSlot | null => activeSlot;
/** グレン第二形態を最初から出すか(glenForm===2 の個体をフルHPでスポーン)。
 * ★v0.25.3600「合体」裁定でメニューの第二形態枠は撤去済み=通常の練習は常に形態1から。
 * 開発用の直リンク `?practice=1&practicephase=2` だけがこの経路を使う。 */
export const practiceWantsGlenForm2 = (): boolean =>
  activeSlot?.glenForm2 === true || (PRACTICE_RUN_URL && param('practicephase') === '2');
/** 練習の狙いが城ボス(giantbat)か。城ボス/ストーリーボスの湧きを nospawn より優先させる。 */
export const practiceWantsCastleBoss = (): boolean => isPracticeRun() && practiceBossType() === 'giantbat';
/**
 * 練習が指定の強制出現パラメータを要求しているか。
 * useGameLoop の各湧きゲートは `既存の?フラグ || practiceForces('...')` で読む
 * (=**既存のURL経路は一切変えない**。練習はそこへ相乗りするだけ)。
 */
export const practiceForces = (p: Exclude<PracticeParam, null>): boolean => {
  if (activeSlot) return activeSlot.param === p;
  return PRACTICE_RUN_URL && param(p) === '1';
};

/** 練習 or 開発用ボス戦テスト(遭遇を記録してはいけないラン)。 */
export const isBossTestOrPracticeRun = (): boolean =>
  isPracticeRun()
  // 亡霊・宇宙飛行群・湖の主の確認用の枠も開発用(出会い・倒した記録を書かない・research/LAKE_LORD.md 品質監査 A8)。
  || ['bossnow', 'idolnow', 'gateboss', 'castlenow', 'bossmaker', 'wraithnow', 'astronow', 'lakenow'].some(k => param(k) === '1');

// ---------------------------------------------------------------------------------------------
// 台帳: 守護霊メニューと同じ基礎台帳(GHOST_DOSSIER_SLOTS)+形態別の派生枠
// ---------------------------------------------------------------------------------------------
/** 出撃のさせ方。`param=null` = 強制出現パラメータ不要(ステージへ出撃すれば勝手に出る)。 */
export type PracticeParam = 'castlenow' | 'gateboss' | 'bossnow' | 'idolnow' | 'bountynow' | 'phantomnow' | 'brawlerphantomnow' | 'phillnow' | 'heronow' | 'libertynow' | 'astronow' | 'wraithnow' | 'lakenow' | 'scarecrownow' | null;

export interface PracticeSlot {
  slotKey: string;              // 基本はGHOST_DOSSIER_SLOTS.slotKeyと同一。形態別掲載だけ固有キー。
  /** 遭遇解放に使う本編側の枠。形態別の掲載枠は第一形態と同じ遭遇記録を共有する。 */
  encounterSlotKey: string;
  bossType: EnemyType;
  stageId: string;              // 出撃先
  param: PracticeParam;
  /** 一覧・リザルトだけで使う固有名。未指定なら従来の enemyDeathLabel。 */
  label?: string;
  /** グレン第二形態を最初から出す枠。★v0.25.3600「合体」裁定でメニューからは撤去済み
   * (どの枠も設定しない)。型と描画分岐(BossRush/PracticeResultのphase2アイコン)は
   * 開発用直リンク `?practicephase=2` のために残している。 */
  glenForm2?: boolean;
  /** 本編で遭遇し得るか。false = 現状どこにも置かれていない(社長裁定§20-10: 「?」のまま並べる)。 */
  reachable: boolean;
  /**
   * research/GHOST_BOSS.md: **本編の遭遇記録を待たずに最初から選べる枠**。
   *
   * なぜ要るか: 対策室の解放は「一度ステージで出会っていること」(encounterSlotKey の遭遇記録)が
   * 条件だが、幻影は**本編のどこにも置かれていない**ので、その輪だけでは永久に開かない。
   * 遭遇記録の掟そのものは触らず(既存ボスの解放条件は1bitも変えない)、この枠だけを別の入口で開ける。
   */
  alwaysUnlocked?: true;
}

/** その枠が今えらべるか(遭遇記録 or 常時解放 or 開発用「すべて解放」)。**画面と台帳テストが同じ1本を見る**。 */
export const practiceSlotUnlocked = (slot: PracticeSlot, encountered: ReadonlySet<string>): boolean =>
  slot.alwaysUnlocked === true || encountered.has(slot.encounterSlotKey) || isUnlockAllOn();

// 城ボスの湧きゲート(useGameLoop)は `!labTheme && !storyBoss` を要求する。
// よって `castlenow` が効くのは**その両方に当たらないステージだけ**。
// storyBoss ステージ(7)は castlenow が効かない代わりに**storyBoss経路で勝手に出る**ので
// パラメータ不要。lab ステージ(2)は**本編にも城ボスが存在しない**=どうやっても出ない。
// ★PACING_PUZZLE.md §10-12#4(フィル): stage-ex1の旧EXボス(giantbat流用)は廃止。stage-ex1は
// GHOST_DOSSIER_SLOTSからgiantbat枠自体を外した(phillbossへ置換)ので、ここへ'stage-ex1'が
// 渡ってくることはもう無い。
const castleSortie = (stageId: string): { param: PracticeParam; reachable: boolean } => {
  const st = getStage(stageId);
  if (st?.theme === 'lab') return { param: null, reachable: false }; // stage-2: 城ボス不在
  if (st?.storyBossOnly) return { param: null, reachable: true };    // stage-7: 勝手に出る
  return { param: 'castlenow', reachable: true };
};

/** 裏ボス型 → そのボスが置かれているステージID(campaign.hiddenBoss の逆引き)。 */
const stageIdForHiddenBoss = (bossType: EnemyType): string | null =>
  STAGES.find(s => s.hiddenBoss === bossType)?.id ?? null;

const toPracticeSlot = (slot: GhostDossierSlot): PracticeSlot => {
  if (slot.bossType === 'giantbat') {
    const stageId = slot.stageId ?? 'stage-1';
    const { param: p, reachable } = castleSortie(stageId);
    // 表示名はカットインと同じ台帳(src/data/bossCutin.ts)を引く。台帳に無いステージの城ボス=
    // 実装してないボスなので「?」(社長指示2026-08-07「実装してないボスは、ボスモードでもどこでも?に
    // しといて」)。該当: stage-2(城ボス不在)。stage-ex1は§10-12#4で旧EX(giantbat流用)を廃止=
    // このgiantbat分岐にstage-ex1が渡ることはもう無い(phillboss分岐へ移った)。
    return {
      slotKey: slot.slotKey, encounterSlotKey: slot.slotKey, bossType: 'giantbat', stageId, param: p, reachable,
      label: bossCutinName('giantbat', stageId) ?? '?',
    };
  }
  if (slot.bossType === 'idol') {
    return { slotKey: slot.slotKey, encounterSlotKey: slot.slotKey, bossType: 'idol', stageId: 'stage-2', param: 'idolnow', reachable: true };
  }
  // PACING_PUZZLE.md §10(EXボス「フィル(変異体)」): ゲート2ボスではない最奥ボス。出現は
  // gate2Cleared+深度トリガ(useGameLoop)なので、練習では強制出現(?phillnow=1)で直行させる。
  if (slot.bossType === 'phillboss') {
    return { slotKey: slot.slotKey, encounterSlotKey: slot.slotKey, bossType: 'phillboss', stageId: 'stage-ex1', param: 'phillnow', reachable: true };
  }
  const gateStage = stageIdForGateBoss(slot.bossType);
  if (gateStage) {
    // ゲート2の自然発火は `!storyBoss` を要求し、洋館通路(stage-6)は予約ごとスキップされる。
    // PACING_PUZZLE.md §10-12#2/§10-14#9(ゲートボス交換): stage-6=acrasiel / stage-ex1=suriel
    // (交換前はこの逆だった)。交換後も**stage-6側に置かれた天使が1体、本編では遭遇不能のまま**
    // (交換前後で不変。R9)——それが acrasiel に入れ替わっただけ。
    const st = getStage(gateStage);
    const reachable = !st?.storyBossOnly && gateStage !== 'stage-6';
    return { slotKey: slot.slotKey, encounterSlotKey: slot.slotKey, bossType: slot.bossType, stageId: gateStage, param: 'gateboss', reachable };
  }
  const hiddenStage = stageIdForHiddenBoss(slot.bossType);
  if (hiddenStage) {
    return { slotKey: slot.slotKey, encounterSlotKey: slot.slotKey, bossType: slot.bossType, stageId: hiddenStage, param: 'bossnow', reachable: true };
  }
  // 台帳に載っているのに出撃先が引けない = 表のズレ。テストで落とす(黙って既定に寄せない)。
  throw new Error(`bossPractice: 出撃先を解決できない枠 "${slot.slotKey}"`);
};

/**
 * ボスラッシュに並ぶ枠。守護霊メニューと同じ順・粒度。
 * ★グレン第二形態の独立枠(v0.25.3029「二体」時代の 'giantbat@stage-7:phase2')は
 * 社長裁定v0.25.3600「第二形態は第一形態と合体させて。第一倒したら第二に移行」で撤去。
 * 本編と同じ流れ(形態1討伐→アテンション明けに形態2が同位置に湧く)を練習でもそのまま踏む。
 * 形態2だけを直接練習したい時は開発用の直リンク `?practice=1&practicephase=2` が残っている。
 */
// 研究所跡(stage-2)の城ボス枠は並べない(本編にボスが居ない=社長指示2026-10-29「MAIN のPHILL研究所はボスいないはず」。
// v§20-10 の裁定は「?」のまま並べる、だった)。守護霊の記録・ガントレット側の台帳(GHOST_DOSSIER_SLOTS)は触らない。
export const PRACTICE_HIDDEN_SLOT_KEYS: readonly string[] = ['giantbat@stage-2'];
const GHOST_DERIVED_SLOTS: readonly PracticeSlot[] = GHOST_DOSSIER_SLOTS.filter(s => !PRACTICE_HIDDEN_SLOT_KEYS.includes(s.slotKey)).map(toPracticeSlot);

// ---------------------------------------------------------------------------------------------
// §6.38 掲載裁定: 賞金首4種(GHOST_DOSSIER_SLOTS由来ではない独立追記枠)。
// 解放は本編遭遇と共有する既存規約に乗せる——encounterSlotKey=bossType文字列そのものは
// bossStyleSlotKey()(src/utils/ghostSlot.ts)がgiantbat以外の型に対して返すキーと同一形式
// (isEngageableBossに賞金首4型が既に入っているので、directorTick.tsのengagedBossSlotKeys→
// markBossesEncounteredが本編交戦開始時にこのキーをそのまま記録する。追加配線は不要)。
// 出撃先=**生息ステージ**(BOUNTY_HOME_STAGE・社長報告2026-08-20「難易度補正、ボスモードに
// 入ってない」への修正)。旧v6 B-5では stage-1 固定(裁定理由は「lab/corridorではない野外」で、
// 生息ステージも全て野外=理由は満たしたまま)。難度階段(v3676)で賞金首がステージ固有になった後も
// 練習だけ stage-1=係数×1.0 で出ており、実戦(S3:1.2/S4:1.4/S5:1.6)と強さが食い違っていた。
// 出撃先を生息地にすれば背景・出る場所が実戦と一致する。※体力の係数は research/MASTERY.md v2 §6 から練習ランでは
// 掛けない(1.0=台帳の値)。HP一覧も係数なし(下の practiceBossHealth)。
// デバッグ強制出現は`?bountynow=1`相乗り(useGameLoop.tsのFORCE_BOUNTY判定がpracticeForces('bountynow')を見る)。
const BOUNTY_PRACTICE_LABEL: Record<'bounty-ranged' | 'bounty-melee' | 'bounty-balance' | 'bounty-maiko', string> = {
  'bounty-ranged': 'バス停',
  'bounty-melee': '馬乗り',
  'bounty-balance': '鋏',
  'bounty-maiko': '舞妓',
};
const BOUNTY_PRACTICE_TYPES = ['bounty-ranged', 'bounty-melee', 'bounty-balance', 'bounty-maiko'] as const;
const BOUNTY_PRACTICE_SLOTS: readonly PracticeSlot[] = BOUNTY_PRACTICE_TYPES.map(t => ({
  slotKey: `${t}@practice`,
  encounterSlotKey: t,
  bossType: t,
  stageId: BOUNTY_HOME_STAGE[t] ?? 'stage-1', // 生息ステージへ出撃=実戦と同じ難度係数が乗る
  param: 'bountynow',
  label: BOUNTY_PRACTICE_LABEL[t],
  reachable: true,
}));

// ---------------------------------------------------------------------------------------------
// research/GHOST_BOSS.md(守護霊ボス「幻影」): 独立枠1つ・新カテゴリ 'duel'(「決闘」)。
// 一覧の**最下段**(実験枠なので既存ボス群の後ろ)。出撃先=stage-1(lab/corridorではない野外)、
// 強制出現は専用パラメータ `?phantomnow=1` へ相乗り(useGameLoop.ts の FORCE_PHANTOM)。
// 表示名は台帳の人物名から組む(名前の出どころを2箇所に持たない)。
// ---------------------------------------------------------------------------------------------
export const GUARDIAN_PHANTOM_SLOT_KEY = 'guardian-phantom@practice';
/** 一覧・リザルト・頭上ラベルの表示名。**唯一の出どころ**(pixiSceneもここを読む)。 */
export const GUARDIAN_PHANTOM_LABEL = `${strongestGuardian().name}(幻影)`;
/**
 * ★ボスモード(練習一覧)の表示名(社長指示2026-08-23)。**人物名を出さない**=中身は毎回ちがう人物
 * (SAME_ARENA O-5)なので、一覧で特定の名前を名乗ると嘘になる。
 */
export const GUARDIAN_PHANTOM_PRACTICE_LABEL = '幻影';
/** 立ち絵に使うクラス(台帳の最強データのクラス。**唯一の出どころ**=pixiSceneもここを読む)。 */
export const GUARDIAN_PHANTOM_CLASS: CharacterClass = strongestGuardian().classId;
const GUARDIAN_PHANTOM_SLOT: PracticeSlot = {
  slotKey: GUARDIAN_PHANTOM_SLOT_KEY,
  // 本編に居ない相手なので遭遇記録は一生付かない。キーは型文字列の規約に揃えておく(将来
  // 本編へ置かれたら既存の遭遇配線がそのまま効く)が、解放は alwaysUnlocked が担う。
  encounterSlotKey: 'guardian-phantom',
  bossType: 'guardian-phantom',
  stageId: 'stage-1',
  param: 'phantomnow',
  // ★社長指示2026-08-23「ボスモードの鴉の名前を幻影に」: **一覧では人物名を出さず「幻影」**。
  // research/SAME_ARENA.md O-5 で**中身は毎回ちがう人物**になったので、一覧に特定の人物名
  //(旧: 台帳の最強データ=「鴉(幻影)」)を出すと嘘になる。実際に誰が来たかは
  // 出撃後の頭上ラベル・討伐バナー(`phantomDisplayLabel()`=その回の人格)が出す。
  label: GUARDIAN_PHANTOM_PRACTICE_LABEL,
  reachable: false, // 本編のどこにも置かれていない(実験枠)
  alwaysUnlocked: true,
};

// research/MUTANT_HERO.md §2-0: 英雄(変異)。常時解放(幻影の枠と同じ入口)。
// 出撃先はステージ1=本編で出るステージ(HERO_PATROL_STAGES=1・3・4・5)の最初(社長指摘2026-10-10「英雄のステージが6なのはおかしい」。
// 旧: 置き場所が決まる前の仮のステージ6のまま残っていた。体力は固定なのでステージで強さは変わらない)。
// この枠だけ雑魚が湧く(社長裁定 #6=三つ巴を演習で見られるように・useGameLoop の noSpawn ゲート)。
export const MUTANT_HERO_SLOT_KEY = 'mutant-hero@practice';
const MUTANT_HERO_SLOT: PracticeSlot = {
  slotKey: MUTANT_HERO_SLOT_KEY,
  encounterSlotKey: 'mutant-hero',
  bossType: 'mutant-hero',
  stageId: 'stage-1',
  param: 'heronow',
  label: '英雄',
  reachable: false,
  alwaysUnlocked: true,
};

// 表示順=小ボス(賞金首)が一番上(社長指示v0.25.3444「小ボスは一番上だろ」。旧: 既存ボス群の後ろ)。
// 幻影(決闘)は最下段。
// research/LIBERTY_HORDE.md §9: 解放軍群(変異)。確認用の枠(常時解放・出撃先はステージ1=本編の置き場所の1つ)。
// この枠も雑魚が湧く(英雄の枠と同じ「雑魚だけ開ける」=バフの効きを見られるように)。
export const MUTANT_LIBERTY_SLOT_KEY = 'mutant-liberty@practice';
const MUTANT_LIBERTY_SLOT: PracticeSlot = {
  slotKey: MUTANT_LIBERTY_SLOT_KEY,
  encounterSlotKey: 'mutant-liberty',
  bossType: 'mutant-liberty',
  stageId: 'stage-1',
  param: 'libertynow',
  label: '解放群',
  reachable: false,
  alwaysUnlocked: true,
};
// research/ASTRONAUT_HORDE.md §7: 宇宙飛行群(変異)。解放軍群と同じ作りの確認用の枠(常時解放・雑魚も湧く)。
export const MUTANT_ASTRO_SLOT_KEY = 'mutant-astro@practice';
const MUTANT_ASTRO_SLOT: PracticeSlot = {
  slotKey: MUTANT_ASTRO_SLOT_KEY,
  encounterSlotKey: 'mutant-astro',
  bossType: 'mutant-astro',
  stageId: 'stage-1',
  param: 'astronow',
  label: '宇宙飛行群',
  reachable: false,
  alwaysUnlocked: true,
};
// research/WRAITH_MUTANT.md §8 A1: 亡霊(変異体)。宇宙飛行群と同じ作りの確認用の枠(常時解放・雑魚も湧く)。
export const MUTANT_WRAITH_SLOT_KEY = 'mutant-wraith@practice';
const MUTANT_WRAITH_SLOT: PracticeSlot = {
  slotKey: MUTANT_WRAITH_SLOT_KEY,
  encounterSlotKey: 'mutant-wraith',
  bossType: 'mutant-wraith',
  stageId: 'stage-1',
  param: 'wraithnow',
  label: '亡霊',
  reachable: false,
  alwaysUnlocked: true,
};
// research/LAKE_LORD.md: 湖の主(裏ボスの区分・社長指示2026-12-02)。ほかの裏ボスと同じく「裏ボス」の棚・本編で出会ったら解放
// (出会いの記録=湖の主が初めて浮上した時/倒した時の LAKE_RARE_ENCOUNTER_KEY)。出撃先はステージ4=本編で湖が出るステージ。
// 湖の主は湖の中でしか動けないので、出撃3秒で湖ごと出す ?lakenow の経路へ相乗りする(湖の無い所に主だけを置かない)。
export const LAKE_LORD_SLOT_KEY = 'lake-lord@practice';
const LAKE_LORD_SLOT: PracticeSlot = {
  slotKey: LAKE_LORD_SLOT_KEY,
  encounterSlotKey: LAKE_RARE_ENCOUNTER_KEY,
  bossType: 'lake-lord',
  stageId: 'stage-4',
  param: 'lakenow',
  label: '湖の主',
  reachable: false, // 本編では徘徊の枠(湖)で出る=ステージ固定のボスではない(作戦室の地図・出撃前の並びは徘徊の枠として別に出す=亡霊と同じ)
};
// research/BRAWLER_PHANTOM.md §6-3: 固有の幻影「拳鬼(格闘)」の確認用の枠。汎用の幻影と同じ「決闘」の棚・常時解放。
// 本編ではステージ1・3・4・5の徘徊の枠(亡霊・宇宙飛行群と3人から1人)で出る(useGameLoop・utils/phantomBrawlerSpawn.ts)=並びは sortieBossRoster が別に出す。
export const PHANTOM_BRAWLER_SLOT_KEY = 'phantom-brawler@practice';
/** 仮名(research/BRAWLER_PHANTOM.md §8)。名前の出どころは data/uniquePhantoms の台帳。 */
export const PHANTOM_BRAWLER_LABEL = `${uniquePhantomSpec('brawler').name}(幻影)`;
const PHANTOM_BRAWLER_SLOT: PracticeSlot = {
  slotKey: PHANTOM_BRAWLER_SLOT_KEY,
  encounterSlotKey: 'phantom-brawler',
  bossType: 'guardian-phantom',
  stageId: 'stage-1',
  param: 'brawlerphantomnow',
  label: PHANTOM_BRAWLER_LABEL,
  reachable: false,
  alwaysUnlocked: true,
};
// 案山子(社長指示2026-11-19「変異体対策室の最後に、案山子 を追加。こいつは雑魚扱いで、HPは無限で何もしないサンドバック。練習用」)。
// 一覧の**最後**(専用の棚「練習」=PRACTICE_CATEGORY_ORDER の末尾)。常時解放(本編に居ない=遭遇記録は一生付かない)。
// 出撃先=stage-1(野外)。湧かせ方は他の練習枠と同じ相乗り(useGameLoop の `practiceForces('scarecrownow')`)。
// 倒れないので**勝ちは無い**=プレイヤーが一時停止の「メニューに戻る」で抜けるまで続く(utils/scarecrow.ts)。
export const SCARECROW_SLOT_KEY = 'scarecrow@practice';
const SCARECROW_SLOT: PracticeSlot = {
  slotKey: SCARECROW_SLOT_KEY,
  encounterSlotKey: 'scarecrow',
  bossType: 'scarecrow',
  stageId: 'stage-1',
  param: 'scarecrownow',
  label: '案山子',
  reachable: false, // 本編のどこにも置かれていない(sortieBossRoster・出撃の地図にも出ない)
  alwaysUnlocked: true,
};
// FEEL_LAB 手触り実験室(社長指示2026-12-03「ゲームの手触りのガイドの通り調整したテスト部屋を作ってみて。消すかもしれない前提で」)。
// 案山子の枠の写し(出撃先・湧かせ方=scarecrownow は同じ)+この枠の間だけ utils/feelLab*.ts の調整が効く(判定は isFeelLabRun 1本)。
export const FEEL_LAB_SLOT_KEY = 'feel-lab@practice';
const FEEL_LAB_SLOT: PracticeSlot = {
  ...SCARECROW_SLOT,
  slotKey: FEEL_LAB_SLOT_KEY,
  label: '手触り実験室',
};
/** FEEL_LAB: いま手触り実験室で出撃しているか。 */
export const isFeelLabRun = (): boolean => activeSlot?.slotKey === FEEL_LAB_SLOT_KEY;
// WEAKNESS_LAB 弱点実験室(research/GUN_WEAKNESS.md §5-5「変異体対策室に『弱点実験室』の枠を足し、その部屋の間だけ弱点の仕組みが全部効く」)。
// 案山子の枠の写し(出撃先 stage-1・案山子も立つ=弱点なしの的)+この枠の間だけ utils/weaknessLab*.ts が効く(判定は isWeaknessLabRun 1本)。
export const WEAKNESS_LAB_SLOT_KEY = 'weakness-lab@practice';
const WEAKNESS_LAB_SLOT: PracticeSlot = {
  ...SCARECROW_SLOT,
  slotKey: WEAKNESS_LAB_SLOT_KEY,
  label: '弱点実験室',
};
/** WEAKNESS_LAB: いま弱点実験室で出撃しているか。 */
export const isWeaknessLabRun = (): boolean => activeSlot?.slotKey === WEAKNESS_LAB_SLOT_KEY;
export const PRACTICE_SLOTS: readonly PracticeSlot[] = [...BOUNTY_PRACTICE_SLOTS, MUTANT_HERO_SLOT, MUTANT_LIBERTY_SLOT, MUTANT_ASTRO_SLOT, MUTANT_WRAITH_SLOT, ...GHOST_DERIVED_SLOTS, LAKE_LORD_SLOT, GUARDIAN_PHANTOM_SLOT, PHANTOM_BRAWLER_SLOT, SCARECROW_SLOT, FEEL_LAB_SLOT /* FEEL_LAB */, WEAKNESS_LAB_SLOT /* WEAKNESS_LAB */];

// ★変異体対策室のカテゴリ表示順の正(社長指示v0.25.3444「小ボスは一番上だろ」)。
// v3444では上の PRACTICE_SLOTS の並びだけを直したが、画面(BossRush.tsx)は**カテゴリごとに区切って
// 描く**ので並びが変わっていなかった(社長再指摘v0.25.3457)。順番の定義はここ1箇所にして、
// 画面はこれをそのまま回す=同じ取りこぼしを繰り返さない(bossPractice.testで先頭を機械化)。
// research/GHOST_BOSS.md: 'duel'(決闘=幻影)は**末尾**(実験枠)。
// research/MUTANT_HERO.md: 'neutral'(中立=英雄)は賞金首のすぐ下。
// 'practice'(練習=案山子)は**最後**(社長指示2026-11-19「変異体対策室の最後に」)。
export const PRACTICE_CATEGORY_ORDER = ['bounty', 'neutral', 'story', 'gate', 'hidden', 'duel', 'practice'] as const;

export const practiceSlotByKey = (slotKey: string): PracticeSlot | undefined =>
  PRACTICE_SLOTS.find(s => s.slotKey === slotKey);

// ---------------------------------------------------------------------------------------------
// 表示用のHP(BOSS_MAKER.md §20-8)
// ---------------------------------------------------------------------------------------------
/** 係数を掛ける前の台帳HP(表引きだけ。ステージ係数を掛けるのは下の practiceBossHealth)。 */
const practiceBossBaseHealth = (slot: PracticeSlot): number | null => {
  if (slot.bossType === 'giantbat') {
    // 台帳に行があれば、その値で戦っている(v0.25.3164でストーリーボスも台帳を通るようになった)。
    // 行が無い枠(stage-ex1)だけは実際のHPと表が違うので出さない。
    const row = STAGE_BOSS_HEALTH_BY_STAGE[slot.stageId];
    if (row === undefined) return null;
    // v0.25.3700(社長裁定): stage-7グレンの形態1は最大HP1.5倍(残り1/3で第二形態へ移行)。
    // この一覧は最初に戦う個体のバーを出す=形態1入りの枠は1.5倍で表示(表示=実戦一致の原則)。
    // 形態2直行枠(glenForm2)は台帳そのまま。
    if (slot.stageId === 'stage-7' && slot.glenForm2 !== true) return Math.round(row * GLEN_FORM1_HP_MULT);
    return row;
  }
  // PACING_PUZZLE.md §10-14#3(フィル): STAGE_BOSS_HEALTH_BY_STAGE['stage-ex1']行=スポーン時に
  // 実際に上書きされる唯一の実効HPと同じ台帳を読む(giantbatと同じ「表=実戦」原則)。
  if (slot.bossType === 'phillboss') return STAGE_BOSS_HEALTH_BY_STAGE[slot.stageId] ?? null;
  // §6.38(賞金首): 実効HPは基準値(BOUNTY_BASE_HP)×スポーン時の実効難易度倍率(bountyMaxHealth)で
  // 変動するため、台帳の固定値ではなく**基準値をそのまま**出す(掲載裁定「基準値2000を出す」)。
  if (isBountyType(slot.bossType)) return BOUNTY_BASE_HP;
  // research/MUTANT_HERO.md: 英雄は賞金首と同じ式(基準値×スポーン時の難易度)=一覧も基準値。
  if (slot.bossType === 'mutant-hero') return HERO_MAX_HP; // 社長指示2026-10-05: 固定の上限20000(出てくる時は半分)
  // 解放群・宇宙飛行群・亡霊: 賞金首と同じ式で基礎だけ10000(社長指示2026-10-29)。
  if (slot.bossType === 'mutant-wraith') return WRAITH_BASE_HP; // 亡霊は6666(社長指示2026-10-30)
  if (slot.bossType === 'mutant-liberty' || slot.bossType === 'mutant-astro') return MUTANT_FIELD_BASE_HP;
  // research/GHOST_BOSS.md(幻影): 裏ボス方式=倍率を一切通さないので、スポーン時に書く値=実効HP。
  // その値は「初期プレイヤーHP+育成の体力加算」(装備補正なし)なので、表示も同じ式で出す。
  // ★基準クラスの注意(GROWTH.md v4): 実戦は「そのランのプレイヤーのクラス」(player.ddaBaseHp)、
  //   ここは「守護霊台帳の最強クラス」。ラン外ではプレイヤーのクラスが確定しないためこの式のままだが、
  //   一致は**全クラスの maxHp が同値(STANDARD_MAX_HP)であること**に依存している。
  //   クラス別HPを導入するとズレる——その前提は bossPractice.test.ts でテスト化してある。
  if (slot.bossType === 'guardian-phantom') {
    // research/BRAWLER_PHANTOM.md: 拳鬼の枠は拳鬼の記録(汎用の幻影の枠は最強データ)。
    const recordHp = slot.slotKey === PHANTOM_BRAWLER_SLOT_KEY
      ? uniquePhantomSpec('brawler').profile.snapshot?.maxHealth
      : strongestGuardian().profile.snapshot?.maxHealth;
    // ★社長裁定2026-08-23「HPもステータス通りに。」: 実戦と同じく**記録の maxHealth が正本**。
    // 記録が無いときだけ従来の式(台帳クラスの初期HP+育成)へ落ちる=実戦側と同じフォールバック。
    return guardianPhantomHealth(
      PLAYER_PROFILES[strongestGuardian().classId].maxHp
      + growthMaxHpBonus(activeUpgradeLevel(loadPlayerUpgrades(), 'health')),
      recordHp,
    );
  }
  const gate = (GATE_BOSS_HEALTH as Partial<Record<EnemyType, number>>)[slot.bossType];
  if (gate != null) return gate;
  const hidden = (HIDDEN_BOSS_HEALTH as Partial<Record<EnemyType, number>>)[slot.bossType];
  return hidden ?? null;
};

/**
 * 枠のHP。**引けない枠は null**(画面は「—」を出す)。
 * ※v0.25.3164(社長決定「ボスのHPは増やす台本を適用しよう」)で、**stage-7のグレンは台帳どおりの値で
 *   戦うようになった**ので、そのまま表示してよくなった。
 *   旧: storyBossは台帳を通らず実効2500で戦っており、表の値を出すと嘘になるので出していなかった
 *   (当時のコメントは「base(500)のまま/12倍の嘘」と書いていたが、**×ENEMY_HP_MULT(5)を見落とした
 *    誤り**。正しくは2500で2.4倍のズレだった)。
 * ★**stage-ex1 は台帳に行が無い**ので従来どおり実効2500=表示できない(null)。
 * ★research/MASTERY.md v2 §6: 練習ランではステージ係数を掛けない(実戦側も1.0)ので、表示も係数なし
 *   (旧: 通常出撃と同じく台帳HP×ステージ係数を出していた)。
 */
export const practiceBossHealth = (slot: PracticeSlot): number | null =>
  // 案山子: 体力は減らない(utils/scarecrow.ts)=無限。画面は toLocaleString で「∞」と出る。
  slot.bossType === 'scarecrow' ? Number.POSITIVE_INFINITY
  // research/MASTERY.md v2 §6: 練習ランではステージの係数を無視する(実戦側の stageBossDiffMults も1.0)ので、
  // 練習の一覧も係数なしの台帳の値を出す(=練習で戦う値と一致)。
  : practiceBossBaseHealth(slot);
