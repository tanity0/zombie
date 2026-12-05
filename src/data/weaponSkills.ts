// 武器の熟練度スキルの台帳(research/WEAPON_SKILLS.md 第2版)。1段目=熟練度3・2段目=熟練度6。
//
// ★このファイルは何も import しない(葉)。キー・名前・説明・割り当て(銃キー→[1段目,2段目])・数値だけを持つ。
//   ・解放/倍率の純関数 = src/utils/weaponSkills.ts
//   ・出撃時の焼き込み = src/store/gameStore.ts(resetGame → player.weaponSkills)
//   ・割り当ての網羅(表の銃の集合 = CATALOG_GUN_KEYS − MASTERY_MAXED_GUNS)は weaponSkills.test.ts が止める。
// ★3段目(技)は社長が別途検討中=ここには無い。

/** スキルのキー。 */
export type WeaponSkillKey =
  | 'rapid-fire' | 'big-mag' | 'quick-reload' | 'long-range' | 'focus' | 'still-shot' | 'crit-up' | 'power-up'
  | 'posture-break' | 'point-blank' | 'broken-hunt' | 'pierce-chain' | 'fuel-fire' | 'shatter' | 'air-shot'
  | 'weak-spot' | 'crit-refund' | 'ammo-recover-20' | 'ammo-recover-50' | 'blast-up' | 'chain-blast'
  | 'scorch' | 'hold-down' | 'ricochet-chain' | 'read-shot' | 'breeding' | 'revenge' | 'quick-draw'
  | 'reload-kick' | 'reload-signal';

/**
 * 効き方(§2・社長裁定#1「構えるとかないから。それを持っているときに効いて」)。
 *  - gun  = 銃そのものの性能: その銃の攻撃にだけ効く。
 *  - held = 持っているだけで効く: その銃を所持している間効く(同じスキルを2丁で持っていても1つ分)。
 */
export type WeaponSkillKind = 'gun' | 'held';

export interface WeaponSkillDef {
  name: string;
  /** 短い言い切りの説明(採用案の「最終の効果」)。持っているだけで効く系も前置きは付けない(区分は kind で持つ)。 */
  desc: string;
  kind: WeaponSkillKind;
}

export const WEAPON_SKILLS: Readonly<Record<WeaponSkillKey, WeaponSkillDef>> = {
  'rapid-fire': { name: '速射', desc: '撃つ間隔が10%縮む。', kind: 'gun' },
  'big-mag': { name: '大容量弾倉', desc: '弾倉が1発増える。', kind: 'gun' },
  'quick-reload': { name: '早業装填', desc: '装填の時間が25%縮む。', kind: 'gun' },
  'long-range': { name: '射程延長', desc: '届く距離が20%伸びる。', kind: 'gun' },
  focus: { name: '収束', desc: '散弾の広がりが狭まる。', kind: 'gun' },
  'still-shot': { name: '止め撃ち', desc: '立ち止まっている間、会心率が5%上がる。', kind: 'gun' },
  'crit-up': { name: '会心率アップ', desc: '会心率が5%上がる。', kind: 'gun' },
  'power-up': { name: '威力アップ', desc: '威力が15%上がる。', kind: 'gun' },
  'posture-break': { name: '崩し弾', desc: 'ボスの体勢の削りが30%増える。散弾は1射ごとに1%増える。', kind: 'gun' },
  'point-blank': { name: '至近の一撃', desc: '近い敵ほど威力が上がる。最大で30%。', kind: 'gun' },
  'broken-hunt': { name: '崩れ狙い', desc: '体勢を崩したボスへの威力が30%上がる。', kind: 'gun' },
  'pierce-chain': { name: '群れ抜き', desc: '敵を貫くたび、次の敵への威力が15%上がる。', kind: 'gun' },
  'fuel-fire': { name: '火に油', desc: '燃えている敵への威力が25%上がる。', kind: 'gun' },
  shatter: { name: '凍砕', desc: '鈍足の敵への威力が25%上がる。', kind: 'gun' },
  'air-shot': { name: '撃ち落とし', desc: '宙に浮いた敵への威力が30%上がる。', kind: 'gun' },
  'weak-spot': { name: '弱点特化', desc: '弱点への一撃が重くなる。', kind: 'gun' },
  'crit-refund': { name: '会心の返し', desc: '会心が出ると弾が1発戻る。', kind: 'gun' },
  'ammo-recover-20': { name: '弾薬回収(20%)', desc: '倒すと弾が1発戻ることがある。', kind: 'gun' },
  'ammo-recover-50': { name: '弾薬回収(50%)', desc: '倒すと弾が1発戻ることがある。', kind: 'gun' },
  'blast-up': { name: '爆風拡大', desc: '爆発の範囲が25%広がる。', kind: 'gun' },
  'chain-blast': { name: '誘爆', desc: '爆発で倒した敵が、その場で小さく爆ぜる。', kind: 'gun' },
  scorch: { name: '焦がし弾', desc: '燃える時間が2倍になる。', kind: 'held' },
  'hold-down': { name: '足止め', desc: '鈍足の時間が2倍になる。', kind: 'held' },
  'ricochet-chain': { name: '跳弾の冴え', desc: '跳弾が2体までつながる。', kind: 'held' },
  'read-shot': { name: '見切り', desc: '敵の弾を消すと、この銃に1発入る。', kind: 'held' },
  breeding: { name: '飼育', desc: 'ドッグの体力と攻撃力が2倍、ほかの召喚は1.5倍になる。', kind: 'held' },
  revenge: { name: '復讐', desc: '赤のカウンターの威力が1.5倍になる。', kind: 'held' },
  'quick-draw': { name: '抜き撃ち', desc: '持ち替えた時、弾倉が空でも1発入っている。再使用の間隔は10秒。', kind: 'held' },
  'reload-kick': { name: '装填蹴り', desc: '装填が終わった瞬間、周りの敵を押し返す。', kind: 'held' },
  'reload-signal': { name: '装填の合図', desc: '装填が終わると、サブウェポンとカウンターの再使用までの残り時間が10%縮む。', kind: 'held' },
};

export const WEAPON_SKILL_KEYS = Object.keys(WEAPON_SKILLS) as readonly WeaponSkillKey[];

/** 1段目・2段目が解放される熟練度。 */
export const WEAPON_SKILL_UNLOCK_LEVELS = [3, 6] as const;

/** 割り当て(§1 の表の写し・正は表)。PHILLガンには付けない(社長裁定#7)。 */
export const WEAPON_SKILL_TABLE: Readonly<Record<string, readonly [WeaponSkillKey, WeaponSkillKey]>> = {
  'handgun-t1': ['power-up', 'quick-draw'],
  'handgun-t1-derringer': ['read-shot', 'revenge'],
  'handgun-t1-crossbow': ['hold-down', 'long-range'],
  'handgun-t2': ['big-mag', 'ricochet-chain'],
  'handgun-t2-handcannon': ['still-shot', 'posture-break'],
  'handgun-t2-dualrange': ['point-blank', 'air-shot'],
  'handgun-t2-scan': ['breeding', 'revenge'],
  'handgun-t3': ['ammo-recover-20', 'ricochet-chain'],
  'handgun-t3-piledriver': ['broken-hunt', 'posture-break'],
  'handgun-t3-gunblade': ['quick-draw', 'point-blank'],
  'shotgun-t1': ['reload-kick', 'point-blank'],
  'shotgun-t1-focus': ['focus', 'crit-up'],
  'shotgun-t1-cycle': ['quick-reload', 'rapid-fire'],
  'shotgun-t2': ['reload-kick', 'quick-reload'],
  'shotgun-t2-suppress': ['hold-down', 'posture-break'],
  'shotgun-t2-coil': ['focus', 'shatter'],
  'shotgun-t2-satellite': ['revenge', 'breeding'],
  'shotgun-t3': ['ammo-recover-20', 'air-shot'],
  'shotgun-t3-flamer': ['scorch', 'fuel-fire'],
  'shotgun-t3-homing': ['crit-refund', 'focus'],
  'rifle-t1': ['pierce-chain', 'long-range'],
  'rifle-t1-bolt': ['ammo-recover-50', 'crit-refund'],
  'rifle-t1-deserttech': ['quick-reload', 'reload-signal'],
  'rifle-t2': ['still-shot', 'weak-spot'],
  'rifle-t2-heavysniper': ['still-shot', 'pierce-chain'],
  'rifle-t2-icelance': ['hold-down', 'shatter'],
  'rifle-t3': ['posture-break', 'broken-hunt'],
  'rifle-t3-eyelaser': ['weak-spot', 'power-up'],
  'rifle-t3-railgun': ['still-shot', 'crit-up'],
  'glauncher-t1': ['fuel-fire', 'chain-blast'],
  'glauncher-t1-rocket': ['blast-up', 'quick-reload'],
  'glauncher-t2': ['big-mag', 'chain-blast'],
  'glauncher-t2-alchemy': ['blast-up', 'reload-signal'],
  'glauncher-t2-blob': ['weak-spot', 'rapid-fire'],
  'glauncher-t3': ['blast-up', 'ammo-recover-50'],
  'glauncher-t3-signal': ['scorch', 'read-shot'],
};

// ── 数値(§3・§6) ─────────────────────────────────────────────────────────
export const WS_RAPID_FIRE_COOLDOWN_MULT = 0.9;
export const WS_BIG_MAG_BONUS = 1;
export const WS_QUICK_RELOAD_MULT = 0.75;
export const WS_LONG_RANGE_MULT = 1.2;
/** 収束: 散弾の広がり ×0.7(収束が売りの3丁は素の広がりを ×1/0.7 にして、スキルありで今と同じ)。 */
export const WS_FOCUS_SPREAD_MULT = 0.7;
/** 収束が売りの3丁(収束型・コイル・誘導散弾)。 */
export const WS_FOCUS_NATIVE_GUNS: readonly string[] = ['shotgun-t1-focus', 'shotgun-t2-coil', 'shotgun-t3-homing'];
export const WS_STILL_SHOT_MIN_MS = 300;
export const WS_STILL_SHOT_CRIT = 0.05;
export const WS_CRIT_UP = 0.05;
export const WS_POWER_UP_MULT = 1.15;
export const WS_POSTURE_BREAK_MULT = 1.3;
/** 崩し弾(散弾): 1射撃に1度だけ足す削り(%)。 */
export const WS_POSTURE_BREAK_SHOTGUN_ADD = 1;
export const WS_POINT_BLANK_MAX_MULT = 1.3;
/** 至近の一撃: 射程のこの割合以内で最大。 */
export const WS_POINT_BLANK_NEAR_FRAC = 0.25;
export const WS_BROKEN_HUNT_MULT = 1.3;
/** 群れ抜き: 貫通の1体ごとの増加(減衰 ×0.8 の代わり)。 */
export const WS_PIERCE_CHAIN_STEP = 1.15;
export const WS_FUEL_FIRE_MULT = 1.25;
export const WS_SHATTER_MULT = 1.25;
export const WS_AIR_SHOT_MULT = 1.3;
/** 弱点特化: 雑魚の弱点の会心率の倍率 1.5 → 1.8。 */
export const WS_WEAK_SPOT_CHAFF_CRIT_MULT = 1.8;
/** 弱点特化: ボス(体勢値持ち)の弱点の当たりのダメージ。 */
export const WS_WEAK_SPOT_BOSS_DMG_MULT = 1.3;
export const WS_AMMO_RECOVER_CHANCE: Readonly<Partial<Record<WeaponSkillKey, number>>> = { 'ammo-recover-20': 0.2, 'ammo-recover-50': 0.5 };
export const WS_BLAST_UP_MULT = 1.25;
export const WS_CHAIN_BLAST_RADIUS_PX = 66;
export const WS_CHAIN_BLAST_DAMAGE_MULT = 0.4;
export const WS_SCORCH_BURN_MULT = 2;
export const WS_HOLD_DOWN_SLOW_MULT = 2;
/** 跳弾の冴え: つながる段の上乗せ(覚醒の2段と重ねた時は+1段・最大3)。 */
export const WS_RICOCHET_CHAIN_ADD = 1;
export const WS_RICOCHET_CHAIN_MAX = 3;
export const WS_READ_SHOT_INTERVAL_MS = 300;
export const WS_BREEDING_DOG_MULT = 2;
export const WS_BREEDING_SUMMON_MULT = 1.5;
export const WS_REVENGE_MULT = 1.5;
export const WS_QUICK_DRAW_WAIT_MS = 10000;
/** 装填蹴りの強さ=カウンターマスター Lv1(KNOCKBACK_SPEED の倍率)。 */
export const WS_RELOAD_KICK_KB_SCALE = 2;
/** 装填の合図: 残りの待ちを縮める割合(counterMasterRefund と同じ全体)。 */
export const WS_RELOAD_SIGNAL_FRAC = 0.1;
