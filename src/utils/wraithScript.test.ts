import { describe, it, expect } from 'vitest';
import {
  wraithOrbitPoint, wraithOrbitAngle, wraithOrbitTarget, wraithOppositePoint, wraithWarpState, wraithScreamFrame, wraithScreamBodyH,
  wraithFloatFrame, wraithLiftPx, WRAITH_ORBIT_RX, WRAITH_ORBIT_RY, WRAITH_WARP_FADE_MS, WRAITH_SCREAM_FRAMES, WRAITH_SCREAM_FRAME_MS,
  WRAITH_SCREAM_WINDUP_MS, WRAITH_SUMMON_WINDUP_MS, WRAITH_SCREAM_BODY_PX, WRAITH_FLOAT_FRAME_H, WRAITH_FLOAT_BODY_PX, WRAITH_FLOAT_FRAMES, WRAITH_FLOAT_ALIGN_X,
  WRAITH_SCREAM_ALIGN_X, WRAITH_LIFT_PX, WRAITH_DRIFT_PX, WRAITH_SCREAM_RADIUS,
} from './wraithScript';

describe('亡霊: 周回の楕円(§8 A2)', () => {
  it('楕円の上の点は角度を測り直すと同じ角度に戻る', () => {
    for (let a = -3; a <= 3; a += 0.37) {
      const p = wraithOrbitPoint(100, 50, a);
      const b = wraithOrbitAngle(100, 50, p.x, p.y);
      expect(Math.cos(b)).toBeCloseTo(Math.cos(a));
      expect(Math.sin(b)).toBeCloseTo(Math.sin(a));
    }
  });
  it('スマホの画面(論理幅405)に左右とも収まり、上は地平線のフェード(約230px上)にかからない', () => {
    expect(WRAITH_ORBIT_RX).toBeLessThan(405 / 2);
    expect(WRAITH_ORBIT_RY).toBeLessThan(230 - 100); // 絵の背丈ぶんの余白
  });
  it('回る向きの先へ進む(+1=角度が増える向き)', () => {
    const p = wraithOrbitPoint(0, 0, 0);
    const q = wraithOrbitTarget(0, 0, p.x, p.y, 1, 16);
    expect(wraithOrbitAngle(0, 0, q.x, q.y)).toBeGreaterThan(0);
    const r = wraithOrbitTarget(0, 0, p.x, p.y, -1, 16);
    expect(wraithOrbitAngle(0, 0, r.x, r.y)).toBeLessThan(0);
  });
  it('反対側の点は相手を挟んだ向こう側', () => {
    const p = wraithOrbitPoint(0, 0, 0.7);
    const o = wraithOppositePoint(0, 0, p.x, p.y);
    expect(o.x).toBeCloseTo(-p.x);
    expect(o.y).toBeCloseTo(-p.y);
  });
  it('叫びの半径は楕円の一番近い所(縦)より外まで届く=周回の輪に居ると当たる', () => {
    expect(WRAITH_SCREAM_RADIUS).toBeGreaterThan(WRAITH_ORBIT_RY);
  });
});

describe('亡霊: ワープ(パッと消えない・消えている間は当たらない)', () => {
  it('消える→体を移す→現れる、の順で、計500msは当たらない', () => {
    expect(wraithWarpState(100, undefined)).toMatchObject({ alpha: 1, phased: false, done: true });
    const a = wraithWarpState(100, 100);
    expect(a.phased).toBe(true); expect(a.moveNow).toBe(false); expect(a.alpha).toBeCloseTo(1);
    const b = wraithWarpState(100 + WRAITH_WARP_FADE_MS / 2, 100);
    expect(b.alpha).toBeCloseTo(0.5); expect(b.phased).toBe(true);
    const c = wraithWarpState(100 + WRAITH_WARP_FADE_MS, 100);
    expect(c.moveNow).toBe(true); expect(c.alpha).toBeCloseTo(0); expect(c.phased).toBe(true);
    const d = wraithWarpState(100 + WRAITH_WARP_FADE_MS * 2 - 1, 100);
    expect(d.phased).toBe(true); expect(d.alpha).toBeGreaterThan(0.99);
    expect(wraithWarpState(100 + WRAITH_WARP_FADE_MS * 2, 100)).toMatchObject({ phased: false, done: true, alpha: 1 });
  });
});

describe('亡霊: 叫び(§4)', () => {
  it('溜め=16コマ。最後のコマが終わる瞬間が当たる時刻', () => {
    expect(WRAITH_SCREAM_WINDUP_MS).toBe(WRAITH_SCREAM_FRAMES * WRAITH_SCREAM_FRAME_MS);
    expect(wraithScreamFrame(0)).toBe(0);
    expect(wraithScreamFrame(WRAITH_SCREAM_WINDUP_MS - 1)).toBe(WRAITH_SCREAM_FRAMES - 1);
    expect(wraithScreamFrame(WRAITH_SCREAM_WINDUP_MS + 300)).toBe(WRAITH_SCREAM_FRAMES - 1);
  });
  it('召喚(§15)は叫びと同じ16コマで、溜めは叫びより短いまま(叫びだけ長くした)', () => {
    expect(WRAITH_SUMMON_WINDUP_MS).toBe(WRAITH_SCREAM_FRAMES * 90);
    expect(WRAITH_SCREAM_WINDUP_MS).toBeGreaterThan(WRAITH_SUMMON_WINDUP_MS);
    expect(wraithScreamFrame(WRAITH_SUMMON_WINDUP_MS - 1, WRAITH_SUMMON_WINDUP_MS)).toBe(WRAITH_SCREAM_FRAMES - 1);
  });
  it('どのコマも浮遊の立ち絵と同じ背丈へ揃える(シートのズームを打ち消す)', () => {
    for (let f = 0; f < WRAITH_SCREAM_FRAMES; f++) {
      // bodyH / 枠の高さ152 = 本体 / 浮遊の本体150 の比で渡す=描いた本体の高さがどのコマも同じ
      expect(wraithScreamBodyH(f) / WRAITH_FLOAT_FRAME_H).toBeCloseTo(WRAITH_SCREAM_BODY_PX[f] / WRAITH_FLOAT_BODY_PX);
    }
    expect(WRAITH_SCREAM_BODY_PX).toHaveLength(WRAITH_SCREAM_FRAMES);
    expect(WRAITH_SCREAM_ALIGN_X).toHaveLength(WRAITH_SCREAM_FRAMES);
    expect(WRAITH_FLOAT_ALIGN_X).toHaveLength(WRAITH_FLOAT_FRAMES);
  });
});

describe('亡霊: 浮き', () => {
  it('いつも持ち上がっていて、漂いは±3px以内', () => {
    for (let t = 0; t < 10000; t += 37) {
      const v = wraithLiftPx(t, 123);
      expect(v).toBeGreaterThanOrEqual(WRAITH_LIFT_PX - WRAITH_DRIFT_PX - 1e-9);
      expect(v).toBeLessThanOrEqual(WRAITH_LIFT_PX + WRAITH_DRIFT_PX + 1e-9);
    }
  });
  it('浮遊のコマは16コマを順に回る', () => {
    const seen = new Set<number>();
    for (let t = 0; t < 3000; t += 10) seen.add(wraithFloatFrame(t, 0));
    expect(seen.size).toBe(WRAITH_FLOAT_FRAMES);
  });
});

import { wraithGrowthStep, wraithGraveSolids, wraithGrowthRise, isWraithGrave, WRAITH_GROWTH_CAP, WRAITH_GROWTH_AVOID_PLAYER_PX, WRAITH_GROWTH_GROW_MS, WRAITH_GROWTH_SINK_MS, WRAITH_GROWTH_NEAR_PX, WRAITH_GROWTH_LEAVE_PX, WRAITH_GROWTH_SINK_GAP_MS } from './wraithScript';

describe('亡霊: 近づくと地面から生えてくる物(§9)', () => {
  const view = { left: -200, right: 200, top: -400, bottom: 400 };
  const ok = () => true;
  const rng0 = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const run = (wraith: { x: number; y: number } | null, ms: number, seed = 3) => {
    const st = { nextAt: 0, seq: 0, lastSinkAt: -1e9 }, rng = rng0(seed);
    let p: ReturnType<typeof wraithGrowthStep> = [];
    let born = 0;
    for (let t = 0; t <= ms; t += 16) { const q = wraithGrowthStep(p, wraith, { x: 0, y: 0 }, view, ok, t, rng, st); born += q.filter(a => !p.some(b => b.id === a.id)).length; p = q; }
    return { p, born };
  };
  it('亡霊から遠いと生えない・近いほど沢山生える', () => {
    expect(run({ x: WRAITH_GROWTH_NEAR_PX + 50, y: 0 }, 10000).born).toBe(0);
    const far = run({ x: 1100, y: 0 }, 10000).born, near = run({ x: 150, y: 0 }, 10000).born;
    expect(near).toBeGreaterThan(far * 2);
  });
  it('プレイヤーの足元には生やさない・上限を超えると古い物から沈む', () => {
    const { p } = run({ x: 150, y: 0 }, 60000);
    for (const g of p) expect(Math.hypot(g.x, g.y)).toBeGreaterThanOrEqual(WRAITH_GROWTH_AVOID_PLAYER_PX);
    expect(p.filter(g => g.sinkAt === undefined).length).toBeLessThanOrEqual(WRAITH_GROWTH_CAP);
  });
  it('墓石が壁になるのは伸び切ってから。沈み始めたら壁ではない', () => {
    const g = { id: 'a', x: 0, y: 0, variant: 0, scale: 1.4, flip: false, bornAt: 0 };
    expect(isWraithGrave(0)).toBe(true); expect(isWraithGrave(5)).toBe(false);
    expect(wraithGraveSolids([g], WRAITH_GROWTH_GROW_MS * 0.5)).toHaveLength(0);
    expect(wraithGraveSolids([g], WRAITH_GROWTH_GROW_MS)).toHaveLength(1);
    expect(wraithGraveSolids([{ ...g, sinkAt: 2000 }], 2001)).toHaveLength(0);
    expect(wraithGraveSolids([{ ...g, variant: 6 }], 5000)).toHaveLength(0); // 花は壁ではない
  });
  it('伸びは0から始まって1で止まり、沈むと0へ戻る(パッと出ない・パッと消えない)', () => {
    const g = { bornAt: 1000 };
    expect(wraithGrowthRise(1000, g)).toBeCloseTo(0);
    expect(wraithGrowthRise(1000 + WRAITH_GROWTH_GROW_MS, g)).toBe(1);
    expect(wraithGrowthRise(1000 + WRAITH_GROWTH_GROW_MS * 3, { ...g, sinkAt: 1000 + WRAITH_GROWTH_GROW_MS * 3 })).toBeCloseTo(1);
    expect(wraithGrowthRise(1000 + WRAITH_GROWTH_GROW_MS * 3 + WRAITH_GROWTH_SINK_MS, { ...g, sinkAt: 1000 + WRAITH_GROWTH_GROW_MS * 3 })).toBeCloseTo(0);
  });
  it('亡霊が居なくなったら新しく生えず、残りは古い順に沈む', () => {
    const st = { nextAt: 0, seq: 0, lastSinkAt: -1e9 }, rng = rng0(9);
    let p: ReturnType<typeof wraithGrowthStep> = [];
    for (let t = 0; t <= 8000; t += 16) p = wraithGrowthStep(p, { x: 150, y: 0 }, { x: 0, y: 0 }, view, ok, t, rng, st);
    const n0 = p.length;
    expect(n0).toBeGreaterThan(3);
    for (let t = 8016; t <= 30000; t += 16) p = wraithGrowthStep(p, null, { x: 0, y: 0 }, view, ok, t, rng, st);
    expect(p).toHaveLength(0);
  });
  it('亡霊の足元から範囲+200pxより遠い点には生えない', () => {
    const big = { left: -3000, right: 3000, top: -3000, bottom: 3000 };
    let born = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const st = { nextAt: 0, seq: 0, lastSinkAt: -1e9 }, rng = rng0(seed);
      let p: ReturnType<typeof wraithGrowthStep> = [];
      for (let t = 0; t <= 20000; t += 16) {
        const q = wraithGrowthStep(p, { x: 1000, y: 0 }, { x: 0, y: 0 }, big, ok, t, rng, st);
        for (const a of q) if (!p.some(b => b.id === a.id)) { born++; expect(Math.hypot(a.x - 1000, a.y)).toBeLessThanOrEqual(WRAITH_GROWTH_LEAVE_PX); }
        p = q;
      }
    }
    expect(born).toBeGreaterThan(10);
  });
  it('亡霊から範囲+200pxより遠くなった物は古い順に約300msおきに1つずつ沈む。範囲の内の物は沈まない。沈み始めた墓石は壁でない', () => {
    const big = { left: -3000, right: 3000, top: -3000, bottom: 3000 };
    const g = (id: string, x: number, bornAt: number) => ({ id, x, y: 0, variant: 0, scale: 1.4, flip: false, bornAt });
    let p: ReturnType<typeof wraithGrowthStep> = [g('far1', WRAITH_GROWTH_LEAVE_PX + 50, 0), g('edge', WRAITH_GROWTH_NEAR_PX + 150, 1), g('near', 100, 2), g('far2', -(WRAITH_GROWTH_LEAVE_PX + 300), 3)];
    const st = { nextAt: 1e12, seq: 0, lastSinkAt: -1e9 }; // 新しく生えない
    const sinkAt: Record<string, number> = {};
    for (let t = 1000; t <= 3000; t += 16) {
      p = wraithGrowthStep(p, { x: 0, y: 0 }, { x: 5000, y: 0 }, big, ok, t, rng0(1), st);
      for (const q of p) if (q.sinkAt !== undefined && sinkAt[q.id] === undefined) sinkAt[q.id] = q.sinkAt;
    }
    expect(sinkAt.far1).toBe(1000);
    expect(sinkAt.far2 - sinkAt.far1).toBeGreaterThanOrEqual(WRAITH_GROWTH_SINK_GAP_MS);
    expect(sinkAt.far2 - sinkAt.far1).toBeLessThan(WRAITH_GROWTH_SINK_GAP_MS + 16);
    expect(sinkAt.edge).toBeUndefined(); // 範囲の外でも+200pxの内=境目で出たり消えたりしない
    expect(sinkAt.near).toBeUndefined();
    expect(p.map(q => q.id).sort()).toEqual(['edge', 'near']); // 沈み切った物は消える
    expect(wraithGraveSolids([{ ...g('far1', WRAITH_GROWTH_LEAVE_PX + 50, 0), sinkAt: 1000 }], 1001)).toHaveLength(0);
  });
});

import { pickRunMutantBoss, runPatrolPool, RUN_MUTANT_BOSS_CHANCE } from './wraithScript';
describe('宇宙飛行群と亡霊の出現(1ランにどちらか1体だけ・20%)', () => {
  it('2割のランでどちらか1体・残りは出ない。出る時は半々', () => {
    let seed = 1;
    const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const n = { astro: 0, wraith: 0, brawler: 0, lake: 0, none: 0 };
    for (let i = 0; i < 20000; i++) n[pickRunMutantBoss(rng)]++;
    expect((n.astro + n.wraith) / 20000).toBeCloseTo(RUN_MUTANT_BOSS_CHANCE, 1);
    expect(n.astro / (n.astro + n.wraith)).toBeGreaterThan(0.45);
    expect(n.astro / (n.astro + n.wraith)).toBeLessThan(0.55);
    expect(n.brawler).toBe(0); // 拳鬼を入れない時は出ない
  });
});

// research/BRAWLER_PHANTOM.md §6(社長指示2026-11-10「出現は徘徊の枠で、亡霊か宇宙飛行が出てる時は出ない。この3人の中で抽選」)
describe('徘徊の枠の抽選(亡霊・宇宙飛行群・拳鬼の3人から1人)', () => {
  const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]; };
  it('枠の確率(30%・社長指示2026-11-28)。枠が閉じた時は誰も出ない', () => {
    expect(RUN_MUTANT_BOSS_CHANCE).toBe(0.3);
    expect(pickRunMutantBoss(seq(RUN_MUTANT_BOSS_CHANCE, 0), { brawler: true })).toBe('none');
    expect(pickRunMutantBoss(seq(0.1999, 0), { brawler: true })).not.toBe('none');
  });
  it('拳鬼が入る時は3人から均等に1人(必ず1人だけ=戻り値は1つ)', () => {
    expect(pickRunMutantBoss(seq(0, 0), { brawler: true })).toBe('astro');
    expect(pickRunMutantBoss(seq(0, 0.34), { brawler: true })).toBe('wraith');
    expect(pickRunMutantBoss(seq(0, 0.67), { brawler: true })).toBe('brawler');
    expect(pickRunMutantBoss(seq(0, 0.999999999), { brawler: true })).toBe('brawler');
    let seed = 7;
    const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const n = { astro: 0, wraith: 0, brawler: 0, lake: 0, none: 0 };
    for (let i = 0; i < 30000; i++) n[pickRunMutantBoss(rng, { brawler: true })]++;
    const hit = n.astro + n.wraith + n.brawler;
    expect(hit / 30000).toBeCloseTo(RUN_MUTANT_BOSS_CHANCE, 1);
    for (const k of ['astro', 'wraith', 'brawler'] as const) {
      expect(n[k] / hit).toBeGreaterThan(0.29);
      expect(n[k] / hit).toBeLessThan(0.38);
    }
  });
  it('条件を満たさない時(ステージ外・ステージ1で城のボス未撃破)は拳鬼を抜いて2人から引く=拳鬼は出ない', () => {
    for (let r = 0; r < 1; r += 0.01) expect(pickRunMutantBoss(seq(0, r), { brawler: false })).not.toBe('brawler');
    expect(pickRunMutantBoss(seq(0, 0.67))).toBe('wraith'); // 2人の並びの割り当ては従来どおり(0.5未満=宇宙飛行群)
    expect(pickRunMutantBoss(seq(0, 0.49))).toBe('astro');
    expect(runPatrolPool({ brawler: false })).toEqual(['astro', 'wraith']);
    expect(runPatrolPool({ brawler: true })).toEqual(['astro', 'wraith', 'brawler']);
  });
  it('乱数が壊れていても落ちない', () => {
    expect(() => pickRunMutantBoss(seq(0, NaN), { brawler: true })).not.toThrow();
    expect(pickRunMutantBoss(seq(0, NaN), { brawler: true })).toBe('astro');
  });
});

import { mutantOmenLine, pickOmenSpeaker } from './wraithScript';
describe('変異体が出るランの最初の通信の一言', () => {
  it('亡霊=寒気がする・宇宙飛行群=通信がおかしい・出ないランは言わない', () => {
    expect(mutantOmenLine('wraith')).toBe('寒気がする・・・');
    expect(mutantOmenLine('astro')).toBe('通信が少しおかしい？');
    expect(mutantOmenLine('none')).toBeNull();
    expect(mutantOmenLine('brawler')).toBe('殺気を感じる…'); // 社長指示2026-11-10(一字一句・三点リーダー1つ)
  });
  it('言う人は出撃の通信とは別の隊員。1人しか居なければその人・隊員ゼロなら言わない', () => {
    for (let i = 0; i < 20; i++) expect(pickOmenSpeaker(['A', 'B', 'C'], 'B', () => i / 20)).not.toBe('B');
    expect(pickOmenSpeaker(['A'], 'A', () => 0.9)).toBe('A');
    expect(pickOmenSpeaker([], null, () => 0)).toBeNull();
  });
});

import {
  wraithPointFrame, pickWraithSkill, wraithFlingLandings, pickWraithCurseGraves, wraithCurseLiftAt, WRAITH_POINT_RAISE_MS, WRAITH_POINT_LOWER_MS,
  WRAITH_POINT_FRAMES, WRAITH_POINT_ALIGN_X, WRAITH_FLING_RING_PX, WRAITH_CURSE_MAX, WRAITH_CURSE_GAP_MS, WRAITH_CURSE_MIN_PLAYER_PX, WRAITH_GROWTH_GROW_MS as GROW,
} from './wraithScript';
describe('亡霊: 指差しの技(§11)', () => {
  it('腕は0→3で上がり、指している間は3〜7を往復し、下ろすと3→0', () => {
    expect(wraithPointFrame(0)).toBe(0);
    expect(wraithPointFrame(WRAITH_POINT_RAISE_MS - 1)).toBe(3);
    const hold = new Set<number>();
    for (let t = WRAITH_POINT_RAISE_MS; t < WRAITH_POINT_RAISE_MS + 3000; t += 20) hold.add(wraithPointFrame(t));
    expect([...hold].sort()).toEqual([3, 4, 5, 6, 7]);
    expect(wraithPointFrame(5000, 0)).toBe(3);
    expect(wraithPointFrame(5000, WRAITH_POINT_LOWER_MS)).toBe(0);
    // 上げている途中で止めたら、そのコマから下ろす(伸び切りのコマへ跳ばない)
    expect(wraithPointFrame(5000, 0, 1)).toBe(1);
    expect(wraithPointFrame(5000, 90, 1)).toBe(0);
    expect(WRAITH_POINT_ALIGN_X).toHaveLength(WRAITH_POINT_FRAMES);
  });
  it('同じ技は、他に使える技がある時は続けない。使えない技は選ばない', () => {
    for (let i = 0; i < 50; i++) {
      const r = () => i / 50;
      expect(pickWraithSkill({ fling: true, curse: true }, 'curse', r)).not.toBe('curse');
      expect(pickWraithSkill({ fling: false, curse: false }, 'scream', r)).toBe('scream');
      expect(['scream', 'curse']).toContain(pickWraithSkill({ fling: false, curse: true }, null, r));
    }
  });
  it('吹き飛ばした雑魚はプレイヤーを囲む輪の上に等間隔で降りる', () => {
    const mobs = [{ x: 300, y: 10 }, { x: -280, y: 40 }, { x: 20, y: -300 }, { x: 10, y: 320 }];
    const l = wraithFlingLandings(mobs, 0, 0);
    for (const p of l) expect(Math.hypot(p.x, p.y)).toBeCloseTo(WRAITH_FLING_RING_PX);
    const ang = l.map(p => Math.atan2(p.y, p.x)).sort((a, b) => a - b);
    for (let i = 1; i < ang.length; i++) expect(ang[i] - ang[i - 1]).toBeCloseTo(Math.PI / 2);
    // それぞれ来た側へ降りる(右から来た物は右・左から来た物は左)
    expect(l[0].x).toBeGreaterThan(0); expect(l[1].x).toBeLessThan(0);
  });
  it('呪い: 1秒に1つ・最大5つ。生え切った墓石だけ・プレイヤーに近すぎる物と花は使わない', () => {
    expect(wraithCurseLiftAt(1) - wraithCurseLiftAt(0)).toBe(WRAITH_CURSE_GAP_MS);
    expect(wraithCurseLiftAt(0)).toBe(WRAITH_POINT_RAISE_MS);
    const base = { scale: 1.4, flip: false, bornAt: 0 };
    const pieces = [...Array(8).keys()].map(i => ({ ...base, id: `g${i}`, x: 200 + i * 20, y: 0, variant: i % 4 }));
    pieces.push({ ...base, id: 'flower', x: 205, y: 0, variant: 5 });
    pieces.push({ ...base, id: 'young', x: 201, y: 0, variant: 0, bornAt: 10000 });
    pieces.push({ ...base, id: 'near', x: WRAITH_CURSE_MIN_PLAYER_PX - 10, y: 0, variant: 0 });
    const got = pickWraithCurseGraves(pieces, { x: 200, y: 0 }, { x: 0, y: 0 }, GROW + 1, () => true);
    expect(got).toHaveLength(WRAITH_CURSE_MAX);
    expect(got.map(g => g.id)).toEqual(['g0', 'g1', 'g2', 'g3', 'g4']);
  });
});

import { wraithBattleActive, WRAITH_BATTLE_RANGE_PX } from './wraithScript';
describe('亡霊と戦っている間(§12)', () => {
  const pl = { x: 0, y: 0, width: 20, height: 20, health: 100 };
  const w = { type: 'mutant-wraith' as const, health: 100, corpseUntil: undefined, libAlerted: true, x: 100, y: 0, width: 60, height: 50 };
  it('気づいていて近くに居る間だけ。倒れた・見失った・遠い・プレイヤーが倒れたら終わる', () => {
    expect(wraithBattleActive([w], pl)).toBe(true);
    expect(wraithBattleActive([{ ...w, libAlerted: false }], pl)).toBe(false);
    expect(wraithBattleActive([{ ...w, corpseUntil: 5000 }], pl)).toBe(false);
    expect(wraithBattleActive([{ ...w, health: 0 }], pl)).toBe(false);
    expect(wraithBattleActive([{ ...w, x: WRAITH_BATTLE_RANGE_PX + 100 }], pl)).toBe(false);
    expect(wraithBattleActive([w], { ...pl, health: 0 })).toBe(false);
  });
});

import { wraithAudioMix, WRAITH_AUDIO_FAR_PX, WRAITH_AUDIO_NEAR_PX } from './wraithScript';
describe('亡霊に近づいた時の音の混ざり具合(§12-3・花と同じ距離感)', () => {
  const pl = { x: 0, y: 0, width: 20, height: 20, health: 100 };
  const w = (dx: number) => ({ type: 'mutant-wraith' as const, health: 100, corpseUntil: undefined, x: 10 + dx - 30, y: 20 - 50, width: 60, height: 50 });
  it('遠いと0・近づくほど増え・すぐそばで1。花が生え始める距離から入り始める', () => {
    expect(wraithAudioMix([w(WRAITH_AUDIO_FAR_PX + 10)], pl)).toBe(0);
    const a = wraithAudioMix([w(900)], pl), b = wraithAudioMix([w(500)], pl);
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(a);
    expect(wraithAudioMix([w(WRAITH_AUDIO_NEAR_PX - 10)], pl)).toBe(1);
  });
  it('倒れた亡霊・プレイヤーが倒れた時は0', () => {
    expect(wraithAudioMix([{ ...w(100), corpseUntil: 9 }], pl)).toBe(0);
    expect(wraithAudioMix([w(100)], { ...pl, health: 0 })).toBe(0);
  });
});

import { wraithPinchNext, isWraithPinch, wraithBehindPoint, wraithOrbitAngle as orbAng } from './wraithScript';
describe('ピンチ用の台本(社長指示2026-10-30: 指差し→後ろへワープ→呪い)', () => {
  it('体力が半分以下でピンチ。指差し→ワープ→呪い→(最初へ)', () => {
    expect(isWraithPinch(5000, 10000)).toBe(true);
    expect(isWraithPinch(6000, 10000)).toBe(false);
    const can = { fling: true, curse: true };
    let st = 0; const seq: string[] = [];
    for (let i = 0; i < 6; i++) { const n = wraithPinchNext(st, can); seq.push(n.action); st = n.next; }
    expect(seq).toEqual(['fling', 'warp', 'curse', 'fling', 'warp', 'curse']);
  });
  it('雑魚が居なければ指差しを飛ばしてワープ、墓石が無ければ叫びで締める', () => {
    expect(wraithPinchNext(0, { fling: false, curse: true }).action).toBe('warp');
    expect(wraithPinchNext(2, { fling: true, curse: false }).action).toBe('scream');
  });
  it('後ろ=向いている側の反対の周回の上', () => {
    const p = wraithBehindPoint(0, 0, 1, 0)!; // 右を向いている
    expect(p.x).toBeLessThan(0);
    expect(Math.abs(Math.cos(orbAng(0, 0, p.x, p.y)) + 1)).toBeLessThan(1e-6);
    expect(wraithBehindPoint(0, 0, 0, 0)).toBeNull();
  });
});

import { wraithSummonSpots, WRAITH_SUMMON_INSET_PX } from './wraithScript';
describe('亡霊: 召喚の置き場所(§15-1)', () => {
  const view = { left: -202, right: 202, top: -466, bottom: 466 }; // スマホ縦長・等倍
  it('3点ともプレイヤーから200px以上・可視域の内側', () => {
    for (const [wx, wy] of [[170, 0], [-170, 0], [0, -95], [0, 95], [120, 70]]) {
      const pts = wraithSummonSpots(0, 0, wx, wy, view);
      expect(pts).toHaveLength(3);
      for (const q of pts) {
        expect(Math.hypot(q.x, q.y)).toBeGreaterThanOrEqual(200);
        expect(q.x).toBeGreaterThanOrEqual(view.left + WRAITH_SUMMON_INSET_PX);
        expect(q.x).toBeLessThanOrEqual(view.right - WRAITH_SUMMON_INSET_PX);
        expect(q.y).toBeGreaterThanOrEqual(view.top + WRAITH_SUMMON_INSET_PX);
        expect(q.y).toBeLessThanOrEqual(view.bottom - WRAITH_SUMMON_INSET_PX);
      }
    }
  });
  it('亡霊が上に居れば上側・下に居れば下側に置く', () => {
    expect(wraithSummonSpots(0, 0, 0, -95, view).every(q => q.y < 0)).toBe(true);
    expect(wraithSummonSpots(0, 0, 0, 95, view).every(q => q.y > 0)).toBe(true);
  });
  it('地平線より上には置かない(上が狭い縦長では、亡霊が上でも下側へ回す)', () => {
    const v = { left: -215, right: 215, top: -183, bottom: 397 };
    const pts = wraithSummonSpots(0, 0, 0, -120, v);
    expect(pts.every(q => q.y >= v.top + 50 && Math.hypot(q.x, q.y) >= 200)).toBe(true);
  });
  it('横長(PC)なら亡霊の真横に置ける', () => {
    const wide = { left: -640, right: 640, top: -360, bottom: 360 };
    const pts = wraithSummonSpots(0, 0, 170, 0, wide);
    expect(pts.every(q => q.x > 250)).toBe(true);
  });
});

import { wraithFlingLiftPx, WRAITH_FLING_LIFT_PX } from './wraithScript';
describe('亡霊: 指差しで飛ぶ雑魚の浮き(§16)', () => {
  it('始まりと着地は地面・吊り上げて保ち、最後に落ちる(途中で跳ねない)', () => {
    expect(wraithFlingLiftPx(0, 0, 420)).toBe(0);
    expect(wraithFlingLiftPx(420, 0, 420)).toBe(0);
    let max = 0, prev = 0, ups = 0, downs = 0;
    for (let t = 0; t <= 420; t += 10) { const v = wraithFlingLiftPx(t, 0, 420); max = Math.max(max, v); if (v > prev + 1e-9) { if (downs) ups = 99; } else if (v < prev - 1e-9) downs++; prev = v; }
    expect(max).toBeCloseTo(WRAITH_FLING_LIFT_PX, 0);
    expect(ups).not.toBe(99); // 上がって→下がる、の1山
  });
});

import { isWraithForced, WRAITH_FORCE_WINDOW_MS } from './wraithScript';
describe('亡霊: 指差しで置いた雑魚の強制攻撃の印(§17)', () => {
  it('置いた時刻から有効時間の間だけ', () => {
    expect(isWraithForced({ wraithForcedAt: 1000 }, 999)).toBe(false);
    expect(isWraithForced({ wraithForcedAt: 1000 }, 1000)).toBe(true);
    expect(isWraithForced({ wraithForcedAt: 1000 }, 1000 + WRAITH_FORCE_WINDOW_MS - 1)).toBe(true);
    expect(isWraithForced({ wraithForcedAt: 1000 }, 1000 + WRAITH_FORCE_WINDOW_MS)).toBe(false);
    expect(isWraithForced({}, 1000)).toBe(false);
  });
});

import { inWraithTerritory, WRAITH_TERRITORY_PX } from './wraithScript';
describe('亡霊: 縄張り(§18)', () => {
  it('縄張りが無ければ中・半径の内は中・外は外', () => {
    expect(inWraithTerritory(null, 99999, 0)).toBe(true);
    expect(inWraithTerritory({ x: 0, y: 0 }, WRAITH_TERRITORY_PX, 0)).toBe(true);
    expect(inWraithTerritory({ x: 0, y: 0 }, WRAITH_TERRITORY_PX + 1, 0)).toBe(false);
  });
});

// 2026-12-01(社長「亡霊とアイドルも入れて」): ボス戦のカメラ(寄り・引き)に亡霊を入れる。
import { wraithCameraSubject, wraithWideZoom, wraithScreamFraming } from './wraithScript';
import { bossFramingFor } from './bossFraming';
import type { Enemy } from '../types/game';
describe('亡霊: ボス戦のカメラ(2026-12-01)', () => {
  const player = { x: 0, y: 0, width: 28, height: 40, health: 100 };
  const pcx = 14, pcy = 20;
  const mk = (over: Partial<Enemy> = {}): Enemy => ({
    id: 'w', type: 'mutant-wraith', x: pcx + 200 - 30, y: pcy - 25, width: 60, height: 50, health: 2000, maxHealth: 2000,
    libAlerted: true, ...over,
  } as unknown as Enemy);
  it('戦っている間(気づいている・近い・生きている)だけ写す=暗さ・音(wraithBattleActive)と同じ1本', () => {
    expect(wraithCameraSubject(mk(), player)).toBe(true);
    expect(wraithCameraSubject(mk({ libAlerted: false }), player)).toBe(false);
    expect(wraithCameraSubject(mk({ health: 0 }), player)).toBe(false);
    expect(wraithCameraSubject(mk({ corpseUntil: 1 }), player)).toBe(false);
    expect(wraithCameraSubject(mk({ x: pcx + WRAITH_BATTLE_RANGE_PX + 10 - 30 }), player)).toBe(false);
    expect(wraithCameraSubject(mk(), { ...player, health: 0 })).toBe(false);
    expect(wraithCameraSubject(mk({ type: 'zombie' }), player)).toBe(false);
    for (const e of [mk(), mk({ libAlerted: false }), mk({ x: 5000 })]) {
      expect(wraithBattleActive([e], player)).toBe(wraithCameraSubject(e, player));
    }
  });
  it('指差し・召喚の間は等倍まで引く・叫びと普段は技の引きなし(叫びは被写体を円に広げる)', () => {
    expect(wraithWideZoom(mk({ wraithPointAt: 100 }))).toBe(1);
    expect(wraithWideZoom(mk({ wraithSummonAt: 100 }))).toBe(1);
    expect(wraithWideZoom(mk({ wraithScreamAt: 100 }))).toBeNull();
    expect(wraithWideZoom(mk())).toBeNull();
    expect(wraithWideZoom(mk({ type: 'zombie', wraithPointAt: 1 }))).toBeNull();
    expect(wraithScreamFraming(mk({ wraithScreamAt: 100 }))).toBe(true);
    expect(wraithScreamFraming(mk())).toBe(false);
  });
  it('叫びの溜め〜余韻の間、カメラの被写体は紫の円(体の中心・半径160)=遠い側も切らない・下端も測る', () => {
    const vp = { width: 405, height: 878 };
    const e = mk({ wraithScreamAt: 100 });
    const fr = bossFramingFor(e, pcx, pcy, vp);
    expect(fr.dxCenter).toBe(e.x + e.width / 2 - pcx);
    expect(fr.dyCenter).toBe(e.y + e.height / 2 - pcy);
    expect(fr.artHalfW).toBeGreaterThanOrEqual(WRAITH_SCREAM_RADIUS);
    expect(fr.artTopUp).toBeGreaterThanOrEqual(WRAITH_SCREAM_RADIUS);
    expect(fr.artBottomDown).toBe(WRAITH_SCREAM_RADIUS);
    expect(fr.fullHalfW).toBe(true);
    const plain = bossFramingFor(mk(), pcx, pcy, vp);
    expect(plain.fullHalfW).toBeUndefined();
    expect(plain.artBottomDown).toBeUndefined();
  });
});
