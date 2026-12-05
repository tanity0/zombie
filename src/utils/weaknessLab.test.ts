// WEAKNESS_LAB — 弱点の表(data/gunWeakness)・当たりの判定(utils/weaknessLab)・跳ねる数字(utils/weakNumberBounce)。
import { describe, it, expect, afterEach } from 'vitest';
import type { Enemy } from '../types/game';
import { GUN_WEAKNESS, GIANTBAT_WEAKNESS_BY_STAGE, gunWeaknessesOf, isGunWeaknessHit } from '../data/gunWeakness';
import {
  weakHitOf, weakHit, NO_WEAK_HIT, gunWeakKindOfKey, projectileWeakKind, withWeakKind, currentWeakKind, weaknessLabPostureChip,
  WEAK_CHAFF_CRIT_MULT, WEAK_CHAFF_NON_WEAK_DAMAGE_MULT, NON_WEAK_BLOOD_SCALE, WEAK_GHOST_GUN_KEY,
  isWeaknessActiveFor, isWeaknessActive, WEAKNESS_OFF_STAGE_ID, weakNumberOpts, NON_WEAK_NUMBER_COLOR,
} from './weaknessLab';
import { STAGES } from '../data/campaign';
import { beginPracticeRun, endPracticeRun, practiceSlotByKey, WEAKNESS_LAB_SLOT_KEY, SCARECROW_SLOT_KEY, isWeaknessLabRun } from './bossPractice';
import { CATALOG_GUN_KEYS, catalogCategoryTier, GHOST_GUN_WEAPON_KEY } from './weaponUtils';
import { attackChip, weaknessPostureChip, POSTURE_ATTACK_PCT } from './postureChip';
import { weakNumberBounceOffset, weakNumberBounceCount, weakNumberAlpha, WEAK_NUMBER_BOUNCE, weakNumberBounceSquash, weakNumberFadeLift, weakNumberScale, weakNumberJitter, weakNumberStaggerY, WEAK_NUMBER_SCALE_MIN, WEAK_NUMBER_SCALE_MAX } from './weakNumberBounce';
import { MASTERY_SUB_KEYS } from '../data/mastery';

const enemy = (type: Enemy['type'], extra: Partial<Enemy> = {}): Enemy => ({ id: `e-${type}`, type, x: 0, y: 0, width: 36, height: 36, health: 100, maxHealth: 100, ...extra } as Enemy);

afterEach(() => { endPracticeRun(); });

describe('弱点の表(research/GUN_WEAKNESS.md §2)', () => {
  it('1体に最大2つ・同じ種類を2回書かない', () => {
    for (const [t, row] of Object.entries(GUN_WEAKNESS)) {
      expect(row!.length, t).toBeLessThanOrEqual(2);
      expect(new Set(row).size, t).toBe(row!.length);
    }
  });
  it('表の写し(抜き取り)', () => {
    expect(gunWeaknessesOf('zombie', 'stage-1')).toEqual(['handgun', 'rifle']);
    expect(gunWeaknessesOf('pumpkin', 'stage-1')).toEqual(['glauncher', 'shotgun']);
    expect(gunWeaknessesOf('hunter', 'stage-1')).toEqual(['glauncher', 'burn']);
    expect(gunWeaknessesOf('lab-zombie-3', 'stage-2')).toEqual(['phill']);
    expect(gunWeaknessesOf('scarecrow', 'stage-1')).toEqual([]);
    expect(gunWeaknessesOf('acrasiel', 'stage-1')).toEqual([]);
  });
  it('城ボスはステージの行・台帳に無いステージは「その他」の行', () => {
    expect(gunWeaknessesOf('giantbat', 'stage-1')).toEqual(['shotgun', 'handgun']);
    expect(gunWeaknessesOf('giantbat', 'stage-7')).toEqual(['shotgun', 'burn']);
    expect(gunWeaknessesOf('giantbat', 'stage-2')).toEqual(GIANTBAT_WEAKNESS_BY_STAGE.other);
    expect(gunWeaknessesOf('giantbat', 'stage-6')).toEqual(['shotgun', 'glauncher']);
    expect(gunWeaknessesOf('giantbat', 'stage-ex1')).toEqual(['shotgun', 'glauncher']);
  });
  it('isGunWeaknessHit: 種類が無い当たりは弱点にならない', () => {
    expect(isGunWeaknessHit('zombie', 'stage-1', 'handgun')).toBe(true);
    expect(isGunWeaknessHit('zombie', 'stage-1', 'shotgun')).toBe(false);
    expect(isGunWeaknessHit('zombie', 'stage-1', null)).toBe(false);
    expect(isGunWeaknessHit('reaper', 'stage-1', 'burn')).toBe(true);
  });
});

describe('当たりの銃の種類', () => {
  it('銃のキーの頭は CATALOG の category と一致する(全部の銃)', () => {
    for (const k of CATALOG_GUN_KEYS) {
      const kind = gunWeakKindOfKey(k);
      if (kind !== null) expect(kind, k).toBe(catalogCategoryTier(k).category);
    }
  });
  it('サブウェポン・loadout・none は銃ではない', () => {
    for (const k of [...MASTERY_SUB_KEYS, 'loadout', 'none', 'max', 'escort', 'ghost-gun', undefined, null]) expect(gunWeakKindOfKey(k as string)).toBeNull();
  });
  it('守護霊の銃のキーは weaponUtils と同じ', () => { expect(WEAK_GHOST_GUN_KEY).toBe(GHOST_GUN_WEAPON_KEY); });
  it('弾: 本人の銃・PHILL・守護霊の銃だけ。敵・打ち返し・タレット・スキルの弾は対象外', () => {
    expect(projectileWeakKind({ weaponKey: 'shotgun-t1' })).toBe('shotgun');
    expect(projectileWeakKind({ weaponKey: 'rifle-t1', masteryKey: 'rifle-t1' })).toBe('rifle');
    expect(projectileWeakKind({ weaponKey: 'phill-revolver', masteryKey: 'none' })).toBe('phill');
    expect(projectileWeakKind({ weaponKey: 'ghost-gun' }, 'glauncher-t2')).toBe('glauncher');
    expect(projectileWeakKind({ weaponKey: 'glauncher-t1', masteryKey: 'turret' })).toBeNull();
    expect(projectileWeakKind({ weaponKey: 'glauncher-t1', masteryKey: 'loadout' })).toBeNull();
    expect(projectileWeakKind({ weaponKey: 'handgun-t1', reflected: true })).toBeNull();
    expect(projectileWeakKind({ weaponKey: 'handgun-t1', hostile: true })).toBeNull();
    expect(projectileWeakKind({ weaponKey: 'escort' })).toBeNull();
    expect(projectileWeakKind(undefined)).toBeNull();
  });
});

describe('効き目(weakHitOf・純関数)', () => {
  it('部屋の外・種類なし=今のまま', () => {
    expect(weakHitOf(false, enemy('zombie'), 'stage-1', 'handgun')).toBe(NO_WEAK_HIT);
    expect(weakHitOf(true, enemy('zombie'), 'stage-1', null)).toBe(NO_WEAK_HIT);
  });
  it('雑魚: 弱点=今のダメージ(×1)・会心の率×1.5・血は今のまま / 弱点でない=ダメージ÷1.5・血は5割(§6)', () => {
    const w = weakHitOf(true, enemy('zombie'), 'stage-1', 'handgun');
    expect(w).toMatchObject({ inLab: true, weak: true, posture: false, dmgMult: 1, critMult: WEAK_CHAFF_CRIT_MULT, bloodScale: 1 });
    const n = weakHitOf(true, enemy('zombie'), 'stage-1', 'shotgun');
    expect(n).toMatchObject({ inLab: true, weak: false, dmgMult: WEAK_CHAFF_NON_WEAK_DAMAGE_MULT, critMult: 1, bloodScale: NON_WEAK_BLOOD_SCALE });
    expect(WEAK_CHAFF_CRIT_MULT).toBe(1.5);
    expect(WEAK_CHAFF_NON_WEAK_DAMAGE_MULT).toBeCloseTo(1 / 1.5);
    expect(NON_WEAK_BLOOD_SCALE).toBe(0.5);
  });
  it('体勢値持ち: ダメージ・会心は変えない(弱点でも弱点でなくても)・血の規則は同じ', () => {
    const w = weakHitOf(true, enemy('pumpkin'), 'stage-1', 'glauncher');
    expect(w).toMatchObject({ weak: true, posture: true, dmgMult: 1, critMult: 1, bloodScale: 1 });
    const n = weakHitOf(true, enemy('pumpkin'), 'stage-1', 'rifle');
    expect(n).toMatchObject({ weak: false, posture: true, dmgMult: 1, critMult: 1, bloodScale: NON_WEAK_BLOOD_SCALE });
    expect(weakHitOf(true, enemy('giantbat'), 'stage-1', 'handgun')).toMatchObject({ weak: true, posture: true, dmgMult: 1 });
  });
});

describe('効く出撃の判定(§6 本編採用=訓練以外の全出撃・isWeaknessActive 1本)', () => {
  it('訓練(M0)だけ止める・ほかのステージ(本編・EX・枠の出撃先)は効く', () => {
    expect(STAGES.some(st => st.id === WEAKNESS_OFF_STAGE_ID && st.farBackdrop === 'tutorial')).toBe(true);
    expect(isWeaknessActiveFor(WEAKNESS_OFF_STAGE_ID)).toBe(false);
    for (const st of STAGES) if (st.id !== WEAKNESS_OFF_STAGE_ID) expect(isWeaknessActiveFor(st.id), st.id).toBe(true);
    expect(isWeaknessActiveFor('')).toBe(true);
  });
  it('枠なし(本編)・ほかの練習枠(案山子)・弱点実験室のどれでも効く。弱点実験室の判定は部屋のまま残る', () => {
    expect(isWeaknessLabRun()).toBe(false);
    expect(isWeaknessActive()).toBe(true);
    expect(weakHit(enemy('zombie'), 'handgun').weak).toBe(true);
    expect(weakHit(enemy('zombie'), 'shotgun')).toMatchObject({ inLab: true, weak: false, bloodScale: NON_WEAK_BLOOD_SCALE });
    expect(weakHit(enemy('zombie'), null)).toBe(NO_WEAK_HIT); // 銃・延焼でない当たり(近接・サブ等)は今のまま
    beginPracticeRun(practiceSlotByKey(SCARECROW_SLOT_KEY)!, { stageId: 'stage-1', mission: 'revisit', free: false });
    expect(isWeaknessLabRun()).toBe(false);
    expect(weakHit(enemy('zombie'), 'handgun').weak).toBe(true);
    endPracticeRun();
    beginPracticeRun(practiceSlotByKey(WEAKNESS_LAB_SLOT_KEY)!, { stageId: 'stage-1', mission: 'revisit', free: false });
    expect(isWeaknessLabRun()).toBe(true);
    expect(practiceSlotByKey(WEAKNESS_LAB_SLOT_KEY)!.stageId).toBe('stage-1');
    expect(weakHit(enemy('zombie'), 'handgun').weak).toBe(true);
  });
  it('数字の印: 弱点=跳ねる・弱点でない=グレー寄り・対象外=何も付けない', () => {
    expect(weakNumberOpts({ inLab: true, weak: true })).toEqual({ weak: true });
    expect(weakNumberOpts({ inLab: true, weak: false })).toEqual({ nonWeak: true });
    expect(weakNumberOpts(NO_WEAK_HIT)).toEqual({});
    expect(NON_WEAK_NUMBER_COLOR).not.toBe('#fef9c3'); // 普段の数字の色とは別
  });
  it('体勢の削り: 包まれた弱点の当たり・体勢値持ちだけ。既存の削りと大きい方', () => {
    const pumpkin = enemy('pumpkin');
    const blast = attackChip('blast');
    // 本編(枠なし)でも効く(§6)
    expect(withWeakKind('glauncher', () => weaknessLabPostureChip(pumpkin, blast, false))).toMatchObject({ pct: 7, noCd: true });
    beginPracticeRun(practiceSlotByKey(WEAKNESS_LAB_SLOT_KEY)!, { stageId: 'stage-1', mission: 'revisit', free: false });
    expect(weaknessLabPostureChip(pumpkin, blast, false)).toBe(blast); // 包まれていない
    expect(withWeakKind('glauncher', () => weaknessLabPostureChip(pumpkin, blast, false))).toMatchObject({ pct: 7, noCd: true, src: 'gun-weakness-glauncher' });
    expect(withWeakKind('rifle', () => weaknessLabPostureChip(pumpkin, blast, false))).toBe(blast); // 弱点でない
    expect(withWeakKind('glauncher', () => weaknessLabPostureChip(pumpkin, blast, true))).toBe(blast); // skip
    expect(withWeakKind('handgun', () => weaknessLabPostureChip(enemy('zombie'), null, false))).toBeNull(); // 雑魚
    expect(withWeakKind('shotgun', () => weaknessLabPostureChip(pumpkin, null, false))).toMatchObject({ pct: 1, noCd: true });
    expect(currentWeakKind()).toBeNull(); // 包みは戻る
  });
  it('削りの量(社長の数)・大きい方を取る', () => {
    expect(POSTURE_ATTACK_PCT['gun-weakness-shotgun']).toBe(1);
    expect(POSTURE_ATTACK_PCT['gun-weakness-handgun']).toBe(1);
    expect(POSTURE_ATTACK_PCT['gun-weakness-rifle']).toBe(5);
    expect(POSTURE_ATTACK_PCT['gun-weakness-glauncher']).toBe(7);
    expect(POSTURE_ATTACK_PCT['gun-weakness-phill']).toBe(5);
    expect(POSTURE_ATTACK_PCT['gun-weakness-burn']).toBe(1);
    const slowCrit = attackChip('gun-crit-slow'); // 3
    expect(weaknessPostureChip(slowCrit, 'handgun')).toBe(slowCrit);
    expect(weaknessPostureChip(slowCrit, 'rifle')).toMatchObject({ pct: 5, noCd: true });
  });
});

describe('跳ねる数字(慣性: 重力と減衰)', () => {
  const B = WEAK_NUMBER_BOUNCE;
  // 床に着く時刻(ms)を数値で探す(dy が床に達して上向きに変わる点)。
  const contacts = (launch = 1): number[] => {
    const out: number[] = [];
    let prev = weakNumberBounceOffset(0, 0, launch).dy, falling = false;
    for (let ms = 1; ms <= 2000; ms++) {
      const dy = weakNumberBounceOffset(ms, 0, launch).dy;
      if (falling && dy < prev) out.push(ms);
      falling = dy > prev; prev = dy;
    }
    return out;
  };
  it('上へ出て、出た点を通り過ぎて少し下の床へ落ち、2回ほど跳ねて止まる', () => {
    expect(weakNumberBounceOffset(0).dy).toBeCloseTo(0);
    expect(B.floorPx).toBeGreaterThanOrEqual(14);
    expect(B.floorPx).toBeLessThanOrEqual(20);
    const peakMs = (B.launchVy / B.gravity) * 1000;
    const peak = -weakNumberBounceOffset(peakMs).dy;
    expect(peak).toBeGreaterThan(55);
    expect(peak).toBeLessThan(62);
    const n = weakNumberBounceCount();
    expect(n).toBeGreaterThanOrEqual(2);
    expect(n).toBeLessThanOrEqual(3);
    expect(weakNumberBounceOffset(B.durationMs + 200).dy).toBe(B.floorPx);
    for (let ms = 0; ms <= B.durationMs; ms += 5) expect(weakNumberBounceOffset(ms).dy).toBeLessThanOrEqual(B.floorPx + 1e-9);
  });
  it('跳ねの高さが見える大きさで減っていく(1回目 > 10px・2回目 > 2px)', () => {
    const c = contacts();
    expect(c.length).toBeGreaterThanOrEqual(2);
    const apex = (from: number, to: number) => {
      let m = Infinity;
      for (let ms = from; ms <= to; ms++) m = Math.min(m, weakNumberBounceOffset(ms).dy);
      return B.floorPx - m;
    };
    const h1 = apex(c[0], c[1]);
    const h2 = apex(c[1], c[1] + 400);
    expect(h1).toBeGreaterThan(10);
    expect(h1).toBeLessThan(25);
    expect(h2).toBeGreaterThan(2);
    expect(h2).toBeLessThan(h1);
    // 跳ね終わりは寿命の内(止まって読める間がある)。
    expect(c[c.length - 1]).toBeLessThan(B.durationMs * B.fadeFrom);
  });
  it('等速でない(上りは減速する)', () => {
    const a = -weakNumberBounceOffset(50).dy, b = -weakNumberBounceOffset(100).dy - a;
    expect(b).toBeLessThan(a);
  });
  it('初速の倍率が大きいほど高く出る', () => {
    const peak = (m: number) => -weakNumberBounceOffset((B.launchVy * m / B.gravity) * 1000, 0, m).dy;
    expect(peak(1.1)).toBeGreaterThan(peak(1));
    expect(peak(0.9)).toBeLessThan(peak(1));
  });
  it('横は減衰して止まる(±30〜40px)・不透明度は最後だけ下がる', () => {
    const x1 = weakNumberBounceOffset(200, 50).dx, x2 = weakNumberBounceOffset(400, 50).dx, x3 = weakNumberBounceOffset(600, 50).dx;
    expect(x2 - x1).toBeGreaterThan(x3 - x2);
    const far = weakNumberBounceOffset(5000, B.sideVxMax).dx;
    expect(far).toBeGreaterThanOrEqual(30);
    expect(far).toBeLessThanOrEqual(40);
    expect(weakNumberAlpha(0.5)).toBe(1);
    expect(weakNumberAlpha(1)).toBe(0);
  });
  it('出だしは縦に伸び、床に着くと横へ潰れて戻る(小さい跳ねほど小さく潰れる)', () => {
    const s0 = weakNumberBounceSquash(0);
    expect(s0.sy).toBeCloseTo(1 + B.stretchAmt);
    expect(s0.sx).toBeLessThan(1);
    expect(weakNumberBounceSquash(B.stretchMs + 10)).toEqual({ sx: 1, sy: 1 });
    const c = contacts();
    const hit1 = weakNumberBounceSquash(c[0] + 1);
    expect(hit1.sx).toBeGreaterThan(1.1);
    expect(hit1.sy).toBeLessThan(0.9);
    const mid = weakNumberBounceSquash(c[0] + B.squashMs / 2);
    expect(mid.sx).toBeLessThan(hit1.sx);
    expect(mid.sx).toBeGreaterThan(1);
    expect(weakNumberBounceSquash(c[0] + B.squashMs + 2).sx).toBeCloseTo(1);
    const hit2 = weakNumberBounceSquash(c[1] + 1);
    expect(hit2.sx - 1).toBeLessThan(hit1.sx - 1);
    expect(hit2.sx).toBeGreaterThan(1);
  });
  it('消える間は上へ浮く(動き出しと止まりは遅い・6〜10px)', () => {
    expect(weakNumberFadeLift(B.fadeFrom)).toBe(0);
    const end = -weakNumberFadeLift(1);
    expect(end).toBeGreaterThanOrEqual(6);
    expect(end).toBeLessThanOrEqual(10);
    const d = 0.01;
    const v0 = -weakNumberFadeLift(B.fadeFrom + d);
    const vMid = -weakNumberFadeLift(B.fadeFrom + (1 - B.fadeFrom) * 0.33 + d) + weakNumberFadeLift(B.fadeFrom + (1 - B.fadeFrom) * 0.33);
    const vEnd = end + weakNumberFadeLift(1 - d);
    expect(v0).toBeLessThan(vMid);
    expect(vEnd).toBeLessThan(vMid);
  });
  it('大きさは値で 1.4〜1.8・会心は大きい', () => {
    expect(weakNumberScale(1)).toBeCloseTo(WEAK_NUMBER_SCALE_MIN);
    expect(weakNumberScale(100)).toBeGreaterThan(weakNumberScale(20));
    expect(weakNumberScale(1e6)).toBeLessThanOrEqual(WEAK_NUMBER_SCALE_MAX);
    expect(weakNumberScale(1e6, true)).toBeCloseTo(WEAK_NUMBER_SCALE_MAX);
    expect(weakNumberScale(50, true)).toBeGreaterThan(weakNumberScale(50));
  });
  it('揺らぎ: 初速±12%(大きい値ほど速い)・寿命±80ms(初速の倍率に比例)・横は±sideVxMax', () => {
    const lo = weakNumberJitter(10, 0, 0, 0), hi = weakNumberJitter(10, 1, 1, 1), mid = weakNumberJitter(10, 0.5, 0.5, 0.5);
    expect(mid.launchMult).toBeCloseTo(1);
    expect(lo.launchMult).toBeCloseTo(1 - B.launchJitter);
    expect(hi.launchMult).toBeCloseTo(1 + B.launchJitter);
    expect(lo.durationMs).toBe(Math.round((B.durationMs - B.durationJitterMs) * lo.launchMult));
    expect(hi.durationMs).toBe(Math.round((B.durationMs + B.durationJitterMs) * hi.launchMult));
    expect(mid.durationMs).toBe(B.durationMs);
    // 最も遅い初速×最も短い寿命でも跳ね終わりの後に読める間が残る。
    const slow = weakNumberJitter(1, 0, 0, 0);
    let lastS = 0, prevS = 0, fallS = false;
    for (let ms = 1; ms <= 2000; ms++) { const dy = weakNumberBounceOffset(ms, 0, slow.launchMult).dy; if (fallS && dy < prevS) lastS = ms; fallS = dy > prevS; prevS = dy; }
    expect(lastS).toBeLessThan(slow.durationMs * B.fadeFrom);
    expect(lo.sideVx).toBe(-B.sideVxMax);
    expect(hi.sideVx).toBe(B.sideVxMax);
    expect(weakNumberJitter(1000, 0.5, 0.5, 0.5).launchMult).toBeGreaterThan(mid.launchMult);
    // 最も短い寿命でも、最も速い初速の跳ね終わりの後に読める間が残る。
    const fast = weakNumberJitter(1e6, 1, 0, 0);
    let last = 0, prev = 0, falling = false;
    for (let ms = 1; ms <= 2000; ms++) { const dy = weakNumberBounceOffset(ms, 0, fast.launchMult).dy; if (falling && dy < prev) last = ms; falling = dy > prev; prev = dy; }
    expect(last).toBeLessThan(fast.durationMs * B.fadeFrom);
  });
  it('同じ敵の続きの数字は段をずらす(8〜12px・一巡したら戻る)', () => {
    expect(weakNumberStaggerY(0)).toBe(0);
    const step = -weakNumberStaggerY(1);
    expect(step).toBeGreaterThanOrEqual(8);
    expect(step).toBeLessThanOrEqual(12);
    expect(weakNumberStaggerY(B.staggerSteps)).toBe(0);
  });
});
