// 武器の技の狙いと届く距離の網(社長報告2026-12-05「技がぜんぜん当たらない。敵をオートターゲティングしてない？」
// 「技は距離が短過ぎたり、敵にオートターゲットされてなかったりするのがある。ステイゴールドとか敵に向かって行かない」)。
// 原則: 画面に見えている一番近い敵を狙い、その敵まで届く。画面の外の敵は狙わない(見えている敵が居なければ向いている方へ)。
// 敵: 雑魚(zombie)・強個体(pumpkin)・ボス(hunter)を、主人公から 120px / 250px / 画面の端(見えている)/ 画面の外 に置く。
// 当たりは store の口で測る: 弾=通常の弾と同じ当たりの検出(checkProjectileEnemyCollisions・ダメージの適用は useGameLoop)/
// 範囲・踏み込み・床=体力が減る。凝視・ブラックホール・隕石落とし=狙った所(照射の向き・留まる所・落ちる所)が敵の所か。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from '../store/gameStore';
import { createWeapon } from './weaponUtils';
import { spawnEnemyAt } from './enemyUtils';
import { checkProjectileEnemyCollisions } from './collisionUtils';
import { gunTechPressDown, gunTechReleaseUp, tickGunTech, resetGunTechRun, getGunTechView, setGunTechBlackHoleFn, gunTechAimCandidates, consumeGunTechGazeStart } from './gunTechRun';
import { WT_SLASH_STEP_PX, gunTechSlashSeekPx } from './weaponTechniques';
import { MELEE_RADIUS } from '../store/gameStore';
import { WT_SLASH_REACH_MULT, type WeaponTechniqueKey } from '../data/weaponTechniques';
import type { Player, Enemy, EnemyType } from '../types/game';

let now = 4_000_000;
type Kind = 'mob' | 'strong' | 'boss';
const TYPE_OF: Record<Kind, EnemyType> = { mob: 'zombie', strong: 'pumpkin', boss: 'hunter' };

const setup = (gunKey: string, tech: WeaponTechniqueKey, kind: Kind, dx: number, dy: number, mag = 6): { p: Player; e: Enemy } => {
  useGameStore.getState().resetGame('warrior');
  const base = useGameStore.getState().player;
  const gun = { ...createWeapon(gunKey), magazine: mag };
  const melee = base.weapons.filter(w => w.isMelee);
  const p: Player = { ...base, weapons: [gun, ...melee], activeWeaponId: gun.id, weaponTechniques: { [gunKey]: tech }, gunTechReadyAt: {}, lastDirection: { x: -1, y: 0 } };
  const pc = { x: p.x + p.width / 2, y: p.y + p.height / 2 };
  const e0 = spawnEnemyAt(TYPE_OF[kind], 0, 0, 0);
  const e: Enemy = { ...e0, id: 'tgt', x: pc.x + dx - e0.width / 2, y: pc.y + dy - e0.height / 2, health: 50_000, maxHealth: 50_000, speed: 0, chaffMove: undefined };
  const gb = useGameStore.getState().gameBounds;
  useGameStore.setState({
    player: p, enemies: [e], projectiles: [], swipeDirection: null, gameTime: 10_000, groundFires: [], signalStrikes: [],
    camera: { x: pc.x - gb.width / 2, y: pc.y - gb.height / 2 }, viewZoom: 1,
  });
  return { p, e };
};
const release = (): void => { gunTechPressDown(null); now += 700; expect(gunTechReleaseUp().kind).toBe('tech'); };
const tgt = (): Enemy => useGameStore.getState().enemies.find(x => x.id === 'tgt')!;
/** 60fps で回す(弾・床・踏み込み・宙)。返り=技の弾が的に触れた回数。 */
const run = (frames: number): number => {
  let hits = 0;
  for (let i = 0; i < frames; i++) {
    now += 16;
    useGameStore.setState(s => ({ gameTime: s.gameTime + 16 }));
    const st0 = useGameStore.getState();
    tickGunTech(st0.gameTime, false);
    st0.movePlayer(st0.inputState, 0.016);
    useGameStore.getState().updateProjectiles(0.016);
    useGameStore.getState().tickGroundFires();
    useGameStore.getState().tickBurningEnemies();
    // 的は動かさない(距離の検品)。
    const st = useGameStore.getState();
    for (const c of checkProjectileEnemyCollisions(st.projectiles, st.enemies)) if (c.projectileId.startsWith('proj-tech-') && c.enemyId === 'tgt' && c.damage > 0) hits++;
  }
  return hits;
};

beforeEach(() => { now = 4_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now); resetGunTechRun(); });
afterEach(() => { vi.restoreAllMocks(); });

const KINDS: Kind[] = ['mob', 'strong', 'boss'];
/** 画面の端(見えている): 横の端から 30px 内側。画面の外: 横の端から 80px 外。 */
const edgeDx = (): number => useGameStore.getState().gameBounds.width / 2 - 30;
const outDx = (): number => useGameStore.getState().gameBounds.width / 2 + 80;

describe('狙いの門: 画面に見えている敵だけ', () => {
  it('画面の中の敵は候補・画面の外の敵は候補に入らない', () => {
    setup('handgun-t1-crossbow', 'headshot', 'mob', 120, 0);
    expect(gunTechAimCandidates(useGameStore.getState().enemies).length).toBe(1);
    setup('handgun-t1-crossbow', 'headshot', 'mob', outDx(), 0);
    expect(gunTechAimCandidates(useGameStore.getState().enemies).length).toBe(0);
  });
  it('画面の外の敵しか居ない時、弾は向いている方へ(画面の外の敵へは撃たない)', () => {
    setup('handgun-t1-crossbow', 'headshot', 'mob', outDx(), 0);
    release();
    const q = useGameStore.getState().projectiles.find(x => x.id.startsWith('proj-tech-'))!;
    expect(q.direction.x).toBeLessThan(-0.9); // 向いている方(左)
  });
});

describe('弾の技: 見えている敵に当たる(120 / 250 / 画面の端 × 雑魚・強個体・ボス)', () => {
  const techs: [string, WeaponTechniqueKey][] = [
    ['handgun-t1-crossbow', 'headshot'], ['rifle-t2', 'finishing-shot'],
    ['handgun-t2', 'full-burst'], ['handgun-t1', 'step-shot'],
  ];
  for (const [gunKey, tech] of techs) for (const kind of KINDS) {
    it(`${tech}(${gunKey}) × ${kind}`, () => {
      for (const dx of [120, 250, edgeDx()]) {
        setup(gunKey, tech, kind, dx, -30);
        release();
        expect(run(90), `${dx}px`).toBeGreaterThan(0);
        resetGunTechRun();
      }
    });
  }
  it('ステップ撃ち: 2発とも的に当たる', () => {
    setup('handgun-t1', 'step-shot', 'mob', 200, 0);
    release();
    let hit0 = 0, hit1 = 0;
    for (let i = 0; i < 90; i++) {
      now += 16; useGameStore.setState(s => ({ gameTime: s.gameTime + 16 }));
      const st0 = useGameStore.getState();
      tickGunTech(st0.gameTime, false); st0.movePlayer(st0.inputState, 0.016); useGameStore.getState().updateProjectiles(0.016);
      const st = useGameStore.getState();
      for (const c of checkProjectileEnemyCollisions(st.projectiles, st.enemies)) {
        if (c.enemyId !== 'tgt') continue;
        if (c.projectileId.includes('-st0-')) hit0++;
        if (c.projectileId.includes('-st1-')) hit1++;
      }
    }
    expect(hit0).toBeGreaterThan(0);
    expect(hit1).toBeGreaterThan(0);
  });
});

describe('衝撃弾: 見えている一番近い敵の足元へ放物線で投げ、着弾した所で範囲の当たりを1回', () => {
  type BlastCall = { x: number; y: number; r: number; lift: boolean; chip?: string };
  const spyBlast = (): BlastCall[] => {
    const calls: BlastCall[] = [];
    const orig = useGameStore.getState().gunTechBlast;
    useGameStore.setState({ gunTechBlast: ((x, y, r, d, k, o) => { calls.push({ x, y, r, lift: o.lift, chip: o.chipKey }); return orig(x, y, r, d, k, o); }) as typeof orig });
    return calls;
  };
  for (const kind of KINDS) {
    it(`${kind}: 着弾点=敵の足元・当たり1回(半径90・浮かせる指定)・${kind === 'mob' ? '雑魚は浮く' : '浮かない・体勢5%'}`, () => {
      const { e } = setup('handgun-t3', 'impact-shot', kind, 200, -40);
      const calls = spyBlast();
      const chips: number[] = [];
      const origDmg = useGameStore.getState().damageEnemy;
      useGameStore.setState({ damageEnemy: ((...a: Parameters<typeof origDmg>) => { const o = a[12] as { chip?: { pct: number } } | undefined; if (a[0] === 'tgt') chips.push(o?.chip?.pct ?? 0); return origDmg(...a); }) as typeof origDmg });
      const before = useGameStore.getState().projectiles.length;
      release();
      expect(useGameStore.getState().projectiles.length).toBe(before); // 弾は撃ち出さない
      const lob = getGunTechView().lobs[0];
      expect(lob.tech).toBe('impact-shot');
      expect(lob.tx).toBeCloseTo(e.x + e.width / 2, 0);
      expect(lob.ty).toBeCloseTo(e.y + e.height, 0); // 足元
      run(20); // 着弾(520ms)の手前
      expect(calls.length).toBe(0);
      expect(tgt().health).toBe(50_000);
      run(30);
      expect(calls.length).toBe(1);
      expect(calls[0].r).toBe(90);
      expect(calls[0].lift).toBe(true);
      expect(calls[0].x).toBeCloseTo(lob.tx, 0);
      expect(calls[0].y).toBeCloseTo(lob.ty, 0);
      expect(tgt().health).toBeLessThan(50_000);
      expect(getGunTechView().lobs.length).toBe(0);
      if (kind === 'mob') {
        expect(tgt().brLiftUntil ?? 0).toBeGreaterThan(now - 30 * 16); // 浮いた
        expect(chips).toEqual([0]);
      } else {
        expect(tgt().brLiftUntil ?? 0).toBe(0); // 浮かない
        expect(chips).toEqual([5]); // 体勢 5%(gun-tech-blast の行)
      }
    });
  }
  it('見えている敵が居なければ前方へ', () => {
    setup('handgun-t3', 'impact-shot', 'mob', outDx(), 0);
    release();
    const lob = getGunTechView().lobs[0];
    expect(lob.tx).toBeLessThan(lob.sx - 20); // 向いている方(左)
  });
});

describe('範囲・床・踏み込み・宙の技: 見えている敵の体力が減る', () => {
  const cases: [string, WeaponTechniqueKey, number[]][] = [
    ['shotgun-t3-flamer', 'incendiary', [120, 250]],
    ['shotgun-t2-suppress', 'frost-shot', [120, 250]],
    ['handgun-t3', 'impact-shot', [120, 250]],
    ['shotgun-t2-coil', 'meteor', [120, 250]],
    ['handgun-t2-dualrange', 'stay-gold', [120, 250]],
    ['handgun-t1-derringer', 'charge-slash', [120]],
  ];
  for (const [gunKey, tech, dists] of cases) for (const kind of KINDS) {
    it(`${tech}(${gunKey}) × ${kind}`, () => {
      for (const dx of dists) {
        setup(gunKey, tech, kind, dx, -20);
        release();
        run(tech === 'incendiary' ? 150 : 110);
        expect(tgt().health, `${dx}px`).toBeLessThan(50_000);
        resetGunTechRun();
      }
    });
  }
  it('STAY GOLD: 敵の体で止まらず上を越えて向こう側へ着く(ボス・真下 250px)', () => {
    const { e } = setup('handgun-t2-dualrange', 'stay-gold', 'boss', 0, 250);
    release();
    run(60);
    const q = useGameStore.getState().player;
    expect(q.y + q.height / 2).toBeGreaterThan(e.y + e.height / 2 + 20);
    expect(tgt().health).toBeLessThan(50_000);
  });
  it('地面撃ち: 自分中心の範囲(半径の中の敵だけ)・120px の雑魚に当たる', () => {
    setup('shotgun-t1', 'ground-shot', 'mob', 100, 20);
    release();
    expect(tgt().health).toBeLessThan(50_000);
  });
  it('溜め斬り: 踏み込み+刃の届く距離の敵へ向かって踏み込み、着いた瞬間に斬る(押した瞬間には当たらない)', () => {
    const reach = MELEE_RADIUS * WT_SLASH_REACH_MULT;
    expect(gunTechSlashSeekPx(reach)).toBeGreaterThan(WT_SLASH_STEP_PX);
    const { p } = setup('handgun-t1-derringer', 'charge-slash', 'mob', 170, 0);
    release();
    expect(tgt().health).toBe(50_000); // まだ踏み込みの途中
    expect(useGameStore.getState().player.lungeVx ?? 0).toBeGreaterThan(0); // 敵の方(右)へ(向いていたのは左)
    run(30);
    expect(tgt().health).toBeLessThan(50_000);
    expect(useGameStore.getState().player.x).toBeGreaterThan(p.x + 60);
  });
  it('溜め斬り: 届かない遠さ(250px)の敵には踏み込まない=向いている方へ空振り', () => {
    setup('handgun-t1-derringer', 'charge-slash', 'mob', 250, 0);
    release();
    expect(useGameStore.getState().player.lungeVx ?? 0).toBeLessThan(0);
    run(30);
    expect(tgt().health).toBe(50_000);
  });
});

describe('狙った所が敵の所(凝視・ブラックホール・隕石落とし)', () => {
  it('凝視: 照射の向きが見えている敵の方', () => {
    for (const dx of [120, 250]) {
      setup('rifle-t3-eyelaser', 'gaze', 'mob', dx, -40);
      release();
      const g = useGameStore.getState().player.weapons.find(w => !w.isMelee)!;
      expect(g.eyeLaserTargetId).toBe('tgt');
      resetGunTechRun();
    }
  });
  it('凝視: アイレーザーが自分で溜めている(charging)最中でも技を溜められる・溜めの光が出たら自分の溜めは取り消す', () => {
    setup('rifle-t3-eyelaser', 'gaze', 'mob', 120, 0);
    const setPhase = (ph: 'charging' | 'firing') => useGameStore.setState(s => ({ player: { ...s.player, weapons: s.player.weapons.map(w => (w.isMelee ? w : { ...w, eyeLaserPhase: ph, eyeLaserPhaseAt: s.gameTime })) } }));
    setPhase('charging');
    gunTechPressDown(null);
    now += 200; tickGunTech(useGameStore.getState().gameTime, false);
    expect(useGameStore.getState().player.weapons.find(w => !w.isMelee)!.eyeLaserPhase).toBeUndefined();
    now += 500;
    expect(gunTechReleaseUp().kind).toBe('tech');
  });
  it('凝視: 照射の途中(firing)でも溜められ、溜めの間も照射は続き、離すとその照射が途切れずに凝視へ切り替わる', () => {
    setup('rifle-t3-eyelaser', 'gaze', 'mob', 120, 0);
    const gt0 = useGameStore.getState().gameTime - 1000; // 照射の1秒目
    const pc = (() => { const p = useGameStore.getState().player; return { x: p.x + p.width / 2, y: p.y + p.height / 2 }; })();
    const beam0 = { ax: pc.x, ay: pc.y, bx: pc.x + 300, by: pc.y - 30 }; // 今の射線(敵から少しずれている)
    useGameStore.setState(s => ({
      player: { ...s.player, weapons: s.player.weapons.map(w => (w.isMelee ? w : { ...w, magazine: 5, eyeLaserPhase: 'firing' as const, eyeLaserPhaseAt: gt0, eyeLaserTargetId: 'tgt', eyeLaserPulseDamage: 10 })) },
      eyeLaserBeam: beam0,
    }));
    const g = (): ReturnType<typeof useGameStore.getState>['player']['weapons'][number] => useGameStore.getState().player.weapons.find(w => !w.isMelee)!;
    gunTechPressDown(null);
    expect(getGunTechView().charge).not.toBeNull(); // 照射の途中でも溜めに入る
    // 溜めの間(0.5秒超)も照射は止めない
    for (let i = 0; i < 40; i++) {
      now += 16; useGameStore.setState(s => ({ gameTime: s.gameTime + 16 }));
      tickGunTech(useGameStore.getState().gameTime, false);
      expect(g().eyeLaserPhase).toBe('firing');
      expect(g().eyeLaserEndedAt).toBeUndefined();
    }
    const gtRel = useGameStore.getState().gameTime;
    expect(gunTechReleaseUp().kind).toBe('tech');
    const after = g();
    expect(after.eyeLaserPhase).toBe('firing'); // 途切れない(終わりの印も付かない)
    expect(after.eyeLaserEndedAt).toBeUndefined();
    expect(after.eyeLaserGaze).toBe(true);
    expect(after.eyeLaserPhaseAt).toBe(gtRel); // 凝視の照射は頭から
    expect(after.eyeLaserGazeSwitchAt).toBe(gtRel); // 描画は出し直さず太らせる
    expect(after.eyeLaserTargetId).toBe('tgt');
    const gs = consumeGunTechGazeStart()!;
    expect(gs.continued).toBe(true);
    expect(gs.angle).toBeCloseTo(Math.atan2(-30, 300), 5); // 今の射線の向きから続ける(敵の方へ跳ばない)
  });
  it('凝視: 照射していない時に出した凝視は切り替えの印を持たない(今まで通り出だしから)', () => {
    setup('rifle-t3-eyelaser', 'gaze', 'mob', 120, 0);
    release();
    const g = useGameStore.getState().player.weapons.find(w => !w.isMelee)!;
    expect(g.eyeLaserGazeSwitchAt).toBeUndefined();
    expect(consumeGunTechGazeStart()!.continued).toBe(false);
  });
  it('ブラックホール: 見えている敵の所まで出て留まる(近い時は 120px)', () => {
    const calls: { dirX: number; travel: number }[] = [];
    setGunTechBlackHoleFn((_gt, _sx, _sy, dirX, _dirY, hold) => { calls.push({ dirX, travel: hold.travelPx }); return true; });
    setup('glauncher-t2-blob', 'black-hole', 'mob', 260, 0);
    release();
    expect(calls[0].dirX).toBeGreaterThan(0.9);
    expect(calls[0].travel).toBeGreaterThan(150);
  });
  it('隕石落とし: 落ちる所は見えている一番近い敵の所', () => {
    const { e } = setup('glauncher-t3-signal', 'meteor-drop', 'mob', 250, -60);
    release();
    const s = useGameStore.getState().signalStrikes[0];
    expect(Math.hypot(s.x - (e.x + e.width / 2), s.y - (e.y + e.height / 2))).toBeLessThan(2);
  });
  it('流星: 輪の半径は見えている敵までの距離・1発目はその敵の上', () => {
    const { p, e } = setup('shotgun-t2-coil', 'meteor', 'mob', 290, 0);
    release();
    const stars = getGunTechView().stars;
    const foot = { x: p.x + p.width / 2, y: p.y + p.height - 4 };
    const ec = { x: e.x + e.width / 2, y: e.y + e.height / 2 };
    const best = Math.min(...stars.map(t => Math.hypot(t.x - ec.x, t.y - ec.y)));
    expect(best).toBeLessThan(5);
    expect(Math.hypot(stars[0].x - foot.x, stars[0].y - foot.y)).toBeGreaterThan(250);
  });
});
