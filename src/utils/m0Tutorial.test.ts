// 訓練(M0)「移動」チュートリアルの発火条件。**M0は毎出撃で出る**(社長指示v0.25.2266)ことと、
// 台帳(src/data/tutorials.ts)の体裁を固定する。
import { describe, it, expect } from 'vitest';
import {
  shouldShowMoveTutorial, M0_MOVE_TUTORIAL_AT_MS, nextM0Beat, m0AdvanceLimit, M0_BEATS, M0_PRACTICE_COUNT, type M0Beat,
  nextM0DrillPopup, M0_CRIT_POPUP_DELAY_MS, M0_MELEE_DRILL_HITS,
  m0CounterSlowCue, m0CounterSlowScale, M0_COUNTER_SLOW_LEAD_MS, M0_COUNTER_SLOW_SCALE, M0_COUNTER_SLOW_IN_MS, M0_COUNTER_SLOW_HOLD_MS, M0_COUNTER_SLOW_TOTAL_MS,
  m0LevelUpGemValue, m0TorchLayout, m0TorchNear, M0_TORCH_COUNT, M0_TORCH_TUTORIAL_NEAR_PX,
} from './m0Tutorial';
import { AREA_THRESHOLDS_BASE } from './enemyUtils'; // 訓練ステージは世界の距離スケール(v0.25.4293)の対象外=素の境界に載る
import { TUTORIAL_MOVE_X_MIN_PX, TUTORIAL_MOVE_Y_LIMIT_PX, COUNTER_WINDOW, COUNTER_COOLDOWN, M0_FORCED_CRIT_AT_HIT, CRIT_DAMAGE_MULT, xpGainMultFor } from '../store/gameStore';
import { TUTORIALS, getTutorial, tutorialChain } from '../data/tutorials';

const OPEN = { shownThisRun: false, popupOpen: false, menuOpen: false };

describe('shouldShowMoveTutorial', () => {
  it('待ち時間を過ぎたら出す', () => {
    expect(shouldShowMoveTutorial({ ...OPEN, gameTimeMs: M0_MOVE_TUTORIAL_AT_MS })).toBe(true);
  });

  it('待ち時間の前は出さない(開幕の登場演出とぶつけない)', () => {
    expect(shouldShowMoveTutorial({ ...OPEN, gameTimeMs: M0_MOVE_TUTORIAL_AT_MS - 1 })).toBe(false);
  });

  // **M0はチュートリアルステージなので毎出撃で出す**(社長指示v0.25.2266)。
  // 見るのは「この出撃で出したか」だけで、端末の既読(zombie:tutorialsSeen)は見ない。
  // v0.25.2264で端末既読ゲートを入れたのは取り違えだった。この2件がその撤回を固定する。
  it('同じ出撃で2回目は出さない(連発防止)', () => {
    expect(shouldShowMoveTutorial({ ...OPEN, shownThisRun: true, gameTimeMs: 9999 })).toBe(false);
  });

  it('端末で表示済みでも次の出撃では出る(M0は毎回)', () => {
    // 端末既読は引数に無い=そもそも参照しない設計。新しい出撃では shownThisRun=false から始まる。
    expect(shouldShowMoveTutorial({ ...OPEN, gameTimeMs: 9999 })).toBe(true);
  });

  it('他ポップアップ/メニューが開いている間は出さない(UIを重ねない)', () => {
    expect(shouldShowMoveTutorial({ ...OPEN, popupOpen: true, gameTimeMs: 9999 })).toBe(false);
    expect(shouldShowMoveTutorial({ ...OPEN, menuOpen: true, gameTimeMs: 9999 })).toBe(false);
  });
});

// CLAUDE.md「チュートリアルの作り方」= 本文台帳が唯一の出どころ。全件がその形を満たすことを機械化する。
describe('台帳の体裁(全チュートリアル共通)', () => {
  it('全件に題・本文・出典があり、idが重複しない', () => {
    for (const t of TUTORIALS) {
      expect(t.title.length, t.id).toBeGreaterThan(0);
      expect(t.lines.length, t.id).toBeGreaterThan(0);
      expect(t.where.length, t.id).toBeGreaterThan(0);
    }
    expect(new Set(TUTORIALS.map(t => t.id)).size).toBe(TUTORIALS.length);
  });

  // 手本(img)は原則必須。**手本待ち**のものだけをここに明示列挙する(黙って抜けないように)。
  // 'detour-poi'(寄り道・拠点を初めて確保した時に出す): 実機収録は後日社長が用意する取り決めなので、
  // 当面はテキストのみで成立する構成。手本が入ったらこの配列から外すこと。
  // 'hit-retaliation' / 'escort-kick' / 'fast-travel' / 'escort-follow'(社長指示2026-10-13「シンプルな内容で」):
  // 資料室だけに並ぶ文字の項目。手本の収録は社長が用意する時に足す。
  // 'base-capture' / 'base-use'(ステージ1の1周目の拠点の確保/利用): 手本の収録は後日=テキストのみ。
  // 'mode-bar' / 'mutant-tier'(ステージ1の1周目の敵の動き/変異体の危険度・社長指示2026-11-19): 同じく手本は後日。
  // 'guardian'(ステージ1の守護霊・STAGE1_FIRST_LOOP.md §7.8): 同じく手本は後日。
  // 'merchant'(スタート地点の武器商人のサークルに初めて入った時): 同じく手本は後日(映像枠=mediaPending)。
  // 'bounty'(賞金首が初めて現れた時): 同じく手本は後日(映像枠=mediaPending)。
  // 'm0-torch'(洞窟の逃げ道の松明・社長指示2026-11-29「手本の動画は無しでよい」)。
  const AWAITING_SAMPLE: string[] = ['m0-torch', 'detour-poi', 'stage1-guide', 'base-capture', 'base-use', 'mode-bar', 'mutant-tier', 'guardian', 'merchant', 'bounty', 'hit-retaliation', 'escort-kick', 'fast-travel', 'escort-follow', 'brawler-moves'];
  it('全件に手本(img)が付いている(手本待ちの明示列挙を除く)', () => {
    for (const t of TUTORIALS) {
      if (AWAITING_SAMPLE.includes(t.id)) continue;
      expect(t.img, `${t.id} に手本が無い`).toBeTruthy();
    }
  });

  // 「本文に数値を書かない」(後でバランス調整した時に文面が嘘にならないようにする)。
  // px/秒/m などの単位つき数値が本文に混ざっていないことを見る。
  it('本文に単位つきの数値を書いていない', () => {
    for (const t of TUTORIALS) {
      const body = t.lines.join('');
      expect(body, `${t.id} の本文に数値がある`).not.toMatch(/\d+\s*(px|ピクセル|秒|ms|m)\b/);
    }
  });

  it('移動チュートリアルは台帳から引ける', () => {
    expect(getTutorial('move')?.title).toBe('移動');
  });
});

// --- 教習ビート(TUTORIAL_STAGE.md「M0 チュートリアル進行案」・社長裁定v0.25.2286〜2291) ---
const beatGate = (over: Partial<Parameters<typeof nextM0Beat>[0]> = {}): Parameters<typeof nextM0Beat>[0] => ({
  playerX: 0, playerLevel: 1, popupOpen: false, menuOpen: false,
  // 既定=「会話が終わり、台本の敵は片付いている」状態。位置ビートの検査をこれで邪魔しない。
  convoDone: true, scriptedEnemyAlive: false, scriptedWaveRemaining: 0,
  fired: new Set<M0Beat>(), ...over,
});

describe('nextM0Beat(教習ビートの発火)', () => {
  it('開幕の会話が終わるまでは何も出さない(会話→戦闘を途切れさせない)', () => {
    expect(nextM0Beat(beatGate({ convoDone: false }))).toBeNull();
  });

  it('会話が終わっても、関門まで歩かないと射撃は始まらない(倒した直後に次が来ない=一拍)', () => {
    expect(nextM0Beat(beatGate({ playerX: 0, convoDone: true }))).toBeNull();
    expect(nextM0Beat(beatGate({ playerX: 800, convoDone: true }))?.id).toBe('shoot');
  });

  // 1体ずつ出すので、倒した直後は一瞬「敵0体」になる。そこで次のビートを出してしまうと
  // 練習が1体で打ち切られる(社長指示v0.25.2300「3体ずつ・一気に出さずに順番に」)。
  it('練習の残りがある間は、敵0体の一瞬でも次へ進まない', () => {
    const fired = new Set<M0Beat>(['shoot']);
    expect(nextM0Beat(beatGate({ playerX: 1000, fired, scriptedEnemyAlive: false, scriptedWaveRemaining: 2 }))).toBeNull();
    expect(nextM0Beat(beatGate({ playerX: 1000, fired, scriptedEnemyAlive: false, scriptedWaveRemaining: 0 }))?.id).toBe('melee');
  });

  it('台本の敵が生きている間は次(近接)へ進まない', () => {
    const fired = new Set<M0Beat>(['shoot']);
    expect(nextM0Beat(beatGate({ playerX: 1000, fired, scriptedEnemyAlive: true }))).toBeNull();
    expect(nextM0Beat(beatGate({ playerX: 1000, fired, scriptedEnemyAlive: false }))?.id).toBe('melee');
  });

  it('順に進めば定義順に出る', () => {
    const fired = new Set<M0Beat>();
    const order: M0Beat[] = [];
    for (const [playerX, playerLevel] of [[800, 1], [1000, 1], [1150, 1], [1300, 2], [1500, 2], [3000, 2], [3160, 2]]) {
      const beat = nextM0Beat(beatGate({ playerX, playerLevel, fired }));
      if (beat) { order.push(beat.id); fired.add(beat.id); }
    }
    expect(order).toEqual(['shoot', 'melee', 'counter', 'levelup', 'area', 'hunter', 'ammo']);
  });

  it('ポップアップ/メニューが開いている間は出さない(重ねない)', () => {
    expect(nextM0Beat(beatGate({ playerX: 800, popupOpen: true }))).toBeNull();
    expect(nextM0Beat(beatGate({ playerX: 800, menuOpen: true }))).toBeNull();
  });

  it('一度出したビートは二度と出さない', () => {
    expect(nextM0Beat(beatGate({ playerX: 1000, fired: new Set<M0Beat>(['shoot']) }))?.id).not.toBe('shoot');
  });

  it('走り抜けて複数が同時に条件を満たしても、定義順に1つずつ出る', () => {
    const fired = new Set<M0Beat>();
    const order: M0Beat[] = [];
    for (let i = 0; i < 10; i++) {
      const beat = nextM0Beat(beatGate({ playerX: 3200, playerLevel: 2, fired })); // いきなり最奥
      if (!beat) break;
      order.push(beat.id); fired.add(beat.id);
    }
    expect(order).toEqual(['shoot', 'melee', 'counter', 'levelup', 'area', 'hunter', 'ammo']);
  });

  // 戦闘の教習(射撃/近接/カウンター)は、それぞれ自分の関門と自分の練習を持つ(畳み掛けない・社長指摘v0.25.2314)。
  it('3つの戦闘の教習はそれぞれ別の場所・別の練習(畳み掛けない)', () => {
    for (const id of ['shoot', 'melee', 'counter'] as const) {
      const b = M0_BEATS.find(x => x.id === id)!;
      expect(b.gateX, `${id} に関門が無い`).toBeDefined();
      expect(b.spawn, `${id} に練習の敵が無い`).toBeDefined();
    }
    const gates = M0_BEATS.filter(b => b.gateX !== undefined).map(b => b.gateX!);
    expect(new Set(gates).size, '関門が同じ場所に重なっている').toBe(gates.length);
  });

  it('教習は前の教習を片付けてから始まる(鎖でつないである)', () => {
    expect(M0_BEATS.find(b => b.id === 'melee')!.requires).toBe('shoot');
    expect(M0_BEATS.find(b => b.id === 'counter')!.requires).toBe('melee');
    expect(M0_BEATS.find(b => b.id === 'levelup')!.requires).toBe('counter');
    expect(M0_BEATS.find(b => b.id === 'area')!.requires).toBe('levelup');
    for (const id of ['melee', 'counter'] as const) {
      expect(M0_BEATS.find(b => b.id === id)!.afterEnemyCleared, id).toBe(true);
    }
  });

  // 社長確定2026-11-29 #3: 近接・クリティカル・フィニッシュは**1体の相手で一続き**。
  it('近接の教習は1体で、3発目のクリでは落ちず、崩れた所をフィニッシュで仕留める体力', () => {
    const melee = M0_BEATS.find(b => b.id === 'melee')!;
    expect(melee.spawn!.count).toBe(1);
    expect(melee.critDrill).toBe(true);
    expect(melee.drillPopups).toEqual({ crit: 'm0-crit' });
    expect(melee.spawn!.meleeHits).toBe(M0_MELEE_DRILL_HITS);
    // 通常の当たり2発+クリ1発(×CRIT_DAMAGE_MULT)では落ちない。
    expect(M0_MELEE_DRILL_HITS).toBeGreaterThan((M0_FORCED_CRIT_AT_HIT - 1) + CRIT_DAMAGE_MULT);
    // 崩れが解けて殴り直しても、次のクリ(2巡目)までは落ちない=もう一度崩れてフィニッシュの機会が来る。
    expect(M0_MELEE_DRILL_HITS).toBeGreaterThan(2 * ((M0_FORCED_CRIT_AT_HIT - 1) + CRIT_DAMAGE_MULT) - CRIT_DAMAGE_MULT);
    // クリ/フィニッシュの教習は別のビートに分けない(分けると「敵が湧く前に次の説明待ち」になる)。
    expect(M0_BEATS.some(b => b.tutorial === 'm0-crit' || b.tutorial === 'm0-finish')).toBe(false);
  });

  it('近接の後の教習ではクリの演習を切る(カウンターの相手でクリが出ない)', () => {
    for (const b of M0_BEATS) if (b.id !== 'melee') expect(b.critDrill, b.id).toBeUndefined();
  });

  it('レベルが上がったら成長を出す(位置ではなく成長で決まる)', () => {
    const fired = new Set<M0Beat>(['shoot', 'melee', 'counter']);
    expect(nextM0Beat(beatGate({ playerX: 1200, playerLevel: 2, fired }))?.id).toBe('levelup');
  });

  // 社長確定2026-11-29 #5「上がらないまま先へ進む道を無くす」。
  it('レベルが上がらないまま奥へ行っても、後続(区域/ハンター/弾薬)は出ない(必ず一度上げてから)', () => {
    const fired = new Set<M0Beat>(['shoot', 'melee', 'counter']);
    expect(nextM0Beat(beatGate({ playerX: 3200, playerLevel: 1, fired }))).toBeNull();
    expect(nextM0Beat(beatGate({ playerX: 3200, playerLevel: 2, fired }))?.id).toBe('levelup');
  });

  it('成長の説明は戦闘の最中には割り込まない(練習が片付いてから)', () => {
    const fired = new Set<M0Beat>(['shoot', 'melee', 'counter']);
    expect(nextM0Beat(beatGate({ playerX: 1200, playerLevel: 2, fired, scriptedEnemyAlive: true }))).toBeNull();
    expect(nextM0Beat(beatGate({ playerX: 1200, playerLevel: 2, fired, scriptedWaveRemaining: 1 }))).toBeNull();
  });
});

describe('M0_BEATS の不変条件', () => {
  it('全ビートの本文が台帳にある(idの綴り違いをここで殺す)', () => {
    for (const b of M0_BEATS) expect(getTutorial(b.tutorial), b.id).toBeTruthy();
  });

  it('近接は必ず近接ビートで解禁される(それまで振れない=社長指示v0.25.2293の封印)', () => {
    expect(M0_BEATS.find(b => b.id === 'melee')!.unlock).toBe('melee');
    // 近接より前のビートで解禁してしまうと、教わる前に振れてしまう。
    const meleeIdx = M0_BEATS.findIndex(b => b.id === 'melee');
    for (let i = 0; i < meleeIdx; i++) expect(M0_BEATS[i].unlock, M0_BEATS[i].id).toBeUndefined();
  });

  it('射撃・近接・ハンターには掛け声が付いている(説明より先に、状況の理由を言う)', () => {
    expect(M0_BEATS.find(b => b.id === 'hunter')!.callouts).toEqual([{ speaker: 'グレッグ', text: 'やばいのが来た！走りながら撃て！' }]);
    for (const id of ['shoot', 'melee', 'hunter'] as const) {
      expect(M0_BEATS.find(b => b.id === id)!.callouts?.length, id).toBeGreaterThan(0);
    }
  });

  it('位置ビートのxは単調増加(一本道で順に踏める)', () => {
    const xs = M0_BEATS.filter(b => b.atX !== undefined).map(b => b.atX!);
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
  });

  // ここがズレると「区域が変わる」と言った瞬間に区域が変わらない(=説明が嘘になる)。
  it('区域の説明は「研究」入場、ハンターは「デンジャー」入場と一致する', () => {
    expect(M0_BEATS.find(b => b.id === 'area')!.atX).toBe(AREA_THRESHOLDS_BASE[0]);
    expect(M0_BEATS.find(b => b.id === 'hunter')!.atX).toBe(AREA_THRESHOLDS_BASE[1]);
  });

  // レベルだけで決まるビートは、上がるまで先へ進ませない壁(wallX)を持つ。結晶は台本が必ず置く(m0LevelUpGemValue)。
  it('レベルだけで決まるビートには必ず成長の壁があり、区域境界より手前', () => {
    for (const b of M0_BEATS) {
      if (b.atLevel !== undefined && b.atX === undefined) {
        expect(b.wallX, b.id).toBeDefined();
        expect(b.wallX!, b.id).toBeLessThan(AREA_THRESHOLDS_BASE[0]);
      }
    }
  });

  // 前提が無いと afterEnemyCleared が開幕(敵0体)で即成立し、近接が射撃を追い越す。
  it('「前の結果で始まる」ビートには前提ビートがある', () => {
    for (const b of M0_BEATS) {
      if (b.afterEnemyCleared) expect(b.requires, b.id).toBeDefined();
    }
  });

  it('封印を解くビートより先に、それを使う教習が出ない(近接を使う教習は近接の後)', () => {
    const idx = (id: M0Beat) => M0_BEATS.findIndex(b => b.id === id);
    expect(idx('counter')).toBeGreaterThan(idx('melee'));
  });

  it('射撃・カウンターの練習は複数体(既定3体)を順に出す(近接は1体で一続き)', () => {
    for (const id of ['shoot', 'counter'] as const) {
      const b = M0_BEATS.find(x => x.id === id)!;
      expect(b.spawn, id).toBeDefined();
      expect(b.spawn!.count ?? M0_PRACTICE_COUNT, id).toBeGreaterThanOrEqual(3);
    }
  });

  // 社長指摘v0.25.2299「近接フィニッシュとカウンターがごっちゃになってる」。
  // ここを機械化しておかないと、文章の直しが失われたことに気づけない(実際 v0.25.2299 の
  // 本文修正はファイルに入っておらず、混ざったままの文が残っていた)。
  it('カウンターの本文にフィニッシュの内容(気絶・一撃)を混ぜない', () => {
    const body = getTutorial('m0-counter')!.lines.join('');
    expect(body).not.toMatch(/気絶|一撃|仕留/);
    expect(body).toMatch(/弾/); // 弾き返しの話であること
  });

  it('フィニッシュ/クリティカルの本文に弾き返しの内容を混ぜない', () => {
    for (const id of ['m0-finish', 'm0-crit'] as const) {
      expect(getTutorial(id)!.lines.join(''), id).not.toMatch(/弾き返|撃ち抜/);
    }
  });

  it('カウンターとフィニッシュは別の手本を使う(同じ動画を指さない)', () => {
    expect(getTutorial('m0-counter')!.img).not.toBe(getTutorial('m0-finish')!.img);
  });

  it('カウンターの相手は遠距離型(弾が飛んでこないと弾き返す教習にならない)', () => {
    expect(M0_BEATS.find(b => b.id === 'counter')!.spawn!.type).toBe('plant');
  });

  it('カウンターは近接より後(敵の攻撃モーションを一度見せてから教える)', () => {
    const idx = (id: M0Beat) => M0_BEATS.findIndex(b => b.id === id);
    expect(idx('shoot')).toBeLessThan(idx('melee'));
    expect(idx('melee')).toBeLessThan(idx('counter'));
  });
});

describe('m0AdvanceLimit(関門=ここより先へ進めない前線)', () => {
  it('未発火のうち最初の関門を返す。全部済めば制限なし', () => {
    expect(m0AdvanceLimit(new Set(), false)).toBe(800);
    expect(m0AdvanceLimit(new Set<M0Beat>(['shoot']), false)).toBe(1000);
    expect(m0AdvanceLimit(new Set<M0Beat>(['shoot', 'melee']), false)).toBe(1150);
    expect(m0AdvanceLimit(new Set<M0Beat>(['shoot', 'melee', 'counter']), false)).toBe(1400); // 成長の壁
    expect(m0AdvanceLimit(new Set<M0Beat>(['shoot', 'melee', 'counter', 'levelup']), false)).toBeNull();
  });

  // 社長報告v0.25.2301「最初の移動チュートリアルの移動できる範囲が狭すぎる」。
  // 最初の関門は「開幕の会話が流れ切るまで歩ける距離」が要る。近すぎると会話中に壁で足踏みになる。
  it('最初の関門は左端から十分離れている(会話中に壁へ当たらない)', () => {
    expect(m0AdvanceLimit(new Set(), false)! - TUTORIAL_MOVE_X_MIN_PX).toBeGreaterThanOrEqual(800);
  });

  // 区域の説明より先に戦闘教習を終わらせる(順序が逆になると「奥は危険」の回収が壊れる)。
  it('関門は全て区域境界(1500)より手前にある', () => {
    for (const b of M0_BEATS) {
      if (b.gateX !== undefined) expect(b.gateX, b.id).toBeLessThan(AREA_THRESHOLDS_BASE[0]);
      if (b.wallX !== undefined) expect(b.wallX, b.id).toBeLessThan(AREA_THRESHOLDS_BASE[0]);
    }
  });

  // 社長指摘v0.25.2305「近接チュートリアル、移動可能距離が短すぎる」。
  // 関門の役目は「戦う前に先へ行かせない」ことであって、戦闘中に狭い箱へ閉じ込めることではない。
  it('戦闘中(練習の敵が居る間)は壁を外す=自由に動ける', () => {
    expect(m0AdvanceLimit(new Set<M0Beat>(['shoot']), true)).toBeNull();
    expect(m0AdvanceLimit(new Set<M0Beat>(['shoot']), false)).not.toBeNull();
  });

  // 壁が外れている間に先へ走られても、順序が壊れないこと(鎖=requires で塞いである)。
  it('壁が無い状態で最奥へ走っても、前のビートが済むまで先のビートは出ない', () => {
    const fired = new Set<M0Beat>(['shoot']);           // 近接がまだ
    for (const id of ['area', 'hunter', 'ammo'] as const) {
      const b = M0_BEATS.find(x => x.id === id)!;
      expect(b.requires, id).toBeDefined();
    }
    // 最奥(3200)に居ても、練習中(敵が生きている)なら何も出ない。
    expect(nextM0Beat(beatGate({ playerX: 3200, fired, scriptedEnemyAlive: true }))).toBeNull();
  });

  // 社長指摘v0.25.2307「クリティカル演出出る前にチュートリアルポップアップでちゃってる」。
  // 待ちは「演出が出切る」と「次の一振りが出る前」の間に挟まっている必要がある。
  // 上限を割ると、崩した相手をフィニッシュで倒してから「崩れた相手にもう一度近接」と説明する羽目になる。
  it('クリティカルの説明は、演出の後・次の近接が出せるより前に出す', () => {
    const d = M0_CRIT_POPUP_DELAY_MS;
    expect(d).toBeGreaterThanOrEqual(520);                          // クリの演出(数字/リング)が出切る
    expect(d).toBeLessThan(COUNTER_WINDOW + COUNTER_COOLDOWN);      // 次の近接(820ms)より前
  });

  it('関門は単調増加(戻る前線を作らない)', () => {
    const gates = M0_BEATS.map(b => b.gateX ?? b.wallX).filter((x): x is number => x !== undefined);
    for (let i = 1; i < gates.length; i++) expect(gates[i]).toBeGreaterThan(gates[i - 1]);
  });

  // 関門つきビートの前提が「出ないことがありうるビート」だと、壁が永久に残ってソフトロックする。
  it('関門つきビートの前提は、関門つきビート(=必ず順に消化される)だけ', () => {
    const gated = new Set(M0_BEATS.filter(b => b.gateX !== undefined).map(b => b.id));
    for (const b of M0_BEATS) {
      if (b.gateX !== undefined && b.requires) expect(gated.has(b.requires), b.id).toBe(true);
    }
  });

  // 成長の壁はレベルが上がれば消える(結晶は台本が必ず置く)。
  it('全ての関門を順に通過できる(ソフトロックしない)', () => {
    const fired = new Set<M0Beat>();
    for (let i = 0; i < 12; i++) {
      const limit = m0AdvanceLimit(fired, false);
      if (limit === null) break;
      const beat = nextM0Beat(beatGate({ playerX: limit, playerLevel: fired.has('counter') ? 2 : 1, fired, scriptedEnemyAlive: false }));
      if (!beat) throw new Error(`関門 ${limit} で進めなくなった(発火できるビートが無い)`);
      fired.add(beat.id);
    }
    expect(m0AdvanceLimit(fired, false)).toBeNull();
  });
});

// 社長指示v0.25.2319: 弾を拾う教習(id:'ammo')に来るまで、ランダムな弾薬ドロップは出さない。
// 偶然の拾得で弾が増えると「弾が尽きたから近接へ切り替える」という台本の筋が壊れるため、
// 解禁は必ずこのビートに紐づける(=台本の順序そのものを不変条件として固定する)。
describe('M0 弾薬ドロップの解禁(社長指示v0.25.2319)', () => {
  it("解禁ビートは 'ammo' ただ1つ", () => {
    const unlockers = M0_BEATS.filter(b => b.unlock === 'ammo');
    expect(unlockers.map(b => b.id)).toEqual(['ammo']);
  });

  it('射撃・近接の教習は弾薬解禁より前にある(弾が尽きる筋を偶然に壊されない)', () => {
    const idx = (id: M0Beat) => M0_BEATS.findIndex(b => b.id === id);
    const ammoIdx = idx('ammo');
    expect(ammoIdx).toBeGreaterThan(-1);
    for (const before of ['shoot', 'melee', 'counter'] as M0Beat[]) {
      const i = idx(before);
      if (i === -1) continue; // 台本から消えた要素は不問(存在する時だけ順序を縛る)
      expect(i, `${before} は ammo より前`).toBeLessThan(ammoIdx);
    }
  });
});

// 社長確定2026-11-29 #3: 近接の教習の続き(クリティカル → フィニッシュ)。
// 社長指示2026-11-29「クリティカルを2カードにする(良くある2ページ目)で、フィニッシュも説明」:
// フィニッシュの説明はクリの説明の2ページ目(台帳の next)=別のポップアップとしては出さない。
describe('nextM0DrillPopup(近接の教習の続きの説明)', () => {
  const base = { critLandedAt: null as number | null, critShown: false, popupOpen: false, nowMs: 0 };
  it('クリが出るまでは何も出さない', () => {
    expect(nextM0DrillPopup({ ...base, nowMs: 99999 })).toBeNull();
  });
  it('クリの演出が出切るまで待ってからクリの説明', () => {
    expect(nextM0DrillPopup({ ...base, critLandedAt: 1000, nowMs: 1000 + M0_CRIT_POPUP_DELAY_MS - 1 })).toBeNull();
    expect(nextM0DrillPopup({ ...base, critLandedAt: 1000, nowMs: 1000 + M0_CRIT_POPUP_DELAY_MS })).toBe('crit');
  });
  it('クリの説明は1回だけ・その後にフィニッシュを別のポップアップで出さない', () => {
    expect(nextM0DrillPopup({ ...base, critLandedAt: 1000, critShown: true, nowMs: 9000 })).toBeNull();
  });
  it('別の説明が開いている間は出さない', () => {
    expect(nextM0DrillPopup({ ...base, critLandedAt: 0, popupOpen: true, nowMs: 9000 })).toBeNull();
  });
  it('クリの説明の2ページ目がフィニッシュの説明', () => {
    expect(tutorialChain('m0-crit').map(e => e.id)).toEqual(['m0-crit', 'm0-finish']);
    expect(getTutorial('m0-finish')!.next).toBeUndefined();
  });
  it('台帳の next はどれも実在し、たどると止まる(輪にならない)', () => {
    for (const t of TUTORIALS) {
      if (t.next === undefined) continue;
      expect(getTutorial(t.next), t.id).toBeTruthy();
      expect(t.slides, `${t.id}: 横スライド式と続きのページは混ぜない`).toBeUndefined();
      const ids = tutorialChain(t.id).map(e => e.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
  it('2ページ目の1行目は1ページ目の言い直しにならない', () => {
    expect(getTutorial('m0-finish')!.lines[0]).toBe('崩れている間に、もう一度近接攻撃を当てよう。');
  });
});

// 社長確定2026-11-29 #4: カウンターの初回スロー。
describe('カウンター教習の初回スロー', () => {
  it('カウンターの教習にだけ付いている', () => {
    expect(M0_BEATS.filter(b => b.counterSlow).map(b => b.id)).toEqual(['counter']);
  });
  it('向かってくる弾が届く直前で入る/遠い・逸れている弾では入らない', () => {
    const speed = 300; // px/秒
    const near = speed * (M0_COUNTER_SLOW_LEAD_MS / 1000) - 1;
    const far = speed * (M0_COUNTER_SLOW_LEAD_MS / 1000) + 20;
    expect(m0CounterSlowCue([{ x: near, y: 0, dirX: -1, dirY: 0, speed }], 0, 0)).toBe(true);
    expect(m0CounterSlowCue([{ x: far, y: 0, dirX: -1, dirY: 0, speed }], 0, 0)).toBe(false);
    expect(m0CounterSlowCue([{ x: near, y: 0, dirX: 1, dirY: 0, speed }], 0, 0)).toBe(false); // 離れていく
    expect(m0CounterSlowCue([{ x: near, y: 0, dirX: 0, dirY: 1, speed }], 0, 0)).toBe(false); // 横へ逸れる
    expect(m0CounterSlowCue([], 0, 0)).toBe(false);
  });
  // 慣性MUST: 入りも抜けも加減速(段差で落ちない・段差で戻らない)。
  it('倍率は 1 → 底 → 1 を滑らかに通る(入りと抜けに加減速がある)', () => {
    expect(m0CounterSlowScale(0)).toBeCloseTo(1, 5);
    expect(m0CounterSlowScale(M0_COUNTER_SLOW_IN_MS + 1)).toBeCloseTo(M0_COUNTER_SLOW_SCALE, 5);
    expect(m0CounterSlowScale(M0_COUNTER_SLOW_IN_MS + M0_COUNTER_SLOW_HOLD_MS / 2)).toBe(M0_COUNTER_SLOW_SCALE);
    expect(m0CounterSlowScale(M0_COUNTER_SLOW_TOTAL_MS - 1)).toBeGreaterThan(0.99);
    expect(m0CounterSlowScale(M0_COUNTER_SLOW_TOTAL_MS)).toBe(1);
    let prev = m0CounterSlowScale(0);
    let maxStep = 0;
    for (let t = 1; t <= M0_COUNTER_SLOW_TOTAL_MS; t++) {
      const v = m0CounterSlowScale(t);
      maxStep = Math.max(maxStep, Math.abs(v - prev));
      prev = v;
      expect(v).toBeGreaterThanOrEqual(M0_COUNTER_SLOW_SCALE - 1e-9);
      expect(v).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(maxStep).toBeLessThan(0.02); // 1msで2%を超える段差が無い
    // 入りの最初と抜けの最後は緩やか(加速・減速の形)。
    expect(1 - m0CounterSlowScale(10)).toBeLessThan((1 - M0_COUNTER_SLOW_SCALE) * 0.05);
  });
});

// 社長確定2026-11-29 #5: 台本で必ず1回上がる。
describe('m0LevelUpGemValue(成長の結晶)', () => {
  it('拾った後の経験値がちょうど次のレベルに届く', () => {
    const mult = xpGainMultFor(true);
    for (const exp of [0, 1, 2.5, 4.9]) {
      const v = m0LevelUpGemValue(exp, 5, mult);
      expect(exp + v * mult, `exp=${exp}`).toBeGreaterThanOrEqual(5);
    }
  });
  it('足りていれば置かない', () => {
    expect(m0LevelUpGemValue(5, 5, xpGainMultFor(true))).toBe(0);
    expect(m0LevelUpGemValue(7, 5, xpGainMultFor(true))).toBe(0);
  });
});

// 社長指示2026-11-29: 逃げ道に松明を並べ、最初の1本が近づいたら説明。
describe('逃げ道の松明', () => {
  it('弾薬のビートで松明を置き、説明は松明が近づいてから(本文は台帳の m0-torch)', () => {
    const ammo = M0_BEATS.find(b => b.id === 'ammo')!;
    expect(ammo.tutorial).toBe('m0-torch');
    expect(ammo.popupNearTorch).toBe(true);
    expect(getTutorial('m0-torch')).toBeTruthy();
  });
  it('進む向きに、間隔を空けて3〜4本。縦は可動域の内側', () => {
    const ts = m0TorchLayout(3160, 0);
    expect(ts.length).toBe(M0_TORCH_COUNT);
    expect(M0_TORCH_COUNT).toBeGreaterThanOrEqual(3);
    expect(M0_TORCH_COUNT).toBeLessThanOrEqual(4);
    expect(ts[0].footX).toBeGreaterThan(3160);
    for (let i = 1; i < ts.length; i++) expect(ts[i].footX - ts[i - 1].footX).toBeGreaterThanOrEqual(200);
    for (const t of ts) expect(Math.abs(t.footY)).toBeLessThan(TUTORIAL_MOVE_Y_LIMIT_PX);
  });
  it('置いた瞬間は説明を出さず、近づいたら出す', () => {
    const ts = m0TorchLayout(3160, 0);
    expect(m0TorchNear(3160, 0, ts)).toBe(false);
    expect(m0TorchNear(ts[0].footX - M0_TORCH_TUTORIAL_NEAR_PX + 1, ts[0].footY, ts)).toBe(true);
  });
  it('松明の説明は、壊せること・弾薬とスクラップ・武器商人で交換、を言う', () => {
    const body = getTutorial('m0-torch')!.lines.join('');
    expect(body).toMatch(/松明/);
    expect(body).toMatch(/弾薬/);
    expect(body).toMatch(/スクラップ/);
    expect(body).toMatch(/武器商人/);
  });
});

describe('本文の書き方(2026-11-29)', () => {
  // 操作のキーは本文に書かない(端末ごとの出し分け=札・{press} に任せる)。PC の右クリックは近接ではない。
  it('近接の本文にキー名・右クリックを書かない', () => {
    const e = getTutorial('m0-melee')!;
    for (const l of [...e.lines, ...(e.pcLines ?? []), ...(e.padLines ?? [])]) {
      expect(l).not.toMatch(/右クリック|スペース|Space|クリックか/);
    }
  });
  it('区域の説明は1行で「奥ほど敵が強い」', () => {
    const lines = getTutorial('m0-area')!.lines;
    expect(lines.length).toBe(1);
    expect(lines[0]).toMatch(/奥/);
    expect(lines[0]).toMatch(/強/);
  });
});
