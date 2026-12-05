// 湖の主の水しぶきの絵(社長支給2026-12-01・4種)をどの瞬間に出すか(描画は pixiScene.syncLakeSplashes がこれだけを読む)。
import { describe, it, expect } from 'vitest';
import {
  lakeLordSplashOnPhase, lakeSplashSwimLook, lakeLordStillOnSurface, LAKE_LORD_SWIM_CRUISE, LAKE_SPLASH_FRAMES,
} from './lakeLordScript';

describe('湖の主の水しぶき', () => {
  it('段の変わり目: 浮上・突き上げ(大きめ)・水の下からの崩し=浮上のしぶき、潜る=潜るしぶき、それ以外は出さない', () => {
    expect(lakeLordSplashOnPhase('sub', 'rise')).toBe('rise');
    expect(lakeLordSplashOnPhase('upper', 'uprise')).toBe('rise-big');
    expect(lakeLordSplashOnPhase('sub', 'stun')).toBe('rise');
    expect(lakeLordSplashOnPhase('stand', 'stun')).toBeNull(); // 水上で崩された=浮上しない
    expect(lakeLordSplashOnPhase('stand', 'sink')).toBe('dive');
    expect(lakeLordSplashOnPhase('stun', 'sink')).toBe('dive');
    expect(lakeLordSplashOnPhase(null, 'rise')).toBeNull();
    expect(lakeLordSplashOnPhase('rise', 'rise')).toBeNull();
    expect(lakeLordSplashOnPhase('sink', 'sub')).toBeNull();
  });
  it('泳ぐ波: 止まりかけは薄く遅く・巡航の上限で濃く速く(単調)', () => {
    const a = lakeSplashSwimLook(0), b = lakeSplashSwimLook(60), c = lakeSplashSwimLook(500);
    expect(a.alpha).toBeLessThan(b.alpha); expect(b.alpha).toBeLessThan(c.alpha);
    expect(a.rate).toBeLessThan(b.rate); expect(b.rate).toBeLessThan(c.rate);
    expect(c).toEqual(lakeSplashSwimLook(LAKE_LORD_SWIM_CRUISE[1]));
  });
  it('足元の波紋は水上で止まっている段だけ(突進の走りの間は出さない)', () => {
    for (const p of ['stand', 'stun', 'jet', 'uprise'] as const) expect(lakeLordStillOnSurface(p, false)).toBe(true);
    expect(lakeLordStillOnSurface('dash', true)).toBe(false);
    expect(lakeLordStillOnSurface('dash', false)).toBe(true);
    for (const p of ['sub', 'rise', 'sink', 'shot', 'mael', 'upper'] as const) expect(lakeLordStillOnSurface(p, false)).toBe(false);
  });
  it('コマ数は素材の透明な区切りから数えた値(浮上16・泳ぐ16・潜る16・波紋15)', () => {
    expect(LAKE_SPLASH_FRAMES).toEqual({ rise: 16, swim: 16, dive: 16, ripple: 15 });
  });
});
