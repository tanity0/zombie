// ジャンプ着地攻撃の共通の一歩(パンプキン/ハンター等と拳鬼の跳びかかり・research/BRAWLER_PHANTOM.md §15)。
import { describe, expect, it } from 'vitest';
import { groundJumpStep, groundJumpStartCrouch, groundJumpAimPoint, groundJumpTelegraphProgress, groundBlastCircleHits, type GroundJumpActor } from './groundJump';

const ESM = 1.2;
const at = (gt: number) => (ms: number) => gt + ms / ESM;
const base = (o: Partial<GroundJumpActor> = {}): GroundJumpActor => ({ x: 0, y: 0, width: 40, height: 56, ...o } as GroundJumpActor);
const input = (gt: number, o: Partial<Parameters<typeof groundJumpStep>[1]> = {}) => ({
  gameTime: gt, aimX: 500, aimY: 28, atkUntil: at(gt), attackSpeedMult: ESM, jumpMsRaw: 500, recoverMsRaw: 1000, ...o,
});

describe('ジャンプ着地攻撃の一歩', () => {
  it('溜めの間は動かない・溜めが明けた瞬間のプレイヤーの所が着地点(以後動かない)', () => {
    const c = groundJumpStartCrouch(at(0), 3000);
    expect(c.aiPhase).toBe('crouch');
    expect(c.aiPhaseUntil).toBe(2500);
    // 溜めの間は動かず、「いま溜めが明けたら着く所」(体の中心)だけを毎フレーム書き直す(予告の円の中心)。
    expect(groundJumpStep(base({ aiPhase: 'crouch', aiPhaseUntil: 2500 }), input(1000))!.patch).toEqual({ vx: 0, vy: 0, gjAimX: 500, gjAimY: 28 });
    const j = groundJumpStep(base({ aiPhase: 'crouch', aiPhaseUntil: 2500 }), input(2500))!.patch;
    expect(j.aiPhase).toBe('jump');
    expect(j.aiTargetX! + 20).toBe(500); // 着地した体の中心=狙い
    expect(j.aiStartedAt).toBe(2500);
    expect(j.aiPhaseUntil).toBeCloseTo(2500 + 500 / ESM, 6);
  });
  it('着地=滞空(割った後)ちょうどの時刻・爆風の中心=着地した体の中心・空中は途中', () => {
    const e = base({ aiPhase: 'jump', aiStartedAt: 0, aiFromX: 0, aiFromY: 0, aiTargetX: 480, aiTargetY: 0 });
    const land = 500 / ESM;
    const mid = groundJumpStep(e, input(land - 1))!;
    expect(mid.landed).toBeUndefined();
    expect(mid.patch.x!).toBeGreaterThan(0);
    expect(mid.patch.x!).toBeLessThan(480);
    const l = groundJumpStep(e, input(land))!;
    expect(l.landed).toEqual({ x: 500, y: 28 });
    expect(l.patch.aiPhase).toBe('recover');
    expect(l.patch.aiPhaseUntil).toBeCloseTo(land + 1000 / ESM, 6);
  });
  it('盾にぶつかったらその場に落ちる(爆風なし)・頭打ち', () => {
    const e = base({ aiPhase: 'jump', aiStartedAt: 0, aiFromX: 0, aiFromY: 0, aiTargetX: 480, aiTargetY: 0 });
    const b = groundJumpStep(e, input(100, { shieldHit: () => true }))!;
    expect(b.blocked).toBeDefined();
    expect(b.landed).toBeUndefined();
    const c = groundJumpStep(base({ aiPhase: 'crouch', aiPhaseUntil: 0 }), input(0, { clampAim: (cx, cy) => ({ x: cx + 100, y: cy }) }))!.patch;
    expect(c.aiTargetX! + 20).toBe(120);
  });
  it('停止が明けたら done・それ以外の相は null', () => {
    expect(groundJumpStep(base({ aiPhase: 'recover', aiPhaseUntil: 10 }), input(10))!.done).toBe(true);
    expect(groundJumpStep(base({ aiPhase: 'recover', aiPhaseUntil: 10 }), input(5))!.done).toBeUndefined();
    expect(groundJumpStep(base(), input(0))).toBeNull();
  });
  it('円の当たり=爆心からプレイヤーの中心まで 半径+プレイヤーの当たり半径', () => {
    expect(groundBlastCircleHits(100, 0, 28, 0, 0, 72)).toBe(true);
    expect(groundBlastCircleHits(100.1, 0, 28, 0, 0, 72)).toBe(false);
  });
});

describe('跳びの予告(溜めの頭から着地まで1本の流星・赤い予告の掟②③)', () => {
  const CROUCH_RAW = 3000, AIR = 500 / ESM;
  it('溜めの頭で進み0・着地の時刻で1(溜め→跳びを通して単調)', () => {
    const t0 = 1000;
    const c = groundJumpStartCrouch(at(t0), CROUCH_RAW, { x: 300, y: 40 });
    expect(c.gjCrouchMs).toBeCloseTo(CROUCH_RAW / ESM, 6);
    expect(c.gjAimX).toBe(300);
    expect(c.gjAimY).toBe(40);
    const crouch = { aiPhase: 'crouch' as const, aiPhaseUntil: c.aiPhaseUntil, gjCrouchMs: c.gjCrouchMs };
    expect(groundJumpTelegraphProgress(crouch, t0, AIR)).toBe(0);
    // 溜めの途中は 0 と 1 の間
    const mid = groundJumpTelegraphProgress(crouch, t0 + 1000, AIR)!;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    // 溜めが明けて跳ぶ(共通の一歩): 着地の時刻(aiPhaseUntil)で1=消え切る瞬間が着地=判定の瞬間
    const until = c.aiPhaseUntil!;
    const j = groundJumpStep(base({ aiPhase: 'crouch', aiPhaseUntil: until, gjCrouchMs: c.gjCrouchMs }), input(until, { atkUntil: at(until) }))!.patch;
    const jump = { aiPhase: 'jump' as const, aiPhaseUntil: j.aiPhaseUntil, gjCrouchMs: c.gjCrouchMs };
    const beforeJump = groundJumpTelegraphProgress(crouch, until - 1, AIR)!;
    const atJump = groundJumpTelegraphProgress(jump, until, AIR)!;
    expect(atJump).toBeGreaterThanOrEqual(beforeJump);
    expect(groundJumpTelegraphProgress(jump, j.aiPhaseUntil! - 1, AIR)!).toBeLessThan(1);
    expect(groundJumpTelegraphProgress(jump, j.aiPhaseUntil!, AIR)).toBe(1);
    // 実際の着地(landed)が出る時刻と一致する(割り算の丸め 1e-6ms だけ許す)
    const e = base({ ...j, aiPhase: 'jump' } as Partial<GroundJumpActor>);
    expect(groundJumpStep(e, input(j.aiPhaseUntil! + 1e-6))!.landed).toBeDefined();
    expect(groundJumpStep(e, input(j.aiPhaseUntil! - 1))!.landed).toBeUndefined();
  });
  it('予告の中心=判定の着地点(溜めの間の中心は、そのフレームで溜めが明けた時の着地点と同じ式)', () => {
    const clamp = (cx: number, cy: number, ax: number, ay: number, d: number) => (d > 200 ? { x: cx + ((ax - cx) * 200) / d, y: cy + ((ay - cy) * 200) / d } : { x: ax, y: ay });
    const e = base({ aiPhase: 'crouch', aiPhaseUntil: 2500 });
    const during = groundJumpStep(e, input(2499, { clampAim: clamp }))!.patch;
    const jumped = groundJumpStep(e, input(2500, { clampAim: clamp }))!.patch;
    expect(during.gjAimX).toBeCloseTo(jumped.aiTargetX! + 20, 6);
    expect(during.gjAimY).toBeCloseTo(jumped.aiTargetY! + 28, 6);
    expect(groundJumpAimPoint(e, 500, 28, clamp)).toEqual({ x: during.gjAimX, y: during.gjAimY });
  });
  it('溜めの長さを持たない溜めは描かない(null)・跳び/溜め以外も null', () => {
    expect(groundJumpTelegraphProgress({ aiPhase: 'crouch', aiPhaseUntil: 10 }, 0, AIR)).toBeNull();
    expect(groundJumpTelegraphProgress({ aiPhase: 'recover', aiPhaseUntil: 10, gjCrouchMs: 5 }, 0, AIR)).toBeNull();
    expect(groundJumpTelegraphProgress({ aiPhase: 'jump', aiPhaseUntil: 100 }, 100, AIR)).toBe(1);
  });
});
