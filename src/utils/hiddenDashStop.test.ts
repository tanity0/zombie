// 裏ボス3体の突進(クリエイティブ監査2026-11-30・2巡目の検収で是正): 最後の150msだけ速さを1.0→0.25へ ease-out で落とし、
// 走る時間を75ms足して射程を保つ。判定の1フレームの進み(hiddenDashRunStep / hiddenDashBackstep)をそのまま回して、
// 「溜めの線の終点 = 走り出しの線の終点 = 止まる点」が 60fps / 30fps で 2px 以内に揃うことを固定する。
import { describe, it, expect } from 'vitest';
import {
  hiddenDashSpeedFactor, hiddenDashRemainFullSpeedMs, HIDDEN_DASH_STOP_MS, HIDDEN_DASH_STOP_EXTRA_MS,
  HIDDEN_DASH_STOP_END_FACTOR, HIDDEN_COMMON_TUNING, HIDDEN_DASH_BOOST, BOSS_CHARGE_REACH_MULT,
  hiddenDashTravelPx, hiddenDashFullSpeed, hiddenDashRunStep, hiddenDashBackstep,
} from './hiddenBossScript';

const D = HIDDEN_COMMON_TUNING.dash;
const RUN_MS = D.ms + HIDDEN_DASH_STOP_EXTRA_MS;
const MOVE_SPEED_MULT = 1.2; // useGameLoop の既定(GAME_SPEED)

describe('突進の止まり際(値と式)', () => {
  it('値: 最後の150ms・1.0→0.25・走る時間+75ms・後ずさり0.6・速さ倍率は4.4×1.3', () => {
    expect(HIDDEN_DASH_STOP_MS).toBe(150);
    expect(HIDDEN_DASH_STOP_END_FACTOR).toBe(0.25);
    expect(HIDDEN_DASH_STOP_EXTRA_MS).toBe(75);
    expect(D.backstepMult).toBe(0.6);
    expect(D.speedMult).toBeCloseTo(4.4 * HIDDEN_DASH_BOOST, 10);
  });
  it('距離1.5倍(2026-12-03): 全速の時間 700→1050・速さ倍率はそのまま=射程(赤い線の長さ)も1.5倍', () => {
    expect(D.ms).toBe(700 * BOSS_CHARGE_REACH_MULT);
    expect(hiddenDashTravelPx(100, MOVE_SPEED_MULT)).toBeCloseTo(hiddenDashTravelPx(100, MOVE_SPEED_MULT, D.speedMult, 700) * 1.5, 6);
  });
  it('速さの倍率: 残り150ms以上は1・止まる瞬間は0.25・その間は単調に下がる', () => {
    expect(hiddenDashSpeedFactor(500)).toBe(1);
    expect(hiddenDashSpeedFactor(150)).toBe(1);
    expect(hiddenDashSpeedFactor(0)).toBeCloseTo(0.25, 10);
    let prev = 1;
    for (let r = 140; r >= 0; r -= 10) { const f = hiddenDashSpeedFactor(r); expect(f).toBeLessThanOrEqual(prev); prev = f; }
  });
  it('全行程の「全速換算の時間」= dash.ms', () => {
    expect(hiddenDashRemainFullSpeedMs(RUN_MS)).toBeCloseTo(D.ms, 6);
    expect(hiddenDashRemainFullSpeedMs(0)).toBe(0);
  });
  it('線の長さ・描画へ渡す速度はゲームスピード込み', () => {
    expect(hiddenDashTravelPx(100, MOVE_SPEED_MULT)).toBeCloseTo(100 * D.speedMult * MOVE_SPEED_MULT * D.ms / 1000, 10);
    expect(hiddenDashFullSpeed(100, MOVE_SPEED_MULT)).toBeCloseTo(100 * D.speedMult * MOVE_SPEED_MULT, 10);
  });
});

/**
 * useGameLoop の突進(dash-windup → dash)を、判定と同じ純関数で1フレームずつ回す。
 * newGameTime=フレームの終わり。溜めは後ずさりと線の平行移動、走りは hiddenDashRunStep。
 * 相手は線の延長の遠く(ホーミングは向きを変えない)=向きは一定。
 */
const simulate = (fps: number, speed = 100) => {
  const dt = 1000 / fps;
  let gt = 1000 + 0.37; // 端数から始める(フレームの境目と期限がそろわない形)
  let x = 0, y = 0;
  const dirX = 0.6, dirY = -0.8; // 相手の方向(単位)
  // beginHiddenDash: 線の終点を溜めの頭で決める
  let endX = x + dirX * hiddenDashTravelPx(speed, MOVE_SPEED_MULT);
  let endY = y + dirY * hiddenDashTravelPx(speed, MOVE_SPEED_MULT);
  const until = gt + D.windup;
  // 溜め: 毎フレーム後ずさり(相手から離れる)+線ごと平行移動。期限を越えたフレームで走りへ
  let runUntil = 0;
  for (;;) {
    gt += dt;
    const b = hiddenDashBackstep(speed, MOVE_SPEED_MULT, dt, -dirX, -dirY);
    x += b.dx; y += b.dy; endX += b.dx; endY += b.dy;
    if (gt >= until) { runUntil = gt + RUN_MS; break; }
  }
  const windupEnd = { x: endX, y: endY };
  // 走り出しの線の終点(描画: 中心+全速度×全速換算の残り)。切り替えたフレームの時点で読む。
  const full = hiddenDashFullSpeed(speed, MOVE_SPEED_MULT);
  const runStartEnd = { x: x + dirX * full * hiddenDashRemainFullSpeedMs(runUntil - gt) / 1000, y: y + dirY * full * hiddenDashRemainFullSpeedMs(runUntil - gt) / 1000 };
  // 走り: 期限を越えたフレームで止まる
  const midEnds: number[] = [];
  for (;;) {
    gt += dt;
    const s = hiddenDashRunStep(x, y, dirX, dirY, speed, MOVE_SPEED_MULT, runUntil, gt, dt);
    x = s.x; y = s.y;
    if (gt >= runUntil) break;
    // 走っている間の線の終点もずれない
    const rem = hiddenDashRemainFullSpeedMs(runUntil - gt);
    midEnds.push(Math.hypot(x + dirX * full * rem / 1000 - windupEnd.x, y + dirY * full * rem / 1000 - windupEnd.y));
  }
  return { windupEnd, runStartEnd, stop: { x, y }, midEnds };
};

describe('溜めの線の終点 = 走り出しの線の終点 = 止まる点(判定と同じ1フレームの進めで)', () => {
  for (const fps of [60, 30]) {
    it(`${fps}fps で 2px 以内`, () => {
      for (const speed of [80, 100, 140]) {
        const r = simulate(fps, speed);
        const d1 = Math.hypot(r.runStartEnd.x - r.windupEnd.x, r.runStartEnd.y - r.windupEnd.y);
        const d2 = Math.hypot(r.stop.x - r.windupEnd.x, r.stop.y - r.windupEnd.y);
        expect(d1, `speed=${speed} 走り出し`).toBeLessThan(2);
        expect(d2, `speed=${speed} 止まる点`).toBeLessThan(2);
        for (const m of r.midEnds) expect(m, `speed=${speed} 走行中`).toBeLessThan(2);
      }
    });
  }
  it('期限を越えたフレームは進まない(最後のフレームが長くても行き過ぎない)', () => {
    const s = hiddenDashRunStep(0, 0, 1, 0, 100, MOVE_SPEED_MULT, 1000, 1100, 200);
    // フレーム [900,1100] のうち走りは [900,1000] の100msだけ
    const f = hiddenDashSpeedFactor(1000 - 950);
    expect(s.x).toBeCloseTo(100 * D.speedMult * MOVE_SPEED_MULT * f * 0.1, 6);
  });
});
