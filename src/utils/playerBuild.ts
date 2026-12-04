// BOT_AND_GHOST.md §2.11 裁定1(社長2026-07-30「攻撃力の基準=計測時のステータス・ビルドをそのまま
// 再現」)の共有部品。**記録側(playerTraits.ts)と消費側(ghostBuild.ts)が同じ1枚の変換を使う**ため、
// store/PixiJS非依存(型importのみ)の純関数だけをここに置く=ヘッドレスでテストできる。
//
// ドクトリン(§2.11補足「写すな、共通化しろ」):
//   ダメージ倍率・クリ率の式は既存のプレイヤー用純関数(skillCritMult/skillOutgoingDamageMult/
//   scavengerGunMult/…)を**そのまま使い回す**。そのために「計測時ビルドを着せた疑似Player」を1枚作り、
//   同じ関数へ渡す(式の複製は書かない)。その疑似Playerを作るのが buildPseudoPlayer。
//
// 武器(weapons/activeWeaponId)の復元だけは createWeapon(weaponUtils→gameStore)が必要でここには
// 置けない(headless縛り)。武器を載せる最後の一手は ghostBuild.ts が担当する。
import type { CharacterClass, Player, PlayerBuildSnapshot, Summon } from '../types/game';
import type { AvatarId } from '../data/avatars';
// ★research/SAME_ARENA.md §4-c(社長方針2026-08-23「持つべき情報はビルド」): 記録から**引ける数値は
// 引く**ために、今の数値表(クラス表・装備表)をここで参照する。どちらも data の葉=循環なし。
import { PLAYER_PROFILES } from '../data/playerProfiles';
import { aggregateEquipBonus, equipMaxHealthOf } from '../data/equipment';
// 熟練度(守護霊の熟練度の発注): 記録した時点の焼き値を守護霊に戻す時の正規化(store を読まない純関数)。
import { normalizeMasteryRecord } from './mastery';

/**
 * 同行守護霊の写し(BOT_AND_GHOST.md §2.15「討伐に付き合ってくれた人のビルドとステータス」/
 * §2.16 A「ClearedSlotに同行者名+ビルド写し」)。**持ち主の名前+その守護霊が使っていたビルド**だけを
 * 持つ(位置・HP等の実体の状態は入れない=記録として残す価値があるのは"誰の・どんなビルドか"だから)。
 * 将来オンラインで他人の守護霊が下りてきた時も同じ器で通る(名前=他人の名前・isOwn=false)。
 */
export interface GhostAllySnapshot {
  /** 守護霊の持ち主の名前(Summon.ghostName=プロファイルsrcName由来)。 */
  name: string;
  /** その守護霊のビルド写し(欠損=旧プロファイル由来で計測時ビルドが無い)。 */
  build?: PlayerBuildSnapshot;
  /** 絵の選択に使っているクラス(Summon.ghostClass)。カードのアイコン用。 */
  className?: CharacterClass;
  /** 自分のプロファイル由来か(オフラインは常にtrue。オンラインで他人の霊が来たらfalse)。 */
  isOwn?: boolean;
}

/** 場に居る同行守護霊(kind='ghost-ally')。居なければ undefined。 */
export const findGhostAlly = (summons: readonly Summon[]): Summon | undefined =>
  summons.find(s => s.kind === 'ghost-ally');

/**
 * 同行守護霊の写しを1枚取る(純粋なコピー=生きた参照を持たない)。名前が無い(=ghost-allyでない/
 * 不在)なら null=「同行者なし」。記録側(playerTraits.notifyBossClear)とリザルト表示側(store.ghostAlly)が
 * **同じ1枚の変換**を使う(§2.11補足「写すな、共通化しろ」)。
 */
export const ghostAllySnapshot = (ghost: Summon | undefined | null): GhostAllySnapshot | null => {
  if (!ghost || ghost.kind !== 'ghost-ally' || !ghost.ghostName) return null;
  return {
    name: ghost.ghostName,
    ...(ghost.ghostBuild ? { build: { ...ghost.ghostBuild } } : {}),
    ...(ghost.ghostClass ? { className: ghost.ghostClass } : {}),
    ...(ghost.ghostIsOwn !== undefined ? { isOwn: ghost.ghostIsOwn } : {}),
  };
};

/**
 * 現在のプレイヤーから「ビルドの写し」を1枚取る(純粋なコピー=生きた参照を持たない。
 * CLAUDE.md 実装精度の規律3)。旧snapshot(maxHealth/speed/level)の上位互換。
 * phill=そのランのPHILL計測(発射数/ヘッドショット数)。母数0なら率は載せない(=未記録)。
 * avatarId=記録時に選択していたアバター(gameStore.avatarId・視覚のみ)。省略/undefinedはnullとして
 * 記録する(=「アバターなし」。呼び出し側がstoreへアクセスできない旧経路/テストの後方互換)。
 */
export const snapshotPlayerBuild = (
  p: Player,
  phill?: { shots: number; headshots: number },
  avatarId?: AvatarId | null,
): PlayerBuildSnapshot => {
  const guns = p.weapons.filter(w => !w.isMelee);
  const active = guns.find(w => w.id === p.activeWeaponId) ?? guns[0];
  const melee = p.weapons.find(w => w.isMelee);
  return {
    maxHealth: p.maxHealth,
    speed: p.speed,
    level: p.level,
    gunKeys: guns.map(w => w.key).filter((k): k is string => k !== undefined),
    activeGunKey: active?.key,
    meleeKey: melee?.key,
    skills: [...p.skills],
    skillLevels: { ...p.skillLevels },
    equipment: { ...p.equipment },
    equipBonus: { ...p.equipBonus },
    critChance: p.critChance,
    magBonus: p.magBonus,
    reloadMult: p.reloadMult,
    subWeapons: [...p.subWeapons],
    startingSubWeapons: [...(p.startingSubWeapons ?? [])], // 出撃時のサブ(刀の排他で止めない側)も記録する
    subWeaponLevels: { ...p.subWeaponLevels },
    characterClass: p.characterClass,
    // research/GROWTH.md v4: 育成(攻撃力)も「計測時のビルド」の一部として記録する。
    // 記録側と消費側(buildPseudoPlayer)は同じ1枚の変換=片側だけ足すと永久にundefinedになる。
    growthAtkMult: p.growthAtkMult,
    growthCounterAcceptMs: p.growthCounterAcceptMs, // 強化「カウンター受付」も計測時のビルドの一部(2026-10-28)
    // 熟練度(守護霊の熟練度の発注「守護霊に載せます」): 記録した時点の焼き値。growthAtkMult と同じく記録と復元で対
    // (復元=buildPseudoPlayer の guardian)。「記録した時点の熟練度」=本人がその時点で持っていた段階。
    // 無視する出撃のうち練習等は resetGame が保存の段階から焼いた masteryRecordMult を写す。ボット・ベンチは `{}`/`1`。
    masteryMult: { ...(p.masteryRecordMult ?? p.masteryMult ?? {}) },
    masteryLoadoutMult: p.masteryRecordLoadoutMult ?? p.masteryLoadoutMult ?? 1,
    avatarId: avatarId ?? null,
    ...(phill && phill.shots > 0
      ? { phillShots: phill.shots, phillHeadshots: phill.headshots, phillHeadshotRate: phill.headshots / phill.shots }
      : {}),
  };
};

/** そのスナップショットが武器ロードアウトを持つか(=「計測時ビルドで戦う」が成立するか)。 */
export const buildHasLoadout = (snap: PlayerBuildSnapshot | undefined): boolean =>
  snap !== undefined && Array.isArray(snap.gunKeys) && snap.meleeKey !== undefined;

/**
 * 既存のプレイヤー用純関数へ渡すための「疑似Player」。live(召喚時点の本人)を土台に、
 * **ビルドに属する項目だけ**スナップショットで上書きする。スナップショットに無い項目(旧プロファイル)は
 * liveの値をそのまま使う=従来の「今のプレイヤー値を借用」へ自然にフォールバックする。
 *
 * 中立化する項目(=ビルドではなく「その瞬間のプレイヤーのバフ窓」):
 *   quickMagCritUntil / benkeiBuffUntil / scavengerBuffUntil は0にする。
 *   (knifeCombo* は2026-08-29に表示コンボへ一本化=フィールド自体が廃止。ゴースト除外は
 *    skillMeleeComboMult へ渡す finishCombo 引数を呼び出し側で0にする方式で維持。)
 *   ゴーストは弾薬を拾わず武器も持ち替えないので、これらの窓は本人のものを流用してはいけない
 *   (本人のバフがゴーストに乗る=ビルド再現ではなく二重取りになる)。関数自体は共通のまま通すので、
 *   将来ゴースト側でこれらの窓を持たせれば同じ式でそのまま効く。
 * 素通しにする項目(=中立化漏れではなく**意図して本人の値を乗せている**もの):
 *   育成の焼き値のうち growthAmmoMax / growthGoldMult / ddaBaseHp は上書きしない。守護霊は
 *   リザーブ∞で撃ち(弾上限を読む先が無い)・ゴールドを配らず・PPを持たないので、どれも読まれない。
 *   写すのは growthAtkMult(=ダメージ式が実際に読む1つ)だけ。
 * ※weapons/activeWeaponIdはここでは触らない(createWeaponが必要=ghostBuild.tsが被せる)。
 * ※x/y/width/height/health は「実体(ゴースト)側の値」で上書きして使う(位置依存のスナイパー倍率・
 *   失HP依存のバーサーカー倍率が実体基準になる)。上書きは ghostBuild.ts の ghostActorPlayer。
 */
/**
 * ★守護霊・幻影は格闘を使わない(research/BRAWLER.md §0-1・§8-2「守護霊は格闘のビルドでも従来のナイフで戦う」)。
 * `isMeleeOnlyMode` は Player を見るだけなので、疑似Player に 'brawler' が残ると守護霊の銃まで止まる=ここで外す。
 */
export const withoutBrawler = (p: Player): Player =>
  p.subWeapons?.includes('brawler')
    ? { ...p, subWeapons: p.subWeapons.filter(k => k !== 'brawler'), brawler: undefined }
    : p;

/**
 * @param opts.guardian 守護霊(味方として呼ぶ記録)の疑似プレイヤーか。true の時だけ、記録した時点の熟練度
 *   (`snap.masteryMult`・`snap.masteryLoadoutMult`)を正規化して持たせる(守護霊の熟練度の発注「守護霊に載せます」)。
 *   省略/false(幻影=敵として出る記録・その他)は `{}`/`1`(幻影の攻撃に熟練度を乗せない)。
 */
export const buildPseudoPlayer = (
  snap: PlayerBuildSnapshot | undefined, live: Player, opts?: { guardian?: boolean },
): Player => {
  // research/MASTERY.md v2 §3 / v2.1 A-12: 本人の今の焼き値は引き継がせない。記録が無い時に本人をそのまま返す道もあるので、
  // 上書きは外側のここで行う(どの道でも、守護霊=記録の値・記録に欄が無ければ `{}`/`1`、それ以外=`{}`/`1`)。
  const mastery = opts?.guardian
    ? normalizeMasteryRecord(snap?.masteryMult, snap?.masteryLoadoutMult, snap?.meleeKey) // 古い記録の旧 `melee`=記録の近接武器のキーとして読む
    : { masteryMult: {}, masteryLoadoutMult: 1 };
  return {
    ...withoutBrawler(buildPseudoPlayerRaw(snap, live)),
    masteryMult: mastery.masteryMult,
    masteryLoadoutMult: mastery.masteryLoadoutMult,
    // 記録へ写す値も本人の物は持たせない(疑似プレイヤーから記録を作る道=守護霊ソロ出撃でも本人の段階が混ざらない)。
    masteryRecordMult: undefined,
    masteryRecordLoadoutMult: undefined,
    // 武器の熟練度スキル(research/WEAPON_SKILLS.md §2「疑似プレイヤーには乗せない」): 空=どのスキルも効かない(masteryMult と同じ扱い)。
    // 収束が売りの3丁の広がりは今の値のまま(neutral=「収束あり」扱い)。
    weaponSkills: {},
    weaponSkillsNeutral: true,
    weaponSkillReadShotAt: undefined,
    weaponSkillQuickDrawReadyAt: undefined,
    // 武器の技(research/WEAPON_TECHNIQUES.md §1「疑似プレイヤーは空」)。
    weaponTechniques: {},
    gunTechReadyAt: undefined,
    // ハンティングの溜まり・カウンターマスター覚醒は本人の今の状態=写さない(記録が無く本人をそのまま返す道も含めて)。
    // ビルドは召喚1体につき1回作って使い回すので、写すと召喚した瞬間に本人が溜めていれば守護霊・幻影の近接が永久に伸び、
    // 覚醒の+30%も本人の分を借りる。守護霊・幻影の覚醒は自分のカウンター成立で付く分だけ(ghostActorPlayer が重ねる)。
    huntingCharged: false, huntingChargeStartedAt: 0, huntingSequence: undefined, huntingSeqUntil: undefined, huntingSeqIssen: undefined,
    counterMasterBuffUntil: 0,
  };
};
const buildPseudoPlayerRaw = (snap: PlayerBuildSnapshot | undefined, live: Player): Player => {
  if (!snap) return live;
  // ★★research/SAME_ARENA.md §4-c(社長方針2026-08-23):
  // 「**持つべき情報はビルドであって、何を持ってるのか?さえ分かれば、あとはゲーム内の規定数値に
  //   変換すればいいだけ。後から数値仕様が変わっても勝手に揃うはず**」
  //
  // ⇒ **持ち物(クラス・装備・スキル・武器の識別子)から引ける数値は、記録の値を信じず"今の表"から引く。**
  // 記録に焼かれた数値は**識別子が欠けている旧データのフォールバック**としてだけ使う。
  //
  // これが無いと何が起きるか(実例・v0.25.3854で社長が発見): 固定守護霊の記録は
  // `maxHealth = 120 + 装備` で焼かれていたが、**プレイヤーの実際の初期HPは 130**
  // (`PLAYER_PROFILES[class].maxHp`)。**記録が数値を持っていたせいで、基準値が動いた事実に
  // 追随できず10ズレたまま固まっていた。** 下の導出にすると、この種のズレは**構造的に起きない**。
  const equipment = snap.equipment ?? live.equipment;
  const cls = snap.characterClass ?? live.characterClass;
  const classMaxHp = cls ? PLAYER_PROFILES[cls]?.maxHp : undefined;
  // 装備の効果は**100%持ち物から引ける**(記録のequipBonusは信じない=改造耐性にもなる)。
  const derivedEquipBonus = snap.equipment ? aggregateEquipBonus(snap.equipment) : undefined;
  // 最大HP=クラスの素のHP+装備のHP加算。クラスが判らない旧データだけ記録の数値へ落ちる。
  // ※永続強化(育成)のHP加算は**この式に含めない**——別軸で、かつ社長裁定2026-08-23で保留中。
  const derivedMaxHealth = classMaxHp !== undefined && snap.equipment
    ? classMaxHp + equipMaxHealthOf(snap.equipment)
    : undefined;
  return {
    ...live,
    maxHealth: derivedMaxHealth ?? snap.maxHealth,
    speed: snap.speed,
    level: snap.level,
    characterClass: cls,
    skills: snap.skills ?? live.skills,
    skillLevels: snap.skillLevels ?? live.skillLevels,
    equipment,
    equipBonus: derivedEquipBonus ?? snap.equipBonus ?? live.equipBonus,
    critChance: snap.critChance ?? live.critChance,
    magBonus: snap.magBonus ?? live.magBonus,
    reloadMult: snap.reloadMult ?? live.reloadMult,
    subWeapons: snap.subWeapons ?? live.subWeapons,
    // 出撃時のサブ(刀でも止めない側)は記録どおり。本人の値は持たせない(サブの記録が無い旧データだけ本人の所持に合わせる)。
    startingSubWeapons: snap.startingSubWeapons ?? (snap.subWeapons === undefined ? live.startingSubWeapons : []),
    subWeaponLevels: snap.subWeaponLevels ?? live.subWeaponLevels,
    // research/GROWTH.md v4(社長裁定Q4): 育成(攻撃力)は計測時の値を復元する。欠損=旧データは 1.0(0段)。
    growthAtkMult: snap.growthAtkMult ?? 1,
    growthCounterAcceptMs: snap.growthCounterAcceptMs ?? 0, // 欠損(旧データ)=0段
    levelAtkMult: 1, // ラン内の攻撃力カード(stat)は本人のもの=写さない(一時バフと同じ中立化)
    // 一時バフ窓の中立化(上のコメント参照)。
    quickMagCritUntil: 0,
    benkeiBuffUntil: 0,
    scavengerBuffUntil: 0,
    // SKILL_BUILD_REDESIGN.md §23: 消費カード(実プレイヤー限定・ガチャ外)も同じ理由で中立化する。
    // 本人が取得したバフがゴーストにも乗ると二重取りになる(上のコメントと同じ原則)。
    consumableScrapUntil: 0,
    consumableAttackUntil: 0,
    consumableSpeedUntil: 0,
    consumableXpUntil: 0,
    consumableProtectionUntil: 0,
    // B10 血の覚醒: 本人の覚醒を守護霊・幻影に乗せない(乗ると覚醒中に計測したビルドの守護霊が永久に×1.5)。
    bloodMeter: 0, bloodLastGainAt: 0, bloodAwakenUntil: 0, bloodAwakenStartedAt: 0, bloodAwakenEndedAt: 0,
  };
};
