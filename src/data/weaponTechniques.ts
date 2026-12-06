// 武器の技の台帳(research/WEAPON_TECHNIQUES.md §1・§1b・§2・§5)。熟練度10(3段目)で解放。
//
// ★このファイルは何も import しない(葉)。キー・名前・説明・割り当て(銃キー→技キー)・数値だけを持つ。
//   ・解放・溜め・待ち・各技の数値の純関数 = src/utils/weaponTechniques.ts
//   ・出撃中の進行(押す/離す/毎フレーム/技を出す) = src/utils/gunTechRun.ts
//   ・出撃時の焼き込み = src/store/gameStore.ts(resetGame → player.weaponTechniques)
// ★数値はすべて叩き台(§2「数値は仮」=実機で詰める)。
// ★第1便(9つ)と第2便(8つ)で17の技すべてが `implemented: true`(false の技は押しても溜めの光は出ず、今までどおりの押下になる)。

/** 技のキー(17)。 */
export type WeaponTechniqueKey =
  | 'headshot' | 'full-burst' | 'incendiary' | 'finishing-shot' | 'impact-shot' | 'ground-shot' | 'step-shot'
  | 'charge-slash' | 'quick-swap' | 'gaze' | 'frost-shot' | 'meteor-drop' | 'stay-gold' | 'black-hole'
  | 'meteor' | 'curse-kill' | 'fast-scan';

export interface WeaponTechniqueDef {
  name: string;
  /** 短い言い切りの説明(表の効果)。 */
  desc: string;
  /** 出る技か(false=まだ出ない=溜めの光も出さない)。 */
  implemented: boolean;
}

export const WEAPON_TECHNIQUES: Readonly<Record<WeaponTechniqueKey, WeaponTechniqueDef>> = {
  headshot: { name: 'ヘッドショット', desc: '溜めるほど重い、敵を貫く一撃。', implemented: true },
  'full-burst': { name: '全弾発射', desc: '持っている銃を全部装填し、持ち替えながら撃ち尽くす。動くと止まる。', implemented: true },
  incendiary: { name: '焼夷弾', desc: '着弾した所が燃え続ける。', implemented: true },
  'finishing-shot': { name: '画竜点睛', desc: '重い一発。体勢を大きく崩し、撃った後は装填に入る。', implemented: true },
  'impact-shot': { name: '衝撃弾', desc: '着弾した周りの敵を浮かせる。', implemented: true },
  'ground-shot': { name: '地面撃ち', desc: '足元を撃ち、周りの敵を押し返す。', implemented: true },
  'step-shot': { name: 'ステップ撃ち', desc: '撃ちながら回り込み、着いた所でもう一発。', implemented: true },
  'charge-slash': { name: '溜め斬り', desc: '溜めた重い一撃。体勢も崩す。', implemented: true },
  'quick-swap': { name: '早替え', desc: '弾が残っていても素早く装填する。', implemented: true },
  gaze: { name: '凝視', desc: '太く長い光線を放つ。', implemented: true },
  'frost-shot': { name: '凍結弾', desc: '着弾した所に冷気が残り、敵が鈍る。', implemented: true },
  'meteor-drop': { name: '隕石落とし', desc: '狙った所へ遅れて隕石が落ちる。', implemented: true },
  'stay-gold': { name: 'STAY GOLD', desc: '宙返りしながら地面へ撃ち込む。', implemented: true },
  'black-hole': { name: 'ブラックホール', desc: '留まる弾が周りの敵を引き寄せる。', implemented: true },
  meteor: { name: '流星', desc: '周りへ星を降らせ、敵を押し返す。', implemented: true },
  'curse-kill': { name: '呪い殺す', desc: '回っている弾をその場で爆ぜさせる。', implemented: true },
  'fast-scan': { name: '高速スキャン', desc: '溜めている間、速くスキャンする。', implemented: true },
};

export const WEAPON_TECHNIQUE_KEYS = Object.keys(WEAPON_TECHNIQUES) as readonly WeaponTechniqueKey[];

/** 技が解放される熟練度。 */
export const WEAPON_TECHNIQUE_UNLOCK_LEVEL = 10;

/** 割り当て(表「武器スキル」G列・rev434 の写し・正は表)。PHILLガンには付けない。 */
export const WEAPON_TECHNIQUE_TABLE: Readonly<Record<string, WeaponTechniqueKey>> = {
  'handgun-t1': 'step-shot',
  'handgun-t1-derringer': 'charge-slash',
  'handgun-t1-crossbow': 'headshot',
  'handgun-t2': 'full-burst',
  'handgun-t2-handcannon': 'headshot',
  'handgun-t2-dualrange': 'stay-gold',
  'handgun-t2-scan': 'fast-scan',
  'handgun-t3': 'impact-shot',
  'handgun-t3-piledriver': 'finishing-shot',
  'handgun-t3-gunblade': 'charge-slash',
  'shotgun-t1': 'ground-shot',
  'shotgun-t1-focus': 'full-burst',
  'shotgun-t1-cycle': 'quick-swap',
  'shotgun-t2': 'charge-slash',
  'shotgun-t2-suppress': 'frost-shot',
  'shotgun-t2-coil': 'meteor',
  'shotgun-t2-satellite': 'curse-kill',
  'shotgun-t3': 'impact-shot',
  'shotgun-t3-flamer': 'incendiary',
  'shotgun-t3-homing': 'ground-shot',
  'rifle-t1': 'full-burst',
  'rifle-t1-bolt': 'full-burst',
  'rifle-t1-deserttech': 'quick-swap',
  'rifle-t2': 'finishing-shot',
  'rifle-t2-heavysniper': 'finishing-shot',
  'rifle-t2-icelance': 'frost-shot',
  'rifle-t3': 'finishing-shot',
  'rifle-t3-eyelaser': 'gaze',
  'rifle-t3-railgun': 'ground-shot',
  'glauncher-t1': 'incendiary',
  'glauncher-t1-rocket': 'step-shot',
  'glauncher-t2': 'impact-shot',
  'glauncher-t2-alchemy': 'quick-swap',
  'glauncher-t2-blob': 'black-hole',
  'glauncher-t3': 'quick-swap',
  'glauncher-t3-signal': 'meteor-drop',
};

/** 弾倉を使わない技(早替え・呪い殺す・高速スキャン)。全弾発射は残り全部を使う(§5 #2)。 */
export const WT_NO_AMMO_TECHNIQUES: readonly WeaponTechniqueKey[] = ['quick-swap', 'curse-kill', 'fast-scan'];
/** 再使用の待ちを使わない技(高速スキャン=溜めている間だけ効く・離しても何も出さない・社長指示2026-12-05)。 */
export const WT_NO_COOLDOWN_TECHNIQUES: readonly WeaponTechniqueKey[] = ['fast-scan'];

// ── 共通の数値(§1・§1b) ────────────────────────────────────────────────
/** 溜まるまでの長さ(ms・実時間=抉り打ちと同じ)。 */
export const WT_CHARGE_MS = 500;
/** 溜めの光と構えを出し始めるまで(ms・実時間・抉り打ちの BRAWLER_GOUGE_GLOW_DELAY_MS と同じ値)。この長さ未満の押下ではオート射撃も止めない。 */
export const WT_GLOW_DELAY_MS = 150;
/**
 * 溜めがオート射撃を止めていてよい最長(ms・押してから・実時間)。安全弁(社長報告2026-12-05「オート射撃が戻らない銃が結構あるかも」)。
 * 離しの知らせが届かない経路(操作層の入れ替え・取りこぼし)でも、ここを過ぎた溜めは消えてオート射撃が必ず戻る。
 * ヘッドショットの最終段(1.8秒)より十分長い=普通の溜めの操作には触れない。
 */
export const WT_CHARGE_MAX_HOLD_MS = 6000;
/** 再使用までの待ち(ms・gameTime・銃ごと)。技ごとの例外は WT_COOLDOWN_MS_BY_TECH(引くのは utils/weaponTechniques.gunTechCooldownMs)。 */
export const WT_COOLDOWN_MS = 10000;
/** 技ごとの待ちの例外(社長指示2026-12-05「ため切りはCD1秒」「地面撃ちはCD1秒」「衝撃弾はcd5秒」「(早替えは)CD5秒で」「呪い殺すはCD3秒」)。載っていない技は WT_COOLDOWN_MS。 */
export const WT_COOLDOWN_MS_BY_TECH: Readonly<Partial<Record<WeaponTechniqueKey, number>>> = { 'charge-slash': 1000, 'ground-shot': 1000, 'impact-shot': 5000, 'quick-swap': 5000, 'curse-kill': 3000 };
/** PC: 押している間にカーソルをこれ以上動かした押下は「狙いを付けた」=技の溜めにしない(px)。 */
export const WT_PC_AIM_MOVE_PX = 24;
/** HUD のポップ: 1.0 → 1.25 → 1.0 の長さ(ms)。 */
export const WT_HUD_POP_SCALE = 1.25;
export const WT_HUD_POP_MS = 360;

/**
 * 敵の方へ寄せて効く技(STAY GOLD の跳ぶ距離・流星の輪・ブラックホールの留まる所)が届く距離の下限(px)。
 * 上限=max(その銃の射程, この値)。銃の射程(拳銃 170・散弾 140 等)は画面に見えている敵より短いことが多いので、
 * 見えている敵に届くようにこの値までは伸ばす(社長指示2026-12-05「技は距離が短過ぎたり…」)。
 */
export const WT_TECH_SEEK_MIN_PX = 320;

// ── 技ごとの数値(§2 の叩き台・§1b・§5) ─────────────────────────────────
/** ヘッドショット: 段階の時刻(押してからの ms)と倍率。 */
export const WT_HEADSHOT_STAGE_MS: readonly number[] = [500, 1100, 1700];
export const WT_HEADSHOT_STAGE_MULT: readonly number[] = [3, 5, 8];
/** 全弾発射: 1発ごとの間隔(ms・gameTime)・扇の片側(度)・弾速の倍率。 */
export const WT_BURST_INTERVAL_MS = 100; // 社長指示2026-12-05「0.1秒にして」(持ち替えで撃ち尽くす形になり20msでは一気に見えたため・旧「早さを3倍に」60→20)
export const WT_BURST_HALF_ANGLE_DEG = 25;
export const WT_BURST_SPEED_MULT = 1.5;
/** 画竜点睛: 威力の倍率・体勢値の削り(%)。 */
export const WT_FINISHING_MULT = 6;
export const WT_FINISHING_POSTURE_PCT = 15;
/** 衝撃弾: 着弾の半径(px)。 */
export const WT_IMPACT_RADIUS_PX = 90;
/** 地面撃ち: 半径(px)と押し返しの強さ(反射神経の押しの倍率)。 */
export const WT_GROUND_RADIUS_PX = 140;
export const WT_GROUND_PUSH_MULT = 2;
/** 強個体・ボスへの、衝撃弾・地面撃ち・呪い殺す の体勢値の削り(%・1発ごと・§5 #3)。 */
export const WT_BLAST_POSTURE_PCT = 5;
/** 溜め斬り: 近接の威力の倍率・体勢値(%)・届く距離(近接の範囲の倍率)・止めとズーム。 */
export const WT_SLASH_MELEE_MULT = 2.5;
export const WT_SLASH_POSTURE_PCT = 10;
export const WT_SLASH_REACH_MULT = 1.25;
/** 溜め斬りの斬撃の絵の大きさの倍率(絵だけ・判定の届く距離 WT_SLASH_REACH_MULT とは別)。 */
export const WT_SLASH_FX_SCALE = 1.25;
/** 溜め斬りの斬撃の色(絵だけ): 芯=淡い金(刃筋)・縁=濃い金(当たりの光)。通常の近接の斬撃の色は変えない。 */
export const WT_SLASH_FX_CORE_TINT = 0xffe9a8;
export const WT_SLASH_FX_EDGE_TINT = 0xf5c542;
export const WT_SLASH_HITSTOP_MS = 110;
export const WT_SLASH_ZOOM_MAG = 0.22;
export const WT_SLASH_ZOOM_MS = 360;
export const WT_SLASH_ZOOM_HOLD_MS = 90;
/** 早替え: 装填の時間の倍率。 */
export const WT_QUICK_SWAP_RELOAD_MULT = 0.7;
/** 呪い殺す: 1発ごとの爆発の半径(px)と押し返し(反射神経の押しの倍率)。 */
export const WT_CURSE_RADIUS_PX = 60;
export const WT_CURSE_PUSH_MULT = 1;
/** 呪い殺す: 回っている弾を主人公から外向きへ弾き出す距離(px)と時間(ms・gameTime)。止まった所で全弾が同じ時刻に爆ぜる(社長指示2026-12-05)。 */
export const WT_CURSE_FLING_PX = 70;
export const WT_CURSE_FLING_MS = 180;
/**
 * 高速スキャン: 溜めている間だけ拍の速さが1.5倍(社長指示2026-12-05「溜めている間は1.5倍」)。
 * 速さは急に変えず、この長さ(ms・gameTime)で加減速しながら寄せる(拍の位置は飛ばない)。
 */
export const WT_FAST_SCAN_RATE = 1.5;
export const WT_FAST_SCAN_EASE_MS = 250;

// ── 第2便の技の数値(§2 の叩き台・§5・数値はすべて仮) ───────────────────────
/** 焼夷弾・凍結弾: 投げる先(敵が居ない時の前方の距離・px)・飛ぶ長さ(ms・gameTime)・放物線の頂点の高さ(px・絵だけ)。 */
export const WT_LOB_FORWARD_PX = 200;
export const WT_LOB_FLIGHT_MS = 520;
export const WT_LOB_PEAK_PX = 90;
/** 焼夷弾: 着弾で置く火炎瓶の床の広がり切る半径(px・火炎瓶Lv3と同じ)。 */
export const WT_INCENDIARY_SPREAD_PX = 90;
/** 凍結弾: 冷気の半径(px)・続く長さ(ms・gameTime)・ダメージの間隔(ms)・1回の量(通常の1発分への割合)・鈍足(割合・続く ms)。ボスは鈍足の強さ半分(アイスショットと同じ)。 */
export const WT_FROST_RADIUS_PX = 90;
export const WT_FROST_LIFE_MS = 3000;
export const WT_FROST_TICK_MS = 500;
export const WT_FROST_TICK_FRAC = 0.25;
export const WT_FROST_SLOW_PCT = 0.4;
export const WT_FROST_SLOW_MS = 700;
/** 隕石落とし: 遅れ(ms・gameTime)・半径(px)・威力(空爆の倍率)。 */
export const WT_METEOR_DROP_DELAY_MS = 2000;
export const WT_METEOR_DROP_RADIUS_PX = 130;
export const WT_METEOR_DROP_DAMAGE_MULT = 3;
/** ブラックホール: 前方の距離(px)・出ていく長さ(ms)・留まる長さ(ms)・引き寄せの半径(px)・引き寄せの強さ(塊弾の倍率)。 */
export const WT_BLACK_HOLE_FORWARD_PX = 120;
export const WT_BLACK_HOLE_TRAVEL_MS = 260;
export const WT_BLACK_HOLE_LIFE_MS = 3000;
export const WT_BLACK_HOLE_PULL_RADIUS_PX = 160;
export const WT_BLACK_HOLE_PULL_MULT = 2;
/** 流星: 数・輪の半径(px)・打ち上げてから落ちるまで(ms・gameTime)・1つの着弾の半径(px)・押し返し(反射神経の押しの倍率)・光弾の頂点(px・絵だけ)。 */
export const WT_METEOR_COUNT = 12;
export const WT_METEOR_RING_PX = 220;
export const WT_METEOR_FLIGHT_MS = 1000;
export const WT_METEOR_HIT_RADIUS_PX = 56;
export const WT_METEOR_PUSH_MULT = 1;
export const WT_METEOR_PEAK_PX = 260;
/** 凝視: 太さ・届く距離・威力の倍率(照射の長さは通常と同じ)。 */
export const WT_GAZE_WIDTH_MULT = 2;
export const WT_GAZE_RANGE_MULT = 2;
export const WT_GAZE_DAMAGE_MULT = 1.5;
/** ステップ撃ち: 回り込む道のり(px)・長さ(ms・gameTime)。動いている間は無敵。 */
export const WT_STEP_ARC_PX = 160;
export const WT_STEP_MS = 280;
/** ステップ撃ち: 側転の宙の頂点(px・絵だけ)・出始めのスローの倍率(社長指示2026-12-05「ステップ撃ちも側転、出始めスローから加速演出」)。 */
export const WT_STEP_PEAK_PX = 38;
export const WT_STEP_SLOW_SCALE = 0.35;
/** STAY GOLD: 下がる距離(px)・宙の長さ(ms・gameTime)・連射の間隔(ms)・1発の着弾の半径(px)・宙の頂点(px・絵だけ)・スローの倍率。 */
export const WT_STAY_GOLD_DIST_PX = 200;
export const WT_STAY_GOLD_AIR_MS = 300;
export const WT_STAY_GOLD_SHOT_MS = 40;
export const WT_STAY_GOLD_HIT_RADIUS_PX = 48;
export const WT_STAY_GOLD_PEAK_PX = 75;
export const WT_STAY_GOLD_SLOW_SCALE = 0.4;
