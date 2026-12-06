// DPSシミュレーションモードの計測器の直し(research/DPS_SIM_PLAN.md・2回目の発注「直すもの 1〜6」「足す角度 7〜12」)を固定する。
//  1 小烏丸など、本編で持てるサブ・近接が設定で消えない(消した時は droppedKeys に残る)
//  2 ボスの最大体力 = 本編で出る時の最大体力(フィルにステージ係数が2回掛からない)
//  3 賞金首の体力は設定の時刻Tの強さ
//  4 手段ごとの内訳(呼び出し元の取り方・手段の名・集計)
//  5 研究所は置き敵へ寄る / S7・EX は雑魚が測定対象外
//  6 ボスへ寄る(既定 chase)
import { describe, it, expect, afterEach } from 'vitest';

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
const cfg = await import('./dpsSimConfig');
const { makerBossMaxHealth } = await import('./makerBossHealth');
const { stageBossDiffMults } = await import('./stageDiffMults');
const { stageBossHealthFor, GATE_BOSS_HEALTH, HIDDEN_BOSS_HEALTH } = await import('../config/bossHealth');
const { stageHpMult, stageBossExtraHpMult } = await import('../config/stageDifficulty');
const { GLEN_FORM1_HP_MULT } = await import('./glenChain');
const { bountyMaxHealth } = await import('./bountyTick');
const { spawnEnemyAt } = await import('./enemyUtils');
const { createDpsSimMeter } = await import('./dpsSimMeter');
const { dpsSimChaseInput, dpsSimShouldChase, dpsSimBossEngageRange, DPS_SIM_CLOSE_RANGE_PX } = await import('./dpsSimDriver');
const { MELEE_RADIUS, PLAYER_HITBOX } = await import('../store/gameStore');
const bot = await import('./playtestBot');
const { decodeSourceMapLines, lookupSourceLine } = await import('./dpsSimSourceMap');
const sim = await import('./dpsSim');
const { BASE_CAP, R7_CAP_MIN, R7_CAP_MAX } = await import('./rankAssessor');
const { chaffTargetForKoma, cdForKoma, KOMA_ORDER } = await import('./scriptPuzzle');
const { FIXED_GUARDIANS } = await import('../data/fixedGuardians');
const { CATALOG_MELEE_KEYS } = await import('./weaponUtils');

const setRuntime = (c: Partial<import('./dpsSimConfig').DpsSimConfig>) =>
  flag.setDpsSimRuntime(cfg.buildDpsSimRuntime(cfg.normalizeDpsSimConfig(c)));
afterEach(() => { flag.setDpsSimRuntime(null); });

describe('1 本編で持てるサブ・近接は設定で消えない', () => {
  it('小烏丸・賢者の石・格闘・鞭が残る(装備選択の棚に無い物も)', () => {
    const c = cfg.normalizeDpsSimConfig({ subs: [{ key: 'murasame', level: 3 }, { key: 'sage-stone', level: 1 }, { key: 'brawler', level: 2 }, { key: 'whip', level: 1 }] });
    expect(c.subs.map(s => s.key)).toEqual(['murasame', 'sage-stone', 'brawler', 'whip']);
    expect(c.droppedKeys).toEqual([]);
  });
  it('サブの全部(型の全数)が通る・近接は台帳の全部が通る', () => {
    const all = cfg.normalizeDpsSimConfig({ subs: cfg.DPS_SIM_SUB_KEYS.map(k => ({ key: k, level: 1 })) });
    expect(all.subs.length).toBe(cfg.DPS_SIM_SUB_KEYS.length);
    for (const k of CATALOG_MELEE_KEYS) expect(cfg.normalizeDpsSimConfig({ meleeKey: k }).meleeKey).toBe(k);
  });
  it('知らないキーは捨てて droppedKeys に残す(正規化をもう1回通しても消えない)', () => {
    const c = cfg.normalizeDpsSimConfig({ subs: [{ key: 'no-such-sub', level: 1 }], skills: [{ key: 'no-such-skill', level: 1 }], gunKey: 'nope' });
    expect(c.droppedKeys).toEqual(expect.arrayContaining(['sub:no-such-sub', 'skill:no-such-skill', 'gunKey:nope']));
    expect(cfg.normalizeDpsSimConfig(c).droppedKeys).toEqual(c.droppedKeys);
  });
  it('守護霊(無銘=小烏丸)の読み込みで小烏丸が残る', () => {
    const g = FIXED_GUARDIANS.find(x => x.id === 'mumei')!;
    const c = cfg.dpsSimConfigFromGuardian(cfg.defaultDpsSimConfig(), g);
    expect(c.subs.map(s => s.key)).toContain('murasame');
  });
});

describe('2 ボスの最大体力 = 本編で出る時の最大体力(ステージ係数は1回)', () => {
  it('フィル(EX): 台帳×係数を1回(天使の判定に入っても2回掛けない)', () => {
    setRuntime({ stageId: 'stage-ex1' });
    const m = stageBossDiffMults().hp;
    expect(m).toBeCloseTo(stageHpMult('stage-ex1') * stageBossExtraHpMult('stage-ex1'));
    expect(m).not.toBe(1); // EX はボスだけ上乗せがある=2回掛けると見える
    const base = spawnEnemyAt('phillboss', 0, 0, 0).health;
    const got = makerBossMaxHealth({ type: 'phillboss', spawnedHealth: base, stageId: 'stage-ex1', hpMult: m, glenForm2: false, bountyBaseHp: null });
    // 本編の出現(useGameLoop のフィルの出現ブロック): Math.round(stageBossHealthFor('stage-ex1') * pMult.hp)
    expect(got).toBe(Math.round(stageBossHealthFor('stage-ex1') * m));
    expect(got).not.toBe(Math.round(Math.round(stageBossHealthFor('stage-ex1') * m) * m));
  });
  it('城ボス(S3)・グレン(S7 形態1/2)', () => {
    setRuntime({ stageId: 'stage-3' });
    const m3 = stageBossDiffMults().hp;
    // 本編の城ボスの出現: Math.round(stageBossHealthFor(stage) * cbMult.hp)
    expect(makerBossMaxHealth({ type: 'giantbat', spawnedHealth: 1, stageId: 'stage-3', hpMult: m3, glenForm2: false, bountyBaseHp: null }))
      .toBe(Math.round(stageBossHealthFor('stage-3') * m3));
    setRuntime({ stageId: 'stage-7' });
    const m7 = stageBossDiffMults().hp;
    const f = Math.round(stageBossHealthFor('stage-7') * m7);
    // 本編のグレン: 形態1=台帳×係数×GLEN_FORM1_HP_MULT / 形態2=台帳×係数
    expect(makerBossMaxHealth({ type: 'giantbat', spawnedHealth: 1, stageId: 'stage-7', hpMult: m7, glenForm2: false, bountyBaseHp: null })).toBe(Math.round(f * GLEN_FORM1_HP_MULT));
    expect(makerBossMaxHealth({ type: 'giantbat', spawnedHealth: 1, stageId: 'stage-7', hpMult: m7, glenForm2: true, bountyBaseHp: null })).toBe(f);
  });
  it('天使・裏ボス: 型の既定の体力×係数(本編の天使・裏ボスの出現と同じ)', () => {
    setRuntime({ stageId: 'stage-6' });
    const m = stageBossDiffMults().hp;
    for (const t of ['miguel', 'mimir'] as const) {
      const base = spawnEnemyAt(t, 0, 0, 0).health;
      expect(base).toBe(t === 'miguel' ? GATE_BOSS_HEALTH.miguel : HIDDEN_BOSS_HEALTH.mimir);
      expect(makerBossMaxHealth({ type: t, spawnedHealth: base, stageId: 'stage-6', hpMult: m, glenForm2: false, bountyBaseHp: null })).toBe(Math.round(base * m));
    }
  });
  it('賞金首: bountyMaxHealth(区域, 時刻)×係数(本編の spawnBountyEncounter と同じ)', () => {
    setRuntime({ stageId: 'stage-4' });
    const m = stageBossDiffMults().hp;
    const b = bountyMaxHealth(2, 0);
    expect(makerBossMaxHealth({ type: 'bounty-melee', spawnedHealth: 1, stageId: 'stage-4', hpMult: m, glenForm2: false, bountyBaseHp: b })).toBe(Math.round(b * m));
  });
  it('ボスメーカーの出現ブロックは最大体力を makerBossMaxHealth の1本で決める(係数の直書きが残っていない)', async () => {
    const raw = (await import('../hooks/useGameLoop.ts?raw')).default as string;
    const start = raw.indexOf('const makerBossNow: EnemyType | null');
    const end = raw.indexOf('addEnemy(mk);', start);
    expect(start).toBeGreaterThan(0);
    const block = raw.slice(start, end);
    expect(block).toContain('makerBossMaxHealth(');
    expect(block).not.toMatch(/mk\.health = mk\.maxHealth = Math\.round\(/);
    expect(block).not.toMatch(/bountyMaxHealth\([^)]*\)\s*\*\s*stageBossDiffMults/);
    expect(block).toMatch(/makerBossNow !== 'phillboss'/);
  });
});

describe('3 賞金首の体力は設定の時刻Tの強さ', () => {
  it('実ゲーム時間が0でも、T=7分なら7分の強さで出る(T=0とは違う)', () => {
    const at7 = bountyMaxHealth(0, 7 * 60_000); // sim でない時の7分
    const at0 = bountyMaxHealth(0, 0);
    expect(at7).toBeGreaterThan(at0);
    setRuntime({ strengthMin: 7 });
    expect(bountyMaxHealth(0, 0)).toBe(at7);
    expect(bountyMaxHealth(0, 123_456)).toBe(at7); // 台本の時計が進んでも強さはTのまま
    setRuntime({ strengthMin: 0 });
    expect(bountyMaxHealth(0, 9 * 60_000)).toBe(at0);
  });
  it('時刻Tは 0/3/5/7/10 を受け付ける', () => {
    for (const t of [0, 3, 5, 7, 10]) expect(cfg.buildDpsSimRuntime(cfg.normalizeDpsSimConfig({ strengthMin: t })).strengthTimeMs).toBe(t * 60_000);
  });
});

describe('4 手段ごとの内訳', () => {
  it('呼び出し元はスタックから取る(包み・計測は飛ばす)', () => {
    const stack = [
      'Error',
      '    at noteDpsSimHit (http://localhost:5199/zombie/src/utils/dpsSim.ts?t=1:450:10)',
      '    at Object.onHit (http://localhost:5199/zombie/src/utils/dpsSim.ts?t=1:300:5)',
      '    at Object.damageEnemy (http://localhost:5199/zombie/src/store/gameStore.ts?t=1:21000:7)',
      '    at http://localhost:5199/zombie/src/utils/masteryRun.ts:49:12',
      '    at withMastery (http://localhost:5199/zombie/src/utils/masteryRun.ts:49:12)',
      '    at http://localhost:5199/zombie/src/hooks/useGameLoop.ts?t=2:15000:20',
      '    at tick (http://localhost:5199/zombie/src/hooks/useGameLoop.ts?t=2:9000:3)',
    ].join('\n');
    const r = sim.dpsSimSiteFromStack(stack);
    expect(r.fn).toBeNull();
    expect(r.site).toBe('?@hooks/useGameLoop.ts:15000:20');
    expect(r.caller?.site).toBe('tick@hooks/useGameLoop.ts:9000:3');
  });
  it('手段の名(銃の弾・爆発・継続・カウンターの反撃・処刑・刀オート・一閃・格闘の段)', () => {
    const L = sim.dpsSimHitLabel;
    expect(L({ via: 'damageEnemy', key: 'rifle-t3', execute: false, channel: 'gun' }, null)).toBe('銃の弾[rifle-t3]');
    expect(L({ via: 'damageEnemy', key: 'heavy-grenade', execute: false, channel: 'other', blast: true }, 'tick')).toBe('爆発[heavy-grenade]@tick');
    expect(L({ via: 'damageEnemy', key: 'molotov', execute: false, channel: 'dot' }, null)).toBe('継続[molotov]');
    expect(L({ via: 'damageEnemy', key: 'knife-t1', execute: false, channel: 'other', counter: true }, null)).toBe('カウンターの反撃[knife-t1]');
    expect(L({ via: 'performKatanaStrike:auto', key: 'katana', execute: false }, null)).toBe('刀オート[katana]');
    expect(L({ via: 'performKatanaStrike:issen', key: 'katana', execute: true }, null)).toBe('一閃・処刑[katana]');
    expect(L({ via: 'triggerCounter:brawler-strike:jab', key: 'brawler', execute: false }, null)).toBe('格闘(jab)[brawler]');
  });
  it('集計: 手段ごとの合計(実減)・回数・最大・平均・会心・最大の出どころ', () => {
    const m = createDpsSimMeter();
    m.noteHit({ label: 'A', site: 's1', amount: 100, real: 60, crit: true, enemyType: 'zombie', boss: false });
    m.noteHit({ label: 'A', site: 's2', amount: 16385, real: 500, crit: false, enemyType: 'giantbat', boss: true });
    m.noteHit({ label: 'B', site: 's3', amount: 10, real: 10, crit: false, enemyType: 'bat', boss: false });
    const s = m.summary();
    expect(s.bySource.A).toMatchObject({ real: 560, amount: 16485, n: 2, crits: 1, max: 16385, maxEnemyType: 'giantbat', maxSite: 's2', realVsBoss: 500 });
    expect(s.bySource.A.mean).toBeCloseTo(16485 / 2);
    expect(Object.keys(s.bySource)).toEqual(['A', 'B']); // 実減の多い順
    expect(s.attribution.top1).toMatchObject({ label: 'A', amount: 16385, site: 's2' });
    expect(s.attribution.attributedReal).toBe(570);
  });
  it('ソースマップで変換後の行をソースの行へ戻す', () => {
    // 行1: [0→src0] / 行2: [0→src1], [2→src1]
    const lines = decodeSourceMapLines('AAAA;AACA,EAAE');
    expect(lines).toEqual([[[0, 0]], [[0, 1], [2, 1]]]);
    expect(lookupSourceLine(lines, 2, 3)).toBe(2);
    expect(lookupSourceLine(lines, 1, 1)).toBe(1);
    expect(lookupSourceLine(lines, 9, 1)).toBeNull();
  });
});

describe('5/6 寄り方・測定対象外', () => {
  it('ボスへは既定で寄る・研究所は雑魚へも寄る(自動)', () => {
    const d = cfg.normalizeDpsSimConfig({});
    expect(d.bossEngage).toBe('chase');
    expect(d.mobEngage).toBe('auto');
    expect(cfg.normalizeDpsSimConfig({ bossEngage: 'fixed', mobEngage: 'chase' })).toMatchObject({ bossEngage: 'fixed', mobEngage: 'chase' });
  });
  it('寄る入力(8方向)と、射程の8割より遠い時だけ寄る', () => {
    expect(dpsSimChaseInput(1, 0)).toEqual({ up: false, down: false, left: false, right: true });
    expect(dpsSimChaseInput(-0.7, -0.7)).toEqual({ up: true, down: false, left: true, right: false });
    expect(dpsSimShouldChase(100, 100)).toBe(true);
    expect(dpsSimShouldChase(79, 100)).toBe(false);
  });
  it('張り付き(close): 武器に関係なく、寄る目標の距離が近接の距離になる(chase/fixed は主力の射程のまま)', () => {
    expect(cfg.normalizeDpsSimConfig({ bossEngage: 'close' }).bossEngage).toBe('close');
    expect(cfg.normalizeDpsSimConfig({ bossEngage: 'nope' }).bossEngage).toBe('chase');
    expect(DPS_SIM_CLOSE_RANGE_PX).toBe(MELEE_RADIUS);
    const gun = { kind: 'gun' as const, px: 400 };
    const melee = { kind: 'melee' as const, px: 120 };
    expect(dpsSimBossEngageRange('close', gun)).toEqual({ kind: 'close', px: MELEE_RADIUS });
    expect(dpsSimBossEngageRange('close', melee)).toEqual({ kind: 'close', px: MELEE_RADIUS });
    expect(dpsSimBossEngageRange('chase', gun)).toEqual(gun);
    expect(dpsSimBossEngageRange('fixed', melee)).toEqual(melee);
    // 近接の距離の8割より遠ければ寄り続ける(ボスが離れても張り付く)。
    expect(dpsSimShouldChase(MELEE_RADIUS, MELEE_RADIUS)).toBe(true);
    expect(dpsSimShouldChase(MELEE_RADIUS * 0.5, MELEE_RADIUS)).toBe(false);
  });
  it('DPS部屋だけ、台帳の技(偶像の拳の溜め)を届く範囲・当たりの直前にカウンターの脅威として拾う', () => {
    expect(bot.LEDGER_PLAYER_BOX).toBe(PLAYER_HITBOX);
    const idol = spawnEnemyAt('idol', 0, 0, 0);
    const icx = idol.x + idol.width / 2, icy = idol.y + idol.height / 2;
    const pcx = icx + 60, pcy = icy; // 拳の帯(長さ90)の中
    const until = 10_000;
    const punch = { ...idol, bossState: 'idol-punch-windup', bossStateUntil: until } as typeof idol;
    const reactionMs = 150;
    const ctx = (t: number) => ({ gameTime: t, reactionMs });
    // 当たりの直前(反応遅延+150ms以内)だけ拾う。
    expect(bot.ledgerCounterThreatOf(pcx, pcy, punch, ctx(until - 1000))).toBe(false);
    expect(bot.ledgerCounterThreatOf(pcx, pcy, punch, ctx(until - reactionMs - bot.LEDGER_PRESS_LEAD_MS))).toBe(true);
    expect(bot.ledgerCounterThreatOf(pcx, pcy, punch, ctx(until))).toBe(false);
    // 帯の外・技の後の硬直は拾わない。
    expect(bot.ledgerCounterThreatOf(icx + 400, icy, punch, ctx(until - 100))).toBe(false);
    expect(bot.ledgerCounterThreatOf(pcx, pcy, { ...punch, bossState: 'idol-punch-recover' } as typeof idol, ctx(until - 100))).toBe(false);
    // decideCounterReaction: DPS部屋なら押す・それ以外では今どおり押さない。
    const run = (on: boolean) => {
      flag.__setDpsSimRunForTest(on);
      try {
        const st = bot.createCounterThreatState();
        const t0 = until - reactionMs - bot.LEDGER_PRESS_LEAD_MS;
        bot.decideCounterReaction('standard', st, pcx, pcy, [punch], [], t0, 0, () => 0, 'skilled');
        return bot.decideCounterReaction('standard', st, pcx, pcy, [punch], [], t0 + reactionMs, 0, () => 0, 'skilled');
      } finally { flag.__setDpsSimRunForTest(null); }
    };
    expect(run(true)).toBe(true);
    expect(run(false)).toBe(false);
  });
  it('S7・EX は雑魚が測定対象外(本編で通常湧きが無い)', () => {
    expect(Object.keys(sim.DPS_SIM_NO_MOB_STAGES).sort()).toEqual(['stage-7', 'stage-ex1']);
  });
});

describe('7〜12 足した角度', () => {
  it('腕前は1本のつまみ(既定0.7・旧 counterRate も読む)', () => {
    expect(cfg.normalizeDpsSimConfig({}).skill).toBe(0.7);
    expect(cfg.normalizeDpsSimConfig({ skill: 0.4 })).toMatchObject({ skill: 0.4, counterRate: 0.4 });
    expect(cfg.normalizeDpsSimConfig({ counterRate: 1 }).skill).toBe(1);
    expect(cfg.normalizeDpsSimConfig({ skill: 3 }).skill).toBe(1);
  });
  it('銃2丁目は別の種類だけ(同じ種類は捨てて記録)', () => {
    expect(cfg.normalizeDpsSimConfig({ gunKey: 'rifle-t3', gunKey2: 'shotgun-t2' }).gunKey2).toBe('shotgun-t2');
    const same = cfg.normalizeDpsSimConfig({ gunKey: 'rifle-t3', gunKey2: 'rifle-t2' });
    expect(same.gunKey2).toBe('');
    expect(same.droppedKeys.some(k => k.startsWith('gunKey2'))).toBe(true);
    expect(cfg.buildDpsSimInjection(cfg.normalizeDpsSimConfig({ gunKey: 'rifle-t3', gunKey2: 'shotgun-t2' })).gunKey2).toBe('shotgun-t2');
  });
  it('盤面の仕様はランクの関数から読む(R1〜R6 上限10・R7 は10→20)', () => {
    for (const r of [1, 4, 6]) {
      const sp = sim.dpsSimRankSpec(r);
      expect(sp.cap).toBe(BASE_CAP);
      for (const k of KOMA_ORDER) {
        expect(sp.byKoma[k].chaffTarget).toBe(chaffTargetForKoma(k, BASE_CAP));
        expect(sp.byKoma[k].cdMs).toBe(cdForKoma(k, r as 1, BASE_CAP, false, false));
      }
      expect(sp.nuisancePatterns.length).toBeGreaterThan(0);
    }
    const r7 = sim.dpsSimRankSpec(7);
    expect(r7.cap).toMatchObject({ min: R7_CAP_MIN, max: R7_CAP_MAX });
    expect(r7.byKoma.peak.chaffTarget).toEqual([chaffTargetForKoma('peak', R7_CAP_MIN), chaffTargetForKoma('peak', R7_CAP_MAX)]);
  });
});
