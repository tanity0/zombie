// CRIT-UNIFY §9.3(社長裁定F): 汎用パリィ家系(combatTickの接触dashParried/ブラストパリィ)の反撃を
// crit=trueへ統一したことの検証(旧「見た目クリ・中身非クリ」の解消)。
//  - ボス対象: crit=trueとcounter体勢属性がdamageEnemyへ渡り、移動半減窓+体勢20%削りが乗る。
//  - 通常敵対象: 現行クリ規則どおり5秒スタン(stunDurationMult込み)がノックバックと併存する。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useGameStore, STUN_DURATION_MS } from '../store/gameStore';
import { applyContactDamage, applyPumpkinBlastDamage, NOOP_COMBAT_EFFECTS } from './combatTick';
import { spawnEnemyAt } from './enemyUtils';
import { bossPostureMax } from './bossPosture';

const setupPlayerAt = (x: number, y: number, counterWindowMs: number, stunDurationMult = 1) => {
  useGameStore.getState().resetGame('warrior');
  const now = Date.now();
  useGameStore.setState(s => ({
    player: {
      ...s.player, x, y, counterWindowEnd: now + counterWindowMs, invulnerable: false,
      stunDurationMult,
    },
  }));
};

describe('CRIT-UNIFY §9.3: 接触パリィ(dashParried)の反撃はcrit=true', () => {
  // ★research/dps-sim/POSTURE_SPEC.md §2・§6 A5: カウンター=防いだ技の重み×5%。汎用の 'charge' は城ボスの台帳に無い=識別できない=ボスは重み1(5%)。
  it('ボス(giantbat)への突進パリィ反撃は体勢を削る(識別できない技=重み1=5%)', () => {
    setupPlayerAt(0, 0, 400);
    const player = useGameStore.getState().player;
    const boss = spawnEnemyAt('giantbat', player.x, player.y, useGameStore.getState().gameTime);
    boss.aiPhase = 'charge'; // 汎用フェーズ=パリィ対象(isDashParryCounterPhase)
    boss.health = boss.maxHealth; // 反撃で倒れないよう十分なHPを確保
    useGameStore.setState({ enemies: [boss] });

    applyContactDamage(useGameStore.getState().gameTime, false, 0, NOOP_COMBAT_EFFECTS);

    const after = useGameStore.getState().enemies.find(e => e.id === boss.id);
    expect(after).toBeTruthy();
    expect(after!.bossPosture).toBe(76); // 城ボス最大80の5%
    // ①の中央適用: crit=trueがdamageEnemyを経由してbossSlowUntilも同時に立つ。
    expect(after!.bossSlowUntil).toBeGreaterThan(useGameStore.getState().gameTime);
  });

  it('通常敵(zombie)への突進パリィ反撃は5秒スタン(stunDurationMult込み)をノックバックと併存させる', () => {
    setupPlayerAt(0, 0, 400, 2); // stunDurationMult=2
    const player = useGameStore.getState().player;
    const zombie = spawnEnemyAt('zombie', player.x, player.y, useGameStore.getState().gameTime);
    zombie.aiPhase = 'charge';
    zombie.health = 9999; // 反撃で倒れないように
    useGameStore.setState({ enemies: [zombie] });
    const gt = useGameStore.getState().gameTime;

    applyContactDamage(gt, false, 0, NOOP_COMBAT_EFFECTS);

    const after = useGameStore.getState().enemies.find(e => e.id === zombie.id);
    expect(after).toBeTruthy();
    // 5秒×stunDurationMult(2)=10秒ぶんスタンする。
    expect(after!.stunUntil).toBeCloseTo(gt + STUN_DURATION_MS * 2, -1);
    // ノックバックも従来どおり乗っている(併存)。
    expect(after!.knockbackVx !== 0 || after!.knockbackVy !== 0).toBe(true);
  });
});

describe('CRIT-UNIFY §9.3: ブラストパリィ(パンプキン着地爆発)の反撃はcrit=true', () => {
  // ★v0.25.3169(社長指示): pumpkin はボス式クリ(移動半減 bossSlowUntil)の対象外。
  // ★v0.25.3296(社長指示「パンプキンなどの強敵にも紫システムだけ追加」): 体勢システム(紫)の
  // **対象になった**(POSTURE_ELITE_TYPES)。パリィ反撃('counter'インパクト)で体勢ゲージが削れる。
  it('強敵(pumpkin)はパリィ反撃で体勢が削れる(紫対象・v0.25.3296)。ボス式の移動半減は付かないまま', () => {
    setupPlayerAt(0, 0, 400);
    const player = useGameStore.getState().player;
    const boss = spawnEnemyAt('pumpkin', 400, 400, useGameStore.getState().gameTime);
    boss.health = boss.maxHealth;
    useGameStore.setState({
      enemies: [boss],
      pumpkinBlasts: [{ x: player.x + player.width / 2, y: player.y + player.height / 2, radius: 80, damage: 10, enemyId: boss.id }],
    });

    applyPumpkinBlastDamage(NOOP_COMBAT_EFFECTS, { thorOrbitDist: 300, thorCounterLeapMs: 500 });

    const after = useGameStore.getState().enemies.find(e => e.id === boss.id);
    expect(after).toBeTruthy();
    expect(after!.bossPosture).toBeDefined();        // ★v0.25.3296: 紫(体勢)対象=カウンターで削れている
    expect(after!.bossPosture!).toBeLessThan(60);    // エリートの体勢上限60から削れた値
    expect(after!.bossSlowUntil).toBeUndefined();    // ★v0.25.3169: ボス式の「移動半減」は付かないまま
    // 気絶が残らないのは**パリィのノックバック仕様**(dashParriedEnemyPatch が凍結系を解除する・
    // v0.25.3127)であって、クリの扱いとは別。クリ=気絶になったことは通常のクリ経路で担保する。
    expect(after!.stunUntil).toBeUndefined();
  });
});

// ★v0.25.3591(社長指示「これ(骨刃)はカウンターしても体勢値は削るけど、ダメージは入らないように
// して」/「同じく氷刃も」): 飛んでくる刃を弾いた時だけ、**反撃のHPダメージを0にして体勢は通常どおり削る**。
// ボス本体の技(薙ぎ・着地・踏み鳴らし等)のパリィは従来どおりダメージが入る=上のテストが担保。
describe('刃のパリィ(parryNoDamage): 体勢は削るがHPダメージは入らない', () => {
  it('骨刃/氷刃を弾くと、体勢だけ削れてHPは1も減らない', () => {
    setupPlayerAt(0, 0, 400);
    const player = useGameStore.getState().player;
    const boss = spawnEnemyAt('rafi', 900, 900, useGameStore.getState().gameTime);
    boss.health = boss.maxHealth;
    useGameStore.setState({
      enemies: [boss],
      pumpkinBlasts: [{
        x: player.x + player.width / 2, y: player.y + player.height / 2,
        radius: 80, damage: 10, enemyId: boss.id, ice: true, parryNoDamage: true,
      }],
    });

    applyPumpkinBlastDamage(NOOP_COMBAT_EFFECTS, { thorOrbitDist: 300, thorCounterLeapMs: 500 });

    const after = useGameStore.getState().enemies.find(e => e.id === boss.id);
    expect(after).toBeTruthy();
    expect(after!.health).toBe(boss.maxHealth);              // ★HPは減らない
    expect(after!.bossPosture).toBeDefined();
    expect(after!.bossPosture!).toBeLessThan(bossPostureMax(after!)); // ★体勢は削れている(maxは関数から)
  });

  it('旗が無い普通のブラストパリィは従来どおりHPダメージが入る(刃だけの特例であることの担保)', () => {
    setupPlayerAt(0, 0, 400);
    const player = useGameStore.getState().player;
    const boss = spawnEnemyAt('rafi', 900, 900, useGameStore.getState().gameTime);
    boss.health = boss.maxHealth;
    useGameStore.setState({
      enemies: [boss],
      pumpkinBlasts: [{
        x: player.x + player.width / 2, y: player.y + player.height / 2,
        radius: 80, damage: 10, enemyId: boss.id,
      }],
    });

    applyPumpkinBlastDamage(NOOP_COMBAT_EFFECTS, { thorOrbitDist: 300, thorCounterLeapMs: 500 });

    const after = useGameStore.getState().enemies.find(e => e.id === boss.id);
    expect(after!.health).toBeLessThan(boss.maxHealth);
  });
});

// 社長報告2026-10-12「ジャンプ攻撃をカウンターしてパンプキン倒すと、消える。報酬も出ない」。
// カウンターの2経路(着地の弾き/突進の弾き)は damageEnemy を直に呼ぶだけで、銃キル等が呼び手側で出す
// 経験値・通貨・強個体の武器箱を出していなかった。倒した時は rewardCounterKill で同じ一式を出す。
describe('カウンターで倒した時も報酬が出る(rewardCounterKill)', () => {
  // 武器箱は addPickup の合流点で Math.random() < GOLD_CRATE_RATE(2%)のとき金箱(bounty-chest)へ化ける。
  // 型まで見るので乱数を「化けない側」へ固定する(フルランで約2%の確率で落ちていた原因)。
  // カウンターの窓は Date.now() 基準(setupPlayerAt の now+400ms)なので、時計も止めて
  // 重い並列実行で窓を跨ぐ可能性を消す。
  beforeEach(() => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const frozen = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(frozen);
  });
  afterEach(() => { vi.restoreAllMocks(); });
  it('パンプキンの着地をカウンターして倒す → 死体が残り、経験値と武器箱が落ちる', () => {
    setupPlayerAt(0, 0, 400);
    const player = useGameStore.getState().player;
    const boss = spawnEnemyAt('pumpkin', 400, 400, useGameStore.getState().gameTime);
    boss.health = 1; // 反撃の一撃で倒れる
    useGameStore.setState({
      enemies: [boss], pickups: [],
      pumpkinBlasts: [{ x: player.x + player.width / 2, y: player.y + player.height / 2, radius: 80, damage: 10, enemyId: boss.id }],
    });
    applyPumpkinBlastDamage(NOOP_COMBAT_EFFECTS, { thorOrbitDist: 300, thorCounterLeapMs: 500 });
    const st = useGameStore.getState();
    const corpse = st.enemies.find(e => e.id === boss.id);
    expect(corpse?.corpseUntil).toBeDefined(); // 消えずに吹き飛ぶ死体として残る
    expect(st.pickups.some(p => p.type === 'weapon-crate' && p.id === `pickup-crate-${boss.id}`)).toBe(true);
    expect(st.pickups.some(p => p.id.startsWith('pickup-xp-counter-'))).toBe(true);
  });
  it('突進をカウンターして倒した時も同じく報酬が出る', () => {
    setupPlayerAt(0, 0, 400);
    const p = useGameStore.getState().player;
    const z = spawnEnemyAt('pumpkin', p.x, p.y, useGameStore.getState().gameTime); // 上の giantbat と同じ置き方=接触
    z.aiPhase = 'charge'; z.health = 1;
    useGameStore.setState({ enemies: [z], pickups: [] });
    applyContactDamage(useGameStore.getState().gameTime, false, 0, NOOP_COMBAT_EFFECTS);
    const st = useGameStore.getState();
    expect(st.pickups.some(q => q.id === `pickup-crate-${z.id}`)).toBe(true);
    expect(st.pickups.some(q => q.id.startsWith('pickup-xp-counter-'))).toBe(true);
  });
});
