// ウリの炎の床(炎輪 / HP50%以下の大薙ぎ)の純関数。社長指示2026-11-30。
import { describe, it, expect } from 'vitest';
import {
  URI_FIRE, URI_FIRERING_WEIGHTS, uriRetreatTarget, uriRetreatEase, uriOrbitProgress, uriOrbitProgressInverse,
  uriOrbitPosition, planUriRingFlames, planUriSweepFlames, takeDueUriFlames, mergeUriFlames, makeUriFlame,
  uriFlameHot, uriFlameStage, uriFlameRingRadius, uriFlameSpacing, uriFireRingReady, uriSweepFlamesEnabled,
  isUriFireRingNoContactState, uriFlameR, fitUriFlamesToArena, uriRingFlamesBurning, uriFlameFadeShape, uriFlameLook,
  uriOrbitMotion, URI_FLAME_FADE_JITTER,
} from './uriFireRing';
import { enemyDealsContactToAllies } from './escortHit';
import { spawnEnemyAt } from './enemyUtils';
import { pickUriMove, uriMoveWeight, URI_MOVE_WEIGHTS } from './uriScript';
import { counterMoveKeyOf } from './postureChip';

describe('後退先=一番近い縁', () => {
  it('中心から今の位置の向きに半径ぶん', () => {
    const t = uriRetreatTarget(100, 200, 100 + 30, 200 - 40, 250, 100, 200);
    expect(Math.hypot(t.x - 100, t.y - 200)).toBeCloseTo(250, 6);
    // 向きは (30,-40) と同じ
    expect((t.x - 100) / 250).toBeCloseTo(0.6, 6);
    expect((t.y - 200) / 250).toBeCloseTo(-0.8, 6);
    // ほかの縁の点より近い
    for (let a = 0; a < 2 * Math.PI; a += 0.1) {
      const ox = 100 + Math.cos(a) * 250, oy = 200 + Math.sin(a) * 250;
      expect(Math.hypot(t.x - 130, t.y - 160)).toBeLessThanOrEqual(Math.hypot(ox - 130, oy - 160) + 1e-6);
    }
  });
  it('中心ちょうどに居る時はプレイヤーと反対へ下がる', () => {
    const t = uriRetreatTarget(0, 0, 0, 0, 200, 0, 50); // プレイヤーは下(+y)
    expect(t.y).toBeCloseTo(-200, 6);
  });
  it('後退は加減速つき(始まりと終わりの速さが小さい)', () => {
    expect(uriRetreatEase(0)).toBe(0);
    expect(uriRetreatEase(1)).toBe(1);
    expect(uriRetreatEase(0.05) - uriRetreatEase(0)).toBeLessThan(uriRetreatEase(0.55) - uriRetreatEase(0.5));
    expect(uriRetreatEase(1) - uriRetreatEase(0.95)).toBeLessThan(uriRetreatEase(0.55) - uriRetreatEase(0.5));
  });
});

describe('周回の道', () => {
  it('進みは0→1で単調・走り始めは加速し、終わりは減速して止まる', () => {
    expect(uriOrbitProgress(0)).toBe(0);
    expect(uriOrbitProgress(1)).toBeCloseTo(1, 9);
    let prev = -1;
    for (let u = 0; u <= 1.0001; u += 0.01) { const s = uriOrbitProgress(u); expect(s).toBeGreaterThanOrEqual(prev); prev = s; }
    const v = (u: number): number => (uriOrbitProgress(u + 0.005) - uriOrbitProgress(u)) / 0.005;
    expect(v(0)).toBeLessThan(v(0.5) * 0.2);
    expect(v(0.995)).toBeLessThan(v(0.5) * 0.2);
    expect(v(0.1)).toBeGreaterThan(v(0.02)); // 加速中
    expect(v(0.9)).toBeLessThan(v(0.75));    // 減速中
  });
  it('逆関数が往復で一致する', () => {
    for (let s = 0; s <= 1; s += 0.05) expect(uriOrbitProgress(uriOrbitProgressInverse(s))).toBeCloseTo(s, 6);
  });
  it('位置は常に縁の上・1周で始点へ戻る・向きで回る方向が変わる', () => {
    for (const dir of [1, -1] as const) {
      for (let u = 0; u <= 1; u += 0.1) {
        const p = uriOrbitPosition(10, 20, 260, 0.3, dir, u);
        expect(Math.hypot(p.x - 10, p.y - 20)).toBeCloseTo(260, 6);
      }
      const end = uriOrbitPosition(10, 20, 260, 0.3, dir, 1);
      const start = uriOrbitPosition(10, 20, 260, 0.3, dir, 0);
      expect(end.x).toBeCloseTo(start.x, 6); expect(end.y).toBeCloseTo(start.y, 6);
    }
    const cw = uriOrbitPosition(0, 0, 100, 0, 1, 0.1), ccw = uriOrbitPosition(0, 0, 100, 0, -1, 0.1);
    expect(Math.sign(cw.y)).toBe(-Math.sign(ccw.y));
  });
});

describe('炎の配置', () => {
  it('炎輪: 帯の中心の円に28個、ウリがその角度を通る時刻順に置く', () => {
    const plan = planUriRingFlames(0, 0, 0.5, 1);
    expect(plan.length).toBe(URI_FIRE.ringCount);
    expect(plan.length).toBeGreaterThanOrEqual(24); expect(plan.length).toBeLessThanOrEqual(32);
    for (const p of plan) expect(Math.hypot(p.x, p.y)).toBeCloseTo(uriFlameRingRadius(), 6);
    // 帯=縁から内側へ70px: 炎の円がちょうど帯を埋める
    expect(uriFlameRingRadius() + uriFlameR()).toBe(URI_FIRE.arenaR);
    expect(uriFlameRingRadius() - uriFlameR()).toBe(URI_FIRE.arenaR - URI_FIRE.bandPx);
    // 置く時刻は単調増加・周回の中に収まる
    for (let i = 1; i < plan.length; i++) expect(plan[i].dt).toBeGreaterThan(plan[i - 1].dt);
    expect(plan[0].dt).toBe(0);
    expect(plan[plan.length - 1].dt).toBeLessThan(URI_FIRE.orbitMs);
    // k番目の炎は、ウリがその角度に居る時刻に置かれる
    for (const k of [3, 14, 25]) {
      const u = plan[k].dt / URI_FIRE.orbitMs;
      const pos = uriOrbitPosition(0, 0, 1, 0.5, 1, u);
      const ang = Math.atan2(pos.y, pos.x), fang = Math.atan2(plan[k].y, plan[k].x);
      expect(Math.abs(Math.atan2(Math.sin(ang - fang), Math.cos(ang - fang)))).toBeLessThan(0.01);
    }
    // 隣どうしは途切れない(間隔 < 炎の直径)
    expect(uriFlameSpacing()).toBeLessThan(uriFlameR() * 2);
  });
  it('大薙ぎ: 判定の帯の始まり→終わりへ順に、炎輪の密度で並ぶ(数は長さに比例)', () => {
    const plan = planUriSweepFlames(0, 0, 220, 0, 130);
    expect(plan[0]).toMatchObject({ x: 0, y: 0, dt: 0 });
    expect(plan[plan.length - 1]).toMatchObject({ x: 220, y: 0, dt: 130 });
    for (let i = 1; i < plan.length; i++) { expect(plan[i].x).toBeGreaterThan(plan[i - 1].x); expect(plan[i].dt).toBeGreaterThanOrEqual(plan[i - 1].dt); }
    const gap = plan[1].x - plan[0].x;
    expect(Math.abs(gap - uriFlameSpacing())).toBeLessThan(uriFlameSpacing() * 0.25);
    expect(planUriSweepFlames(0, 0, 440, 0, 130).length).toBeGreaterThan(plan.length);
  });
  it('置く時刻の来た分だけ炎になる(placedAt=始まり+dt)', () => {
    const plan = planUriSweepFlames(0, 0, 220, 0, 130);
    const r = takeDueUriFlames(plan, 1000, 1000 + 65);
    expect(r.due.length + r.rest.length).toBe(plan.length);
    for (const f of r.due) expect(f.placedAt).toBeLessThanOrEqual(1065);
    expect(r.due.every(f => f.src === 'sweep')).toBe(true);
    expect(takeDueUriFlames(plan, 1000, 1130).rest.length).toBe(0);
  });
});

describe('炎の一生と消える順', () => {
  it('予告0.4秒→燃える5秒→消える。判定は燃えている間だけ', () => {
    const f = makeUriFlame(0, 0, 1000, 'ring');
    expect(f.igniteAt).toBe(1000 + URI_FIRE.telegraphMs);
    expect(f.fadeAt).toBe(f.igniteAt + URI_FIRE.burnMs);
    expect(uriFlameHot(f, f.igniteAt - 1)).toBe(false);
    expect(uriFlameHot(f, f.igniteAt)).toBe(true);
    expect(uriFlameHot(f, f.fadeAt - 1)).toBe(true);
    expect(uriFlameHot(f, f.fadeAt)).toBe(false); // 消え始めた瞬間に切れる
    expect(uriFlameStage(f, f.placedAt)).toBe('telegraph');
    expect(uriFlameStage(f, f.fadeAt)).toBe('fade');
    expect(uriFlameStage(f, f.goneAt)).toBe('gone');
  });
  it('置かれた順に消える(先頭から)', () => {
    const due = takeDueUriFlames(planUriRingFlames(0, 0, 0, -1), 0, URI_FIRE.orbitMs).due;
    for (let i = 1; i < due.length; i++) expect(due[i].fadeAt).toBeGreaterThan(due[i - 1].fadeAt);
  });
});

describe('重なりの間引き・総数の上限', () => {
  it('既にある炎から半径の半分以内には置かない(それより外なら置く)', () => {
    const a = makeUriFlame(0, 0, 0, 'ring');
    const near = makeUriFlame(uriFlameR() / 2 - 1, 0, 10, 'sweep');
    const far = makeUriFlame(uriFlameR() / 2 + 1, 0, 10, 'sweep');
    expect(mergeUriFlames([a], [near], 10).length).toBe(1);
    expect(mergeUriFlames([a], [far], 10).length).toBe(2);
  });
  it('燃えている炎が上限を超えたら、古い順に消え始める(判定が切れる)', () => {
    const many = Array.from({ length: URI_FIRE.maxLive + 5 }, (_, i) => makeUriFlame(i * 100, 0, i, 'sweep'));
    const now = 500;
    const out = mergeUriFlames([], many, now);
    const live = out.filter(f => now < f.fadeAt);
    expect(live.length).toBe(URI_FIRE.maxLive);
    const forced = out.filter(f => f.fadeAt === now).map(f => f.placedAt).sort((x, y) => x - y);
    expect(forced).toEqual([0, 1, 2, 3, 4]);
    for (const f of out.filter(o => o.fadeAt === now)) expect(uriFlameHot(f, now)).toBe(false);
  });
  it('総数(消えかけ込み)も上限を超えない・消え切った炎は捨てる', () => {
    let flames: ReturnType<typeof makeUriFlame>[] = [];
    for (let i = 0; i < 200; i++) flames = mergeUriFlames(flames, [makeUriFlame(i * 100, 0, i, 'sweep')], i);
    expect(flames.length).toBeLessThanOrEqual(URI_FIRE.maxTotal);
    const old = makeUriFlame(0, 0, 0, 'ring');
    expect(mergeUriFlames([old], [], old.goneAt).length).toBe(0);
  });
});

describe('抽選(炎輪)', () => {
  it('重み: 中・遠だけ・既存の技と同程度', () => {
    expect(URI_FIRERING_WEIGHTS.melee).toBe(0);
    expect(URI_FIRERING_WEIGHTS.near).toBe(0);
    for (const z of ['mid', 'far'] as const) {
      const others = (['sweep', 'downslash', 'thrust', 'bolt'] as const).map(m => URI_MOVE_WEIGHTS[m][z]);
      expect(URI_FIRERING_WEIGHTS[z]).toBeGreaterThanOrEqual(Math.min(...others));
      expect(URI_FIRERING_WEIGHTS[z]).toBeLessThanOrEqual(Math.max(...others));
    }
    expect(uriMoveWeight('firering', 450)).toBe(URI_FIRERING_WEIGHTS.mid);
  });
  it('ready でなければ選ばれない・ready なら中距離で選ばれうる', () => {
    let seen = false;
    for (let i = 0; i < 200; i++) {
      const r = (i + 0.5) / 200;
      expect(pickUriMove(450, () => r)).not.toBe('firering');
      if (pickUriMove(450, () => r, { fireRingReady: true }) === 'firering') seen = true;
    }
    expect(seen).toBe(true);
    for (let i = 0; i < 50; i++) expect(pickUriMove(60, () => i / 50, { fireRingReady: true })).not.toBe('firering');
  });
  it('CD16秒・炎輪の炎が残っている間は選べない(大薙ぎの炎は止めない)', () => {
    expect(URI_FIRE.cdMs).toBe(16000);
    expect(uriFireRingReady(undefined, undefined, 0)).toBe(true); // 体力100%から
    expect(uriFireRingReady(16000, [], 15999)).toBe(false);
    expect(uriFireRingReady(16000, [], 16000)).toBe(true);
    const ring = makeUriFlame(0, 0, 15000, 'ring');
    expect(uriFireRingReady(16000, [ring], 16000)).toBe(false);
    expect(uriFireRingReady(16000, [ring], ring.goneAt)).toBe(true);
    expect(uriFireRingReady(16000, [makeUriFlame(0, 0, 15000, 'sweep')], 16000)).toBe(true);
  });
});

describe('薙ぎ払いの炎の条件・体勢・接触', () => {
  it('体力が最大の50%以下の時だけ', () => {
    expect(uriSweepFlamesEnabled(0.51)).toBe(false);
    expect(uriSweepFlamesEnabled(0.5)).toBe(true);
    expect(uriSweepFlamesEnabled(0.2)).toBe(true);
  });
  it('炎輪の州はカウンターの台帳の技を返さない', () => {
    for (const st of ['firering-retreat', 'firering-orbit', 'firering-recover'] as const) {
      expect(counterMoveKeyOf({ type: 'uri', aiPhase: undefined, bossState: st }), st).toBeNull();
    }
  });
  it('後退と周回は本体の接触なし(硬直は通常どおり)', () => {
    expect(isUriFireRingNoContactState('uri', 'firering-retreat')).toBe(true);
    expect(isUriFireRingNoContactState('uri', 'firering-orbit')).toBe(true);
    expect(isUriFireRingNoContactState('uri', 'firering-recover')).toBe(false);
    expect(isUriFireRingNoContactState('miguel', 'firering-orbit')).toBe(false);
  });
});

describe('監査の直し(2026-11-30)', () => {
  it('上限で消す時、一度も燃えていない炎は予告ごと静かに消える(quiet・消える炎にしない)', () => {
    const now = 100;
    const many = Array.from({ length: URI_FIRE.maxLive + 2 }, (_, i) => makeUriFlame(i * 100, 0, i, 'sweep'));
    const out = mergeUriFlames([], many, now); // まだ誰も燃えていない(igniteAt=placedAt+400>100)
    const q = out.filter(f => f.quiet);
    expect(q).toHaveLength(2);
    for (const f of q) { expect(uriFlameStage(f, now)).toBe('quiet'); expect(f.goneAt - now).toBe(URI_FIRE.quietMs); expect(uriFlameHot(f, f.igniteAt)).toBe(false); }
  });
  it('炎はサークルの中→行ける帯の中へ寄せる。大薙ぎでサークルの外に出るものは置かない', () => {
    const lim = URI_FIRE.arenaR - uriFlameR();
    const ring = makeUriFlame(400, 0, 0, 'ring');
    const sweepOut = makeUriFlame(0, 290, 0, 'sweep');
    const sweepIn = makeUriFlame(0, 100, 0, 'sweep');
    const id = (x: number, y: number) => ({ x, y });
    const out = fitUriFlamesToArena([ring, sweepOut, sweepIn], 0, 0, id);
    expect(out).toHaveLength(2);
    expect(Math.hypot(out[0].x, out[0].y)).toBeCloseTo(lim, 6);
    expect(out[1]).toBe(sweepIn);
    // 行ける帯: 上限 y>=-100 へ寄せる
    const top = fitUriFlamesToArena([makeUriFlame(0, -lim, 0, 'ring')], 0, 0, (x, y, r) => ({ x, y: Math.max(-100 + r, y) }));
    expect(top[0].y).toBe(-100 + uriFlameR());
  });
  it('炎輪の炎が燃えている間(最後の炎が消え始めるまで)だけ引く', () => {
    const f = makeUriFlame(0, 0, 0, 'ring', 'u1');
    expect(uriRingFlamesBurning([f], 'u1', f.fadeAt - 1)).toBe(true);
    expect(uriRingFlamesBurning([f], 'u1', f.fadeAt)).toBe(false);
    expect(uriRingFlamesBurning([f], 'u2', 0)).toBe(false);
    expect(uriRingFlamesBurning([makeUriFlame(0, 0, 0, 'sweep', 'u1')], 'u1', 0)).toBe(false);
  });
  it('消え方: 前半は高さだけ下がり(αは1)、後半でαが0へ。尺は炎ごとに±15%で、配列から消える前に消え切る', () => {
    const f = makeUriFlame(0, 0, 0, 'ring');
    const at = (k: number, mul = 1) => uriFlameFadeShape(f, f.fadeAt + URI_FIRE.fadeMs * mul * k, mul);
    expect(at(0.3).alpha).toBe(1); expect(at(0.3).h).toBeLessThan(1);
    expect(at(0.6).h).toBeCloseTo(0.55, 6); expect(at(0.6).alpha).toBeCloseTo(1, 6);
    expect(at(0.8).alpha).toBeLessThan(1); expect(at(0.8).h).toBeCloseTo(0.55, 6);
    expect(at(1).done).toBe(true);
    expect(f.goneAt).toBeCloseTo(f.fadeAt + URI_FIRE.fadeMs * (1 + URI_FLAME_FADE_JITTER), 6);
    for (let sd = 0; sd < 1; sd += 0.05) {
      const l = uriFlameLook(sd);
      expect(l.h).toBeGreaterThanOrEqual(0.82); expect(l.h).toBeLessThanOrEqual(1.18);
      expect(l.w).toBeGreaterThanOrEqual(0.95); expect(l.w).toBeLessThanOrEqual(1.05);
      expect(l.period).toBeGreaterThanOrEqual(0.8); expect(l.period).toBeLessThanOrEqual(1.2);
      expect(l.fade).toBeGreaterThanOrEqual(1 - URI_FLAME_FADE_JITTER - 1e-9); expect(l.fade).toBeLessThanOrEqual(1 + URI_FLAME_FADE_JITTER + 1e-9);
    }
  });
  it('周回の進む向きは円の接線・止まり際は速さ0', () => {
    const m = uriOrbitMotion(0, 1, 0.5);
    expect(m.speedFrac).toBe(1);
    expect(Math.hypot(m.tx, m.ty)).toBeCloseTo(1, 6);
    expect(uriOrbitMotion(0, 1, 1).speedFrac).toBe(0);
    expect(uriOrbitMotion(0, 1, 0).speedFrac).toBe(0);
  });
  it('周回中は軍人にも本体の接触が無い', () => {
    const e = spawnEnemyAt('uri', 0, 0, 0);
    e.dormant = false; e.bossState = 'firering-orbit';
    expect(enemyDealsContactToAllies(e, 0)).toBe(false);
    expect(isUriFireRingNoContactState(e.type, e.bossState)).toBe(true); // 落としている理由が炎輪の州であること
  });
});
