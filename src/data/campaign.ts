// キャンペーン(ストーリー / ステージ / ミッション)のデータ正本。
// UIデザインは後追いで詰める前提なので、ここには「内容(導線に必要なデータ)」だけを置き、
// 見た目は画面コンポーネント側で持つ。文章は差し替え前提のドラフト(社長提供の本文を反映)。
//
// 進行ルール(統合正本『the ONE』/ 一括制作指示書 2026-07-16):
// - ステージ1〜7はメインミッションをクリアすると次が解放される(開発番号M1〜M7は画面に出さない)。
// - 洋館［SUB］再訪 = stage-6 と同じ親ノードの秘密任務(REVISIT_MISSION)。解放条件は
//   「通常ED完了+任意サブ3本完了+グレンの薬所持+未使用」(utils/storyProgress.ts)。
// - EX1(異常変異体調査) = 軍の正式任務。再訪で薬を使用後(storyFlags.medicineUsed)に出現。
// - stage-ex2 は旧構想の残置データ(hidden=導線なし)。正史のEXは stage-ex1 のみ。

import type { CharacterClass, SubWeaponKey, SkillKey, IntroLine, EnemyType } from '../types/game';
import { assetUrl } from '../config/assetUrl';
import { isUnlockAllOn, withUnlockAll } from '../utils/unlockAll'; // 開発用「すべて解放」(見え方だけ)

// --- ステージ / ミッションの型 -------------------------------------------
export interface StageVoiceLine {
  speaker: string;
  text: string;
}

export interface StageMission {
  code: string;          // 'M1' / 'EX1' など
  title: string;         // ミッション名(例: 救助)
  summary: string;       // ステージ選択「一覧」に出す短い目的説明(1行)
  synopsis: string[];    // 選択した中(ミッション詳細)に出すあらすじ(数行)。クリア後は debrief に切替表示
  briefing: string[];    // ステージ開始前の説明(段落配列。ゲーム内導入向け)
  debrief: string[];     // ステージクリア後の説明(段落配列。詳細の説明欄にクリア後表示)
  radio?: boolean;       // ブリーフィング中に無線ノイズSEの「間」を挟むか
  voices?: StageVoiceLine[]; // 生存者などの声(ブリーフィング後段)
  // ステージ開始時の会話イベント(時間停止・オートタイプ)。ミッションごとに内容/有無が変わる。
  // 未指定/空 = 会話なし(フリーミッション等)。
  dialogue?: IntroLine[];
  // PACING_PUZZLE.md §6.17 M40 / STORY_UI_SPEC.md 7章: 勝利リザルトの「任務報告」欄(2〜4短文)。
  // 未指定のステージは debrief をフォールバック表示する(リザルト側の責務。ここでは空のままでよい)。
  clearReport?: string[];
  // 統合正本11.2 / 指示書2.2: true なら任務報告欄そのものを出さない(debriefフォールバックも抑止)。
  // 秘密行動(洋館再訪)用=軍向けの記録を一切残さない。
  suppressDebrief?: boolean;
  // クリアで解放する資料室(src/data/storyArchive.ts の ArchiveRecord.id)。未指定 = 解放なし。
  unlockedRecordIds?: string[];
  // 出撃ページに出す特殊条件の短ラベル(データのみ先行。表示はM42)。未指定 = 特殊条件なし。
  specialConditions?: string[];
  // PACING_PUZZLE.md §6.19 M42 / STORY_UI_SPEC.md追補1-4: 出撃ページの「特殊支給装備」欄。
  // 未指定 = 非表示。
  specialEquipment?: string[];
}

export interface SubMission {
  id: string;
  title: string;
  desc: string;
}

export interface Stage {
  id: string;            // 'stage-1' / 'stage-ex1'
  index: number;         // 表示順(1..7、EXは100以降、freeは0)
  kind: 'main' | 'ex' | 'free'; // main=本編 / ex=クリア後の隠しステージ / free=周回(ミッション無し・会話なし)
  name: string;          // ステージ名(地名寄り)
  area: string;          // 舞台の短い説明
  main: StageMission;    // メインミッション
  subs: SubMission[];    // サブミッション(今は空=準備中。後で追加)
  unlockBy: string | null; // このステージ解放に必要な「直前ステージのid」(null=最初から解放)
  hidden?: boolean;      // trueならステージ選択に一切出さない(ロック表示もしない)。データ/進行は残る。
  // PACING_PUZZLE.md §6.19 M42 / STORY_UI_SPEC.md追補1: 親ノード(日時・場所)の表示情報。
  // ミッション側(StageMission)へは重複記載しない(追補1-4「日時と場所名を、各ミッションデータへ
  // 重複記載しない」)。値は社長指定(追補1-2)。
  day: number;            // ゲーム内経過日数(例: 26)
  time: string;           // 'hh:mm' 形式(例: '16:20')
  // 統合正本5.2 / 指示書2.1: 日時の表示文字列を上書きする(例: M6='某日／未明' / EX='数日後／未明')。
  // 意図的な曖昧表示を数値日時へ無理に変換しないための器。未指定=「DAY {day} / {time}」を表示。
  timeLabel?: string;
  locationTitle: string;  // 場所名(例: '避難回廊')
  indoor?: boolean;      // 屋内(研究施設)ステージ=手書き壁マップ/カメラクランプ/湧き抑制
  theme?: 'lab';         // 見た目テーマ(屋外構造のままテクスチャだけ差し替え)。'lab'=研究所スキン。
  farBackdrop?: string;  // 遠景パノラマの差し替えキー(forestテーマの距離パノラマだけ変える)。'city'=夜の廃都。
  nearHorizon?: string;  // 遠景森2(手前に重ねる帯)のキー。'forest'=森シルエット / 'city'=廃墟都市。未指定=なし。
  bgm?: string;          // ステージBGMキー(audioManager の GAME_BGM)。未指定なら theme/既定で解決。
  mainEvent?: 'suppression'; // メインミッションのゲームプレイ・イベント種別。'suppression'=4拠点制圧。
  hiddenBoss?: EnemyType; // このステージの深層域に出現する裏ボス('mimir'=ステージ1 / 'jormungand'=ステージ3)。未指定=なし。
  // 統合正本M7(10.2-10.3): ストーリーボス専用ステージ。通常湧き・城ボス・ハンター・ゲート・
  // 紅き夜・死神・演出波を全停止し、「(会話)→ボス出現→撃破→勝利」だけで構成する(useGameLoop側で配線)。
  // ★PACING_PUZZLE.md §10-12#8(EXボス「フィル(変異体)」バッチ1): stage-ex1はこのフラグを廃止した
  // (旧EXボス=giantbat流用の直接勝利フロー自体を撤去)。stage-ex1は今後「中盤にスリィエルのゲート→
  // 撃破で最奥手前にphillboss出現」という**通常ステージ寄りの構成**になる。isExStageRun()
  // (src/utils/exStage.ts)が代わりにEX固有の抑止(賞金首/紅き夜/囲いイベント等)を担う。
  storyBossOnly?: boolean;
}

// 統合正本「任意サブ共通UI」/ 指示書3: 任意サブ3本(ステージ1/3/4)は同じタイトル・説明を使う。
// 実体は各ステージ出撃中の二人組クエスト(utils/eventQuest.ts)。ここは表示用の共通カード。
export const SUB_RESCUE_MISSION: SubMission = {
  id: 'sub-rescue',
  title: '身元不明民間人の救助',
  desc: '変異体出没地域で民間人2名の目撃情報あり。可能であれば救助を実施する。',
};

// 親ノード見出しの日時表示(統合正本5.2)。timeLabel があればそれを優先(M6/EXの意図的な曖昧表示)。
export const stageDateLabel = (stage: Pick<Stage, 'day' | 'time' | 'timeLabel'>): string =>
  stage.timeLabel ?? `DAY ${stage.day} / ${stage.time}`;

// 統合正本9章 / 指示書7: 洋館［SUB］再訪。M6と同じ親ノード(stage-6)にぶら下がる秘密任務。
// 軍の正式任務ではない=任務報告なし(suppressDebrief)・資料解放なし・会話/通信なし。
// クリア状態はミッション単位クリア(REVISIT_MISSION_ID)と storyFlags(medicineUsed/revisitCleared)で管理。
export const REVISIT_MISSION_ID = 'stage-6:revisit';
export const REVISIT_MISSION: StageMission = {
  code: 'SUB-REVISIT',
  title: '再訪',
  summary: '洋館へ戻り、保存槽にグレンの薬を使う。',
  synopsis: [
    '洋館の保存槽には、あの男がまだ眠っている。',
    'ミラから託されたグレンの薬を、秘密裏に届ける。',
    '軍への報告は行わない。',
  ],
  briefing: [],
  debrief: [],
  suppressDebrief: true,
  specialConditions: ['軍の正式任務ではない（秘密行動）', '任務報告なし'],
  dialogue: [],
};

// 社長提供の本編シナリオ(the ONE)をそのまま反映。地名(name/area)は文脈からの仮置き。
// フリーミッションは独立ステージではなく、各ステージにぶら下がる「周回(会話なし)」出撃として
// ミッション詳細から選べる(社長指示)。'free' kind の独立ステージは廃止。
export const STAGES: Stage[] = [
  {
    // チュートリアルステージ(社長指示2026-07-17「ステージ1をコピーして作り始めて」)。
    // ベース=ステージ1の構造から、ステージ1固有のストーリー要素(制圧イベント/裏ボスmimir/サブクエスト/
    // 資料解放)を外した素の生存ステージ+洞窟スキン(遠景tutorial-far/天井帯/専用BGM)。
    // 文面=正史『the ONE』M0〜M3制作差分(STORY_M0_M3.md・2026-07-17)。ハンター追跡→グレッグ死亡の
    // 終盤イベントは未実装(進行設計=TUTORIAL_STAGE.md★未決)。title/summary/日時表示は正史未指定=叩き台。
    id: 'stage-tutorial',
    index: 0,
    kind: 'main',
    name: '洞窟',
    area: '地下洞窟 / 座標捜索',
    unlockBy: null,
    day: 25,
    time: '08:00',
    timeLabel: '捜索記録', // 叩き台(正史に日時表記なし)
    locationTitle: '洞窟地帯', // 叩き台(正史に地名なし)
    farBackdrop: 'tutorial', // 洞窟パノラマ(高さ大きめ表示・pixiScene側で専用比率)
    nearHorizon: 'tutorial', // 遠景森2=岩帯2(岩帯1の手前・v0.25.1817社長支給)
    bgm: 'tutorial',
    subs: [],
    main: {
      code: 'M0',
      title: '座標捜索', // 叩き台(正史にタイトルなし)
      summary: '発生源と思われるPHILL再生医療研究所の正確な座標を特定し、帰還する。',
      // 出撃前説明(正史M0・一言一句変更しない)
      synopsis: [
        '正体不明の感染症が世界各地に広がっている。',
        '感染者は異常な形態変化を起こし、各地で被害が続いている。',
        '発生源とみられるPHILL再生医療研究所の座標を特定し、帰還する。',
      ],
      briefing: [],
      // リザルト(正史M0)
      debrief: [
        'グレッグは帰還しなかった。',
        'PHILL再生医療研究所の座標を特定。周辺の大型変異体を排除し、進路を確保する。',
      ],
      // 序盤会話(正史M0)。表示位置=戦闘が激しくなる前の移動中・初回のみ
      // ※v0.25.2307: 社長指示で末尾のジュン「た、頼りにしてますからね！」を**削除**(3行に)した。
      //   ★v0.25.3542(社長裁定「bは『頼りにしてます！』に変更で」): **短くした形で復活**=4行に戻す。
      //   経緯: 改稿案v2の発注文がこの第4声を「M0確定台詞」として列挙しており、稿と実装が食い違って
      //   いた(v0.25.3540で差異として社長へ上げた)。社長裁定は「戻す」ではなく「文面を短くして戻す」。
      //   正史(STORY_M0_M3.md)にも同じ注記がある。台詞を足す/戻す時は両方を見ること。
      // (useGameLoopのチュートリアルブロックが移動距離で発火。時間停止・オートタイプ=IntroDialogue流用)。
      dialogue: [
        { speaker: 'グレッグ', text: 'お前が噂の耐性保持者か……' },
        { speaker: 'グレッグ', text: '感染しにくいんだって？　逆に気味が悪いな' },
        { speaker: 'ジュン', text: '心強いじゃないですか！' },
        { speaker: 'ジュン', text: '頼りにしてます！' },
      ],
    },
  },
  {
    id: 'stage-1',
    index: 1,
    kind: 'main',
    name: '狂い咲きの森',
    area: '森林地帯 / 大型変異体 殲滅',
    unlockBy: null,
    day: 26,
    time: '16:20',
    locationTitle: '避難回廊',
    nearHorizon: 'forest', // 遠景森2(手前の森シルエット帯)
    // 正史M1(STORY_M0_M3.md)=「通常ステージとして進行し、終盤の城ボス(大型変異体)撃破でクリア」。
    // 旧・救助筋の4拠点制圧イベント(mainEvent:'suppression')は正史適用で外した(制圧システム自体は温存)。
    hiddenBoss: 'mimir', // 深層域の裏ボス=ミーミル(巨大な眼)
    subs: [SUB_RESCUE_MISSION], // 任意サブ1(二人組クエスト)の表示カード(指示書3: 3本共通の文面)
    main: {
      code: 'M1',
      // 共有パッケージ2026-07-23(資料室全件実装): M1クリアで変異体資料を解放。
      unlockedRecordIds: ['investigation_03_morphology'],
      title: '殲滅作戦', // 叩き台(正史にタイトルなし)
      summary: '機動部隊とともに大型変異体を殲滅し、研究所への進路を確保する。',
      // 出撃前説明(正史M1・一言一句変更しない)
      synopsis: [
        'PHILL再生医療研究所の座標を特定したが、周辺には大型変異体が確認されている。',
        'ヘリコプターによる接近は困難と判断。',
        '機動部隊とともに対象を排除し、研究所への進路を確保する。',
      ],
      briefing: [],
      // リザルト(正史M1)
      debrief: [
        '大型変異体の排除を確認。',
        '先行調査隊が研究所への侵入に成功した。',
        '施設内の調査を続行する。',
      ],
      // ゲーム内の登場会話(時間停止・オートタイプ)。冒頭会話は削除(社長指示)=空配列で無会話。
      dialogue: [],
    },
  },
  {
    id: 'stage-2',
    index: 2,
    kind: 'main',
    name: '研究所跡',
    area: '壊滅した研究所 / 中枢データ回収',
    unlockBy: 'stage-1',
    day: 28,
    time: '01:40',
    locationTitle: 'PHILL再生医療研究所',
    subs: [],
    // ステージ2は「野外ラボ」=屋外スクロール(他ステージと同じサバイバル進行)＋研究所スキン。
    // 内容差は theme:'lab' による「見た目(遠景/地平/床=ラボ・木なし)＋ラボ壁が障害物として出現」＋死神なし。
    // (屋内迷路モード indoor は本作では不採用。indoorMode 基盤は将来用に残置するがこのステージでは使わない。)
    theme: 'lab',
    nearHorizon: 'lab', // 遠景森2(手前に重ねる帯)= 研究所の機材シルエット

    main: {
      code: 'M2',
      title: '研究資料回収', // 叩き台(正史にタイトルなし)
      summary: '試作対変異体銃「PHILLガン」で単独潜入し、原因の特定に必要な研究資料を回収する。',
      // 出撃前説明(正史M2・一言一句変更しない)
      synopsis: [
        '先行調査隊は研究所内で壊滅。生還した隊員から、内部の変異体には通常兵器がほとんど通用しなかったとの証言あり。',
        '作戦を変更する。試作銃「PHILLガン」を用いて単独潜入し、原因特定に必要な資料を回収する。',
      ],
      briefing: [],
      // リザルト(正史M2)。旧clearReport(STORY_UI_SPEC例文)は正史リザルトへ一本化。
      debrief: [
        '研究所から「PHILL計画」の資料を回収した。',
        '事故直前、細胞増殖値は安全域を逸脱。一部の試験記録は削除されていた。',
        '共同研究先である東部医療科学センターへ解析協力を要請する。',
      ],
      unlockedRecordIds: [
        'mission-military-regen-plan',
        'mission-phill-plan-record',
        'mission-abnormal-growth-data',
        'mission-remote-lab-comm-log',
        // 共有パッケージ2026-07-23: M2クリアで用語「PHILL再生医療計画」も解放。
        'investigation_04_phill_public',
      ],
      specialConditions: ['単身潜入', 'PHILLガン固定', '弾薬有限', '敵の殲滅は不要'],
      // PACING_PUZZLE.md §6.19 M42: 特殊支給装備(叩き台・社長指定)。
      specialEquipment: ['PHILLガン'],
    },
  },
  {
    id: 'stage-3',
    index: 3,
    kind: 'main',
    name: '医療科学センター',
    area: '東部医療科学センター / 共同研究員 救出',
    unlockBy: 'stage-2',
    day: 30,
    time: '10:30',
    locationTitle: '東部医療科学センター',
    farBackdrop: 'city', // 遠景を昼の廃都パノラマ(正午ステージ)へ差し替え(森の地形・地平はそのまま)。
    nearHorizon: 'city', // 遠景森2(手前の廃墟都市帯)
    hiddenBoss: 'jormungand', // 深層域の裏ボス=ヨルムンガルド(巨蛇)
    bgm: 'stage3',       // ステージ3専用BGM(public/audio/stage3.mp3)
    subs: [SUB_RESCUE_MISSION], // 任意サブ2(二人組クエスト)の表示カード
    main: {
      code: 'M3',
      // 共有パッケージ2026-07-23: M3クリアでアイテム資料(抑制用試薬)を解放。
      unlockedRecordIds: ['investigation_06_suppressant'],
      title: '研究員救出', // 叩き台(正史にタイトルなし)
      summary: 'PHILL計画の解析に必要な、東部医療科学センターの共同研究員を救出する。',
      // 出撃前説明(正史M3・一言一句変更しない)
      synopsis: [
        '解析を依頼していた東部医療科学センターとの通信が途絶えた。',
        '施設が襲撃されている可能性あり。',
        '現地へ向かい、共同研究員を救出する。',
      ],
      briefing: [],
      // リザルト(正史M3)。ジュン曝露イベント(救出→曝露→試薬投与→庇い戦闘・通信1回)は
      // ゲーム内未実装=STORY_M0_M3.mdバッチB4(文面のみ先行)。旧・腕台詞は正史適用で削除。
      debrief: [
        '共同研究員を救出。事故直前の細胞増殖値が、正常な再生の範囲を大きく超えていたことが分かった。',
        '任務中、ジュンが変異体の体液に曝露。回収した試薬を投与し、症状は一時的に安定した。',
        'ジュンは北部の医師団へ引き渡す。移送には部隊が同行する。',
      ],
    },
  },
  {
    id: 'stage-4',
    index: 4,
    kind: 'main',
    name: '封鎖地域',
    area: 'ロックダウン地域 / 医師団 接触',
    unlockBy: 'stage-3',
    day: 32,
    time: '17:10',
    locationTitle: '北部封鎖区域',
    farBackdrop: 'snow', // 遠景を雪原の要塞パノラマへ差し替え(地形/地平は森のまま)
    bgm: 'stage4',       // ステージ4専用BGM(public/audio/stage4.mp3)
    hiddenBoss: 'skadi', // 深層域の裏ボス=スカジ(氷の死王)
    subs: [SUB_RESCUE_MISSION], // 任意サブ3(二人組クエスト)の表示カード
    main: {
      code: 'M4',
      // 共有パッケージ2026-07-23: M4クリアで変異体資料(生存状態からの変異)を解放。
      unlockedRecordIds: ['investigation_07_living_mutation'],
      title: '医師団捜索',
      summary: '封鎖地域へ強行突入し、戻らない医師団と接触する。',
      synopsis: [
        '北部の封鎖区域から通信が途絶えた。',
        '救助に入った医師団も戻っていない。',
        '現地へ入り、医師団の安否を確認する。',
      ],
      briefing: [
        '封鎖区域との通信が途絶えている。',
        '戻らない医師団には、細胞再生の専門家が含まれている。',
        '危険は大きい。生存者がいるうちに接触する。',
      ],
      debrief: [
        '医師団と接触。回収資料と変異体の検体から、重大な事実が判明した。',
        // 旧「足でも生やそうとしているのか？」は削除(指示書10: 腕・足の同種台詞をM3以外で反復しない)。
        '変異体は蘇った死者ではない。生きた人間の細胞が、制御を失ったまま増殖を続けている。',
        '元へ戻す手段は、まだない。',
        '直後、軍本部から緊急通信を受信。変異体の大群が防衛線へ接近している。',
      ],
    },
  },
  {
    id: 'stage-5',
    index: 5,
    kind: 'main',
    name: '軍本部',
    area: '防衛線 / 本部 防衛',
    unlockBy: 'stage-4',
    day: 35,
    time: '22:15',
    locationTitle: '対変異体防衛本部',
    bgm: 'stage5',        // ステージ5専用BGM(public/audio/stage5.mp3)
    farBackdrop: 'stage5', // 遠景を紅き月の城塞パノラマへ差し替え(社長提供素材)。地形/前景は森のまま(未提供)。
    nearHorizon: 'stage5', // 遠景森2(手前に重ねる帯)= 戦場の残骸(旗/大砲/木箱、社長提供素材)
    hiddenBoss: 'thor', // 深層域の裏ボス=トール(鬼刀の武人・社長提供素材)
    subs: [],
    main: {
      code: 'M5',
      // 共有パッケージ2026-07-23: M5クリアで変異体資料(特殊個体の行動変化)を解放。
      unlockedRecordIds: ['investigation_08_affective_behavior'],
      title: '軍本部防衛',
      summary: '押し寄せる変異体の群れから、軍本部の防衛線を守り抜く。',
      synopsis: [
        '変異体の大群が軍本部に迫っている。',
        '本部を失えば、救助と研究の継続は不可能となる。',
        '防衛線を援護する。',
      ],
      briefing: [
        '防衛線が崩れかけている。',
        '増援が間に合わなければ本部は持たない。',
        'ただちに援護へ向かう。',
        // 旧「ワクチン計画も止まる」は置換(指示書10: ワクチンは本編中に完成せず、計画としても明示しない)。
      ],
      debrief: [
        '軍本部の防衛に成功。',
        '戦闘中、別地点で交戦していた特殊個体が進路を変え、こちらを追ってきた。',
        '周囲の変異体が倒され始めた直後だった。',
        '研究班は、単純な反射だけでは説明できないとみている。',
      ],
    },
  },
  {
    id: 'stage-6',
    index: 6,
    kind: 'main',
    name: '古い洋館',
    area: '廃屋 / 私設ラボ 確認',
    unlockBy: 'stage-5',
    day: 36,
    time: '23:10',
    timeLabel: '某日／未明', // 統合正本5.2: 意図的な曖昧表示(日時未設定の代用ではない)。内部時系列はM5後・M7前。
    locationTitle: '旧市街地・洋館',
    bgm: 'stage6',       // ステージ6専用BGM(public/audio/stage6.mp3)
    subs: [],
    main: {
      code: 'M6',
      // 共有パッケージ2026-07-23: M6クリアで任務記録(洋館設備調査)を解放。
      unlockedRecordIds: ['investigation_09_mansion_facility'],
      title: '洋館調査',
      summary: '変異体の発生源と疑われる古い洋館へ向かい、内部を確認する。',
      synopsis: [
        '軍本部を襲った変異体の移動経路を追うと、旧市街地の一角に行き着いた。',
        '同地には古い洋館があり、内部に研究設備があるとの報告あり。',
        '施設を調査する。',
      ],
      radio: true,
      briefing: [
        '洋館は長く使われていないはずだ。',
        'だが、内部からは現役の研究設備に近い反応が確認されている。',
        '何が残っているのか調べる。',
      ],
      // 統合正本M6(6章)/知識管理: 旧案(主人公一致の実験ログ/「助……て……！ ワクチン……！」)は削除し、
      // 最終通信=ミラの確定通信文へ置換(指示書4.6「ワクチン」という語へ変更しない)。
      // 修正差分メモD-05(2026-07-16): M6ではフィル本人・保存槽・中身を見せない。地下は
      // 「厳重に施錠された冷却設備付き区画(扉は開かない)」の違和感だけを残す。
      debrief: [
        '洋館から最新の研究設備を発見。地下には冷却設備を備えた施錠区画があったが、内部は確認できなかった。',
        '調査中、ミラから軍用暗号通信が入った。',
        '「変異体に対する薬が完成した。至急、回収に来て。時間がない」',
        '発信地点を逆探知し、座標を特定した。',
      ],
      // 任務報告は採用稿(debrief)に一本化(社長指示2026-11-18・旧clearReportの近似原稿を削除。M2と同じ方式)。
    },
  },
  {
    id: 'stage-7',
    index: 7,
    kind: 'main',
    name: '逆探知地点',
    area: '通信の発信地点 / 二人組',
    unlockBy: 'stage-6',
    day: 38,
    time: '04:20',
    locationTitle: '指定座標地点',
    storyBossOnly: true, // 統合正本M7: 敵のいない短い導入→確定会話→グレン戦直結(通常湧きなし)
    farBackdrop: 'stage7', // M7の遠景=星雲(社長指示v0.25.1907・遠景だけ差し替え。森1/2・近景・地面は森のまま)
    nearHorizon: 'forest', // 遠景森2(手前の森シルエット帯)= M1の値をコピー(社長指示v0.25.1905)
    bgm: 'stage7', // M7=ラスボス曲(ashen-crown-oath.mp3・社長指示v0.25.1940)

    subs: [],
    main: {
      code: 'M7',
      // 未登録試作製剤は「ノラから回収」=ED前に読むとミラ=ノラが分かるため、通常ED後(ENDING_RECORD_IDS)へ移した(社長指示2026-11-18)。
      // ※「グレンの薬」はここに載せない(条件付き解放=App の endingFollowup 'medicine' 経路)。
      title: '発信源接触',
      summary: '特定した発信地点へ向かい、通信の主と接触する。',
      synopsis: [
        'ミラの通信を逆探知し、発信地点を特定した。',
        '現地へ向かう。',
      ],
      briefing: [
        'ミラの通信が途絶えた。',
        '発信地点には二人がいる可能性が高い。',
        '現地で状況を確認する。',
      ],
      // 統合正本M7「グレン戦直前・確定稿」(指示書4.7)。一言一句変更しない。
      dialogue: [
        { speaker: 'グレン', text: 'きてくれたか……' },
        { speaker: 'ミラ', text: '本部が襲われたのは、私たちのせいなの' },
        { speaker: 'ミラ', text: 'でも、薬はできた' },
        { speaker: 'ミラ', text: '最後に、一つだけお願い' },
        // 「ココマデ・・・カ」(旧「ジカン……ダ」)は社長指示v0.25.2462で削除。グレンの発話は
        // 咆哮「グガガガガガガガガ！」(useGameLoop側で最終行の表示時に積み、表示終了後に出現)だけになる。
        { speaker: 'ミラ', text: '……終わらせてあげて！' },
      ],
      // 旧debrief(始祖宿主の長文報告/ワクチンデータ)は削除(指示書10)。最小文面のみ(統合正本15.3)。
      debrief: [
        '発信地点でグレンとミラに接触。',
        'グレンは交戦の末に排除された。',
        'ミラを保護し、聴取を行う。',
      ],
      // 任務報告は採用稿(debrief)に一本化(社長指示2026-11-18)。名前は潜伏名のグレン/ミラだけ=本名・正体はEDの聴取まで出さない。
    },
  },
  {
    // 統合正本10章 / 指示書8: EX=軍の正式な調査・排除任務。旧「洋館再訪(任意EXステージ)」構造は廃止
    // (再訪は stage-6 の［SUB］= REVISIT_MISSION へ移設)。解放=再訪で薬を使用後(storyFlags.medicineUsed)。
    id: 'stage-ex1',
    index: 101,
    kind: 'ex',
    name: 'EX 古い洋館', // ★社長指示2026-10-24「EXステージの名前は洋館跡地ではない。6と同じ洋館」「EXを名前の前に付けて」=ステージ6と同じ名前+EX
    area: 'クリア後 / 軍の正式任務',
    bgm: 'stage6', // ★社長指示2026-08-26: フィルと出会うまでステージ6曲。遭遇でフィル戦曲'ex'へ切替(useGameLoopのcrossToBossBgm)
    unlockBy: 'stage-7',
    day: 42,
    time: '03:40',
    timeLabel: '数日後／未明', // 統合正本5.2: 表示上の時間経過(数値日時へ変換しない)
    locationTitle: 'EX 旧市街地・洋館',
    // PACING_PUZZLE.md §10-12#8(バッチ1): storyBossOnlyを廃止。中盤にスリィエルのゲート→撃破で
    // 最奥手前にphillboss(フィル)が出現する通常ステージ寄りの構成へ(旧: 開始通信なし・現地到着後
    // いきなり未確認変異体が出現し即戦闘=旧統合正本10.2は撤回)。
    // v0.25.3718(社長指示「EXステージは6だよ」): 旧仮措置(v0.25.3203のstage-7星雲流用)を撤回し、
    // **ステージ6(古い洋館)と同じ既定ビジュアル**(夜の森・専用遠景なし)へ。EXはステージ6と同じ洋館(社長2026-10-24)なので
    // 舞台はステージ6と同じ場所。farBackdrop/nearHorizonを指定しない=stage-6と同一の既定値。

    subs: [],
    main: {
      code: 'EX1',
      // 修正差分メモD-07(2026-07-16): EXの表示は全箇所「異常変異体」→「未確認変異体」。
      title: '未確認変異体調査',
      summary: '洋館で確認された、既存分類に該当しない大型変異体を調査・排除する。',
      // 軍の出撃説明(統合正本10.1の確定2行)。
      synopsis: [
        '洋館で、既存分類に該当しない大型変異体が確認された。',
        '現地へ向かい、対象を調査・排除する。',
      ],
      briefing: [
        '洋館で、既存分類に該当しない大型変異体が確認された。',
        '現地へ向かい、対象を調査・排除せよ。',
      ],
      dialogue: [], // 開始通信なし(指示書8.3)
      // 任務報告(統合正本10.4の確定2行)。正体表示・説明はしない。
      // 2行目は資料室『最終調査記録』へ繋げるため差し替え(社長指示2026-11-28)。
      debrief: [
        '未確認変異体を排除した。',
        '個体の正体と発生原因については、残存資料との照合を進めている。',
      ],
      clearReport: [
        '未確認変異体を排除した。',
        '個体の正体と発生原因については、残存資料との照合を進めている。',
      ],
      // 旧EXエンディング本文を資料室へ移設(社長指示2026-11-18)=EXクリアで解放。
      unlockedRecordIds: ['investigation_18_final_report'],
    },
  },
  {
    id: 'stage-ex2',
    index: 102,
    kind: 'ex',
    name: '変異した洋館跡',
    area: 'クリア後 / 隠しステージ',
    unlockBy: 'stage-ex1',
    hidden: true, // 社長指示v0.25.1752「ex2は一旦非表示」。統合正本(2026-07-16)反映後は旧構想の残置データ
                  // (正史のEXは stage-ex1=異常変異体調査のみ)。導線なし・進行にも未使用。
    // 日時=DAY45/03:40は社長裁定v0.25.1751「そのまま とりあえず」の暫定確定値。
    day: 45,
    time: '03:40',
    locationTitle: '旧市街地・洋館',
    subs: [],
    main: {
      code: 'EX2',
      title: '変異した洋館跡',
      summary: '異常反応の地点に潜む、巨大変異体を討伐する。',
      synopsis: [
        '新たな異常反応が検知された。',
        '地形は大きく変化しているものの、構造は洋館周辺と酷似。',
        '奥には、破壊された洋館とみられる構造物あり。',
      ],
      briefing: [
        '新たに検知された異常反応の地点へ向かう。',
        '地形は大きく変わっている。',
        '一見、別の土地に見える。',
        'しかし構造は、あの洋館周辺と酷似している。',
        '奥には、破壊された洋館のようなものがある。',
        'そこに巨大な変異体がいる。',
      ],
      debrief: [
        '巨大変異体を討伐。',
        'それが何だったのかは明示されない。',
        'ただ、破壊された洋館跡と、冷凍保存室の残骸だけが残っていた。',
        'これで、すべての任務は完了となる。',
      ],
    },
  },
  {
    // エンディングシーン(仮組み・社長指示2026-08-28「エンディングシーン作ります。まずステージから
    // (見せるだけのステージ)。横長で、チュートリアルステージみたいな構造。戦場です」)。
    // 見せるだけ=敵0・湧き0・イベント0・NPC0・目的なし=プレイヤーが歩けるだけ(ENDING_SCENE.md)。
    // ★未決(ENDING_SCENE.md): 本番の入り口(勝利後遷移か等)は今回のスコープ外。開発用の直行
    // パラメータ `?ending=1` だけを用意する(App.tsx参照)。演出(登場人物/カメラ/尺/音)も★未決のまま。
    id: 'stage-ending',
    index: 200,
    kind: 'ex', // hidden:trueと組み合わせてミッション一覧に一切出さない(stage-ex2と同じ作法)。
    name: 'エンディング(仮)',
    area: '戦場跡 / 見せるだけ',
    unlockBy: null,
    hidden: true, // 社長指示2026-08-28: ミッション一覧には出さない(開発用の直行パラメータ経由のみ)。
    day: 99,
    time: '--:--',
    timeLabel: '(開発用)', // 正史外・叩き台
    locationTitle: '戦場跡地',
    farBackdrop: 'ending', // 遠景/地面/地平帯/近景/前景=社長支給5点(+黒煙アニメ)。pixiScene.ts参照
    nearHorizon: 'ending',
    bgm: 'ending', // エンディング曲(audio/ending.mp3・社長指示2026-08-29「BGMがエンディングになってない」)
    subs: [],
    main: {
      code: 'ENDING',
      title: 'エンディング(仮組み)',
      summary: '開発用: 見せるだけのステージ。目的なし。',
      synopsis: [],
      briefing: [],
      debrief: [],
      dialogue: [],
    },
  },
];

export const getStage = (id: string): Stage | undefined => STAGES.find(s => s.id === id);

// --- キャラクター(職業) ---------------------------------------------------
// 性能差は撤廃(全員同一性能)。違いは「初期装備」と「専用スキル」のみ。
// 立ち絵スプライト(128x108)の足元位置の微差を底ライン(影)へ揃えるための portraitNudgeY を保持。

export interface CharacterClassInfo {
  id: CharacterClass;
  name: string;
  sprite: string;
  accent: string;
  gear: string;
  skillKey: SubWeaponKey;
  skillDesc: string;
  charSkillDesc: string; // キャラ固有スキル(職名そのまま=name)の効果説明。選択時に自動有効。
  portraitNudgeY: number;
  profile: string; // 資料室用の人物紹介(ドラフト)
}

export const CHARACTER_CLASSES: CharacterClassInfo[] = [
  {
    id: 'warrior',
    name: 'ヘビーガンナー',
    sprite: assetUrl('sprites/player-shotgun-idle.png'),
    accent: 'rgba(248, 113, 113, 0.55)',
    gear: 'ショットガン ＋ ダガー',
    skillKey: 'heavy-grenade',
    skillDesc: '近くの敵へ手榴弾を転がし、少し間をおいて爆発する。',
    charSkillDesc: '一度に複数の敵に当てると、しばらく爆発の範囲が広がる。',
    portraitNudgeY: 2.7,
    profile: '近距離での制圧を得意とする重火力兵。群れに飛び込み、退路をこじ開ける。',
  },
  {
    id: 'mage',
    name: 'マークスマン',
    sprite: assetUrl('sprites/player-magnum-idle.png'),
    accent: 'rgba(168, 85, 247, 0.52)',
    gear: 'マグナム ＋ ナイフ',
    skillKey: 'marksman-trap',
    skillDesc: '足元に罠を置き、範囲内の敵を数秒止める。',
    // 社長指摘v0.25.3270: 実装は共通速度ランプ(src/utils/speedRamp.ts・RAMP_FULL_MS=1500msで満額・
    // 75°以上の方向転換でリセット)に統合済みで、「3秒しきい値・止まると解除のみ」は旧文面のまま
    // 残っていた(効果コードは無改変・説明文のみ修正)。
    charSkillDesc: '走り続けるほど他のロールより速くなる。止まるか急に曲がると戻る。',
    portraitNudgeY: 0,
    profile: '一撃の精度を信条とする狙撃手。トラップで戦場を区切り、確実に仕留める。',
  },
  {
    id: 'rogue',
    name: 'ストライカー',
    sprite: assetUrl('sprites/player-scavenger-idle.png'),
    accent: 'rgba(52, 211, 153, 0.48)',
    gear: 'ハンドガン ＋ ファイティングナイフ',
    skillKey: 'striker-hunting',
    skillDesc: '動くほど溜まり、次の近接の範囲が広がる。',
    charSkillDesc: '弾切れの間は、近接ダメージが上がる。',
    portraitNudgeY: 0,
    profile: '接近戦に長けた前衛。狩猟術で間合いを支配し、変異体を捌き続ける。',
  },
  {
    id: 'necromancer',
    name: 'スカベンジャー',
    sprite: assetUrl('sprites/player-striker-idle.png'),
    accent: 'rgba(129, 140, 248, 0.48)',
    gear: 'ハンドガン ＋ ダガー',
    skillKey: 'striker-quick-mag',
    skillDesc: '自動でマガジンを投げ、拾うと即装填。',
    charSkillDesc: '弾薬を拾った直後は銃のダメージが上がる。',
    portraitNudgeY: 0.7,
    profile: '物資の確保と継戦に強い拾い屋。素早い再装填で火力を切らさない。',
  },
];

/** プレイヤー・守護霊で共有する、職業ごとの固定サブウェポン。 */
export const classSubWeaponFor = (characterClass: CharacterClass): SubWeaponKey =>
  CHARACTER_CLASSES.find(character => character.id === characterClass)?.skillKey ?? 'heavy-grenade';

// キャラ固有サブウェポン(各キャラの職スキル枠)。キャラ固有スキル化に伴い、ショップでは扱わない。
// CHARACTER_CLASSESのskillKeyから導出し、職業と除外リストの対応を二重管理しない。
export const CHARACTER_SUBWEAPON_KEYS: SubWeaponKey[] = CHARACTER_CLASSES.map(character => character.skillKey);

// 装備選択(サブウェポン)で選べる候補。スキルショップ(開発施設)の陳列とも共通。
export const SUB_WEAPON_KEYS: SubWeaponKey[] = [
  'heavy-grenade',
  'marksman-trap',
  'striker-hunting',
  'striker-quick-mag',
  'dog',
  'katana',
  'decoy',
  'shield',
  'whip',
  'alchemy',
  'turret',
  'shijin',
  'fire-knife',
  'drone-boomerang',
  'wire-anchor',
  'homing',
  'shadow-clone',
  'molotov',
  'first-aid-kit',
  'sensor-mine',
  'support-sniper',
  'flare-gun',
  'junk-weapon',
  'gold-ring',
  'arrow-rain', // research/ARROW_RAIN.md: 解放軍群の旗手を倒すと入手
  'brawler', // research/BRAWLER.md: 格闘(入手経路は後で決める=開発施設の棚と商人に刀と同じ値段で並べる)
];

// 装備スキル(サブウェポンとは別系統のパッシブ能力)。最大2装備。入手はゴールドガチャ、装備は所持から2枠選択。
// rarity: normal/rare/super(超レア)。ガチャのレア度枠と装備UIの色分けに使用。
export type SkillRarity = 'normal' | 'rare' | 'super';
export const SKILL_KEYS: SkillKey[] = [
  'reaper', 'berserker', 'skater', 'overclock',
  // SKILL_BUILD_REDESIGN.md §32(社長仕様2026-10-01): 縮地(超レア・通常ガチャ枠)。
  'shukuchi',
  // research/MUTANT_HERO.md §1b: 英雄(英雄を昇天させた時だけ手に入る=GACHA_EXCLUDED_SKILLS)。
  'hero',
  // BOT_AND_GHOST.md G3: 守護霊。ガチャからは出ない(GACHA_EXCLUDED_SKILLS)+最初から所持
  // (社長指示v0.25.2452「守護霊スキルは最初から解禁しとこうか」→DEFAULT_OWNED_SKILLS)。
  'guardian-spirit', 'ghost-helper', 'ghost-slayer',
  // SKILL_BUILD_REDESIGN.md §4(社長承認・確定): crit-up/sniperは超レアへ昇格。
  'crit-up', 'sniper',
  'knight', 'exploder',
  'bomber', 'fire-shooter', 'bomb-counter', 'combo-master',
  'knife-master', 'rescue-signal',
  // §4: sharpshooter/ricochet/punisherはノーマルへ降格(旧仕様では重み付けタグの付与対象だったが、
  // §22裁定(中立デッキ化)でそのタグ・重み用途とも定数ごと削除済み)。benkei/reflexもノーマルへ降格
  // (旧仕様でもタグ無し)。
  'sharpshooter', 'ricochet', 'punisher', 'benkei', 'reflex',
  'gold-rush', 'time-keeper', 'ghost-shooter', 'dog-run', 'counter-master', 'slasher',
  'attack-shooter', 'runner', 'seeker', 'scrap-builder',
  'magnet', 'last-magazine', 'warm-up',
  // THEONE_ROUND2 §4(B12): スーパーアーマー。通常ガチャ枠(均等抽選)・初期所持にしない・眠らせない。
  'super-armor',
  // PACING_PUZZLE.md §6.24 M48: 警察署アリーナ専用(reaperと同じくガチャからは絶対に出ない=
  // GACHA_EXCLUDED_SKILLSで除外。この場所でしか手に入らないことが存在理由)。
  'poi-bombing', 'poi-guard', 'poi-thrall',
  // SKILL_BUILD_REDESIGN.md §14(社長承認2026-08-13「全て採用」)・B3=台帳掲載のみ(先行掲載)。
  // 効果配線はB7。B3時点ではドラフト(RUN_DRAFT_EXCLUDED_SKILLS)・ガチャ(GACHA_EXCLUDED_SKILLS)の
  // 両方から除外して完全に眠らせる(効果の無い当たりを引かせない・§19-1点4)。
  'big-bullet', 'ice-shot', 'vampire', 'incendiary-round', 'execution-shock',
  'gravity-shot', 'echo-shot', 'barrage-king', 'blood-treads',
];
export const SKILLS: Record<SkillKey, { name: string; desc: string; rarity: SkillRarity }> = {
  // 超レア
  'reaper':       { name: '死神',           desc: '近接フィニッシュを決めた時、攻撃範囲にいる敵をまとめて倒す。ボスは倒れず、5倍のダメージを受ける。', rarity: 'super' },
  'berserker':    { name: 'バーサーカー',   desc: '体力が減っているほど、すべての攻撃のダメージが増える。代わりに受けるダメージが20%増える。', rarity: 'super' },
  'skater':       { name: 'スケーター',     desc: '画面(PCは左クリック)をすばやく2回押し、2回目を押し続けるとスケボーに乗る。移動速度が3倍になるが慣性が強い。離すと降り、1秒以上乗っていれば前へスケボーを投げる。格闘中は2回目を押したまま動かすと乗る。', rarity: 'super' },
  'shukuchi':     { name: '縮地',           desc: '近接で敵を倒すと、しばらくの間は振るたびに射程内の最寄りの敵へ瞬間移動して斬る。斬って倒せば続き(続けられる回数はLvで増える)、2発目から一撃ごとに重くなる。', rarity: 'super' },
  // research/MUTANT_HERO.md §1b(社長指示2026-10-05): 英雄を昇天させた時だけ手に入る。
  'hero':         { name: '英雄',           desc: '体力が半分以上の間、移動速度とダメージが30%上がる。半分を切ると、近接が当たるたびに半分まで体力が戻っていく。代わりに受けるダメージはいつも30%増える。犬がいつもついてきて、近くの敵に噛みついて気を引く。倒れてもしばらくすれば戻る。', rarity: 'super' },
  'overclock':    { name: 'オーバークロック', desc: 'サブウェポンが発動した時、20%の確率でクールダウンがすぐ終わる(Lvで25%/30%)。', rarity: 'super' },
  'guardian-spirit': { name: '守護霊',       desc: 'ボス戦が始まると、過去の自分のプレイを再現する守護霊が加勢する。ボスの体力が1.6倍、獲得ゴールドが0.5倍になる。', rarity: 'super' },
  // 社長決定v0.25.3163: 3つとも「誰の守護霊か」が違うだけなので、**守護霊(◯◯)の形で揃える**。
  // 括弧の中は**別の軸**を指す: 有志=手を貸してくれた誰か(意志) / 猛者=腕の立つ誰か(実力)。
  // 旧名「助っ人の霊」「討伐者の霊」は、作中に裏付けの無い「霊」がシステム語のまま表に出ていた。
  'ghost-helper':    { name: '守護霊(有志)', desc: 'ボス戦で、他のプレイヤーの守護霊をランダムに呼んで加勢させる。ボスの体力が1.6倍、獲得ゴールドが0.7倍になる。', rarity: 'normal' },
  'ghost-slayer':    { name: '守護霊(猛者)', desc: 'ボス戦で、評点が上位20%のプレイヤーの守護霊からランダムに呼んで加勢させる。ボスの体力が1.6倍、獲得ゴールドが0.5倍になる。', rarity: 'normal' },
  // SKILL_BUILD_REDESIGN.md §4(社長承認v0.25.3192・確定): ボスクリ×5→5.5+全クリ倍率/停止・遠距離
  // 実効+100%×2軸=ボス直撃の最上位として超レアへ昇格。
  'crit-up':      { name: 'クリティカルダメージ上昇', desc: 'クリティカルのダメージ倍率が上がる(ボスにも効く)。', rarity: 'super' },
  'sniper':       { name: 'スナイパー',     desc: '動いていない敵や、遠くにいる敵ほど、銃のダメージが増える。', rarity: 'super' },
  // レア
  'knight':       { name: 'ナイト',         desc: '受けるダメージが20%減り、盾と召喚した仲間の最大体力が50%増える。', rarity: 'rare' },
  'exploder':     { name: 'エクスプローダー', desc: 'すべての爆発の範囲とダメージが20%増える。', rarity: 'rare' },
  // v0.25.3306(社長指示): 発動を確率制へ(Lv1:30%/Lv2:40%/Lv3:50%)。
  'bomber':       { name: 'ボマー',         desc: '手榴弾などの爆発物が爆発した時、一定確率でミニ手榴弾をまき散らす(Lvで確率が上がる)。', rarity: 'rare' },
  'fire-shooter': { name: 'ファイアシューター', desc: '銃を撃つと一定確率で爆発弾になる。連続では起きない。', rarity: 'rare' },
  'bomb-counter': { name: 'ボムカウンター', desc: 'カウンターで打ち返した弾が爆発する。カウンターが決まった瞬間は、自分の周りでも大爆発が起きる。', rarity: 'rare' },
  'combo-master': { name: 'コンボマスター', desc: 'コンボが途切れるまでの猶予が延び、コンボ中はすべての攻撃のダメージが増える。', rarity: 'rare' },
  'knife-master': { name: 'ナイフマスター', desc: '近接を当て続けるほど近接ダメージが増え、近接のクリティカルも出やすくなる。代わりにコンボが途切れやすくなる。', rarity: 'rare' },
  'rescue-signal':{ name: '救難信号',       desc: '近接が当たると、一定確率で別のロールの味方が飛んできて、通常の近接と同じダメージを必ず当てる。', rarity: 'rare' },
  // 通常
  // SKILL_BUILD_REDESIGN.md §4: ボス中立の4チャネル系=積ませて派手にする側としてノーマルへ降格。
  // 旧仕様の重み付けタグ(§4表の(flashy)表記どおり3種のみ対象)は§22裁定で定数ごと削除済み(重み用途廃止)。
  // v0.25.3300(社長指示): 貫通全般=1体貫通ごとにダメージ-20%。覚醒(Lv3)は減衰なし=100%のまま貫く。
  'sharpshooter': { name: 'シャープシューター', desc: '銃弾が敵を貫通する(Lvで数が増える)。貫通するたびにダメージが20%下がる(覚醒では下がらない)。', rarity: 'normal' },
  'ricochet':     { name: '跳弾',           desc: '当たった弾が、20%の確率で近くの別の敵へ跳ね返る(跳ねた弾のダメージは0.5倍)。', rarity: 'normal' },
  // v0.25.3297/3300: 巻き込みKBは発生源の勢いを継承(倍率表は廃止)・覚醒(Lv3)で2連鎖。
  'punisher':     { name: 'パニッシャー',   desc: '吹き飛んでいる敵が別の敵にぶつかると、巻き込まれた敵も同じ勢いで飛び、近接ダメージを受ける。覚醒で2連鎖する。', rarity: 'normal' },
  // §4: 条件付き小強化としてノーマルへ降格(旧flashyタグ無し)。
  // v0.25.3300(社長指示): 全Lvで「切替先の弾倉0でも1発装填」を追加(覚醒Lv3は2発)。
  'benkei':       { name: '弁慶',           desc: '武器を切り替えると、しばらくクリティカル率が上がる。切替先の弾倉が空でも1発入る。', rarity: 'normal' },
  'reflex':       { name: '反射神経',       desc: '攻撃を受けると、自分の周りで反撃の爆発が起きる。連続では起きない。', rarity: 'normal' },
  'gold-rush':    { name: 'ゴールドラッシュ', desc: 'ゴールドの獲得量が20%増える(Lvで35%/50%)。リザルト・宿敵討伐・クエスト報酬が対象。', rarity: 'normal' },
  'time-keeper':  { name: 'タイムキーパー', desc: 'サブウェポンのクールダウンが短くなる(Lvで10%/20%/30%)。', rarity: 'normal' },
  'ghost-shooter':{ name: 'ゴーストシューター', desc: '一定確率で弾倉の弾が減らない(Lvで10%/20%/30%)。', rarity: 'normal' },
  'dog-run':      { name: 'ドッグラン',     desc: '犬が拾い物を取りに行く間隔が短くなる。Lv3ではどれだけ遠くの物にも取りに行く(犬装備時)。', rarity: 'normal' },
  'counter-master':{ name: 'カウンターマスター', desc: 'カウンターが決まると、近接・サブウェポン・リロードの待ち時間が縮み、周りの敵を吹き飛ばす。格闘では、受けた直後に雑魚へは土竜、ボスへは気功の2連発で反撃する。', rarity: 'normal' },
  'slasher':      { name: 'スラッシャー',   desc: '近接の一撃が当たるたびに、追い打ちが自動で入る(Lvで最大2〜4連)。追い打ちごとにダメージが3分の2になり、最後の一撃で敵を吹き飛ばす。', rarity: 'normal' },
  // v0.25.3297(社長指示): big-bullet(弾サイズ拡大)を統合。ダメージと弾サイズが同時に伸びる。
  'attack-shooter':{ name: 'アタックシューター', desc: '銃ダメージが10%増える(Lvで20%/30%)。', rarity: 'normal' },
  'runner':       { name: 'ランナー',       desc: '移動速度が10%上がり、走り続けた時に速くなるのも早い(Lvで15%/20%)。リロード中はさらに10%上がる。', rarity: 'normal' },
  // v0.25.3300(社長指示): 仕様変更=半透明中は攻撃できない(覚醒Lv3で解除)。
  'seeker':       { name: 'シーカー',       desc: '攻撃を受けた時、一定確率で3秒間半透明になり、敵から狙われなくなる。半透明の間は攻撃できず、発動後10秒は再発動しない。', rarity: 'normal' },
  'scrap-builder':{ name: 'スクラップビルダー', desc: '出撃開始時の初期スクラップ+50(Lvで+100/+150)。スクラップ取得量+10%(Lvで+20%/+30%)。', rarity: 'normal' },
  // v0.25.3300(社長指示): 仕様変更=拡大対象は弾薬+コイン。覚醒(Lv3)でアイテム・経験値も。
  'magnet':       { name: 'マグネット',     desc: '近くの経験値が足元に引き寄せられる(Lvでコインと弾も、覚醒でアイテムも。範囲も広がる)。', rarity: 'normal' },
  'last-magazine':{ name: 'ラストマガジン', desc: '弾倉の最後の1発のダメージが2倍になる(Lvで2.5倍/3倍)。ショットガンは最後の1発の全ペレットが対象。', rarity: 'normal' },
  'warm-up':      { name: 'ウォームアップ', desc: '出撃から60秒間、移動速度+10%・リロード時間-20%・クリティカル率+20%。', rarity: 'normal' },
  // THEONE_ROUND2 §4(B12): 見せる名は社長の言葉どおり「スーパーアーマー」(作品の口調の名へ変えるなら name の1行だけ)。
  'super-armor':  { name: 'スーパーアーマー', desc: '小さなダメージでは吹き飛ばず、動きも銃も止まらない。大きな一撃には吹き飛ぶ。', rarity: 'normal' },
  // PACING_PUZZLE.md §6.24 M48: 警察署アリーナ討伐報酬(3種から毎回ランダムで1つ)。
  'poi-bombing':  { name: '爆撃',   desc: '3秒に1度、近くの敵にグレネードランチャーを自動で撃つ。', rarity: 'super' },
  'poi-guard':    { name: '防衛',   desc: 'プレイヤーの周りをブーメランが回り続け、触れた敵にダメージを与え、敵の弾も消す。', rarity: 'super' },
  'poi-thrall':   { name: '使役',   desc: '倒した通常の敵の20%を仲間にする(ボスは対象外)。最大1体で、倒されるまでついてくる。', rarity: 'super' },
  // SKILL_BUILD_REDESIGN.md §14(社長承認2026-08-13「全て採用」)・新スキル9種。B3=台帳掲載のみ
  // (先行掲載)。RUN_DRAFT_EXCLUDED_SKILLS/GACHA_EXCLUDED_SKILLSで完全に眠らせている(効果配線はB7)。
  'big-bullet':      { name: 'ビッグバレット',       desc: '弾のサイズを拡大(見た目と当たり判定を同時に拡大。貫通数・跳弾回数・壁衝突は変化しない)。', rarity: 'normal' },
  // ice-shot: v0.25.3280裁定(ボスも対象・効果半分)。v0.25.3301: キル時氷片は覚醒(Lv3)効果へ移動。
  'ice-shot':        { name: 'アイスショット',       desc: '弾が当たった敵の動きが遅くなる(ボスには効果が半分)。', rarity: 'normal' },
  'vampire':         { name: '吸血',                 desc: '敵を倒すと、必ず体力が回復する。', rarity: 'normal' },
  'incendiary-round':{ name: '延焼弾',               desc: '弾が当たった敵を燃やし、継続ダメージを与える(Lvで炎が地面にも残る)。', rarity: 'rare' },
  // v0.25.3281(社長指示): 「衝撃波」は新要素になるので既存の**爆発**に統一(名称・説明・絵・判定とも)。
  // v0.25.3300(社長指示): 名称変更「処刑の爆発」→「処刑」。
  'execution-shock': { name: '処刑',                 desc: '近接フィニッシュで敵を倒した位置で爆発が起き、周りの敵にダメージを与えて吹き飛ばす。爆心に近い敵ほど遠くへ飛ぶ(ダメージは近接の表示ダメージが基準)。', rarity: 'rare' },
  'gravity-shot':    { name: 'グラビティショット',   desc: '銃が当たると、その場所に周りの敵を引き寄せる渦ができる(連続では起きない)。ボスは引き寄せられず、渦の中で動きが遅くなる。', rarity: 'rare' },
  'echo-shot':       { name: 'エコーショット',       desc: 'クリティカルが出た時、一定確率で同じ弾がもう1発追加で飛ぶ。', rarity: 'super' },
  'barrage-king':    { name: '弾幕の王',             desc: 'カウンターで打ち返した弾のダメージと、体勢を崩す力が上がり、敵を1体貫通する。', rarity: 'super' },
  'blood-treads':    { name: '血の履帯',             desc: '移動した跡に棘が残り、触れた敵に継続ダメージを与える。', rarity: 'super' },
};

// レベル別の説明。共通説明(base)は必ず残し、現在のLvの具体値(lv[])を併記する
// (いきなりLv2の数値だけ見せると意味が分からなくなるため)。lv が無いものはLv変化なし(Lv1固定)。
const SKILL_LEVEL_INFO: Partial<Record<SkillKey, { base: string; lv?: [string, string, string] }>> = {
  // 超レア
  'reaper':       { base: '近接フィニッシュを決めた時、攻撃範囲にいる敵をまとめて倒す。ボスは倒れず、5倍のダメージを受ける。' },
  'shukuchi':     { base: '近接で敵を倒すと、しばらくの間は振るたびに射程内の最寄りの敵へ瞬間移動して斬る(移動直後は少しの間無敵)。斬って倒せば続き(続けられる回数はLvで増える)、2発目から一撃ごとにダメージ+20%。', lv: ['射程400・倒してから2.0秒以内', '射程500・倒してから2.0秒以内', '射程600・倒してから2.5秒以内'] },
  'berserker':    { base: '体力が減っているほど、すべての攻撃のダメージが増える。代わりに受けるダメージが20%増える。', lv: ['増え方×1.0', '増え方×1.25', '増え方×1.5。覚醒で体力40%以下の間、銃の連射が10%速くなる'] },
  'skater':       { base: '画面(PCは左クリック)をすばやく2回押し、2回目を押し続けるとスケボーに乗り、移動速度が3倍になる。離すと降り、1秒以上乗っていれば前へスケボーを投げる。', lv: ['慣性 強', '慣性 中', '慣性 弱(最も扱いやすい)。覚醒で、降りて投げたスケボーが大爆発する'] },
  'overclock':    { base: 'サブウェポンが発動した時、一定確率でクールダウンがすぐ終わる。', lv: ['発動20%', '25%', '30%。覚醒でクールダウンがすぐ終わった時、銃も即座に装填される'] },
  // BOT_AND_GHOST.md G3: Lv変化なし(Lv1固定。ガチャ重複によるLvアップ経路が無い)。数値は書かない(バランス調整で嘘にならないように)。
  'guardian-spirit': { base: 'ボス戦で、過去の自分のプレイを再現する守護霊が加勢する。ボスの体力が1.6倍、獲得ゴールドが0.5倍になる。' },
  'ghost-helper':    { base: '他のプレイヤーの守護霊をランダムに呼んで加勢させる。ボスの体力が1.6倍、獲得ゴールドが0.7倍になる。' },
  'ghost-slayer':    { base: '評点が上位20%のプレイヤーの守護霊からランダムに呼んで加勢させる。ボスの体力が1.6倍、獲得ゴールドが0.5倍になる。' },
  // レア(§4でsharpshooter/ricochet/punisher/benkei/reflexはノーマルへ降格済み。値は無改変)
  'crit-up':      { base: 'クリティカルのダメージ倍率が上がる(ボスにも効く)。', lv: ['通常×2.0・ボス×5.5', '通常×2.25・ボス×5.75', '通常×2.5・ボス×6.0。覚醒でクリティカルが体勢(紫ゲージ)も削る'] },
  'knight':       { base: '受けるダメージが減り、盾と召喚した仲間の最大体力が増える。', lv: ['被ダメージ-20%・盾と召喚した仲間のHP+50%', '被ダメージ-30%・HP+75%', '被ダメージ-40%・HP+100%。覚醒で一定確率で攻撃を無効化する'] },
  'exploder':     { base: 'すべての爆発の範囲とダメージが増える。', lv: ['+20%', '+35%', '+50%。覚醒で爆発のノックバック距離が1.5倍になる'] },
  // v0.25.3300: 貫通は1体ごとにダメージ-20%(全貫通共通)。覚醒=減衰なし。
  'sharpshooter': { base: '銃弾が敵を貫通するようになる。貫通するたびにダメージが20%下がる。', lv: ['貫通+1', '貫通+2', '貫通+3。覚醒で貫通してもダメージが下がらない'] },
  'sniper':       { base: '動いていない敵や、遠くにいる敵ほど、銃のダメージが増える。', lv: ['止まった敵に最大+50%・遠い敵に最大+50%', '止まった敵に最大+75%・遠い敵に最大+75%', '止まった敵に最大+100%・遠い敵に最大+100%。覚醒で、遠さのボーナスが7割の距離で最大になる'] },
  'ricochet':     { base: '当たった弾が、一定確率で近くの別の敵へ跳ね返る。', lv: ['20%・跳ねた弾のダメージ×0.5', '30%・×0.6', '40%・×0.7。覚醒で跳ねた弾がもう一度跳ねることがある'] },
  'bomber':       { base: '手榴弾などの爆発物が爆発した時、一定確率でミニ手榴弾をまき散らす。', lv: ['発動30%・ミニ3個', '発動40%', '発動50%。覚醒でミニ4個'] },
  'fire-shooter': { base: '銃を撃つと一定確率で爆発弾になる。連続では起きない。', lv: ['20%', '25%', '30%。覚醒で爆発の範囲が1.8倍になる'] },
  'bomb-counter': { base: 'カウンターで打ち返した弾が爆発する。カウンターが決まった瞬間は、自分の周りでも大爆発が起きる。', lv: ['ダメージ×1.0・範囲×1.0', 'ダメージ×1.25・範囲×1.15', 'ダメージ×1.5・範囲×1.3。覚醒で爆発が敵を強く吹き飛ばし、飛んだ敵が他の敵を巻き込む'] },
  'punisher':     { base: '吹き飛んでいる敵が別の敵にぶつかると、巻き込まれた敵も同じ勢いで飛び、近接ダメージを受ける。', lv: ['近接ダメージの50%', '70%', '90%。覚醒で2連鎖する'] },
  'combo-master': { base: 'コンボが途切れるまでの猶予が延び、コンボ中はすべての攻撃のダメージが増える。', lv: ['コンボ1回ごとに+2%(最大+50%)・猶予+1.0秒', '1回ごとに+3%(最大+60%)・猶予+1.5秒', '1回ごとに+4%(最大+70%)・猶予+2.0秒。覚醒でコンボが途切れても20秒間は攻撃力が維持される'] },
  'knife-master': { base: '近接を当て続けるほど近接ダメージが増え、近接のクリティカルも出やすくなる。ただしコンボが途切れやすくなる。', lv: ['1ヒットごとに+2%(最大+40%)・近接クリティカル率+10%', '1ヒットごとに+2%(最大+50%)・クリティカル率+15%', '1ヒットごとに+4%(最大+60%)・クリティカル率+20%。覚醒で近接の範囲が常に広がる(ハンティングと同じ広さ)'] },
  'benkei':       { base: '武器を切り替えると、しばらくクリティカル率が上がる。切替先の弾倉が空でも1発入る。', lv: ['+5%・10秒間', '+10%・12秒間', '+15%・15秒間。覚醒で弾倉が空の時は2発入る'] },
  'reflex':       { base: '攻撃を受けると、自分の周りで反撃の爆発が起きて敵を吹き飛ばす。連続では起きない。', lv: ['ダメージ60・半径92・間隔1.0秒', 'ダメージ80・半径104・間隔0.8秒', 'ダメージ100・半径116・間隔0.6秒'] },
  'rescue-signal':{ base: '近接が当たると、一定確率で別のロールの味方が飛んできて、通常の近接と同じダメージを必ず当てる。', lv: ['発動10%', '発動15%', '発動20%。覚醒で味方が着弾するたびに、一定確率でもう1人続けて現れる'] },
  // 通常
  'gold-rush':    { base: 'ゴールドの獲得量が増える(リザルト・宿敵討伐・クエスト報酬が対象。装備した出撃で有効)。', lv: ['+20%', '+35%', '+50%。覚醒でスクラップの取得量も+50%'] },
  'time-keeper':  { base: 'サブウェポンのクールダウンが短くなる。', lv: ['-10%', '-20%', '-30%。覚醒で近接(カウンター)のクールダウンも-10%'] },
  'ghost-shooter':{ base: '一定確率で弾倉の弾が減らない。', lv: ['10%', '20%', '30%。覚醒では弾倉の代わりに予備弾が減る(リロードが減る)'] },
  'dog-run':      { base: '犬が拾い物を取りに行く間隔が短くなる(犬装備時)。', lv: ['間隔が半分', '間隔がとても短い', '間隔がとても短い。どれだけ遠くの物にも取りに行く'] },
  'counter-master':{ base: 'カウンターが決まると、近接・サブウェポン・リロードの待ち時間が縮み、周りの敵を吹き飛ばす。格闘では、受けた直後に雑魚へは土竜、ボスへは気功の2連発で反撃する。', lv: ['残りの待ち時間を40%短縮・ノックバック×2', '70%短縮・×2.5', '待ち時間がすぐ明ける・×3。覚醒でカウンター成立後の3秒間、全攻撃力+30%'] },
  'slasher':      { base: '近接の一撃が当たるたびに、追い打ちが自動で入る。ナイフ・格闘・鞭は各段に、刀は一閃と燕返しに。追い打ちごとにダメージが3分の2になり、最後の一撃で敵を吹き飛ばす。', lv: ['最大2連', '最大3連', '最大4連(最後の一撃は吹き飛びが大きい)'] },
  'attack-shooter':{ base: '銃ダメージが上昇する。', lv: ['+10%', '+20%', '+30%。覚醒で弾が近接と同じ強さで敵を吹き飛ばす'] },
  'runner':       { base: '移動速度が上がり、走り続けた時の加速が早くなる。リロード中はさらに+10%。', lv: ['+10%・加速が早い', '+15%・加速がもっと早い', '+20%・加速が最も早い。覚醒で、加速している間は受けるダメージが20%減る'] },
  'seeker':       { base: '攻撃を受けた時、一定確率で3秒間半透明になり、敵から狙われなくなる(半透明の間は攻撃できない。発動後10秒は再発動しない)。', lv: ['発動30%', '発動40%', '発動50%。覚醒で半透明の間も攻撃できる'] },
  'scrap-builder':{ base: '出撃開始時の初期スクラップが増え、スクラップ取得量も増加。', lv: ['初期+50・取得+10%', '初期+100・取得+20%', '初期+150・取得+30%'] },
  'magnet':       { base: '近くの落ち物が足元へ引き寄せられる。', lv: ['経験値が引き寄せられる', 'コインと弾薬も引き寄せられ、範囲が広がる', '覚醒で回復や爆弾などのアイテムも引き寄せられ、範囲がさらに広がる'] },
  'last-magazine':{ base: '弾倉の最後の1発のダメージが増える(ショットガンは最後の1発の全ペレット)。', lv: ['×2.0', '×2.5', '×3.0。覚醒でその1発に延焼が付く'] },
  'warm-up':      { base: '出撃から60秒間、移動速度+10%・リロード時間-20%・クリティカル率+20%。' },
  'super-armor':  { base: '小さなダメージでは吹き飛ばず、動きが止まらない。', lv: ['ダメージ8まで', '16まで', '24まで。近接を振っている間は吹き飛ばない'] },
  // PACING_PUZZLE.md §6.24 M48: 警察署アリーナ報酬(いずれもLv変化なし=Lv1固定)。
  'poi-bombing':  { base: '3秒に1度、近くの敵にグレネードランチャーを自動で撃つ。' },
  'poi-guard':    { base: 'プレイヤーの周りをブーメランが回り続け、触れた敵にダメージを与え、敵の弾も消す。' },
  'poi-thrall':   { base: '倒した通常の敵の20%を仲間にする(ボスは対象外)。最大1体で、倒されるまでついてくる。' },
  // SKILL_BUILD_REDESIGN.md §14/§16-5(叩き台の数値)。§28(B7)で効果配線+スターター入り済み。
  'big-bullet':      { base: '弾のサイズを拡大(見た目と当たり判定を同時に拡大。貫通数・跳弾回数・壁衝突は変化しない)。', lv: ['×1.3', '×1.5', '×1.7'] },
  // ice-shot: v0.25.3280裁定(40/50/60%×2/2.5/3秒・ボスは効果半分)。v0.25.3301: キル時氷片=覚醒効果へ。
  'ice-shot':        { base: '弾が当たった敵の動きが遅くなる(ボスには効果が半分)。', lv: ['鈍足40%・2秒', '鈍足50%・2.5秒', '鈍足60%・3秒。覚醒で敵を倒した時、氷のかけら3個が飛ぶ(ダメージは0.3倍)'] },
  // v0.25.3705: Lv別説明が旧仕様(確率発動)のままだった(v0.25.3603裁定=キルで確定100%。一覧側783行は直っていた)。
  'vampire':         { base: '敵を倒すと、必ず体力が回復する。', lv: ['HP+3', 'HP+4', 'HP+5。覚醒で近接が当たった時も、最大体力の2%回復する'] },
  'incendiary-round':{ base: '弾が当たった敵を燃やし、継続ダメージを与える。', lv: ['3秒間・毎秒4ダメージ', '3秒間・毎秒4ダメージ・着弾地点に小さな炎の床', '4秒間・毎秒8ダメージ・大きな炎の床。覚醒で燃えている敵が他の敵に触れると炎が移る'] },
  'execution-shock': { base: '近接フィニッシュで敵を倒した位置で爆発が起き、周りの敵にダメージを与えて吹き飛ばす。爆心に近い敵ほど遠くへ飛ぶ(ダメージは近接の表示ダメージが基準)。', lv: ['半径120・近接ダメージの30%', '半径150・40%', '半径180・50%。覚醒で巻き込んだ敵を強く吹き飛ばす'] },
  'gravity-shot':    { base: '銃が当たると、その場所に周りの敵を引き寄せる渦ができる(連続では起きない)。ボスは引き寄せられず、渦の中で動きが遅くなる。', lv: ['半径100', '半径120', '半径140。覚醒で渦が2倍の長さ続く'] },
  'echo-shot':       { base: 'クリティカルが出た時、一定確率で同じ弾がもう1発追加で飛ぶ。', lv: ['複製50%', '複製75%', '複製100%。覚醒で複製した弾が敵を燃やす'] },
  'barrage-king':    { base: 'カウンターで打ち返した弾のダメージと、体勢を崩す力が上がり、敵を1体貫通する。', lv: ['×1.5', '×1.75', '×2.0。覚醒で何体でも貫通する'] },
  'blood-treads':    { base: '移動した跡に棘が残り、触れた敵に継続ダメージを与える。', lv: ['棘は2秒残る・毎秒8ダメージ', '3秒残る・毎秒12ダメージ', '4秒残る・毎秒16ダメージ。覚醒で触れた敵の動きも遅くなる'] },
};
// 現在Lvに即した説明。共通説明＋「Lv○：具体値」を併記。Lv変化なしは共通説明のみ。
export const skillDescForLevel = (key: SkillKey, level: number): string => {
  const info = SKILL_LEVEL_INFO[key];
  if (!info) return SKILLS[key].desc; // フォールバック(未登録)
  if (!info.lv) return info.base;     // Lv1固定など段階変化なし
  const lv = Math.max(1, Math.min(info.lv.length, Math.floor(level || 1)));
  // 効果説明は「。」で終える(用語・表記の統一 2026-11-25)。Lv の併記は文の中に入れ、句点は最後に1つだけ。
  return `${info.base.replace(/。$/, '')}（Lv${lv}：${info.lv[lv - 1]}）。`;
};
export const MAX_EQUIPPED_SKILLS = 2;
// ガチャのレア度抽選: 基本 normal70 / rare25 / super5。super が出ない pull ごとに
// normal −5 / rare +4 / super +1 を蓄積(ソフト天井)。normal が 0 になる14pullで打ち止め
// (super19 / rare81 / normal0)。super が出たら基本へリセット。ハード天井(確定枠)なし。
export const GACHA_PITY_MAX = 14; // normal が 0 になる pull 数(= super 19% で打ち止め)
// 「直近 super からの pull 数」pity からレア度重みを算出(純粋関数)。
export const rarityWeightsForPity = (pity: number): Record<SkillRarity, number> => {
  const c = Math.max(0, Math.min(GACHA_PITY_MAX, Math.floor(pity)));
  return { normal: 70 - 5 * c, rare: 25 + 4 * c, super: 5 + c };
};
export const skillsByRarity = (r: SkillRarity): SkillKey[] => SKILL_KEYS.filter(k => SKILLS[k].rarity === r);
// ガチャ1回の価格(**階段式**)/ 重複時のレア度別返金額。
//
// **階段式・天井50g**(社長裁定v0.25.2344「ヴァンサバみたいに階段」→「天井50にしよう」)。
// 「最初は安く、引くほど高くなり、ある所で頭打ち」。旧・定額100g の狙いを階段で作り直したもの:
//  ① **初回を飽きさせない**: 初戦の稼ぎ(実測 約20g)でいきなり2回引ける。定額100gだと
//     5ラン目でやっと1回=序盤に手応えが無かった。
//  ② **上手いランは複数回引ける**: 天井50なら「良いラン(実測 獲得123g+換金14g ≒ 137g)= 2回」
//     「普通のラン(60g)= 1回」。本気の1ランが重いので、上手さがそのまま引ける回数になる。
//     (天井150では本気の1ランで1回も引けず、天井70では上手くても1回のまま=どちらも却下)
// 参考(N=1200シミュレート・返金込みの中央値): 全31種**所持**まで 3,675g / 全種**MAX**まで 12,205g。
// 同じ収入モデルで 全種所持42ラン / 全種MAX107ラン。
//
// ※v0.25.4786 で返金は「払った額×割合(2割/6割/全額)」に変わった(gachaRefundFor)。天井50では下と同じ 10/30/50。以下は当時の記録。
// 返金(10/30/50)は**固定額のまま据え置き**。天井50では超レアの被り返金50gが「ちょうど1回ぶん」に
// なるが、**これは意図的**(社長裁定v0.25.2345)。10g固定へ下げる案を検討した上で却下している:
//   却下の理由 = **超レアが嬉しくなくなる**。破裂演出まで出して被りが+10gでは拍子抜けする。
//   返金がレア度なりに大きいこと自体が、この表の存在理由。
// 判断に使った実測(N=1500シミュレート)。**返金は「たまの慰め」ではなく後半の経済そのもの**なので、
// ここを動かすとコンプ距離が大きく動く。変えるなら必ずセットで見積もり直すこと:
//   - 長期では**88%のpullで返金が出る**(全種MAXまで582回中511回)。累計返金=総支出の**40.5%**。
//   - 全種MAXまで: 10/30/50=**107ラン** / 10/20/30=124ラン / 10固定=143ラン / 返金なし=171ラン。
//   - 序盤への影響はほぼ無い(最初の30回は 新規取得19.4 / 昇格1.9 / 返金8.7 で、返金が出る前に
//     新しいスキルが出続ける)。返金表は**中盤以降だけを動かすつまみ**。
export interface GachaPriceStep {
  /** 累計pull数がこの値**未満**の間はこの段の価格。 */
  until: number;
  price: number;
}
/** 価格の段(浅い順)。最後の段を超えたら天井 GACHA_PULL_COST_CAP でずっと固定。 */
export const GACHA_PRICE_STEPS: readonly GachaPriceStep[] = [
  { until: 5, price: 10 },   // 1〜5回目
  { until: 15, price: 20 },  // 6〜15回目
  { until: 30, price: 35 },  // 16〜30回目
];
/** 天井(31回目以降はずっとこの価格)。 */
export const GACHA_PULL_COST_CAP = 50;

/** 累計 totalPulls 回引いた人が「次の1回」に払う額。 */
export const gachaPullCost = (totalPulls: number): number => {
  const n = Number.isFinite(totalPulls) ? Math.max(0, Math.floor(totalPulls)) : 0;
  for (const s of GACHA_PRICE_STEPS) if (n < s.until) return s.price;
  return GACHA_PULL_COST_CAP;
};

/**
 * 累計 totalPulls 回引いた人が「次の count 回」に払う**合計額**。
 * 10連は段をまたぐので `単価×10` では嘘になる。表示も判定も必ずこの関数を通すこと。
 */
export const gachaPullCostFor = (totalPulls: number, count: number): number => {
  const c = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  let sum = 0;
  for (let i = 0; i < c; i++) sum += gachaPullCost(totalPulls + i);
  return sum;
};

/** 退役スキルの補償額の表(retiredSkillsRefundTotal)。ガチャの被り返金は v0.25.4786 から下の割合制(この表は使わない)。 */
export const GACHA_REFUND_BY_RARITY: Record<SkillRarity, number> = { normal: 10, rare: 30, super: 50 };
/**
 * ガチャの被り返金=**その回に払った額**×レア度の割合(社長「はい」2026-10-02・v0.25.4786)。
 * 旧: 固定 10/30/50 → 序盤(10g/20g/35g の段)はレア・超レアの被りで払った額より多く戻り、引くほどゴールドが増えた(社長報告「返金されると、むしろ増える」)。
 * 割合にすると **返金 ≤ 払った額**(超レア=全額=「1回ぶんがタダ」)。天井50では 10/30/50 で旧と同じ=後半の経済(コンプ距離の見積もり)は動かない。
 */
export const GACHA_REFUND_RATE_BY_RARITY: Record<SkillRarity, number> = { normal: 0.2, rare: 0.6, super: 1 };
/** 払った額 price の回の、レア度 rarity の被り返金(払った額を超えない)。 */
export const gachaRefundFor = (rarity: SkillRarity, price: number): number => {
  const p = Number.isFinite(price) ? Math.max(0, price) : 0;
  return Math.min(p, Math.round(p * GACHA_REFUND_RATE_BY_RARITY[rarity]));
};
// レア度ごとの表示ラベルと色(装備UI/ガチャ結果で共用)。
export const RARITY_LABEL: Record<SkillRarity, string> = { normal: 'ノーマル', rare: 'レア', super: '超レア' };

// 社長指示v0.25.3298「装備してるスキルを左下にアイコンで表示」「選択時にもアイコンを合わせて表示。
// 画像は最後に確定してから差し替えを検討」: スキルごとの絵文字プレースホルダ台帳(1箇所)。
// 左下HUD(RunHud)とレベルアップ選択(UpgradeMenu)が同じ台帳を引く。画像素材が来たらここを
// 画像パスの台帳に差し替えるだけで両方に反映される。未定義キーは✨フォールバック。
export const SKILL_ICON: Partial<Record<SkillKey, string>> = {
  reaper: '💀', berserker: '😡', skater: '🛹', overclock: '⏩', shukuchi: '👣',
  'guardian-spirit': '👻', 'ghost-helper': '🤝', 'ghost-slayer': '🗡️',
  'crit-up': '⚡', sniper: '🔭', knight: '🛡️', exploder: '💥', bomber: '🧨',
  'fire-shooter': '🔥', 'bomb-counter': '💣', 'combo-master': '🔗', 'knife-master': '🔪',
  'rescue-signal': '📡', sharpshooter: '🎯', ricochet: '🔀', punisher: '👊',
  benkei: '🥋', reflex: '🌀', 'gold-rush': '💰', 'time-keeper': '⏱️',
  'ghost-shooter': '🔫', 'dog-run': '🐕', 'counter-master': '🥊', slasher: '💫',
  'attack-shooter': '🔫', runner: '👟', seeker: '🧭', 'scrap-builder': '🔩',
  magnet: '🧲', 'last-magazine': '🔚', 'warm-up': '🤸',
  'super-armor': '🗿',
  'poi-bombing': '🛩️', 'poi-guard': '🏰', 'poi-thrall': '⛓️',
  'big-bullet': '⚫', 'ice-shot': '❄️', vampire: '🩸', 'incendiary-round': '♨️',
  'execution-shock': '💢', 'gravity-shot': '🕳️', 'echo-shot': '🔁',
  'barrage-king': '👑', 'blood-treads': '🐾',
};
export const skillIcon = (key: SkillKey): string => SKILL_ICON[key] ?? '✨';

// PACING_PUZZLE.md §6.24 M48: 警察署アリーナの討伐報酬3種(社長裁定v0.25.2348「一旦この中から
// ランダムで1つ。増えてきたら選択式も検討」)。順序に意味はない(表示/抽選用の単なる列挙)。
export const POLICE_REWARD_SKILLS: SkillKey[] = ['poi-bombing', 'poi-guard', 'poi-thrall'];

// SKILL_BUILD_REDESIGN.md §14(社長承認2026-08-13)・新スキル9種のキー一覧。B3時点では
// 台帳掲載のみ(先行掲載)で、効果配線(B7)まではドラフト・ガチャの両方から完全に除外していた
// (§19-1点4「効果の無い当たりを引かせない」)。
// §28(B7発注文・社長裁定): 効果配線が完了したので**空にして目覚めさせる**。この定数は
// RUN_DRAFT_EXCLUDED_SKILLS/GACHA_EXCLUDED_SKILLSの両方へ ...NEW_SLEEPING_SKILLS でスプレッド
// されているだけなので、ここを空にするだけで両方から自動的に外れる(§28-2点3)。
// 型(定数)自体は将来また眠らせるスキルが出た時のために残す(RETIRED_SKILLSと対の仕組み)。
// 縮地(§32)は v0.25.4751 で眠らせ、効果の配線(v0.25.4753)で外した。
export const NEW_SLEEPING_SKILLS: SkillKey[] = [];

// SKILL_BUILD_REDESIGN.md §23-1裁定(2026-08-13): scrap-builder/warm-upは消費カードへ転生し、
// スキル台帳から退役。ドラフト(RUN_DRAFT_EXCLUDED_SKILLS)・ガチャ(GACHA_EXCLUDED_SKILLS)からは
// §19-1点5で既に除外済み=このバッチで新たに追加されるのは「所持者への一括返却」のみ(gameStore.ts)。
// 型(SkillKey)からは削除しない(Record<SkillKey,...>の全テーブルに波及する大工事のため。§23実装報告
// 参照)。台帳(SKILLS)には残すが、OBTAINABLE_SKILL_KEYSの分母からは外す(=図鑑上「解禁対象」ではない
// 扱いにする。効果コード自体もgameStore.ts側で削除済み=既存所持者にも二度と効果は発生しない)。
export const RETIRED_SKILLS: SkillKey[] = ['scrap-builder', 'warm-up', 'big-bullet']; // big-bullet=v0.25.3297でattack-shooterへ統合

// ★退役サブウェポン(社長裁定2026-08-20「(ダンスフロアは)消そう。曲も削除で」)。
// RETIRED_SKILLS と同じ作法: SubWeaponKey 型・台帳・死蔵コード(リズムエンジン一式)は残し、
// **入手経路を全て断つ**(開発施設の陳列リスト/装備メニュー/出撃時の商人在庫。ダンス練習パネルも撤去)。
// 陳列を購入済みの端末には gameStore の一回きりマイグレーションが累計額を返金する。
// 削除の理由: 音ズレ問題(曲/拍/入力の同期)が実機で解決しきらなかった(吸着v3685-87でも社長実機NG)。
export const RETIRED_SUB_WEAPONS: SubWeaponKey[] = ['shijin'];

/** 退役スキルの所持者へ返すコイン総額(ガチャの被り返金と同額=§23-2条件4「既存規則を流用」)。
 * 呼び出し側(gameStore.ts)が localStorage フラグで1回きりの適用を保証する(この関数自体は純粋・冪等)。 */
export const retiredSkillsRefundTotal = (owned: readonly SkillKey[]): number =>
  RETIRED_SKILLS
    .filter(k => owned.includes(k))
    .reduce((sum, k) => sum + GACHA_REFUND_BY_RARITY[SKILLS[k].rarity], 0);

// 装備画面の「解禁済み X/Y」表示(SkillGacha)の分母。NEW_SLEEPING_SKILLSは誰にも到達できない
// (§19-1点4)ため、SKILL_KEYS.length をそのまま分母にすると新9種ぶんだけ永久に埋まらないカウンターに
// なってしまう(B3で新規に踏む回帰)。RETIRED_SKILLS(§23)も同じ理由で分母から外す(誰も新たに
// 到達できない=退役済み)。到達可能な全種のみを分母にし、100%完了が引き続き成立するようにする
// (B7で効果配線され次第、自動的に分母へ含まれる)。
export const OBTAINABLE_SKILL_KEYS: SkillKey[] =
  SKILL_KEYS.filter(k => !NEW_SLEEPING_SKILLS.includes(k) && !RETIRED_SKILLS.includes(k));

// ガチャ(強化訓練)からは出さないスキル。死神(reaper)は「死神を倒すと習得」専用(社長指示)。
// 警察署アリーナ3種も同じ理由で除外(そこでしか手に入らないことが寄り道の存在理由・§6.24)。
// 守護霊(guardian-spirit)は最初から全員所持(下のDEFAULT_OWNED_SKILLS)なのでガチャに出す意味が無い。
// RETIRED_SKILLS(§23-1・旧scrap-builder/warm-up §19-1点5): ラン中ドラフトから既に除外済み(取得時点で
// 効果の柱が発火不能=RUN_DRAFT_EXCLUDED_SKILLS)だが、持ち込みが0になった今はガチャで引いても到達経路が
// 無い死に景品になるため、B3でガチャ排出からも除外している(§17-3検収の再確認の結論)。§23で消費カードへ
// 転生し完全退役。
// NEW_SLEEPING_SKILLS(§14の新9種)は台帳掲載のみで効果配線がB7まで無いため、ここでも除外して
// 完全に眠らせる。
export const GACHA_EXCLUDED_SKILLS: SkillKey[] = [
  'reaper', 'hero', 'guardian-spirit', 'ghost-helper', 'ghost-slayer', ...POLICE_REWARD_SKILLS,
  ...RETIRED_SKILLS,
  ...NEW_SLEEPING_SKILLS,
];

// SKILL_BUILD_REDESIGN.md §1-3/§20(B4・同行者枠の正式化): 守護霊系3種=同行者枠(runBuild/レア度枠の
// 外)。gameStore.companionSkill(単一選択・SkillKey|null)の妥当値チェックと、装備メニュー(同行者UI)の
// 候補列挙が共通で使う唯一の出どころ(ここ以外に同じ3種のリテラルを持つ場所を増やさない)。
export const COMPANION_SKILL_KEYS: readonly SkillKey[] = ['guardian-spirit', 'ghost-helper', 'ghost-slayer'];

// BOT_AND_GHOST.md G3(社長指示v0.25.2452「守護霊スキルは最初から解禁しとこうか」):
// 最初から所持済みのスキル。新規セーブ・既存セーブの両方で、ownedSkills 読み込み時に
// 無ければ追加するマイグレーション(ensureDefaultOwnedSkills)をgameStoreの初期化が通す。
// SKILL_BUILD_REDESIGN.md §12-3★2/§19-1点3(社長裁定「ヴァンサバみたいに、初期をもう少し
// ビルド増やせば?」): 守護霊系(同行者枠・枠外)に加えて、ノーマル5+レア4=9種を初期所持へ追加。
// ガチャ0回でも「9種から6枠を組む」実選択が毎ラン発生する(超レアは0=ガチャ専用のまま不変)。
// ガチャ除外には入れない(§16-9点2=ガチャで被った場合のLv上げ経路を残す)。
//
// §28(B7発注文・社長裁定「台帳だけになってるスキルは実装してスターターに入れて」・2026-08-13):
// 眠り9種(§14)の効果配線が完了したので、そのままスターターへ追加する。**超レア3種
// (echo-shot/barrage-king/blood-treads)が初期所持に入る=「初期所持は超レア0=ガチャの縦軸」
// (§12-3★2)の骨格はこの指示により撤回**(§28-1)。ガチャの価値=開始Lv+被りLv上げに一本化。
// 内訳: 旧9種(ノ5/レア4)+新9種(ノ3/レア3/超3)=**ノ8/レア7/超3=計18種**(§28-3受け入れ条件2)。
export const DEFAULT_OWNED_SKILLS: SkillKey[] = [
  'guardian-spirit', 'ghost-helper', 'ghost-slayer',
  'sharpshooter', 'ricochet', 'punisher', 'attack-shooter', 'slasher',
  // v0.25.3262 社長指摘「初期に爆発アップがいるが爆発物が少ない」: exploder(爆発+20%=爆発源が
  // 無いと空振り)→knife-master(無条件で機能・初期のslasher/カウンターと即噛む)へ差し替え。
  // 「攻撃が爆発に変わる系」はfire-shooter/bomb-counterが既に担っている。
  'fire-shooter', 'bomb-counter', 'knife-master', 'knight',
  // §28: 新9種(ノ: big-bullet/ice-shot/vampire / レア: incendiary-round/execution-shock/gravity-shot /
  // 超: echo-shot/barrage-king/blood-treads)。
  // big-bulletはv0.25.3297でattack-shooterへ統合(RETIRED)=スターターから除外(ノ7へ)。
  'ice-shot', 'vampire',
  'incendiary-round', 'execution-shock', 'gravity-shot',
  'echo-shot', 'barrage-king', 'blood-treads',
];
/** ownedSkills に既定所持スキルが欠けていれば末尾へ補って返す(純関数。欠けが無ければそのまま)。 */
export const ensureDefaultOwnedSkills = (owned: SkillKey[]): SkillKey[] => {
  const missing = DEFAULT_OWNED_SKILLS.filter(k => !owned.includes(k));
  return missing.length ? [...owned, ...missing] : owned;
};
// pity からレア度を抽選し SkillKey を返す(枠内均等。純粋関数)。pity は呼び出し側が管理。
export const rollGachaSkill = (pity = 0, rng: () => number = Math.random): SkillKey => {
  const weights = rarityWeightsForPity(pity);
  const total = weights.normal + weights.rare + weights.super;
  let r = rng() * total;
  let rarity: SkillRarity = 'normal';
  for (const tier of ['super', 'rare', 'normal'] as SkillRarity[]) {
    if (r < weights[tier]) { rarity = tier; break; }
    r -= weights[tier];
  }
  // 死神等はガチャ対象外。除外でその枠が空になったらレアへフォールバック(gachaPoolFor)。
  const safe = gachaPoolFor(rarity);
  return safe[Math.floor(rng() * safe.length)] ?? safe[0];
};
/** そのレア度でガチャが実際に引くスキルの並び(GACHA_EXCLUDED_SKILLS を除いた枠)。空なら空配列。 */
export const gachaPoolOf = (rarity: SkillRarity): SkillKey[] =>
  skillsByRarity(rarity).filter(k => !GACHA_EXCLUDED_SKILLS.includes(k));
/** rollGachaSkill が引く枠(除外で空になったレア度はレアの枠へフォールバック)。 */
export const gachaPoolFor = (rarity: SkillRarity): SkillKey[] => {
  const pool = gachaPoolOf(rarity);
  return pool.length ? pool : gachaPoolOf('rare');
};
/** 排出一覧の1レア度ぶん。percent=現在の率、basePercent=天井0回目(pity=0)の率。skills の各率は枠内均等。 */
export interface GachaRateRow {
  rarity: SkillRarity;
  percent: number;
  basePercent: number;
  skills: { key: SkillKey; percent: number }[];
}
/**
 * 排出一覧(ガチャ画面の表)。rollGachaSkill と同じ式から出す(手書きの数字を置かない)。
 * 枠が空のレア度は rollGachaSkill と同じくレアの枠へ合算する(その行は出さない)。
 */
export const gachaRateTable = (pity: number): GachaRateRow[] => {
  const cur = rarityWeightsForPity(pity);
  const base = rarityWeightsForPity(0);
  const sum = (w: Record<SkillRarity, number>) => (w.normal + w.rare + w.super) || 1;
  const tiers: SkillRarity[] = ['super', 'rare', 'normal'];
  const share = (w: Record<SkillRarity, number>, r: SkillRarity): number => {
    if (gachaPoolOf(r).length === 0) return 0;
    let v = w[r];
    if (r === 'rare') for (const t of tiers) if (t !== 'rare' && gachaPoolOf(t).length === 0) v += w[t];
    return (v / sum(w)) * 100;
  };
  return tiers
    .filter(r => gachaPoolOf(r).length > 0)
    .map(r => {
      const pool = gachaPoolOf(r);
      const percent = share(cur, r);
      return { rarity: r, percent, basePercent: share(base, r), skills: pool.map(key => ({ key, percent: percent / pool.length })) };
    });
};
// 現在の super 確率(%)と天井までの残り pull(可視化用)。
export const gachaSuperPercent = (pity: number): number => rarityWeightsForPity(pity).super;
export const gachaPityRemaining = (pity: number): number => Math.max(0, GACHA_PITY_MAX - Math.max(0, Math.floor(pity)));

// スキルの最大Lv。一部スキルはLv1固定(効果表でLv2/3が none のもの)。
// guardian-spirit=Lvの概念なし(ガチャ重複によるLvアップ経路が無い=G3)。
// v0.25.3305: bomberをLv1固定から外す(覚醒Lv3=ミニ4個が社長指示v0.25.3300で入ったため。
// Lv2は据え置き効果=昇格の道中としてのみ存在)。
export const SKILL_MAX_LEVEL: Partial<Record<SkillKey, number>> = { reaper: 1, 'warm-up': 1, 'guardian-spirit': 1, 'ghost-helper': 1, 'ghost-slayer': 1 }; // warm-up=全Lv同値(固定)のためLv1止まり(§6.8 M31)
export const skillMaxLevel = (key: SkillKey): number => SKILL_MAX_LEVEL[key] ?? 3;

// ── 開発用「すべて解放」(utils/unlockAll)の見え方。**保存(ownedSkills / ownedSkillLevels / purchasedSubLevels)は書き換えない。**
// オンの間だけ「持っている物」の判定が全部持っている形になる。書き込み側(ガチャ・購入・年表の実績)は保存の値をそのまま読むこと。
/** 「すべて解放」で持っている扱いにするスキル=手に入り得る全種(警察署の3種は出撃ごとの景品で所持に載らないので除く)。 */
export const UNLOCK_ALL_SKILL_KEYS: readonly SkillKey[] = OBTAINABLE_SKILL_KEYS.filter(k => !POLICE_REWARD_SKILLS.includes(k));
let shownSkillsMemo: { src: readonly SkillKey[]; out: SkillKey[] } | null = null;
/** 判定・表示に使う所持スキル。オフなら渡した配列そのもの(参照も同じ)。 */
export const shownOwnedSkills = (owned: readonly SkillKey[]): readonly SkillKey[] => {
  if (!isUnlockAllOn()) return owned;
  if (shownSkillsMemo && shownSkillsMemo.src === owned) return shownSkillsMemo.out;
  const out = [...withUnlockAll(owned, UNLOCK_ALL_SKILL_KEYS)];
  shownSkillsMemo = { src: owned, out };
  return out;
};
let shownLevelsMemo: { src: Partial<Record<SkillKey, number>>; out: Partial<Record<SkillKey, number>> } | null = null;
/** 判定・表示に使う所持Lv(=ラン中の上限)。オンの間は全種が最大Lv。オフなら渡したもの(参照も同じ)。毎フレームの購読から引かれても作り直さない。 */
export const shownOwnedSkillLevels = (levels: Partial<Record<SkillKey, number>>): Partial<Record<SkillKey, number>> => {
  if (!isUnlockAllOn()) return levels;
  if (shownLevelsMemo && shownLevelsMemo.src === levels) return shownLevelsMemo.out;
  const out: Partial<Record<SkillKey, number>> = { ...levels };
  for (const k of UNLOCK_ALL_SKILL_KEYS) out[k] = skillMaxLevel(k);
  shownLevelsMemo = { src: levels, out };
  return out;
};
/** サブウェポンの陳列Lv(開発施設で買ったLv=装備の条件・商人の上限)。オンの間は全部 Lv3(MAX)。 */
export const shownSubShelfLevel = (key: SubWeaponKey, purchased: Partial<Record<SubWeaponKey, number>>): number =>
  isUnlockAllOn() ? 3 : (purchased[key] ?? 0);
// Lv抽選: スキルごとの「被り回数(dupeCount)」とレア度で [Lv1,Lv2,Lv3] の重みを決める。
// 0回=初取得。被るほど高Lvが出やすくなる(社長確定表)。
export const levelWeightsFor = (rarity: SkillRarity, dupeCount: number): number[] => {
  const d = Math.max(0, Math.floor(dupeCount));
  if (rarity === 'super') {
    if (d === 0) return [70, 20, 10];
    if (d === 1) return [20, 60, 20];
    return [10, 30, 60];
  }
  // rare / normal は**同じ刻み**(社長裁定v0.25.2336「ノーマルは潰して」)。
  //
  // 旧: normal だけ d<=2 / d<=5 と刻みが倍で、[20,40,40] へ届くのに**被り6回**必要だった
  // (rare は3回・super は2回)。1スキルあたりの排出率は 超3.57% / レア3.18% / ノーマル3.20% と
  // ほぼ同じなので、**引ける速さではなく昇格の刻みだけ**がノーマルを遅らせていた。
  // 実測(4,000回シミュレート): 全31種MAXの「最後にLv3へ到達するスキル」が **ノーマル68%** に偏り、
  // 地味なノーマルほど最後まで残るという逆転が起きていた。
  // 刻みを rare と揃えると **レア56%/ノーマル44%**(=種類数15:13にほぼ比例)へ均衡し、
  // 全MAXまでの中央値も 474→424 pull に縮む。
  if (d === 0) return [80, 15, 5];
  if (d === 1) return [70, 20, 10];
  if (d === 2) return [50, 40, 10];
  return [20, 40, 40];
};
export const rollSkillLevel = (rarity: SkillRarity, dupeCount: number, maxLv: number, rng: () => number = Math.random): number => {
  const w = levelWeightsFor(rarity, dupeCount).slice(0, Math.max(1, maxLv));
  const total = w.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < w.length; i++) { if (r < w[i]) return i + 1; r -= w[i]; }
  return 1;
};
// 可視化: 次pullで現Lvより上が出る確率(=昇格確率, %)。dupeCount/レア度/現Lv/maxLv から算出。
export const gachaPromotePercent = (rarity: SkillRarity, curLv: number, dupeCount: number, maxLv: number): number => {
  if (curLv >= maxLv) return 0;
  const w = levelWeightsFor(rarity, dupeCount).slice(0, Math.max(1, maxLv));
  const total = w.reduce((a, b) => a + b, 0) || 1;
  // index i(0始まり)= Lv(i+1)。現Lv超え = index >= curLv。
  const above = w.slice(curLv).reduce((a, b) => a + b, 0);
  return Math.round((above / total) * 100);
};

// --- 資料室(変異体図鑑)のドラフト -------------------------------
// (旧「世界観」導入文 WORLD_INTRO は社長指示で削除=v0.25.1835。世界観はミッション文面・資料で語る。)
export interface BestiaryEntry {
  id: string;
  name: string;
  note: string;
}

export const BESTIARY: BestiaryEntry[] = [
  // 名前は死因・カットインの表記(gameStore ENEMY_DEATH_LABELS / bossCutin.ts)と同じ。note は現地の観察記録の口調で、
  // ゲームの仕組み(スキル・武器箱・カウンター・ダメージ・体力・報酬)と数値は書かない(社長指示2026-11-14)。
  { id: 'bat', name: 'ハロウィン', note: '鳥の頭骨のような仮面を被っている。仮面の下がどうなっているのか、確かめた者はまだいない。' },
  { id: 'skeleton', name: '患者', note: '四つん這いで動き回る。背中から点滴の支柱が突き出ていて、管を引きずる音で近くにいると分かる。' },
  { id: 'zombie', name: 'ビルダー', note: '背を丸めた大柄な個体。どの区域でもよく見かける。' },
  { id: 'plant', name: '車椅子', note: '座ったまま床に根を張っていて、その場から動かない。頭に咲いた花が閉じると、種を撃ち出してくる。' },
  { id: 'werewolf', name: '自転車', note: 'またがったまま車体と癒着している。それでも、ペダルを漕ぐ足は止まらない。' },
  { id: 'ghost', name: '妊婦', note: '大きな腹を抱えて歩く。長い裾の内側に卵をいくつも隠していて、通ったあとに産み落としていく。' },
  { id: 'screamer', name: '花婿', note: '礼服を着て、花束を握っている。これが叫ぶと、周りの変異体の動きが目に見えて荒くなる。' },
  { id: 'pumpkin', name: '蜘蛛', note: '膨れ上がった胴を、何本もの機械の脚で運んでいる。胴の表面には、顔のようなものが並んでいる。' },
  { id: 'driller', name: '削岩機', note: '片腕が削岩用のドリルになった作業員。こちらが詰め寄ると下がり、一定の間合いを保とうとする。' },
  { id: 'logger', name: '伐採人', note: '黄色い外套を着て、チェーンソーを提げている。姿が見えるより先に、エンジンの音が聞こえてくる。' },
  { id: 'hunter', name: '監視者', note: '棺を抱えた巨体。一度こちらを見つけると、どこまでも追ってくる。棺の中身は分かっていない。' },
  { id: 'reaper', name: '礼賛', note: '背負った横木に、白い人影をいくつも吊るしている。地面からわずかに浮いたまま近づいてくる。これに出くわしたのは、長く留まった部隊や、奥へ入り込みすぎた部隊が多い。' },
  { id: 'hangedman', name: '使者', note: '礼賛に吊るされている白い人影。鐘の音に気付いた時には、もう周りを囲まれていることが多い。これに捕まって助かった者はいない。' },
];
