// research/THOR_ISSEN_REWORK.md §1-3 の**規則**を機械化する:
// 「プレイヤーの近接スイングが確定する箇所**すべて**に専用の打刻(`commitMeleeSwing()`)を打つ」。
//
// なぜ件数を固定するのか(発注仕様の言葉のまま):
//   「行番号で列挙した4件は現時点の実例であって仕様ではない——将来ナイフ系の武器や新しい振り方が
//    増えたら、**そこにも打つのが規則**(打ち忘れは『新しい武器だけ必中一閃が出ない』という
//    **無音の穴**になる)」。
//
// ★v0.25.3784(検収監査 中4)で分かった穴: 旧テストは **`commitMeleeSwing()` の呼び出し口の件数**
// しか数えていなかった。だから「打刻を**書いていない**振り方」は原理的に検知できず、実際に
// `triggerKatanaDash`(刀/村雨のスワイプ一閃=プレイヤーの近接攻撃そのもの)が丸ごと抜けていても
// テストは緑のままだった(=刀装備だとスワイプ一閃だけ紫円の中で安全に振れた)。
//
// そこで検査を **「振り方を作る側」から**引き直す:
//   プレイヤーの近接の振り方は、必ず `counterWindowEnd` / `meleeSwingAt` / `katanaDashUntil` の
//   どれかを書く(カウンター窓を開く・スイング演出を出す・一閃ダッシュを始める)。
//   ⇒ **この3フィールドを書く場所を全部列挙し、1件ずつ「打刻するのか / しないなら理由」を宣言させる。**
//   新しい振り方を足すと必ずどれかを書くので、宣言が足りずにここが落ちる=人に問える。
import { describe, it, expect } from 'vitest';

// ソースは vite の ?raw で読む(このリポジトリは @types/node を入れていないので node:fs は使わない。
// ghostTelegraph.test.ts と同じ作法)。
const SOURCES = import.meta.glob<string>(
  ['../store/gameStore.ts'],
  { query: '?raw', import: 'default', eager: true },
);

/** 「振り方を作る側」の目印になるフィールド(どれかを書かずに近接の振りは作れない)。 */
const SWING_FIELDS = ['counterWindowEnd', 'meleeSwingAt', 'katanaDashUntil'] as const;
type SwingField = typeof SWING_FIELDS[number];

interface WriteSite {
  field: SwingField;
  /** どこ(何をしている set か)。 */
  where: string;
  /** その場所で `commitMeleeSwing()` を打つか。 */
  stamped: boolean;
  /** 打たないなら理由(必須)。 */
  why?: string;
}

/**
 * ★3フィールドを書いている場所の台帳(**ソース順**)。ここが「振り方の全部」で、
 * `stamped: true` の集合が打刻の集合。**打刻の集合 ⊆ 書く場所の集合** を宣言で固定する。
 */
const WRITE_SITES: readonly WriteSite[] = [
  {
    field: 'counterWindowEnd', where: '対人体勢の紫入り(playerPvpChipPatch)', stamped: false,
    why: '★SAME_ARENA §9: 紫に入った瞬間、開いている窓を破棄(0へ)=閉じる側・振っていない',
  },
  // (旧: 鞭の振り回し中の近接=投げ+カウンター窓(throwWhipSwingByMelee)。社長指示2026-11-26「掴んだ時、任意に投げれるのはやめて」で
  //  振り回し中の近接は何もしない=フィールドを書く場所が無くなったので台帳から外した。)
  // ★縮地(SKILL_BUILD_REDESIGN.md §32・2026-10-01): 窓の中の振り=ワープ斬撃の受付。斬撃は直後に
  // triggerCounter(押した時刻)で解決するので、**打刻もそちらで1回だけ**(前隙の起点と同じ形)。
  // ★格闘(research/BRAWLER.md §8-5): 構え(上)はカウンター窓をこの1秒に張る。窓を張るだけで振りではない
  // (通常攻撃の段・技の打刻は triggerCounter の指定打撃の側で1回だけ=§7-1)。
  {
    field: 'counterWindowEnd', where: '格闘の構えを技で取り消す(startBrawlerTech・research/BRAWLER.md §34-2)', stamped: false,
    why: '構えの窓を今で閉じる側(振っていない)。取り消して出す技の打刻は triggerCounter の指定打撃側',
  },
  {
    field: 'counterWindowEnd', where: '格闘の構えの始まり(startBrawlerTech・guard)', stamped: false,
    why: '弾・赤の攻撃の受け止め窓を張るだけ(振っていない)。段・技の打刻は triggerCounter の指定打撃側',
  },
  {
    field: 'counterWindowEnd', where: '構えの掴み(スープレックス/サマーソルト)の間も構えの守りを残す(startBrawlerContactGrab)', stamped: false,
    why: '掴みの間も受け止め窓を張り続けるだけ(社長指示2026-11-20「カウンター機能も残しといて」)=振っていない',
  },
  {
    field: 'meleeSwingAt', where: '縮地のワープ斬撃の予約(reserveShukuchiWarp・タッチ/PC共通)', stamped: false,
    why: '同じ振りを resolveShukuchiStrike→triggerCounter 側で1回打刻する。ここでも打つと1振り2打刻になる',
  },
  { field: 'counterWindowEnd', where: 'プレイヤー初期状態(0)', stamped: false, why: '初期化=振っていない' },
  { field: 'meleeSwingAt', where: 'プレイヤー初期状態(0)', stamped: false, why: '初期化=振っていない' },
  {
    field: 'katanaDashUntil', where: '居合一閃の走りの期限をスローの分だけ後ろへずらす(movePlayer・research/KATANA_TSUBAME.md §5-2)', stamped: false,
    why: '走っている一閃の期限の延長だけ(振っていない)。打刻は一閃を始めた triggerKatanaDash で1回',
  },
  {
    field: 'meleeSwingAt', where: '迎撃の飛び込みが空振り(resolveRetaliateStrike)', stamped: false,
    why: '斬る絵だけ出す空振り=判定なし。命中した時は triggerCounter 側で1回打刻する',
  },
  {
    field: 'counterWindowEnd', where: '格闘の弱い構えの延長(brawlerTech・ポイント不足の上フリック)', stamped: false,
    why: '弱い構えはカウンター窓を張らない=開いていたら閉じる側(振っていない)・社長指示2026-11-12',
  },
  {
    field: 'counterWindowEnd', where: '格闘の構えの延長(brawlerTech・構えの最中の上フリック)', stamped: false,
    why: '構えの窓を「今+1秒」に引き直すだけ(振っていない)・社長指示2026-11-07 §9-41',
  },
  {
    field: 'counterWindowEnd', where: '格闘の構えの間に窓を張り続ける(tickBrawler)', stamped: false,
    why: '構えの窓の延長(Date.now 系の窓が一時停止で先に切れないように)=振っていない',
  },
  {
    field: 'counterWindowEnd', where: '格闘の構えの終わり(tickBrawler)', stamped: false,
    why: '構えの窓を閉じる側=振っていない',
  },
  {
    field: 'counterWindowEnd', where: '構えで雑魚を受けた瞬間の大踏み潰し(構えを受けで終える)', stamped: false,
    why: '構えの窓を閉じる側=振っていない(潰しそのものは代金なしの技=入力ではない)',
  },
  // ★v0.25.3869(社長裁定「近接前隙を200にして」・SAME_ARENA.md §7): 指を離した瞬間の起点。
  // 判定は MELEE_WINDUP_MS 後に triggerCounter が解決するので、**打刻もそちらで1回だけ**打つ。
  // 前隙中にカウンターされた振りは解決されない=打刻も出ない(振りが中断されたのだから正しい)。
  {
    field: 'meleeSwingAt', where: '前隙の起点(beginMeleeSwing)', stamped: false,
    why: '同じ振りを triggerCounter 側(前隙の解決)で1回打刻する。ここでも打つと1振り2打刻になる',
  },
  {
    field: 'counterWindowEnd', where: '前隙の起点(beginMeleeSwing)', stamped: false,
    why: '同上(守りの窓を先に開くだけ。振りが確定するのは解決地点)',
  },
  {
    field: 'counterWindowEnd', where: '武器庫サークルでショップを開く', stamped: false,
    why: '§1-3が名指しで「打たない」と決めた経路(近接を振っていないのに窓だけ開く)',
  },
  { field: 'counterWindowEnd', where: '刀(katanaMode)の通常近接', stamped: true },
  { field: 'counterWindowEnd', where: '鞭(whipMode)の通常近接', stamped: true },
  {
    field: 'meleeSwingAt', where: 'ナイフ(通常近接スイープ)のスイング演出', stamped: false,
    why: '同じ set の counterWindowEnd 側で1回打刻する(1つの振りで2フィールド書くだけ)',
  },
  { field: 'counterWindowEnd', where: 'ナイフ(通常近接スイープ)', stamped: true },
  { field: 'katanaDashUntil', where: '刀/村雨のスワイプ一閃(triggerKatanaDash)', stamped: true },
  {
    field: 'counterWindowEnd', where: '小烏丸の一閃でカウンターの窓を開く(triggerKatanaDash・社長指示2026-11-29)', stamped: false,
    why: '同じ set の katanaDashUntil 側で一閃として1回打刻する(窓を足すだけ)',
  },
  {
    field: 'counterWindowEnd', where: '居合一閃で居合の構えの窓を閉じる(tryKatanaIaiCounter・research/KATANA_TSUBAME.md §5-5)', stamped: false,
    why: '閉じる側=振っていない(続けて呼ぶ triggerKatanaDash が一閃として打刻する)',
  },
  {
    field: 'counterWindowEnd', where: '被弾でカウンター窓を閉じる(damagePlayer)', stamped: false,
    why: '閉じる側=振っていない',
  },
  {
    field: 'counterWindowEnd', where: '四神舞のタップ/フリック(openCounterWindow)', stamped: false,
    why: '弾反射の構えであって近接スイングではない',
  },
  {
    field: 'meleeSwingAt', where: 'markMeleeSwingFx(カウンター成立の演出)', stamped: false,
    why: '§1-3「カウンター成立(青演出)では必中一閃を出さない」=別の打刻',
  },
  { field: 'counterWindowEnd', where: 'resetGame(0へ戻す)', stamped: false, why: 'リセット' },
  { field: 'meleeSwingAt', where: 'resetGame(0へ戻す)', stamped: false, why: 'リセット' },
];

/**
 * この3フィールドを**書かずに**打刻する経路(=振り方の目印を持たない近接)。
 * スラッシャー追撃と、鞭のスラッシャーの追加の振り(どちらも既存の近接ヒットから連鎖する追撃で、窓も演出も再度は開かない)。
 */
// スラッシャー追撃(applySlasherChainStrike)は撤去(2026-11-26・自動の追い打ち utils/slasherFollowup へ置き換え=振りではないので打刻しない)。鞭の追加の振り(fireWhipChainStep)も撤去済み(research/WHIP_FOLLOWUP.md §8)。
const STAMPS_WITHOUT_FIELD_WRITE: string[] = [];

/** ソースから3フィールドの**書き込み**を出現順に拾う(読み取り・コメントは拾わない)。 */
const scanWrites = (text: string): SwingField[] => {
  const out: SwingField[] = [];
  for (const raw of text.split('\n')) {
    const t = raw.trim();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) continue;
    for (const f of SWING_FIELDS) {
      // `field:` (オブジェクトリテラル) / `field =` (代入) だけを書き込みとみなす。
      // `player.counterWindowEnd` のような読みは後ろに : / = が来ないので拾われない。
      // 三項演算子の `state.player.counterWindowEnd : …` は読みなので、`.` の直後の `:` は拾わない。
      const re = new RegExp(`(?<!\\.)\\b${f}\\s*:(?!=)|\\b${f}\\s*=(?![=>])`, 'g');
      const hits = t.match(re);
      if (hits) for (let i = 0; i < hits.length; i++) out.push(f);
    }
  }
  return out;
};

describe('近接スイング確定の打刻(commitMeleeSwing)を「振り方を作る側」から検査する', () => {
  const text = Object.values(SOURCES)[0] ?? '';

  it('gameStore.ts を読めている(走査そのものが壊れていない)', () => {
    expect(text.length).toBeGreaterThan(1000);
    expect(text).toContain('commitMeleeSwing');
  });

  it('★3フィールド(counterWindowEnd/meleeSwingAt/katanaDashUntil)を書く場所が1件残らず台帳に宣言されている', () => {
    const scanned = scanWrites(text);
    const declared = WRITE_SITES.map(s => s.field);
    expect(
      scanned,
      '近接の振り方は必ずこの3フィールドのどれかを書く。増減したら WRITE_SITES へ「その場所は打刻するのか/'
      + 'しないなら理由」を書き足すこと(新しい振り方に打刻を足し忘れる=無音の穴、の再発防止)。'
      + `\n走査=${scanned.join(',')}\n台帳=${declared.join(',')}`,
    ).toEqual(declared);
  });

  it('★台帳で stamped:true と宣言した件数 + フィールドを書かない経路 = 実際の呼び出し口の数', () => {
    const calls = text.match(/get\(\)\.commitMeleeSwing\(\)/g) ?? [];
    const stamped = WRITE_SITES.filter(s => s.stamped);
    expect(
      calls.length,
      `台帳の打刻: ${stamped.map(s => s.where).join(' / ')}`
      + ` + フィールドを書かない経路: ${STAMPS_WITHOUT_FIELD_WRITE.join(' / ')}`,
    ).toBe(stamped.length + STAMPS_WITHOUT_FIELD_WRITE.length);
  });

  it('打刻しないと宣言した場所には必ず理由が書かれている(黙って外さない)', () => {
    for (const s of WRITE_SITES) {
      if (s.stamped) continue;
      expect((s.why ?? '').length, `${s.where}(${s.field})に理由が無い`).toBeGreaterThan(3);
    }
  });

  it('★刀のスワイプ一閃(triggerKatanaDash)が打刻している(v0.25.3784の穴そのもの)', () => {
    // 型宣言(interface)ではなく**実装**を切り出す。
    const impl = text.indexOf('triggerKatanaDash: (dirX, dirY, ghostId, tsubame, iai) => {'); // tsubame=燕返し・iai=居合一閃(research/KATANA_TSUBAME.md)
    expect(impl, 'triggerKatanaDash の実装が見つからない(走査が壊れている)').toBeGreaterThan(0);
    const dash = text.slice(impl);
    const body = dash.slice(0, dash.indexOf('\n  },'));
    expect(body).toContain('katanaDashUntil');
    expect(body, 'triggerKatanaDash はプレイヤーの近接攻撃そのもの=打刻が要る').toContain('commitMeleeSwing()');
  });

  it('打刻を書く実装は1本だけ(store のアクション定義=純関数 stampMeleeSwingCommit へ委譲)', () => {
    const defs = text.match(/commitMeleeSwing:\s*\(\)\s*=>\s*\{/g) ?? [];
    expect(defs.length).toBe(1);
    expect(text).toContain('stampMeleeSwingCommit(state.player, Date.now())');
  });

  it('★カウンター成立の演出(markMeleeSwingFx)と混ざっていない=別の打刻であることの証明', () => {
    // markMeleeSwingFx は meleeSwingAt(描画用)だけを書き、meleeSwingCommitAt は書かない。
    const fxDef = /markMeleeSwingFx:\s*\(\)\s*=>\s*\{\s*\n\s*set\(state => \(\{ player: \{ \.\.\.state\.player, meleeSwingAt: Date\.now\(\) \} \}\)\);/;
    expect(fxDef.test(text)).toBe(true);
  });
});
