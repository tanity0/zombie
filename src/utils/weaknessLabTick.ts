// WEAKNESS_LAB — 弱点実験室の毎フレームの仕事(useGameLoop から1行で呼ぶ・部屋の外では即 return)。
//  ・銃の持ち替え: 一時停止の銃の一覧(PauseMenu)が依頼を置き、次のフレームで手の銃をその銃に替える(弾倉は満・その弾の予備も満)。
//    この部屋の間だけ全部の銃を選べる(装備・入手の記録には一切書かない)。
//  ・敵の流れ: 弱点の違う雑魚(体勢値なし)を近くに常に5体ほど・体勢値持ちを1体ずつ順番に出す(画面の外から・行ける帯へ寄せる=CLAUDE.md 必須)。
//    案山子(枠の写し=弱点なし)も1体立つ。
// 判定・ダメージは触らない(弱点の効き目は utils/weaknessLab を当たりの口が読む)。
import { useGameStore, AMMO_MAX } from '../store/gameStore';
import { isWeaknessLabRun } from './bossPractice';
import { spawnEnemyAtWithTier, spawnEnemyAt, isCorpse } from './enemyUtils';
import { stageBossHealthFor } from '../config/bossHealth';
import { clampRectToPlayableArea } from '../world/playableArea';
import { catalogCategoryTier, CATALOG_GUN_KEYS, createWeapon, weaponAmmoTypeFor } from './weaponUtils';
import { gunWeakKindOfKey } from './weaknessLab';
import { gunTechClear } from './gunTechRun';
import type { EnemyType } from '../types/game';

/** 雑魚の順番(体勢値なし・弱点の違う型。research/GUN_WEAKNESS.md §2)。 */
export const WEAK_LAB_CHAFF: readonly EnemyType[] = ['zombie', 'bat', 'skeleton', 'ghost', 'werewolf', 'lich'];
/** 体勢値持ちの順番(強個体3型+城ボス(このステージの行))。1体ずつ。 */
export const WEAK_LAB_POSTURE: readonly EnemyType[] = ['pumpkin', 'driller', 'logger', 'giantbat'];
const CHAFF_TARGET = 5;
const CHAFF_GAP_MS = 650;
const POSTURE_GAP_MS = 2500;
const NEAR_PX = 1100;

/** 部屋で選べる銃(銃の5種類・CATALOG の並び)。 */
export const WEAK_LAB_GUN_KEYS: readonly string[] = CATALOG_GUN_KEYS.filter(k => gunWeakKindOfKey(k) !== null && gunWeakKindOfKey(k) === catalogCategoryTier(k).category);
/** 一覧に出す銃の名前(CATALOG の name)。 */
export const weakLabGunName = (key: string): string => createWeapon(key).name;

let active = false;
let gunReq: string | null = null;
let chaffIdx = 0;
let postureIdx = 0;
let lastChaffAt = -Infinity;
let postureGoneAt = -Infinity;

/** 一時停止の銃の一覧から呼ぶ(部屋の外では何もしない)。 */
export const requestWeaknessLabGun = (key: string): void => { if (isWeaknessLabRun() && WEAK_LAB_GUN_KEYS.includes(key)) gunReq = key; };

const placeOffscreen = (w: number, h: number, ang: number, dist: number) => {
  const st = useGameStore.getState();
  const p = st.player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  return clampRectToPlayableArea(pcx + Math.cos(ang) * dist - w / 2, pcy + Math.sin(ang) * dist - h / 2, w, h, {
    farBackdrop: st.farBackdrop, labTheme: st.stageTheme === 'lab', corridorMode: st.corridorMode,
    m0AdvanceLimitX: st.m0AdvanceLimitX, m0LeftLimitX: st.m0LeftLimitX, corridorRunInActive: st.corridorRunInActive,
  });
};

export const weaknessLabTick = (gameTime: number): void => {
  if (!isWeaknessLabRun()) { if (active) { active = false; gunReq = null; } return; }
  const now = Date.now();
  if (!active) {
    active = true;
    chaffIdx = 0; postureIdx = 0;
    lastChaffAt = -Infinity; postureGoneAt = now - POSTURE_GAP_MS + 1200; // 最初の体勢値持ちは入ってすぐ(1.2秒後)
  }
  const st = useGameStore.getState();
  const p = st.player;
  if (p.health <= 0) return;

  // ---- 銃の持ち替え ----
  if (gunReq) {
    const key = gunReq;
    gunReq = null;
    useGameStore.setState(s => {
      const gun = createWeapon(key);
      const weapons = s.player.weapons.some(w => !w.isMelee)
        ? s.player.weapons.map(w => (w.isMelee ? w : gun))
        : [gun, ...s.player.weapons];
      const ammoType = weaponAmmoTypeFor(gun, s.player);
      const field = ammoType ? (`ammo${ammoType.charAt(0).toUpperCase()}${ammoType.slice(1)}` as 'ammoHandgun' | 'ammoShotgun' | 'ammoRifle' | 'ammoPhill' | 'ammoGlauncher') : null;
      // ★構えている銃の id も新しい銃へ向け直す(社長報告2026-12-05「オプションから武器を切り替えたら出ない」)。
      //   createWeapon は毎回新しい id を作るので、activeWeaponId を古い銃のままにすると、getActiveGun(先頭の銃へ落ちる)で
      //   読む普通の銃は撃てても、id を厳密に見る経路(グラヴィティガンの塊・アイレーザー・火炎放射器・全弾発射の撃ち出し・
      //   スキャンの拍の表示など)は「構えていない」と読んで止まる。装填中の印も古い銃のものなので消す。
      //   持ち替えたら装備した状態に戻す(setActiveWeapon と同じ・utils/autoFireToggle)。
      return {
        autoFireOff: false,
        player: {
          ...s.player, weapons, activeWeaponId: gun.id, reloadingWeaponId: '', reloadEndsAt: 0,
          ...(field && ammoType ? { [field]: AMMO_MAX[ammoType] } : {}),
        },
      };
    });
    gunTechClear(); // 前の銃の技の溜めを新しい銃へ持ち越さない(溜め中はオート射撃が止まるため)
  }

  // ---- 敵の流れ ----
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  let nearChaff = 0;
  let postureAlive = false;
  for (const e of st.enemies) {
    if (e.health <= 0 || isCorpse(e)) continue;
    if (WEAK_LAB_POSTURE.includes(e.type)) postureAlive = true;
    else if (WEAK_LAB_CHAFF.includes(e.type) && Math.hypot(e.x + e.width / 2 - pcx, e.y + e.height / 2 - pcy) < NEAR_PX) nearChaff++;
  }
  const zoom = Math.max(0.05, st.viewZoom || 1);
  const halfDiag = Math.hypot(st.gameBounds.width, st.gameBounds.height) / 2 / zoom;
  if (nearChaff < CHAFF_TARGET && now - lastChaffAt >= CHAFF_GAP_MS) {
    lastChaffAt = now;
    const type = WEAK_LAB_CHAFF[chaffIdx++ % WEAK_LAB_CHAFF.length];
    const placed = placeOffscreen(36, 36, Math.random() * Math.PI * 2, halfDiag + 80);
    st.addEnemy(spawnEnemyAtWithTier(type, placed.x, placed.y, gameTime, 'none')); // 色(強個体の印)の抽選を通さない=素の雑魚
  }
  if (postureAlive) { postureGoneAt = now; return; }
  if (now - postureGoneAt < POSTURE_GAP_MS) return;
  postureGoneAt = now;
  const type = WEAK_LAB_POSTURE[postureIdx++ % WEAK_LAB_POSTURE.length];
  const side = Math.random() < 0.5 ? -1 : 1;
  if (type === 'giantbat') {
    const placed = placeOffscreen(60, 60, side > 0 ? 0 : Math.PI, 380);
    const boss = spawnEnemyAt('giantbat', placed.x, placed.y, gameTime);
    boss.health = boss.maxHealth = stageBossHealthFor('stage-1'); // 城のボス1の台帳HP(係数なし=練習と同じ)
    boss.homeX = boss.x; boss.homeY = boss.y;
    boss.vx = 0; boss.vy = 0;
    st.addEnemy(boss);
  } else {
    const placed = placeOffscreen(48, 48, side > 0 ? 0 : Math.PI, halfDiag + 60);
    st.addEnemy(spawnEnemyAtWithTier(type, placed.x, placed.y, gameTime, 'none'));
  }
};
