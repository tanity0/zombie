// DPSシミュレーションの計測(research/DPS_SIM_PLAN.md 発注書「計測の表示」・監査の反映 7/8/12)。
//
// ★純関数の集計だけ(store・描画・時計に依存しない)。毎歩の「盤面の写し」と、本編が出したダメージの数字を受け取って数える。
//  - DPS の主 = **実際に減った体力**(1歩の間に減った分。残り体力で頭打ち=死んだ1発の余りは数えない)。
//  - 並べて「ダメージ数字の合計」と、その差(数字は切り上げ・余りを含む)。
//  - 撃破時間の主 = 最初に当たってから倒れるまで / 参考 = 湧いてから倒れるまで。型ごと。
//  - ボス = 登場の演出が明けてから倒れるまで + 近接が届いていた時間の割合。
//  - 盤面の数(現在/平均/最大)・倒した数/分・敵ごとの実区域の割合・居座りで外した数・落ちたはずの量。

export interface MeterEnemySnap {
  id: string;
  type: string;
  health: number;
  maxHealth: number;
  /** 死体(倒れ中)か。 */
  corpse: boolean;
  boss: boolean;
  /** 湧いた区域(enemy.distanceZone)。 */
  area: number | undefined;
  /** 色(tier)。 */
  tier: string | undefined;
  /** プレイヤーの近接が届く距離にいるか(ボスの「届いていた割合」用)。 */
  inMelee: boolean;
}

export interface MeterSnap {
  gameTime: number;
  /** 世界が止まっている(登場の演出・ヒットストップ)。ボスの撃破時間の起点に使う。 */
  timeStopped: boolean;
  enemies: readonly MeterEnemySnap[];
  rank: number | null;
  /** 盤面から消えた個体の理由(本編の消失ログ)。'kill'=倒した。 */
  removedCause?: (id: string) => string | undefined;
}

interface EnemyRec {
  type: string;
  boss: boolean;
  seenAt: number;
  firstHitAt: number | null;
  /** ボスの戦闘開始(演出が明けた最初の時刻)。 */
  fightAt: number | null;
  prevHp: number;
  maxHp: number;
  dmg: number;
  area: number | undefined;
  tier: string | undefined;
  meleeSteps: number;
  fightSteps: number;
  /** 体力が増えた量(回復・形態の入れ替え)。 */
  healed: number;
}

export interface KillRow { type: string; ttkFromHitMs: number | null; ttkFromSpawnMs: number; maxHp: number; area: number | undefined; tier: string | undefined }
/**
 * by='hp0'=体力0(死体)を見た / 'vanish'=倒れた歩で盤面から消えた(城ボス・裏ボスは倒れると同じ歩で消える型がある)。
 * 消えた個体は、本編の消失ログが「倒した(kill)」と言う時(または noteKilled の印)だけ撃破に数える(無ければ退場=bossVanished)。
 */
export interface BossKillRow extends KillRow { fightMs: number | null; meleeReachFrac: number; by: 'hp0' | 'vanish'; dmg: number; healed: number }

/** 1発(本編のダメージ適用点で拾った物)。label=手段(dpsSim が組む)・site=呼び出し元(関数@ファイル:行)。 */
export interface MeterHit { label: string; site: string; amount: number; real: number; crit: boolean; enemyType: string; boss: boolean }
export interface SourceRow {
  /** 実際に減った体力の合計(主)。 */
  real: number;
  /** 適用しようとした量の合計(残り体力で切る前)。 */
  amount: number;
  n: number;
  crits: number;
  /** 1発の最大(適用しようとした量)とその時の相手・呼び出し元。 */
  max: number; maxEnemyType: string; maxSite: string;
  /** 平均の1発(適用しようとした量)。 */
  mean: number;
  /** ボスへ入った実減。 */
  realVsBoss: number;
  /** 呼び出し元ごとの実減(上位5)。 */
  sites: { site: string; real: number; n: number }[];
  /** 全体の実減に対する割合。 */
  share: number;
}

export interface DpsSimMeter {
  observe: (s: MeterSnap) => void;
  /** 1発の出どころ(手段)を数える。 */
  noteHit: (h: MeterHit) => void;
  noteNumber: (value: number, crit: boolean) => void;
  noteDrop: (type: string, value: number) => void;
  noteXp: (amount: number) => void;
  noteSquat: (type: string) => void;
  /** 本編の damageEnemy が倒したと返した個体(同じ歩で盤面から消える型の撃破を取りこぼさない)。 */
  noteKilled: (id: string) => void;
  /** 計測の起点からの経過(ゲーム時間ms)。 */
  elapsedMs: () => number;
  summary: () => DpsSimMeterSummary;
}

export interface DpsSimMeterSummary {
  elapsedMs: number;
  damage: { realTotal: number; numberTotal: number; numberMinusReal: number; dpsReal: number; dpsNumbers: number; dpsRecent10s: number };
  /** topNonCrit/topCrit=よく出た数字(検算用・上位5つ)。 */
  hits: { count: number; max: number; mean: number; crits: number; critRate: number; topNonCrit: { value: number; n: number }[]; topCrit: { value: number; n: number }[] };
  kills: { total: number; perMin: number; byType: Record<string, { n: number; meanTtkFromHitMs: number | null; meanTtkFromSpawnMs: number; meanMaxHp: number }> };
  board: { current: number; mean: number; max: number };
  spawns: { total: number; byType: Record<string, number>; byArea: Record<string, number>; byTier: Record<string, number> };
  bosses: BossKillRow[];
  bossAlive: { type: string; hp: number; maxHp: number; fightMs: number | null; dmg: number; meleeReachFrac: number }[];
  /** 倒れずに消えたボス(退場・帰巣)。 */
  bossVanished: { type: string; lastHp: number; maxHp: number; dmg: number; atMs: number }[];
  squat: { removed: number; byType: Record<string, number> };
  drops: { byType: Record<string, { n: number; value: number }>; xp: number };
  rank: { last: number | null; changes: { atMs: number; rank: number }[] };
  /**
   * 手段ごとの内訳(本編のダメージ適用点=damageEnemy の末尾と、damageEnemy を通らない5関数の貯める口で拾った1発)。
   * attributedReal=拾った1発の実減の合計 / unattributedReal=盤面の写しで数えた実減との差(適用点を通らない減り・回復の打ち消しなど)。
   */
  bySource: Record<string, SourceRow>;
  attribution: { attributedReal: number; unattributedReal: number; hits: number; top1: { label: string; amount: number; site: string; enemyType: string } | null };
}

const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export const createDpsSimMeter = (): DpsSimMeter => {
  const recs = new Map<string, EnemyRec>();
  const kills: KillRow[] = [];
  const bossKills: BossKillRow[] = [];
  const bossVanished: DpsSimMeterSummary['bossVanished'] = [];
  const killedIds = new Set<string>();
  let startAt: number | null = null;
  let lastAt = 0;
  let realTotal = 0;
  const perSecond = new Map<number, number>(); // 秒 → 実際に減った体力
  let numberTotal = 0, hitCount = 0, hitMax = 0, crits = 0;
  const nonCritHist = new Map<number, number>(), critHist = new Map<number, number>();
  const top = (m: Map<number, number>): { value: number; n: number }[] =>
    [...m.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, 5).map(([value, n]) => ({ value, n }));
  let boardSum = 0, boardSteps = 0, boardMax = 0, boardCur = 0;
  const spawnByType: Record<string, number> = {}, spawnByArea: Record<string, number> = {}, spawnByTier: Record<string, number> = {};
  let spawnTotal = 0;
  let squat = 0;
  const squatByType: Record<string, number> = {};
  const drops: Record<string, { n: number; value: number }> = {};
  let xp = 0;
  let lastRank: number | null = null;
  const rankChanges: { atMs: number; rank: number }[] = [];

  const bump = (o: Record<string, number>, k: string): void => { o[k] = (o[k] ?? 0) + 1; };
  interface SrcAcc { real: number; amount: number; n: number; crits: number; max: number; maxEnemyType: string; maxSite: string; realVsBoss: number; sites: Map<string, { real: number; n: number }> }
  const sources = new Map<string, SrcAcc>();
  let attributedReal = 0, attributedHits = 0;
  let top1: DpsSimMeterSummary['attribution']['top1'] = null;

  const observe = (s: MeterSnap): void => {
    if (startAt === null) startAt = s.gameTime;
    lastAt = s.gameTime;
    const sec = Math.floor((s.gameTime - startAt) / 1000);
    if (s.rank !== null && s.rank !== lastRank) { lastRank = s.rank; rankChanges.push({ atMs: s.gameTime - startAt, rank: s.rank }); }
    let board = 0;
    const present = new Set<string>();
    for (const e of s.enemies) {
      present.add(e.id);
      let r = recs.get(e.id);
      if (!r) {
        if (e.corpse || e.health <= 0) continue; // 計測の前から倒れていた
        r = { type: e.type, boss: e.boss, seenAt: s.gameTime, firstHitAt: null, fightAt: null, prevHp: e.health, maxHp: e.maxHealth, dmg: 0, area: e.area, tier: e.tier, meleeSteps: 0, fightSteps: 0, healed: 0 };
        recs.set(e.id, r);
        spawnTotal++;
        bump(spawnByType, e.type);
        bump(spawnByArea, String(e.area ?? '?'));
        bump(spawnByTier, e.tier ?? 'normal');
      }
      if (r.prevHp <= 0) continue; // 既に倒れた
      const hpNow = e.corpse ? 0 : Math.max(0, e.health);
      if (e.maxHealth > r.maxHp) r.maxHp = e.maxHealth;
      if (r.boss && r.fightAt === null && !s.timeStopped) r.fightAt = s.gameTime;
      if (r.boss && r.fightAt !== null) { r.fightSteps++; if (e.inMelee) r.meleeSteps++; }
      const lost = Math.max(0, r.prevHp - hpNow); // 残り体力で頭打ち(回復は数えない)
      if (hpNow > r.prevHp) r.healed += hpNow - r.prevHp;
      if (lost > 0) {
        r.dmg += lost;
        realTotal += lost;
        perSecond.set(sec, (perSecond.get(sec) ?? 0) + lost);
        if (r.firstHitAt === null) r.firstHitAt = s.gameTime;
      }
      r.prevHp = hpNow;
      if (hpNow <= 0) {
        const row: KillRow = {
          type: r.type, ttkFromHitMs: r.firstHitAt !== null ? s.gameTime - r.firstHitAt : null,
          ttkFromSpawnMs: s.gameTime - r.seenAt, maxHp: r.maxHp, area: r.area, tier: r.tier,
        };
        if (r.boss) bossKills.push({ ...row, fightMs: r.fightAt !== null ? s.gameTime - r.fightAt : null, meleeReachFrac: r.fightSteps ? r.meleeSteps / r.fightSteps : 0, by: 'hp0', dmg: r.dmg, healed: r.healed });
        else kills.push(row);
      } else if (!r.boss) board++;
    }
    // 消えた(画面外の回収・居座りの掃除)個体は記録から外す(倒した数には入れない)。
    for (const [id, r] of recs) {
      if (present.has(id) || r.prevHp <= 0) continue;
      if (killedIds.has(id) || s.removedCause?.(id) === 'kill') {
        // 倒れた歩で消えた(本編が倒したと返した)=撃破。最後の1発の残り(消えて見えなかった分)も実際に減った体力に足す。
        realTotal += r.prevHp;
        perSecond.set(sec, (perSecond.get(sec) ?? 0) + r.prevHp);
        const row: KillRow = {
          type: r.type, ttkFromHitMs: r.firstHitAt !== null ? s.gameTime - r.firstHitAt : null, ttkFromSpawnMs: s.gameTime - r.seenAt,
          maxHp: r.maxHp, area: r.area, tier: r.tier,
        };
        if (r.boss) bossKills.push({ ...row, fightMs: r.fightAt !== null ? s.gameTime - r.fightAt : null, meleeReachFrac: r.fightSteps ? r.meleeSteps / r.fightSteps : 0, by: 'vanish', dmg: r.dmg + r.prevHp, healed: r.healed });
        else kills.push(row);
        killedIds.delete(id);
      } else if (r.boss) {
        bossVanished.push({ type: r.type, lastHp: r.prevHp, maxHp: r.maxHp, dmg: r.dmg, atMs: s.gameTime - (startAt ?? 0) });
      }
      recs.delete(id);
    }
    boardCur = board;
    boardSum += board; boardSteps++;
    if (board > boardMax) boardMax = board;
  };

  const summary = (): DpsSimMeterSummary => {
    const elapsedMs = startAt === null ? 0 : lastAt - startAt;
    const secs = Math.max(1e-9, elapsedMs / 1000);
    const lastSec = Math.floor(elapsedMs / 1000);
    let recent = 0;
    for (let k = lastSec - 9; k <= lastSec; k++) recent += perSecond.get(k) ?? 0;
    const recentSecs = Math.max(1e-9, Math.min(10, secs));
    const byType: DpsSimMeterSummary['kills']['byType'] = {};
    const types = [...new Set(kills.map(k => k.type))];
    for (const t of types) {
      const ks = kills.filter(k => k.type === t);
      const fromHit = ks.map(k => k.ttkFromHitMs).filter((v): v is number => v !== null);
      byType[t] = { n: ks.length, meanTtkFromHitMs: fromHit.length ? mean(fromHit) : null, meanTtkFromSpawnMs: mean(ks.map(k => k.ttkFromSpawnMs)), meanMaxHp: mean(ks.map(k => k.maxHp)) };
    }
    const bossAlive = [...recs.values()].filter(r => r.boss && r.prevHp > 0).map(r => ({
      type: r.type, hp: r.prevHp, maxHp: r.maxHp, fightMs: r.fightAt !== null ? lastAt - r.fightAt : null, dmg: r.dmg,
      meleeReachFrac: r.fightSteps ? r.meleeSteps / r.fightSteps : 0,
    }));
    return {
      elapsedMs,
      damage: {
        realTotal, numberTotal, numberMinusReal: numberTotal - realTotal,
        dpsReal: realTotal / secs, dpsNumbers: numberTotal / secs, dpsRecent10s: recent / recentSecs,
      },
      hits: { count: hitCount, max: hitMax, mean: hitCount ? numberTotal / hitCount : 0, crits, critRate: hitCount ? crits / hitCount : 0, topNonCrit: top(nonCritHist), topCrit: top(critHist) },
      kills: { total: kills.length, perMin: kills.length / (secs / 60), byType },
      board: { current: boardCur, mean: boardSteps ? boardSum / boardSteps : 0, max: boardMax },
      spawns: { total: spawnTotal, byType: { ...spawnByType }, byArea: { ...spawnByArea }, byTier: { ...spawnByTier } },
      bosses: bossKills.map(b => ({ ...b })),
      bossAlive,
      bossVanished: bossVanished.slice(),
      squat: { removed: squat, byType: { ...squatByType } },
      drops: { byType: JSON.parse(JSON.stringify(drops)) as Record<string, { n: number; value: number }>, xp },
      rank: { last: lastRank, changes: rankChanges.slice() },
      bySource: Object.fromEntries([...sources.entries()].sort((a, b) => b[1].real - a[1].real).map(([k, a]) => [k, {
        real: a.real, amount: a.amount, n: a.n, crits: a.crits, max: a.max, maxEnemyType: a.maxEnemyType, maxSite: a.maxSite,
        mean: a.n ? a.amount / a.n : 0, realVsBoss: a.realVsBoss,
        sites: [...a.sites.entries()].sort((x, y) => y[1].real - x[1].real).slice(0, 5).map(([site, v]) => ({ site, real: v.real, n: v.n })),
        share: attributedReal > 0 ? a.real / attributedReal : 0,
      }])),
      attribution: { attributedReal, unattributedReal: realTotal - attributedReal, hits: attributedHits, top1: top1 ? { ...top1 } : null },
    };
  };

  return {
    observe,
    noteHit: (h) => {
      let a = sources.get(h.label);
      if (!a) { a = { real: 0, amount: 0, n: 0, crits: 0, max: 0, maxEnemyType: '', maxSite: '', realVsBoss: 0, sites: new Map() }; sources.set(h.label, a); }
      a.real += h.real; a.amount += h.amount; a.n++;
      if (h.crit) a.crits++;
      if (h.boss) a.realVsBoss += h.real;
      if (h.amount > a.max) { a.max = h.amount; a.maxEnemyType = h.enemyType; a.maxSite = h.site; }
      const st = a.sites.get(h.site) ?? { real: 0, n: 0 };
      st.real += h.real; st.n++;
      a.sites.set(h.site, st);
      attributedReal += h.real; attributedHits++;
      if (!top1 || h.amount > top1.amount) top1 = { label: h.label, amount: h.amount, site: h.site, enemyType: h.enemyType };
    },
    noteNumber: (value, crit) => {
      numberTotal += value; hitCount++;
      if (value > hitMax) hitMax = value;
      if (crit) crits++;
      const h = crit ? critHist : nonCritHist;
      h.set(value, (h.get(value) ?? 0) + 1);
    },
    noteDrop: (type, value) => { const o = drops[type] ?? (drops[type] = { n: 0, value: 0 }); o.n++; o.value += value; },
    noteXp: (amount) => { xp += amount; },
    noteSquat: (type) => { squat++; bump(squatByType, type); },
    noteKilled: (id) => { killedIds.add(id); },
    elapsedMs: () => (startAt === null ? 0 : lastAt - startAt),
    summary,
  };
};
