// チュートリアル本文の唯一の出どころ(社長指示v0.25.2252「一度見たやつ資料室にまとめよう」)。
// 発火条件はステージごとの実装(例: M2は src/utils/labTutorial.ts)に置き、**本文はここに集約**する。
// 資料室(MissionSelect の「操作記録」)はこの台帳を引いて、既読のものだけを読み返せるようにする。
// 同じ文章を2箇所で管理しない(STORY_UI_SPEC.md 11章「同一内容の別文章を管理しない」と同じ原則)。

import { fillPadGlyphs } from '../utils/hudHints';
import type { PadKind } from '../utils/inputDevice';
import { isBrawlerArtLearned, BRAWLER_ART_NAME, type BrawlerArt } from '../utils/kenkiLevel';

export type TutorialId =
  | 'move'
  // 訓練(M0)の教習ビート(TUTORIAL_STAGE.md「M0 チュートリアル進行案」・社長裁定v0.25.2286〜2291)。
  // 'm0-crit'/'m0-finish' は近接の教習(m0-melee)の続きとして同じ相手で出す(2026-11-29 #3)。
  // 'm0-torch' は逃げ道の松明(2026-11-29)。旧 'm0-ammo'(落ちている弾を拾う)はこれにまとめた。
  | 'm0-shoot' | 'm0-melee' | 'm0-crit' | 'm0-finish' | 'm0-counter' | 'm0-levelup' | 'm0-area' | 'm0-hunter' | 'm0-torch'
  // #10 の終盤ダンジョン(TUTORIAL_STAGE.md「★M0 #9・#10 実装仕様」・2026-11-29): 30秒の一巡でランクが上がった時 / 武器箱のフレアガンを受け取った時。
  | 'm0-rank' | 'm0-subweapon'
  | 'phill' | 'scout'
  // ステージ1開始時に一度だけ出す、横スライド式フィールドガイド。
  | 'stage1-guide'
  // 寄り道ガイド。拠点を初めて確保した時に出す(社長指示2026-11-18・発火は src/utils/detourTutorial.ts)。
  | 'detour-poi'
  // ステージ1の1周目(STAGE1_FIRST_LOOP.md §7.6 B / 社長指示2026-11-18「拠点の確保 と 拠点の利用 をチュートリアル分けよう」):
  // base-capture=軍人が西の拠点のサークルに入った時 / base-use=西の拠点を確保した時(発火は src/utils/stage1FirstLoop.ts)。
  // stage1-guide とは別の id=これを見ても3枚ガイドは既読にならない(2周目の出撃では3枚ガイドが今どおり出る)。
  | 'base-capture' | 'base-use'
  // ステージ1の1周目(STAGE1_FIRST_LOOP.md・社長指示2026-11-19): 確保の20秒のピークが明けた時に、画面のいちばん上の線(DirectorLine)の読み方。
  | 'mode-bar'
  // ステージ1の1周目: 二人組の救助(ウェルカム台本)が始まった時に、体の色と危険度の対応。
  | 'mutant-tier'
  // ステージ1(STAGE1_FIRST_LOOP.md §7.8): 守護霊が初めて来た時(1周目=賞金首 / 2周目以降で未読=賞金首か城ボスの先に来た方)。
  | 'guardian'
  // 武器商人(スタート地点の商人のサークルに初めて入った時・発火は src/utils/merchantTutorial.ts)。旧 stage1-guide の1枚目を独立させた。
  | 'merchant'
  // 賞金首(初めて現れた時・出現のアテンションが終わってから・発火は src/utils/bountyTutorial.ts)。
  | 'bounty'
  // 後から足した操作(社長指示2026-10-13「資料室に、新たに追加された操作方法をシンプルな内容で追加」)。
  // 資料室に最初から並ぶ(archiveAlways)。'hit-retaliation' だけは受付の窓が初めて開いた時にゲーム中でも出す(発火は src/utils/hitRetaliationTutorial.ts)。
  | 'hit-retaliation' | 'escort-kick' | 'fast-travel' | 'escort-follow'
  | 'brawler-moves';

export interface TutorialSlide {
  title: string;
  lines: string[];
  art?: 'move';
  img?: string;
  /** 後日動画へ差し替えるページに、空の映像枠を表示する。 */
  mediaPending?: boolean;
}

export interface TutorialEntry {
  id: TutorialId;
  title: string;
  lines: string[];
  art?: 'move';      // インラインSVGの挿絵(TutorialPopup が解釈)
  img?: string;      // 事前収録の手本画像/GIF(public/ 以下の相対パス)
  slides?: TutorialSlide[]; // 複数ページを横スライドで見せる場合だけ指定
  /**
   * 説明の続き(2ページ目)。指すと、この説明のポップアップの次のページとして出る(別のポップアップにはしない)。
   * 既読は両方の id に付く=資料室の「操作記録」ではそれぞれ単独で読み返せる。並びは `tutorialChain`。
   */
  next?: TutorialId;
  where: string;     // 資料室の一覧に出す出典(どこで出たか)
  /** マウス・キーボードで遊んでいる時の本文(research/PC_SUPPORT.md §11-6)。無ければ lines。スマホは常に lines。 */
  pcLines?: string[];
  /** ゲームパッドで遊んでいる時の本文。無ければ pcLines → lines。今その人の手にある物だけに向けて書く(機器を並べない)。 */
  padLines?: string[];
  /** ゲーム中のポップアップを持たない項目。見ていなくても資料室の「操作記録」に最初から並ぶ。 */
  archiveAlways?: boolean;
}

/**
 * いまの操作で読む本文(スマホ=lines / マウス=pcLines / パッド=padLines)。
 * padLines の {press}/{flick}/{gunNext}/{gunPrev} は、そのパッドの系統の刻印の字に置き換える(HUD の札と同じ字=hudHints.fillPadGlyphs)。
 */
export const tutorialLinesFor = (
  e: { id?: string; lines: string[]; pcLines?: string[]; padLines?: string[] },
  device: 'touch' | 'mouse' | 'pad',
  padKind: PadKind = 'xbox',
): string[] => {
  const base = device === 'pad' ? (e.padLines ?? e.pcLines ?? e.lines).map(l => fillPadGlyphs(l, padKind)) : device === 'mouse' ? (e.pcLines ?? e.lines) : e.lines;
  return e.id === 'brawler-moves' ? maskBrawlerMovesLines(base, art => isBrawlerArtLearned(art)) : base;
};
/** 伏せた行の字(他の操作記録の未取得と同じ書き方)。 */
export const BRAWLER_ART_HIDDEN_LINE = '？？？';
/**
 * 技表の書き方(資料室の格闘=格闘ゲームのコマンド表)。本文の1行を次の3つのどれかとして読む:
 * - 区分の見出し: 先頭が TUTORIAL_MOVE_HEADING(例 `# 必殺技`)
 * - 技の行: タブ区切り `技名\tコマンド` または `技名\tコマンド\t一言`
 * - それ以外: ふつうの文(凡例など)
 * タブも見出しの印も持たない本文(他の操作記録)は今までどおり段落で描く(資料室の描き分けは isMoveTable で決める)。
 */
export const TUTORIAL_MOVE_HEADING = '# ';
export type TutorialLinePart =
  | { kind: 'heading'; text: string }
  | { kind: 'move'; name: string; command: string; note?: string }
  | { kind: 'text'; text: string };
export const parseTutorialLine = (line: string): TutorialLinePart => {
  if (line.startsWith(TUTORIAL_MOVE_HEADING)) return { kind: 'heading', text: line.slice(TUTORIAL_MOVE_HEADING.length) };
  if (line.includes('\t')) {
    const [name, command = '', note] = line.split('\t');
    return note ? { kind: 'move', name, command, note } : { kind: 'move', name, command };
  }
  return { kind: 'text', text: line };
};
/** その本文が技表の書き方か(見出しか技の行を1つでも含む)。 */
export const isMoveTable = (lines: readonly string[]): boolean => lines.some(l => parseTutorialLine(l).kind !== 'text');

/**
 * 体得するまで出ない技に付いて一緒に伏せる行(技表の技名)。research/BRAWLER.md §36-2「蹴り上げ(空中投げ §34-3 を含む)」:
 * 空中投げは蹴り上げが当たった時に代わりに出る=蹴り上げを体得するまで出せない。
 */
export const BRAWLER_ART_EXTRA_ROWS: Readonly<Partial<Record<BrawlerArt, readonly string[]>>> = { kickup: ['空中投げ'] };
/** その技を体得していない間に伏せる行の技名(技そのもの+付いて出る技)。 */
export const brawlerArtRowNames = (art: BrawlerArt): string[] => [BRAWLER_ART_NAME[art], ...(BRAWLER_ART_EXTRA_ROWS[art] ?? [])];

/**
 * ★資料室の格闘の技一覧(research/BRAWLER.md §36-2): 体得していない技(BRAWLER_ART_NAME に載っている技)の行を「？？？」に伏せる。
 * 行は技表の技名の欄(タブの前)が技の名前と一致するかで見分ける(3種の操作の本文のどれにも同じ技名が入っている)。
 * コマンドの欄に別の技名が書いてあっても伏せない(例: 「空中蹴り中に ↓」の行の技名は踵落とし)。data を2つ持たない=伏せるのはこの関数だけ。
 */
export const maskBrawlerMovesLines = (lines: readonly string[], learned: (art: BrawlerArt) => boolean): string[] =>
  lines.map(l => {
    const part = parseTutorialLine(l);
    if (part.kind !== 'move') return l;
    for (const art of Object.keys(BRAWLER_ART_NAME) as BrawlerArt[]) {
      if (!learned(art) && brawlerArtRowNames(art).includes(part.name)) return BRAWLER_ART_HIDDEN_LINE;
    }
    return l;
  });

// 武器商人の1枚(スタート地点の商人のサークルに初めて入った時に出す 'merchant')。旧 stage1-guide の1枚目=同じ文を2回見せないためガイドからは外した。
export const MERCHANT_SLIDES: TutorialSlide[] = [
  {
    title: '武器商人',
    lines: [
      'スタート地点には武器商人がいる。そばのサークルの中に2秒いると、取引ができる。',
      'スクラップで弾薬や救急セットを買ったり、サブウェポンを強化したりできる。スクラップは松明や武器箱を壊すと手に入る。',
      '出撃を切り上げたい時は「帰還する」を選ぶ。',
    ],
    mediaPending: true,
  },
];

// 賞金首の1枚(初めて現れた時に出す 'bounty')。映像は後日。
export const BOUNTY_SLIDES: TutorialSlide[] = [
  {
    title: '賞金首',
    lines: [
      '賞金首は、一筋縄ではいかない特殊な変異体。',
      '腕に覚えがないうちは危険だ。近づかなければ、いずれ去っていく。',
      'マップには他にも、徘徊する変異体や、噂にしか聞かない超大型の変異体がいるらしい。',
      '倒せば、必ず大型武器庫を落とす。',
    ],
    mediaPending: true,
  },
];

export const STAGE1_GUIDE_SLIDES: TutorialSlide[] = [
  {
    title: '拠点',
    lines: [
      'ステージによっては、四人の軍人がそれぞれ別の拠点を目指して進む。拠点はデンジャーゾーンの中にある。',
      '軍人が拠点のサークルにしばらく留まると、その拠点を確保できる。',
      '近くに敵がいると軍人の進軍は遅くなる。そばについて一緒に進めば、早く確保できる。',
      '確保した拠点では、黄色いサークルの中で指を離した瞬間に、武器商人の通販を利用できる。',
    ],
    mediaPending: true,
  },
  {
    title: '目的',
    lines: [
      'ミッションは用意されているが、どこへ向かうかは自由に決めていい。',
      'まずは生き延びることを優先しよう。',
    ],
    mediaPending: true,
  },
];

export const TUTORIALS: TutorialEntry[] = [
  {
    id: 'move',
    title: '移動',
    // v0.25.2302: 帰還サークルを廃止したので「緑のマーク」の案内は嘘になる。行き先だけを言う。
    lines: ['画面を指でなぞると、その方向へ移動する。', 'まずは右へ進もう。'],
    pcLines: ['WASDで移動する。Shiftを押している間は歩きになる。', 'まずは右へ進もう。'],
    padLines: ['左スティックで移動する。', 'まずは右へ進もう。'],
    art: 'move', // ドラッグ方向を示す矢印の注釈(動画の上に重ねる)。不要になったらこの行を消すだけ。
    // 手本(**実機収録・社長撮影v0.25.2268**)。訓練の洞窟を右へ歩き、随行NPCが付いてくるところ。
    // 旧 `move.gif` は 1.4秒・10fps・14コマの古いヘッドレス収録でカクついていた(社長指摘v0.25.2266
    // 「滑らかな動画にして」)。実機収録のmp4に差し替え=**8.2秒・30fps・132KB**(旧GIFは681KB)。
    img: 'tutorial/move.mp4',
    where: '洞窟地帯',
  },
  // --- 訓練(M0)の教習ビート ---------------------------------------------
  // 発火は `src/utils/m0Tutorial.ts` の純関数(位置/レベルで決まる)。本文に数値は書かない
  // (後でバランス調整した時に文面が嘘にならないように=CLAUDE.md「チュートリアルの作り方」)。
  // 手本はステージ1(森)でヘッドレス収録したもの。洞窟で撮り直すかは社長裁定(★未決)。
  {
    id: 'm0-shoot',
    title: '射撃',
    lines: [
      '敵が射程に入ると、銃が自動で撃つ。自分で狙いを付ける必要はない。'
    ],
    pcLines: [
      '敵が射程に入ると、銃が自動で撃つ。自分で狙いを付ける必要はない。',
      '銃の持ち替えはQキーかマウスホイール。数字キーを押すと、その番号の銃に直接切り替わる。'
    ],
    padLines: [
      '敵が射程に入ると、銃が自動で撃つ。自分で狙いを付ける必要はない。',
      '銃の持ち替えは{gunNext}ボタン。{gunPrev}ボタンで一つ前の銃に戻る。'
    ],
    // 手本=**実機収録**(社長撮影v0.25.2306)。近づいてくる相手を自動射撃で倒し、**弾数が減って0になる**
    // ところまで映っている(=「弾はちょうど倒せる分だけ」という台本がそのまま画になっている)。
    // 尺は切らずそのまま。旧 `action-shoot.mp4`(ヘッドレス収録・森)は素材として残置。
    img: 'tutorial/m0-shoot.mp4',
    where: '洞窟地帯',
  },
  {
    id: 'm0-melee',
    title: '近接',
    // 2026-11-29(社長確定 #3): 近接 → クリティカル → フィニッシュを同じ相手で一続きに教える。その入口。
    // 操作のキーは本文に書かない(PC はボタン札が出る・パッドは {press} を札の字に置き換える=端末ごとの出し分け)。
    lines: [
      '画面から指を離すと、近接攻撃が出る。',
      'これは弾を使わない。撃ち尽くしても、まだ戦える。',
      '同じ相手に当て続ければ、いずれクリティカルが出る。'
    ],
    padLines: [
      '{press}ボタンを押して離すと、近接攻撃が出る。',
      'これは弾を使わない。撃ち尽くしても、まだ戦える。',
      '同じ相手に当て続ければ、いずれクリティカルが出る。'
    ],
    pcLines: [
      '近接武器の枠の横にあるボタンを押して離すと、近接攻撃が出る。攻撃はカーソルではなく、進んでいる方へ出る。',
      'これは弾を使わない。撃ち尽くしても、まだ戦える。',
      '同じ相手に当て続ければ、いずれクリティカルが出る。'
    ],
    // 手本=**実機収録**(社長撮影v0.25.2308)。弾数0の状態で至近の相手を薙ぐところ。尺は切らずそのまま。
    // 旧 `action-melee.mp4`(ヘッドレス収録・森)は素材として残置(v0.25.2330で `m0-crit` も実機収録へ
    // 差し替えたため、現在どのチュートリアルからも参照されていない)。
    img: 'tutorial/m0-melee.mp4',
    where: '洞窟地帯',
  },
  {
    id: 'm0-crit',
    title: 'クリティカル',
    lines: [
      '今のがクリティカル。金色の数字がその印だ。',
      'クリティカルを受けた敵は体勢を崩し、しばらく動けなくなる。'
    ],
    // 社長の実機収録へ差し替え(v0.25.2330)。旧 `action-melee.mp4`(ヘッドレス収録・森)は
    // 近接の手本の流用で、クリティカル固有の見せ場(金の数字・体勢崩しの黄輪)が入っていなかった。
    // 決まる瞬間は setpts で2.6倍スローにしてある(社長指示v0.25.2266の流儀)。
    img: 'tutorial/m0-crit.mp4',
    // 2ページ目=近接フィニッシュ(社長指示2026-11-29「クリティカルを2カードにする(良くある2ページ目)で、フィニッシュも説明」)。
    next: 'm0-finish',
    where: '洞窟地帯',
  },
  {
    id: 'm0-finish',
    title: '近接フィニッシュ',
    lines: [
      '崩れている間に、もう一度近接攻撃を当てよう。',
      '体勢を崩した敵なら、体力が残っていてもその一撃で倒せる。',
      'ただし、一撃では倒れない強い敵もいる。'
    ],
    img: 'tutorial/action-counter.mp4',
    where: '洞窟地帯',
  },
  {
    id: 'm0-counter',
    title: 'カウンター',
    // **弾き返し専用**の説明にする。気絶/一撃は `m0-crit` / `m0-finish` の担当で、ここに混ぜない
    // (社長指摘v0.25.2299「近接フィニッシュとカウンターがごっちゃになってる」)。
    lines: [
      '飛んでくる弾に合わせて近接攻撃を振ると、その弾を弾き返せる。',
      '弾き返した弾は、最初に当たった敵に大きなダメージを与える。',
      'タイミングはかなりシビアなので、弾をよく見て振ろう。'
    ],
    // 手本=**実機収録**(社長撮影v0.25.2304)。「敵の弾が飛来 → Counter! → 弾き返す」が一続きで映る。
    // 尺は切らずそのまま。旧 `action-counter.mp4` は近接フィニッシュ側の手本。
    img: 'tutorial/m0-counter.mp4',
    where: '洞窟地帯',
  },
  {
    // 資料室の技リスト(社長指示2026-11-19「カウンターの下に格闘枠。技リストを表示 できるだけシンプルに」)。
    // ゲーム中には出さない=資料室に最初から並ぶ。向きの割り当ては utils/brawler の classifyBrawlerFlick と同じ。
    id: 'brawler-moves',
    title: '格闘',
    lines: [
      '矢印はフリックの向き',
      '# 通常技',
      '通常攻撃\tタップ ×5',
      '# 特殊技',
      '抉り打ち\t長押しして離す\t打ち上げ',
      '# 必殺技',
      '飛び蹴り\t→',
      '空中蹴り\t飛び蹴り中に →',
      '蹴り飛ばし\t空中蹴り中に →',
      '踵落とし\t空中蹴り中に ↓',
      '蹴り上げ\t空中蹴り中に ↑',
      '構え\t↑\t受け止め',
      '地割り\t↓',
      '土竜\t地割りの溜め中に ↑',
      '気功\t←',
      '# 投げ',
      'スープレックス\t密着して ↑',
      'サマーソルト\t強い敵に密着して ↑',
      '空中投げ\t空中蹴り中に ↑\tパニッシャー所持',
      '# 奥義',
      '秘奥義\t→ ↓ ← ↑',
    ],
    pcLines: [
      '矢印は方向キー。K は右クリックでも可',
      '# 通常技',
      '通常攻撃\tクリック ×5',
      '# 特殊技',
      '抉り打ち\tクリック長押しして離す\t打ち上げ',
      '# 必殺技',
      '飛び蹴り\t→＋K',
      '空中蹴り\t飛び蹴り中に →＋K',
      '蹴り飛ばし\t空中蹴り中に →＋K',
      '踵落とし\t空中蹴り中に ↓＋K',
      '蹴り上げ\t空中蹴り中に ↑＋K',
      '構え\t↑＋K\t受け止め',
      '地割り\t↓＋K',
      '土竜\t地割りの溜め中に ↑＋K',
      '気功\t←＋K',
      '# 投げ',
      'スープレックス\t密着して ↑＋K',
      'サマーソルト\t強い敵に密着して ↑＋K',
      '空中投げ\t空中蹴り中に ↑＋K\tパニッシャー所持',
      '# 奥義',
      '秘奥義\t→＋K ↓＋K ←＋K ↑＋K',
    ],
    padLines: [
      '矢印はスティックの向き',
      '# 通常技',
      '通常攻撃\t{press} ×5',
      '# 特殊技',
      '抉り打ち\t{press} 長押しして離す\t打ち上げ',
      '# 必殺技',
      '飛び蹴り\t→＋{flick}',
      '空中蹴り\t飛び蹴り中に →＋{flick}',
      '蹴り飛ばし\t空中蹴り中に →＋{flick}',
      '踵落とし\t空中蹴り中に ↓＋{flick}',
      '蹴り上げ\t空中蹴り中に ↑＋{flick}',
      '構え\t↑＋{flick}\t受け止め',
      '地割り\t↓＋{flick}',
      '土竜\t地割りの溜め中に ↑＋{flick}',
      '気功\t←＋{flick}',
      '# 投げ',
      'スープレックス\t密着して ↑＋{flick}',
      'サマーソルト\t強い敵に密着して ↑＋{flick}',
      '空中投げ\t空中蹴り中に ↑＋{flick}\tパニッシャー所持',
      '# 奥義',
      '秘奥義\t→＋{flick} ↓＋{flick} ←＋{flick} ↑＋{flick}',
    ],
    where: '全域',
    archiveAlways: true,
  },
  {
    id: 'm0-levelup',
    title: '成長',
    lines: [
      '倒した敵が落とす結晶を拾うと、経験値が溜まる。',
      'レベルが上がると強化の候補が並ぶ。その中から一つ選ぼう。'
    ],
    img: 'tutorial/demo-levelup.mp4',
    where: '洞窟地帯',
  },
  {
    id: 'm0-area',
    title: '区域',
    lines: [
      'ここから先は別の区域。奥へ行くほど、敵は手強くなる。'
    ],
    // 手本=**実機収録**(社長撮影v0.25.2303)。ヘッドレス収録(`demo-area-wall.mp4`)では
    // 銘打ち(大きな「研究対象区域 —— 踏破」)がどうしても写らず、白い境界線だけの絵になっていた
    // (社長報告v0.25.2302・スクショ付き)。実機なら儀式がそのまま映る。**尺は切らずそのまま**。
    img: 'tutorial/m0-area.mp4',
    where: '洞窟地帯',
  },
  {
    id: 'm0-hunter',
    title: '監視者',
    // 整合監査2巡目(2026-11-29): グレッグ「走りながら撃て！」と噛み合わせる(出た瞬間に弾倉1つ分を補う)。
    lines: [
      '一度見つかれば、どこまでも追ってくる。',
      '勝てる相手ではない。撃ちながら下がれ。'
    ],
    img: 'tutorial/demo-hunter-detect.mp4',
    where: '洞窟地帯',
  },
  {
    // 逃げ道の松明(社長指示2026-11-29)。旧 'm0-ammo'(落ちている弾は歩けば拾える)の中身もここへまとめた。
    // 最初の松明が近づいた時に出す(発火は utils/m0Tutorial.m0TorchNear)。手本は無し(社長指示)。
    id: 'm0-torch',
    title: '松明',
    lines: [
      '松明は壊せる。中から弾薬やスクラップが落ちるので、歩いて拾っていこう。',
      'スクラップは武器商人のところで物資に換えられる。'
    ],
    where: '洞窟地帯',
  },
  {
    // #10 の終盤ダンジョン(2026-11-29): 30秒の一巡の終わりにランクが1段上がり、到達の帯の後に出す(発火は utils/m0Finale.m0DungeonStep)。
    // 線の色の文法は 'mode-bar' と同じ(赤く脈打つ=群れが押し寄せている・長さ=ランク)。手本は無し(社長指示)。
    id: 'm0-rank',
    title: 'ランク',
    lines: [
      '今のが山だ。静けさのあとには、必ず群れが押し寄せてくる。',
      '山をしのぐとランクが上がり、敵はさらに手強くなる。上の線がその印だ。'
    ],
    where: '洞窟地帯',
  },
  {
    // #10 の終盤ダンジョン(2026-11-29): 武器箱のフレアガンを受け取った時に出す。チャージの常時表示を前提に書かない(衝突点5)。
    // 操作キーは書かない(端末ごとの出し分けに任せる)。手本は無し(社長指示)。
    id: 'm0-subweapon',
    title: 'サブウェポン',
    lines: [
      'サブウェポンは自分で使わなくていい。持っているだけで、ひとりでに出る。',
      'フレアガンは、近接を振るたびに向いた方へ火を放つ。落ちた火に、敵は引き寄せられる。',
      '群れの脇へ撃ち込んで引き付け、その隙に抜けよう。'
    ],
    where: '洞窟地帯',
  },
  {
    id: 'phill',
    title: 'PHILLガン',
    lines: [
      '狙いのサークルは、スティックを倒した方向に出る。指を離すと撃つ。',
      '通常は、立ち止まって撃つと、弾はサークルの方向へ飛ぶ。頭に当たればヘッドショットになる。',
      'サークルを敵の頭に近づけると、狙いが頭に吸い付く。吸い付きが外れるまでは、歩きながら撃っても頭に当たる。',
      '弾数は少ないので、大事に使おう。',
    ],
    pcLines: [
      'クリックかスペースキーを押している間に狙いを付け、離すと撃つ。サークルはカーソルの位置に出る。',
      '通常は、立ち止まって撃つと、弾はサークルの方向へ飛ぶ。頭に当たればヘッドショットになる。',
      'サークルを敵の頭に近づけると、狙いが頭に吸い付く。吸い付きが外れるまでは、歩きながら撃っても頭に当たる。',
      '弾数は少ないので、大事に使おう。',
    ],
    padLines: [
      '狙いのサークルは、スティックを倒した方向に出る。{press}ボタンを離すと撃つ。',
      '通常は、立ち止まって撃つと、弾はサークルの方向へ飛ぶ。頭に当たればヘッドショットになる。',
      'サークルを敵の頭に近づけると、狙いが頭に吸い付く。吸い付きが外れるまでは、歩きながら撃っても頭に当たる。',
      '弾数は少ないので、大事に使おう。',
    ],
    // 手本GIF(実機収録・社長撮影)。**2種類を1本に繋いである**(社長指示v0.25.2261):
    //   前半 = 通常射撃(立ち止まって撃つ→弾が飛ぶ→120ダメージ)
    //   後半 = 吸い付き→発砲→**ヘッドショット確定(120)**まで。寄りの画角で緑を判別できるように。
    // v0.25.2262(社長指示「どっちも全部流して」): **2本の収録を丸ごと連結**した。
    // 20.6秒あるためGIFだと4〜5MBになる(索敵GIFの実測レート約230KB/秒から算出)。
    // **mp4にすると464KB**=2.5秒しか入っていなかった旧GIF(897KB)の半分で、30fpsのまま出せる。
    img: 'tutorial/m2-phill.mp4',
    where: 'PHILL再生医療研究所',
  },
  {
    id: 'scout',
    title: '索敵と遮蔽物',
    lines: [
      '眠っている敵の周りに広がる薄い赤は、その敵の視界。中に入って姿を見られると、目を覚まして襲ってくる。',
      '壁や棚などの遮蔽物の陰に入って視線を遮れば、赤い範囲の中でも見つからない。物陰を伝って進もう。',
      '見つかってしまっても、視線を遮りながら離れ続ければ、やがて諦めてまた眠る。',
    ],
    // 手本(実機収録・社長撮影)。**映像を丸ごと5.5秒**。流れ: 敵の視界(薄い赤)の中を進む →
    // 見つかる → 下がる → 壁の裏(下)に隠れる → 薄い赤の視界が壁の上に取り残される。
    // v0.25.2266(社長指示「滑らかな動画にして」): GIF(7fps・1147KB)→**mp4(30fps・140KB)**。
    // GIFは尺を伸ばすとコマ数を削るしかなく実測7fpsまで落ちていた。mp4なら30fpsのまま1/8の容量。
    img: 'tutorial/m2-scout.mp4',
    where: 'PHILL再生医療研究所',
  },
  {
    id: 'stage1-guide',
    title: 'フィールドガイド',
    // 資料室の非スライド表示も同じ正本から組み立てる。本文を二重管理しない。
    lines: STAGE1_GUIDE_SLIDES.flatMap(slide => [slide.title, ...slide.lines]),
    slides: STAGE1_GUIDE_SLIDES,
    where: '避難回廊',
  },
  {
    id: 'merchant',
    title: '武器商人',
    // スタート地点の武器商人のサークルに初めて入った時に出す(端末で1度だけ・拠点の商人では出さない)。閉じた後も立っていれば、いつもどおり取引が開く。
    lines: MERCHANT_SLIDES[0].lines,
    slides: MERCHANT_SLIDES,
    where: '全域',
  },
  {
    id: 'bounty',
    title: '賞金首',
    // 賞金首が初めて現れた時、出現のアテンションが終わって操作が戻った瞬間に出す(端末で1度だけ・ステージ1の1周目も同じ)。
    lines: BOUNTY_SLIDES[0].lines,
    slides: BOUNTY_SLIDES,
    where: '全域',
  },
  {
    id: 'detour-poi',
    title: '寄り道',
    // 社長指示2026-11-18: 拠点を初めて確保した時に出す(発火は src/utils/detourTutorial.ts)。
    // 武将の祠と赤いドクロは書かない。印の色や形では説明しない(建物の名前で言う)。
    // **本文に数値を書かない**(スクラップ額などは後で調整されうる=CLAUDE.md「チュートリアルの作り方」)。
    lines: [
      '拠点を確保すると、その方角にある建物を画面端の矢印が指し示す。',
      '建物は、入口の光っている所へ正面から踏み込むと中に入れる。',
      '廃病院ではワクチンが手に入る。死んでも一度だけ立ち上がれる。',
      '武器庫では、スクラップと引き換えに軍用の銃が手に入る。',
      '警察署に踏み込むと敵に囲まれる。全滅させれば、この出撃の間だけ署の力を借りられる。',
    ],
    // 手本メディアは無し(後日社長が実機収録を用意する)。テキストだけで成立する構成にしてある。
    where: '拠点',
  },
  {
    id: 'base-capture',
    title: '拠点の確保',
    // ステージ1の1周目: 軍人が西の拠点のサークルに入った(確保が進み始めた)時に出す。手本メディアは無し(後日)。
    lines: [
      'ステージによっては、軍人がそれぞれ別の拠点を目指して進む。拠点はデンジャーゾーンの中にある。',
      '軍人が拠点のサークルにしばらく留まると、その拠点を確保できる。',
      '近くに敵がいると軍人の進軍は遅くなる。そばについて一緒に進めば、早く確保できる。',
    ],
    where: '拠点',
  },
  {
    id: 'base-use',
    title: '拠点の利用',
    // ステージ1の1周目: 西の拠点を確保した時に出す。手本メディアは無し(後日)。
    lines: [
      '確保した拠点では、黄色いサークルの中で指を離した瞬間に、武器商人の通販を利用できる。',
    ],
    where: '拠点',
  },
  {
    id: 'mode-bar',
    title: '敵の動き',
    // ステージ1の1周目: 西の拠点の確保で始まるピークが明けた時に出す(発火は src/utils/stage1FirstLoop.ts)。
    // 色の対応は components/DirectorLine.tsx の KOMA_STYLE(リラックス青緑・静止/ハーベスト金/通常 白/ピーク赤・速い脈動)、長さ=ランク。
    lines: [
      '画面のいちばん上の細い線は、変異体の動きを表している。',
      '青緑は落ち着いている時、金色は敵が集まり始めた時、白は普段どおり、赤く脈打つ時は群れが押し寄せている時。',
      '線が長いほど、出てくる変異体は強くなる。',
    ],
    where: '全域',
  },
  {
    id: 'mutant-tier',
    title: '変異体の危険度',
    // ステージ1の1周目: 二人組の救助(ウェルカム台本)が始まった時に出す。色の倍率は enemyUtils の COLOR_TIER_HP_MULT/DMG_MULT(青<紫<赤)、
    // 赤=強個体(enemyUtils.hasStrongIndividualMark)=気絶からの近接で即死しない(meleeExecute.stunnedMeleeOutcome)。
    lines: [
      '変異体は、体の色で危険度が分かる。',
      '青、紫、赤の順に、体力も攻撃も強くなる。',
      '赤い変異体は強個体と化しており、体勢を崩しても一撃では倒せない。',
    ],
    where: '全域',
  },
  {
    id: 'guardian',
    title: '守護霊',
    // ステージ1(STAGE1_FIRST_LOOP.md §7.8・社長確定 2026-11-18): 守護霊が初めて来た時に出す(発火は src/utils/stage1FirstLoop.ts)。
    lines: [
      '強敵と出会うと、誰かの守護霊が現れて一緒に戦ってくれる事がある。',
      '守護霊は、誰かの過去の戦いを写した影。守護霊を連れていくか否かは、キャラ選択の守護霊枠で選べる。(自らの守護霊を育てるにはソロプレイで討伐する必要がある)',
    ],
    where: '全域',
  },
];

// ── 後から足した操作(資料室に最初から並ぶ・本文に数値を書かない) ─────────────
TUTORIALS.push(
  {
    id: 'hit-retaliation',
    title: 'レッドカウンター',
    lines: [
      '敵に殴られたり噛みつかれたりした直後、その相手の方向に白い矢印が出る。',
      '矢印の方向へ指をはじくと、近接攻撃より重い一撃でやり返せる。',
      '矢印はすぐに消えるので、素早く反応しよう。',
    ],
    pcLines: [
      '敵に殴られたり噛みつかれたりした直後、その相手の方向に白い矢印が出る。',
      'カーソルを相手に向けて右クリックすると、近接攻撃より重い一撃でやり返せる。相手のいる方向の移動キーを押し直しても出せる。',
      '矢印はすぐに消えるので、素早く反応しよう。',
    ],
    padLines: [
      '敵に殴られたり噛みつかれたりした直後、その相手の方向に白い矢印が出る。',
      'スティックを一度離し、相手の方へ倒し直すと、近接攻撃より重い一撃でやり返せる。',
      '矢印はすぐに消えるので、素早く反応しよう。',
    ],
    where: '全域',
    archiveAlways: true,
  },
  {
    id: 'escort-kick',
    title: '軍人の蹴り',
    lines: [
      'クリティカルで体勢を崩した敵がいると、同じ区域の軍人が敵の背後へ跳び、こちらへ向けて蹴り飛ばしてくれる。',
      '滑ってきた敵に近接攻撃を当てて、とどめを刺そう。',
    ],
    where: '拠点',
    archiveAlways: true,
  },
  {
    id: 'fast-travel',
    title: '輸送',
    lines: [
      '武器商人か、確保した拠点の商人の画面を開くと「輸送」タブがある。',
      '行き先には武器商人のいる場所と、確保した拠点を選べる。選ぶとすぐにそこへ移動できる。',
    ],
    where: '拠点',
    archiveAlways: true,
  },
  {
    id: 'escort-follow',
    title: '軍人の同行',
    lines: [
      '商人の画面にある「軍人の同行」で、軍人を連れていくか、拠点で待たせるかを切り替えられる。最初は連れていく設定になっている。',
      '連れていく設定にすると、確保した拠点の区域にいる間だけ、その拠点の軍人がついてくる。',
    ],
    where: '拠点',
    archiveAlways: true,
  },
);

export const getTutorial = (id: TutorialId): TutorialEntry | undefined =>
  TUTORIALS.find(t => t.id === id);

/**
 * その説明のポップアップに並ぶページ(先頭=その説明、以降は `next` をたどった続き)。
 * 輪になっていても同じ説明を2度は並べない。台帳に無い id は空。
 */
export const tutorialChain = (id: TutorialId): TutorialEntry[] => {
  const out: TutorialEntry[] = [];
  let cur: TutorialId | undefined = id;
  while (cur !== undefined && !out.some(e => e.id === cur)) {
    const e = getTutorial(cur);
    if (!e) break;
    out.push(e);
    cur = e.next;
  }
  return out;
};

// 手本アセットが動画か(mp4/webm)。GIF/PNGはそのまま <img> で出す。
// 長い手本(20秒級)はGIFだと数MBになるのでmp4を置けるようにした(v0.25.2262)。
export const isVideoAsset = (path: string): boolean => /\.(mp4|webm)$/i.test(path);
