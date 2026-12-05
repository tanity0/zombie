// 訓練(M0)#9 退場&救出 → #10 終盤ダンジョン → クリア を store の上で通す(TUTORIAL_STAGE.md「★M0 #9・#10 実装仕様」)。
// 受け入れ条件1(被弾でも撃破でも必ず最後まで通る)・6(武器箱の中身は必ずフレアガン・受け取るまで封印)・
// 7(端末→最後の一文→任務達成=gameWon)と、撃破の枝の「報酬なし」・ダンジョンの「経験値なし」・左右の壁を固定する。
import { describe, it, expect, beforeEach } from 'vitest';
import { useGameStore, isInputLocked, TUTORIAL_MEDIC_INDEX, TUTORIAL_SOLDIER_INDEX } from './gameStore';
import { beginM0Cutscene, runM0CutsceneTick, runM0DungeonTick } from '../utils/m0FinaleTick';
import {
  M0_DUNGEON_START_X, M0_DUNGEON_LEFT_X, M0_DUNGEON_RIGHT_X, M0_TERMINAL_X, M0_TERMINAL_Y, M0_REPORT_TEXT,
} from '../utils/m0Finale';
import { spawnEnemyAt } from '../utils/enemyUtils';
import { clampRectToPlayableArea, type PlayableAreaCtx } from '../world/playableArea';
import type { EscortSoldier } from '../types/game';
import type { TutorialId } from '../data/tutorials';

const DT = 16;

const setupBeforeCutscene = () => {
  useGameStore.getState().resetGame('assault');
  const p = useGameStore.getState().player;
  const esc = (id: string, idx: number, x: number): EscortSoldier => ({ id, baseId: 'base-0', x, y: 0, face: 1, soldierIndex: idx, fireAt: 0, dwellMs: 0, moving: false });
  useGameStore.setState({
    farBackdrop: 'tutorial', gameTime: 100000, pickups: [], enemies: [], breakableProps: [],
    player: { ...p, x: 3200 - p.width / 2, y: -p.height / 2, health: 1, subWeapons: [] }, // M0 は出撃時にサブ0
    escorts: [esc('escort-tutorial-soldier', TUTORIAL_SOLDIER_INDEX, 3150), esc('escort-tutorial-medic', TUTORIAL_MEDIC_INDEX, 3100)],
    npcDialogueQueue: [{ name: 'ジュン', text: '治療します！' }],
    wallEventQueue: [{ id: 1, kind: 'depth', title: 'x', sub: 'y', color: '#fff' }],
    m0AdvanceLimitX: 3300,
  });
};

/** #9 を最後まで回す(世界は止めたまま・台詞の時計だけ進む=useGameLoop の早期 return と同じ)。返り値=見た段階の並び。 */
const runCutsceneToEnd = (): string[] => {
  const seen: string[] = [];
  let gt = useGameStore.getState().gameTime;
  for (let i = 0; i < 6000 && useGameStore.getState().m0Cutscene; i++) {
    gt += DT;
    useGameStore.setState({ gameTime: gt });
    useGameStore.getState().updateNpcDialogue(gt);
    runM0CutsceneTick(gt, DT);
    const cs = useGameStore.getState().m0Cutscene;
    if (cs && seen[seen.length - 1] !== cs.stage) seen.push(cs.stage);
  }
  return seen;
};

/** #10 を最後まで回す。説明は出したことだけ記録(ここではポップアップは開かない=すぐ閉じた扱い)。 */
const runDungeonToEnd = (shown: TutorialId[]): void => {
  let gt = useGameStore.getState().gameTime;
  for (let i = 0; i < 20000 && !useGameStore.getState().gameWon; i++) {
    gt += DT;
    useGameStore.setState({ gameTime: gt });
    useGameStore.getState().updateNpcDialogue(gt);
    runM0DungeonTick(gt, DT, id => shown.push(id));
    const st = useGameStore.getState();
    // 武器箱は出たら歩いて受け取る / 群れが出たら端末へ歩く(移動はここでは瞬間で代用)
    const box = st.pickups.find(p => p.m0SubWeapon);
    if (box) st.collectPickup(box.id);
    if (st.m0Dungeon?.phase === 'run') {
      const p = st.player;
      useGameStore.setState({ player: { ...p, x: M0_TERMINAL_X - p.width / 2, y: M0_TERMINAL_Y - p.height / 2 } });
    }
  }
};

describe('M0 #9 → #10 → クリア(store の上で通す)', () => {
  beforeEach(setupBeforeCutscene);

  it('被弾の枝: #9 の全段階を通り、#10 の開始位置へ置き直され、クリアまで通る', () => {
    const h = spawnEnemyAt('hunter', 3500, -100, 100000);
    h.m0NoReward = true;
    useGameStore.getState().addEnemy(h);
    beginM0Cutscene(100000);
    // 突入のフレームの片付け
    const s0 = useGameStore.getState();
    expect(s0.npcDialogueQueue).toEqual([]);
    expect(s0.wallEventQueue).toEqual([]);
    expect(s0.m0AdvanceLimitX).toBeNull();
    expect(isInputLocked()).toBe(true); // 受け入れ条件2: 操作できない
    const hp0 = s0.player.health;

    let hitDuring = false;
    const seen: string[] = [];
    let gt = 100000;
    for (let i = 0; i < 6000 && useGameStore.getState().m0Cutscene; i++) {
      gt += DT;
      useGameStore.setState({ gameTime: gt });
      useGameStore.getState().updateNpcDialogue(gt);
      runM0CutsceneTick(gt, DT);
      const st = useGameStore.getState();
      if (st.player.health < hp0) hitDuring = true;
      if (st.m0Cutscene && seen[seen.length - 1] !== st.m0Cutscene.stage) seen.push(st.m0Cutscene.stage);
      if (st.m0Cutscene) expect(isInputLocked()).toBe(true);
    }
    expect(seen).toEqual(['fade-out', 'set', 'fade-in', 'greg-jump', 'greg-line', 'flare-fly', 'flare-jump', 'mira', 'glen', 'jun', 'run', 'fade-out-2', 'warp', 'fade-in-2']);
    expect(hitDuring).toBe(false); // プレイヤーは無敵(跳びは誰にも当たらない)
    const s1 = useGameStore.getState();
    expect(s1.m0Cutscene).toBeNull();
    expect(s1.m0Fade).toBeNull();
    expect(s1.m0Dungeon?.phase).toBe('radio');
    expect(s1.player.x + s1.player.width / 2).toBe(M0_DUNGEON_START_X);
    expect(s1.player.health).toBe(s1.player.maxHealth); // カットシーン明けに全快
    expect(s1.escorts).toEqual([]);
    expect(s1.enemies).toEqual([]);
    expect(s1.m0LeftLimitX).toBe(M0_DUNGEON_LEFT_X);
    expect(s1.m0DungeonRightX).toBe(M0_DUNGEON_RIGHT_X);
    expect(isInputLocked()).toBe(false);

    const shown: TutorialId[] = [];
    expect(s1.player.subWeapons).toEqual([]);
    runDungeonToEnd(shown);
    const s2 = useGameStore.getState();
    expect(s2.gameWon).toBe(true);
    expect(shown).toEqual(['m0-torch', 'm0-rank', 'm0-subweapon']);
    expect(s2.player.subWeapons).toEqual(['flare-gun']); // 受け入れ条件6: 中身は必ずフレアガン
    expect(s2.wallBandText).toBe(M0_REPORT_TEXT);        // 受け入れ条件7: 最後の一文
    expect(s2.hudDirector.rank).toBe(2);                 // 受け入れ条件5: 1段上がる
    expect(s2.m0Unlocked.ammo).toBe(true);               // 松明を置いた瞬間に弾薬ドロップの封印が解ける
    // 敵はバットとスケルトンだけ(受け入れ条件4)
    expect(new Set(s2.enemies.map(e => e.type))).toEqual(new Set(['bat', 'skeleton']));
  });

  it('撃破の枝: 報酬も撃破の演出も出さず、台本用のハンターを置き直して最後まで通る', () => {
    const h = spawnEnemyAt('hunter', 3300, 0, 100000);
    h.m0NoReward = true;
    h.health = 1;
    useGameStore.getState().addEnemy(h);
    useGameStore.getState().damageEnemy(h.id, 99999);
    const sk = useGameStore.getState();
    expect(sk.enemies.some(e => e.id === h.id)).toBe(false);
    expect(sk.pickups.filter(p => p.type === 'experience')).toEqual([]); // 経験値を落とさない
    expect(sk.bossCorpse).toBeNull();                                   // 崩壊の演出を出さない
    beginM0Cutscene(100000);
    const seen = runCutsceneToEnd();
    expect(seen).toContain('greg-jump');
    expect(seen).toContain('flare-jump');
    expect(useGameStore.getState().m0Dungeon).not.toBeNull();
    runDungeonToEnd([]);
    expect(useGameStore.getState().gameWon).toBe(true);
  });

  it('グレッグへの跳びは、溜めの頭で狙いが決まり(予告が出る)、着地でグレッグが倒れる', () => {
    beginM0Cutscene(100000);
    let gt = 100000;
    let crouchSeenAt = -1, jumpAimOk = false;
    for (let i = 0; i < 3000; i++) {
      gt += DT;
      useGameStore.setState({ gameTime: gt });
      useGameStore.getState().updateNpcDialogue(gt);
      runM0CutsceneTick(gt, DT);
      const st = useGameStore.getState();
      const cs = st.m0Cutscene!;
      const hunter = st.enemies.find(e => e.id === cs.hunterId);
      if (hunter?.aiPhase === 'crouch' && crouchSeenAt < 0) {
        crouchSeenAt = gt;
        const greg = st.escorts.find(e => e.soldierIndex === TUTORIAL_SOLDIER_INDEX)!;
        expect(hunter.m0JumpStartAt).toBe(gt);              // 予告=溜めの頭から
        expect(hunter.m0JumpAimX).toBe(greg.x);
        jumpAimOk = true;
      }
      if (cs.stage === 'greg-line') {
        expect(cs.gregFallAt).not.toBeNull();
        break;
      }
    }
    expect(jumpAimOk).toBe(true);
  });
});

describe('M0 #10 のその他の決め', () => {
  beforeEach(setupBeforeCutscene);

  it('ダンジョンの中は経験値を落とさない', () => {
    useGameStore.setState({ m0Dungeon: { phase: 'cycle', phaseAt: 0, radioQueued: true, torchPopupShown: true, cycleMs: 0, peakFired: false, lastQuietSpawnMs: 0, bandClearAt: null } });
    const e = spawnEnemyAt('bat', 3800, 0, 100000);
    useGameStore.getState().dropEnemyXp(e, 3800, 0, 'pickup-xp-test');
    expect(useGameStore.getState().pickups).toEqual([]);
  });

  it('台本の武器箱は金箱に化けず、開けると銃もスクラップも出さずフレアガン(Lv1・待ち時間0)だけ', () => {
    for (let i = 0; i < 40; i++) {
      useGameStore.setState({ pickups: [] });
      const p0 = useGameStore.getState().player;
      useGameStore.setState({ player: { ...p0, subWeapons: [], subWeaponLevels: {}, subWeaponCooldowns: {} } });
      const weaponsBefore = useGameStore.getState().player.weapons.length;
      useGameStore.getState().addPickup({ id: `m0-box-${i}`, x: 3700, y: 0, type: 'weapon-crate', value: 0, m0SubWeapon: 'flare-gun' });
      const box = useGameStore.getState().pickups[0];
      expect(box.type).toBe('weapon-crate');
      useGameStore.getState().collectPickup(box.id);
      const st = useGameStore.getState();
      expect(st.player.subWeapons).toEqual(['flare-gun']);
      expect(st.player.subWeaponLevels['flare-gun']).toBe(1);
      expect(st.player.subWeaponCooldowns['flare-gun']).toBe(0);
      expect(st.player.weapons.length).toBe(weaponsBefore);
      expect(st.pickups.filter(p => p.type === 'strap')).toEqual([]);
    }
  });

  it('左の壁は全員に効き、右の壁は渡した時だけ(=プレイヤーの移動だけ)効く', () => {
    const ctx: PlayableAreaCtx = { farBackdrop: 'tutorial', labTheme: false, corridorMode: false, m0AdvanceLimitX: null, corridorRunInActive: false, m0LeftLimitX: M0_DUNGEON_LEFT_X };
    expect(clampRectToPlayableArea(3000, 0, 40, 40, ctx).x).toBe(M0_DUNGEON_LEFT_X - 20);
    expect(clampRectToPlayableArea(5000, 0, 40, 40, ctx).x).toBe(5000); // 右の壁を渡していない=敵・湧きは通る
    expect(clampRectToPlayableArea(5000, 0, 40, 40, { ...ctx, m0DungeonRightX: M0_DUNGEON_RIGHT_X }).x).toBe(M0_DUNGEON_RIGHT_X - 20);
  });
});
