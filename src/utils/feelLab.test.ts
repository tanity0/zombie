// FEEL_LAB — 手触り実験室の純関数(utils/feelLab.ts)。
import { describe, it, expect, afterEach } from 'vitest';
import {
  classifyFeelHit, feelHitstopMs, FEEL_HITSTOP_MS, FEEL_LIGHT_STOP_GAP_MS,
  advancePitchLadder, PITCH_LADDER_INIT, FEEL_PITCH_MAX_STEP, FEEL_PITCH_WINDOW_MS,
  feelComboTier, advanceCombo, COMBO_INIT, FEEL_COMBO_WINDOW_MS,
  feelLastHitProtect, FEEL_LAST_HIT, shrinkHurtbox, feelHitFlash, feelVignetteAlpha, feelVignetteSides,
  feelDesatAmount, feelHeartRate, feelZombiesToSpawn, FEEL_ZOMBIE_TARGET,
} from './feelLab';
import { beginPracticeRun, endPracticeRun, practiceSlotByKey, FEEL_LAB_SLOT_KEY, SCARECROW_SLOT_KEY, isFeelLabRun } from './bossPractice';
import { feelLabHurtPlayer, feelLabIncomingDamage, feelLabMeleeMul, feelLabPickupRate, resetFeelLabRuntime } from './feelLabRuntime';

describe('1. 段つきヒットストップ', () => {
  it('とどめ > 重い > 軽い。重さは1発の割合で決まる', () => {
    expect(classifyFeelHit(5, 100, true)).toBe('finisher');
    expect(classifyFeelHit(40, 100, false)).toBe('heavy');
    expect(classifyFeelHit(10, 100, false)).toBe('light');
    expect(FEEL_HITSTOP_MS.light).toBeLessThan(FEEL_HITSTOP_MS.heavy);
    expect(FEEL_HITSTOP_MS.heavy).toBeLessThan(FEEL_HITSTOP_MS.finisher);
  });
  it('軽い当たりは前の止めから間を空ける。重い・とどめは毎回', () => {
    expect(feelHitstopMs('light', 1000, 1000 - FEEL_LIGHT_STOP_GAP_MS + 1)).toBe(0);
    expect(feelHitstopMs('light', 1000, 1000 - FEEL_LIGHT_STOP_GAP_MS)).toBe(FEEL_HITSTOP_MS.light);
    expect(feelHitstopMs('heavy', 1000, 999)).toBe(FEEL_HITSTOP_MS.heavy);
    expect(feelHitstopMs('finisher', 1000, 999)).toBe(FEEL_HITSTOP_MS.finisher);
  });
});

describe('3. 被弾の白は2コマだけ', () => {
  it('33ms 未満だけ満の白', () => {
    expect(feelHitFlash(0)).toBe(1);
    expect(feelHitFlash(32)).toBe(1);
    expect(feelHitFlash(33)).toBe(0);
    expect(feelHitFlash(-1)).toBe(0);
  });
});

describe('5. 音程の梯子', () => {
  it('0.6秒以内なら1段ずつ上がり、8段で止まる', () => {
    let st = PITCH_LADDER_INIT;
    const rates: number[] = [];
    for (let i = 0; i < 12; i++) { const r = advancePitchLadder(st, i * 100); st = r.state; rates.push(r.rate); }
    expect(rates[0]).toBe(1);
    for (let i = 1; i <= FEEL_PITCH_MAX_STEP; i++) expect(rates[i]).toBeGreaterThan(rates[i - 1]);
    expect(st.step).toBe(FEEL_PITCH_MAX_STEP);
    expect(rates[11]).toBe(rates[FEEL_PITCH_MAX_STEP]);
  });
  it('0.6秒空いたら最初の音へ戻る', () => {
    const a = advancePitchLadder(PITCH_LADDER_INIT, 0);
    const b = advancePitchLadder(a.state, 100);
    expect(b.state.step).toBe(1);
    const c = advancePitchLadder(b.state, 100 + FEEL_PITCH_WINDOW_MS + 1);
    expect(c.state.step).toBe(0);
    expect(c.rate).toBe(1);
  });
});

describe('6. 連続ヒットの段', () => {
  it('50 / 100 / 200 で段が上がる', () => {
    expect(feelComboTier(49)).toBe(0);
    expect(feelComboTier(50)).toBe(1);
    expect(feelComboTier(100)).toBe(2);
    expect(feelComboTier(199)).toBe(2);
    expect(feelComboTier(200)).toBe(3);
  });
  it('段を跨いだ足しだけ tierUp を返し、2秒空いたら数え直す', () => {
    let st = COMBO_INIT;
    const ups: number[] = [];
    for (let i = 0; i < 210; i++) { const r = advanceCombo(st, 1, i * 10); st = r.state; if (r.tierUp) ups.push(r.tierUp); }
    expect(ups).toEqual([1, 2, 3]);
    const r = advanceCombo(st, 1, st.lastAt + FEEL_COMBO_WINDOW_MS + 1);
    expect(r.state.count).toBe(1);
    expect(r.tierUp).toBe(0);
  });
});

describe('7/9. 赤い縁・色抜け・心音', () => {
  it('赤い縁は約0.4秒で消え、来た側の辺だけが濃い', () => {
    expect(feelVignetteAlpha(40)).toBeCloseTo(1);
    expect(feelVignetteAlpha(400)).toBe(0);
    const s = feelVignetteSides(-10, 0);
    expect(s.left).toBe(1);
    expect(s.right).toBe(0);
  });
  it('25%以上は色も心音も素のまま、下がるほど強まる', () => {
    expect(feelDesatAmount(0.25)).toBe(0);
    expect(feelDesatAmount(0.1)).toBeGreaterThan(feelDesatAmount(0.2));
    expect(feelHeartRate(0.25)).toBe(1);
    expect(feelHeartRate(0)).toBeCloseTo(1.8);
    expect(feelHeartRate(0.05)).toBeGreaterThan(feelHeartRate(0.2));
  });
});

describe('10. 受ける体を足元据え置きで縮める', () => {
  it('80%・下辺の中央が動かない', () => {
    const r = shrinkHurtbox({ x: 100, y: 200, width: 40, height: 50 });
    expect(r.width).toBeCloseTo(32);
    expect(r.height).toBeCloseTo(40);
    expect(r.x + r.width / 2).toBeCloseTo(120);
    expect(r.y + r.height).toBeCloseTo(250);
  });
});

describe('11. 最後の一撃の保護', () => {
  it('10%未満は ×0.6', () => {
    expect(feelLastHitProtect(5, 9, 100, 0, -Infinity).amount).toBeCloseTo(3);
    expect(feelLastHitProtect(5, 50, 100, 0, -Infinity).amount).toBe(5);
  });
  it('倒れる一撃は体力1で残る(8秒に1度だけ)', () => {
    const a = feelLastHitProtect(50, 20, 100, 10_000, -Infinity);
    expect(a).toEqual({ amount: 19, saved: true });
    const b = feelLastHitProtect(50, 20, 100, 10_000 + FEEL_LAST_HIT.cooldownMs - 1, 10_000);
    expect(b.saved).toBe(false);
    expect(b.amount).toBe(50);
    const c = feelLastHitProtect(50, 20, 100, 10_000 + FEEL_LAST_HIT.cooldownMs, 10_000);
    expect(c.saved).toBe(true);
  });
});

describe('雑魚の流れ', () => {
  it('5体未満で、間隔が空いていれば1体', () => {
    expect(feelZombiesToSpawn(FEEL_ZOMBIE_TARGET, 10_000, 0)).toBe(0);
    expect(feelZombiesToSpawn(FEEL_ZOMBIE_TARGET - 1, 10_000, 0)).toBe(1);
    expect(feelZombiesToSpawn(0, 100, 0)).toBe(0);
  });
});

describe('実験室の外では何も変えない(isFeelLabRun 1本)', () => {
  afterEach(() => { endPracticeRun(); resetFeelLabRuntime(); });
  const p = { x: 10, y: 20, width: 30, height: 40 };
  it('出撃していない・案山子の枠では素通り', () => {
    for (const enter of [false, true]) {
      if (enter) beginPracticeRun(practiceSlotByKey(SCARECROW_SLOT_KEY)!, { stageId: 'stage-1', mission: 'revisit', free: false });
      expect(isFeelLabRun()).toBe(false);
      expect(feelLabHurtPlayer(p)).toBe(p);
      expect(feelLabMeleeMul()).toBe(1);
      expect(feelLabPickupRate(0)).toBe(1);
      expect(feelLabPickupRate(10)).toBe(1);
      expect(feelLabIncomingDamage(999, 5, 100, 0)).toBe(999);
    }
  });
  it('手触り実験室の枠でだけ効く', () => {
    beginPracticeRun(practiceSlotByKey(FEEL_LAB_SLOT_KEY)!, { stageId: 'stage-1', mission: 'revisit', free: false });
    expect(isFeelLabRun()).toBe(true);
    expect(feelLabHurtPlayer(p).width).toBeCloseTo(24);
    expect(feelLabMeleeMul()).toBeCloseTo(1.2);
    expect(feelLabPickupRate(0)).toBe(1);
    expect(feelLabPickupRate(10)).toBeGreaterThan(1);
    expect(feelLabIncomingDamage(999, 5, 100, 0)).toBe(4);
  });
});
