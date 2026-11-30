// ウリの炎輪/大薙ぎの炎を、ストアと angelBossTick を実際に回して確かめる(社長指示2026-11-30)。
//  - 後退→周回→硬直→中立の順に進む・周回で縁の帯に炎が並ぶ
//  - 予告の間は当たらない / 燃えている間は当たる / 消え始めたら当たらない
//  - 大薙ぎは体力50%超では炎を置かず、50%以下では判定の帯に沿って置く
import { describe, it, expect, beforeEach } from 'vitest';
import {
  runAngelBossTick, createAngelBossState, NOOP_ANGEL_SFX, requestAngelMovePlay, clearAngelPlayback, tickUriFlames,
} from './angelBossTick';
import { useGameStore } from '../store/gameStore';
import angelTickSrc from './angelBossTick.ts?raw';
import { spawnEnemyAt } from './enemyUtils';
import { URI_FIRE, makeUriFlame, uriFlameRingRadius } from './uriFireRing';
import type { Enemy, UriFlame } from '../types/game';
import { ANGEL_URI_TUNING } from './angelScript';

const setup = (opts: { hpFrac?: number; distance?: number } = {}) => {
  useGameStore.getState().resetGame('assault');
  const e = spawnEnemyAt('uri', 0, -(opts.distance ?? 120), 0);
  e.fromEvent = true; e.dormant = false; e.fixed = false;
  e.bossState = 'chase'; e.bossPhase = 1;
  e.bossNextActionAt = Number.MAX_SAFE_INTEGER;
  e.homeX = 0; e.homeY = 0;
  e.maxHealth = 100000; e.health = Math.round(100000 * (opts.hpFrac ?? 1));
  useGameStore.setState(s => ({
    enemies: [e], projectiles: [], pumpkinBlasts: [], bossFires: [], acrasielSpears: [], uriFlames: [],
    player: { ...s.player, x: -s.player.width / 2, y: -s.player.height / 2, health: 99999, maxHealth: 99999, invulnerable: false },
  }));
  const st = createAngelBossState();
  let gt = 0;
  const step = (ms = 1000 / 60): void => {
    gt += ms;
    useGameStore.setState({ gameTime: gt });
    runAngelBossTick(st, gt, ms / 1000, 1, NOOP_ANGEL_SFX, () => {});
    tickUriFlames(gt, () => {}); // useGameLoop と同じ順(本体の tick の後に炎)
  };
  const uri = (): Enemy => useGameStore.getState().enemies[0];
  return { step, uri, now: () => gt };
};

/** プレイヤーを(x,y)へ置き、被弾無敵を外して体力を戻す。 */
const putPlayer = (x: number, y: number): void => {
  useGameStore.setState(s => ({
    player: { ...s.player, x: x - s.player.width / 2, y: y - s.player.height / 2, invulnerable: false, health: 99999 },
  }));
};
const health = (): number => useGameStore.getState().player.health;

describe('炎輪: 後退→周回→硬直→中立', () => {
  beforeEach(() => clearAngelPlayback());

  it('一番近い縁へ下がり、1周して、通った縁の帯に炎を並べる', () => {
    const g = setup();
    g.step();
    requestAngelMovePlay('ur-firering', { solo: false, loop: false });
    const order: string[] = [];
    let retreatEndR = 0;
    for (let i = 0; i < 400; i++) {
      g.step();
      const st = g.uri().bossState ?? '';
      if (order[order.length - 1] !== st) {
        if (st === 'firering-orbit') {
          const u = g.uri();
          retreatEndR = Math.hypot(u.x + u.width / 2, u.y + u.height / 2);
        }
        order.push(st);
      }
      if (st === 'chase' && order.includes('firering-recover')) break;
    }
    expect(order).toEqual(['firering-retreat', 'firering-orbit', 'firering-recover', 'chase']);
    const u = g.uri();
    const maxR = 300 - 20 - u.height / 2;
    expect(retreatEndR).toBeCloseTo(maxR, 0);
    const flames = useGameStore.getState().uriFlames;
    expect(flames.length).toBe(URI_FIRE.ringCount);
    expect(flames.filter(f => f.closer)).toHaveLength(1);
    expect(flames[flames.length - 1].closer).toBe(true);
    for (const f of flames) { expect(f.ownerId).toBe(u.id); expect(f.ringCx).toBe(0); expect(f.ringCy).toBe(0); }
    for (const f of flames) expect(Math.hypot(f.x, f.y)).toBeCloseTo(uriFlameRingRadius(), 3);
    // 周回の途中で置かれている(先頭→末尾の順)
    for (let i = 1; i < flames.length; i++) expect(flames[i].placedAt).toBeGreaterThan(flames[i - 1].placedAt);
    expect(u.uriFireRingReadyAt).toBeGreaterThan(0);
  });

  it('予告の間は当たらない・燃え上がったら当たる・消え始めたら当たらない', () => {
    const g = setup();
    g.step();
    // 炎を1つだけ、プレイヤーの足元へ置く(置かれた瞬間=今)
    const f0: UriFlame = makeUriFlame(0, 0, g.now(), 'ring', g.uri().id, 30);
    useGameStore.setState({ uriFlames: [f0] });
    // 予告の間
    const h0 = health();
    while (g.now() + 1000 / 60 < f0.igniteAt) { putPlayer(0, 0); g.step(); }
    expect(health()).toBe(h0);
    // 燃え上がった瞬間
    putPlayer(0, 0);
    g.step(f0.igniteAt - g.now());
    expect(g.now()).toBe(f0.igniteAt);
    expect(health()).toBeLessThan(h0);
    // 燃えている間(消える直前)
    g.step(f0.fadeAt - 1 - g.now());
    putPlayer(0, 0);
    const h1 = health();
    g.step(0.5);
    expect(health()).toBeLessThan(h1);
    // 消え始めた瞬間からは当たらない
    putPlayer(0, 0);
    const h2 = health();
    g.step(f0.fadeAt - g.now());
    expect(g.now()).toBe(f0.fadeAt);
    expect(health()).toBe(h2);
    putPlayer(0, 0);
    g.step(100);
    expect(health()).toBe(h2);
    // 消え切ったら配列から消える
    g.step(URI_FIRE.fadeMs);
    expect(useGameStore.getState().uriFlames).toHaveLength(0);
  });

  it('炎から離れていれば当たらない', () => {
    const g = setup();
    g.step();
    const f0 = makeUriFlame(0, 0, g.now() - URI_FIRE.telegraphMs - 10, 'ring', g.uri().id, 30);
    useGameStore.setState({ uriFlames: [f0] });
    putPlayer(0, 150);
    const h0 = health();
    g.step();
    expect(health()).toBe(h0);
  });
});

describe('大薙ぎの炎(体力50%以下)', () => {
  beforeEach(() => clearAngelPlayback());

  const runSweep = (hpFrac: number): Enemy => {
    const g = setup({ hpFrac });
    g.step();
    putPlayer(0, 400); // 斬撃にもカウンターにも関わらない所
    requestAngelMovePlay('ur-sweep', { solo: false, loop: false });
    for (let i = 0; i < 200; i++) {
      g.step();
      if (g.uri().bossState === 'sweep-recover') break;
    }
    expect(g.uri().bossState).toBe('sweep-recover');
    return g.uri();
  };

  it('50%超では置かれない', () => {
    runSweep(0.51);
    expect(useGameStore.getState().uriFlames).toHaveLength(0);
  });

  it('50%以下では判定の帯(内径の外)に沿って、始まり→終わりの順に置かれる', () => {
    const u = runSweep(0.5);
    const flames = useGameStore.getState().uriFlames;
    expect(flames.length).toBeGreaterThanOrEqual(2);
    const fx = u.aiFromX!, fy = u.aiFromY!, tx = u.aiTargetX!, ty = u.aiTargetY!;
    const len = Math.hypot(tx - fx, ty - fy);
    for (const f of flames) {
      // 帯の線分の上
      const t = ((f.x - fx) * (tx - fx) + (f.y - fy) * (ty - fy)) / (len * len);
      expect(t).toBeGreaterThanOrEqual(-1e-6); expect(t).toBeLessThanOrEqual(1 + 1e-6);
      const px = fx + (tx - fx) * t, py = fy + (ty - fy) * t;
      expect(Math.hypot(f.x - px, f.y - py)).toBeLessThan(1e-6);
      expect(f.src).toBe('sweep');
    }
    expect(flames[0].x).toBeCloseTo(fx, 6); expect(flames[0].y).toBeCloseTo(fy, 6);
    expect(flames[flames.length - 1].x).toBeCloseTo(tx, 6);
    for (let i = 1; i < flames.length; i++) expect(flames[i].placedAt).toBeGreaterThanOrEqual(flames[i - 1].placedAt);
    // 斬撃が当たる瞬間(=active の始まり)から置かれ、active の間に置き終わる
    const activeStart = flames[0].placedAt;
    expect(flames[flames.length - 1].placedAt - activeStart).toBe(ANGEL_URI_TUNING.sweep.active);
  });
});

describe('炎は本体の tick と独立', () => {
  beforeEach(() => clearAngelPlayback());

  it('ウリが倒れて(居なくなって)も、炎は予定どおり燃えて当たり、順に消える', () => {
    const g = setup();
    g.step();
    const f0 = makeUriFlame(0, 0, g.now(), 'ring', g.uri().id, 30);
    useGameStore.setState({ uriFlames: [f0], enemies: [] }); // 本体は居ない
    const h0 = health();
    putPlayer(0, 0);
    g.step(f0.igniteAt - g.now());
    expect(health()).toBeLessThan(h0);
    g.step(f0.fadeAt - g.now());
    expect(useGameStore.getState().uriFlames).toHaveLength(1); // まだ消えかけ(配列に残る)
    g.step(f0.goneAt - g.now());
    expect(useGameStore.getState().uriFlames).toHaveLength(0);
  });

  it('ウリが固まっている(完全気絶)間も、燃えている炎は当たる', () => {
    const g = setup();
    g.step();
    useGameStore.setState(s => ({ enemies: s.enemies.map(e => ({ ...e, bossFullStunUntil: 1e12 })) }));
    const f0 = makeUriFlame(0, 0, g.now() - URI_FIRE.telegraphMs - 5, 'ring', g.uri().id, 30);
    useGameStore.setState({ uriFlames: [f0] });
    putPlayer(0, 0);
    const h0 = health();
    g.step();
    expect(health()).toBeLessThan(h0);
  });

  it('輪を閉じる炎が燃え上がった瞬間、輪の中心にリングが1つ出る(判定なし)', () => {
    const g = setup();
    g.step();
    const f0 = makeUriFlame(250, 0, g.now(), 'ring', g.uri().id, 30, { ringCx: 0, ringCy: 0, closer: true });
    useGameStore.setState({ uriFlames: [f0], effects: [] });
    putPlayer(0, -200);
    g.step(f0.igniteAt - g.now());
    const rings = useGameStore.getState().effects.filter(e => e.kind === 'ring');
    expect(rings.length).toBeGreaterThanOrEqual(1);
  });
});

describe('炎輪の硬直はウリのほかの硬直と同じ扱い(区分の仕様)', () => {
  beforeEach(() => clearAngelPlayback());

  /** 硬直の州に置き、体を重ねてカウンターの窓を開けた1フレーム後の州。 */
  const afterCounterIn = (state: 'firering-recover' | 'sweep-recover' | 'thrust-recover'): string => {
    const g = setup();
    g.step();
    const u = g.uri();
    useGameStore.setState(s => ({
      enemies: s.enemies.map(e => ({ ...e, bossState: state, bossStateUntil: g.now() + 5000 })),
      player: {
        ...s.player, x: u.x + u.width / 2 - s.player.width / 2, y: u.y + u.height / 2 - s.player.height / 2,
        counterWindowEnd: Date.now() + 5000,
      },
    }));
    g.step();
    return g.uri().bossState ?? '';
  };

  it('体を重ねてカウンターの窓が開いている時、炎輪の硬直はほかの硬直と同じ結果になる', () => {
    const fr = afterCounterIn('firering-recover');
    const sw = afterCounterIn('sweep-recover');
    const th = afterCounterIn('thrust-recover');
    // 硬直のまま残る(=州名は各技の硬直)か、カウンターで中立へ戻るか、の結果が3つで揃う
    const norm = (st: string): string => (st.endsWith('-recover') ? 'recover' : st);
    expect(norm(fr)).toBe(norm(sw));
    expect(norm(fr)).toBe(norm(th));
  });

  it('硬直の分岐はほかの硬直と同じ形(bodyOverlapNow → uriCounterHit)で書かれている', () => {
    const i = angelTickSrc.indexOf("} else if (st === 'firering-recover') {");
    expect(i).toBeGreaterThan(0);
    const body = angelTickSrc.slice(i, i + 600);
    expect(body).toContain('bodyOverlapNow(uri)');
    expect(body).toContain('uriCounterHit(ucx, ucy)');
  });
});
