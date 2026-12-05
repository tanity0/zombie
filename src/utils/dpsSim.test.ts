// DPSシミュレーションモード(research/DPS_SIM_PLAN.md)の純関数・判定の配線テスト。
// 受け入れ条件: ②記録に何も書かない ①本編の式を通る(写していない)・中立化を外す(監査の反映 1)。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
} as Storage;
(globalThis as unknown as { window: unknown }).window = { location: { search: '?dpssim=1' }, localStorage: storage, addEventListener: () => {}, removeEventListener: () => {} };
(globalThis as unknown as { localStorage: Storage }).localStorage = storage;

const flag = await import('./dpsSimFlag');
const { installPracticeGuard } = await import('./practiceGuard');
const { isNoProgressRun } = await import('./bossPractice');
const { getSelectedStageId, setSelectedStageId, getSelectedFreeMode } = await import('../data/progress');
const { stageMobDiffMults, stageBossDiffMults } = await import('./stageDiffMults');
const { stageHpMult, stageBossExtraHpMult } = await import('../config/stageDifficulty');
const { timeVirtualArea } = await import('./timeDifficulty');
const { setStageDifficultyMults, spawnEnemyAtWithTier } = await import('./enemyUtils');
const cfg = await import('./dpsSimConfig');
const { createDpsSimMeter } = await import('./dpsSimMeter');
const { createSpecialCadence, specialCadenceDue, noteSpecialFired, dpsSimAreaAnchorDist } = await import('./dpsSimDriver');
const { setDpsSimFastStateCopy } = await import('./dpsSimClock');
const { brawlerComboDamageMult } = await import('./brawlerCombo');
const { MASTERY_MAX_MULT } = await import('../data/mastery');

const setRuntime = (c: Partial<import('./dpsSimConfig').DpsSimConfig>) =>
  flag.setDpsSimRuntime(cfg.buildDpsSimRuntime(cfg.normalizeDpsSimConfig(c)));

beforeEach(() => { store.clear(); });
afterEach(() => { flag.setDpsSimRuntime(null); });

describe('記録の関所(受け入れ条件2)', () => {
  it('?dpssim=1 は sim 判定・記録しない出撃(isNoProgressRun)になる', () => {
    expect(flag.isDpsSimRun()).toBe(true);
    expect(isNoProgressRun()).toBe(true);
  });
  it('関所を入れると進行・記録・熟練度・強化のキーに1つも書かない', () => {
    installPracticeGuard();
    const keys = ['zombie.progress.cleared', 'zombie.progress.highscores', 'zombie.progress.chronicle', 'zombie.progress.mastery',
      'zombie.progress.playerUpgrades', 'zombie.progress.gold', 'zombie.ghost.profile', 'zombie.progress.selectedStage'];
    for (const k of keys) localStorage.setItem(k, 'x');
    expect([...store.keys()]).toEqual([]);
  });
  it('出撃先は保存を書き換えずに上書きする(フリー出撃にもしない)', () => {
    installPracticeGuard();
    store.set('zombie.progress.selectedStage', 'stage-1');
    setRuntime({ stageId: 'stage-6' });
    expect(getSelectedStageId()).toBe('stage-6');
    expect(getSelectedFreeMode()).toBe(false);
    setSelectedStageId('stage-9');
    expect(store.get('zombie.progress.selectedStage')).toBe('stage-1');
    flag.setDpsSimRuntime(null);
    expect(getSelectedStageId()).toBe('stage-1');
  });
});

describe('中立化を外す(監査の反映 1)', () => {
  it('ステージ倍率は本編の値(S6 の雑魚とボス)', () => {
    setRuntime({ stageId: 'stage-6' });
    expect(stageMobDiffMults().hp).toBe(stageHpMult('stage-6'));
    expect(stageBossDiffMults().hp).toBeCloseTo(stageHpMult('stage-6') * stageBossExtraHpMult('stage-6'));
  });
  it('S1 と S6 で同じ型・同じ区域の雑魚の体力比が stageDifficulty の値どおり', () => {
    const hpAt = (stageId: string): number => {
      setRuntime({ stageId, strengthMin: 0 });
      const m = stageMobDiffMults();
      setStageDifficultyMults(m.hp, m.dmg);
      return spawnEnemyAtWithTier('zombie', 1000, 0, 0, 'none').maxHealth;
    };
    const s1 = hpAt('stage-1');
    const s6 = hpAt('stage-6');
    setStageDifficultyMults(1, 1);
    expect(s6 / s1).toBeCloseTo(stageHpMult('stage-6') / stageHpMult('stage-1'), 1);
  });
  it('熟練度を MAX にすると全ての武器に ×1.9 が乗る(masteryMultTable と同じ形)', () => {
    const inj = cfg.buildDpsSimInjection(cfg.applyGrowthPreset(cfg.defaultDpsSimConfig(), 'max'));
    expect(inj.masteryMult['handgun-t1']).toBeCloseTo(MASTERY_MAX_MULT);
    expect(inj.masteryMult.katana).toBeCloseTo(MASTERY_MAX_MULT);
    expect(inj.masteryMult.max).toBe(MASTERY_MAX_MULT);
    expect(inj.upgrades.attack).toEqual({ bought: 5, active: 5 });
    const none = cfg.buildDpsSimInjection(cfg.applyGrowthPreset(cfg.defaultDpsSimConfig(), 'none'));
    expect(none.masteryMult['handgun-t1']).toBeUndefined();
  });
});

describe('時刻・事件・クリ・コンボの上書き', () => {
  it('強さの時刻は T で固定(台本の時計=gameTime とは別)', () => {
    flag.setDpsSimRuntime(null);
    const at7 = timeVirtualArea(7 * 60_000);
    setRuntime({ strengthMin: 7 });
    expect(timeVirtualArea(0)).toBeCloseTo(at7);
    expect(timeVirtualArea(12 * 60_000)).toBeCloseTo(at7);
  });
  it('事件は既定で全部止め、入れた物だけ通す', () => {
    setRuntime({});
    for (const k of flag.DPS_SIM_EVENT_KINDS) expect(flag.dpsSimBlocks(k), k).toBe(true);
    setRuntime({ events: ['bounty'] });
    expect(flag.dpsSimBlocks('bounty')).toBe(false);
    expect(flag.dpsSimBlocks('gate')).toBe(true);
  });
  it('クリの扱いとコンボの固定', () => {
    setRuntime({ crit: 'always' });
    expect(flag.dpsSimCrit(false)).toBe(true);
    setRuntime({ crit: 'never' });
    expect(flag.dpsSimCrit(true)).toBe(false);
    setRuntime({ crit: 'roll' });
    expect(flag.dpsSimCrit(true)).toBe(true);
    setRuntime({ comboFixed: 8, comboTarget: 'brawler' });
    expect(brawlerComboDamageMult(0)).toBe(2);
    expect(flag.dpsSimComboFixed('comboMaster')).toBeNull();
    flag.setDpsSimRuntime(null);
    expect(brawlerComboDamageMult(0)).toBe(1);
  });
  it('ランクは固定・「査定に任せる」なら null', () => {
    setRuntime({ rank: 6 });
    expect(flag.dpsSimFixedRank()).toBe(6);
    setRuntime({ rank: 6, rankAssess: true });
    expect(flag.dpsSimFixedRank()).toBeNull();
  });
});

describe('設定の正規化', () => {
  it('スキルの枠は既定2・上限を外せば増やせる', () => {
    const skills = [{ key: 'berserker', level: 3 }, { key: 'combo-master', level: 3 }, { key: 'crit-up', level: 1 }];
    expect(cfg.normalizeDpsSimConfig({ skills }).skills.length).toBe(2);
    expect(cfg.normalizeDpsSimConfig({ skills, skillUncap: true }).skills.length).toBe(3);
  });
  it('S0(訓練)は対象外=既定のステージへ寄せる', () => {
    expect(cfg.normalizeDpsSimConfig({ stageId: 'stage-tutorial' }).stageId).toBe('stage-1');
  });
  it('プリセットは sessionStorage だけ(localStorage に書かない)', () => {
    const ss = new Map<string, string>();
    (globalThis as unknown as { sessionStorage: Storage }).sessionStorage = { ...storage, getItem: (k: string) => ss.get(k) ?? null, setItem: (k: string, v: string) => { ss.set(k, v); } } as Storage;
    cfg.saveDpsSimPreset('a', cfg.defaultDpsSimConfig());
    expect(Object.keys(cfg.loadDpsSimPresets())).toEqual(['a']);
    expect(store.size).toBe(0);
  });
});

describe('計測(dpsSimMeter)', () => {
  it('実際に減った体力は残り体力で頭打ち・倒した型と撃破時間を数える', () => {
    const m = createDpsSimMeter();
    const e = (hp: number, corpse = false) => ({ id: 'a', type: 'zombie', health: hp, maxHealth: 200, corpse, boss: false, area: 1, tier: undefined, inMelee: false });
    m.observe({ gameTime: 1000, timeStopped: false, enemies: [e(200)], rank: 4 });
    m.observe({ gameTime: 1500, timeStopped: false, enemies: [e(150)], rank: 4 });
    m.noteNumber(50, false);
    m.observe({ gameTime: 3000, timeStopped: false, enemies: [e(-80, true)], rank: 4 }); // 150 しか残っていない
    m.noteNumber(230, true);
    const s = m.summary();
    expect(s.damage.realTotal).toBe(200);
    expect(s.damage.numberTotal).toBe(280);
    expect(s.kills.byType.zombie.n).toBe(1);
    expect(s.kills.byType.zombie.meanTtkFromHitMs).toBe(1500);
    expect(s.kills.byType.zombie.meanTtkFromSpawnMs).toBe(2000);
    expect(s.spawns.byArea['1']).toBe(1);
    expect(s.hits.max).toBe(230);
  });
  it('ボスは演出が明けてからの時間と近接が届いていた割合', () => {
    const m = createDpsSimMeter();
    const b = (hp: number, inMelee: boolean) => ({ id: 'b', type: 'thor', health: hp, maxHealth: 1000, corpse: false, boss: true, area: 0, tier: undefined, inMelee });
    m.observe({ gameTime: 0, timeStopped: true, enemies: [b(1000, false)], rank: null });
    m.observe({ gameTime: 1000, timeStopped: false, enemies: [b(900, true)], rank: null });
    m.observe({ gameTime: 2000, timeStopped: false, enemies: [b(500, false)], rank: null });
    m.observe({ gameTime: 3000, timeStopped: false, enemies: [b(0, true)], rank: null });
    const s = m.summary();
    expect(s.bosses[0].fightMs).toBe(2000);
    expect(s.bosses[0].meleeReachFrac).toBeCloseTo(2 / 3);
    expect(s.bosses[0].by).toBe('hp0');
  });
  it('倒れた歩で消えるボスは(倒したと返された時だけ)撃破、印の無いまま消えたボスは退場に分ける', () => {
    const m = createDpsSimMeter();
    const b = (id: string, hp: number) => ({ id, type: 'giantbat', health: hp, maxHealth: 1000, corpse: false, boss: true, area: 0, tier: undefined, inMelee: false });
    m.observe({ gameTime: 0, timeStopped: false, enemies: [b('k', 1000), b('v', 1000)], rank: null });
    m.observe({ gameTime: 1000, timeStopped: false, enemies: [b('k', 150), b('v', 950)], rank: null });
    m.noteKilled('k');
    m.observe({ gameTime: 2000, timeStopped: false, enemies: [], rank: null });
    const s = m.summary();
    expect(s.bosses).toHaveLength(1);
    expect(s.bosses[0].by).toBe('vanish');
    expect(s.bosses[0].fightMs).toBe(2000);
    expect(s.damage.realTotal).toBe(850 + 150 + 50);
    expect(s.bossVanished).toEqual([{ type: 'giantbat', lastHp: 950, maxHp: 1000, dmg: 50, atMs: 2000 }]);
  });
  it('本編の消失ログが kill と言う個体は、削れ具合に関わらず撃破(大きな1発で消えた時)', () => {
    const m = createDpsSimMeter();
    const b = { id: 'z', type: 'thor', health: 9000, maxHealth: 10000, corpse: false, boss: true, area: 0, tier: undefined, inMelee: false };
    m.observe({ gameTime: 0, timeStopped: false, enemies: [{ ...b, health: 10000 }], rank: null });
    m.observe({ gameTime: 500, timeStopped: false, enemies: [b], rank: null });
    m.observe({ gameTime: 1000, timeStopped: false, enemies: [], rank: null, removedCause: id => (id === 'z' ? 'kill' : undefined) });
    expect(m.summary().bosses.map(x => [x.type, x.by, x.dmg])).toEqual([['thor', 'vanish', 10000]]);
  });
});

describe('場(dpsSimDriver の純関数)', () => {
  it('特殊操作の間隔=最小の間隔÷0.7', () => {
    const c = createSpecialCadence();
    expect(specialCadenceDue(c, 0, true, 0.7)).toBe(true);
    noteSpecialFired(c, 0);
    expect(specialCadenceDue(c, 500, false, 0.7)).toBe(false);
    expect(specialCadenceDue(c, 700, true, 0.7)).toBe(false); // 待ち明け=700ms → 1000ms まで待つ
    expect(specialCadenceDue(c, 999, true, 0.7)).toBe(false);
    expect(specialCadenceDue(c, 1001, true, 0.7)).toBe(true);
  });
  it('区域の帯の中央', () => {
    const t = [2250, 4500, 7500, 11250];
    expect(dpsSimAreaAnchorDist(0, t)).toBe(1125);
    expect(dpsSimAreaAnchorDist(2, t)).toBe(6000);
    expect(dpsSimAreaAnchorDist(4, t)).toBe(12750);
  });
});

describe('早送りの写し(結果は Object.assign と同一)', () => {
  it('同じ並び・同じ値・新しい物', () => {
    let state: Record<string, unknown> = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, i]));
    const real = Object.assign;
    setDpsSimFastStateCopy(() => state);
    try {
      const next = Object.assign({}, state, { k3: 'x', z: 1 }) as Record<string, unknown>;
      const ref = real({}, state, { k3: 'x', z: 1 }) as Record<string, unknown>;
      expect(Object.keys(next)).toEqual(Object.keys(ref));
      for (const k of Object.keys(ref)) expect(next[k]).toBe(ref[k]);
      expect(next).not.toBe(state);
      state = next;
      const n2 = Object.assign({}, state, { z: 2 }) as Record<string, unknown>;
      expect(Object.keys(n2)).toEqual(Object.keys(ref));
      expect(n2.z).toBe(2);
      // ストアの状態以外はそのまま
      const t = { a: 1 };
      expect(Object.assign(t, { b: 2 })).toBe(t);
    } finally {
      setDpsSimFastStateCopy(null);
    }
    expect(Object.assign).toBe(real);
  });
});
