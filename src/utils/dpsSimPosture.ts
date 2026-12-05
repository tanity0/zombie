// DPSシミュレーション(開発用・research/DPS_SIM_PLAN.md)の「体勢値」の計測。火力(体力の減り)と切り分けて、
// 体勢を何がどれだけ削ったか・何回崩れたか・紫の間が何秒あったかを数える。
//
// ★純関数の集計だけ(store・描画・時計に依存しない)。本編の体勢の式(utils/bossPosture)が知らせた「起きたこと」と、
// 毎歩の盤面の写し(ボスが紫か・世界が止まっているか)を受け取って数えるだけ。値は1つも変えない。

export interface PostureDamageNote {
  enemyId: string;
  enemyType: string;
  /** 本編の削りの手段名(postureChip の src。例 katana-issen / counter:D1 / gun-crit)。 */
  impact: string;
  /** どの攻撃から来たか(dpsSim が呼び出し元と熟練度の出どころから組む)。 */
  label: string;
  before: number;
  after: number;
  max: number;
  triggered: boolean;
  /** 削れなかった理由(null=削れた)。 */
  blocked: 'cd' | 'lock' | 'broken' | null;
  gameTime: number;
}

export interface PostureObserveEnemy { id: string; type: string; boss: boolean; broken: boolean; max: number }
export interface PostureObserveSnap { gameTime: number; timeStopped: boolean; enemies: readonly PostureObserveEnemy[] }

/** 崩し1回ぶん(紫の間に入った致命の一撃・銃の報酬)。 */
export interface PostureBreakRow {
  /** 崩れた時刻(演出明けからの秒)。 */
  atS: number;
  /**
   * 致命の一撃(本編の applyBrokenMeleeFatal が返した値の2つの項)。total=土台×5+報酬予算の残り、maxHpFrac=total/ボスの最大体力。
   * hitAmount/hitReal=その一撃が実際に当たった量と、実際に減った体力(呼び手の倍率・紅き夜・残り体力で切った後)。紫の間に致命が入らなければ null。
   */
  fatal: { base: number; reward: number; total: number; maxHpFrac: number; hitAmount: number | null; hitReal: number | null } | null;
  /** 紫の間の銃の報酬(本編の applyBrokenGunReward の bonus)の回数と合計。 */
  gunReward: { n: number; bonus: number };
}
export interface PostureSourceRow { amount: number; n: number; impact: string; share: number }
export interface PostureBossRow {
  id: string;
  type: string;
  /** 体勢の最大値。 */
  max: number;
  /** 崩した回数。 */
  breaks: number;
  /** 最初に崩れるまでの秒(そのボスの演出が明けてから)。崩れていなければ null。 */
  firstBreakS: number | null;
  /** 崩しの時刻(演出明けからの秒)と、その間隔(2回目以降)。 */
  breakAtS: number[];
  breakIntervalsS: number[];
  /** 崩しごとの致命の一撃・銃の報酬。 */
  breakRows: PostureBreakRow[];
  /** 紫だった秒の合計(ゲーム時間)。 */
  purpleS: number;
  /** 削った量の合計(体勢値)と、回復で戻った量。 */
  chipTotal: number;
  recovered: number;
  /** 削りの種類ごと。 */
  byImpact: Record<string, { amount: number; n: number }>;
  /** どの攻撃から来たかごと(削った量の多い順)。 */
  bySource: Record<string, PostureSourceRow>;
  /** 削りの入口に来たが削れなかった回数(cd=削りのCD / lock=再ブレイクのロック / broken=紫の間)。 */
  blocked: { cd: number; lock: number; broken: number };
}
export interface DpsSimPostureSummary {
  bosses: PostureBossRow[];
  /** ボス以外(強個体など)の崩し回数(参考)。 */
  nonBossBreaks: number;
}

export interface DpsSimPostureMeter {
  noteDamage: (n: PostureDamageNote) => void;
  noteRecover: (enemyId: string, amount: number) => void;
  /** 紫の報酬が出た(本編の関数が返した値の項)。maxHp=その時のボスの最大体力。 */
  noteReward: (enemyId: string, kind: 'fatal' | 'gun', base: number, reward: number, maxHp: number) => void;
  /** 直前の致命の一撃が実際に当たった量・減った体力(同じ歩の onHit から)。 */
  noteFatalHit: (enemyId: string, amount: number, real: number) => void;
  observe: (s: PostureObserveSnap) => void;
  summary: () => DpsSimPostureSummary;
}

interface Rec {
  type: string;
  boss: boolean;
  max: number;
  fightAt: number | null;
  breakAts: number[];
  breakRows: PostureBreakRow[];
  purpleMs: number;
  chip: number;
  recovered: number;
  byImpact: Map<string, { amount: number; n: number }>;
  bySource: Map<string, { amount: number; n: number; impact: string }>;
  blocked: { cd: number; lock: number; broken: number };
}

export const createDpsSimPostureMeter = (): DpsSimPostureMeter => {
  const recs = new Map<string, Rec>();
  let lastAt: number | null = null;
  const rec = (id: string, type: string, max: number): Rec => {
    let r = recs.get(id);
    if (!r) {
      r = { type, boss: false, max, fightAt: null, breakAts: [], breakRows: [], purpleMs: 0, chip: 0, recovered: 0, byImpact: new Map(), bySource: new Map(), blocked: { cd: 0, lock: 0, broken: 0 } };
      recs.set(id, r);
    }
    if (max > r.max) r.max = max;
    return r;
  };
  return {
    noteDamage: (n) => {
      const r = rec(n.enemyId, n.enemyType, n.max);
      if (n.blocked) { r.blocked[n.blocked]++; return; }
      const amount = Math.max(0, n.before - n.after);
      r.chip += amount;
      const im = r.byImpact.get(n.impact) ?? { amount: 0, n: 0 };
      im.amount += amount; im.n++;
      r.byImpact.set(n.impact, im);
      const so = r.bySource.get(n.label) ?? { amount: 0, n: 0, impact: n.impact };
      so.amount += amount; so.n++;
      r.bySource.set(n.label, so);
      if (n.triggered) {
        r.breakAts.push(n.gameTime);
        r.breakRows.push({ atS: (n.gameTime - (r.fightAt ?? 0)) / 1000, fatal: null, gunReward: { n: 0, bonus: 0 } });
      }
    },
    noteReward: (id, kind, base, reward, maxHp) => {
      const r = recs.get(id);
      const b = r?.breakRows[r.breakRows.length - 1];
      if (!b) return; // 計測の前に崩れていた
      if (kind === 'gun') { b.gunReward.n++; b.gunReward.bonus += reward; return; }
      const total = base + reward;
      if (!b.fatal) b.fatal = { base, reward, total, maxHpFrac: maxHp > 0 ? total / maxHp : 0, hitAmount: null, hitReal: null };
    },
    noteFatalHit: (id, amount, real) => {
      const r = recs.get(id);
      const f = r?.breakRows[r.breakRows.length - 1]?.fatal;
      if (f && f.hitAmount === null) { f.hitAmount = amount; f.hitReal = real; }
    },
    noteRecover: (id, amount) => {
      const r = recs.get(id);
      if (r && amount > 0) r.recovered += amount;
    },
    observe: (s) => {
      const dt = lastAt === null ? 0 : Math.max(0, s.gameTime - lastAt);
      lastAt = s.gameTime;
      for (const e of s.enemies) {
        const r = rec(e.id, e.type, e.max);
        if (e.boss) r.boss = true;
        if (r.fightAt === null && !s.timeStopped) r.fightAt = s.gameTime;
        if (e.broken) r.purpleMs += dt;
      }
    },
    summary: () => {
      const bosses: PostureBossRow[] = [];
      let nonBossBreaks = 0;
      for (const [id, r] of recs) {
        if (!r.boss) { nonBossBreaks += r.breakAts.length; continue; }
        const from = r.fightAt ?? 0;
        const breakAtS = r.breakAts.map(t => (t - from) / 1000);
        bosses.push({
          id, type: r.type, max: r.max, breaks: r.breakAts.length,
          firstBreakS: breakAtS.length ? breakAtS[0] : null,
          breakAtS,
          breakIntervalsS: breakAtS.slice(1).map((t, i) => t - breakAtS[i]),
          breakRows: r.breakRows.map(b => ({ ...b, fatal: b.fatal ? { ...b.fatal } : null, gunReward: { ...b.gunReward } })),
          purpleS: r.purpleMs / 1000,
          chipTotal: r.chip, recovered: r.recovered,
          byImpact: Object.fromEntries([...r.byImpact.entries()].sort((a, b) => b[1].amount - a[1].amount).map(([k, v]) => [k, { ...v }])),
          bySource: Object.fromEntries([...r.bySource.entries()].sort((a, b) => b[1].amount - a[1].amount)
            .map(([k, v]) => [k, { amount: v.amount, n: v.n, impact: v.impact, share: r.chip > 0 ? v.amount / r.chip : 0 }])),
          blocked: { ...r.blocked },
        });
      }
      return { bosses, nonBossBreaks };
    },
  };
};
