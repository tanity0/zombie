// 手触りの本編採用分(utils/hitFeel.ts・hitFeelRuntime.ts)。
import { describe, it, expect, afterEach } from 'vitest';
import {
  classifyMainHit, mainHitstopMs, mainStopKind, mainWantsDuck, mainHitRank, hitFeelClassOf,
  HIT_FEEL_STOP_MS, HIT_FEEL_HEAVY_STOP_GAP_MS, HIT_FEEL_DUCK_COOLDOWN_MS,
  advancePitchLadder, PITCH_LADDER_INIT, PITCH_MAX_STEP, PITCH_WINDOW_MS,
  hitVignetteAlpha, hitVignetteSides, VIGNETTE_MS,
  lowHpDesatAmount, lowHpHeartRate,
  lastHitProtect, LAST_HIT, lastHitProtectAllowed, anyBossClassAlive, type LastHitGate,
} from './hitFeel';
import { beginPracticeRun, endPracticeRun, practiceSlotByKey, SCARECROW_SLOT_KEY } from './bossPractice';
import { hitFeelLastHitAllowed, hitFeelIncomingDamage, hitFeelPickupRate, resetHitFeelRuntime, markPrimaryHit, primaryHitMarks } from './hitFeelRuntime';

const hit = (o: Partial<Parameters<typeof classifyMainHit>[0]>) =>
  classifyMainHit({ dmg: 0, maxHp: 100, killed: false, cls: 'mob', counter: false, ...o });

describe('1. 全体停止は重い/とどめだけ', () => {
  it('雑魚の撃破・軽い当たりは止めない', () => {
    expect(hit({ dmg: 10 })).toBe('none');
    expect(hit({ dmg: 100, killed: true })).toBe('none'); // 群れの撃破で毎回止まらない
  });
  it('重い=倒れずに最大体力の34%以上', () => {
    expect(hit({ dmg: 34 })).toBe('heavy');
    expect(hit({ dmg: 33 })).toBe('none');
    expect(hit({ dmg: 40, cls: 'boss' })).toBe('heavy');
  });
  it('とどめ=強個体/ボス級の撃破・カウンターでの撃破', () => {
    expect(hit({ killed: true, cls: 'strong' })).toBe('finisher');
    expect(hit({ killed: true, cls: 'boss' })).toBe('finisher');
    expect(hit({ killed: true, cls: 'mob', counter: true })).toBe('finisher');
    expect(mainHitRank('finisher')).toBeGreaterThan(mainHitRank('heavy'));
  });
  it('長さ: 重い 100ms(間引きあり)/ とどめ 150ms(毎回)/ 無しは 0', () => {
    expect(mainHitstopMs('finisher', 1000, 999)).toBe(HIT_FEEL_STOP_MS.finisher);
    expect(HIT_FEEL_STOP_MS.heavy).toBe(100);
    expect(HIT_FEEL_STOP_MS.finisher).toBe(150);
    expect(mainHitstopMs('heavy', 1000, 1000 - HIT_FEEL_HEAVY_STOP_GAP_MS)).toBe(100);
    expect(mainHitstopMs('heavy', 1000, 1000 - HIT_FEEL_HEAVY_STOP_GAP_MS + 1)).toBe(0);
    expect(mainHitstopMs('none', 1000, -Infinity)).toBe(0);
  });
  it('銃の当たり: 重いは全体停止から外す/とどめは残す/銃以外は今のまま', () => {
    expect(mainStopKind('heavy', true)).toBe('none');
    expect(mainStopKind('finisher', true)).toBe('finisher');
    expect(mainStopKind('heavy', false)).toBe('heavy');
    expect(mainStopKind('none', true)).toBe('none');
    // 重いの段そのもの(ダック・ズームの材料)は銃でも変わらない
    expect(hit({ dmg: 40 })).toBe('heavy');
    expect(mainWantsDuck('heavy', false, 1000, -Infinity)).toBe(true);
  });
  it('区分は brawlerEnemyClass と同じ(赤い個体は強個体)', () => {
    expect(hitFeelClassOf({ type: 'zombie' })).toBe('mob');
    expect(hitFeelClassOf({ type: 'pumpkin' })).toBe('strong');
    expect(hitFeelClassOf({ type: 'giantbat' })).toBe('boss');
  });
});

describe('2. 先行ダック', () => {
  it('重い・とどめ・カウンターだけ。800ms に1回まで', () => {
    expect(mainWantsDuck('none', false, 10_000, -Infinity)).toBe(false);
    expect(mainWantsDuck('heavy', false, 10_000, -Infinity)).toBe(true);
    expect(mainWantsDuck('finisher', false, 10_000, -Infinity)).toBe(true);
    expect(mainWantsDuck('none', true, 10_000, -Infinity)).toBe(true);
    expect(mainWantsDuck('heavy', false, 10_000, 10_000 - HIT_FEEL_DUCK_COOLDOWN_MS + 1)).toBe(false);
    expect(mainWantsDuck('heavy', false, 10_000, 10_000 - HIT_FEEL_DUCK_COOLDOWN_MS)).toBe(true);
  });
  it('群れとの通常戦(毎フレーム重い当たり)でも1秒に2回を超えない', () => {
    let last = -Infinity, n = 0;
    for (let t = 0; t < 10_000; t += 16) if (mainWantsDuck('heavy', false, t, last)) { last = t; n++; }
    expect(n).toBeLessThanOrEqual(13); // 10秒で 800ms 間隔=最大13回
  });
});

describe('5. 音程の梯子', () => {
  it('0.6秒以内なら1段ずつ上がり、8段で止まり、空くと戻る', () => {
    let st = PITCH_LADDER_INIT;
    const rates: number[] = [];
    for (let i = 0; i < 12; i++) { const r = advancePitchLadder(st, i * 100); st = r.state; rates.push(r.rate); }
    expect(rates[0]).toBe(1);
    expect(rates[1]).toBeCloseTo(Math.pow(2, 2 / 12));
    expect(st.step).toBe(PITCH_MAX_STEP);
    const back = advancePitchLadder(st, 1100 + PITCH_WINDOW_MS + 1);
    expect(back.rate).toBe(1);
  });
  it('本編の拾得で状態が進む', () => {
    resetHitFeelRuntime();
    expect(hitFeelPickupRate(0)).toBe(1);
    expect(hitFeelPickupRate(10)).toBeGreaterThan(1);
    resetHitFeelRuntime();
  });
});

describe('7. 来た向きの赤い縁', () => {
  it('40ms で満ち、400ms で消える', () => {
    expect(hitVignetteAlpha(-1)).toBe(0);
    expect(hitVignetteAlpha(40)).toBeCloseTo(1);
    expect(hitVignetteAlpha(VIGNETTE_MS)).toBe(0);
    expect(hitVignetteAlpha(200)).toBeGreaterThan(hitVignetteAlpha(300));
  });
  it('来た側の辺だけ', () => {
    expect(hitVignetteSides(1, 0)).toEqual({ left: 0, right: 1, top: 0, bottom: 0 });
    expect(hitVignetteSides(0, 0).top).toBe(0.5);
  });
});

describe('9. 低体力', () => {
  it('25%未満で色が抜け始め、0%で最大', () => {
    expect(lowHpDesatAmount(0.25)).toBe(0);
    expect(lowHpDesatAmount(0.1)).toBeGreaterThan(0);
    expect(lowHpDesatAmount(0)).toBeCloseTo(0.85);
  });
  it('心音は 1.0→1.8 で連続に速まる', () => {
    expect(lowHpHeartRate(1)).toBe(1);
    expect(lowHpHeartRate(0.25)).toBe(1);
    expect(lowHpHeartRate(0)).toBeCloseTo(1.8);
    expect(lowHpHeartRate(0.1)).toBeGreaterThan(lowHpHeartRate(0.2));
  });
});

describe('11. 最後の一撃の保護', () => {
  it('10%未満は ×0.6・倒れる一撃は8秒に1度体力1で残る', () => {
    expect(lastHitProtect(5, 9, 100, 0, -Infinity).amount).toBeCloseTo(3);
    expect(lastHitProtect(5, 50, 100, 0, -Infinity).amount).toBe(5);
    expect(lastHitProtect(50, 20, 100, 10_000, -Infinity)).toEqual({ amount: 19, saved: true });
    expect(lastHitProtect(50, 20, 100, 10_000 + LAST_HIT.cooldownMs - 1, 10_000).saved).toBe(false);
  });
  const ok: LastHitGate = { practice: false, noProgress: false, bossTest: false, bossMaker: false, gauntlet: false, bossEngaged: false };
  it('ストーリー本編の通常戦だけ(どれか1つでも立てば効かない)', () => {
    expect(lastHitProtectAllowed(ok)).toBe(true);
    for (const k of Object.keys(ok) as (keyof LastHitGate)[]) expect(lastHitProtectAllowed({ ...ok, [k]: true })).toBe(false);
  });
  it('生きたボス級が居れば戦闘中(死体・強個体は数えない)', () => {
    expect(anyBossClassAlive([{ type: 'zombie', health: 10 }, { type: 'pumpkin', health: 10 }])).toBe(false);
    expect(anyBossClassAlive([{ type: 'giantbat', health: 10 }])).toBe(true);
    expect(anyBossClassAlive([{ type: 'giantbat', health: 0 }])).toBe(false);
    expect(anyBossClassAlive([{ type: 'giantbat', health: 10, corpseUntil: 1 }])).toBe(false);
  });
  describe('ランの旗と戦況', () => {
    afterEach(() => { endPracticeRun(); resetHitFeelRuntime(); });
    it('通常の出撃・ボス無しなら効く/ボス戦中・練習では効かない', () => {
      expect(hitFeelLastHitAllowed([{ type: 'zombie', health: 10 }], false)).toBe(true);
      expect(hitFeelLastHitAllowed([], true)).toBe(false);
      expect(hitFeelLastHitAllowed([{ type: 'giantbat', health: 10 }], false)).toBe(false);
      beginPracticeRun(practiceSlotByKey(SCARECROW_SLOT_KEY)!, { stageId: 'stage-1', mission: 'revisit', free: false });
      expect(hitFeelLastHitAllowed([], false)).toBe(false);
    });
    it('効かない時は量をそのまま返す・効く時は8秒に1度だけ救う', () => {
      expect(hitFeelIncomingDamage(999, 5, 100, 0, false)).toBe(999);
      expect(hitFeelIncomingDamage(999, 5, 100, 10_000, true)).toBe(4);
      expect(hitFeelIncomingDamage(999, 5, 100, 11_000, true)).toBeCloseTo(999 * LAST_HIT.mult);
    });
  });
});

describe('当たりの印', () => {
  it('カウンターの印は同じフレームの通常の印で消えない', () => {
    resetHitFeelRuntime();
    markPrimaryHit('e1', true, 1000);
    markPrimaryHit('e1', false, 1010);
    expect(primaryHitMarks.get('e1')?.counter).toBe(true);
    markPrimaryHit('e2', false, 1000);
    expect(primaryHitMarks.get('e2')?.counter).toBe(false);
    expect(primaryHitMarks.get('e2')?.gun).toBe(false);
    resetHitFeelRuntime();
    expect(primaryHitMarks.size).toBe(0);
  });
});

describe('当たりの印(銃)', () => {
  it('銃の印は gun=true・同じフレームに銃以外が重なったら銃以外を残す', () => {
    resetHitFeelRuntime();
    markPrimaryHit('g1', false, 1000, true);
    expect(primaryHitMarks.get('g1')?.gun).toBe(true);
    markPrimaryHit('g1', false, 1060, true); // 間が空いた銃の当たり=銃のまま
    expect(primaryHitMarks.get('g1')?.gun).toBe(true);
    markPrimaryHit('g2', false, 1000, false);
    markPrimaryHit('g2', false, 1010, true);
    expect(primaryHitMarks.get('g2')?.gun).toBe(false);
    markPrimaryHit('g3', false, 1000, true);
    markPrimaryHit('g3', false, 1010, false);
    expect(primaryHitMarks.get('g3')?.gun).toBe(false);
    resetHitFeelRuntime();
  });
});
