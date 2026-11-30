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
import {
  setDpsSimRuntime, setDpsSimInjection, setDpsSimHooks, requestDpsSimBoss, setDpsSimRenderSuspended, setDpsSimHiddenBossType,
  isDpsSimRun,
} from './dpsSimFlag';
import {
  normalizeDpsSimConfig, buildDpsSimInjection, buildDpsSimRuntime, saveDpsSimLast, DPS_SIM_AREA_FIXED_STAGES, DPS_SIM_SKILL_RATE,
  type DpsSimConfig,
} from './dpsSimConfig';
import { createDpsSimMeter, type DpsSimMeter, type DpsSimMeterSummary } from './dpsSimMeter';
import { beginDpsSimDriver, endDpsSimDriver, dpsSimAreaAnchorDist, dpsSimDriverStats } from './dpsSimDriver';
import {
  startDpsSimClock, stopDpsSimClock, setDpsSimAfterStep, setDpsSimSpeed, dpsSimClockSteps, dpsSimClockSpeed, setDpsSimFastStateCopy,
} from './dpsSimClock';
import type { Enemy, EnemyType } from '../types/game';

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
  breakdown: { ledger: number | null; stageHpMult: number; stageBossExtraHpMult: number; appliedMult: number; formMult: number; expected: number | null };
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
  driver: { counterPresses: number; katanaIssen: number; brawlerTech: number };
  skillRate: number;
  skillSlotsUncapped: boolean;
  probe: DpsSimProbe;
}

/** 1発の検算(本編の関数で「今の設定ならこの値」を出す)。受け入れ条件3。 */
export interface DpsSimProbe {
  gun: { key: string; nonCrit: number; crit: number; parts: Record<string, number> } | null;
  katana: { lv: number; autoNonCrit: number; parts: Record<string, number> } | null;
}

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
  // 城ボス・天使・裏ボス・偶像・フィルは「台帳×ステージ×上乗せ」(=stageBossDiffMults の hp)。賞金首は台帳の欄が無い(区域と時刻で決まる)。
  const appliedMult = mult.hp;
  run.bossSpawns.push({
    type: e.type, id: e.id, atMs: gameTimeFromStart, maxHealth: e.maxHealth,
    breakdown: {
      ledger, stageHpMult: stageHpMult(stageId), stageBossExtraHpMult: stageBossExtraHpMult(stageId), appliedMult, formMult,
      expected: ledger !== null ? Math.round(Math.round(ledger * appliedMult) * formMult) : null,
    },
  });
};

const observeStep = (): void => {
  const r = run;
  if (!r) return;
  r.steps++;
  const st = useGameStore.getState();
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
  // 消えた個体の理由は本編の消失ログ(ENEMY_REMOVE_CAUSE・読むだけ)から引く=倒れた歩で消える型の撃破を取りこぼさない。
  r.meter.observe({ gameTime: st.gameTime, timeStopped, enemies, rank: getPuzzleDebug()?.rank ?? null, removedCause: id => ENEMY_REMOVE_CAUSE.get(id) });
};

/** 設定を入れて出撃する(本編の出撃の経路)。終わったら stopDpsSim。 */
export const startDpsSim = async (rawConfig: unknown, opts?: { stepsPerFrame?: number; budgetMs?: number; suspendRender?: boolean; fastCopy?: boolean }): Promise<void> => {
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
  };
  setDpsSimHooks({
    onDamageNumber: (v, crit) => { if (run?.metering) run.meter.noteNumber(v, crit); },
    onDrop: (type, value) => { if (run?.metering) run.meter.noteDrop(type, value); },
    onXp: (amount) => { if (run?.metering) run.meter.noteXp(amount); },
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
    skillRate: DPS_SIM_SKILL_RATE, counterRate: config.counterRate,
    onSquatRemoved: (e) => { if (run?.metering) run.meter.noteSquat(e.type); },
  });
  setDpsSimAfterStep(observeStep);
  setDpsSimRenderSuspended(false);
  if (opts?.fastCopy !== false) setDpsSimFastStateCopy(() => useGameStore.getState());
  startDpsSimClock({ stepsPerFrame: 1, budgetMs: 0 }); // 計測が始まるまでは等速(observeStep が切り替える)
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
    skillRate: DPS_SIM_SKILL_RATE,
    skillSlotsUncapped: r.config.skillUncap,
    probe: dpsSimProbe(),
  };
};

/** いまの結果(走らせたまま読む)。 */
export const dpsSimResultNow = (): DpsSimResult | null => buildResult() ?? lastResult;
export const dpsSimRunning = (): boolean => run !== null;
export const dpsSimConfigNow = (): DpsSimConfig | null => run?.config ?? null;
export const dpsSimMeterElapsedMs = (): number => run?.meter.elapsedMs() ?? 0;

/** 止める(時計・場・計測を外し、ゲームを止める)。結果の JSON を返す。 */
export const stopDpsSim = (): DpsSimResult | null => {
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
  opts?: { budgetMs?: number; boss?: string; glenForm2?: boolean; stopOnBossKill?: boolean; suspendRender?: boolean; timeoutRealMs?: number; fastCopy?: boolean },
): Promise<DpsSimResult | null> => {
  await startDpsSim(rawConfig, { budgetMs: opts?.budgetMs ?? 250, suspendRender: opts?.suspendRender !== false, fastCopy: opts?.fastCopy });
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
  return stopDpsSim();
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
