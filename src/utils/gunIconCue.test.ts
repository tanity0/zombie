import { describe, it, expect } from 'vitest';
import type { Weapon } from '../types/game';
import { gunIconCueEnabled, latestPlayerGunShot, gunIconPose, gunIconRapidPose, gunIconKind, GUN_ICON_DUR_MS, GUN_ICON_FADE_MS, GUN_ICON_RAPID_TAIL_MS, gunIconOrient, GUN_ICON_MUZZLE_RAD, gunIconWidthOfPlayer } from './gunIconCue';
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

const DEG = Math.PI / 180;
const series = (kind: 'handgun' | 'shotgun' | 'rifle', key: 'push' | 'rot') =>
  Array.from({ length: GUN_ICON_DUR_MS[kind] }, (_, i) => gunIconPose(kind, i)![key]);
/** 途中で瞬間移動しない(1msあたりの変化が小さい)。 */
const smooth = (xs: number[], maxStep: number) => { for (let i = 1; i < xs.length; i++) expect(Math.abs(xs[i] - xs[i - 1])).toBeLessThan(maxStep); };

describe('gunIconKind(動きの種類)', () => {
  it('撃つ間隔の短い銃は種類より先に連射系', () => {
    expect(gunIconKind('handgun', 150)).toBe('rapid'); // マシンピストル
    expect(gunIconKind('shotgun', 150)).toBe('rapid'); // 火炎放射器
    expect(gunIconKind('rifle', 150)).toBe('rapid');   // アイレーザー
  });
  it('それ以外は種類どおり(PHILLはハンドガン扱い・グレネードはライフル扱い)', () => {
    expect(gunIconKind('handgun', 420)).toBe('handgun');
    expect(gunIconKind('phill', 1000)).toBe('handgun');
    expect(gunIconKind('shotgun', 950)).toBe('shotgun');
    expect(gunIconKind('rifle', 1100)).toBe('rifle');
    expect(gunIconKind('glauncher', 1500)).toBe('rifle');
  });
});

describe('gunIconPose(1発の動き)', () => {
  it('窓の外は描かない・見えている長さは0.5〜0.75秒', () => {
    for (const k of ['handgun', 'shotgun', 'rifle'] as const) {
      expect(gunIconPose(k, -1)).toBeNull();
      expect(gunIconPose(k, GUN_ICON_DUR_MS[k])).toBeNull();
      expect(gunIconPose(k, Number.NaN)).toBeNull();
      expect(GUN_ICON_DUR_MS[k]).toBeGreaterThanOrEqual(500);
      expect(GUN_ICON_DUR_MS[k]).toBeLessThanOrEqual(750);
    }
  });
  it('濃さは出た直後に満ち、最後の数百ms手前までは濃いまま、終わりに0へ抜ける', () => {
    for (const k of ['handgun', 'shotgun', 'rifle'] as const) {
      const d = GUN_ICON_DUR_MS[k];
      expect(gunIconPose(k, 20)!.alpha).toBe(1);
      expect(gunIconPose(k, d - GUN_ICON_FADE_MS - 1)!.alpha).toBe(1);
      expect(gunIconPose(k, d - 1)!.alpha).toBeLessThan(0.05);
    }
  });
  it('どの種類も前へ出てから反動で後ろへ跳ね、途中で瞬間移動しない', () => {
    for (const k of ['handgun', 'shotgun', 'rifle'] as const) {
      const push = series(k, 'push');
      expect(Math.max(...push.slice(0, 25))).toBeGreaterThan(0.3);
      expect(Math.min(...push.slice(0, 120))).toBeLessThan(-0.7);
      smooth(push, 0.1);
      smooth(series(k, 'rot'), 1.5 * DEG);
    }
  });
  it('ハンドガン: 銃口が15〜25°跳ね上がり、行き過ぎて少し戻り、上向きのまま止まってから下りる', () => {
    const rot = series('handgun', 'rot');
    const peak = Math.max(...rot.slice(0, 120));
    expect(peak).toBeGreaterThanOrEqual(15 * DEG);
    expect(peak).toBeLessThanOrEqual(25 * DEG);
    expect(Math.min(...rot.slice(rot.indexOf(peak), 300))).toBeLessThan(peak - 3 * DEG); // 戻る
    expect(rot[350]).toBeGreaterThan(10 * DEG); // 上向きのまま
    expect(Math.abs(rot[rot.length - 1])).toBeLessThan(2 * DEG); // 下りて消える
  });
  it('ショットガン: 反動が落ち着いた後に、もう一度後ろへ引いて前へ戻す(ポンプ)', () => {
    const push = series('shotgun', 'push');
    expect(Math.abs(push[255])).toBeLessThan(0.25); // 一拍(落ち着いている)
    expect(Math.min(...push.slice(270, 380))).toBeLessThan(-0.6); // 引く
    expect(Math.max(...push.slice(330, 420))).toBeGreaterThan(0.05); // 前へ押し戻す
    expect(Math.abs(push[500])).toBeLessThan(0.1); // 前で止まる
  });
  it('ライフル: 反動の後に小さな後ろ前(ボルト)', () => {
    const push = series('rifle', 'push');
    const bolt = Math.min(...push.slice(360, 420));
    expect(bolt).toBeLessThan(-0.25);
    expect(bolt).toBeGreaterThan(-0.6);
  });
});

describe('gunIconRapidPose(連射系)', () => {
  it('撃ち続けている間は消えない(次の弾が来るまで濃いまま)', () => {
    for (let i = 0; i < 20; i++) expect(gunIconRapidPose(i * 150 + 100, 100, i)!.alpha).toBe(1);
  });
  it('1発ごとに小さく後ろへ跳ね、上下は交互に振れる', () => {
    const a = gunIconRapidPose(1000, 25, 4)!, b = gunIconRapidPose(1150, 25, 5)!;
    expect(a.push).toBeLessThan(-0.2);
    expect(a.push).toBeGreaterThan(-0.5);
    expect(Math.sign(a.rot - 2 * DEG)).toBe(-Math.sign(b.rot - 2 * DEG));
  });
  it('最後の1発から余韻のあとで消える', () => {
    expect(gunIconRapidPose(2000, GUN_ICON_RAPID_TAIL_MS - GUN_ICON_FADE_MS - 1, 9)!.alpha).toBe(1);
    expect(gunIconRapidPose(2000, GUN_ICON_RAPID_TAIL_MS - 1, 9)!.alpha).toBeLessThan(0.05);
    expect(gunIconRapidPose(2000, GUN_ICON_RAPID_TAIL_MS, 9)).toBeNull();
  });
  it('震えは慣性つき(1msで飛ばない)', () => {
    const xs = Array.from({ length: GUN_ICON_RAPID_TAIL_MS }, (_, i) => gunIconRapidPose(500, i, 3)!.push);
    smooth(xs, 0.075); // 震えを 0.3→0.45 倍に大きくしたので1msの上限も同じ比で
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
