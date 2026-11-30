import { describe, it, expect } from 'vitest';
import {
  skadiMoveEligible, skadiMoveWeight, skadiPhaseForHealth, pickSkadiMove, pickSkadiCombo, skadiComboChance,
  SKADI_MOVE_WEIGHTS, type SkadiMove,
  SKADI_VOLLEY_SHOTS, SKADI_VOLLEY_BLADE_EVERY, SKADI_VOLLEY_CD_MS, skadiVolleyBladeShots, skadiVolleyPlan, skadiVolleyShotAt,
  skadiTwinIceBlade, skadiTwinQueue, SKADI_TWIN_HP_FRAC, skadiNeutralDelayMult, SKADI_SMALL_MOVE_NEUTRAL_MULT,
  SKADI_VOLLEY_LAST_GAP_MS, skadiVolleyRecoil, skadiRecoilAmount, skadiBladeSlideIn, skadiBladeLaunchKick, skadiKbShift,
  SKADI_TWIN_BLADE_FIRST_DELAY_MS,
} from './skadiScript';
import { BOSS_RANGE } from './bossScript';

const ALL_MOVES: SkadiMove[] = ['ice', 'blade', 'dash', 'burst', 'radial', 'cage', 'lattice', 'volley'];
const allReady = (): Record<SkadiMove, boolean> => ({ ice: true, blade: true, dash: true, burst: true, radial: true, cage: true, lattice: true, volley: true });
const BAND_SAMPLES = [60, 200, 450, 900]; // 密着/近/中/遠

describe('skadiPhaseForHealth — 3相(70%/35%)', () => {
  it('phase1 above 70%', () => {
    expect(skadiPhaseForHealth(1)).toBe(1);
    expect(skadiPhaseForHealth(0.71)).toBe(1);
  });
  it('phase2 between 35% and 70%', () => {
    expect(skadiPhaseForHealth(0.7)).toBe(2);
    expect(skadiPhaseForHealth(0.36)).toBe(2);
  });
  it('phase3 at or below 35%', () => {
    expect(skadiPhaseForHealth(0.35)).toBe(3);
    expect(skadiPhaseForHealth(0)).toBe(3);
  });
});

// ==== v0.25.2609: 死に技の再発防止 ==========================================================
// 旧実装は密着帯で「候補なし50% / ice25% / blade25%」(dash/burst/radialが帯ゲートで完全に死亡)、
// かつ Phase3 は cage が無条件最優先で 100% になっていた。
describe('SKADI_MOVE_WEIGHTS — 死に技を作らない不変条件', () => {
  it('どのゾーンにも生きている技が3本以上ある(全フェーズ)', () => {
    for (const phase of [1, 2, 3] as const) {
      for (const d of BAND_SAMPLES) {
        const live = ALL_MOVES.filter(m => skadiMoveEligible(m, d, phase));
        expect(live.length, `phase=${phase} distance=${d} の生存技=${live.join(',')}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('すべての技が最低1つのゾーンで重み>0', () => {
    for (const m of ALL_MOVES) expect(Math.max(...Object.values(SKADI_MOVE_WEIGHTS[m])), m).toBeGreaterThan(0);
  });

  it('遠ゾーンに上限が無い(旧FAR_MAX=1000の頭打ちを撤廃)', () => {
    expect(ALL_MOVES.some(m => skadiMoveEligible(m, 5000, 1))).toBe(true);
  });

  it('重みは非負', () => {
    for (const m of ALL_MOVES) for (const w of Object.values(SKADI_MOVE_WEIGHTS[m])) expect(w).toBeGreaterThanOrEqual(0);
  });
});

describe('skadiMoveWeight — 役割の維持', () => {
  it('ice/bladeは全ゾーンで出る(§6.28-9「全帯」・不変)', () => {
    for (const phase of [1, 2, 3] as const) {
      for (const d of BAND_SAMPLES) {
        expect(skadiMoveWeight('ice', d, phase)).toBeGreaterThan(0);
        expect(skadiMoveWeight('blade', d, phase)).toBeGreaterThan(0);
      }
    }
  });
  it('ice/bladeは常に同じ重み(氷2技の対称性)', () => {
    for (const d of BAND_SAMPLES) expect(skadiMoveWeight('ice', d, 1)).toBe(skadiMoveWeight('blade', d, 1));
  });
  it('cageはPhase3のみ(§6.28-9)', () => {
    expect(skadiMoveWeight('cage', 50, 1)).toBe(0);
    expect(skadiMoveWeight('cage', 50, 2)).toBe(0);
    expect(skadiMoveWeight('cage', 50, 3)).toBeGreaterThan(0);
    expect(skadiMoveWeight('cage', 900, 3)).toBeGreaterThan(0);
  });
  it('cageはもはや最優先ではない(Phase3が cage 100% になる旧バグの再発防止)', () => {
    // Phase3・密着で600回引いて、cage以外も必ず顔を出すこと。
    const seen = new Set<SkadiMove>();
    for (let i = 0; i < 600; i++) {
      const m = pickSkadiMove(60, 3, allReady());
      if (m) seen.add(m);
    }
    expect(seen.size).toBeGreaterThanOrEqual(4);
    expect(seen.has('cage')).toBe(true);
  });
  it('dash は遠が最重・密着では出ない(追いつき技)', () => {
    expect(skadiMoveWeight('dash', BOSS_RANGE.MELEE_MAX, 1)).toBe(0);
    expect(Math.max(...ALL_MOVES.map(m => skadiMoveWeight(m, 900, 1)))).toBe(skadiMoveWeight('dash', 900, 1));
  });
  it('burst/radialは密着でも薄く出る(旧: 中帯だけ=張り付きの安全地帯だった)', () => {
    expect(skadiMoveWeight('burst', 60, 1)).toBeGreaterThan(0);
    expect(skadiMoveWeight('radial', 60, 1)).toBeGreaterThan(0);
  });
});

describe('pickSkadiMove', () => {
  it('氷2技がCD中でも密着で他の技が出る(無行動の再発防止)', () => {
    const ready = allReady(); ready.ice = false; ready.blade = false;
    for (let i = 0; i < 50; i++) expect(pickSkadiMove(60, 1, ready)).not.toBeNull();
  });

  it('CD明けの技が1つも無ければnull', () => {
    const ready: Record<SkadiMove, boolean> = { ice: false, blade: false, dash: false, burst: false, radial: false, cage: false, lattice: false, volley: false };
    expect(pickSkadiMove(60, 1, ready)).toBeNull();
  });

  it('readyでない技は絶対に選ばれない', () => {
    const ready = allReady(); ready.cage = false;
    for (let i = 0; i < 200; i++) expect(pickSkadiMove(60, 3, ready)).not.toBe('cage');
  });
});

describe('skadiComboChance — Phase2=50% / Phase3=60%(不変)', () => {
  it('phase2は0.5', () => { expect(skadiComboChance(2)).toBeCloseTo(0.5); });
  it('phase3は0.6', () => { expect(skadiComboChance(3)).toBeCloseTo(0.6); });
});

describe('pickSkadiCombo — 受け入れ条件: Phase2以降のみ・組は氷塊→氷刃/突進→氷塊のみ(不変)', () => {
  it('phase1では連携しない', () => {
    expect(pickSkadiCombo('ice', 1, 100, () => 0)).toBeNull();
  });

  it('許す組み合わせ以外はnull', () => {
    expect(pickSkadiCombo('blade', 2, 100, () => 0)).toBeNull();
    expect(pickSkadiCombo('burst', 2, 500, () => 0)).toBeNull();
  });

  it('phase2は50%閾値・phase3は60%閾値', () => {
    expect(pickSkadiCombo('ice', 2, 100, () => 0.49)).toBe('blade');
    expect(pickSkadiCombo('ice', 2, 100, () => 0.51)).toBeNull();
    expect(pickSkadiCombo('ice', 3, 100, () => 0.59)).toBe('blade');
    expect(pickSkadiCombo('ice', 3, 100, () => 0.61)).toBeNull();
  });
});

// ==== 氷の連射(volley・社長指示2026-11-30「弾を10発連射しながら、3発に一回、氷刃を飛ばす技。カウンター重みは1」) ====
describe('氷の連射(volley) — 抽選', () => {
  it('重み表は melee10 / near15 / mid20 / far15', () => {
    expect(SKADI_MOVE_WEIGHTS.volley).toEqual({ melee: 10, near: 15, mid: 20, far: 15 });
    expect(skadiMoveWeight('volley', 60, 2)).toBe(10);
    expect(skadiMoveWeight('volley', 200, 2)).toBe(15);
    expect(skadiMoveWeight('volley', 450, 3)).toBe(20);
    expect(skadiMoveWeight('volley', 900, 3)).toBe(15);
  });
  it('Phase1では出ない(Phase2から解禁)', () => {
    for (const d of BAND_SAMPLES) {
      expect(skadiMoveWeight('volley', d, 1)).toBe(0);
      expect(skadiMoveEligible('volley', d, 1)).toBe(false);
      expect(skadiMoveEligible('volley', d, 2)).toBe(true);
    }
    for (let i = 0; i < 400; i++) expect(pickSkadiMove(450, 1, allReady())).not.toBe('volley');
    const seen = new Set<SkadiMove | null>();
    for (let i = 0; i < 400; i++) seen.add(pickSkadiMove(450, 2, allReady()));
    expect(seen.has('volley')).toBe(true);
  });
  it('CDは10秒', () => {
    expect(SKADI_VOLLEY_CD_MS).toBe(10000);
  });
  it('CD中(ready=false)は選ばれない', () => {
    const ready = allReady(); ready.volley = false;
    for (let i = 0; i < 300; i++) expect(pickSkadiMove(450, 3, ready)).not.toBe('volley');
  });
});

describe('氷の連射(volley) — 10発と3発ごとの氷刃の積み方', () => {
  const GAP = 500, BLADE_DELAY = 1000, AIM = 1000; // 既定値(弾3連の間隔・氷の刃の置いてから飛ぶまで・弾3連の溜め)
  it('10発・3発ごと=3/6/9発目に刃', () => {
    expect(SKADI_VOLLEY_SHOTS).toBe(10);
    expect(SKADI_VOLLEY_BLADE_EVERY).toBe(3);
    expect(skadiVolleyBladeShots()).toEqual([3, 6, 9]);
  });
  it('弾は1発目の時刻から等間隔(積み上げない)', () => {
    const w0 = 5000, t0 = w0 + AIM;
    const { shotAt } = skadiVolleyPlan(w0, t0, GAP, BLADE_DELAY);
    expect(shotAt).toHaveLength(10);
    // 1〜9発目は等間隔・10発目の直前だけ700ms(溜めの一拍・2026-11-30)
    shotAt.slice(0, 9).forEach((t, i) => expect(t).toBe(t0 + i * GAP));
    expect(SKADI_VOLLEY_LAST_GAP_MS).toBe(700);
    expect(shotAt[9] - shotAt[8]).toBe(700);
    expect(skadiVolleyShotAt(t0, 1, GAP)).toBe(t0);
    expect(skadiVolleyShotAt(t0, 10, GAP)).toBe(shotAt[9]);
  });
  it('刃の飛ぶ時刻(=刃の予告が消え切る時刻)は、その弾の発射時刻と一致する', () => {
    const w0 = 5000, t0 = w0 + AIM;
    const { shotAt, blades } = skadiVolleyPlan(w0, t0, GAP, BLADE_DELAY);
    expect(blades.map(b => b.shot)).toEqual([3, 6, 9]);
    for (const b of blades) {
      expect(b.launchAt).toBe(shotAt[b.shot - 1]);
      // 置いてから飛ぶまでは既存の氷の刃と同じ長さ(溜めの頭より前へは置けない)
      expect(b.launchAt - b.spawnAt).toBe(BLADE_DELAY);
      expect(b.spawnAt).toBeGreaterThanOrEqual(w0);
    }
    // 3発目の刃は1発目と同時に置く(既定値)
    expect(blades[0].spawnAt).toBe(t0);
  });
  it('刃を置く時刻は溜めの頭より前へは行かない(置いてから飛ぶまでが弾の間隔×2より長い時)', () => {
    const w0 = 0, t0 = 200;
    const { blades } = skadiVolleyPlan(w0, t0, 100, 1000);
    expect(blades[0].spawnAt).toBe(w0);
    expect(blades[0].launchAt).toBe(t0 + 2 * 100); // 飛ぶ時刻は弾の時刻のまま(予告は弾の瞬間に消え切る)
  });
});

// ==== 体力が半分を切ったら氷塊と氷の刃を同時に(社長指示2026-11-30) ==========================
describe('skadiTwinIceBlade — 50%以上は片方だけ・未満は両方', () => {
  it('しきい値は50%', () => { expect(SKADI_TWIN_HP_FRAC).toBe(0.5); });
  it('50%以上なら同時にしない', () => {
    for (const hp of [1, 0.7, 0.5]) {
      expect(skadiTwinIceBlade('ice', hp)).toBe(false);
      expect(skadiTwinIceBlade('blade', hp)).toBe(false);
    }
  });
  it('50%未満なら ice でも blade でも同時', () => {
    for (const hp of [0.4999, 0.35, 0]) {
      expect(skadiTwinIceBlade('ice', hp)).toBe(true);
      expect(skadiTwinIceBlade('blade', hp)).toBe(true);
    }
  });
  it('ice / blade 以外は同時にしない', () => {
    for (const m of ALL_MOVES.filter(x => x !== 'ice' && x !== 'blade')) expect(skadiTwinIceBlade(m, 0.1)).toBe(false);
  });
  it('同時に出した後の台本から ice / blade を抜く(二重に出さない)', () => {
    expect(skadiTwinQueue(['dash', 'blade'])).toEqual(['dash']);
    expect(skadiTwinQueue(['burst', 'ice'])).toEqual(['burst']);
    expect(skadiTwinQueue(['ice', 'blade'])).toEqual([]);
    expect(skadiTwinQueue([])).toEqual([]);
  });
});

// ==== 小技の後の待ちを0.6倍(社長指示2026-11-30) =============================================
describe('skadiNeutralDelayMult — 小技の後だけ0.6倍', () => {
  it('弾3連・全方位・氷の刃・氷の連射の後は0.6倍', () => {
    expect(SKADI_SMALL_MOVE_NEUTRAL_MULT).toBe(0.6);
    for (const m of ['burst', 'radial', 'blade', 'volley']) expect(skadiNeutralDelayMult(m)).toBe(0.6);
  });
  it('大技(cage・lattice・dash・ice)・同時・記録なしは今のまま(1倍)', () => {
    for (const m of ['cage', 'lattice', 'dash', 'ice', 'ice+blade', undefined]) expect(skadiNeutralDelayMult(m)).toBe(1);
  });
});

// ==== 監査2026-11-30の是正 =========================================================================
describe('氷の連射 — 見た目の純関数(判定・時刻は変えない)', () => {
  it('反動: 普通の発は4px・刃が飛ぶ3/6/9発目と10発目は13px+縦6px', () => {
    expect(skadiVolleyRecoil(1)).toEqual({ backPx: 4, sinkPx: 0 });
    for (const k of [3, 6, 9, 10]) expect(skadiVolleyRecoil(k)).toEqual({ backPx: 13, sinkPx: 6 });
  });
  it('反動の戻りは120msの ease-out(押した直後が最大・120msで0・単調に減る)', () => {
    expect(skadiRecoilAmount(0)).toBe(1);
    expect(skadiRecoilAmount(120)).toBe(0);
    expect(skadiRecoilAmount(-1)).toBe(0);
    let prev = 1;
    for (let t = 10; t <= 120; t += 10) { const a = skadiRecoilAmount(t); expect(a).toBeLessThan(prev); prev = a; }
    // ease-out: 前半の方が大きく戻る
    expect(1 - skadiRecoilAmount(60)).toBeGreaterThan(skadiRecoilAmount(60) - 0);
  });
  it('刃の出方: 200msで透明度0→1倍・外側10px→0px', () => {
    expect(skadiBladeSlideIn(0)).toEqual({ alpha: 0, offPx: 10 });
    expect(skadiBladeSlideIn(200)).toEqual({ alpha: 1, offPx: 0 });
    expect(skadiBladeSlideIn(100).offPx).toBeLessThan(5); // ease-out=前半で大きく進む
  });
  it('刃が飛ぶ瞬間の蹴り出し: 100msで8px・その後0へ戻る', () => {
    expect(skadiBladeLaunchKick(0)).toBe(0);
    expect(skadiBladeLaunchKick(99.999)).toBeCloseTo(8, 2);
    expect(skadiBladeLaunchKick(250)).toBe(0);
    expect(skadiBladeLaunchKick(-5)).toBe(0);
  });
});

describe('カウンターで止めた後は、小技の後の0.6倍を掛けない', () => {
  it('afterCounter=true なら1倍', () => {
    for (const m of ['burst', 'radial', 'blade', 'volley']) {
      expect(skadiNeutralDelayMult(m, true)).toBe(1);
      expect(skadiNeutralDelayMult(m, false)).toBe(0.6);
    }
  });
});

describe('同時撃ち: 刃の1本目を氷塊の1個目から300ms遅らせる', () => {
  it('値', () => { expect(SKADI_TWIN_BLADE_FIRST_DELAY_MS).toBe(300); });
});

describe('skadiKbShift — ノックバックで止まった分だけ、連射・同時の時計と飛ぶ前の刃をずらす', () => {
  const boss = { id: 'sk', skadiVolleyT0: 1000, skadiVolleyStartAt: 0, skadiTwinBladeNextAt: 1400 };
  const blades = [
    { id: 'a', enemyId: 'sk', launched: false, launchAt: 2000 },
    { id: 'b', enemyId: 'sk', launched: true, launchAt: 900 },
    { id: 'c', enemyId: 'other', launched: false, launchAt: 2000 },
  ];
  it('ボスの3つの時計を dt だけ後ろへ', () => {
    const r = skadiKbShift(boss, blades, 16);
    expect(r.patch).toEqual({ skadiVolleyT0: 1016, skadiVolleyStartAt: 16, skadiTwinBladeNextAt: 1416 });
  });
  it('このボスのまだ飛んでいない刃だけ launchAt をずらす(飛んだ刃・他のボスの刃は触らない)', () => {
    const r = skadiKbShift(boss, blades, 16);
    expect(r.blades!.map(b => b.launchAt)).toEqual([2016, 900, 2000]);
  });
  it('ずらす刃が無ければ null(store を書かない)・時計が無ければ patch は空', () => {
    const r = skadiKbShift({ id: 'sk' }, [blades[1], blades[2]], 16);
    expect(r.blades).toBeNull();
    expect(r.patch).toEqual({});
  });
  it('ずらした後も「弾の時刻=刃の飛ぶ時刻」が保たれる(計画を引き直しても一致)', () => {
    const w0 = 0, t0 = 1000, dt = 37;
    const before = skadiVolleyPlan(w0, t0, 500, 1000);
    const after = skadiVolleyPlan(w0 + dt, t0 + dt, 500, 1000);
    for (let i = 0; i < before.blades.length; i++) {
      expect(after.blades[i].launchAt).toBe(before.blades[i].launchAt + dt);
      expect(after.blades[i].launchAt).toBe(after.shotAt[after.blades[i].shot - 1]);
    }
  });
});
