// 敵の弱点の銃種(research/GUN_WEAKNESS.md §2 の表の写し・社長のスプシ「敵の弱点の銃種」revision 110)。
// ★純データ+純関数だけ(store・描画・時計に依存しない葉)。いまは「弱点実験室」(utils/weaknessLab)だけが読む。
// 表を直す時はここだけ(呼び手に弱点を直書きしない)。
import type { EnemyType } from '../types/game';

/** 弱点の種類=銃のカテゴリ(CATALOG の category)と延焼(プレイヤー側の燃焼の継続ダメージ)。 */
export type GunWeakKind = 'handgun' | 'shotgun' | 'rifle' | 'glauncher' | 'phill' | 'burn';
export const GUN_WEAK_KINDS: readonly GunWeakKind[] = ['handgun', 'shotgun', 'rifle', 'glauncher', 'phill', 'burn'];

/** 1体の弱点(最大2つ・空=弱点なし)。 */
export type GunWeakRow = readonly GunWeakKind[];

/** 敵の型 → 弱点(城ボス giantbat は下の GIANTBAT_WEAKNESS_BY_STAGE)。表に無い型=弱点なし。 */
export const GUN_WEAKNESS: Readonly<Partial<Record<EnemyType, GunWeakRow>>> = {
  bat: ['shotgun', 'handgun'],
  skeleton: ['shotgun', 'rifle'],
  zombie: ['handgun', 'rifle'],
  plant: ['handgun', 'rifle'],
  ghost: ['handgun', 'rifle'],
  werewolf: ['shotgun', 'glauncher'],
  lich: ['shotgun', 'glauncher'],
  'lab-zombie-1': ['phill'],
  'lab-zombie-2': ['phill'],
  pumpkin: ['glauncher', 'shotgun'],
  driller: ['rifle', 'glauncher'],
  logger: ['rifle', 'glauncher'],
  'lab-zombie-3': ['phill'],
  screamer: ['rifle', 'handgun'],
  hunter: ['glauncher', 'burn'],
  hangedman: [],
  'lab-crawler': ['glauncher', 'burn'],
  reaper: ['shotgun', 'burn'],
  mimir: ['rifle'],
  jormungand: ['glauncher', 'burn'],
  skadi: ['handgun', 'burn'],
  thor: ['shotgun'],
  miguel: ['rifle'],
  jibril: ['glauncher'],
  rafi: ['handgun'],
  uri: ['shotgun'],
  suriel: ['handgun'],
  acrasiel: [],
  idol: ['phill', 'burn'],
  phillboss: ['shotgun', 'glauncher'],
  'bounty-ranged': ['shotgun', 'handgun'],
  'bounty-melee': ['handgun', 'rifle'],
  'bounty-balance': ['rifle', 'glauncher'],
  'bounty-maiko': ['shotgun', 'glauncher'],
  'mutant-hero': [],
  'mutant-liberty': ['shotgun', 'glauncher'],
  'mutant-astro': ['rifle', 'glauncher'],
  'mutant-wraith': ['handgun', 'burn'],
  'lake-lord': ['glauncher', 'burn'],
  'guardian-phantom': [],
  scarecrow: [],
};

/** 城ボス(giantbat)はステージで別の弱点。台帳に無いステージ(stage-2・stage-6・EX 等)は 'other' の行(§1-6)。 */
export const GIANTBAT_WEAKNESS_BY_STAGE: Readonly<Record<string, GunWeakRow>> = {
  'stage-1': ['shotgun', 'handgun'], // 搬送体
  'stage-3': ['rifle', 'burn'], // 樹木管理員
  'stage-4': ['handgun', 'rifle'], // 衛生兵
  'stage-5': ['handgun', 'glauncher'], // 軍隊
  'stage-7': ['shotgun', 'burn'], // グレン
  other: ['shotgun', 'glauncher'], // stage-2・その他(変異体(飛行型))
};

/** その敵の弱点(ステージは城ボスだけが見る)。 */
export const gunWeaknessesOf = (type: EnemyType, stageId: string): GunWeakRow =>
  type === 'giantbat'
    ? (GIANTBAT_WEAKNESS_BY_STAGE[stageId] ?? GIANTBAT_WEAKNESS_BY_STAGE.other)
    : (GUN_WEAKNESS[type] ?? []);

/** この当たりは弱点か(kind=当たりの銃のカテゴリ or 'burn'・null=弱点の対象外の当たり)。 */
export const isGunWeaknessHit = (type: EnemyType, stageId: string, kind: GunWeakKind | null | undefined): boolean =>
  kind != null && gunWeaknessesOf(type, stageId).includes(kind);
