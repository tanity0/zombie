// DPSシミュレーションモードの司令塔(research/DPS_SIM_PLAN.md「★DPSシミュレーションモード 発注書」「監査の反映」)。
//
// 役割は「つなぐ」だけ: 設定 → 出撃時の差し込み(resetGame)→ 場(dpsSimDriver)→ 計測(dpsSimMeter)→ 早送り(dpsSimClock)→ JSON。
// 出撃そのものは App の startGame(本編と同じ出撃の経路)を通す。ゲームの式・湧き・敵の体力には触れない。
// 記録には何も書かない(practiceGuard の関所が isNoProgressRun()=sim で localStorage を封じる・守護霊の送信も止まる)。
import {
  useGameStore, isGameTimeStopped, meleeReachOf, skillOutgoingDamageMult, skillBloodAwakenDamageMult,
  KATANA_DAMAGE_BY_LEVEL, katanaLevel, ENEMY_REMOVE_CAUSE, isKatanaMode, isBrawlerMode, CRIT_DAMAGE_MULT, skillCritMult,
} from '../store/gameStore';
import { getActiveGun, gunShotBaseDamage } from './weaponUtils';
import { masteryMultOf } from './mastery';
import { gunMasteryKeyOfWeaponKey } from '../data/mastery';
import { isBossType, isGate2AngelBoss, isBountyType, isCorpse, isPumpkinTier } from './enemyUtils';
import { isHiddenControllerBoss } from './hiddenBossPlayback';
import { STAGE_BOSS_HEALTH_BY_STAGE, GATE_BOSS_HEALTH, HIDDEN_BOSS_HEALTH, stageBossHealthFor } from '../config/bossHealth';
import { stageHpMult, stageBossExtraHpMult } from '../config/stageDifficulty';
import { stageMobDiffMults, stageBossDiffMults } from './stageDiffMults';
import { GLEN_FORM1_HP_MULT } from './glenChain';
import { BOSS_MAKER_BOSSES } from './bossTest';
import { getPuzzleDebug } from './puzzleState';
import { makerBossMaxHealth } from './makerBossHealth';
import { bountyMaxHealth } from './bountyTick';
import { BASE_CAP, R7_CAP_MIN, R7_CAP_MAX, R7_CAP_STEP, cdBasisForRank, type PuzzleRank } from './rankAssessor';
import {
  KOMA_ORDER, chaffTargetForKoma, cdForKoma, patternsForRank, nuisanceTarget, NUISANCE_CD_MS, SPECIAL_CD_MS, bossRelaxChaffTarget,
} from './scriptPuzzle';
import {
  setDpsSimRuntime, setDpsSimInjection, setDpsSimHooks, requestDpsSimBoss, setDpsSimRenderSuspended, setDpsSimHiddenBossType,
  isDpsSimRun, dpsSimStrengthTime, type DpsSimHit,
} from './dpsSimFlag';
import {
  normalizeDpsSimConfig, buildDpsSimInjection, buildDpsSimRuntime, saveDpsSimLast, DPS_SIM_AREA_FIXED_STAGES,
  type DpsSimConfig,
} from './dpsSimConfig';
import { createDpsSimMeter, type DpsSimMeter, type DpsSimMeterSummary } from './dpsSimMeter';
import { resolveDpsSimPositions } from './dpsSimSourceMap';
import { beginDpsSimDriver, endDpsSimDriver, dpsSimAreaAnchorDist, dpsSimDriverStats, isDpsSimBossLike, type DpsSimDriverStats } from './dpsSimDriver';
import {
  startDpsSimClock, stopDpsSimClock, setDpsSimAfterStep, setDpsSimSpeed, dpsSimClockSteps, dpsSimClockSpeed, setDpsSimFastStateCopy,
} from './dpsSimClock';
import type { Enemy, EnemyType } from '../types/game';
import { isBossPostureBroken, usesPostureSystem, bossPostureMax } from './bossPosture';
import { currentMasterySource } from './masteryRun';
import { createDpsSimPostureMeter, type DpsSimPostureMeter, type DpsSimPostureSummary } from './dpsSimPosture';

/** App(bare)から受け取る出撃の口。出撃は本編の startGame をそのまま通す。 */
export interface DpsSimAppApi { start: (characterClass: string) => Promise<void> }
let app: DpsSimAppApi | null = null;
export const registerDpsSimApp = (api: DpsSimAppApi): void => { app = api; };
export const dpsSimAppReady = (): boolean => app !== null;

/** ボスの目標帯(★社長の回答 1)。裏ボス=エンドコンテンツ。 */
export const DPS_SIM_BOSS_BAND_S = { boss: [60, 120] as const, hidden: [120, 180] as const };
/** 目標帯の例外(★社長の回答 1「格闘家・幻影など一部のアクティブなボスは例外」)。 */
const BAND_EXCEPTION_TYPES: readonly string[] = ['guardian-phantom', 'kenki'];

/** ボタンで出せるボス(ボスメーカーと同じ一覧+グレン第二形態)。 */
export const DPS_SIM_BOSSES: readonly { type: EnemyType; label: string; glenForm2?: boolean }[] = [
  ...BOSS_MAKER_BOSSES.map(t => ({ type: t, label: t })),
  { type: 'giantbat' as EnemyType, label: 'giantbat(グレン第二形態・S7)', glenForm2: true },
];

interface BossSpawnRow {
  type: string; id: string; atMs: number;
  maxHealth: number;
  /**
   * 内訳: ledger=台帳(賞金首は bountyMaxHealth(区域, 強さの時刻)=bountyBase)× appliedMult(ステージ×上乗せ)× formMult。
   * expected=本編の出現と同じ式(utils/makerBossHealth)で出した値=maxHealth と一致するはず(matches)。
   */
  breakdown: {
    ledger: number | null; stageHpMult: number; stageBossExtraHpMult: number; appliedMult: number; formMult: number; expected: number | null; matches: boolean | null;
    bounty?: { area: number; strengthTimeMs: number; bountyBase: number };
  };
}

interface RunState {
  config: DpsSimConfig;
  meter: DpsSimMeter;
  metering: boolean;
  startedRealMs: number;
  startedSteps: number;
  meterStartRealMs: number | null;
  bossSpawns: BossSpawnRow[];
  seenBossIds: Set<string>;
  bossChasingSteps: number;
  steps: number;
  anchor: { x: number; y: number; area: number | null };
  /** 計測が始まったら切り替える速さと描画の止め(出撃の準備・登場演出の間は等速で描く=描画の準備を待たせない)。 */
  pendingSpeed: { stepsPerFrame: number; budgetMs: number; suspendRender: boolean };
  /** 出撃の会話を自動で閉じる(=会話の「スキップ」ボタン)。閉じた回数。 */
  skipIntroDialogue: boolean;
  introSkips: number;
  /** 研究所の置き敵へ寄るか(設定の mobEngage を解決した値)。 */
  mobChase: boolean;
  /** 盤面の上限・目標・コマの観測(本編の盤面の関数が毎フレーム置く値を読むだけ)。 */
  puzzle: { steps: number; byKoma: Record<string, number>; capMax: number; capSum: number; targetSum: number; targetMax: number; tightenedSteps: number; softenedSteps: number };
  /** 呼び出し元の位置(変換後)。結果を出す時にソースの行へ戻す。 */
  sitePos: Map<string, DpsSimStackFrame>;
  /** 体勢の計測(火力と切り分ける)。 */
  posture: DpsSimPostureMeter;
  /** 致命の一撃が出た直後の1発(=その一撃の実際の当たり)を拾うための控え(敵id)。歩の終わりに捨てる。 */
  pendingFatal: Set<string>;
}
let run: RunState | null = null;
let lastResult: DpsSimResult | null = null;

export interface DpsSimResult {
  version: string;
  config: DpsSimConfig;
  realMs: number;
  gameMs: number;
  speedX: number;
  steps: number;
  clock: { stepsPerFrame: number; budgetMs: number };
  anchor: { x: number; y: number; area: number | null; areaFixedByStage: boolean };
  stageMults: { mob: { hp: number; dmg: number }; boss: { hp: number; dmg: number } };
  meter: DpsSimMeterSummary;
  bossSpawns: BossSpawnRow[];
  bossKills: (DpsSimMeterSummary['bosses'][number] & { band: readonly [number, number]; bandKind: 'boss' | 'hidden'; diffFromBandS: number | null; bandException: boolean })[];
  bossChasingFrac: number;
  driver: DpsSimDriverStats;
  /** 腕前(特殊操作の頻度=最適の何割・カウンター率)。 */
  skill: number;
  skillRate: number;
  /** 寄り方(ボス・雑魚)。 */
  engage: { boss: 'fixed' | 'chase'; mob: 'fixed' | 'chase'; mobReason: string | null };
  /** 雑魚が測れるか(S7・EX は本編で通常湧きが無い=対象外)。 */
  mobMeasurable: { ok: boolean; reason: string | null; eventsIn: string[] };
  /** そのランクの盤面の仕様(本編の関数から読むだけ)と、実際に観測した値。 */
  board: { rank: number | null; spec: DpsSimRankSpec | null; observed: DpsSimPuzzleObserved };
  introSkips: number;
  /**
   * 呼び出し元(関数@ファイル:変換後の行:列)→ ソースの「ファイル:行」。bySource の site/maxSite はこの鍵で引く。
   * 開発サーバのソースマップで戻す(resolveDpsSimSites・runDpsSim は自動)。戻す前は空。
   */
  siteSources: Record<string, string>;
  skillSlotsUncapped: boolean;
  probe: DpsSimProbe;
  /** 体勢の計測(火力=meter とは別に。撃破時間は今どおり致命込み)。 */
  posture: DpsSimPostureSummary;
}

/** 1発の検算(本編の関数で「今の設定ならこの値」を出す)。受け入れ条件3。 */
export interface DpsSimProbe {
  gun: { key: string; nonCrit: number; crit: number; parts: Record<string, number> } | null;
  katana: { lv: number; autoNonCrit: number; parts: Record<string, number> } | null;
}

/** ランク1つ分の盤面の仕様(rankAssessor / scriptPuzzle の関数をそのまま呼ぶ)。 */
export interface DpsSimRankSpec {
  rank: number;
  /** 盤面の上限(R1〜R6=BASE_CAP 固定・R7=r7Cap が10→20へ育つ)。 */
  cap: number | { min: number; max: number; step: number };
  /** コマごとのチャフの目標(上限に対する数)と湧きの間隔(ms・締め/緩めなし)。R7 は上限の最小/最大の2通り。 */
  byKoma: Record<string, { chaffTarget: number | [number, number]; cdMs: number | [number, number] }>;
  cdBasisMs: number | [number, number];
  /** 邪魔者(弾・犬・パンプキン)の台本(ランクの4枠)。 */
  nuisancePatterns: { id: string; plant: number; werewolf: number; pumpkin: number }[];
  nuisanceCdMs: number;
  specialCdMs: number;
  bossRelaxChaffTarget: number;
}
export interface DpsSimPuzzleObserved { steps: number; byKomaFrac: Record<string, number>; capMax: number; capMean: number; targetMean: number; targetMax: number; tightenedFrac: number; softenedFrac: number }

export const dpsSimRankSpec = (rankIn: number): DpsSimRankSpec => {
  const rank = Math.max(1, Math.min(7, Math.round(rankIn))) as PuzzleRank;
  const caps = rank === 7 ? [R7_CAP_MIN, R7_CAP_MAX] : [BASE_CAP];
  const pair = <T,>(f: (cap: number) => T): T | [T, T] => (caps.length === 1 ? f(caps[0]) : [f(caps[0]), f(caps[1])]);
  const byKoma: DpsSimRankSpec['byKoma'] = {};
  for (const k of KOMA_ORDER) {
    byKoma[k] = { chaffTarget: pair(cap => chaffTargetForKoma(k, cap)), cdMs: pair(cap => cdForKoma(k, rank, cap, false, false)) };
  }
  return {
    rank,
    cap: rank === 7 ? { min: R7_CAP_MIN, max: R7_CAP_MAX, step: R7_CAP_STEP } : BASE_CAP,
    byKoma,
    cdBasisMs: pair(cap => cdBasisForRank(rank, cap)),
    nuisancePatterns: patternsForRank(rank).map(fp => ({ id: fp.id, ...nuisanceTarget(fp) })),
    nuisanceCdMs: NUISANCE_CD_MS,
    specialCdMs: SPECIAL_CD_MS,
    bossRelaxChaffTarget: bossRelaxChaffTarget(BASE_CAP),
  };
};

/** 本編で通常湧きが無いステージ(雑魚は測定対象外)。 */
export const DPS_SIM_NO_MOB_STAGES: Readonly<Record<string, string>> = {
  'stage-7': '本編のステージ7はストーリーボス専用で通常湧きが無い(useGameLoop の通常湧きの関所 !storyBoss・統合正本10.3)。雑魚はボスの召喚だけ=ボスを出して測る',
  'stage-ex1': '本編のEXは雑魚も封鎖(useGameLoop の通常湧きの関所 !isExStageRun・PACING_PUZZLE §10-20#9)。出るのはスリィエル/フィル/フィルの召喚だけ=ボスを出して測る',
};

/**
 * スタックの文字列から「呼び出し元」(関数@ファイル:行)を取る(計測の中の葉・ゲームの式には触れない)。
 * 計測と包み(damageEnemy・withMastery・貯める口・この計測そのもの)は飛ばし、src/ の最初の枠を返す。名前の無い枠はファイル:行だけ。
 */
const SITE_SKIP = /^(applyBossPostureDamage|applyBrokenGunReward|applyBrokenMeleeFatal|tickBossPosture|onPosture\w*|damageEnemy|withMastery(?:\.\w+)?|noteMasteryDirectHits|onHit|noteDpsSimHit|set|setState|Array\.\w+|Map\.\w+|Set\.\w+)$/;
export interface DpsSimStackFrame { fn: string | null; url: string; short: string; line: number; col: number; site: string }
export const dpsSimSiteFromStack = (stack: string): { fn: string | null; site: string; frame: DpsSimStackFrame | null; caller: DpsSimStackFrame | null } => {
  const frames: DpsSimStackFrame[] = [];
  for (const raw of stack.split('\n').slice(1)) {
    const line = raw.trim();
    if (!line.startsWith('at ')) continue;
    const m = /^at (?:async )?(?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!m) continue;
    const fn = m[1] ? m[1].replace(/^Object\./, '').replace(/^new /, '') : null;
    const file = m[2].replace(/\?.*$/, '');
    if (!/\/src\//.test(file)) continue;
    if (/\/utils\/(dpsSim\w*|masteryRun|bossPosture)\.ts$/.test(file)) continue;
    if (fn && SITE_SKIP.test(fn)) continue;
    const short = file.replace(/^.*\/src\//, '');
    frames.push({ fn, url: m[2], short, line: Number(m[3]), col: Number(m[4]), site: `${fn ?? '?'}@${short}:${m[3]}:${m[4]}` });
    if (frames.length >= 2) break;
  }
  const f = frames[0] ?? null;
  return { fn: f?.fn ?? null, site: f?.site ?? '?', frame: f, caller: frames[1] ?? null };
};

const VIA_LABEL: Readonly<Record<string, string>> = {
  'triggerCounter:swing': '近接の振り',
  'triggerCounter:hit-retaliate': '被弾反撃',
  'performKatanaStrike:auto': '刀オート',
  'performKatanaStrike:issen': '一閃',
  performWhipStrike: '鞭',
  shadowCloneStrike: '分身',
  skaterBoardHit: 'スケボー',
};
const viaLabel = (via: string): string => {
  if (VIA_LABEL[via]) return VIA_LABEL[via];
  if (via.startsWith('triggerCounter:brawler-strike:')) return `格闘(${via.slice('triggerCounter:brawler-strike:'.length)})`;
  if (via.startsWith('performKatanaStrike:')) return `刀(${via.slice('performKatanaStrike:'.length)})`;
  return via;
};
/** 1発の「手段」(本編のダメージ適用点で区別できる単位)。純関数。 */
export const dpsSimHitLabel = (h: Pick<DpsSimHit, 'via' | 'key' | 'execute' | 'channel' | 'blast' | 'meleeFinish' | 'counter'>, fn: string | null): string => {
  let kind: string;
  if (h.via.startsWith('damageEnemy')) {
    kind = h.counter ? 'カウンターの反撃' : h.blast ? '爆発' : h.channel === 'dot' ? '継続' : h.channel === 'gun' ? '銃の弾' : h.meleeFinish ? '近接のとどめ' : 'その他';
    if (h.via !== 'damageEnemy') kind += `(${h.via.slice('damageEnemy:'.length)})`;
  } else kind = viaLabel(h.via);
  if (h.execute) kind += '・処刑';
  const at = h.via.startsWith('damageEnemy') && fn ? `@${fn}` : '';
  return `${kind}[${h.key ?? '-'}]${at}`;
};

export const dpsSimProbe = (): DpsSimProbe => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = getActiveGun(p);
  let gunRow: DpsSimProbe['gun'] = null;
  if (gun) {
    const base = gunShotBaseDamage(gun, p, st.gameTime);
    const out = skillOutgoingDamageMult(p);
    const blood = skillBloodAwakenDamageMult(p);
    const mk = gunMasteryKeyOfWeaponKey(gun.key) ?? 'none';
    const mm = masteryMultOf(p, mk);
    const nonCrit = base * out * blood * mm;
    gunRow = { key: gun.key ?? '?', nonCrit, crit: nonCrit * skillCritMult(p, CRIT_DAMAGE_MULT), parts: { base, outgoing: out, blood, mastery: mm, growthAtk: p.growthAtkMult ?? 1, levelAtk: p.levelAtkMult ?? 1, equipDamage: p.equipBonus?.damageMult ?? 1 } };
  }
  let katanaRow: DpsSimProbe['katana'] = null;
  if (isKatanaMode(p)) {
    const lv = katanaLevel(p);
    const out = skillOutgoingDamageMult(p);
    const mm = masteryMultOf(p, 'katana');
    katanaRow = { lv, autoNonCrit: KATANA_DAMAGE_BY_LEVEL[lv] * out * skillBloodAwakenDamageMult(p) * mm, parts: { base: KATANA_DAMAGE_BY_LEVEL[lv], outgoing: out, mastery: mm } };
  }
  return { gun: gunRow, katana: katanaRow };
};

const bossLedger = (type: string, stageId: string, glenForm: number | undefined): { ledger: number | null; formMult: number } => {
  if (type === 'giantbat') {
    const base = STAGE_BOSS_HEALTH_BY_STAGE[stageId] !== undefined ? stageBossHealthFor(stageId) : stageBossHealthFor('stage-1');
    return { ledger: base, formMult: stageId === 'stage-7' && glenForm === 1 ? GLEN_FORM1_HP_MULT : 1 };
  }
  if (type === 'phillboss') return { ledger: stageBossHealthFor('stage-ex1'), formMult: 1 };
  const g = (GATE_BOSS_HEALTH as Record<string, number>)[type];
  if (g !== undefined) return { ledger: g, formMult: 1 };
  const h = (HIDDEN_BOSS_HEALTH as Record<string, number>)[type];
  if (h !== undefined) return { ledger: h, formMult: 1 };
  return { ledger: null, formMult: 1 }; // 賞金首=区域と時刻で決まる(bountyMaxHealth)
};

const noteBossSpawn = (e: Enemy, gameTimeFromStart: number): void => {
  if (!run) return;
  const stageId = run.config.stageId;
  const { ledger, formMult } = bossLedger(e.type, stageId, e.glenForm);
  const mult = stageBossDiffMults();
  // 城ボス・天使・裏ボス・偶像・フィルは「台帳×ステージ×上乗せ」(=stageBossDiffMults の hp)。賞金首は区域と強さの時刻で決まる(bountyMaxHealth)。
  const appliedMult = mult.hp;
  const bounty = isBountyType(e.type as EnemyType)
    ? (() => {
      const area = e.distanceZone ?? 0;
      const t = dpsSimStrengthTime(useGameStore.getState().gameTime);
      return { area, strengthTimeMs: t, bountyBase: bountyMaxHealth(area, t) };
    })()
    : undefined;
  // 天使・裏ボスの型の既定の体力=台帳(GATE_BOSS_HEALTH / HIDDEN_BOSS_HEALTH)。城ボス・フィルは関数の中で台帳を引く。
  const expected = ledger !== null || bounty
    ? makerBossMaxHealth({
      type: e.type, spawnedHealth: ledger ?? e.maxHealth, stageId, hpMult: appliedMult, glenForm2: e.glenForm === 2,
      bountyBaseHp: bounty ? bounty.bountyBase : null,
    })
    : null;
  run.bossSpawns.push({
    type: e.type, id: e.id, atMs: gameTimeFromStart, maxHealth: e.maxHealth,
    breakdown: {
      ledger: ledger ?? bounty?.bountyBase ?? null, stageHpMult: stageHpMult(stageId), stageBossExtraHpMult: stageBossExtraHpMult(stageId), appliedMult, formMult,
      expected, matches: expected === null ? null : expected === e.maxHealth, ...(bounty ? { bounty } : {}),
    },
  });
};

const observeStep = (): void => {
  const r = run;
  if (!r) return;
  r.steps++;
  let st = useGameStore.getState();
  if (r.skipIntroDialogue && st.introDialogueActive) { st.endIntroDialogue(); r.introSkips++; st = useGameStore.getState(); } // =会話の「スキップ」ボタン
  const stopped = isGameTimeStopped();
  if (!r.metering) {
    // 計測は出撃の登場演出が明けてから(ゲーム時間が進み始めてから)。
    if (stopped || st.gameTime <= 0) return;
    r.metering = true;
    r.meterStartRealMs = performance.now();
    setDpsSimSpeed({ stepsPerFrame: r.pendingSpeed.stepsPerFrame, budgetMs: r.pendingSpeed.budgetMs });
    setDpsSimRenderSuspended(r.pendingSpeed.suspendRender);
  }
  const p = st.player;
  const reach = meleeReachOf(p);
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  const now = Date.now();
  const timeStopped = stopped || now < st.hitstopUntil || st.attention !== null;
  const enemies = st.enemies.map(e => {
    // ボス=ボスの区分(強個体=パンプキン・削岩型・伐採人とハンターは雑魚の側で数える)。
    const boss = isBossType(e.type) && e.type !== 'hunter' && !isPumpkinTier(e.type);
    if (boss && !r.seenBossIds.has(e.id) && e.health > 0 && !isCorpse(e)) {
      r.seenBossIds.add(e.id);
      noteBossSpawn(e, r.meter.elapsedMs());
    }
    const dx = Math.max(0, Math.abs(e.x + e.width / 2 - pcx) - e.width / 2);
    const dy = Math.max(0, Math.abs(e.y + e.height / 2 - pcy) - e.height / 2);
    return {
      id: e.id, type: e.type, health: e.health, maxHealth: e.maxHealth, corpse: isCorpse(e), boss,
      area: e.distanceZone, tier: e.colorTier, inMelee: Math.hypot(dx, dy) <= reach,
    };
  });
  if (st.bossChasing) r.bossChasingSteps++;
  const pz = getPuzzleDebug();
  if (pz) {
    const q = r.puzzle;
    q.steps++; q.byKoma[pz.komaKind] = (q.byKoma[pz.komaKind] ?? 0) + 1;
    q.capSum += pz.cap; if (pz.cap > q.capMax) q.capMax = pz.cap;
    q.targetSum += pz.boardTarget; if (pz.boardTarget > q.targetMax) q.targetMax = pz.boardTarget;
    if (pz.tightened) q.tightenedSteps++;
    if (pz.softened) q.softenedSteps++;
  }
  // 消えた個体の理由は本編の消失ログ(ENEMY_REMOVE_CAUSE・読むだけ)から引く=倒れた歩で消える型の撃破を取りこぼさない。
  r.meter.observe({ gameTime: st.gameTime, timeStopped, enemies, rank: getPuzzleDebug()?.rank ?? null, removedCause: id => ENEMY_REMOVE_CAUSE.get(id) });
  // 体勢(ボスだけ・本編の判定を読むだけ): 紫の間の秒と、演出明け(=崩しまでの秒の起点)を数える。
  r.posture.observe({
    gameTime: st.gameTime, timeStopped,
    enemies: st.enemies.filter((e, i) => enemies[i].boss && !enemies[i].corpse && e.health > 0 && usesPostureSystem(e))
      .map(e => ({ id: e.id, type: e.type, boss: true, broken: isBossPostureBroken(e, st.gameTime), max: bossPostureMax(e) })),
  });
  r.pendingFatal.clear(); // 致命の控えはその歩の1発にだけ掛かる
};

/** 設定を入れて出撃する(本編の出撃の経路)。終わったら stopDpsSim。 */
export interface DpsSimStartOpts {
  stepsPerFrame?: number; budgetMs?: number; suspendRender?: boolean; fastCopy?: boolean;
  /** 出撃の演出(計測が始まるまで)の早送り=1回の描画で回す歩数(既定1=等速・runDpsSim は既定40)。 */
  introStepsPerFrame?: number;
  /** 出撃の会話を自動で閉じる(既定 true)。 */
  skipIntroDialogue?: boolean;
}
export const startDpsSim = async (rawConfig: unknown, opts?: DpsSimStartOpts): Promise<void> => {
  if (!isDpsSimRun()) throw new Error('dpssim: ?dpssim=1 のページでだけ動く');
  if (!app) throw new Error('dpssim: App がまだ準備できていない');
  if (run) stopDpsSim();
  const config = normalizeDpsSimConfig(rawConfig);
  saveDpsSimLast(config);
  stopDpsSimClock();
  setDpsSimRuntime(buildDpsSimRuntime(config));
  setDpsSimInjection(buildDpsSimInjection(config));
  setDpsSimHiddenBossType(null);
  const meter = createDpsSimMeter();
  run = {
    config, meter, metering: false, startedRealMs: performance.now(), startedSteps: dpsSimClockSteps(), meterStartRealMs: null,
    bossSpawns: [], seenBossIds: new Set(), bossChasingSteps: 0, steps: 0, anchor: { x: 0, y: 0, area: null },
    pendingSpeed: { stepsPerFrame: opts?.stepsPerFrame ?? 1, budgetMs: opts?.budgetMs ?? 0, suspendRender: opts?.suspendRender === true },
    skipIntroDialogue: opts?.skipIntroDialogue !== false, introSkips: 0,
    mobChase: config.mobEngage === 'chase' || (config.mobEngage === 'auto' && config.stageId === 'stage-2'),
    puzzle: { steps: 0, byKoma: {}, capMax: 0, capSum: 0, targetSum: 0, targetMax: 0, tightenedSteps: 0, softenedSteps: 0 },
    sitePos: new Map(),
    posture: createDpsSimPostureMeter(), pendingFatal: new Set(),
  };
  setDpsSimHooks({
    onDamageNumber: (v, crit) => { if (run?.metering) run.meter.noteNumber(v, crit); },
    onDrop: (type, value) => { if (run?.metering) run.meter.noteDrop(type, value); },
    onXp: (amount) => { if (run?.metering) run.meter.noteXp(amount); },
    onHit: (h) => { if (run?.metering) noteDpsSimHit(h); },
    onPosture: (ev) => {
      const r = run;
      if (!r?.metering) return;
      const E = Error as unknown as { stackTraceLimit?: number }; // 包みが深いので一時的に広げる(noteDpsSimHit と同じ)
      const prevLimit = E.stackTraceLimit;
      E.stackTraceLimit = 25;
      const stack = new Error().stack ?? '';
      E.stackTraceLimit = prevLimit;
      const { fn, frame, caller } = dpsSimSiteFromStack(stack);
      // 名前の無い枠(damageEnemy の中の無名の関数など)は1つ上の呼び手の名、それも無ければファイル:行(変換後)で区別する。
      const at = fn ?? caller?.fn ?? (frame ? `${frame.short}:${frame.line}` : '?');
      r.posture.noteDamage({ ...ev, label: `${ev.impact}@${at}[${currentMasterySource() ?? '-'}]` });
    },
    onPostureRecover: (id, amount) => { if (run?.metering) run.posture.noteRecover(id, amount); },
    onPostureReward: (ev) => {
      const r = run;
      if (!r?.metering) return;
      r.posture.noteReward(ev.enemyId, ev.kind, ev.base, ev.reward, ev.maxHp);
      if (ev.kind === 'fatal') r.pendingFatal.add(ev.enemyId);
    },
  });
  await app.start(config.characterClass);
  // 置き場所(監査の反映 3): 区域の帯の中央の距離。研究所・洋館の通路は既存のその場の作り(出撃地点)に置く。
  const st = useGameStore.getState();
  const p = st.player;
  const areaFixed = DPS_SIM_AREA_FIXED_STAGES.includes(config.stageId) || st.indoorMode || st.corridorMode;
  let ax = p.x, ay = p.y;
  if (!areaFixed) {
    const dist = dpsSimAreaAnchorDist(config.area);
    ax = dist - p.width / 2;
    ay = -p.height / 2;
    useGameStore.setState(s => ({ player: { ...s.player, x: ax, y: ay, vx: 0, vy: 0 } }));
    st.setCameraPosition(ax + p.width / 2, ay + p.height / 2);
  }
  if (run) run.anchor = { x: ax, y: ay, area: areaFixed ? null : config.area };
  beginDpsSimDriver({
    anchorX: ax, anchorY: ay, hpFrac: config.hpFrac, autoSpecials: config.autoSpecials,
    skillRate: config.skill, counterRate: config.skill,
    onSquatRemoved: (e) => { if (run?.metering) run.meter.noteSquat(e.type); },
    bossEngage: config.bossEngage, mobChase: run?.mobChase === true, gunSwap: config.gunSwap,
  });
  setDpsSimAfterStep(observeStep);
  setDpsSimRenderSuspended(false);
  if (opts?.fastCopy !== false) setDpsSimFastStateCopy(() => useGameStore.getState());
  // 計測が始まるまでは introStepsPerFrame(既定1=等速。runDpsSim は40=出撃の演出を早送り)。計測が始まると observeStep が切り替える。
  const introSpf = Math.max(1, Math.floor(opts?.introStepsPerFrame ?? 1));
  startDpsSimClock({ stepsPerFrame: introSpf, budgetMs: introSpf > 1 ? (opts?.budgetMs ?? 250) : 0 });
  if (run) { run.startedRealMs = performance.now(); run.startedSteps = dpsSimClockSteps(); }
};

/** ボスを1体出す(ボスメーカーの出現の作り方・倍率の中立化は外す)。 */
export const spawnDpsSimBoss = (type: string, glenForm2 = false): void => { requestDpsSimBoss({ type, glenForm2 }); };

export const setDpsSimRunSpeed = (opts: { stepsPerFrame?: number; budgetMs?: number }): void => setDpsSimSpeed(opts);

const buildResult = (): DpsSimResult | null => {
  const r = run;
  if (!r) return null;
  const meter = r.meter.summary();
  const realMs = performance.now() - (r.meterStartRealMs ?? r.startedRealMs);
  const hiddenTypes = new Set(Object.keys(HIDDEN_BOSS_HEALTH));
  const bossKills = meter.bosses.map(b => {
    const bandKind: 'boss' | 'hidden' = hiddenTypes.has(b.type) ? 'hidden' : 'boss';
    const band = DPS_SIM_BOSS_BAND_S[bandKind];
    const s = b.fightMs !== null ? b.fightMs / 1000 : null;
    const diffFromBandS = s === null ? null : s < band[0] ? s - band[0] : s > band[1] ? s - band[1] : 0;
    return { ...b, band, bandKind, diffFromBandS, bandException: BAND_EXCEPTION_TYPES.includes(b.type) };
  });
  return {
    version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '?',
    config: r.config,
    realMs,
    gameMs: meter.elapsedMs,
    speedX: realMs > 0 ? meter.elapsedMs / realMs : 0,
    steps: dpsSimClockSteps() - r.startedSteps,
    clock: dpsSimClockSpeed(),
    anchor: { ...r.anchor, areaFixedByStage: r.anchor.area === null },
    stageMults: { mob: stageMobDiffMults(), boss: stageBossDiffMults() },
    meter,
    bossSpawns: r.bossSpawns.slice(),
    bossKills,
    bossChasingFrac: r.steps ? r.bossChasingSteps / r.steps : 0,
    driver: dpsSimDriverStats(),
    skill: r.config.skill,
    skillRate: r.config.skill,
    engage: {
      boss: r.config.bossEngage, mob: r.mobChase ? 'chase' : 'fixed',
      mobReason: r.mobChase ? (r.config.mobEngage === 'auto' ? '研究所(S2)は置き敵が眠って待つ=こちらから寄らないと1体も起きない(既定で寄る)' : '設定で寄る') : null,
    },
    mobMeasurable: {
      ok: !(r.config.stageId in DPS_SIM_NO_MOB_STAGES), reason: DPS_SIM_NO_MOB_STAGES[r.config.stageId] ?? null, eventsIn: [...r.config.events],
    },
    board: {
      rank: meter.rank.last,
      spec: meter.rank.last !== null ? dpsSimRankSpec(meter.rank.last) : r.config.rankAssess ? null : dpsSimRankSpec(r.config.rank),
      observed: {
        steps: r.puzzle.steps,
        byKomaFrac: Object.fromEntries(Object.entries(r.puzzle.byKoma).map(([k, n]) => [k, r.puzzle.steps ? n / r.puzzle.steps : 0])),
        capMax: r.puzzle.capMax, capMean: r.puzzle.steps ? r.puzzle.capSum / r.puzzle.steps : 0,
        targetMean: r.puzzle.steps ? r.puzzle.targetSum / r.puzzle.steps : 0, targetMax: r.puzzle.targetMax,
        tightenedFrac: r.puzzle.steps ? r.puzzle.tightenedSteps / r.puzzle.steps : 0, softenedFrac: r.puzzle.steps ? r.puzzle.softenedSteps / r.puzzle.steps : 0,
      },
    },
    introSkips: r.introSkips,
    siteSources: {},
    skillSlotsUncapped: r.config.skillUncap,
    probe: dpsSimProbe(),
    posture: r.posture.summary(),
  };
};

/** 1発の出どころを計測へ(呼び出し元はスタックから取る=適用点のコードに手を入れない)。 */
const noteDpsSimHit = (h: DpsSimHit): void => {
  const r = run;
  if (!r) return;
  const E = Error as unknown as { stackTraceLimit?: number }; // V8 の深さ(既定10)。包みが深いので一時的に広げる
  const prevLimit = E.stackTraceLimit;
  E.stackTraceLimit = 25;
  const stack = new Error().stack ?? '';
  E.stackTraceLimit = prevLimit;
  const { fn, site, frame, caller } = dpsSimSiteFromStack(stack);
  for (const f of [frame, caller]) if (f && !r.sitePos.has(f.site)) r.sitePos.set(f.site, f);
  const enemy = useGameStore.getState().enemies.find(e => e.id === h.enemyId);
  r.meter.noteHit({
    label: dpsSimHitLabel(h, fn), site: caller ? `${site} < ${caller.site}` : site, amount: h.amount, real: h.real, crit: h.crit, enemyType: h.enemyType,
    boss: enemy ? isDpsSimBossLike(enemy) : isDpsSimBossLike({ type: h.enemyType as EnemyType }),
  });
  // 致命の一撃の直後の1発=その一撃の実際の当たり(体勢の計測の崩しごとの行へ添える)。
  if (r.pendingFatal.delete(h.enemyId)) r.posture.noteFatalHit(h.enemyId, h.amount, h.real);
};

/** いまの結果(走らせたまま読む)。 */
export const dpsSimResultNow = (): DpsSimResult | null => buildResult() ?? lastResult;
export const dpsSimRunning = (): boolean => run !== null;
export const dpsSimConfigNow = (): DpsSimConfig | null => run?.config ?? null;
export const dpsSimMeterElapsedMs = (): number => run?.meter.elapsedMs() ?? 0;

/** 結果の呼び出し元をソースの行へ戻す(siteSources を埋める・非同期=開発サーバのソースマップを読む)。 */
let lastSitePos: Map<string, DpsSimStackFrame> = new Map();
export const resolveDpsSimSites = async (res: DpsSimResult | null): Promise<DpsSimResult | null> => {
  if (!res) return res;
  const pos = [...(run?.sitePos ?? lastSitePos).values()].map(f => ({ key: f.site, url: f.url, short: f.short, line: f.line, col: f.col }));
  res.siteSources = await resolveDpsSimPositions(pos);
  return res;
};

/** 止める(時計・場・計測を外し、ゲームを止める)。結果の JSON を返す。 */
export const stopDpsSim = (): DpsSimResult | null => {
  if (run) lastSitePos = run.sitePos;
  const res = buildResult();
  if (res) lastResult = res;
  setDpsSimAfterStep(null);
  endDpsSimDriver();
  stopDpsSimClock();
  setDpsSimFastStateCopy(null);
  setDpsSimRenderSuspended(false);
  setDpsSimHooks({});
  setDpsSimHiddenBossType(null);
  run = null;
  // 出撃中の差し込み値は外す(次の出撃は新しい設定で入れ直す)。ゲームは止めて置いておく(本編の書き込みは関所が封じたまま)。
  setDpsSimInjection(null);
  try { useGameStore.getState().setPaused(true); } catch { /* ignore */ }
  return res;
};

/** ヘッドレス用: 設定を入れて durationSec ぶん(ゲーム時間)回し、結果の JSON を返す。 */
export const runDpsSim = async (
  rawConfig: unknown, durationSec: number,
  opts?: {
    budgetMs?: number; boss?: string; glenForm2?: boolean; stopOnBossKill?: boolean; suspendRender?: boolean; timeoutRealMs?: number; fastCopy?: boolean;
    /** 計測の歩数/描画(既定1=予算 budgetMs の間まわす)。 */
    stepsPerFrame?: number;
    /** 出撃の演出の早送り(既定40)。 */
    introStepsPerFrame?: number;
    skipIntroDialogue?: boolean;
  },
): Promise<DpsSimResult | null> => {
  await startDpsSim(rawConfig, {
    budgetMs: opts?.budgetMs ?? 250, suspendRender: opts?.suspendRender !== false, fastCopy: opts?.fastCopy,
    stepsPerFrame: opts?.stepsPerFrame, introStepsPerFrame: opts?.introStepsPerFrame ?? 40, skipIntroDialogue: opts?.skipIntroDialogue,
  });
  const t0 = performance.now();
  let bossRequested = false;
  const timeout = opts?.timeoutRealMs ?? 10 * 60_000;
  await new Promise<void>(resolve => {
    const tick = (): void => {
      const r = run;
      if (!r) { resolve(); return; }
      if (opts?.boss && !bossRequested && r.metering) { bossRequested = true; spawnDpsSimBoss(opts.boss, opts.glenForm2 === true); }
      const elapsed = r.meter.elapsedMs();
      const bossDone = opts?.stopOnBossKill && bossRequested && r.meter.summary().bosses.length > 0;
      if (elapsed >= durationSec * 1000 || bossDone || performance.now() - t0 > timeout) { resolve(); return; }
      window.setTimeout(tick, 100);
    };
    tick();
  });
  return resolveDpsSimSites(stopDpsSim());
};

/** 本編の倍率の確かめ(受け入れ条件: S1とS6の体力比・熟練度MAXの×1.9)。sim の実行時の値で本編の関数を呼ぶだけ。 */
export const dpsSimMultCheck = (): { stageId: string; mobHp: number; stageHpMult: number; bossHp: number; bossLedgerMult: number } => {
  const stageId = run?.config.stageId ?? '';
  return { stageId, mobHp: stageMobDiffMults().hp, stageHpMult: stageHpMult(stageId), bossHp: stageBossDiffMults().hp, bossLedgerMult: stageHpMult(stageId) * stageBossExtraHpMult(stageId) };
};

export const isDpsSimBossType = (t: string): boolean => isBossType(t as EnemyType) || isGate2AngelBoss(t as EnemyType) || isHiddenControllerBoss(t) || isBountyType(t as EnemyType);
export const dpsSimMeleeMode = (): string => {
  const p = useGameStore.getState().player;
  return isKatanaMode(p) ? 'katana' : isBrawlerMode(p) ? 'brawler' : 'knife';
};
