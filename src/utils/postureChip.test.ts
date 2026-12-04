// ★体勢の削りの台帳(research/dps-sim/POSTURE_SPEC.md・COUNTER_WEIGHTS.csv)を固定する。
// 値は叩き台(社長が実機で変える)。台帳を変えた時は、このテストの期待値も一緒に変える=「どこを変えたか」が差分に残る。
import { describe, expect, it } from 'vitest';
// 社長が記入した CSV そのものを読む(コードの台帳と1行ずつ突き合わせる)。
import csvRaw from '../../research/dps-sim/COUNTER_WEIGHTS.csv?raw';
import type { Enemy } from '../types/game';
import {
  POSTURE_ATTACK_PCT, COUNTER_MOVE_ROWS, counterMoveRowOf, counterWeightOf, counterChip, counterFamilyPctChip, reflectChip,
  attackChip, gunShotChip, gunCritAttackKey, brawlerGuardCounterMult, counterMoveKeyOf, projectilePostureKeyOf, delayedHitPostureKeyOf,
  COUNTER_CHIP_CAP_PCT, COUNTER_PCT_PER_WEIGHT, CRIT_STATE_MELEE_BONUS_PCT, MIMIR_LASER_BREAK_WEIGHT, isEnemyInCritState,
  type PostureAttackKey,
} from './postureChip';
import { counterChipFor } from './bossPosture';

describe('COUNTER_WEIGHTS.csv(技148件)とコードの台帳が1行も違わない', () => {
  const csv = (csvRaw as string)
    .split(/\r?\n/).slice(1).filter((l: string) => l.trim() !== '')
    .map((l: string) => { const c = l.split(','); return { id: c[1], name: c[2], weight: Number(c[3]), pct: Number(c[4]) }; });

  it('行の数・#・重みが一致する(重み×5=削り%も CSV どおり)', () => {
    expect(csv.length).toBe(148);
    expect(COUNTER_MOVE_ROWS.length).toBe(csv.length);
    for (const r of csv) {
      const row = COUNTER_MOVE_ROWS.find(x => x.id === r.id);
      expect(row, r.id).toBeDefined();
      expect(row!.weight, `${r.id} ${r.name}`).toBe(r.weight);
      expect(row!.weight * COUNTER_PCT_PER_WEIGHT, r.id).toBe(r.pct);
    }
  });
  it('全行がコードのキーを持ち、キーは台帳の中で1つの行だけを指す', () => {
    const seen = new Map<string, string>();
    for (const row of COUNTER_MOVE_ROWS) {
      expect(row.keys.length, row.id).toBeGreaterThan(0);
      for (const k of row.keys) {
        expect(seen.has(k), `${k} が ${seen.get(k)} と ${row.id} に重複`).toBe(false);
        seen.set(k, row.id);
        expect(counterMoveRowOf(k)?.id).toBe(row.id);
      }
    }
  });
});

describe('攻撃の削り(仕様 §3 の表・§6 A7・社長の追加)', () => {
  it('表の値', () => {
    const expected: Record<PostureAttackKey, number> = {
      'katana-satsujin': 10, 'katana-tsubame': 5, 'katana-issen': 3, 'katana-auto': 0, 'katana-shukuchi': 0, 'katana-retaliate': 5,
      'brawler-secret-land': 15, 'brawler-secret-chain': 0, 'brawler-stomp': 10, 'brawler-mogura': 10,
      'brawler-chain-1-4': 0, 'brawler-chain-5': 2, 'brawler-gouge': 3, 'brawler-throw': 5, 'brawler-kick': 1,
      'knife-swing': 0, 'melee-retaliate': 5,
      'whip-tip': 5, 'whip-body': 0, 'whip-swing-bump': 10, 'whip-wire': 5, 'whip-hurricane': 0,
      blast: 1, 'dot-crit': 1,
      piledriver: 5, 'gunblade-melee': 3, 'signal-launcher': 10, 'gun-crit-slow': 3, 'gun-crit': 1,
      'gun-tech-blast': 5, 'gun-tech-finishing': 15, 'gun-tech-charge-slash': 10, 'gun-tech-meteor': 5,
      'gun-weakness-shotgun': 1, 'gun-weakness-handgun': 1, 'gun-weakness-rifle': 5, 'gun-weakness-glauncher': 7, 'gun-weakness-phill': 5, 'gun-weakness-burn': 1,
    };
    expect(POSTURE_ATTACK_PCT).toEqual(expected);
    for (const k of Object.keys(expected) as PostureAttackKey[]) expect(attackChip(k).family).toBe('attack');
  });
  it('銃の会心: ショットガンの種類は全部1・それ以外は元の cooldown 800ms以上で3', () => {
    expect(gunCritAttackKey({ category: 'shotgun', cooldown: 950 })).toBe('gun-crit');
    expect(gunCritAttackKey({ category: 'rifle', cooldown: 800 })).toBe('gun-crit-slow');
    expect(gunCritAttackKey({ category: 'rifle', cooldown: 799 })).toBe('gun-crit');
    expect(gunCritAttackKey({ category: 'handgun', cooldown: 420 })).toBe('gun-crit');
    expect(gunCritAttackKey(undefined)).toBe('gun-crit');
  });
});

describe('クリティカル中の敵(§4・§6 A2/A8)', () => {
  it('近接: 0の行は5・設定のある行は+5(スキャンの印は表の値にだけ掛ける)', () => {
    expect(attackChip('knife-swing', { meleeCrit: true }).pct).toBe(5);
    expect(attackChip('katana-issen', { meleeCrit: true }).pct).toBe(3 + CRIT_STATE_MELEE_BONUS_PCT);
    expect(attackChip('brawler-chain-5', { meleeCrit: true, scanMult: 2.25 }).pct).toBeCloseTo(2 * 2.25 + 5, 9);
    expect(attackChip('katana-issen').pct).toBe(3);
  });
  it('銃: 必ず1・表の削りがあれば大きい方(足さない)', () => {
    expect(gunShotChip(null, true).pct).toBe(1);
    expect(gunShotChip(null, false).pct).toBe(0);
    expect(gunShotChip('gun-crit-slow', true).pct).toBe(3);
    expect(gunShotChip('piledriver', true).pct).toBe(5);
    expect(gunShotChip('gun-crit', true).pct).toBe(1);
  });
  it('クリティカル中=気絶か黄色の輪', () => {
    expect(isEnemyInCritState({ stunUntil: 100 }, 50)).toBe(true);
    expect(isEnemyInCritState({ bossSlowUntil: 100 }, 50)).toBe(true);
    expect(isEnemyInCritState({ stunUntil: 100 }, 100)).toBe(false);
    expect(isEnemyInCritState({}, 0)).toBe(false);
  });
});

describe('カウンターの削り = 重み×5%(§2・§6 A6)', () => {
  it('重み×5・カウンターの仲間・25%で頭打ち(弾幕の王込み)', () => {
    expect(counterChip(1, 't')).toEqual({ pct: 5, family: 'counter', src: 't' });
    expect(counterChip(5, 't').pct).toBe(25);
    expect(counterChip(5, 't', 2).pct).toBe(COUNTER_CHIP_CAP_PCT);
    expect(counterChip(3, 't', 1.5).pct).toBe(22.5);
    expect(counterFamilyPctChip(3, 'iai-issen')).toEqual({ pct: 3, family: 'counter', src: 'iai-issen' });
  });
  it('格闘の構え: ジャスト×1.0・普通×0.5・弱い0・構えていない=1', () => {
    expect(brawlerGuardCounterMult({ guarding: false, weak: false, just: false })).toBe(1);
    expect(brawlerGuardCounterMult({ guarding: true, weak: false, just: true })).toBe(1);
    expect(brawlerGuardCounterMult({ guarding: true, weak: false, just: false })).toBe(0.5);
    expect(brawlerGuardCounterMult({ guarding: true, weak: true, just: true })).toBe(0);
  });
  it('ミーミルのレーザー止め=重み4(20%)', () => {
    expect(counterChip(MIMIR_LASER_BREAK_WEIGHT, 'x').pct).toBe(20);
  });
  it('識別できない技の既定: 強個体の区分は5・それ以外は1(§6 A5)', () => {
    expect(counterWeightOf(null, true).weight).toBe(5);
    expect(counterWeightOf('nope', false).weight).toBe(1);
    expect(counterWeightOf('thor-issen', false)).toEqual({ weight: 5, id: 'D1' });
    const red = { type: 'zombie', colorTier: 'red' } as Enemy;
    expect(counterChipFor(red, { key: null }).pct).toBe(25);
    expect(counterChipFor({ type: 'thor', bossState: 'chase' } as Enemy).pct).toBe(5);
  });
  it('打ち返した弾: 撃った技の重み・CSV に無い弾は重み1(§6 A13)', () => {
    expect(reflectChip('idol-aim').pct).toBe(15);
    expect(reflectChip(undefined).pct).toBe(5);
    expect(reflectChip('g-parts').pct).toBe(5);
    expect(reflectChip('idol-aim', 0.5).pct).toBe(7.5);
    expect(reflectChip('idol-aim').family).toBe('counter');
  });
});

describe('敵の state → 技のキー(成立の前の state)', () => {
  const e = (o: Partial<Enemy>): Enemy => ({ type: 'giantbat', ...o } as Enemy);
  it('城ボス・グレン: 段まで分ける', () => {
    expect(counterMoveKeyOf(e({ aiPhase: 'g-stomp-windup' }))).toBe('g-stomp');
    expect(counterMoveKeyOf(e({ aiPhase: 'g-trijump-air', gTriJumpIdx: 1 }))).toBe('g-trijump#2');
    expect(counterMoveKeyOf(e({ aiPhase: 'g-quad-breath-active' }))).toBe('g-quad');
    expect(counterMoveKeyOf(e({ aiPhase: 'g-quad-charge' }))).toBeNull(); // 紫
    expect(counterMoveKeyOf(e({ aiPhase: 'g-tailslam-volley' }))).toBe('g-tailslam#volley');
    expect(delayedHitPostureKeyOf({ moveKey: 'g-glide' })).toBe('g-glide#2');
    expect(delayedHitPostureKeyOf({ moveKey: 'g-trishot' })).toBe('g-trishot#3');
    expect(delayedHitPostureKeyOf({ moveKey: 'g-quad', ice: true })).toBe('g-quad#ice');
  });
  it('裏ボス・天使・賞金首・英雄・強個体・赤い個体', () => {
    expect(counterMoveKeyOf(e({ type: 'thor', bossState: 'tsuki' }))).toBe('thor-tsuki');
    expect(counterMoveKeyOf(e({ type: 'mimir', bossState: 'bite-windup' }))).toBe('mimir-bite');
    expect(counterMoveKeyOf(e({ type: 'jibril', bossState: 'lance' }))).toBe('jibril-lance');
    expect(counterMoveKeyOf(e({ type: 'acrasiel', bossState: 'spear-active' }))).toBe('acrasiel-spear');
    expect(counterMoveKeyOf(e({ type: 'acrasiel', bossState: 'gaze-active' }))).toBe('acrasiel-gaze');
    expect(counterMoveKeyOf(e({ type: 'suriel', bossState: 'ring-spin' }))).toBe('suriel-ring#spin');
    expect(counterMoveKeyOf(e({ type: 'phillboss', bossState: 'phill-wingcombo-active2' }))).toBe('phill-wingcombo#2');
    expect(counterMoveKeyOf(e({ type: 'bounty-ranged', bossState: 'br-triple-3' }))).toBe('br-triple#3');
    expect(counterMoveKeyOf(e({ type: 'bounty-maiko', bossState: 'mk-suiu-hop2' }))).toBe('mk-suiu#2');
    expect(counterMoveKeyOf(e({ type: 'mutant-hero', heroMove: 'combo', heroStep: 1 }))).toBe('hero-combo#2');
    expect(counterMoveKeyOf(e({ type: 'mutant-hero', heroMove: 'tackle' }))).toBe('hero-tackle');
    expect(counterMoveKeyOf(e({ type: 'pumpkin', aiPhase: 'jump' }))).toBe('pumpkin-jump');
    expect(counterMoveKeyOf(e({ type: 'driller', aiPhase: 'driller-thrust-active' }))).toBe('driller-thrust');
    expect(counterMoveKeyOf(e({ type: 'werewolf', aiPhase: 'charge' }))).toBe('chaff-charge');
    expect(counterMoveKeyOf(e({ type: 'zombie', aiPhase: 'z-bite2' }))).toBe('z-bite2');
  });
  it('弾に持たせるキー: 弾だけの行へ寄せる', () => {
    expect(projectilePostureKeyOf(e({ type: 'acrasiel', bossState: 'spear-active' }))).toBe('acrasiel-spear#shard');
    expect(projectilePostureKeyOf(e({ type: 'mimir', bossState: 'aim-burst' }))).toBe('mimir-burst');
    expect(projectilePostureKeyOf(e({ type: 'bounty-ranged', bossState: 'chase' }))).toBe('br-shot');
    expect(projectilePostureKeyOf(e({ aiPhase: 'g-bolt-burst' }))).toBe('g-bolt');
  });
});

describe('出口のキーが台帳に載っている(監査の指摘3・4)', () => {
  it('parryLocal の弾き(矢の雨・宇宙飛行士の投げ物・墓石)の技の名札は CSV の M14〜M18 を指す', () => {
    const ids = ['liberty-arrow', 'astro-missile', 'astro-flag', 'astro-debris', 'wraith-grave'].map(k => counterMoveRowOf(k)?.id);
    expect(ids).toEqual(['M14', 'M15', 'M16', 'M17', 'M18']);
  });
  it('遅延起爆の段(二撃目・三拍目・氷)は台帳の行へ寄る', () => {
    expect(counterMoveRowOf(delayedHitPostureKeyOf({ moveKey: 'g-glide' }))?.id).toBe('B9');
    expect(counterMoveRowOf(delayedHitPostureKeyOf({ moveKey: 'g-trishot' }))?.id).toBe('B15');
    expect(counterMoveRowOf(delayedHitPostureKeyOf({ ice: true }))?.id).toBe('B12');
  });
  it('待ちを見ない攻撃: 殺陣・秘奥義の着地・投げ・振り回し・地割り・土竜・弱点の銃種・武器の技だけ(クリティカル中の+5でも同じ)', () => {
    const noCd = (Object.keys(POSTURE_ATTACK_PCT) as PostureAttackKey[]).filter(k => attackChip(k).noCd === true).sort();
    expect(noCd).toEqual(['brawler-mogura', 'brawler-secret-land', 'brawler-stomp', 'brawler-throw',
      'gun-tech-blast', 'gun-tech-charge-slash', 'gun-tech-finishing', 'gun-tech-meteor',
      'gun-weakness-burn', 'gun-weakness-glauncher', 'gun-weakness-handgun', 'gun-weakness-phill', 'gun-weakness-rifle', 'gun-weakness-shotgun',
      'katana-satsujin', 'whip-swing-bump']);
    expect(attackChip('katana-satsujin', { meleeCrit: true })).toMatchObject({ pct: 15, noCd: true });
    expect(attackChip('gun-crit').noCd).toBeUndefined();
  });
});

describe('協力プレイの倍率(postureCoopMult)', () => {
  it('守護霊の同行・人との協力のどちらかで1.6・どちらも無ければ1', async () => {
    const { postureCoopMult, POSTURE_COOP_MAX_MULT } = await import('./postureChip');
    expect(POSTURE_COOP_MAX_MULT).toBe(1.6);
    expect(postureCoopMult({ ghostAllyPresent: false })).toBe(1);
    expect(postureCoopMult({ ghostAllyPresent: true })).toBe(1.6);
    expect(postureCoopMult({ ghostAllyPresent: false, onlineCoop: true })).toBe(1.6);
  });
});
