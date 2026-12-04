// 武器の技(熟練度10・research/WEAPON_TECHNIQUES.md §1・§1b・§2・§5)の出撃中の進行。
// 入力(タッチ=VirtualJoystick / PC・パッド=pcPress)が押す・離すを呼び、useGameLoop が毎フレーム tickGunTech を呼ぶ。
// 判定の中身(出せるか・溜め・離しの種類・各技の数値)は utils/weaponTechniques.ts の純関数。ここは store を読んで技を出すだけ。
//
// ★溜めの状態はこのモジュールの中に持つ(毎フレーム store に書かない=CLAUDE.md React re-render discipline)。
//   store に書くのは技を出した瞬間(弾・弾倉・再使用の時刻)だけ。描画(pixiScene)は getGunTechView() を読むだけ。
// ★スローは出さない(STAY GOLD だけが例外=第2便)。慣性: 弾・爆発・押し返しは既存の物(加減速つき)を使う。
import { playSfx } from '../audio/audioManager';
import { useGameStore, isBrawlerMode, isMeleeOnlyMode, skillOutgoingDamageMult, skillBloodAwakenDamageMult } from '../store/gameStore';
import type { Player, Projectile, Weapon } from '../types/game';
import {
  WT_BURST_INTERVAL_MS, WT_BURST_SPEED_MULT, WT_FINISHING_MULT, WT_IMPACT_RADIUS_PX, WT_GROUND_RADIUS_PX, WT_GROUND_PUSH_MULT,
  WT_QUICK_SWAP_RELOAD_MULT, WT_CURSE_RADIUS_PX, WT_CURSE_PUSH_MULT, WT_FAST_SCAN_MS, type WeaponTechniqueKey,
} from '../data/weaponTechniques';
import {
  gunTechUsable, gunTechCdReady, gunTechNextReadyAt, gunTechUsesAmmo, gunTechPress, gunTechTick, gunTechReleaseKind,
  gunTechHoldsFire, gunTechAimMoved, gunTechStanceDepth, headshotStage, headshotMult, burstFanOffsets, rotateDir,
  type GunTechCharge, type GunTechChargeCtx, type GunTechRelease,
} from './weaponTechniques';
import {
  getActiveGun, isReloading, aimDirection, computeShotDirections, projectileFlightStats, gunShotBaseDamage, gunShotCritChance,
  weaponAfterGunShot, effectiveReloadMs, gunFireSfxKey, gunReloadSfxKey, EYE_LASER_WEAPON_KEY,
} from './weaponUtils';
import { gunMasteryKeyOfWeaponKey, type MasteryKey } from '../data/mastery';
import { masteryMultOf } from './mastery';
import { recoilSpecForWeapon } from './combatFeel';
import { playerAutoFireAllowed } from './autoFireToggle';
import { isAimableEnemy } from './brawler';
import { counterOpportunityOpen } from './playerTraits';
import { GLOW_R_XS, GLOW_R_S } from './glowTiers';

// ── モジュールの状態(ラン単位) ──
let charge: GunTechCharge | null = null;
/** 溜めが消えた・離した時の構えの深さ(絵が加減速つきで戻す起点)。 */
let stanceEnd: { at: number; sink: number } | null = null;
/** 溜めを入れ替える(消える時は構えの戻りの起点を残す)。 */
const setCharge = (next: GunTechCharge | null): void => {
  if (charge && next !== charge && (!next || next.dead)) {
    const now = Date.now();
    const sink = gunTechStanceDepth(charge, null, now);
    stanceEnd = sink > 0.001 ? { at: now, sink } : stanceEnd;
  }
  charge = next;
};
/** 全弾発射の撃ち出し待ち(gameTime)。 */
interface BurstQueue { gunId: string; gunKey: string; dir: { x: number; y: number }; offsets: number[]; i: number; nextAt: number }
let burst: BurstQueue | null = null;
/** 高速スキャンの間(gameTime)。seq=何回目(拍の番号を重ねない)。 */
let scanBoost: { at: number; until: number; seq: number } | null = null;
let scanBoostSeq = 0;
/** 呪い殺すの頼み(newGunsTick の衛星弾の進行が次の step で爆ぜさせる)。 */
let curseRequested = false;
/** 技(または何も出さない離し)を出した離しの時刻(実時間)。衛星弾の「離した瞬間に放つ」をこの離しでは出さない。 */
let releaseConsumedAt = -Infinity;
/** 衛星弾の回っている数(newGunsTick が毎 step 書く)。 */
let orbitCount = 0;
let lastGameTime = -1;

/** テスト・新しいランで片付ける。 */
export const resetGunTechRun = (): void => {
  charge = null; stanceEnd = null; burst = null; scanBoost = null; scanBoostSeq = 0; curseRequested = false; releaseConsumedAt = -Infinity; orbitCount = 0; lastGameTime = -1;
};

// ── 読み口 ──
/** 描画が読む(溜めの光・ヘッドショットの段階メーター)。 */
export const getGunTechView = (): { charge: GunTechCharge | null } => ({ charge });
/** 溜めの構えの深さ(0..1・描画が体を沈める)。 */
export const gunTechStanceSink = (now = Date.now()): number => gunTechStanceDepth(charge, stanceEnd, now);
/** 溜め中=オート射撃を止める(useGameLoop の構えている銃の経路と newGunsTick)。 */
export const isGunTechHoldingFire = (now = Date.now()): boolean => gunTechHoldsFire(charge, now) || burst !== null; // 全弾発射の撃ち出しの間も止める(弾を取り合わない)
/** 高速スキャンの間(newGunsTick が拍の番号に使う)。 */
export const gunTechScanBoost = (): { at: number; until: number; seq: number } | null => scanBoost;
/** 呪い殺すの頼みを受け取る(1回だけ true)。 */
export const consumeGunTechCurse = (): boolean => { const r = curseRequested; curseRequested = false; return r; };
/** この離しは技に使われた=衛星弾の「離した瞬間に放つ」を出さない(離しから少しの間)。 */
export const gunTechReleaseConsumed = (nowPerf = Date.now()): boolean => nowPerf - releaseConsumedAt < 250;
/** 衛星弾の回っている数(newGunsTick が書く)。 */
export const noteGunTechOrbitCount = (n: number): void => { orbitCount = n; };

// ── 状態の集め方 ──
const isLockedNow = (): boolean => {
  const st = useGameStore.getState();
  // 銃を撃てない間(newGunsTick.gunLocked と同じ並び)。循環を避けるため store の関数を直接使う。
  return lockedOf(st.player, st.gameTime, st.gameWon) || !playerAutoFireAllowed(st);
};
// gunLocked は newGunsTick に置いてある(newGunsTick → このモジュールの向きだけにしたいので、判定は呼び手から差し込む)。
let lockedOf: (p: Player, gameTime: number, gameWon: boolean) => boolean = () => false;
/** newGunsTick が gunLocked を差し込む(循環 import を作らない)。 */
export const setGunTechLockedFn = (fn: (p: Player, gameTime: number, gameWon: boolean) => boolean): void => { lockedOf = fn; };

const moveInputNow = (): boolean => {
  const st = useGameStore.getState();
  const i = st.inputState;
  return st.swipeDirection !== null || !!(i && (i.up || i.down || i.left || i.right));
};

const chargeCtxNow = (): { ctx: GunTechChargeCtx; gun: Weapon | undefined } => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = getActiveGun(p);
  const tech = gun ? gunTechUsable(p, gun.key) : null;
  return {
    gun,
    ctx: {
      tech,
      cdReady: !!gun?.key && gunTechCdReady(p.gunTechReadyAt, gun.key, st.gameTime),
      magazine: gun?.magazine ?? 0,
      noAmmoGun: !!gun?.noAmmo,
      reloading: !!gun && isReloading(p, gun.id),
      // 格闘・刀の間は銃が止まっている=技は出ない(スキャンセンサーも格闘の間は技なし・§5)。
      locked: isMeleeOnlyMode(p) || isBrawlerMode(p) || isLockedNow(),
      moveInput: moveInputNow(),
      beamBusy: gun?.key === EYE_LASER_WEAPON_KEY && gun.eyeLaserPhase !== undefined,
      orbitBullets: orbitCount,
    },
  };
};

// ── 入力 ──
/** 押した(指を置いた・主ボタンを押した)。aim=PC のカーソル(画面の座標・タッチ/キー/パッドは null)。 */
export const gunTechPressDown = (aim: { x: number; y: number } | null): void => {
  // 構えている銃に出せる技が無い=何もしない(今までの押下に1bitも触れない)。
  const p0 = useGameStore.getState().player;
  const g0 = getActiveGun(p0);
  if (!g0 || !gunTechUsable(p0, g0.key)) { setCharge(null); return; }
  const { ctx, gun } = chargeCtxNow();
  setCharge(gun?.key ? gunTechPress(ctx, Date.now(), { id: gun.id, key: gun.key }, useGameStore.getState().player.health, aim) : null);
};

/** 撃たずに離した(blur・別の入力に食われた)。溜めを消すだけ。 */
export const gunTechClear = (): void => { setCharge(null); };

/**
 * 離した。'tech'=技を出した / 'none'=何も出さない(溜めの途中で消えた押下を0.5秒以上押していた) / 'normal'=今まで通り。
 * 'tech' と 'none' の時、呼び手はこの離しの他の働きを全部止める(§1b)。
 * 'tech' でカウンターの窓が開いていた(=近くの敵が赤い攻撃を出している)時は counter=true: 呼び手が近接の振りを出し、見た目だけ消す(§5 #5 訂正)。
 */
export const gunTechReleaseUp = (): { kind: GunTechRelease; counter: boolean } => {
  const st = useGameStore.getState();
  // 毎フレームの判定より先に離した時も同じ結果: 動いている(移動の入力・PC のカーソル)離しは今まで通り。
  const c = charge && !moveInputNow() && !gunTechAimMoved(charge.aim, st.mouseAim) ? charge : null;
  setCharge(null);
  const now = Date.now();
  const kind = gunTechReleaseKind(c, now);
  if (kind === 'normal' || !c) return { kind: 'normal', counter: false };
  releaseConsumedAt = now;
  if (kind === 'none') return { kind, counter: false };
  const fired = fireGunTech(c, now - c.pressAt);
  if (!fired) return { kind: 'none', counter: false };
  return { kind, counter: counterWindowOpenNow() };
};

/** 離した瞬間にカウンターが成立しうるか(カウンターの窓が開いている/近くの敵が赤い攻撃の最中)。 */
const counterWindowOpenNow = (): boolean => {
  const st = useGameStore.getState();
  const p = st.player;
  const now = Date.now();
  if (now >= p.counterWindowStart && now <= p.counterWindowEnd) return true;
  return counterOpportunityOpen(st.enemies, p.x + p.width / 2, p.y + p.height / 2, st.gameTime);
};

// ── 毎フレーム ──
/** useGameLoop が毎フレーム呼ぶ。溜めの時計・溜まった合図・全弾発射の撃ち出し。 */
export const tickGunTech = (gameTime: number, moveInput: boolean): void => {
  if (gameTime < lastGameTime) { burst = null; scanBoost = null; } // 新しいラン
  lastGameTime = gameTime;
  if (scanBoost && gameTime >= scanBoost.until) scanBoost = null;
  if (charge) {
    const st = useGameStore.getState();
    const p = st.player;
    const gun = getActiveGun(p);
    const r = gunTechTick(charge, Date.now(), {
      moveInput, aim: st.mouseAim ? { x: st.mouseAim.x, y: st.mouseAim.y } : null,
      activeGunId: gun?.id, health: p.health,
      locked: isMeleeOnlyMode(p) || isBrawlerMode(p) || isLockedNow(),
      reloading: !!gun && isReloading(p, gun.id),
    });
    setCharge(r.charge);
    if (r.ready) chargeReadyFx();
  }
  if (burst) stepBurst(gameTime, moveInput);
};

// ── 技を出す ──
const playerCenter = (p: Player): { x: number; y: number } => ({ x: p.x + p.width / 2, y: p.y + p.height / 2 });

/** 銃の手元(溜めの光・合図の置き場所)。向いている方へ少し前・胸の高さ。 */
export const gunTechHandPoint = (p: Pick<Player, 'x' | 'y' | 'width' | 'height' | 'lastDirection'>): { x: number; y: number } => {
  const face = (p.lastDirection?.x ?? 1) < 0 ? -1 : 1;
  return { x: p.x + p.width / 2 + face * 14, y: p.y + p.height * 0.45 };
};

const chargeReadyFx = (): void => {
  const g = useGameStore.getState();
  const h = gunTechHandPoint(g.player);
  g.spawnGlow(h.x, h.y, GLOW_R_XS, 'rgba(255,214,120,', 140, true);
  g.spawnRing(h.x, h.y, 2, 20, 'rgba(255,232,170,0.9)', 1.5, 170, true);
  playSfx('anchor-plant', 0.5, undefined, 1.5);
};

/** 熟練度・統計・スキルの合流点を通した「通常の1発分」(範囲の技の1体ごとの量)。散弾は1発の全部の粒。 */
const oneShotDamage = (gun: Weapon, p: Player, gameTime: number): number => {
  const mk = (gunMasteryKeyOfWeaponKey(gun.key) ?? 'none') as MasteryKey;
  return Math.max(1, Math.round(gunShotBaseDamage(gun, p, gameTime) * (gun.count ?? 1)
    * skillOutgoingDamageMult(p) * skillBloodAwakenDamageMult(p) * masteryMultOf(p, mk)));
};

/** 技の弾を作る(fireWeapon と同じ合流点=素ダメージ・会心率・熟練度のキー)。散弾は粒ごと。 */
const buildTechShots = (
  gun: Weapon, p: Player, dir: { x: number; y: number }, gameTime: number,
  o: { damageMult?: number; passthrough?: boolean; speedMult?: number; extra?: Partial<Projectile>; tag: string },
): Projectile[] => {
  const { size, speed } = projectileFlightStats(gun);
  const dmg = gunShotBaseDamage(gun, p, gameTime) * (o.damageMult ?? 1);
  const crit = gunShotCritChance(gun, p, gameTime);
  const now = Date.now();
  const c = playerCenter(p);
  const dirs = computeShotDirections(gun, dir);
  const shotId = `tech-${gun.id}-${now}-${o.tag}`;
  return dirs.map((d, i) => ({
    id: `proj-tech-${gun.id}-${now}-${o.tag}-${i}`,
    x: c.x - size / 2, y: c.y - size / 2, width: size, height: size,
    speed: speed * (o.speedMult ?? 1),
    damage: dmg, direction: d,
    weaponType: gun.category as Projectile['weaponType'], weaponKey: gun.key,
    masteryKey: (gunMasteryKeyOfWeaponKey(gun.key) ?? 'none') as MasteryKey,
    shotId, duration: 1400, createdAt: now,
    passthrough: o.passthrough ?? !!gun.passthrough, hitEnemies: [],
    pierce: gun.pierce, hostile: false, reflected: false, critChance: crit,
    knockbackMult: gun.knockbackMult, postureMult: gun.postureMult,
    ...(o.extra ?? {}),
  }));
};

/** 撃った絵と音(通常の射撃と同じ: 発射音・銃口の光・反動)。 */
const shotFx = (gun: Weapon, p: Player, dir: { x: number; y: number }, big = false): void => {
  const g = useGameStore.getState();
  const c = playerCenter(p);
  playSfx(gunFireSfxKey(gun.category, gun.key), big ? 1 : 0.9);
  g.spawnGlow(c.x + dir.x * 18, c.y + dir.y * 18, big ? GLOW_R_S : 22, 'rgba(255,238,170,', big ? 160 : 90, true);
  const rs = recoilSpecForWeapon(gun, big ? 1.8 : 1);
  g.triggerKick(rs.kickPx, rs.kickMs, -dir.x, -dir.y, rs.overshoot);
};

/** 弾倉を1発使う(ゴーストシューターの抽選も通常と同じ)。 */
const spendOneRound = (gunId: string): void => {
  const now = Date.now();
  useGameStore.setState(s => ({
    player: { ...s.player, weapons: s.player.weapons.map(w => (w.id === gunId ? weaponAfterGunShot(w, s.player, now) : w)) },
  }));
};

/** 装填に入れる(弾が残っていても)。mult=装填の時間の倍率。 */
const forceReload = (gunId: string, mult: number): void => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = p.weapons.find(w => w.id === gunId);
  if (!gun || gun.noAmmo || gun.isMelee) return;
  const ms = effectiveReloadMs(gun, p) * mult;
  useGameStore.setState(s => ({ player: { ...s.player, reloadingWeaponId: gunId, reloadEndsAt: Date.now() + ms } }));
  playSfx(gunReloadSfxKey(gun.key), 1, ms);
};

/** 技を出す。出せたら true(銃が無い等で出せない時は false=再使用も使わない)。heldMs=押していた長さ。 */
const fireGunTech = (c: GunTechCharge, heldMs: number): boolean => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = p.weapons.find(w => w.id === c.gunId);
  if (!gun) return false;
  const gt = st.gameTime;
  const tech: WeaponTechniqueKey = c.tech;
  // 再使用の待ち(銃ごと・出した瞬間から10秒)。
  useGameStore.setState(s => ({ player: { ...s.player, gunTechReadyAt: { ...(s.player.gunTechReadyAt ?? {}), [c.gunKey]: gunTechNextReadyAt(gt) } } }));
  const live = (): Player => useGameStore.getState().player;
  // 一番近い敵へ(居なければ前方=最後に向いた方)。
  const aimable = st.enemies.filter(isAimableEnemy);
  const dir = aimDirection(p, aimable);
  switch (tech) {
    case 'headshot': {
      const mult = headshotMult(headshotStage(heldMs));
      const shots = buildTechShots(gun, p, dir, gt, { damageMult: mult, passthrough: true, tag: 'hs' });
      spendOneRound(gun.id);
      shots.forEach(s => useGameStore.getState().addProjectile(s));
      shotFx(gun, p, dir, true);
      playSfx('headshot', 0.7);
      useGameStore.getState().spawnRing(p.x + p.width / 2 + dir.x * 20, p.y + p.height / 2 + dir.y * 20, 4, 34, 'rgba(120,190,255,0.9)', 2, 220, true);
      return true;
    }
    case 'full-burst': {
      const n = Math.max(0, gun.magazine ?? 0);
      burst = { gunId: gun.id, gunKey: c.gunKey, dir, offsets: burstFanOffsets(n), i: 0, nextAt: gt };
      stepBurst(gt, false);
      return true;
    }
    case 'finishing-shot': {
      const shots = buildTechShots(gun, p, dir, gt, { damageMult: WT_FINISHING_MULT, tag: 'fin', extra: { techPostureKey: 'gun-tech-finishing' } });
      spendOneRound(gun.id);
      shots.forEach(s => useGameStore.getState().addProjectile(s));
      shotFx(gun, p, dir, true);
      useGameStore.getState().triggerShake(180, undefined, -dir.x, -dir.y);
      forceReload(gun.id, 1); // 残弾に限らず装填に入る
      return true;
    }
    case 'impact-shot': {
      const blast = { radius: WT_IMPACT_RADIUS_PX, damage: oneShotDamage(gun, p, gt), lift: true, gunKey: c.gunKey };
      const shots = buildTechShots(gun, p, dir, gt, { passthrough: false, tag: 'imp', extra: { techBlast: blast, pierce: 0 } }).slice(0, 1);
      spendOneRound(gun.id);
      shots.forEach(s => useGameStore.getState().addProjectile(s));
      shotFx(gun, p, dir, true);
      return true;
    }
    case 'ground-shot': {
      const g = useGameStore.getState();
      const foot = { x: p.x + p.width / 2, y: p.y + p.height - 4 };
      const dmg = oneShotDamage(gun, p, gt);
      spendOneRound(gun.id);
      shotFx(gun, p, { x: 0, y: 1 }, true);
      // 足元の地面へ撃ち込む: 砂埃が外へ走り、輪が広がる(派手さの絵=判定より大きく)。
      g.spawnRing(foot.x, foot.y, 10, WT_GROUND_RADIUS_PX * 1.15, 'rgba(240,226,190,0.85)', 5, 420, true);
      g.spawnRing(foot.x, foot.y, 6, WT_GROUND_RADIUS_PX * 0.7, 'rgba(255,255,255,0.7)', 2, 260, true);
      g.spawnExplosionFx(foot.x, foot.y, WT_GROUND_RADIUS_PX * 0.55);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        g.spawnImageMark(foot.x + Math.cos(a) * 16, foot.y + Math.sin(a) * 8, 'fx/dust-puff', {
          scale: 0.42, scaleY: 0.5, duration: 560, tint: 0x8a857e, alpha: 0.42, moveX: Math.cos(a) * 70, moveY: Math.sin(a) * 30,
          fadeFrom: 0.3, growFrom: 0.5, growPow: 2,
        });
      }
      g.triggerShake(220, undefined, 0, 1);
      playSfx('heavy-impact', 0.7);
      g.gunTechBlast(foot.x, foot.y, WT_GROUND_RADIUS_PX, dmg, c.gunKey, { lift: false, pushMult: WT_GROUND_PUSH_MULT });
      return true;
    }
    case 'charge-slash': {
      spendOneRound(gun.id);
      const hit = useGameStore.getState().gunTechChargeSlash(c.gunKey);
      playSfx(hit ? 'slash-damage' : 'katana-dash', hit ? 1 : 0.7);
      if (hit) playSfx('heavy-impact', 0.5);
      return true;
    }
    case 'quick-swap': {
      forceReload(gun.id, WT_QUICK_SWAP_RELOAD_MULT);
      const h = gunTechHandPoint(live());
      useGameStore.getState().spawnRing(h.x, h.y, 4, 26, 'rgba(255,232,170,0.85)', 2, 220, true);
      return true;
    }
    case 'curse-kill': {
      curseRequested = true; // 衛星弾の進行(newGunsTick)が、次の step で回っている弾を全部その場で爆ぜさせる
      return true;
    }
    case 'fast-scan': {
      scanBoost = { at: gt, until: gt + WT_FAST_SCAN_MS, seq: ++scanBoostSeq };
      const h = gunTechHandPoint(live());
      useGameStore.getState().spawnRing(h.x, h.y, 6, 40, 'rgba(159,216,208,0.9)', 2, 300, true);
      playSfx('homing-lock', 0.5, undefined, 1.5);
      return true;
    }
    default:
      return false; // 第2便の技(ここへは来ない=押しても溜めない)
  }
};

/** 全弾発射の1発ずつ(60ms ごと・gameTime)。動いたら残りは撃たない。弾倉が尽きたら終わる。 */
const stepBurst = (gameTime: number, moveInput: boolean): void => {
  const b = burst;
  if (!b) return;
  if (moveInput) { burst = null; return; }
  while (burst && gameTime >= b.nextAt && b.i < b.offsets.length) {
    const p = useGameStore.getState().player;
    const gun = p.weapons.find(w => w.id === b.gunId);
    if (!gun || (gun.magazine ?? 0) <= 0 || p.activeWeaponId !== gun.id) { burst = null; return; }
    const d = rotateDir(b.dir, b.offsets[b.i]);
    const shots = buildTechShots(gun, p, d, gameTime, { speedMult: WT_BURST_SPEED_MULT, tag: `fb${b.i}` });
    spendOneRound(gun.id);
    shots.forEach(s => useGameStore.getState().addProjectile(s));
    shotFx(gun, p, d);
    b.i++;
    b.nextAt += WT_BURST_INTERVAL_MS;
  }
  if (burst && b.i >= b.offsets.length) burst = null;
};

/** 衝撃弾が当たった(useGameLoop の命中ループから)。範囲の当たりと爆発の絵。 */
export const gunTechImpactAt = (x: number, y: number, b: NonNullable<Projectile['techBlast']>): void => {
  const g = useGameStore.getState();
  g.spawnExplosionFx(x, y, b.radius);
  g.spawnRing(x, y, 8, b.radius * 1.2, 'rgba(255,214,150,0.85)', 4, 360, true);
  g.spawnGlow(x, y, GLOW_R_XS, 'rgba(255,200,120,', 200, true);
  playSfx('bomb', 0.6);
  g.gunTechBlast(x, y, b.radius, b.damage, b.gunKey, { lift: b.lift, pushMult: 0 });
};

/** 呪い殺す: 回っている弾の1つが爆ぜる(newGunsTick から・位置は弾の所)。 */
export const gunTechCurseBurstAt = (x: number, y: number, damage: number, gunKey: string): void => {
  const g = useGameStore.getState();
  g.spawnRing(x, y, 6, WT_CURSE_RADIUS_PX * 1.25, 'rgba(232,178,90,0.9)', 3, 340, true);
  g.spawnBurst(x, y, '#e8b25a', 10);
  g.spawnExplosionFx(x, y, WT_CURSE_RADIUS_PX);
  g.gunTechBlast(x, y, WT_CURSE_RADIUS_PX, damage, gunKey, { lift: true, pushMult: WT_CURSE_PUSH_MULT });
};

/** テスト用: いまの溜め。 */
export const gunTechChargeForTest = (): GunTechCharge | null => charge;
/** テスト用: 使う弾の数の規則(§5 #2)。 */
export const gunTechRoundsUsed = (tech: WeaponTechniqueKey, magazine: number): number =>
  tech === 'full-burst' ? Math.max(0, magazine) : gunTechUsesAmmo(tech) ? 1 : 0;

/**
 * 技と同じ離しでカウンターの窓が開いていた時(§5 #5 訂正・社長「技は発動するよ そこにカウンターした時の効果も乗る 見た目だけカウンターをスキップする」):
 * 近接の振りを今まで通り出して、カウンターの成立・打ち返し・ダメージ・文字・止めはそのまま通す。振りの絵と動作(踏み込み)だけ描かない。
 */
export const gunTechCounterSwing = (): void => {
  const gs = useGameStore.getState();
  if (!gs.beginMeleeSwing()) return;
  useGameStore.setState(s => ({ player: { ...s.player, meleeSwingHiddenAt: s.player.meleeSwingAt, lungeUntil: 0, lungeVx: 0, lungeVy: 0 } }));
};

/**
 * 入力の離しから呼ぶ1本(タッチ・PC・パッドで同じ)。技が出た(または溜めが消えて何も出さない)離しなら true=呼び手はこの離しの他の働きを全部止める。
 * 技と同じ離しでカウンターの窓が開いていた時は、見た目なしの振りを出す(gunTechCounterSwing)。
 */
export const gunTechReleaseHandled = (): boolean => {
  const r = gunTechReleaseUp();
  if (r.kind === 'normal') return false;
  if (r.counter) gunTechCounterSwing();
  return true;
};

// DEV だけ: ヘッドレスで溜めの光を撮るための窓口(window.__gameStore と同じ作法・本番では付かない)。
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __gunTech?: unknown }).__gunTech = { gunTechPressDown, gunTechReleaseHandled, getGunTechView };
}
