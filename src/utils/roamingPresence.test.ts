// 徘徊ボスの「気配」(research/ROAMING_PRESENCE.md §4-9 のテスト)。
import { describe, it, expect, beforeEach } from 'vitest';
import {
  presenceCurve, computeRoamingPresence, lakeEdgeDistance, setRoamingPresence, getRoamingPresence, resetRoamingPresence,
  takePresenceAnnouncement, presenceAnnounceDue, pickAreaSpeaker, noteSortieRoster, getSortieRoster, parsePresenceOverride,
  stepCriticalSpring, wraithDarkTarget, stepRoamingFollow, getRoamingFollow, ROAMING_ANNOUNCE_MIN, ROAMING_FOLLOW_TAU_S,
  presenceRainP, maelRainK, rainBreath, snowMoteThreshold, stepSnowMoteFade, snowMoteAlpha, SNOW_PRESENCE_RAIN_MUL, presenceRainOn, presenceRainLevel, combineRainLevel, presenceSnowK, maelRainBoost, maelVeilAlpha,
  ROAMING_WRAITH_FAR_PX, ROAMING_WRAITH_NEAR_PX, ROAMING_LAKE_FAR_PX, ROAMING_LAKE_NEAR_PX, ROAMING_ASTRO_FAR_PX, ROAMING_ASTRO_NEAR_PX,
  ROAMING_BRAWLER_FAR_PX, ROAMING_LAKE_SPAWN_MIN_EDGE_PX, MAEL_VEIL_ALPHA_MAX, type RoamingKind,
} from './roamingPresence';
import { lakePlacement, lakeRadii, LAKE_RADIUS_X, LAKE_OFFSCREEN_EDGE_POINTS, type LakePlacementInput } from './lakeRare';
import { astroRainGapMs, astroRainStep, ASTRO_RAIN_FAR_GAP_MS, ASTRO_RAIN_GAP_MIN_MS, ASTRO_RAIN_GAP_MAX_MS, ASTRO_RAIN_NEAR_PX, type AstroRainState } from './astroScript';
import { RAIN_INTENSITY_HIGH_MIN, RAIN_MAX, RAIN_SPAWN_PER_FRAME } from './weatherWet';
import { isPointInZoomedViewport, zoomedViewportBounds } from './cameraZoom';
import { LAKE_LORD_ENGAGE_MARGIN_PX } from './lakeLordScript';
import { JUN_ESCORT_INDEX } from '../data/junEscortLines';
import type { PlayableAreaCtx } from '../world/playableArea';
import type { Enemy } from '../types/game';

const OPEN: PlayableAreaCtx = { farBackdrop: 'forest', labTheme: false, corridorMode: false, m0AdvanceLimitX: null, corridorRunInActive: false };
const PLAYER = { x: -20, y: -30, width: 40, height: 60, health: 100 }; // 中心 (0,0)
type E = Pick<Enemy, 'type' | 'health' | 'corpseUntil' | 'libAlerted' | 'x' | 'y' | 'width' | 'height' | 'phantomUnique'>;
/** 中心 (cx,cy) の敵(60×50)。 */
const enemy = (type: string, cx: number, cy: number, extra: Partial<E> = {}): E =>
  ({ type: type as Enemy['type'], health: 100, x: cx - 30, y: cy - 25, width: 60, height: 50, ...extra });

describe('気配の曲線(smoothstep)', () => {
  it('FAR 以上で0・NEAR 以下で1・間は単調で中点は0.5', () => {
    expect(presenceCurve(1800, 1800, 900)).toBe(0);
    expect(presenceCurve(5000, 1800, 900)).toBe(0);
    expect(presenceCurve(900, 1800, 900)).toBe(1);
    expect(presenceCurve(0, 1800, 900)).toBe(1);
    expect(presenceCurve(1350, 1800, 900)).toBeCloseTo(0.5, 9);
    let prev = 0;
    for (let d = 1800; d >= 900; d -= 10) { const v = presenceCurve(d, 1800, 900); expect(v).toBeGreaterThanOrEqual(prev); prev = v; }
  });
  it('端は傾き0(加減速つき=段差なしで始まり、止まる)', () => {
    expect(presenceCurve(1799, 1800, 900)).toBeLessThan(1e-4);
    expect(1 - presenceCurve(901, 1800, 900)).toBeLessThan(1e-4);
  });
  it('NaN・無限は0', () => {
    expect(presenceCurve(NaN, 1800, 900)).toBe(0);
    expect(presenceCurve(Infinity, 1800, 900)).toBe(0);
  });
});

describe('湖の縁までの距離(縦と横で同じ物差し)', () => {
  const lake = { cx: 0, cy: 0, r: LAKE_RADIUS_X };
  const { rx, ry } = lakeRadii(LAKE_RADIUS_X);
  it('真横・真下で、縁から同じだけ離れた所は同じ距離', () => {
    expect(lakeEdgeDistance(lake, rx + 500, 0)).toBeCloseTo(500, 6);
    expect(lakeEdgeDistance(lake, 0, ry + 500)).toBeCloseTo(500, 6);
    expect(lakeEdgeDistance(lake, -(rx + 500), 0)).toBeCloseTo(500, 6);
    expect(lakeEdgeDistance(lake, 0, -(ry + 500))).toBeCloseTo(500, 6);
  });
  it('中・縁の上は0', () => {
    expect(lakeEdgeDistance(lake, 0, 0)).toBe(0);
    expect(lakeEdgeDistance(lake, 100, 50)).toBe(0);
    expect(lakeEdgeDistance(lake, rx, 0)).toBeCloseTo(0, 6);
  });
  it('斜めは中心からの距離 − その向きの楕円の半径', () => {
    const a = Math.PI / 4, d = 3000;
    const rT = 1 / Math.sqrt((Math.cos(a) / rx) ** 2 + (Math.sin(a) / ry) ** 2);
    expect(lakeEdgeDistance(lake, Math.cos(a) * d, Math.sin(a) * d)).toBeCloseTo(d - rT, 6);
  });
});

describe('生の気配(computeRoamingPresence)', () => {
  it('亡霊: 体の中心どうしで FAR/NEAR・交戦中は1・死体と倒れたプレイヤーは0', () => {
    expect(computeRoamingPresence({ enemies: [enemy('mutant-wraith', ROAMING_WRAITH_FAR_PX + 1, 0)], player: PLAYER, lake: null }).wraith).toBe(0);
    expect(computeRoamingPresence({ enemies: [enemy('mutant-wraith', ROAMING_WRAITH_NEAR_PX, 0)], player: PLAYER, lake: null }).wraith).toBe(1);
    const mid = computeRoamingPresence({ enemies: [enemy('mutant-wraith', 1350, 0)], player: PLAYER, lake: null }).wraith;
    expect(mid).toBeCloseTo(0.5, 6);
    // 交戦(気づいていて 900 以内)
    expect(computeRoamingPresence({ enemies: [enemy('mutant-wraith', 899, 0, { libAlerted: true })], player: PLAYER, lake: null }).wraith).toBe(1);
    expect(computeRoamingPresence({ enemies: [enemy('mutant-wraith', 500, 0, { corpseUntil: 1 })], player: PLAYER, lake: null }).wraith).toBe(0);
    expect(computeRoamingPresence({ enemies: [enemy('mutant-wraith', 500, 0, { health: 0 })], player: PLAYER, lake: null }).wraith).toBe(0);
    expect(computeRoamingPresence({ enemies: [enemy('mutant-wraith', 500, 0)], player: { ...PLAYER, health: 0 }, lake: null }).wraith).toBe(0);
  });
  it('宇宙飛行群: 足元とプレイヤーの中心・交戦でも固定しない(距離だけ)・NEAR は残骸の範囲と同じ', () => {
    expect(ROAMING_ASTRO_NEAR_PX).toBe(ASTRO_RAIN_NEAR_PX);
    // 足元=中心+25
    expect(computeRoamingPresence({ enemies: [enemy('mutant-astro', 0, ROAMING_ASTRO_FAR_PX - 25)], player: PLAYER, lake: null }).astro).toBe(0);
    expect(computeRoamingPresence({ enemies: [enemy('mutant-astro', 0, ROAMING_ASTRO_NEAR_PX - 25)], player: PLAYER, lake: null }).astro).toBe(1);
    const far = computeRoamingPresence({ enemies: [enemy('mutant-astro', 1600, 0, { libAlerted: true })], player: PLAYER, lake: null }).astro;
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(0.2);
  });
  it('拳鬼: FAR の内に入ったかだけ(通信の発火用)・拳鬼でない幻影は数えない', () => {
    expect(computeRoamingPresence({ enemies: [enemy('guardian-phantom', ROAMING_BRAWLER_FAR_PX - 1, 0, { phantomUnique: 'brawler' })], player: PLAYER, lake: null }).brawler).toBe(1);
    expect(computeRoamingPresence({ enemies: [enemy('guardian-phantom', ROAMING_BRAWLER_FAR_PX + 1, 0, { phantomUnique: 'brawler' })], player: PLAYER, lake: null }).brawler).toBe(0);
    expect(computeRoamingPresence({ enemies: [enemy('guardian-phantom', 100, 0)], player: PLAYER, lake: null }).brawler).toBe(0);
  });
  it('湖: 縁までの距離で FAR/NEAR・交戦の範囲で1・湖の主が居ない/干上がりの後/湖が無いと0', () => {
    const { rx } = lakeRadii(LAKE_RADIUS_X);
    const lord = enemy('lake-lord', 0, 0);
    const at = (edge: number, lake: { cx: number; cy: number; r: number; dryAt?: number } | null, enemies = [lord]) =>
      computeRoamingPresence({ enemies, player: PLAYER, lake: lake && { ...lake, cx: lake.cx + rx + edge } }).lake;
    const L = { cx: 0, cy: 0, r: LAKE_RADIUS_X };
    expect(at(ROAMING_LAKE_FAR_PX, L)).toBe(0);
    expect(at(ROAMING_LAKE_NEAR_PX + 1, L)).toBeGreaterThan(0.99);
    expect(at(LAKE_LORD_ENGAGE_MARGIN_PX - 1, L)).toBe(1);
    expect(at(800, L)).toBeGreaterThan(0);
    expect(at(800, L, [])).toBe(0);
    expect(at(800, L, [enemy('lake-lord', 0, 0, { corpseUntil: 5 })])).toBe(0);
    expect(at(800, { ...L, dryAt: 100 })).toBe(0);
    expect(at(800, null)).toBe(0);
  });
});

describe('置き場所(モジュールの状態)と DEV のつまみ', () => {
  beforeEach(() => resetRoamingPresence());
  it('set / get / 出撃ごとに消える', () => {
    setRoamingPresence('lake', 0.7);
    expect(getRoamingPresence('lake')).toBeCloseTo(0.7);
    setRoamingPresence('wraith', 3);
    expect(getRoamingPresence('wraith')).toBe(1);
    resetRoamingPresence();
    for (const k of ['wraith', 'lake', 'astro', 'brawler'] as RoamingKind[]) expect(getRoamingPresence(k)).toBe(0);
  });
  it('?presence=wraith:0.5,lake:1 を読む(読めない項目は捨てる・0..1へ丸める)', () => {
    expect(parsePresenceOverride('?presence=wraith:0.5')).toEqual({ wraith: 0.5 });
    expect(parsePresenceOverride('?a=1&presence=wraith:0.5,lake:2,foo:1,astro:x,brawler:')).toEqual({ wraith: 0.5, lake: 1 });
    expect(parsePresenceOverride('?x=1')).toEqual({});
  });
});

describe('通信「この先、何かいる！」を出すか', () => {
  beforeEach(() => resetRoamingPresence());
  const opts = { practice: false, bossMaker: false };
  /** ゲーム時計を ms だけ進める(16ms 刻み)。 */
  let gt = 0;
  const advance = (ms: number) => { for (let t = 0; t < ms; t += 16) { gt += 16; stepRoamingFollow(gt); } };
  beforeEach(() => { gt = 0; stepRoamingFollow(gt); });
  it('追従後の値が初めて 0.05 を超えた瞬間に1回だけ(生の値が0より大きくなった瞬間ではない・ボスごと)', () => {
    setRoamingPresence('wraith', 1);
    expect(takePresenceAnnouncement('wraith', opts)).toBe(false); // まだ兆しが見えていない
    let said = 0, firstAt = -1;
    for (let k = 0; k < 200; k++) { advance(16); if (takePresenceAnnouncement('wraith', opts)) { said++; if (firstAt < 0) firstAt = getRoamingFollow('wraith'); } }
    expect(said).toBe(1);
    expect(firstAt).toBeGreaterThan(ROAMING_ANNOUNCE_MIN);
    expect(firstAt).toBeLessThan(ROAMING_ANNOUNCE_MIN + 0.02);
    setRoamingPresence('wraith', 0); advance(5000); setRoamingPresence('wraith', 1); advance(5000);
    expect(takePresenceAnnouncement('wraith', opts)).toBe(false);
    setRoamingPresence('lake', 1); advance(2000);
    expect(takePresenceAnnouncement('lake', opts)).toBe(true);
  });
  it('練習ラン・ボスメーカーでは出さない(記録もしない)', () => {
    const done = new Set<RoamingKind>();
    expect(presenceAnnounceDue('astro', 1, done, { practice: true, bossMaker: false })).toBe(false);
    expect(presenceAnnounceDue('astro', 1, done, { practice: false, bossMaker: true })).toBe(false);
    expect(done.size).toBe(0);
    expect(presenceAnnounceDue('astro', ROAMING_ANNOUNCE_MIN, done, opts)).toBe(false);
    expect(presenceAnnounceDue('astro', 1, done, opts)).toBe(true);
  });
  it('出撃ごとに消える(追従の値も0へ・次の出撃でまた1回)', () => {
    setRoamingPresence('brawler', 1); advance(3000);
    expect(takePresenceAnnouncement('brawler', opts)).toBe(true);
    resetRoamingPresence();
    expect(getRoamingFollow('brawler')).toBe(0);
    gt = 0; stepRoamingFollow(gt);
    setRoamingPresence('brawler', 1); advance(3000);
    expect(takePresenceAnnouncement('brawler', opts)).toBe(true);
  });
  it('追従の時定数: 亡霊 1.4秒・湖 0.8秒(亡霊の方がじわっと)', () => {
    expect(ROAMING_FOLLOW_TAU_S.wraith).toBe(1.4);
    expect(ROAMING_FOLLOW_TAU_S.lake).toBe(0.8);
    setRoamingPresence('wraith', 1); setRoamingPresence('lake', 1); advance(1000);
    expect(getRoamingFollow('wraith')).toBeLessThan(getRoamingFollow('lake'));
  });
});

describe('言う人(pickAreaSpeaker)', () => {
  const nameOf = (i: number) => (i === JUN_ESCORT_INDEX ? 'ジュン' : `隊員${i}`);
  const sites = [{ id: 'base-0', soldierIndex: -1 }, { id: 'base-1', soldierIndex: 5 }, { id: 'base-2', soldierIndex: JUN_ESCORT_INDEX }];
  const base = { escorts: [] as { baseId: string; soldierIndex: number }[], baseSites: sites, sortieRoster: null as Record<string, number> | null, excludeJun: false, nameOf };
  it('①護衛に居ればその人', () => {
    expect(pickAreaSpeaker({ ...base, sector: 1, escorts: [{ baseId: 'base-1', soldierIndex: 3 }] })).toBe('隊員3');
  });
  it('②居なければ拠点に割り当てられた隊員', () => {
    expect(pickAreaSpeaker({ ...base, sector: 1 })).toBe('隊員5');
  });
  it('③それも無ければ出撃開始時の割り当て', () => {
    expect(pickAreaSpeaker({ ...base, sector: 0, sortieRoster: { 'base-0': 6, 'base-1': 2 } })).toBe('隊員6');
  });
  it('④取れない区域は名簿の先頭(ジュン除外)・それも無ければ0番=必ず名前', () => {
    expect(pickAreaSpeaker({ ...base, sector: 7, sortieRoster: { 'base-3': 4, 'base-1': 2 } })).toBe('隊員2');
    expect(pickAreaSpeaker({ ...base, sector: 7 })).toBe('隊員0');
    expect(pickAreaSpeaker({ ...base, sector: 7, baseSites: [] })).toBe('隊員0');
  });
  it('ステージ4ではジュンを除いて次の候補へ', () => {
    const esc = [{ baseId: 'base-2', soldierIndex: JUN_ESCORT_INDEX }];
    expect(pickAreaSpeaker({ ...base, sector: 2, escorts: esc, excludeJun: false })).toBe('ジュン');
    expect(pickAreaSpeaker({ ...base, sector: 2, escorts: esc, excludeJun: true, sortieRoster: { 'base-2': JUN_ESCORT_INDEX, 'base-0': 1 } })).toBe('隊員1');
    expect(pickAreaSpeaker({ ...base, sector: 2, escorts: esc, excludeJun: true })).toBe('隊員0');
  });
  it('出撃開始時の割り当ては最初の1回だけ控え、出撃ごとに消える', () => {
    resetRoamingPresence();
    noteSortieRoster([]);
    expect(getSortieRoster()).toBeNull();
    noteSortieRoster([{ baseId: 'base-0', soldierIndex: 4 }]);
    noteSortieRoster([{ baseId: 'base-0', soldierIndex: 9 }]);
    expect(getSortieRoster()).toEqual({ 'base-0': 4 });
    resetRoamingPresence();
    expect(getSortieRoster()).toBeNull();
  });
});

describe('2次の追従(臨界減衰のばね)', () => {
  it('速度0から動き出し、行き過ぎずに目標へ着く・大きな dt でも暴れない', () => {
    let s = { x: 0, v: 0 };
    s = stepCriticalSpring(s, 1, 1 / 60, 1);
    expect(s.x).toBeGreaterThan(0);
    expect(s.x).toBeLessThan(0.001); // 出だしはゆっくり(段差なし)
    for (let i = 0; i < 60 * 10; i++) { s = stepCriticalSpring(s, 1, 1 / 60, 1); expect(s.x).toBeLessThanOrEqual(1 + 1e-9); }
    expect(s.x).toBeGreaterThan(0.99);
    const big = stepCriticalSpring({ x: 0, v: 0 }, 1, 100, 1);
    expect(big.x).toBeCloseTo(1, 6);
  });
  it('dt=0 は動かない・刻みを変えても同じ所へ(厳密解)', () => {
    expect(stepCriticalSpring({ x: 0.3, v: 0.1 }, 1, 0, 1)).toEqual({ x: 0.3, v: 0.1 });
    let a = { x: 0, v: 0 }, b = { x: 0, v: 0 };
    for (let i = 0; i < 10; i++) a = stepCriticalSpring(a, 1, 0.1, 1);
    b = stepCriticalSpring(b, 1, 1, 1);
    expect(a.x).toBeCloseTo(b.x, 9);
    expect(a.v).toBeCloseTo(b.v, 9);
  });
});

describe('亡霊の暗さの目標', () => {
  it('気配0で1・気配1(交戦前)で0.75まで・交戦で0.5(今と同じ)', () => {
    expect(wraithDarkTarget(false, 0)).toBe(1);
    expect(wraithDarkTarget(false, 1)).toBe(0.75);
    expect(wraithDarkTarget(false, 0.5)).toBe(0.875);
    expect(wraithDarkTarget(true, 0)).toBe(0.5);
    expect(wraithDarkTarget(true, 1)).toBe(0.5);
    for (let p = 0; p <= 1; p += 0.1) expect(wraithDarkTarget(false, p)).toBeGreaterThanOrEqual(0.75);
  });
});

describe('湖の気配の雨', () => {
  it('雨の強さ: p=0 で0・p=0.6 から本降り(みぞれの帯)・渦で2.5倍まで(m² 寄り)・雪の出撃は1.5倍まで', () => {
    expect(presenceRainLevel(0)).toBe(0);
    expect(presenceRainLevel(0.6)).toBe(RAIN_INTENSITY_HIGH_MIN);
    expect(presenceRainLevel(1)).toBe(RAIN_INTENSITY_HIGH_MIN);
    expect(presenceRainLevel(1, 1)).toBeCloseTo(RAIN_INTENSITY_HIGH_MIN * 2.5, 9);
    expect(presenceRainLevel(1, 0.5)).toBeCloseTo(RAIN_INTENSITY_HIGH_MIN * (1 + 1.5 * 0.25), 9);
    expect(presenceRainLevel(1, 0, true)).toBeCloseTo(RAIN_INTENSITY_HIGH_MIN * SNOW_PRESENCE_RAIN_MUL, 9);
    expect(presenceRainP(0.3)).toBeCloseTo(0.5, 9);
    expect(maelRainK(0.5)).toBe(0.25);
  });
  it('雨の量の息: 風の息で ±25% の中', () => {
    let lo = Infinity, hi = -Infinity;
    for (let t = 0; t < 120000; t += 50) { const b = rainBreath(t); lo = Math.min(lo, b); hi = Math.max(hi, b); }
    expect(lo).toBeGreaterThanOrEqual(0.75 - 1e-9);
    expect(hi).toBeLessThanOrEqual(1.25 + 1e-9);
    expect(hi - lo).toBeGreaterThan(0.2);
  });
  it('みぞれの帯: 雪が残っているうちに雨が混じり始める', () => {
    expect(presenceRainP(0.3)).toBeGreaterThan(0);
    expect(presenceSnowK(0.3)).toBe(1);
    expect(presenceSnowK(0.7)).toBeGreaterThan(0);
    expect(presenceRainP(0.7)).toBe(1);
  });
  it('既に雨の出撃は大きい方(足し算しない)', () => {
    expect(combineRainLevel(2, 1)).toBe(2);
    expect(combineRainLevel(0.1, 3)).toBe(3);
  });
  it('ゲート: 湖が出ていない出撃では何もしない', () => {
    expect(presenceRainOn(false, 1, 1)).toBe(false);
    expect(presenceRainOn(false, 0.5, 0)).toBe(false);
    expect(presenceRainOn(true, 0, 0)).toBe(false);
    expect(presenceRainOn(true, 0.01, 0)).toBe(true);
    expect(presenceRainOn(true, 0, 0.2)).toBe(true);
  });
  it('snowK = 1 − smoothstep(0.4, 1, p)(p=1 で雪0・離れれば戻る)', () => {
    expect(presenceSnowK(0)).toBe(1);
    expect(presenceSnowK(0.4)).toBe(1);
    expect(presenceSnowK(0.7)).toBeCloseTo(0.5, 9);
    expect(presenceSnowK(1)).toBe(0);
    expect(presenceSnowK(2)).toBe(0);
    expect(presenceSnowK(-1)).toBe(1);
  });
  it('雪の消え方: 粒ごとのしきい値を snowK が下回った粒だけ、約0.5秒で消える(数が減る)', () => {
    const th = Array.from({ length: 200 }, (_, i) => snowMoteThreshold(i, 0));
    for (const t of th) { expect(t).toBeGreaterThan(0); expect(t).toBeLessThan(1); }
    expect(snowMoteThreshold(5, 0)).toBe(snowMoteThreshold(5, 0)); // 粒ごとに固定
    const alive = (k: number) => th.filter(t => k > t).length;
    expect(alive(1)).toBe(200);
    expect(alive(0)).toBe(0);
    expect(alive(0.5)).toBeGreaterThan(70);
    expect(alive(0.5)).toBeLessThan(130);
    let f = 1;
    f = stepSnowMoteFade(f, false, 0.25); expect(f).toBeCloseTo(0.5, 9);
    f = stepSnowMoteFade(f, false, 0.25); expect(f).toBe(0);
    f = stepSnowMoteFade(f, true, 0.5); expect(f).toBe(1);
    expect(snowMoteAlpha(0)).toBe(0); expect(snowMoteAlpha(1)).toBe(1); expect(snowMoteAlpha(0.5)).toBe(0.5);
    expect(snowMoteAlpha(0.1)).toBeLessThan(0.1); // 加減速つき
  });
  it('メイルシュトロームの激しい雨: m=0 で今のまま・m=1 で上限 360/1フレーム14・速く・斜めを強く・m² 寄り・薄膜は最大0.18', () => {
    expect(maelRainBoost(0.5).maxDrops).toBe(Math.round(RAIN_MAX + 200 * 0.25));
    expect(maelRainBoost(0)).toEqual({ maxDrops: RAIN_MAX, perFrame: RAIN_SPAWN_PER_FRAME, fallMul: 1, lenMul: 1, slantMul: 1 });
    const b = maelRainBoost(1);
    expect(b.maxDrops).toBe(RAIN_MAX + 200);
    expect(b.perFrame).toBe(RAIN_SPAWN_PER_FRAME + 8);
    expect(b.fallMul).toBe(1.5);
    expect(b.slantMul).toBe(2);
    expect(b.slantMul).toBeGreaterThan(0);
    expect(maelVeilAlpha(0)).toBe(0);
    expect(maelVeilAlpha(1)).toBe(MAEL_VEIL_ALPHA_MAX);
    expect(MAEL_VEIL_ALPHA_MAX).toBe(0.18);
  });
});

describe('宇宙飛行群の残骸の間隔', () => {
  it('FAR では約4秒・NEAR 以内は今の間隔(1〜1.5秒)・間は単調に補間', () => {
    expect(astroRainGapMs(0, () => 0.5)).toBe(ASTRO_RAIN_FAR_GAP_MS);
    expect(astroRainGapMs(1, () => 0)).toBeCloseTo(ASTRO_RAIN_GAP_MIN_MS, 9);
    expect(astroRainGapMs(1, () => 0.999999)).toBeCloseTo(ASTRO_RAIN_GAP_MAX_MS, 2);
    let prev = Infinity;
    for (let p = 0; p <= 1; p += 0.1) { const g = astroRainGapMs(p, () => 0.5); expect(g).toBeLessThanOrEqual(prev); prev = g; }
  });
  const run = (astroAt: { x: number; y: number }, presence: number | undefined, ms: number) => {
    const st: AstroRainState = { nextAt: 0, seq: 0 };
    let pieces: ReturnType<typeof astroRainStep> = [];
    let n = 0;
    for (let gt = 0; gt <= ms; gt += 50) {
      const next = astroRainStep(pieces, astroAt, { x: 0, y: 0 }, () => true, gt, () => 0.5, st, presence);
      n += next.filter(p => !pieces.some(q => q.id === p.id)).length;
      pieces = next;
    }
    return n;
  };
  it('FAR の外(気配0)では降らない・FAR の内は降る(護衛が見つけても遠くでは増えない=距離だけ)', () => {
    expect(run({ x: 1900, y: 0 }, 0, 20000)).toBe(0);
    expect(run({ x: 1500, y: 0 }, undefined, 20000)).toBe(0); // 気配を渡さない=今のまま
    const sparse = run({ x: 1700, y: 0 }, 0.05, 20000);
    const dense = run({ x: 1100, y: 0 }, 0.9, 20000);
    expect(sparse).toBeGreaterThan(0);
    expect(dense).toBeGreaterThan(sparse);
  });
  it('NEAR 以内は今と同じ(気配を渡しても渡さなくても同じ数)', () => {
    expect(run({ x: 600, y: 0 }, 1, 20000)).toBe(run({ x: 600, y: 0 }, undefined, 20000));
  });
});

describe('湖の置き場所(画面外・本番の徘徊の湖)', () => {
  const sizes = [{ w: 430, h: 932 }, { w: 375, h: 667 }, { w: 1920, h: 1080 }];
  const mk = (w: number, h: number, zoom: number, vx = 0, extra: Partial<LakePlacementInput> = {}): LakePlacementInput => {
    const camera = { x: -w / 2, y: -h / 2 };
    const vp = { width: w, height: h };
    return {
      px: 0, py: 0, viewW: w, viewH: h, vx, vy: 0, ctx: OPEN, rng: () => 0.9,
      offscreen: {
        minEdgePx: ROAMING_LAKE_SPAWN_MIN_EDGE_PX,
        seen: (x, y) => isPointInZoomedViewport(x, y, camera, vp, zoom),
        viewRect: zoomedViewportBounds(camera, vp, zoom),
      },
      ...extra,
    };
  };
  for (const { w, h } of sizes) {
    for (const zoom of [1, 0.4]) {
      it(`${w}×${h}・ズーム${zoom}: 映らない・縁まで FAR+300 以上・北に置かない`, () => {
        for (const vx of [0, 300, -300]) {
          const inp = mk(w, h, zoom, vx);
          const p = lakePlacement(inp);
          expect(p.offscreen).toBe(true);
          expect(lakeEdgeDistance(p, 0, 0)).toBeGreaterThanOrEqual(ROAMING_LAKE_SPAWN_MIN_EDGE_PX - 1e-6);
          const { rx, ry } = lakeRadii(p.r);
          for (let k = 0; k < 64; k++) { // 16点より細かく見ても映らない
            const a = (k / 64) * Math.PI * 2;
            expect(inp.offscreen!.seen(p.cx + Math.cos(a) * rx, p.cy + Math.sin(a) * ry)).toBe(false);
          }
          // 北(奥)へは置かない: 中心はいつも今の置き方と同じ高さか、それより南
          const cur = lakePlacement({ ...inp, offscreen: undefined });
          expect(p.cy).toBeGreaterThanOrEqual(cur.cy - 1e-6);
        }
      });
    }
  }
  it('横へ進んでいる時は進む向きを先に試す', () => {
    expect(lakePlacement(mk(430, 932, 1, 300)).cx).toBeGreaterThan(0);
    expect(lakePlacement(mk(430, 932, 1, -300)).cx).toBeLessThan(0);
  });
  it('縁の点は16点', () => { expect(LAKE_OFFSCREEN_EDGE_POINTS).toBe(16); });
  it('置けない時(どこも映る)は今の置き方に戻す', () => {
    const inp = mk(430, 932, 1, 0);
    const p = lakePlacement({ ...inp, offscreen: { ...inp.offscreen!, seen: () => true } });
    const cur = lakePlacement({ ...inp, offscreen: undefined });
    expect(p.offscreen).toBe(false);
    expect({ cx: p.cx, cy: p.cy }).toEqual({ cx: cur.cx, cy: cur.cy });
  });
  it('強制の湖(対策室・ボスメーカー・?lakenow=1 = offscreen を渡さない)は今の置き方のまま', () => {
    const inp = mk(430, 932, 1, 0);
    const p = lakePlacement({ ...inp, offscreen: undefined });
    expect(p.offscreen).toBe(false);
    expect(p.cy).toBeGreaterThan(0);
    expect(lakeEdgeDistance(p, 0, 0)).toBeLessThan(ROAMING_LAKE_SPAWN_MIN_EDGE_PX);
  });
  it('湖の FAR の外に出る=出た時は雨が降っていない', () => {
    const p = lakePlacement(mk(430, 932, 1, 0));
    const lord = enemy('lake-lord', p.cx, p.cy);
    expect(computeRoamingPresence({ enemies: [lord], player: PLAYER, lake: p }).lake).toBe(0);
    expect(ROAMING_LAKE_SPAWN_MIN_EDGE_PX).toBe(ROAMING_LAKE_FAR_PX + 300);
    expect(ROAMING_LAKE_NEAR_PX).toBeLessThan(ROAMING_LAKE_FAR_PX);
  });
});
