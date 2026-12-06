import { describe, it, expect } from 'vitest';
import type { Weapon } from '../types/game';
import { gunIconCueEnabled, latestPlayerGunShot, gunIconPose, GUN_ICON_CUE_MS, gunIconOrient, GUN_ICON_MUZZLE_RAD, gunIconWidthOfPlayer } from './gunIconCue';
import { WEAPON_ICON_KEYS } from './weaponUtils';

const w = (o: Partial<Weapon>): Weapon => ({ id: 'w', key: 'handgun-t1', lastFired: 0, ...o } as Weapon);

describe('gunIconCueEnabled(出す条件)', () => {
  it('本編(指定なし・練習でない)では出さない', () => expect(gunIconCueEnabled(null, false)).toBe(false));
  it('練習の部屋なら出す', () => expect(gunIconCueEnabled(null, true)).toBe(true));
  it('?gunicon=1 なら本編でも出す', () => expect(gunIconCueEnabled('1', false)).toBe(true));
  it('?gunicon=0 なら練習でも出さない', () => expect(gunIconCueEnabled('0', true)).toBe(false));
});

describe('latestPlayerGunShot(いちばん新しく撃った銃)', () => {
  it('撃った記録が無ければ null', () => expect(latestPlayerGunShot([w({})])).toBeNull());
  it('近接は数えない', () => {
    expect(latestPlayerGunShot([w({ id: 'k', key: 'knife-t1', isMelee: true, lastFired: 500 })])).toBeNull();
  });
  it('全弾発射の持ち替え: 構えていない銃が新しく撃っていればそちら', () => {
    const r = latestPlayerGunShot([w({ id: 'a', key: 'handgun-t1', lastFired: 100 }), w({ id: 'b', key: 'shotgun-t1', lastFired: 200 })]);
    expect(r).toEqual({ weaponId: 'b', key: 'shotgun-t1', at: 200 });
  });
  it('手動撃ち(manualLastFired)も拾う', () => {
    const r = latestPlayerGunShot([w({ id: 'a', lastFired: 100, manualLastFired: 300 })]);
    expect(r?.at).toBe(300);
  });
});

describe('gunIconPose(動き)', () => {
  it('窓の外は描かない', () => {
    expect(gunIconPose(-1)).toBeNull();
    expect(gunIconPose(GUN_ICON_CUE_MS)).toBeNull();
    expect(gunIconPose(Number.NaN)).toBeNull();
  });
  it('前へ出てから反動で後ろへ跳ね、行き過ぎて前へ戻る(慣性)', () => {
    const samples = Array.from({ length: 150 }, (_, i) => gunIconPose(i)!.push);
    const maxFwdEarly = Math.max(...samples.slice(0, 20));
    const minBack = Math.min(...samples);
    const minIdx = samples.indexOf(minBack);
    expect(maxFwdEarly).toBeGreaterThan(0.4);
    expect(minBack).toBeLessThanOrEqual(-0.99);
    expect(Math.max(...samples.slice(minIdx))).toBeGreaterThan(0.05); // 0 を行き過ぎる
    expect(Math.abs(samples[149])).toBeLessThan(0.1); // 終わりには落ち着いている
    // 跳ねの途中で瞬間移動しない(1msあたりの変化が小さい)
    for (let i = 1; i < samples.length; i++) expect(Math.abs(samples[i] - samples[i - 1])).toBeLessThan(0.2);
  });
  it('濃さは出た直後に満ち、終わりへ向けて0へ抜ける', () => {
    expect(gunIconPose(20)!.alpha).toBe(1);
    expect(gunIconPose(149)!.alpha).toBeLessThan(0.05);
  });
  it('跳ね上がりは後ろへ下がっている間だけ', () => {
    expect(gunIconPose(5)!.rise).toBe(0);
    expect(gunIconPose(52)!.rise).toBeGreaterThan(0.9);
  });
});

describe('gunIconOrient(銃口を射撃の向きへ・逆さにしない)', () => {
  const muzzleAfter = (aim: number, m: number) => {
    const o = gunIconOrient(aim, m);
    const lm = o.flipY ? -m : m;
    const a = o.rotation + lm;
    return { o, dir: [Math.cos(a), Math.sin(a)] };
  };
  it('どの絵・どの向きでも銃口は射撃の向きを向き、絵の上は画面の下を向かない', () => {
    for (const m of [0, Math.PI, -0.9, 2.6, -Math.PI / 2, -2.5]) {
      for (let k = 0; k < 16; k++) {
        const aim = -Math.PI + (k / 16) * Math.PI * 2;
        const { o, dir } = muzzleAfter(aim, m);
        expect(dir[0]).toBeCloseTo(Math.cos(aim), 6);
        expect(dir[1]).toBeCloseTo(Math.sin(aim), 6);
        // 絵の上(0,-1)の画面での上向き成分。横寄りに描かれた絵を横寄りに撃つ時は逆さにならない
        // (真上向きに描かれた絵を下へ撃つ等、縦どうしはどちらに回しても逆さになるので問わない)。
        const up = o.flipY ? -Math.cos(o.rotation) : Math.cos(o.rotation);
        if (Math.abs(Math.cos(m)) >= 0.5 && Math.abs(Math.cos(aim)) >= 0.7) expect(up).toBeGreaterThan(-0.2); // 斜めの絵を逆の斜めへ撃つ時だけ横倒し(約95度)が最善
      }
    }
  });
  it('右向きの絵を左へ撃つ時は上下を返す(左右反転に見える)', () => {
    expect(gunIconOrient(Math.PI, 0).flipY).toBe(true);
    expect(gunIconOrient(0, 0).flipY).toBe(false);
  });
});

describe('GUN_ICON_MUZZLE_RAD(銃口の向きの台帳)', () => {
  it('近接以外の銃の絵は全部載っている', () => {
    const melee = new Set(['knife-t1', 'hatchet-t2', 'machete-t3', 'tactical-knife-t4', 'anti-mutant-knife-t5']);
    const missing = [...WEAPON_ICON_KEYS].filter(k => !melee.has(k) && GUN_ICON_MUZZLE_RAD[k] === undefined);
    expect(missing).toEqual([]);
  });
});

describe('gunIconWidthOfPlayer(持った時の長さ)', () => {
  it('拳銃 < ショットガン < 小銃・どれもプレイヤーの絵の幅より短い', () => {
    expect(gunIconWidthOfPlayer('handgun-t1')).toBeLessThan(gunIconWidthOfPlayer('shotgun-t1'));
    expect(gunIconWidthOfPlayer('shotgun-t1')).toBeLessThan(gunIconWidthOfPlayer('rifle-t1-bolt'));
    expect(gunIconWidthOfPlayer('rifle-t3')).toBeLessThan(1);
  });
});
