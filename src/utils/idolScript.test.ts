import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  idolMoveEligible, idolPhaseForHealth, idolFanCount, idolZone, idolOrbCount, idolWaveActive,
  IDOL_ALL_MOVES, IDOL_STRINGS, IDOL_STRING_LEN, IDOL_REST, IDOL_TIMING, IDOL_NEUTRAL_BAND,
  IDOL_ZONE_EDGES, idolFairnessP1, idolFairnessP2, IDOL_WAVE_MOVES, IDOL_PUNISH,
  IDOL_TUNING, IDOL_TUNING_DEFAULTS, IDOL_MOVES_ALL, IDOL_SHOT_SLOTS,
  idolEnabledShots, idolStrings, idolMoveTiming, idolShotFireMs, idolShotName, idolFistReach,
  idolPickString, idolPounceEligible, idolPounceLanding, idolBoxesOverlap,
  IDOL_POUNCE_FULL, IDOL_POUNCE_SHORT, IDOL_POUNCE_CONTINUE_RATE,
  type IdolMove,
} from './idolScript';
import { deepCloneTuning } from './deepClone';
import { knockbackSpeedFor, PLAYER_KNOCKBACK_SPEED, PLAYER_KNOCKBACK_MS } from '../store/gameStore';
import { fairnessViolations, classMix, pickStringScript, stringMaxLen, type BossZone } from './bossSkeleton';
import { PLAYER_ATTACK_CYCLE_MS } from './bossTelegraph';
import { ENEMY_STATS } from './enemyUtils';

const ZONES: BossZone[] = ['melee', 'near', 'mid', 'far'];
const allReady = (): Record<IdolMove, boolean> =>
  Object.fromEntries(IDOL_MOVES_ALL.map(m => [m, true])) as Record<IdolMove, boolean>;

describe('idolPhaseForHealth / idolFanCount(§6.28-20の確定値・不変)', () => {
  it('HP50%でPhase2', () => {
    expect(idolPhaseForHealth(1)).toBe(1);
    expect(idolPhaseForHealth(0.51)).toBe(1);
    expect(idolPhaseForHealth(0.5)).toBe(2);
  });
  it('扇は5→8本(★v0.25.4204: 社長「アイドルも地味だわ」で 3→5 / 5→8 へ)', () => {
    expect(idolFanCount(1)).toBe(5);
    expect(idolFanCount(2)).toBe(8);
  });
});

// ==== 社長要件: 技は最低5パターン(§2-6は6本を下限) ====
describe('技の本数と帯', () => {
  it('技は7本ある(社長要件の最低5を満たす。7本目=手榴弾・社長指示v0.25.3442)', () => {
    expect(IDOL_ALL_MOVES).toHaveLength(7);
    expect([...IDOL_ALL_MOVES].sort()).toEqual(['aim', 'fan', 'nade', 'orb', 'punch', 'roll', 'snipe']);
  });
  it('帯は§6.28-20の確定値(140/340)を維持している', () => {
    expect(IDOL_ZONE_EDGES.meleeMax).toBe(140);
    expect(IDOL_ZONE_EDGES.nearMax).toBe(340);
    expect(idolZone(140)).toBe('melee');
    expect(idolZone(141)).toBe('near');
    expect(idolZone(340)).toBe('near');
    expect(idolZone(341)).toBe('mid');
  });
  it('主戦帯は中帯の内側(下限=離脱ローリング1回で戻れる距離)', () => {
    expect(IDOL_NEUTRAL_BAND.max).toBe(IDOL_ZONE_EDGES.nearMax);
    expect(IDOL_NEUTRAL_BAND.min).toBeGreaterThan(IDOL_ZONE_EDGES.meleeMax);
    expect(IDOL_NEUTRAL_BAND.min).toBeGreaterThanOrEqual(IDOL_TUNING.shape.rollDist);
  });
  it('どのゾーンにも台本がある(死に帯を作らない)', () => {
    for (const z of ZONES) {
      expect(IDOL_STRINGS.some(s => s.zone === z && s.weight > 0), `zone=${z}`).toBe(true);
    }
  });
  it('全6技が、どこかのゾーンの台本に登場する(実装したのに一度も出ない技を作らない)', () => {
    for (const m of IDOL_ALL_MOVES) {
      const used = IDOL_STRINGS.some(s => s.weight > 0 && s.moves.includes(m));
      expect(used, `${m} がどの台本にも登場しない`).toBe(true);
    }
  });
  it('idolMoveEligible: 密着では近距離技が、遠では遠距離技が出る(主題の維持)', () => {
    expect(idolMoveEligible('punch', 60)).toBe(true);
    expect(idolMoveEligible('roll', 60)).toBe(true);
    expect(idolMoveEligible('snipe', 900)).toBe(true);
    expect(idolMoveEligible('orb', 900)).toBe(true);
    // 至近の殴りは超遠の台本には出ない(遠くから殴られない)。
    expect(idolMoveEligible('punch', 900)).toBe(false);
  });
});

// ==== 社長裁定「MAXモリモリ」: 段数・休符・第二波 ====
describe('MAX枠の水準', () => {
  it('ストリングは P1=4段 / P2=4段(★v0.25.4204: P1を3→4へ。圧が途切れないように)', () => {
    expect(stringMaxLen(1, IDOL_STRING_LEN)).toBe(4);
    expect(stringMaxLen(2, IDOL_STRING_LEN)).toBe(4);
  });
  it('全ての台本が4段ぶん書かれている(P2で必ず1段伸びる)', () => {
    for (const s of IDOL_STRINGS) expect(s.moves.length, `${s.zone}/${s.moves.join(',')}`).toBe(4);
  });
  it('実際に P1=4段 / P2=4段 が出る', () => {
    for (const z of ZONES) {
      expect(pickStringScript(IDOL_STRINGS, z, 1, IDOL_STRING_LEN, allReady())).toHaveLength(4);
      expect(pickStringScript(IDOL_STRINGS, z, 2, IDOL_STRING_LEN, allReady())).toHaveLength(4);
    }
  });
  it('連段後は1.7秒休み、プレイヤーの2攻撃サイクルぶんを保証する', () => {
    expect(IDOL_REST.p1).toBe(1700);
    expect(IDOL_REST.p2).toBe(1700);
    expect(IDOL_REST.p1).toBeGreaterThan(PLAYER_ATTACK_CYCLE_MS * 2);
    expect(IDOL_REST.p2).toBeGreaterThan(PLAYER_ATTACK_CYCLE_MS * 2);
  });
  it('第二波は遠距離3技だけに付く(近距離技には付けない=「近づくほど安全」の強化)', () => {
    expect([...IDOL_WAVE_MOVES].sort()).toEqual(['aim', 'fan', 'snipe']);
    for (const m of ['aim', 'fan', 'snipe'] as IdolMove[]) {
      expect(idolWaveActive(m, 1)).toBe(false); // P1では付かない
      expect(idolWaveActive(m, 2)).toBe(true);
    }
    for (const m of ['roll', 'punch', 'orb'] as IdolMove[]) {
      expect(idolWaveActive(m, 2), `${m} に第二波が付いている`).toBe(false);
    }
  });
  it('追尾弾は3→5発(★v0.25.4204: 2→3 から引き上げ)', () => {
    expect(idolOrbCount(1)).toBe(3);
    expect(idolOrbCount(2)).toBe(5);
  });
});

// ==== ★公平性の歯止め(社長指示「どう考えても無理だろ、にしない」) ====
describe('公平性: C分類は100%、決断の時刻より前にヒントが出ている', () => {
  it('Phase1の全技が公平性の検算を通る', () => {
    expect(fairnessViolations(idolFairnessP1())).toEqual([]);
  });
  it('Phase2(第二波つき)の全技が公平性の検算を通る', () => {
    expect(fairnessViolations(idolFairnessP2())).toEqual([]);
  });
  it('第二波の遅れは公平性の下限を満たす(650ms=押してよい幅400ms)', () => {
    expect(fairnessViolations([{ key: 'wave', cls: 'C', telegraphMs: IDOL_TUNING.waveDelayMs }])).toEqual([]);
  });
  it('MAX枠なのでC寄り: Phase1でCが過半、Phase2は全部C(手榴弾は例外=社長指示v0.25.3442)', () => {
    // 手榴弾(nade)は社長指示による追加で、赤円66px+信管2秒=歩いて出られる(B)が正直な分類。
    // 「C寄り/P2全部C」の憲法は**nadeを除いた既存技**で維持し、nade自身はBであることを固定する。
    const p1 = classMix(idolFairnessP1().filter(m => m.key !== 'nade'));
    expect(p1.C).toBeGreaterThanOrEqual(p1.A + p1.B - 1); // A1/B2/C2 = 拮抗以上
    const p2All = idolFairnessP2();
    const p2 = classMix(p2All.filter(m => m.key !== 'nade'));
    expect(p2.A).toBe(0);
    expect(p2.B).toBe(0);
    expect(p2.C).toBe(p2All.filter(m => m.key !== 'nade').length);
    expect(p2All.find(m => m.key === 'nade')?.cls).toBe('B');
    expect(idolFairnessP1().find(m => m.key === 'nade')?.cls).toBe('B');
  });
  it('公平性台帳が実際の秒数と同じ値を見ている(台帳だけ直して実装が置き去りになる事故の防止)', () => {
    const byKey = Object.fromEntries(idolFairnessP1().map((m: { key: string; telegraphMs: number }) => [m.key, m.telegraphMs]));
    expect(byKey.aim).toBe(IDOL_TIMING.aim.windup);
    expect(byKey.fan).toBe(IDOL_TIMING.fan.windup);
    expect(byKey.snipe).toBe(IDOL_TIMING.snipe.windup);
    expect(byKey.punch).toBe(IDOL_TIMING.punch.windup);
    expect(byKey.orb).toBe(IDOL_TIMING.orb.windup);
  });
});

describe('硬直はすべて床(900ms)以上=どの技の後にも1発は入る', () => {
  it('全6技', () => {
    for (const m of IDOL_ALL_MOVES) {
      expect(IDOL_TIMING[m].recover, `${m}`).toBeGreaterThanOrEqual(900);
    }
  });
});

describe('懲罰(ER原則⑤)', () => {
  it('密着の懲罰は「離脱」であってAoEではない(近づくほど安全を壊さない)', () => {
    expect(IDOL_PUNISH.meleeMove).toBe('roll');
  });
  it('遠距離の懲罰は狙撃線(逃げ撃ちを消す担い手)', () => {
    expect(IDOL_PUNISH.farMove).toBe('snipe');
  });
});

// ==== ★ボスメーカー(BOSS_MAKER.md §2-4): テーブル化は純粋なリファクタであること ====
// 「**既定値が現行の実装値と1つも変わらないこと**」が絶対条件。ここに**テーブル化する前の実装値を
// 直接ベタ書き**して突き合わせる(テーブル自身から取ると何も検証できないので、必ず literal を書く)。
// ★v0.25.4204: 社長指示「アイドルも地味だわ。これも見直して激ムズ、派手に」で確定値を更新した。
// 元は「テーブル化前の実装値=挙動不変の担保」だったが、以後は**現在の確定値の固定**として使う。
describe('IDOL_TUNING の既定値(現在の確定値・勝手に動かさないための固定)', () => {
  it('帯・主戦帯・移動倍率・フェーズ', () => {
    expect(IDOL_TUNING_DEFAULTS.zoneEdges).toEqual({ meleeMax: 140, nearMax: 340, midMax: 700 });
    expect(IDOL_TUNING_DEFAULTS.neutralBand).toEqual({ min: 200, max: 340 });
    expect(IDOL_TUNING_DEFAULTS.verbSpeedMult).toEqual({ close: 1, retreat: 0.45, strafe: 0.45, hold: 0 });
    expect(IDOL_TUNING_DEFAULTS.phaseHpThreshold).toBe(0.5);
    expect(IDOL_TUNING_DEFAULTS.fanCount).toEqual({ p1: 5, p2: 8 }); // v0.25.4204(旧 3/5)
    expect(IDOL_TUNING_DEFAULTS.orbCount).toEqual({ p1: 3, p2: 5 }); // v0.25.4204(旧 2/3)
  });
  it('技の秒数(硬直は狙撃1700・他は900=withRecoverFloorの床が既定値になっている)', () => {
    expect(IDOL_TUNING_DEFAULTS.timing).toEqual({
      aim:   { windup: 700,  active: 0,   recover: 900 },
      fan:   { windup: 900,  active: 0,   recover: 900 },
      roll:  { windup: 400,  active: 180, recover: 900 },
      punch: { windup: 600,  active: 0,   recover: 900 },
      snipe: { windup: 1100, active: 200, recover: 1700 }, // 余韻(2026-10-11)→もう少し硬直(2026-10-20)
      orb:   { windup: 800,  active: 0,   recover: 900 },
      nade:  { windup: 600,  active: 180, recover: 900 }, // v0.25.3442手榴弾→v0.25.3444バックロール投げ(active=rollと同じ)
    });
  });
  it('図形(判定と厳密一致させる値)', () => {
    expect(IDOL_TUNING_DEFAULTS.shape).toEqual({
      rollDist: 140, punchRange: 90, punchHalfWidth: 30,
      snipeRange: 900, snipeHalfWidth: 40, fanSpreadStep: 0.17,
      orbSpeed: 155, orbTurnRate: 1.5,
    });
  });
  it('第二波・ストリング・休符・中立・懲罰', () => {
    expect(IDOL_TUNING_DEFAULTS.waveDelayMs).toBe(650);
    expect(IDOL_TUNING_DEFAULTS.stringLen).toEqual({ p1: 4, p2: 4 }); // v0.25.4204(旧 3/4)
    expect(IDOL_TUNING_DEFAULTS.rest).toEqual({ p1: 1700, p2: 1700 });
    expect(IDOL_TUNING_DEFAULTS.neutral).toEqual({ minMs: 700, maxMs: 1300 });
    expect(IDOL_TUNING_DEFAULTS.punish).toEqual({
      farMs: 2000, farMove: 'snipe', meleeMs: 3000, meleeMove: 'roll', sameAngleMs: 4000,
    });
    expect(IDOL_TUNING_DEFAULTS.sameAngleDeg).toBe(30);
  });
  it('台本(ゾーン・重み・並び)', () => {
    // v0.25.3030: 期待値を「技の因果連鎖化」コミット(fde7b2ea・2026-08-05)後の実装値へ更新。
    // 同コミットが台本を並べ替えた際にこの直値が未追従でCIが赤のままだった(実装が正)。
    // v0.25.3442: 手榴弾入りの2本(melee/near)を追加(社長指示「近距離、中距離技に手榴弾を追加」)。
    expect(IDOL_TUNING_DEFAULTS.strings).toEqual([
      { zone: 'melee', weight: 55, moves: ['punch', 'snipe', 'roll', 'fan'] },
      { zone: 'melee', weight: 45, moves: ['roll', 'fan', 'punch', 'snipe'] },
      { zone: 'melee', weight: 30, moves: ['nade', 'roll', 'fan', 'snipe'] },
      { zone: 'near', weight: 40, moves: ['fan', 'roll', 'snipe', 'orb'] },
      { zone: 'near', weight: 35, moves: ['orb', 'punch', 'snipe', 'fan'] },
      { zone: 'near', weight: 25, moves: ['fan', 'orb', 'punch', 'snipe'] },
      { zone: 'near', weight: 30, moves: ['fan', 'nade', 'punch', 'snipe'] },
      { zone: 'mid', weight: 50, moves: ['aim', 'snipe', 'orb', 'roll'] },
      { zone: 'mid', weight: 50, moves: ['orb', 'aim', 'snipe', 'fan'] },
      { zone: 'far', weight: 45, moves: ['aim', 'snipe', 'orb', 'roll'] },
      { zone: 'far', weight: 55, moves: ['orb', 'snipe', 'aim', 'fan'] },
    ]);
  });
  it('基礎値は ENEMY_STATS.idol と同値(2箇所に違う数字を持たない)', () => {
    expect(IDOL_TUNING_DEFAULTS.stats).toEqual({
      health: ENEMY_STATS.idol.health, damage: ENEMY_STATS.idol.damage, speed: ENEMY_STATS.idol.speed,
    });
  });
  it('既定値はテーブルとは別オブジェクト(テーブルを書き換えても既定が動かない)', () => {
    const before = IDOL_TUNING_DEFAULTS.timing.aim.windup;
    IDOL_TUNING.timing.aim.windup = 12345;
    expect(IDOL_TUNING_DEFAULTS.timing.aim.windup).toBe(before);
    IDOL_TUNING.timing.aim.windup = before; // 後片付け(他のテストへ漏らさない)
  });
  it('従来名の再exportはテーブルと同じ参照(書き換えが使用箇所へ自動で届く)', () => {
    expect(IDOL_TIMING).toBe(IDOL_TUNING.timing);
    expect(IDOL_NEUTRAL_BAND).toBe(IDOL_TUNING.neutralBand);
    expect(IDOL_REST).toBe(IDOL_TUNING.rest);
    expect(IDOL_PUNISH).toBe(IDOL_TUNING.punish);
    expect(IDOL_STRINGS).toBe(IDOL_TUNING.strings);
    expect(IDOL_STRING_LEN).toBe(IDOL_TUNING.stringLen);
    expect(IDOL_ZONE_EDGES).toBe(IDOL_TUNING.zoneEdges);
  });
});

// ==== 射撃部品(v0.25.2638・社長要望「通常弾/連射の弾幕/ジャブを入れたい」) ====
//
// ★この節が守る一番大事な不変条件: **既定では8枠すべて無効=本編のアイドルは1ミリも変わらない。**
// メーカーは本編と同じテーブルの実体を書き換える道具なので、ここが崩れると
// 「調整したつもりの値が本編のボスに乗る」という最悪の事故になる。
describe('射撃部品(shots)', () => {
  const resetShots = (): void => {
    for (const m of IDOL_SHOT_SLOTS) {
      IDOL_TUNING.shots[m] = deepCloneTuning(IDOL_TUNING_DEFAULTS.shots[m]);
      IDOL_TUNING.shotLabels[m] = IDOL_TUNING_DEFAULTS.shotLabels[m];
    }
  };
  beforeEach(resetShots);
  afterEach(resetShots);

  it('既定は8枠すべて無効(本編の挙動は変わらない)', () => {
    expect(IDOL_SHOT_SLOTS).toHaveLength(8);
    for (const m of IDOL_SHOT_SLOTS) expect(IDOL_TUNING_DEFAULTS.shots[m].enabled).toBe(0);
    expect(idolEnabledShots()).toEqual([]);
    // 台本も公平性の台帳も、足していない限り**同じ配列の同じ参照**が返る。
    expect(idolStrings()).toBe(IDOL_TUNING.strings);
    expect(idolFairnessP1().map(f => f.key)).toEqual(['aim', 'fan', 'snipe', 'punch', 'orb', 'nade', 'leap+orb']);
  });

  it('中核6技と射撃枠を1つの関数で引ける(timing に居ない技を直接引かない)', () => {
    expect(idolMoveTiming('aim')).toEqual(IDOL_TUNING.timing.aim);
    IDOL_TUNING.shots.s1.windup = 320;
    IDOL_TUNING.shots.s1.recover = 640;
    IDOL_TUNING.shots.s1.waves = 4;
    IDOL_TUNING.shots.s1.intervalMs = 150;
    // 判定(active)= 撃ち切るのに要る時間 = (斉射数-1)×間隔。単発なら0=撃った瞬間に硬直へ。
    expect(idolMoveTiming('s1')).toEqual({ windup: 320, active: 450, recover: 640 });
    IDOL_TUNING.shots.s1.waves = 1;
    expect(idolShotFireMs(IDOL_TUNING.shots.s1)).toBe(0);
  });

  it('有効かつ重み>0の枠だけが台本へ1段の演目として混ざる', () => {
    IDOL_TUNING.shots.s2.enabled = 1;
    IDOL_TUNING.shots.s2.zoneIdx = 2;   // 遠
    IDOL_TUNING.shots.s2.weight = 40;
    IDOL_TUNING.shots.s3.enabled = 1;
    IDOL_TUNING.shots.s3.weight = 0;    // 重み0=台本には出ない(▶の単独再生では出せる)
    const ss = idolStrings();
    expect(ss).toHaveLength(IDOL_TUNING.strings.length + 1);
    expect(ss[ss.length - 1]).toEqual({ zone: 'mid', weight: 40, moves: ['s2'] });
    expect(idolMoveEligible('s2', 500)).toBe(true);   // 遠(340〜700)
    expect(idolMoveEligible('s2', 250)).toBe(false);  // 主戦帯には出ない
    expect(idolMoveEligible('s3', 250)).toBe(false);  // 重み0
  });

  it('抽選に載る(足した技が実際にボスの手として出る)', () => {
    IDOL_TUNING.shots.s1.enabled = 1;
    IDOL_TUNING.shots.s1.zoneIdx = 0;   // 密着
    IDOL_TUNING.shots.s1.weight = 1000; // 既存の55/45に対して圧倒的
    const seq = pickStringScript(idolStrings(), 'melee', 1, IDOL_STRING_LEN, allReady(), () => 0.99);
    expect(seq).toEqual(['s1']);
  });

  it('名前は空なら既定名(枠を足しただけで名無しにならない)', () => {
    expect(idolShotName('s1')).toBe('射撃1');
    IDOL_TUNING.shotLabels.s1 = ' ジャブ ';
    expect(idolShotName('s1')).toBe('ジャブ');
  });

  it('足した技も公平性の検算に載る(メーカー製だけ網の外、を作らない)', () => {
    IDOL_TUNING.shots.s1.enabled = 1;
    IDOL_TUNING.shots.s1.homingDeg = 0;
    IDOL_TUNING.shots.s1.windup = 700;
    IDOL_TUNING.shotLabels.s1 = '通常弾';
    const f = idolFairnessP1().find(x => x.key === '通常弾');
    expect(f).toBeDefined();
    expect(f?.cls).toBe('B');                 // 直進弾=弾の太さぶん横へ歩けば出られる
    expect(fairnessViolations(idolFairnessP1())).toEqual([]);

    // 予告を人の反応より短くしたら**必ず検算に引っかかる**(ここが鳴らないと歯止めが無い)。
    IDOL_TUNING.shots.s1.windup = 60;
    expect(fairnessViolations(idolFairnessP1()).join()).toContain('通常弾');
  });

  it('誘導があってプレイヤーより速い弾は C(走っても振り切れない=詰めるのが答え)', () => {
    IDOL_TUNING.shots.s1.enabled = 1;
    IDOL_TUNING.shots.s1.homingDeg = 90;
    IDOL_TUNING.shots.s1.speed = 300;    // プレイヤー104.4px/sより速い
    expect(idolFairnessP1().find(x => x.key === '射撃1')?.cls).toBe('C');
    // 誘導があっても遅ければ歩いて逃げられる=B。
    IDOL_TUNING.shots.s1.speed = 60;
    expect(idolFairnessP1().find(x => x.key === '射撃1')?.cls).toBe('B');
  });
});

// ==== 台本の on/off(BOSS_MAKER.md §15)。idolStrings() が抽選対象から off を落とすことを確認する ====
describe('台本の on/off — idolStrings()', () => {
  afterEach(() => {
    // ★テーブルは本編と同じ実体なので、触ったら必ず既定へ戻す(他テストへ漏らさない)。
    for (let i = 0; i < IDOL_TUNING.strings.length; i++) delete IDOL_TUNING.strings[i].off;
  });

  it('触っていない時は idolStrings() が IDOL_TUNING.strings と同じ参照(既存不変条件を崩さない)', () => {
    expect(idolStrings()).toBe(IDOL_TUNING.strings);
  });

  it('off にした台本は idolStrings() から落ちる。**重みはテーブル側に残る**(onへ戻せば復活)', () => {
    const targetWeight = IDOL_TUNING.strings[0].weight;
    IDOL_TUNING.strings[0].off = true;
    const ss = idolStrings();
    expect(ss).not.toBe(IDOL_TUNING.strings);            // フィルタしたので別配列
    expect(ss.includes(IDOL_TUNING.strings[0])).toBe(false); // off にした1本目が混ざらない
    expect(ss.length).toBe(IDOL_TUNING.strings.length - 1);
    expect(IDOL_TUNING.strings[0].weight).toBe(targetWeight); // 重みは消えていない

    IDOL_TUNING.strings[0].off = false;
    expect(idolStrings().includes(IDOL_TUNING.strings[0])).toBe(true); // onに戻すと復活
  });

  it('抽選(pickStringScript)にも off は渡らない', () => {
    // melee帯の2本のうち片方をoffにし、もう片方だけが出ることを確認する。
    const meleeScripts = IDOL_TUNING.strings.filter(s => s.zone === 'melee');
    expect(meleeScripts.length).toBeGreaterThanOrEqual(2);
    meleeScripts[0].off = true;
    for (let i = 0; i < 20; i++) {
      const seq = pickStringScript(idolStrings(), 'melee', 1, IDOL_STRING_LEN, allReady(), () => 0.01);
      expect(seq).not.toBeNull();
      expect(seq).toEqual(meleeScripts[1].moves.slice(0, stringMaxLen(1, IDOL_STRING_LEN)));
    }
  });
});

// ==== エフェクトの速さ(v0.25.2651・社長「拳とかダメージ判定早いのにエフェクト遅い」) ====
describe('拳の伸び(idolFistReach)', () => {
  it('★判定の瞬間(u=1)に必ず伸び切る — 速さを変えても着弾の瞬間は動かない', () => {
    // ここが崩れると「絵はまだ届いていないのにダメージが入る」「絵が当たったのにダメージが無い」に
    // なる=CLAUDE.md の禁止事項。**どのパラメータでも**成り立つことを機械で確認する。
    for (const lead of [0.05, 0.2, 0.35, 0.7, 1]) {
      for (const ease of [0.3, 1, 1.8, 3]) {
        expect(idolFistReach(1, lead, ease), `lead=${lead} ease=${ease}`).toBeCloseTo(1, 10);
      }
    }
  });
  it('溜めの開始では伸びていない / 単調に伸びる(戻らない)', () => {
    expect(idolFistReach(0, 0.35, 1)).toBe(0);
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const v = idolFistReach(i / 100, 0.35, 1.4);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
  it('lead が小さいほど「遅くまで動かない」= 速く見える', () => {
    const u = 0.8;
    expect(idolFistReach(u, 1.0, 1)).toBeGreaterThan(idolFistReach(u, 0.35, 1));
    expect(idolFistReach(u, 0.35, 1)).toBeGreaterThan(idolFistReach(u, 0.1, 1));
  });
  it('壊れた値でも 0..1 に収まる(0除算・負・巨大)', () => {
    for (const [lead, ease] of [[0, 1], [-1, 1], [0.35, 0], [0.35, -5], [99, 99]] as const) {
      for (const u of [-1, 0, 0.5, 1, 2]) {
        const v = idolFistReach(u, lead, ease);
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
  it('既定は「溜めの最後の35%で等速に突き出す」(旧実装=1.0の等速は遅く見えた)', () => {
    expect(IDOL_TUNING_DEFAULTS.fx).toEqual({ punchFistLead: 0.35, punchFistEase: 1, punchFistHoldMs: 280 });
  });
});

// ==== 技ごとの押し出し(v0.25.2653・社長要望「押しやる殴り」) ====
describe('押し出し(moveKnockback)', () => {
  it('既定は全ゲーム共通の押し量と同じ=挙動不変', () => {
    // 共通値: 初速460px/s を 260ms かけて 1→0 で減衰 ⇒ 距離 = 460×0.26÷2 ≒ 59.8px。
    expect(IDOL_TUNING_DEFAULTS.moveKnockback.punch).toEqual({ distPx: 60, ms: 260 });
    const speed = knockbackSpeedFor(60, 260);
    expect(speed).toBeCloseTo(PLAYER_KNOCKBACK_SPEED, -1);   // 461.5 ≒ 460
    expect(IDOL_TUNING_DEFAULTS.moveKnockback.punch.ms).toBe(PLAYER_KNOCKBACK_MS);
  });
  it('★距離→初速の逆算が正しい(速度は1→0へ直線減衰するので 距離 = 初速×秒÷2)', () => {
    for (const [dist, ms] of [[60, 260], [200, 300], [400, 500]] as const) {
      const v = knockbackSpeedFor(dist, ms);
      expect(v * (ms / 1000) / 2).toBeCloseTo(dist, 6);
    }
  });
  it('壊れた値でも落ちない(0除算・負)', () => {
    expect(Number.isFinite(knockbackSpeedFor(100, 0))).toBe(true);
    expect(knockbackSpeedFor(-50, 260)).toBe(0);
  });
  it('「中距離まで押しやる」が作れる(主戦帯の下限200pxまで押せる)', () => {
    // 社長要望「殴りは一気に中距離まで押しやる技にしたい」。主戦帯は200〜340px。
    const v = knockbackSpeedFor(200, 260);
    expect(v * 0.26 / 2).toBeCloseTo(200, 6);
    expect(v).toBeLessThan(2000);   // 初速が現実的な範囲に収まる(画面外へ吹き飛ばさない)
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 体力半分からの飛び込み→拳(社長指示2026-11-30「アイドルは体力を半分切ると、高速で目の前にジャンプしてきて、
// パンチ の台本追加。そのあとは高確率で手榴弾、バックロール、狙撃?の台本に繋ぐ」→「その大ジャンプを流用でいいのでは?」)
// ───────────────────────────────────────────────────────────────────────────
describe('体力半分からの飛び込み→拳の台本', () => {
  const P = IDOL_TUNING.pounce;
  const sweep = (n: number, f: (u: number) => void): void => { for (let i = 0; i < n; i++) f((i + 0.5) / n); };

  it('並び: 大ジャンプ→拳→手榴弾→バックロール→狙撃線(続く) / 大ジャンプ→拳(終わる)の2本だけ', () => {
    expect([...IDOL_POUNCE_FULL]).toEqual(['leap', 'punch', 'nade', 'roll', 'snipe']);
    expect([...IDOL_POUNCE_SHORT]).toEqual(['leap', 'punch']);
    for (const s of P.strings) {
      const m = [...s.moves];
      expect(m[0]).toBe('leap');
      expect([IDOL_POUNCE_FULL.join(','), IDOL_POUNCE_SHORT.join(',')]).toContain(m.join(','));
    }
    // 通常の台本・技の一覧には混ざらない(ボスメーカーの台本表・体勢の台帳を汚さない)。
    expect(IDOL_STRINGS.some(s => (s.moves as readonly string[]).includes('leap'))).toBe(false);
    expect((IDOL_MOVES_ALL as readonly string[]).includes('leap')).toBe(false);
  });

  it('★出す帯は中・遠だけ(拳がもう届く近・主戦からは跳び直さない)', () => {
    expect([...new Set(P.strings.map(s => s.zone))].sort()).toEqual(['far', 'mid']);
    for (const z of ['melee', 'near'] as BossZone[]) {
      sweep(500, u => { expect(idolPickString(z, 2, allReady(), true, () => u)?.[0]).not.toBe('leap'); });
    }
  });

  it('続く(80%) / 拳で終わる(20%)の比が両帯で同じ・重みは中40/遠50', () => {
    expect(IDOL_POUNCE_CONTINUE_RATE).toBe(0.8);
    const want: Partial<Record<BossZone, number>> = { mid: 40, far: 50 };
    for (const z of ['mid', 'far'] as BossZone[]) {
      const rows = P.strings.filter(s => s.zone === z);
      const full = rows.filter(s => s.moves.length === IDOL_POUNCE_FULL.length).reduce((a, s) => a + s.weight, 0);
      const total = rows.reduce((a, s) => a + s.weight, 0);
      expect(total).toBeCloseTo(want[z] ?? -1, 6);
      expect(full / total).toBeCloseTo(0.8, 6);
    }
  });

  it('抽選の実測でも 80/20(乱数を等間隔に掃く)・続く台本は段数上限で切られない', () => {
    expect(IDOL_POUNCE_FULL.length).toBeGreaterThan(IDOL_STRING_LEN.p2); // 切られていないことの前提
    for (const z of ['mid', 'far'] as BossZone[]) {
      let full = 0, short = 0;
      sweep(2000, u => {
        // 1つ目の乱数=先振り(0=当たり)、2つ目=どちらの台本か(等間隔に掃く)。
        const seqRand = [0, u]; let k = 0;
        const seq = idolPickString(z, 2, allReady(), true, () => seqRand[Math.min(k++, 1)]);
        if (!seq || seq[0] !== 'leap') return;
        if (seq.length === IDOL_POUNCE_FULL.length) { full++; expect(seq).toEqual([...IDOL_POUNCE_FULL]); } else short++;
      });
      expect(full + short).toBeGreaterThan(0);
      expect(full / (full + short)).toBeCloseTo(0.8, 2);
    }
  });

  it('体力50%以上では出ない(抽選に乗らない)', () => {
    expect(idolPounceEligible(1, 1e9, 0)).toBe(false);
    expect(idolPounceEligible(0.5, 1e9, 0)).toBe(false);
    expect(idolPounceEligible(0.499, 1e9, 0)).toBe(true);
    for (const z of ZONES) {
      sweep(500, u => {
        const seq = idolPickString(z, 2, allReady(), idolPounceEligible(0.5, 1e9, 0), () => u);
        expect(seq?.[0]).not.toBe('leap');
      });
    }
  });

  it('CD は9秒(大ジャンプ→追尾弾の7秒とは別)・跳んだ直後はもう一方も3秒出ない', () => {
    expect(P.cooldownMs).toBe(9000);
    expect(P.crossLockMs).toBe(3000);
    expect(IDOL_TUNING.leap.cooldownMs).toBe(7000);
    expect(idolPounceEligible(0.3, 8999, 9000)).toBe(false);
    expect(idolPounceEligible(0.3, 9000, 9000)).toBe(true);
  });

  it('飛び込みを出せない時は従来の抽選と1つも変わらない', () => {
    for (const z of ZONES) {
      sweep(400, u => {
        expect(idolPickString(z, 2, allReady(), false, () => u))
          .toEqual(pickStringScript(idolStrings(), z, 2, IDOL_STRING_LEN, allReady(), () => u));
      });
    }
  });
});

describe('飛び込みの着地点(idolPounceLanding)', () => {
  const P = IDOL_TUNING.pounce;
  const reach = IDOL_TUNING.shape.punchRange;
  const W = ENEMY_STATS.idol.width, H = ENEMY_STATS.idol.height;
  const base = { standOffPx: P.standOffPx, reachPx: reach, selfW: W, selfH: H, targetW: 32, targetH: 32 };

  it('目の前(拳の帯の内側)・偶像が居た側・重ならない', () => {
    for (const [fx, fy] of [[600, 0], [-400, 30], [0, 500], [200, -200], [10, 0]]) {
      const p = idolPounceLanding(fx, fy, 0, 0, base)!;
      expect(p).not.toBeNull();
      expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(reach);
      expect(idolBoxesOverlap(p, W, H, 0, 0, 32, 32)).toBe(false);
      expect(p.x * fx + p.y * fy).toBeGreaterThan(0); // 相手から見て偶像の居た側
    }
  });

  it('重なっている所からでも、重ならない位置へ離して降りる', () => {
    const p = idolPounceLanding(0, 0, 0, 0, base)!;
    expect(p).not.toBeNull();
    expect(idolBoxesOverlap(p, W, H, 0, 0, 32, 32)).toBe(false);
    expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(reach);
  });

  it('行ける帯の中(クランプした点で確かめる)。真正面が帯の外なら向きを振って帯の中の目の前に降りる', () => {
    // 帯=|y|≤40。相手は帯の上端(y=-40)、偶像は真上(帯の外側)から来る=真正面は帯の外。
    const clamp = (cx: number, cy: number) => ({ x: cx, y: Math.max(-40, Math.min(40, cy)) });
    const p = idolPounceLanding(0, -400, 0, -40, { ...base, clamp })!;
    expect(p).not.toBeNull();
    expect(Math.abs(p.y)).toBeLessThanOrEqual(40);
    expect(Math.hypot(p.x, p.y + 40)).toBeLessThanOrEqual(reach);
    expect(idolBoxesOverlap(p, W, H, 0, -40, 32, 32)).toBe(false);
  });

  it('★条件を満たす点が無ければ null(=飛び込みはやめる)', () => {
    // 行ける所が相手と同じ1点しか無い(全部そこへ寄せられる)=どこへ降りても重なる。
    expect(idolPounceLanding(300, 0, 0, 0, { ...base, clamp: () => ({ x: 0, y: 0 }) })).toBeNull();
    // 拳が届かない所へしか寄せられない。
    expect(idolPounceLanding(300, 0, 0, 0, { ...base, clamp: () => ({ x: 500, y: 0 }) })).toBeNull();
  });

  it('着地の距離は拳の帯の長さより短い(=着地の瞬間から拳が届く)', () => {
    expect(P.standOffPx).toBeLessThan(reach);
  });
});
