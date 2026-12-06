// DPSシミュレーションの「場」(research/DPS_SIM_PLAN.md 発注書「場」・監査の反映 3/8/10/11)。
//
// useGameLoop の1歩ごと(gameTime を進めた直後)に1回呼ばれ、**本編の入力の関数をそのまま叩く**だけ:
//  - プレイヤーは区域の帯の中央に置いて動かさない(技の踏み込み・一閃の走りの間だけは本物どおり動き、終わったら戻す)。
//  - 被弾はしない(damagePlayer の入口で止めている)。体力は設定の割合で固定。
//  - 弾の予備は無限(弾倉とリロードは本物どおり)。
//  - 近接は「射程に敵が居れば振る」= beginMeleeSwing(指を離した時と同じ入口)。
//  - 特殊操作(刀の一閃・格闘の技/気功)は、間隔=その技の最小の間隔(待ち明け)÷0.7(=最適の7割の頻度)。
//  - カウンターは、来た攻撃(ボットと同じ脅威の見つけ方)の7割で、本編の入力の関数(beginMeleeSwing)を押す。
//  - 近接に届かず10秒居座る雑魚は記録から外して消す(数は記録・監査の反映 7)。
// ダメージ・湧き・敵の体力の式には一切触れない(受け入れ条件1)。
import {
  useGameStore, isKatanaMode, isBrawlerMode, isWhipMode, meleeReachOf, KATANA_DASH_DISTANCE,
  MELEE_RADIUS, enemyMeleeDist,
} from '../store/gameStore';
import { AMMO_FIELD, getActiveGun, getGuns, gunEffectiveRangePx } from './weaponUtils';
import { isCorpse, isBossType, isPumpkinTier, activeAreaThresholds } from './enemyUtils';
import { setDpsSimMoveInput, type DpsSimMoveInput } from './dpsSimFlag';
import { isBrawlerBusy, brawlerTechCost } from './brawler';
import { createCounterThreatState, decideCounterReaction, type CounterThreatState } from './playtestBot';
import type { AmmoType, Enemy } from '../types/game';

/** 居座りの判定(監査の反映 7): 当たらないまま10秒。 */
export const DPS_SIM_SQUAT_MS = 10_000;

/** 区域の帯の中央の距離(湧きの半径が帯からはみ出さない位置=監査の反映 3)。区域4(深層域)は境界の外側 1500。 */
export const dpsSimAreaAnchorDist = (area: number, thresholds: readonly number[] = activeAreaThresholds()): number => {
  const a = Math.max(0, Math.min(4, Math.floor(area)));
  if (a === 0) return thresholds[0] / 2;
  if (a >= 4) return thresholds[3] + 1500;
  return (thresholds[a - 1] + thresholds[a]) / 2;
};

/** 寄る時の入力(8方向)。向きの成分が 0.38(≒22.5°の帯)を超えた軸だけ押す。純関数。 */
export const dpsSimChaseInput = (ux: number, uy: number): DpsSimMoveInput => ({
  up: uy < -0.38, down: uy > 0.38, left: ux < -0.38, right: ux > 0.38,
});
/**
 * 寄るか(縁どうしの距離 dist と、保ちたい射程 range)。射程の8割より遠ければ寄る・内側なら止まる(下がらない=被弾しないので)。純関数。
 */
export const dpsSimShouldChase = (dist: number, range: number): boolean => dist > range * 0.8;
/** ボスの区分(dpsSim の計測と同じ: 強個体=パンプキン級とハンターは雑魚の側)。 */
export const isDpsSimBossLike = (e: Pick<Enemy, 'type'>): boolean => isBossType(e.type) && e.type !== 'hunter' && !isPumpkinTier(e.type);

/** 特殊操作1つ分の回し方(待ち明けを観測し、待ちの長さ÷0.7 の間隔で出す)。純関数の状態機械。 */
export interface SpecialCadence { lastFireAt: number | null; readyAt: number | null }
export const createSpecialCadence = (): SpecialCadence => ({ lastFireAt: null, readyAt: null });
/**
 * 今この技を出すか。`ready`=本編がいま受け付ける状態か。rate=最適に対する頻度(0.7)。
 * 1回目は待ち明け次第。以降は「前回 → 待ち明け」の長さ(=最小の間隔)÷rate が経ってから。
 */
export const specialCadenceDue = (c: SpecialCadence, now: number, ready: boolean, rate: number): boolean => {
  if (!ready) return false;
  if (c.lastFireAt === null) return true;
  if (c.readyAt === null) c.readyAt = now;
  const minInterval = Math.max(1, c.readyAt - c.lastFireAt);
  return now >= c.lastFireAt + minInterval / Math.max(0.01, rate);
};
export const noteSpecialFired = (c: SpecialCadence, now: number): void => { c.lastFireAt = now; c.readyAt = null; };

export interface DpsSimDriverOpts {
  anchorX: number;
  anchorY: number;
  hpFrac: number;
  autoSpecials: boolean;
  /** 特殊操作の頻度(最適の何割か)。 */
  skillRate: number;
  /** カウンターを狙う割合。 */
  counterRate: number;
  /** 居座りで外した時に呼ぶ(計測へ数を渡す)。 */
  onSquatRemoved?: (e: Enemy) => void;
  /** ボスとの間合い: chase=主力の射程に収まるよう寄る(既定)/ fixed=動かない / close=武器に関係なく近接の距離まで張り付く。 */
  bossEngage?: 'fixed' | 'chase' | 'close';
  /** 雑魚(研究所の置き敵)へ寄るか。true の間は居座りの掃除をしない(こちらから行く)。 */
  mobChase?: boolean;
  /** 2丁目の持ち替え(onEmpty=弾倉が空になったら弾の入ったもう1丁を構える)。 */
  gunSwap?: 'none' | 'onEmpty';
}

/** そのビルドの主力の射程(刀・格闘・鞭=近接の届く距離 / それ以外=構えた銃の射程。銃が無ければ近接)。 */
export const dpsSimMainRange = (p: Parameters<typeof meleeReachOf>[0]): { kind: 'melee' | 'gun'; px: number } => {
  if (isKatanaMode(p) || isBrawlerMode(p) || isWhipMode(p)) return { kind: 'melee', px: meleeReachOf(p) };
  const gun = getActiveGun(p);
  return gun ? { kind: 'gun', px: gunEffectiveRangePx(gun) } : { kind: 'melee', px: meleeReachOf(p) };
};

/**
 * 張り付き(bossEngage='close')で保つ距離=ボスの当たり判定の縁から、近接の届く距離(MELEE_RADIUS=指を離した時の振り・カウンターの届く距離)。
 * 武器に関係なくこの距離まで寄る(近距離の技を誘うため)。
 */
export const DPS_SIM_CLOSE_RANGE_PX = MELEE_RADIUS;
/**
 * ボスへ寄る時に保つ射程。close=武器に関係なく DPS_SIM_CLOSE_RANGE_PX / それ以外=主力の射程。純関数。
 * (fixed はそもそも寄らないので呼ばれないが、値は主力の射程を返す。)
 */
export const dpsSimBossEngageRange = (
  engage: DpsSimDriverOpts['bossEngage'], main: { kind: 'melee' | 'gun'; px: number },
): { kind: 'melee' | 'gun' | 'close'; px: number } =>
  engage === 'close' ? { kind: 'close', px: DPS_SIM_CLOSE_RANGE_PX } : main;

interface DriverState {
  opts: DpsSimDriverOpts;
  katana: SpecialCadence;
  brawler: SpecialCadence;
  /** 格闘の技を出した直後、まだ動作中か(待ち明けの観測用)。 */
  brawlerWasBusy: boolean;
  counter: CounterThreatState;
  /** カウンターの7割を決める積み上げ(乱数を使わない=同じ設定なら同じ結果)。 */
  counterAcc: number;
  /** 敵ごとの最後に体力が減った時刻(gameTime)・初めて見た時刻。 */
  lastHurt: Map<string, { seenAt: number; lastHitAt: number; hp: number }>;
  counterPresses: number;
  specials: { katana: number; brawlerTech: number };
  /** 寄った歩数(ボス/雑魚)・動いた距離・持ち替えの回数。 */
  chase: { bossSteps: number; mobSteps: number; movedPx: number; lastX: number | null; lastY: number | null; range: { kind: string; px: number } | null };
  gunSwaps: number;
}
let drv: DriverState | null = null;

export const beginDpsSimDriver = (opts: DpsSimDriverOpts): void => {
  drv = {
    opts, katana: createSpecialCadence(), brawler: createSpecialCadence(), brawlerWasBusy: false,
    counter: createCounterThreatState(), counterAcc: 0, lastHurt: new Map(), counterPresses: 0,
    specials: { katana: 0, brawlerTech: 0 },
    chase: { bossSteps: 0, mobSteps: 0, movedPx: 0, lastX: null, lastY: null, range: null },
    gunSwaps: 0,
  };
};
export const endDpsSimDriver = (): void => { drv = null; setDpsSimMoveInput(null); };
export interface DpsSimDriverStats {
  counterPresses: number; katanaIssen: number; brawlerTech: number;
  chase: { bossSteps: number; mobSteps: number; movedPx: number; range: { kind: string; px: number } | null };
  gunSwaps: number;
}
export const dpsSimDriverStats = (): DpsSimDriverStats => ({
  counterPresses: drv?.counterPresses ?? 0, katanaIssen: drv?.specials.katana ?? 0, brawlerTech: drv?.specials.brawlerTech ?? 0,
  chase: { bossSteps: drv?.chase.bossSteps ?? 0, mobSteps: drv?.chase.mobSteps ?? 0, movedPx: drv?.chase.movedPx ?? 0, range: drv?.chase.range ?? null },
  gunSwaps: drv?.gunSwaps ?? 0,
});
/**
 * 走らせたまま場の設定を差し替える(DPS部屋のその場の設定・updateDpsSim)。置き場所はそのまま。
 * resetStats=true なら技の間隔の観測・居座りの記録・数え(カウンター/特殊操作/寄った歩/持ち替え)を出撃直後と同じ0へ戻す(計測の区切り)。
 */
export const updateDpsSimDriverOpts = (patch: Partial<Omit<DpsSimDriverOpts, 'anchorX' | 'anchorY'>>, resetStats: boolean): void => {
  const d = drv;
  if (!d) return;
  d.opts = { ...d.opts, ...patch };
  if (!resetStats) return;
  d.katana = createSpecialCadence(); d.brawler = createSpecialCadence(); d.brawlerWasBusy = false;
  d.counter = createCounterThreatState(); d.counterAcc = 0; d.lastHurt = new Map(); d.counterPresses = 0;
  d.specials = { katana: 0, brawlerTech: 0 };
  d.chase = { bossSteps: 0, mobSteps: 0, movedPx: 0, lastX: null, lastY: null, range: null };
  d.gunSwaps = 0;
};
/** 置き場所を変える(出撃の直後に区域の帯の中央へ)。 */
export const setDpsSimAnchor = (x: number, y: number): void => { if (drv) { drv.opts.anchorX = x; drv.opts.anchorY = y; } };

const enemyCenter = (e: Enemy): { x: number; y: number } => ({ x: e.x + e.width / 2, y: e.y + e.height / 2 });

/** useGameLoop が gameTime を進めた直後に1回呼ぶ。sim でなければ drv=null で即 return。 */
export const dpsSimDriverStep = (gameTime: number): void => {
  const d = drv;
  if (!d) return;
  const store = useGameStore.getState();
  const now = Date.now();
  let p = store.player;

  // ── 寄る(ボス=主力の射程まで / 研究所=置き敵へ)。被弾はしない。動いた分は置き場所に取り込む ─────────────
  let chasing = false;
  {
    const pcx0 = p.x + p.width / 2, pcy0 = p.y + p.height / 2;
    if (d.chase.lastX !== null && d.chase.lastY !== null) d.chase.movedPx += Math.hypot(p.x - d.chase.lastX, p.y - d.chase.lastY);
    d.chase.lastX = p.x; d.chase.lastY = p.y;
    const live = store.enemies.filter(e => !isCorpse(e) && e.health > 0);
    // ボス=起きている物だけ(研究所に置かれた眠っている偶像へは寄らない)。雑魚へ寄るのはボス以外だけ。
    const bosses = d.opts.bossEngage !== 'fixed' ? live.filter(e => isDpsSimBossLike(e) && !e.dormant) : [];
    const pool = bosses.length > 0 ? bosses : d.opts.mobChase ? live.filter(e => !isDpsSimBossLike(e)) : [];
    let tgt: Enemy | null = null, tgtD = Infinity;
    for (const e of pool) {
      const ddx = Math.max(0, Math.abs(e.x + e.width / 2 - pcx0) - e.width / 2);
      const ddy = Math.max(0, Math.abs(e.y + e.height / 2 - pcy0) - e.height / 2);
      const dd = Math.hypot(ddx, ddy);
      if (dd < tgtD) { tgtD = dd; tgt = e; }
    }
    if (tgt && bosses.length > 0 && d.opts.bossEngage === 'close') {
      // 張り付き: 武器に関係なく、ボスの当たり判定の縁(近接の判定と同じ測り方)から近接の距離まで寄り、ボスが動いても追い続ける。
      const r = dpsSimBossEngageRange('close', dpsSimMainRange(p));
      d.chase.range = { kind: r.kind, px: r.px };
      chasing = true;
      if (dpsSimShouldChase(enemyMeleeDist(pcx0, pcy0, tgt), r.px)) {
        const tc = enemyCenter(tgt);
        const l = Math.hypot(tc.x - pcx0, tc.y - pcy0) || 1;
        setDpsSimMoveInput(dpsSimChaseInput((tc.x - pcx0) / l, (tc.y - pcy0) / l));
        d.chase.bossSteps++;
      } else setDpsSimMoveInput(null);
    } else if (tgt) {
      const main = dpsSimMainRange(p);
      // 研究所の置き敵は視界(起床)まで寄る=眠ったままでは当たらない。
      const range = bosses.length === 0 && tgt.dormant ? Math.min(main.px, 150) : main.px;
      d.chase.range = { kind: main.kind, px: range };
      chasing = true; // 寄る相手が居る間は置き場所を固定しない(戻さない)
      if (dpsSimShouldChase(tgtD, range)) {
        const tc = enemyCenter(tgt);
        const l = Math.hypot(tc.x - pcx0, tc.y - pcy0) || 1;
        setDpsSimMoveInput(dpsSimChaseInput((tc.x - pcx0) / l, (tc.y - pcy0) / l));
        if (bosses.length > 0) d.chase.bossSteps++; else d.chase.mobSteps++;
      } else setDpsSimMoveInput(null);
    } else setDpsSimMoveInput(null);
    if (chasing) { d.opts.anchorX = p.x; d.opts.anchorY = p.y; }
  }

  // ── 置き場所・体力・弾 ──────────────────────────────────────────────
  const moving = chasing || (p.katanaDashUntil ?? 0) > now || (p.lungeUntil ?? 0) > now || (p.wireDashUntil ?? 0) > now
    || (p.wireHopUntil ?? 0) > now || isBrawlerBusy(p.brawler);
  const hp = Math.max(1, Math.round(p.maxHealth * d.opts.hpFrac));
  const patch: Partial<typeof p> = {};
  if (!moving && (p.x !== d.opts.anchorX || p.y !== d.opts.anchorY || p.vx !== 0 || p.vy !== 0)) {
    patch.x = d.opts.anchorX; patch.y = d.opts.anchorY; patch.vx = 0; patch.vy = 0;
  }
  if (p.health !== hp) patch.health = hp;
  for (const t of Object.keys(AMMO_FIELD) as AmmoType[]) {
    const f = AMMO_FIELD[t];
    const max = p.growthAmmoMax?.[t] ?? 0;
    if (max > 0 && p[f] < max) patch[f] = max;
  }
  if (Object.keys(patch).length > 0) {
    useGameStore.setState(s => ({ player: { ...s.player, ...patch } }));
    p = useGameStore.getState().player;
  }

  // ── 居座りの掃除 ──────────────────────────────────────────────────
  const enemies = useGameStore.getState().enemies;
  const seen = new Set<string>();
  for (const e of enemies) {
    if (isCorpse(e) || e.health <= 0) continue;
    seen.add(e.id);
    const rec = d.lastHurt.get(e.id);
    if (!rec) { d.lastHurt.set(e.id, { seenAt: gameTime, lastHitAt: gameTime, hp: e.health }); continue; }
    if (e.health < rec.hp) rec.lastHitAt = gameTime;
    rec.hp = e.health;
    if (!d.opts.mobChase && !isBossType(e.type) && !e.fixed && gameTime - rec.lastHitAt >= DPS_SIM_SQUAT_MS) {
      d.opts.onSquatRemoved?.(e);
      useGameStore.getState().removeEnemy(e.id);
      d.lastHurt.delete(e.id);
    }
  }
  for (const id of [...d.lastHurt.keys()]) if (!seen.has(id)) d.lastHurt.delete(id);

  // ── 2丁目の持ち替え(onEmpty: 構えた銃の弾倉が空で、もう1丁に弾が入っていれば構える=HUDの銃の枠を押す) ─────────
  if (d.opts.gunSwap === 'onEmpty') {
    const pp = useGameStore.getState().player;
    const act = getActiveGun(pp);
    if (act && !act.noAmmo && (act.magazine ?? 0) <= 0) {
      const other = getGuns(pp).find(w => w.id !== act.id && (w.noAmmo || (w.magazine ?? 0) > 0));
      if (other) { useGameStore.getState().setActiveWeapon(other.id); d.gunSwaps++; }
    }
  }

  // ── 狙う相手(一番近い生きている敵) ──────────────────────────────────
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  let best: Enemy | null = null;
  let bestD = Infinity;
  for (const e of useGameStore.getState().enemies) {
    if (isCorpse(e) || e.health <= 0 || e.dormant) continue;
    const c = enemyCenter(e);
    const dist = Math.hypot(c.x - pcx, c.y - pcy) - Math.max(e.width, e.height) / 2;
    if (dist < bestD) { bestD = dist; best = e; }
  }
  if (!best) return;
  const bc = enemyCenter(best);
  const dl = Math.hypot(bc.x - pcx, bc.y - pcy) || 1;
  const ux = (bc.x - pcx) / dl, uy = (bc.y - pcy) / dl;
  if (!p.lastDirection || Math.abs(p.lastDirection.x - ux) > 1e-3 || Math.abs(p.lastDirection.y - uy) > 1e-3) {
    store.setLastDirection({ x: ux, y: uy });
  }
  const st = useGameStore.getState();

  // ── 特殊操作(最適の7割) ─────────────────────────────────────────────
  if (d.opts.autoSpecials) {
    if (isKatanaMode(p) && bestD <= KATANA_DASH_DISTANCE) {
      const ready = now >= (p.katanaDashCooldownEnd ?? 0) && now >= (p.katanaRecoveryUntil ?? 0);
      if (specialCadenceDue(d.katana, now, ready, d.opts.skillRate) && st.triggerKatanaDash(ux, uy)) {
        noteSpecialFired(d.katana, now);
        d.specials.katana++;
      }
    }
    if (isBrawlerMode(p)) {
      const busy = isBrawlerBusy(p.brawler);
      const pts = p.brawler?.points ?? 0;
      // 地割り(↓)が払えれば地割り、気功(←)が払えれば気功。払えない間は「待ち明け」ではない。
      const stompCost = brawlerTechCost('stomp');
      const kikoCost = brawlerTechCost('kiko');
      const kind: 'stomp' | 'kiko' | null = pts >= stompCost ? 'stomp' : pts >= kikoCost ? 'kiko' : null;
      if (specialCadenceDue(d.brawler, now, !busy && kind !== null && bestD <= meleeReachOf(p) * 2.5, d.opts.skillRate)) {
        const fired = kind === 'stomp' ? st.brawlerTech(0, 1) : st.brawlerTech(-1, 0);
        if (fired) { noteSpecialFired(d.brawler, now); d.specials.brawlerTech++; }
      }
    }
  }

  // ── カウンター(来た攻撃の7割) ───────────────────────────────────────
  // ボットと同じ脅威の見つけ方(decideCounterReaction)。試行の抽選だけを積み上げに差し替えて、ちょうど counterRate の割合にする。
  const s2 = useGameStore.getState();
  const counterCdOnGameClock = (s2.player.counterCooldownEnd ?? 0) - now + gameTime;
  const rand = (): number => {
    d.counterAcc += d.opts.counterRate;
    if (d.counterAcc >= 1) { d.counterAcc -= 1; return 0; }
    return 1;
  };
  const wantsCounter = decideCounterReaction('standard', d.counter, pcx, pcy, s2.enemies, s2.projectiles, gameTime, counterCdOnGameClock, rand, 'skilled');
  if (wantsCounter) {
    if (s2.beginMeleeSwing()) d.counterPresses++;
    return;
  }

  // ── 通常の近接: 射程に敵が居れば振る ──────────────────────────────────
  if (s2.player.weapons.some(w => w.isMelee) || isKatanaMode(s2.player) || isBrawlerMode(s2.player)) {
    if (bestD <= meleeReachOf(s2.player)) s2.beginMeleeSwing();
  }
};
