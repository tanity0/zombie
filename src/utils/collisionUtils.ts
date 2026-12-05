import { Player, Enemy, Projectile, Pickup, Summon } from '../types/game';
import { enemyFootBox, enemyHitStrip } from '../pixi/renderSpec';
import { isCorpse, isHangedman, isLakeLord, usesRawHitBand } from './enemyUtils';
import { isJormBurrowState, jormBurrowContactOff } from './jormBurrow';

// 当たり判定=「帯」方式(社長指示)。通常敵は足元の帯(幅=影と同規格=実描画幅×0.55 / 高さ=e.height)で判定。
// 裏ボスは従来どおり生の帯(AABB=ENEMY_STATS の w×h、BOSS_SPRITE_FIT で絵を追従)。絵は別経路で帯より大きく描く。
// 湖の主も裏ボスの区分(社長指示2026-12-02)=本体が水上に居る間は生の帯(usesRawHitBand・潜っている間の触手は今までの帯)。
const isHiddenBossType = (t: Enemy['type']): boolean => t === 'mimir' || t === 'jormungand' || t === 'skadi' || t === 'thor';
export const enemyContactBox = (e: Enemy): { x: number; y: number; width: number; height: number } =>
  isHiddenBossType(e.type) || (isLakeLord(e.type) && usesRawHitBand(e)) ? { x: e.x, y: e.y, width: e.width, height: e.height } : enemyHitStrip(e);

// PHILL銃の頭部リージョン(見た目の上部)= 描画ボックス上端から boxH×この割合。
const HEAD_FRACTION = 0.33;

// Check collision between two rectangles
export const checkCollision = (
  rect1: { x: number; y: number; width: number; height: number },
  rect2: { x: number; y: number; width: number; height: number }
): boolean => {
  return (
    rect1.x < rect2.x + rect2.width &&
    rect1.x + rect1.width > rect2.x &&
    rect1.y < rect2.y + rect2.height &&
    rect1.y + rect1.height > rect2.y
  );
};

// The player's DAMAGE hitbox is smaller than the sprite so near-misses don't
// clip — only used for taking damage (enemy contact, hostile bolts), not for
// picking things up. 2/3 of the full body, centered.
const PLAYER_HIT_SCALE = 2 / 3;
// GHOST-COUNTER-PARITY(社長指示2「位置条件をプレイヤーと同じ『矩形が重なっている』へ」):
// ghostCounter.ts のカウンター成立位置判定が checkPlayerEnemyCollisions と同じ矩形を再利用できるよう
// export する(スケール値2/3を守護霊側に手写ししない=二重管理の温床を作らない)。
export const playerHitbox = (player: { x: number; y: number; width: number; height: number }) => {
  const w = player.width * PLAYER_HIT_SCALE;
  const h = player.height * PLAYER_HIT_SCALE;
  return {
    x: player.x + (player.width - w) / 2,
    y: player.y + (player.height - h) / 2,
    width: w,
    height: h
  };
};

const throwProgress = (pickup: Pickup, now: number): number => {
  if (
    pickup.throwFromX === undefined ||
    pickup.throwFromY === undefined ||
    pickup.throwStartAt === undefined ||
    pickup.throwDuration === undefined ||
    pickup.throwDuration <= 0
  ) {
    return 1;
  }
  return Math.max(0, Math.min(1, (now - pickup.throwStartAt) / pickup.throwDuration));
};

export const pickupDisplayPosition = (pickup: Pickup, now = Date.now()) => {
  const t = throwProgress(pickup, now);
  if (t >= 1 || pickup.throwFromX === undefined || pickup.throwFromY === undefined) {
    return { x: pickup.x, y: pickup.y, arc: 0 };
  }
  const eased = 1 - Math.pow(1 - t, 2);
  const arc = Math.sin(Math.PI * t) * 24;
  return {
    x: pickup.throwFromX + (pickup.x - pickup.throwFromX) * eased,
    y: pickup.throwFromY + (pickup.y - pickup.throwFromY) * eased - arc,
    arc
  };
};

/**
 * 命中済みの敵を記録する弾か。記録は2つの役割を同時に担う:
 *   ① 同一敵への再ヒット防止(下の `hitEnemies.includes` ガード)
 *   ② 弾を消すかの判定基準(`useGameLoop` の `hitEnemies.length > pierce`)
 *
 * **`pierce` も記録対象**(社長裁定v0.25.2355・実バグ修正)。旧実装は `passthrough` だけを記録して
 * いたため、シャープシューター(貫通+1/+2/+3)を**非passthrough銃**(ハンドガン/ショットガン/
 * ライフルt2・t3)へ付けると `hitEnemies` が空のままになり:
 *   ① 再ヒット防止が効かず**同じ敵に毎フレーム当たり続ける**(弾速500px/s・敵幅40pxで実効4〜5倍)
 *   ② 除去条件が永久に false = **命中しても弾が消えない**(duration 1400ms まで飛び続け、
 *      道中の敵を全部同じ調子で削る)
 * となり、「貫通+1」が実質「単体ダメージ数倍+無限貫通」として動いていた。
 * マグナム(rifle-t1)は `passthrough:true` なので元から正常(=壊れていたのは非passthrough銃だけ)。
 */
const tracksHits = (p: Projectile): boolean => p.passthrough || p.pierce !== undefined;

// Check collisions between projectiles and enemies
export const checkProjectileEnemyCollisions = (
  projectiles: Projectile[],
  enemies: Enemy[]
): { projectileId: string; enemyId: string; damage: number; headshot?: boolean }[] => {
  const collisions: { projectileId: string; enemyId: string; damage: number; headshot?: boolean }[] = [];
  const now = Date.now();

  projectiles.forEach(projectile => {
    // Hostile projectiles only damage enemies once they've been reflected
    if (projectile.hostile) return;
    // Timed grenades explode from their own fuse, not from body contact.
    // Decoys are stationary interceptor devices: they tick down on a timer and
    // shoot down enemy bullets — they must NOT be consumed by enemy body contact.
    // Shields are stationary barrier walls handled by their own pass (blocking +
    // durability); they likewise must not be consumed as a damaging projectile.
    // Turrets are stationary placed support units handled by their own pass
    // (auto-fire + on-expiry explosion); they must not be consumed as a
    // damaging projectile on enemy body contact.
    // Fire-knife throws are handled by their own pass (stick-on-hit + delayed
    // AoE); they must not be consumed/damaged by the generic projectile pass.
    if (
      projectile.weaponType === 'grenade' ||
      projectile.weaponType === 'trap' ||
      projectile.weaponType === 'decoy' ||
      projectile.weaponType === 'shield' ||
      projectile.weaponType === 'turret' ||
      projectile.weaponType === 'fire-knife-projectile' ||
      projectile.weaponType === 'drone-boomerang-projectile'
    ) return;
    // 転がり弾(グレネードガンt1/t2)は敵に接触=その場で直撃爆発(社長指示v0.25.3441「直撃を復活」。
    // v3438の「素通し」は撤回)。通常の弾衝突に乗せる=着弾爆発ハンドラ(isGrenadeGunKey)が直撃+
    // スプラッシュを出し、弾は消える。転がり続けた場合の道のり/時間爆発はuseGameLoopの専用パスのまま。
    // Scheduled-but-not-yet-active projectiles (e.g. the second slash of a
    // whip chain) shouldn't deal damage until their start time arrives.
    if (projectile.createdAt > now) return;
    enemies.forEach(enemy => {
      // Skip if already hit by this projectile (passthrough / pierce weapons)
      if (projectile.hitEnemies.includes(enemy.id)) {
        return;
      }

      // ジャンプ攻撃中(空中)の敵は当たり判定そのものを外す=あらゆる飛び道具をすり抜けさせる
      // (盾は別経路=敵AIの shield 判定で処理されるので影響しない)。
      if (enemy.aiPhase === 'jump') return;
      // 亡霊のワープ中(research/WRAITH_MUTANT.md §8 A3)も同じ=撃っても素通り。
      if (enemy.wraithPhased) return;
      // ヨルムンガルドの潜行中(潜る・地中・出現=utils/jormBurrow)も素通り。
      if (isJormBurrowState(enemy.bossState)) return;
      // 本編の孫悟空が2分で跳んで帰る最中(utils/kenkiLeave)も素通り。
      if (enemy.kenkiLeaveAt !== undefined) return;
      // 鞭で振り回されている・投げられて飛んでいる敵(research/WHIP_FOLLOWUP.md §8-7)も素通り。
      if (enemy.whipHeld) return;

      // KILL吹き飛び(死体・SKILL_BUILD_REDESIGN.md §26-2): 死体は弾をすり抜けさせる(貫通弾のpierce/
      // passthroughを消費させない・死体に攻撃が吸われる事故を防ぐ)。
      if (isCorpse(enemy)) return;

      // (v0.25.2469のゴースト弾すり抜けは v0.25.2471 で撤回=社長指示「だったら弾はすりぬけなくていい」。
      //  雑魚回避(v0.25.2470)で射線が通るようになったため、弾は通常どおり最初に触れた敵に当たる。)

      // PHILL弾(と、UNIQUE_WEAPONS.md §17-10のレールガン手動射撃=headshotEligible)は
      // 「胴体ボックス または 頭部リージョン」で当たり判定し、頭部命中を headshot として返す。
      // ★レールガンはweaponTypeを'phill-bullet'化しない(PHILL弾の他の性質=下のphillBody
      // 2倍ノックバック等まで引き継いでしまうため・§17-10)。headshotEligibleフラグだけを見る。
      if (projectile.weaponType === 'phill-bullet' || projectile.headshotEligible === true) {
        const fb = enemyFootBox(enemy);
        const top = fb.footY - fb.boxH;
        const headRect = { x: fb.footX - fb.boxW / 2, y: top, width: fb.boxW, height: fb.boxH * HEAD_FRACTION };
        const hitHead = checkCollision(projectile, headRect);
        const hitBody = checkCollision(projectile, enemyContactBox(enemy));
        if (hitHead || hitBody) {
          collisions.push({ projectileId: projectile.id, enemyId: enemy.id, damage: projectile.damage, headshot: hitHead });
          if (tracksHits(projectile)) projectile.hitEnemies.push(enemy.id);
        }
        return;
      }

      if (checkCollision(projectile, enemyContactBox(enemy))) {
        collisions.push({
          projectileId: projectile.id,
          enemyId: enemy.id,
          damage: projectile.damage
        });

        // Add to hit enemies list for passthrough / pierce weapons
        if (tracksHits(projectile)) {
          projectile.hitEnemies.push(enemy.id);
        }
      }
    });
  });

  return collisions;
};

// Check collisions between hostile projectiles and the player.
// Returns the projectiles that collided so the caller can decide whether
// they were guarded, reflected, or did damage.
export const checkProjectilePlayerCollisions = (
  projectiles: Projectile[],
  player: Player
): Projectile[] => {
  const hit = playerHitbox(player);
  // 敵の手榴弾(idolの手榴弾技・v0.25.3442)は接触ダメージ無し=信管(useGameLoopのhostile爆発分岐)でのみ
  // 爆発する(プレイヤーの手榴弾が敵に接触ダメージを与えないのと同じ仕様)。カウンター反射の対象からも外れる。
  return projectiles.filter(p => p.hostile && p.weaponType !== 'grenade' && checkCollision(p, hit));
};

// Check collisions between player and enemies (uses the reduced damage hitbox)
export const checkPlayerEnemyCollisions = (
  player: Player,
  enemies: Enemy[],
  gameTime?: number, // ヨルムンガルドの潜行の出た直後の接触の外し(jormBurrowContactOff)に使う。省略=州だけで見る
): Enemy[] => {
  const hit = playerHitbox(player);
  // KILL吹き飛び(死体・SKILL_BUILD_REDESIGN.md §26-2): 死体は接触ダメージを与えない(唯一の合流点)。
  // ★使者(hangedman)だけは**足元の円**で判定する(PACING_PUZZLE.md §14-4-3b)。他の敵は従来どおり帯の四角。
  // ヨルムンガルドの潜行中(潜る・地中・出現)と出た直後の溜めの頭は接触しない(utils/jormBurrow.jormBurrowContactOff)。
  return enemies.filter(enemy => !isCorpse(enemy) && !jormBurrowContactOff(enemy, gameTime) && (isHangedman(enemy.type)
    ? hangedmanContactHit(player, enemy)
    : checkCollision(hit, enemyContactBox(enemy))));
};

// ================================================================================================
// ★使者(hangedman)の接触=足元の紫の円(PACING_PUZZLE.md §14-4-3b・社長指示2026-11-08)
// 社長「使者の触れるあたり位置が分かりづらいので、足元は常にサークル表示(当たり判定)」「あ、紫の方がいいか」。
// - 円の中心 = 使者の足元(当たり箱の下辺の中央 = x+w/2, y+h)。描画(pixiScene)も同じ関数を引く=1本。
// - プレイヤー側の点 = 当たり箱(playerHitbox)の中心 = 体の中心。地面の他の円(爆風・噛み)と同じ点。
// - 距離 ≤ R で接触(円の縁ちょうども当たり=赤い/紫の縁が見えている所までが当たる)。
// - R = 帯の幅/2 + プレイヤーの当たり箱の幅/2 の実機値。帯の幅は描画が登録する絵の縦横比で決まり、
//   使者の絵(31×128)では 36.7px → 18.4 + 9.3 = 27.7 ≒ 28。定数で持つ(絵の登録の有無で判定を変えない)。
// - 当たった後(神付き・999・KB)は一切変えない=形だけ。召喚/守護霊/軍人への接触は従来の四角のまま。
// ================================================================================================
export const HANGEDMAN_CONTACT_R = 28;

/** 使者の接触円の中心(足元)。 */
export const hangedmanContactCenter = (e: { x: number; y: number; width: number; height: number }): { x: number; y: number } =>
  ({ x: e.x + e.width / 2, y: e.y + e.height });

/** プレイヤーが使者の接触円に入っているか(プレイヤーの当たり箱の中心で見る)。 */
export const hangedmanContactHit = (
  player: { x: number; y: number; width: number; height: number },
  e: { x: number; y: number; width: number; height: number },
): boolean => {
  const c = hangedmanContactCenter(e);
  const hb = playerHitbox(player);
  return Math.hypot(hb.x + hb.width / 2 - c.x, hb.y + hb.height / 2 - c.y) <= HANGEDMAN_CONTACT_R;
};

/**
 * 使者の円を**いま出すか**(=いま触れたら当たるか)。combatTick.applyContactDamage の forEach が
 * 使者を素通りさせる条件(死体/HP0/気絶中)と同じ。プレイヤー側の無敵(i-frame・踏み込み)では消さない
 * (円は「使者のここが危ない」を示すもので、こちらの無敵の表示ではない)。
 */
export const hangedmanContactCircleLive = (e: Enemy, gameTime: number): boolean =>
  isHangedman(e.type) && !isCorpse(e) && e.health > 0
  && !(e.stunUntil !== undefined && gameTime < e.stunUntil);

// 敵 ↔ 召喚ユニット(通常個体+ghost-ally)の接触。各重なりにつき敵の damage を返す。
// レア個体はHP制ではない(10秒で消滅)ので接触ダメージの対象外。
// ghost-ally(BOT_AND_GHOST.md G2)もHP制なので対象に含める(この汎用接触ダメージが、ボス本体に
// 触れた時の被弾経路になる。ボス固有の特殊技(windup/active毎の専用当たり判定)は対象外=
// ★未決として最終報告に記載)。
export const checkEnemySummonCollisions = (
  enemies: Enemy[],
  summons: Summon[],
  gameTime?: number, // ヨルムンガルドの潜行の出た直後の接触の外し(jormBurrowContactOff)に使う。省略=州だけで見る
): { enemyId: string; summonId: string; damage: number }[] => {
  if (summons.length === 0) return [];
  const out: { enemyId: string; summonId: string; damage: number }[] = [];
  for (const enemy of enemies) {
    if (isCorpse(enemy)) continue; // KILL吹き飛び(死体・SKILL_BUILD_REDESIGN.md §26-2): 召喚への接触ダメージから除外
    if (jormBurrowContactOff(enemy, gameTime)) continue; // ヨルムンガルドの潜行中と出た直後の溜めの頭は接触しない
    if (enemy.type === 'mutant-hero' || enemy.type === 'mutant-liberty' || enemy.type === 'mutant-astro' || enemy.type === 'mutant-wraith' || enemy.type === 'lake-lord') continue; // research/MUTANT_HERO.md: 英雄は接触で傷つけない(damage 0の被弾演出も出さない)
    for (const s of summons) {
      // research/HERO_DOG.md §6: 英雄の犬も接触で傷つく(去りかけ=expiresAt ありは当たらない)。
      if (s.kind !== 'normal' && s.kind !== 'ghost-ally' && !(s.kind === 'hero-dog' && s.expiresAt === undefined)) continue;
      if (checkCollision(enemyContactBox(enemy), s)) out.push({ enemyId: enemy.id, summonId: s.id, damage: enemy.damage });
    }
  }
  return out;
};

/**
 * マグネットの対象種(弾薬+コイン。覚醒=アイテム・経験値も)。**吸い寄せ(utils/magnetPull)と拾得枠の拡大(下)が同じ1本を読む。**
 * ★社長裁定2026-08-25「金箱は箱扱いで」: 金箱(bounty-chest)はコイン系から**外した**=weapon-crate / chest と同じ「設置物」枠
 * (遠くから誤って開かない)。同日の「犬は箱を触らない」裁定と扱いが揃った。なお v0.25.36xx(§6.38 B3・v2 F)では逆に
 * 「マグネット挙動=既存treasureと同じ規約」と裁定されており treasure と同枠に置いていた——事実として併記(今の正は上の裁定)。
 */
// (旧・拾得枠の拡大用。ループは v0.25.4262 から mult=1 を渡すので実質未使用。互換とテストのため据え置き=挙動不変)
export const isMagnetPickupType = (t: Pickup['type'], magnetAwaken: boolean): boolean =>
  t === 'ammo-handgun' || t === 'ammo-shotgun' || t === 'ammo-rifle' || t === 'ammo-phill' ||
  t === 'strap' || t === 'treasure' ||
  (magnetAwaken && (t === 'experience' || t === 'health' || t === 'magnet' || t === 'bomb' || t === 'quick-magazine'));

/**
 * ★社長裁定2026-09-13(マグネット仕様変更・3段階に畳む): 対象はレベルで増える。
 *   Lv1 = 経験値だけ / Lv2 = +コイン(strap/treasure)+弾薬 / Lv3(覚醒) = +回復・磁石・爆弾・クイックマガジン。
 * 箱3種・任務品・落ちた銃・武器箱は列挙外=どのレベルでも動かない(許可リスト方式)。
 */
export const isMagnetPickupTypeForLevel = (t: Pickup['type'], level: number): boolean => {
  if (level <= 0) return false;
  if (t === 'experience') return true;
  if (level >= 2 && (t === 'ammo-handgun' || t === 'ammo-shotgun' || t === 'ammo-rifle' || t === 'ammo-glauncher' || t === 'ammo-phill' || t === 'strap' || t === 'treasure')) return true; // ammo-glauncher=監査2巡目(A)の抜け
  if (level >= 3 && (t === 'health' || t === 'magnet' || t === 'bomb' || t === 'quick-magazine')) return true;
  return false;
};

// Check collisions between player and pickups
// ammoRangeMult: 拾得矩形を中心基準で拡大する係数。★v0.25.4262 からスキル マグネットは**吸い寄せ(utils/magnetPull)**に
// 変わり、ループは 1 を渡す(=拡大しない)。引数は他の呼び出し/テストの互換のため残す。
// 社長指示v0.25.3300 マグネット仕様変更: 拡大対象は弾薬+コイン(スクラップ/トレジャー)。
// magnetAwaken(覚醒Lv3)=アイテム(回復/磁石/爆弾/クイックマガジン)と経験値も拡大対象に加える。
// 武器箱/宝箱/カードキー等の設置物・クエスト品は常に従来の矩形(遠くから誤って開かない)。
export const checkPlayerPickupCollisions = (
  player: Player,
  pickups: Pickup[],
  ammoRangeMult = 1,
  magnetAwaken = false
): string[] => {
  // Slight magnet around the player so collection feels snappy without
  // hoovering pickups from across the screen.
  const PAD = 16;
  const expandedPlayer = {
    x: player.x - PAD,
    y: player.y - PAD,
    width: player.width + PAD * 2,
    height: player.height + PAD * 2
  };
  // マグネット: 弾薬用の拾得矩形(中心基準スケール)。mult=1なら同一矩形。
  const ammoExpandedPlayer = ammoRangeMult !== 1
    ? {
        x: expandedPlayer.x - expandedPlayer.width * (ammoRangeMult - 1) / 2,
        y: expandedPlayer.y - expandedPlayer.height * (ammoRangeMult - 1) / 2,
        width: expandedPlayer.width * ammoRangeMult,
        height: expandedPlayer.height * ammoRangeMult
      }
    : expandedPlayer;
  const isMagnetPickup = (t: Pickup['type']): boolean => isMagnetPickupType(t, magnetAwaken);

  // Pickups don't carry width/height in the type, so treat them as the
  // 16×16 sprite the renderer draws.
  const PICKUP_SIZE = 16;
  const now = Date.now();

  return pickups
    .filter(pickup => {
      if (
        pickup.throwStartAt !== undefined &&
        pickup.throwDuration !== undefined &&
        now - pickup.throwStartAt < pickup.throwDuration
      ) {
        return false;
      }
      const pos = pickupDisplayPosition(pickup, now);
      return checkCollision(isMagnetPickup(pickup.type) ? ammoExpandedPlayer : expandedPlayer, {
        x: pos.x,
        y: pos.y,
        width: PICKUP_SIZE,
        height: PICKUP_SIZE
      });
    })
    .map(pickup => pickup.id);
};
