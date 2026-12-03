// Central audio controls. BGM uses HTMLAudioElement so mobile browsers keep
// their normal media route; short SFX use Web Audio to avoid frame hitches.

import { leverGuardHurtMuted } from '../utils/leverGuardStamp';
import { assetUrl, withAssetVersion } from '../config/assetUrl';
import { loadProgressBegin, loadProgressDone } from '../utils/loadProgress';
import { wraithBgmMuteNext, isVolumeLockedDevice } from './wraithBgmMute';
import { canRouteElementNow, clampElementLevel } from './elementLevel';

const MUTED_KEY = 'zombie:audioMuted';
const LEGACY_BGM_MUTED_KEY = 'zombie:bgmMuted';
const BGM_VOLUME_KEY = 'zombie:bgmVolume';
const SFX_VOLUME_KEY = 'zombie:sfxVolume';
const DEFAULT_BGM_VOLUME = 1;
const DEFAULT_SFX_VOLUME = 1;

// ステージBGM。キー別に並べる(default=森/stage1、lab=研究所、stage3=廃都…)。
// App 側がステージから key を解決して setBgmScene('game', key) で指定する。
// 未割当 key は default(stage1)へフォールバック。
const GAME_BGM: Record<string, string> = {
  default: `${import.meta.env.BASE_URL}audio/stage1.mp3`,
  tutorial: `${import.meta.env.BASE_URL}audio/tutorial.mp3`, // チュートリアル(洞窟)。stage.bgm='tutorial'で選択

  lab: `${import.meta.env.BASE_URL}audio/stage2.mp3`, // 研究所(ステージ2)。theme==='lab' で選択。lab-stage.mp3→stage2.mp3(社長支給2026-10-19「ステージ2の通常BGMはやめる。これを流す」)
  stage3: `${import.meta.env.BASE_URL}audio/stage3.mp3`, // 廃都(ステージ3)。stage.bgm='stage3' で選択
  stage4: `${import.meta.env.BASE_URL}audio/stage4.mp3`, // 封鎖地域/雪原(ステージ4)。stage.bgm='stage4'
  stage5: `${import.meta.env.BASE_URL}audio/stage5.mp3`, // 軍本部(ステージ5)。stage.bgm='stage5'
  stage6: `${import.meta.env.BASE_URL}audio/stage6.mp3`, // 古い洋館(ステージ6)。stage.bgm='stage6'
  stage7: `${import.meta.env.BASE_URL}audio/ashen-crown-oath.mp3`, // M7=ラスボス曲(社長提供・灰の冠の誓い)。stage.bgm='stage7'(v0.25.1940)
  ex: `${import.meta.env.BASE_URL}audio/ex-battle.mp3`, // EXステージ(洋館=フィル戦)曲(社長提供2026-08-20)。stage.bgm='ex'
  // エンディングステージ(観賞シーン)。聴取記録オーバーレイ中はApp側がシーンをoffにし、
  // EndingScreenの専用要素(setEndingBgm)が同じ曲を鳴らす=二重再生にはならない。
  ending: `${import.meta.env.BASE_URL}audio/ending.mp3`, // 社長指示2026-08-29「BGMがエンディングになってない」
};
// 深層域BGM(逆再生版)。屋外ステージごとに areverse 版を用意(命名 stageN-reverse.mp3)。
// 深層域に入ると通常BGMを pause(位置保持)し、こちらを play で即時切替する(クロスフェード無し)。
// lab(屋内・ステージ2)は深層域が無いので逆再生版なし。素材未配置でも 404→無音でクラッシュしない。
const REVERSE_BGM: Record<string, string> = {
  default: `${import.meta.env.BASE_URL}audio/stage1-reverse.mp3`,
  stage3: `${import.meta.env.BASE_URL}audio/stage3-reverse.mp3`,
  stage4: `${import.meta.env.BASE_URL}audio/stage4-reverse.mp3`,
  stage5: `${import.meta.env.BASE_URL}audio/stage5-reverse.mp3`,
  stage6: `${import.meta.env.BASE_URL}audio/stage6-reverse.mp3`,
};
// タイトル画面のBGM(メニュー中だけ流す)。配置先: public/audio/title.mp3(無い間は無音=クラッシュなし)。
const TITLE_TRACK = assetUrl('audio/title.mp3');
// PEAK(AIディレクター/紅き月)中だけ通常BGMに重ねる打楽器レイヤー(社長提供)。差し替え/追加のみで
// 通常BGMは止めない(社長要望の「PEAK突入の輪郭を体で感じさせる」演出)。
const PEAK_LAYER_TRACK = assetUrl('audio/peak-layer.mp3');
// ★ダンスフロア(四神舞)退役(社長裁定2026-08-20「消そう。曲も削除で」): ダンス専用曲
// (dance-100/120/140.mp3)はリポジトリから削除した。ダンス中の曲差し替えは行わない
// (danceActive はサブ退役により二度と true にならないが、残存経路も基準曲へ倒してある)。
let currentDanceLevel = 2; // 現在ダンスループに使っているレベル(死蔵・互換のため残置)

type SfxConfig = {
  src: string;
  volume?: number;
  minIntervalMs?: number;
  playbackRate?: number;
  startAt?: number;
  maxDurationMs?: number;
  fadeOutMs?: number; // 再生終端(maxDurationMs か曲尾)に向けてこの時間でゲインを0へランプ(長尺SEのフェード)
  warm?: boolean;
};

type WindowWithWebAudio = Window & {
  webkitAudioContext?: typeof AudioContext;
};

export type SfxKey =
  | 'ui-select'
  | 'ui-back'        // UI: 戻る/閉じる(ui-select を低く短く加工・v0.25.4234)
  | 'ui-move'        // UI: カーソル移動/タブ切替/トグル(高く短く小さく)
  | 'ui-deny'        // UI: 不可(資金不足/ロック/未解放。低い2連)
  | 'comms-open'     // 会話(通信)の板が入る瞬間の「ピッ」(ui-move.mp3 を高く回して流用・社長指示2026-11-17)
  | 'comms-open-static' // 同じ瞬間に重ねる「ザ」(event-start.mp3 の頭だけを速く・小さく)
  | 'mission-start'
  | 'title-start'
  | 'event-clear'
  | 'event-start'
  | 'shoot'
  | 'reload'
  | 'melee'
  | 'katana-dash'
  | 'counter'
  | 'satellite-release' // 衛星弾を放つ瞬間(counter.mp3 の金属の鳴りを高く・小さく流用)
  | 'ricochet-ping'   // 跳弾が発動した瞬間(counter.mp3 をさらに高く・短く・小さく=弾が金属に弾かれる「キン」・社長指示2026-11-05)
  | 'skill-proc-chime' // 確率スキルが発動した瞬間(エコー/ファイア/ゴーストシューター・オーバークロック。counter.mp3 を少し高く・短く)
  | 'enemy-hit'
  | 'enemy-kill'
  | 'pickup'
  | 'ammo-pickup'
  | 'weapon-pickup'
  | 'shot-damage'
  | 'headshot'
  | 'slash-damage'
  | 'handgun-fire'
  | 'npc-gunfire'
  | 'smg-fire'
  | 'crossbow-fire'
  | 'crossbow-reload'
  | 'shotgun-fire'
  | 'rifle-fire'
  | 'grenade-launcher-fire'
  | 'level-up'
  | 'boss-warning'
  | 'melee-finish'
  | 'player-damage'
  | 'shield-deploy'
  | 'decoy-zap'
  | 'bomb'
  | 'eat'
  | 'zombie-1'
  | 'zombie-2'
  | 'zombie-3'
  | 'zombie-4'
  | 'hurricane'
  | 'heartbeat' // 瀕死(低HP)中の心音ループ素材(setHeartbeatLoopが再生。playSfx直呼びはしない)
  | 'dance-kick'
  | 'brawler-hit'   // 格闘の肉を打つ音(素材は shot-damage.mp3 を短く・別キー=間引きを他と共有しない・research/BRAWLER.md §9)
  | 'brawler-stomp' // 格闘の着地・踏み潰しの重い打撃(素材は heavy-impact.mp3 を低く・敵の着地音 jump-land と分ける)
  | 'brawler-punch' // 格闘の1・2段目の当たり(社長支給2026-11-11)
  | 'brawler-heavy' // 格闘の3〜5段目(掌底など)の重い当たり(社長支給2026-11-11)
  | 'brawler-kick'  // 飛び蹴りの当たり(社長支給2026-11-11)
  | 'brawler-guard' // レバーガードで受けた音(社長支給2026-11-11)
  | 'dance-kick-just' // JUST成功音(dance-kickのピッチ上げ。B方式のメトロノームと聞き分ける)
  | 'heavy-impact'
  | 'boss-intro'
  | 'skadi-ice'
  | 'heli-intro'
  | 'whip-hit'
  | 'whip-swing'
  | 'anchor-plant'
  | 'boomerang-throw'
  | 'homing-lock'
  | 'homing-lock2'
  | 'homing-fire'
  | 'summon'
  | 'boss-appear'    // 城ボス/裏ボス出現時のアテンションSE
  | 'phill-skylight'     // フィル「祝福」の天の光スポットライト予兆(社長提供SE 2026-08-21)
  | 'phill-skylight-low' // 同素材のピッチ下げ版=「裁きの光」(音量ではなく音程を低く・社長指示)
  | 'heli-land'      // ヘリ着地SE
  | 'thunder'        // 雷鳴(社長支給2026-11-26・雨の場面の雷。鳴らし方は pixi/weatherThunder.ts の thunderSoundCue)
  | 'boss-death'     // 裏ボス討伐(消滅)SE。長いので fadeOutMs でフェード
  | 'base-capture'   // 拠点開放SE
  | 'hunter-alert'   // ハンター変異体の検知(視界に入った=見られている)警告SE
  | 'enemy-spotted'  // 索敵系の敵に見つかった(ステージ2の休眠敵が見つけて起きた・ハンターに発見された)。社長支給2026-10-24(ZapSplat)
  | 'screamer-cry'   // 変異体(叫喚型)の叫喚(発動)SE
  | 'idol-death'     // 偶像(アイドル)が倒れる時の叫び声(社長提供2026-10-05)
  | 'idol-laugh'     // アイドルの笑い声(社長提供2026-10-05・登場と、技の時にたまに)
  | 'liberty-crow'   // 解放軍群(変異)に見つかった時のカラスの群れ(社長提供2026-10-05・25秒の素材の頭3.5秒を切り出しフェードアウト)
  | 'gate-clear'     // 強襲(関所)を生きて凌いだ時の突破ジングル
  | 'subquest-clear' // サブクエスト達成ジングル(社長提供・約2.8s。旧: event-clearの流用だった)
  | 'reaper-pass'    // 死神の横切り(気配演出)音(社長提供・約1.0s。v0.25.3665で配線待ちの席に配置)
  | 'kill-dash'      // KILL処刑演出: 首元への高速ダッシュ音(社長提供・約0.44s)
  | 'jump-land'      // ジャンプ攻撃の着地音(社長提供・約0.37s。汎用jump+城ボスg-jump共通)
  | 'rank-up'        // ランク到達ジングル(社長提供・約2.3s。旧: level-upの流用だった)
  | 'rank-down'      // ランク降格ジングル(社長提供・約3.4s。旧: 無音だった)
  | 'thor-sweep'     // 裏ボス トールの払い(横払い)SE(社長提供)
  | 'thor-thrust'    // 裏ボス トールの突きSE(社長提供)
  | 'lake-mael-a'    // 湖の主メイルシュトローム発動の音・1本目(社長支給2026-12-03・2本を同時に重ねて鳴らす)
  | 'lake-mael-b'    // 同・2本目
  | 'lake-mael-charge' // 同・溜めの音(社長支給2026-12-03・鳴り終わりが発動に重なる)
  | 'glen-nihil'    // グレン「虚無の三唱」(お墓技)SE(社長提供・壊れたラジオ加工)。長尺→フェードで止める
  // research/MUTANT_HERO.md(英雄(変異)・社長支給2026-10-03): いななき / 鼻息 / 蹄(駆け足のループ=setHeroGallop が鳴らす)。
  | 'hero-neigh' | 'hero-snort' | 'hero-gallop'
  // research/LAB_CRAWLER.md(ステージ2の変異塊・社長支給2026-10-19): 体を引きずる音(ループ専用=setCrawlerDrag が鳴らす)。
  | 'crawler-drag'
  | 'escape-ghost'
  // research/WRAITH_MUTANT.md §12(社長支給2026-10-29): 亡霊と戦っている間に交互に重ねて鳴らす2本(setWraithBattleAudio だけが鳴らす)。
  | 'wraith-swell' | 'wraith-voice'
  // 塊が攻撃してくる直前の音・登場時の音(社長支給2026-10-20「塊が攻撃してくる直前の音 登場時も鳴らす」)。同じ素材を2つの鍵で鳴らし分ける。
  | 'crawler-windup' | 'crawler-appear'
  // ステージ2でたまに遠くから鳴る音(社長支給2026-10-19)。playDistantSfx が遠さ(音量・こもり・左右)を付けて鳴らす。
  | 'lab-distant' | 'lab-distant-2' | 'lab-distant-3'
  // 英雄の犬(research/HERO_DOG.md・社長支給2026-10-15): 汎用の吠え / やられた時
  | 'dog-bark' | 'dog-yelp'
  // 英雄の命中音(既存素材を低く回して別物にする=phill-skylight-low と同じ作法): 叩きつけ / 体当たり / 斬撃。
  | 'hero-slam' | 'hero-tackle-hit' | 'hero-slash'
  | 'zombie-growl';  // ゾンビの構え(反る→固まる)の唸り声(社長支給2026-10-14・1.12倍に速めた版)

const SFX_SOURCES: Partial<Record<SfxKey, SfxConfig>> = {
  // UI選択音(社長提供SE)。レベルアップの選択肢タップ等に使用。
  'ui-select': {
    src: `${import.meta.env.BASE_URL}audio/sfx/ui-select.mp3`,
    volume: 0.7,
    minIntervalMs: 50,
  },
  // UIの4音(クリエイティブ監査第2回・第2手: 67箇所すべて ui-select だったのを 決定/戻る/移動/不可 に分ける)。
  // 3音は ui-select.mp3 を ffmpeg で音程・尺・音量を変えて派生(素材の出自を1つに保つ)。
  'ui-back': { src: `${import.meta.env.BASE_URL}audio/sfx/ui-back.mp3`, volume: 0.7, minIntervalMs: 50 },
  'ui-move': { src: `${import.meta.env.BASE_URL}audio/sfx/ui-move.mp3`, volume: 0.6, minIntervalMs: 40 },
  'ui-deny': { src: `${import.meta.env.BASE_URL}audio/sfx/ui-deny.mp3`, volume: 0.7, minIntervalMs: 120 },
  // 会話(通信)の板が入る瞬間の「ピッ・ザ」(社長指示2026-11-17「中段くらいから箱ごと、フェードインさせる。一旦全部」)。
  // 新しい素材は使わない。「ピッ」=プレイ中には鳴らないメニューの移動音 ui-move.mp3 を高く回す。
  // 「ザ」=event-start.mp3 の頭70msだけを速く・小さく重ねる(頭だけなので元のジングルには聞こえない)。呼び手が2つを同時に鳴らす。
  'comms-open': { src: `${import.meta.env.BASE_URL}audio/sfx/ui-move.mp3`, volume: 0.55, playbackRate: 1.25, minIntervalMs: 400 },
  'comms-open-static': { src: `${import.meta.env.BASE_URL}audio/sfx/event-start.mp3`, volume: 0.25, playbackRate: 1.4, maxDurationMs: 70, fadeOutMs: 30, minIntervalMs: 400 },
  // キャラ選択を終えてミッション開始するときの音(社長提供SE)。
  'mission-start': {
    src: `${import.meta.env.BASE_URL}audio/sfx/mission-start.mp3`,
    volume: 0.85,
  },
  // 同意画面の後、タイトルのSTARTを押したときの音(社長提供SE)。
  'title-start': {
    src: `${import.meta.env.BASE_URL}audio/sfx/title-start.mp3`,
    volume: 0.85,
  },
  // 戦闘中の小イベント(囲い/救助など)発生音(社長提供SE)。
  'event-start': {
    src: `${import.meta.env.BASE_URL}audio/sfx/event-start.mp3`,
    volume: 0.85,
    minIntervalMs: 200,
  },
  // 戦闘中の小イベント(囲い/救助など)完了音(社長提供SE)。
  'event-clear': {
    src: `${import.meta.env.BASE_URL}audio/sfx/event-clear.mp3`,
    volume: 0.85,
    minIntervalMs: 200,
  },
  // フィル「祝福」/「裁きの光」の天の光スポットライト予兆(社長提供SE 2026-08-21)。
  // 裁きの光は同素材のピッチ下げ(playbackRate 0.8)=「少し音を低く(音量ではなく)」(社長指示)。
  'phill-skylight': {
    src: `${import.meta.env.BASE_URL}audio/sfx/phill-skylight.mp3`,
    volume: 0.9,
    minIntervalMs: 300,
  },
  'phill-skylight-low': {
    src: `${import.meta.env.BASE_URL}audio/sfx/phill-skylight.mp3`,
    volume: 0.9,
    minIntervalMs: 300,
    playbackRate: 0.8,
  },
  // ゾンビが構えに入った時の唸り声(社長支給2026-10-14「ゾンビ素材、少しだけ早くして流して」)。
  // 支給の1.8秒を ffmpeg atempo=1.12 で速めた(音程はそのまま=低い声を保つ)→1.6秒。原盤は art-masters/zombie-growl-original.mp3。
  // 何体も同時に構えても重ならないよう 0.7秒空ける。
  'zombie-growl': {
    src: `${import.meta.env.BASE_URL}audio/sfx/zombie-growl.mp3`,
    volume: 0.85,
    minIntervalMs: 700,
  },
  // 城ボス/裏ボス出現時のアテンションで鳴らす(社長提供SE)。
  'boss-appear': {
    src: `${import.meta.env.BASE_URL}audio/sfx/boss-appear.mp3`,
    volume: 0.9,
    minIntervalMs: 400,
  },
  // 雷鳴(社長支給2026-11-26「雷SE」・約3秒)。playDistantSfx で遅れ・音量・音程・こもりを付けて鳴らす(雨の場面の雷・演出だけ)。
  thunder: {
    src: `${import.meta.env.BASE_URL}audio/sfx/thunder.mp3`,
    volume: 1.0,
    minIntervalMs: 1500,
  },
  // ヘリ着地SE(社長提供)。登場演出の着地タイミングで1回。
  'heli-land': {
    src: `${import.meta.env.BASE_URL}audio/sfx/heli-land.mp3`,
    volume: 0.9,
    minIntervalMs: 400,
  },
  // 裏ボス討伐(消滅)SE(社長提供)。やや長いので消滅モーション(約2.6s)に合わせてフェードアウト。
  'boss-death': {
    src: `${import.meta.env.BASE_URL}audio/sfx/boss-death.mp3`,
    volume: 0.9,
    minIntervalMs: 400,
    maxDurationMs: 2600,
    fadeOutMs: 900,
  },
  // 拠点開放SE(社長提供)。拠点確保の瞬間に1回。
  'base-capture': {
    src: `${import.meta.env.BASE_URL}audio/sfx/base-capture.mp3`,
    volume: 0.85,
    minIntervalMs: 200,
  },
  // ハンター変異体の検知警告SE(社長提供)。索敵個体の視界に入った瞬間に1回。
  'hunter-alert': {
    src: `${import.meta.env.BASE_URL}audio/sfx/hunter-alert.mp3`,
    volume: 1.0,
    minIntervalMs: 400,
  },
  // 2.7秒の声。何体かが続けて見つけても重ならないよう、最短間隔は声の長さ程度。
  'enemy-spotted': { src: `${import.meta.env.BASE_URL}audio/sfx/enemy-spotted.mp3`, volume: 0.9, minIntervalMs: 2500 },
  // 死神の横切り(短い不穏音・社長提供)。横切り開始と同時に1回(useGameLoop の doReaperCross)。
  'reaper-pass': {
    // v0.25.3695(社長報告「聞こえない」): 素材が他SEより約16dB小さかった(mean -35.9dB)。
    // ファイル側を+10dB相当(圧縮+ゲイン)で作り直し、再生音量も0.8→1.0へ。
    src: `${import.meta.env.BASE_URL}audio/sfx/reaper-pass.mp3`,
    volume: 1.0,
    minIntervalMs: 1000,
  },
  // KILL処刑演出の首元ダッシュ(社長提供・約0.44s)。killFx 開始(跳びつき)と同時に1回。
  'kill-dash': {
    src: `${import.meta.env.BASE_URL}audio/sfx/kill-dash.mp3`,
    volume: 0.9,
    minIntervalMs: 300,
  },
  // ジャンプ攻撃の着地(社長提供・約0.37s)。汎用jump(パンプキン/ハンター/ラボ3)と城ボスg-jumpの共通着地音。
  'jump-land': {
    src: `${import.meta.env.BASE_URL}audio/sfx/jump-land.mp3`,
    volume: 0.9,
    minIntervalMs: 250,
  },
  // ランク到達/降格ジングル(社長提供・v0.25.3666)。directorTick の announceRankChange が1回鳴らす。
  'rank-up': {
    src: `${import.meta.env.BASE_URL}audio/sfx/rank-up.mp3`,
    volume: 0.9,
    minIntervalMs: 1000,
  },
  'rank-down': {
    src: `${import.meta.env.BASE_URL}audio/sfx/rank-down.mp3`,
    volume: 0.9,
    minIntervalMs: 1000,
  },
  // サブクエスト達成ジングル(社長提供・約2.8s・v0.25.3663)。達成コールアウトと同時に1回。
  'subquest-clear': {
    src: `${import.meta.env.BASE_URL}audio/sfx/subquest-clear.mp3`,
    volume: 0.9,
    minIntervalMs: 1000,
  },
  // 強襲(関所)突破ジングル(社長提供・約1.9s)。「襲撃を凌いだ」コールアウトと同時に1回。
  'gate-clear': {
    src: `${import.meta.env.BASE_URL}audio/sfx/gate-clear.mp3`,
    volume: 0.9,
    minIntervalMs: 1000,
  },
  // 変異体(叫喚型)の叫喚(発動)SE(社長提供)。溜め完了で1回。
  'screamer-cry': {
    src: `${import.meta.env.BASE_URL}audio/sfx/screamer-cry.wav`,
    volume: 1.3, // 叫喚の音量を上げる(社長指示: 1.0→1.3)
    minIntervalMs: 400,
  },
  // 偶像(アイドル)が倒れる時の叫び声(社長提供2026-10-05)。素材は5.9秒=叫びの後の残響を1.1秒で畳んで4.6秒。
  'idol-death': {
    src: `${import.meta.env.BASE_URL}audio/sfx/idol-death.mp3`,
    volume: 0.85, // 素材の山が0dB近く
    minIntervalMs: 3000,
  },
  // アイドルの笑い声(社長提供2026-10-05「登場シーンとか、技の時にたまに」)。素材は4.5秒=頭の無音を詰め、残響の尾を0.7秒で切った3.3秒。
  'idol-laugh': {
    src: `${import.meta.env.BASE_URL}audio/sfx/idol-laugh.mp3`,
    volume: 0.85, // 素材の山が0dB近くまで来ているので少し下げる
    minIntervalMs: 3000,
  },
  // 解放軍群(変異)に見つかった瞬間のカラスの群れ(社長提供2026-10-05)。素材は25秒あったので頭3.5秒+後ろ1.2秒のフェードアウト。
  'liberty-crow': {
    src: `${import.meta.env.BASE_URL}audio/sfx/liberty-crow.mp3`,
    volume: 1.0,
    minIntervalMs: 2000,
  },
  // レベルアップSE(社長提供)。レベルが上がった瞬間に1回。
  'level-up': {
    src: `${import.meta.env.BASE_URL}audio/sfx/level-up.mp3`,
    volume: 1.0,
    minIntervalMs: 200,
  },
  pickup: {
    src: `${import.meta.env.BASE_URL}audio/sfx/pickup.wav`,
    volume: 0.9, // 拾得SEを少し上げる(社長指示v0.25.3327。0.74→0.9)
  },
  'ammo-pickup': {
    src: `${import.meta.env.BASE_URL}audio/sfx/ammo-pickup.wav`,
    volume: 0.95, // 拾得SEを少し上げる(社長指示v0.25.3327。0.78→0.95)
  },
  'weapon-pickup': {
    src: `${import.meta.env.BASE_URL}audio/sfx/weapon-pickup.wav`,
    volume: 0.92,
  },
  'shot-damage': {
    src: `${import.meta.env.BASE_URL}audio/sfx/shot-damage.mp3`,
    volume: 1.7, // 社長指示でさらに上げる(全然小さい→1.35→1.7。WebAudio gainは>1で増幅)
    minIntervalMs: 36,
  },
  headshot: {
    src: `${import.meta.env.BASE_URL}audio/sfx/headshot.mp3`,
    volume: 0.9,
    minIntervalMs: 44,
  },
  'slash-damage': {
    src: `${import.meta.env.BASE_URL}audio/sfx/slash-damage.mp3`,
    volume: 0.86,
    minIntervalMs: 80,
  },
  'handgun-fire': {
    src: `${import.meta.env.BASE_URL}audio/sfx/handgun-fire.wav`, // 社長提供の新ハンドガン発砲音(WAV=Web Audioでデコード)
    volume: 0.64, // 銃声を少し上げる(社長指示。0.52→0.64)
    minIntervalMs: 24,
  },
  'smg-fire': {
    src: `${import.meta.env.BASE_URL}audio/sfx/smg-fire.wav`, // 社長提供。サブマシンガン(マシンピストル=handgun-t3)の発射音
    volume: 0.70, // ハンドガン以外をもう少し上げる(0.58→0.70)
    minIntervalMs: 20, // 連射(CD100ms)に追従できるよう短め
  },
  // 社長提供2026-09-07: クロスボウ(handgun-t1-crossbow)の発射音。火薬の銃ではないので
  // handgun-fire を流用せず専用にする(「同じ銃なのに音が違う」の逆で、**違う武器を同じ音にしない**)。
  // クロスボウ専用のリロード音(社長支給2026-09-14)。通常の reload と同じく、リロード時間ぶんだけ鳴らして完了で止める。
  'crossbow-reload': {
    src: `${import.meta.env.BASE_URL}audio/sfx/crossbow-reload.mp3`,
    volume: 1.0,
    fadeOutMs: 120,
  },
  'crossbow-fire': {
    src: `${import.meta.env.BASE_URL}audio/sfx/crossbow-fire.mp3`,
    volume: 0.70, // ハンドガン以外の基準に合わせる(smg-fireと同値)。実機を聴いて調整する
    minIntervalMs: 24, // 発射間隔300msなので余裕はあるが、handgun-fireと同じ下限を置く
  },
  // 進軍NPC(護衛)の発砲音=ハンドガン音の流用。基準音量は控えめ(プレイヤーより一段低い)。再生時に
  // 「NPC↔プレイヤー距離」で減衰させ、画面外は鳴らさない(呼び出し側で gainMult を渡す)。
  'npc-gunfire': {
    src: `${import.meta.env.BASE_URL}audio/sfx/handgun-fire.wav`,
    volume: 0.5,
    minIntervalMs: 50, // 多数同時発砲のうるささ対策(プレイヤーのhandgun-fireとは別スロット)
  },
  'shotgun-fire': {
    src: `${import.meta.env.BASE_URL}audio/sfx/shotgun-fire.wav`, // 社長提供の新ショットガン発砲音(WAV=Web Audioでデコード)
    volume: 1.3, // さらに上げる(社長指示。0.90→1.1→1.3)
    minIntervalMs: 32,
  },
  'rifle-fire': {
    src: `${import.meta.env.BASE_URL}audio/sfx/rifle-fire.mp3`,
    volume: 0.86, // ハンドガン以外をもう少し上げる(0.74→0.86)
    minIntervalMs: 28,
  },
  'grenade-launcher-fire': {
    src: `${import.meta.env.BASE_URL}audio/sfx/grenade-launcher-fire.mp3`, // 社長提供。グレネードランチャー(rifle-t3)の発射音
    volume: 0.90, // ハンドガン以外をもう少し上げる(0.78→0.90)
    minIntervalMs: 60,
  },
  melee: {
    src: `${import.meta.env.BASE_URL}audio/sfx/slash.mp3`,
    volume: 0.74,
    minIntervalMs: 180,
    startAt: 0.04,
    maxDurationMs: 260,
    warm: false,
  },
  // 一閃ダッシュ専用。同じ斬撃音をフルレングス・大きめ音量で鳴らす。
  'katana-dash': {
    src: `${import.meta.env.BASE_URL}audio/sfx/slash.mp3`,
    volume: 1.0,
    minIntervalMs: 60,
  },
  // 社長提供の長尺リロード音(約7.6秒)に差し替え。実際の再生長は呼び出し側が武器のリロード時間を
  // playSfx の durationMsOverride で渡し「リロード完了と同時に止める」。fadeOutMs で末尾を丸めて
  // ブツ切りを防ぐ。流用箇所(快速マガジン/カチッ音)も呼び出し側で短くキャップ。
  reload: {
    src: `${import.meta.env.BASE_URL}audio/sfx/reload.mp3`,
    volume: 1.05, // 大きく(社長指示。0.86→1.05)
    fadeOutMs: 120,
  },
  // Counter (bullet parry) success — deliberately a touch louder than the rest.
  counter: {
    src: `${import.meta.env.BASE_URL}audio/sfx/counter.mp3`,
    volume: 1.5, // さらに大きく(社長指示。0.88→1.2→1.5)
    minIntervalMs: 120,
  },
  // Melee finisher on a normal enemy, and finisher damage dealt to a boss.
  'melee-finish': {
    src: `${import.meta.env.BASE_URL}audio/sfx/kill.mp3`,
    volume: 1.45, // さらに大きく(社長指示。0.92→1.15→1.45)
    minIntervalMs: 90,
  },
  'player-damage': {
    src: `${import.meta.env.BASE_URL}audio/sfx/player-damage.mp3`,
    volume: 0.85,
    minIntervalMs: 140,
  },
  // 設置型シールド展開の「ガチャンッ!」。暫定で counter.mp3 を流用(金属音)。
  // 専用のクランク音を public/audio/sfx に置いたら src を差し替える。
  'shield-deploy': {
    src: `${import.meta.env.BASE_URL}audio/sfx/counter.mp3`,
    volume: 0.98,
    playbackRate: 0.82,   // 少し太く: 低めピッチで「ガチャン」を重くする(ファイル差し替え不要)
    minIntervalMs: 120,
  },
  // 衛星弾を放つ瞬間の「キン」(research/NEW_GUNS.md §3・社長決定2026-10-18「専用の音」)。新しい素材は作らず、
  // 金属の鳴りが澄んでいる counter.mp3 を少し高く・小さく回して、カウンター成功(等速・大音量)と聞き分けられるようにする。
  // ★スキル発動の音(社長指示2026-11-05「跳弾発動時は…SE鳴らして」「他のスキルにもスキル発動を分かりやすくする演出」)。
  // 新しい素材は使わず counter.mp3 の金属の鳴りを流用(衛星弾と同じ作法)。跳弾は頻繁に起きるので一番高く・短く・小さく、間隔を空ける。
  'ricochet-ping': {
    src: `${import.meta.env.BASE_URL}audio/sfx/counter.mp3`,
    volume: 0.38,
    playbackRate: 1.9,
    maxDurationMs: 220,
    fadeOutMs: 120,
    minIntervalMs: 90,
  },
  // カウンター成功の「キン」を何本も流用すると本物のカウンターの音が埋もれる(クリエイティブ監査#5)ので、こちらはロックオンの電子音を短く。
  // 高さはスキルごとに呼び手が変える(gameStore.SKILL_PROC_SFX)。
  'skill-proc-chime': {
    src: `${import.meta.env.BASE_URL}audio/sfx/homing-lock.mp3`,
    volume: 0.5,
    playbackRate: 1.25,
    maxDurationMs: 260,
    fadeOutMs: 120,
    minIntervalMs: 120,
  },
  'satellite-release': {
    src: `${import.meta.env.BASE_URL}audio/sfx/counter.mp3`,
    volume: 0.6,
    playbackRate: 1.3,
    minIntervalMs: 120,
  },
  // デコイ迎撃のレーザー音。counter.mp3 を高ピッチ・小音量で流用(短い「ピッ」)。
  'decoy-zap': {
    src: `${import.meta.env.BASE_URL}audio/sfx/counter.mp3`,
    volume: 0.45,
    playbackRate: 1.6,
    minIntervalMs: 110,
  },
  bomb: {
    src: `${import.meta.env.BASE_URL}audio/sfx/bomb.mp3`,
    volume: 0.9,
  },
  // Meat / health pickup ("eat").
  eat: {
    src: `${import.meta.env.BASE_URL}audio/sfx/eat.mp3`,
    volume: 1.0, // 拾得SEを少し上げる(社長指示v0.25.3327。0.82→1.0)
  },
  // Random zombie death grunts (1-4), chosen by playEnemyDeath().
  'zombie-1': { src: `${import.meta.env.BASE_URL}audio/sfx/zombie-1.mp3`, volume: 0.7, minIntervalMs: 50 },
  'zombie-2': { src: `${import.meta.env.BASE_URL}audio/sfx/zombie-2.mp3`, volume: 0.7, minIntervalMs: 50 },
  'zombie-3': { src: `${import.meta.env.BASE_URL}audio/sfx/zombie-3.mp3`, volume: 0.7, minIntervalMs: 50 },
  'zombie-4': { src: `${import.meta.env.BASE_URL}audio/sfx/zombie-4.mp3`, volume: 0.7, minIntervalMs: 50 },
  // 鞭ハリケーンの「ゴゴゴゴ」鳴動。発動中だけループ再生(setHurricaneRumble)。
  hurricane: { src: `${import.meta.env.BASE_URL}audio/sfx/hurricane.wav`, volume: 0.7 },
  // 心音ループ素材(社長提供)。実際の音量/再生は setHeartbeatLoop 側の HEARTBEAT_VOLUME が持つ
  // (hurricaneと同じ流儀。ここの volume は読み込み専用の器)。
  heartbeat: { src: `${import.meta.env.BASE_URL}audio/sfx/heartbeat.mp3`, volume: 1 },
  // ダンスフロアのジャスト成功(タップ/フリック両方)で鳴らすキックドラム。
  // メトロノーム(拍そのもの)と同じ素材だと聞き分けられないため、B方式(v0.25.1339)ではJUST成功音を
  // ピッチ上げ(playbackRate 1.3)で差別化する(dance-kick-just)。素材追加なし=同じmp3を再利用。
  'dance-kick': { src: `${import.meta.env.BASE_URL}audio/sfx/kick-drum.mp3`, volume: 0.95, minIntervalMs: 60 },
  'brawler-hit': { src: `${import.meta.env.BASE_URL}audio/sfx/shot-damage.mp3`, volume: 1.4, minIntervalMs: 30, maxDurationMs: 300 },
  'brawler-stomp': { src: `${import.meta.env.BASE_URL}audio/sfx/heavy-impact.mp3`, volume: 1.6, minIntervalMs: 60, playbackRate: 0.6 },
  // ★格闘の専用の音(社長支給2026-11-11)。早回しの度合いは呼び手(utils/brawler の BRAWLER_HIT_PITCH)が段ごとに決める。
  // パンチは素材の頭に風切り(約0.17秒)があり、打撃の山がその後に来る=当たりの瞬間に鳴らすと遅れて聞こえるので、頭を飛ばして打撃の直前から鳴らす。
  'brawler-punch': { src: `${import.meta.env.BASE_URL}audio/sfx/brawler-punch.mp3`, volume: 1.0, startAt: 0.13, minIntervalMs: 30, maxDurationMs: 420, fadeOutMs: 160 },
  'brawler-heavy': { src: `${import.meta.env.BASE_URL}audio/sfx/brawler-heavy.mp3`, volume: 1.0, minIntervalMs: 30, maxDurationMs: 560, fadeOutMs: 200 },
  'brawler-kick': { src: `${import.meta.env.BASE_URL}audio/sfx/brawler-kick.mp3`, volume: 1.15, minIntervalMs: 40, maxDurationMs: 520, fadeOutMs: 120 },
  'brawler-guard': { src: `${import.meta.env.BASE_URL}audio/sfx/brawler-guard.mp3`, volume: 1.1, minIntervalMs: 60 },
  'dance-kick-just': { src: `${import.meta.env.BASE_URL}audio/sfx/kick-drum.mp3`, volume: 0.95, minIntervalMs: 60, playbackRate: 1.3 },
  // 盾バッシュ命中 / ジャンプ攻撃の着地(社長提供SE)。音が小さめなのでゲインで増幅(0.9→1.8)。
  'heavy-impact': { src: `${import.meta.env.BASE_URL}audio/sfx/heavy-impact.mp3`, volume: 1.8, minIntervalMs: 60 },
  // ボス紹介カットインの表示SE(社長支給v0.25.2959)。鳴らすのはBossCutin.tsxの1箇所のみ。
  'boss-intro': { src: `${import.meta.env.BASE_URL}audio/sfx/boss-intro.mp3`, volume: 1.0, minIntervalMs: 200 },
  // スカジ氷塊破裂/氷刃命中のSE(社長提供)。
  'skadi-ice': { src: `${import.meta.env.BASE_URL}audio/sfx/skadi-ice.mp3`, volume: 1.0, minIntervalMs: 60 },
  // トール(ステージ5裏ボス)の払い/突きSE(社長提供)。攻撃実行タイミングで1回。
  'thor-sweep': { src: `${import.meta.env.BASE_URL}audio/sfx/thor-sweep.mp3`, volume: 1.0, minIntervalMs: 60 },
  'thor-thrust': { src: `${import.meta.env.BASE_URL}audio/sfx/thor-thrust.mp3`, volume: 1.0, minIntervalMs: 60 },
  // 湖の主のメイルシュトローム発動(社長支給2026-12-03「この音を二つ重ねて流して」)。発動の瞬間に2本を同時に1回ずつ。
  'lake-mael-a': { src: `${import.meta.env.BASE_URL}audio/sfx/lake-mael-a.mp3`, volume: 1.0, minIntervalMs: 1000 },
  'lake-mael-b': { src: `${import.meta.env.BASE_URL}audio/sfx/lake-mael-b.mp3`, volume: 1.0, minIntervalMs: 1000 },
  'lake-mael-charge': { src: `${import.meta.env.BASE_URL}audio/sfx/lake-mael-charge.mp3`, volume: 1.0, minIntervalMs: 1000 },
  // 英雄(変異)(社長支給2026-10-03・加工なし=音量は既存のボス登場音と同程度)。
  'hero-neigh': { src: `${import.meta.env.BASE_URL}audio/sfx/hero-neigh.mp3`, volume: 1.0, minIntervalMs: 600 },
  'hero-snort': { src: `${import.meta.env.BASE_URL}audio/sfx/hero-snort.mp3`, volume: 1.0, minIntervalMs: 600 },
  'dog-bark': { src: `${import.meta.env.BASE_URL}audio/sfx/dog-bark.mp3`, volume: 0.9, minIntervalMs: 900 },
  'dog-yelp': { src: `${import.meta.env.BASE_URL}audio/sfx/dog-yelp.mp3`, volume: 1.0, minIntervalMs: 500 },
  // 蹄はループ専用(playSfx では鳴らさない)。末尾の約0.1秒の無音を切ってループする(setHeroGallop)。
  'hero-gallop': { src: `${import.meta.env.BASE_URL}audio/sfx/hero-gallop.mp3`, volume: 0.9, minIntervalMs: 200 },
  // 塊が体を引きずる音はループ専用(playSfx では鳴らさない)。
  'crawler-drag': { src: `${import.meta.env.BASE_URL}audio/sfx/crawler-drag.mp3`, volume: 0.9, minIntervalMs: 200 },
  // ステージ2の帰り道で塊が出ている間のループ(社長指示2026-10-24・オープニングの射撃シーンと同じ素材)。setEscapeGhost だけが鳴らす。
  'escape-ghost': { src: `${import.meta.env.BASE_URL}audio/sfx/op-ghostly-voice.mp3`, volume: 0.7, minIntervalMs: 200, warm: false },
  // 鳴っている部分の大きさ(実測 RMS: swell 約-21dB / voice 約-15dB)を耳で揃える=交互に鳴っても脈打たない(クリエイティブ監査#11)。
  'wraith-swell': { src: `${import.meta.env.BASE_URL}audio/sfx/wraith-swell.mp3`, volume: 1.0, minIntervalMs: 200, warm: false },
  'wraith-voice': { src: `${import.meta.env.BASE_URL}audio/sfx/wraith-voice.mp3`, volume: 0.5, minIntervalMs: 200, warm: false },
  // 素材は約2.85秒で、約1.4秒かけて膨らみ頂点へ達してから引く。叩きつけの溜め(短い)では途中から鳴らし、頂点が手の着く瞬間に来るようにする。
  'crawler-windup': { src: `${import.meta.env.BASE_URL}audio/sfx/crawler-windup.mp3`, volume: 1.0, minIntervalMs: 300, startAt: 0.8 },
  // 登場時は頭から全部鳴らす(膨らむ間がそのまま「来る」の溜めになる)。
  'crawler-appear': { src: `${import.meta.env.BASE_URL}audio/sfx/crawler-windup.mp3`, volume: 1.0, minIntervalMs: 1000 },
  // ステージ2でたまに遠くから鳴る音(playDistantSfx 専用)。
  'lab-distant': { src: `${import.meta.env.BASE_URL}audio/sfx/lab-distant.mp3`, volume: 1.0, minIntervalMs: 3000 },
  'lab-distant-2': { src: `${import.meta.env.BASE_URL}audio/sfx/lab-distant-2.mp3`, volume: 0.55, minIntervalMs: 3000 }, // 素材が他の2本より約6dB大きい
  'lab-distant-3': { src: `${import.meta.env.BASE_URL}audio/sfx/lab-distant-3.mp3`, volume: 1.0, minIntervalMs: 3000 },
  // 巨体の騎馬の一撃は雑魚の着地と同じ音にしない: 同じ素材を遅く(=低く重く)回す。
  'hero-slam': { src: `${import.meta.env.BASE_URL}audio/sfx/heavy-impact.mp3`, volume: 1.9, minIntervalMs: 80, playbackRate: 0.7 },
  'hero-tackle-hit': { src: `${import.meta.env.BASE_URL}audio/sfx/jump-land.mp3`, volume: 1.2, minIntervalMs: 80, playbackRate: 0.85 },
  'hero-slash': { src: `${import.meta.env.BASE_URL}audio/sfx/thor-sweep.mp3`, volume: 1.0, minIntervalMs: 60, playbackRate: 0.9 },
  // グレン「虚無の三唱」(お墓技)のSE(社長提供・v0.25.3141)。壊れたラジオから流れる籠った音に加工済み
  // (低音カット+高音カット+歪み+不規則な音量の揺れ+砂嵐/放電音、テンポ112%)。
  // ★v0.25.3162(社長報告「お経聞こえない」): 初版は**2.2kHz以上を落としていて実機で聞こえなかった**。
  // 音量メーターでは他のSEと同等(-20dB)だったが、**スマホのスピーカーが一番よく鳴る2〜5kHzを
  // 丸ごと削っていた**ため、数字が同じでも耳には届かない。⇒ 上限を3.2kHzへ広げ、2.6kHzに
  // 存在感の山を作り、コンプ+6dBで底上げした(全体 -20.2→-13.9dB / 2kHz以上 -39.8→-27.7dB)。
  // 籠りの芯である**低音カット(420Hz以下)は据え置き**なので「ラジオ」の character は変えていない。
  // ⇒ 教訓: **音が聞こえるかを平均音量(RMS)だけで判断しない。**帯域を削る加工をしたら
  //   「削った帯域が再生機で効く所ではないか」を必ず見る。
  // ★元クリップは15.7秒の曲で、技はその1/4しかない。社長裁定=B案「曲のまま鳴らして技が終わったら
  // フェードアウトで止める」⇒ 尺で切って fadeOutMs で硬直中に消す。**heli-intro と同じ作法**
  // (上限を切らないとフェードは曲尾=15秒後に掛かり、技中には一度も聞こえない)。
  // ★★ 尺の正本は**ここではない**(v0.25.3143): 呼び出し側が `playSfx(key, 1, GLEN_NIHIL_SE_MS)` で
  // **技の定数から導出した値**を渡す。ここの maxDurationMs は渡し忘れた時の保険(=詠唱を伸ばした時に
  // 「技はまだ続いているのにSEだけ先に消える」を防ぐため、技の定数側を正本にしてある)。
  // 詠唱ごとの「どん!どん!どん!」(hunter-alert + 画面揺れ + 3段階の絵)は従来どおり。これはその下に敷く層。
  'glen-nihil': {
    src: `${import.meta.env.BASE_URL}audio/sfx/glen-nihil.mp3`,
    // v0.25.3162: 0.75→1.0(社長報告「お経聞こえない」)。素材側も作り直した(下記)。
    volume: 1.0,
    minIntervalMs: 400,
    maxDurationMs: 3800,
    fadeOutMs: 1200,
  },
  // ヘリコプター登場シーンのSE(社長提供・登場開始時に1回)。飛び去り(末尾)でフェードアウト(社長指示)。
  // ★元クリップは長尺(数十秒)。maxDurationMs 無しだと fadeOutMs はクリップ末尾(数十秒後)に掛かり
  //   登場シーン(約3秒)中には聞こえない=「フェードアウトしない」。登場尺に合わせて上限を切り、
  //   その末尾でフェードする(飛び去りに同期)。maxDurationMs=4000 / fadeOutMs=1500。
  'heli-intro': { src: `${import.meta.env.BASE_URL}audio/sfx/heli-intro.mp3`, volume: 1.0, minIntervalMs: 200, maxDurationMs: 4000, fadeOutMs: 1500 },
  // 鞭が敵に当たった時(社長提供SE)。
  'whip-hit': { src: `${import.meta.env.BASE_URL}audio/sfx/whip-hit.mp3`, volume: 0.85, minIntervalMs: 60 },
  // 鞭を振る音(社長提供SE)。
  'whip-swing': { src: `${import.meta.env.BASE_URL}audio/sfx/whip-swing.mp3`, volume: 0.8, minIntervalMs: 60 },
  // ワイヤーアンカーを打ち込んだ音(社長提供SE)。
  'anchor-plant': { src: `${import.meta.env.BASE_URL}audio/sfx/anchor-plant.mp3`, volume: 0.65, minIntervalMs: 60 },
  // ブーメランを投げた音(社長提供SE)。
  'boomerang-throw': { src: `${import.meta.env.BASE_URL}audio/sfx/boomerang-throw.mp3`, volume: 0.82, minIntervalMs: 60 },
  // 錬金術で召喚した時の音(社長提供SE)。
  'summon': { src: `${import.meta.env.BASE_URL}audio/sfx/summon.mp3`, volume: 0.9, minIntervalMs: 60 },
  // ホーミング弾のロックオン1段階目の音(社長提供SE)。
  'homing-lock': { src: `${import.meta.env.BASE_URL}audio/sfx/homing-lock.mp3`, volume: 0.8, minIntervalMs: 50 },
  // ホーミング弾のロックオン2段階目の音(社長提供SE)。
  'homing-lock2': { src: `${import.meta.env.BASE_URL}audio/sfx/homing-lock2.mp3`, volume: 0.8, minIntervalMs: 50 },
  // ホーミング弾の発射音(社長提供SE)。指を離して一斉発射した時に1回。
  'homing-fire': { src: `${import.meta.env.BASE_URL}audio/sfx/homing-fire.mp3`, volume: 0.85, minIntervalMs: 50 },
};

let bgm: HTMLAudioElement | null = null;
// FEEL_LAB 手触り実験室(utils/feelLab*.ts)の間だけ作る音の経路: 曲=bgmGain→labBgmDuck→labLp→出口 / 効果音=→labLp→出口。
// 実験室の外では null=全員が今までどおり context.destination へ直に繋ぐ(1bitも変わらない)。
let labLp: BiquadFilterNode | null = null;
let labBgmDuck: GainNode | null = null;
const labOut = (context: AudioContext): AudioNode => labLp ?? context.destination;
let bgmGain: GainNode | null = null; // BGM routed through WebAudio so its volume
// 先行ダック(utils/hitFeel・社長採用2026-12-03): 曲=bgmGain→bgmHitDuck→(実験室の経路 or 出口)。音量の設定値(bgmGain)とは別の段に持つ
// (設定・ボス曲の切替が bgmGain.gain.value を直に書いても、ダックの自動化と取り合わない)。
let bgmHitDuck: GainNode | null = null;
let bgmRouted = false;               // is controllable on iOS (element.volume isn't)
let bgmAnalyser: AnalyserNode | null = null; // 確認用(経路に通した曲の信号の大きさ)
const bgmSignalRms = (): number | null => {
  if (!bgmAnalyser) return null;
  const buf = new Float32Array(bgmAnalyser.fftSize);
  bgmAnalyser.getFloatTimeDomainData(buf);
  let sum = 0; for (const v of buf) sum += v * v;
  return +Math.sqrt(sum / buf.length).toFixed(4);
};
let bgmActive = false;
let muted = false;
let bgmVolume = DEFAULT_BGM_VOLUME;
// PEAK重ねレイヤー中だけ通常BGMを少し落とすダッキング倍率(社長指示)。1=等倍。
// BGM音量を適用する全経路で bgmVolume × bgmDuck を使う(ユーザー設定のスライダー値は汚さない)。
let bgmDuck = 1;
// ステージ2(屋外ラボ廊下)専用のBGMクロスフェード係数(setCorridorRadioMix が書く)。0=通常BGMのみ、
// 1=ラジオ層(op-corridor.mp3)へ完全に切り替わる。bgmDuck(PEAK専用・peakLayerElのフェードが唯一の
// 書き手)とは独立させる(共用すると紅き月の演出と踏み合うため)。
let radioMix = 0;
// 通常BGM(+深層逆再生版)の実効音量はここ1箇所だけで計算する(bgmVolume×bgmDuck×(1-radioMix))。
// この計算を書く場所を増やすと必ずどれかが更新漏れになる(このプロジェクトで繰り返し起きた事故の
// 再発防止)。normal-BGM系のvolume書き込みは全てこのヘルパ経由にすること。
// ★無音の保持(社長指示2026-10-14「exステージ、スリィエル倒したら一旦bgmをフェードアウト」): 立っている間は
//   どの経路(再生の掛け直し・音量設定・ダック)から実効音量を引いても0=曲が勝手に戻らない。次の曲の開始/場面切替で外れる。
let bgmSilenceHeld = false;
// 亡霊と戦っている間はBGMを大きく下げる(research/WRAITH_MUTANT.md §12・setWraithBattleAudio がフェードで動かす)。
let wraithBgmDuck = 1;
/** 最後に走ったフェードが「無音まで落とす」だった時の番号(その間は亡霊戦の戻しが音量を書かない)。 */
let bgmFadedOutToken = -1;
/** ボス曲への切り替え・無音へのフェードが走っている間(performance.now)。亡霊の距離の下げはこの間、音量を直に書かない。 */
let bgmFadeBusyUntil = 0;
const effectiveBgmVolume = () => (bgmSilenceHeld ? 0 : bgmVolume * bgmDuck * wraithBgmDuck * (1 - radioMix));
/** 今、実際に鳴っている音量(フェードの始点。無音の保持中なら0)。 */
const currentBgmLevel = (): number => (bgmGain ? bgmGain.gain.value : (bgm?.volume ?? 0));
// ダンスビートB方式(v0.25.1339): メトロノームのキックが埋もれないよう、ダンス曲を軽くダックする。
// 実機調整前提の叩き台値。setDanceBeatDuck(true/false) はダンス開始/終了エッジでのみ呼ぶ(useGameLoop)。
const DANCE_BGM_BEAT_DUCK = 0.8;
let danceBeatDuckActive = false;
export const setDanceBeatDuck = (active: boolean) => {
  if (danceBeatDuckActive === active) return;
  danceBeatDuckActive = active;
  playBgmRobust();
};
let sfxVolume = DEFAULT_SFX_VOLUME;
let sfxContext: AudioContext | null = null;
// 深層域BGM(逆再生版)の状態。別 HTMLAudioElement を並走させ、深層in/outは play/pause で切替。
let deepBgm: HTMLAudioElement | null = null;
let deepBgmSrc = '';
let deepActive = false;              // 深層in(逆再生版が再生対象)か
let currentGameVariant = 'default';  // 現在のステージBGM variant(逆再生版の選択に使用)
let deepPlayToken = 0;               // 逆再生版の遅延play再試行トークン
// PEAK重ねレイヤー(打楽器)。通常BGMは pause せず、別要素を並走させて音量だけフェードイン/アウトする。
let peakLayerEl: HTMLAudioElement | null = null;
let peakLayerActive = false;
let peakLayerFadeTimer: number | null = null;

const sfxBuffers = new Map<SfxKey, AudioBuffer>();
const sfxLoading = new Map<SfxKey, Promise<void>>();
const sfxLastPlayedAt = new Map<SfxKey, number>();

// SFXの最小間隔(minIntervalMs)スロットルの記録をクリアする。ラン開始時に呼ぶ。
// これを残すと、performance.now() が page セッション通して単調増加のため、前ランの終わり際に鳴った
// 長め minInterval の音(ボス/死神出現音など)が、次ランの開始直後の同イベントで誤ってブロックされる。
export const clearSfxThrottle = (): void => { sfxLastPlayedAt.clear(); };


const readInitialMuted = () => {
  try {
    const stored = localStorage.getItem(MUTED_KEY) ?? localStorage.getItem(LEGACY_BGM_MUTED_KEY);
    if (stored === '0' || stored === '1') return stored === '1';
  } catch {
    // 保存値が読めない時も既定(音あり)へ。
  }
  // はじめての時は「音あり」(社長指示2026-11-08「ありにする」)。旧はタッチ端末だけ「音なし」で始めていたが、
  // マナーモードで全部の音が黙るようになり(v0.25.5396)、オープニングもミュートに従うようになったため、初回のオープニングが無音になっていた。
  return false;
};

muted = readInitialMuted();

const readVolume = (key: string, fallback: number) => {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(1, n));
  } catch {
    return fallback;
  }
};

bgmVolume = readVolume(BGM_VOLUME_KEY, DEFAULT_BGM_VOLUME);
sfxVolume = readVolume(SFX_VOLUME_KEY, DEFAULT_SFX_VOLUME);

const persistMuted = () => {
  try {
    localStorage.setItem(MUTED_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage failures; audio state still changes for this session.
  }
};

// いま BGM 要素に読み込ませてあるトラックURL。v0.25.280ではこの1要素だけを戦闘/ダンスで差し替える。
let bgmSrc = GAME_BGM.default;
/**
 * マナーモード(消音スイッチ)では全部の音を鳴らさない(社長指示2026-10-30「マナーモードで音が消えるは、むしろいい。他のゲームもそう」)。
 * iOS は音声要素で曲を鳴らすと「音楽の再生」扱いになり、消音スイッチを無視して鳴る(実機確認)。Safari 17〜 の音の扱いを
 * 「周りの音」(ambient=消音スイッチに従う)に固定する。曲を素再生(?bgmroute=off)で鳴らす時は触らない(§12-4 の仮の対応側)。
 */
// ★起動時(bootstrap)とオープニング(独自の音声要素で鳴らす)からも呼ぶ(社長報告2026-11-08「マナーモードにしてるのにBGMなるとこある オープニングとか」):
// 旧はゲームの曲を初めて作る時(ensureBgm)にだけ設定していたため、それより前に鳴るオープニングの音声要素が
// 「音楽の再生」扱いのまま消音スイッチを無視していた。
export const setAmbientAudioSession = () => {
  if (!BGM_USE_WEBAUDIO_ROUTING || typeof navigator === 'undefined') return;
  const sess = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (!sess) return;
  try { if (sess.type !== 'ambient') sess.type = 'ambient'; } catch { /* ignore */ }
};
const ensureBgm = () => {
  if (bgm || typeof Audio === 'undefined') return;
  setAmbientAudioSession();
  bgm = createAudioElement(bgmSrc, { route: false }); // 経路へは ensureBgmRouting が自分で通す
  bgm.loop = true;
  bgm.preload = 'auto';
  (bgm as HTMLVideoElement).playsInline = true;
  bgm.volume = 1; // real level is set by the WebAudio gain (iOS-safe)
};

// --- ダンスタイム(四神舞) -------------------------------------------------
// v0.25.279でレベル別の固定HTMLAudioElementは音が出たが、実機ダンス中だけ約20fpsまで落ちた。
// v0.25.280の単一BGM要素src差し替え + 事前解錠はWeb/iOS Safari向けの暫定対策。
// ネイティブアプリへ移行する時は、この解錠/src差し替え処理を削り、アプリ側の音声エンジンでBGM切替を実装する。
let danceActive = false;

let bgmTargetSrc = GAME_BGM.default;
let bgmBaseTrack = GAME_BGM.default;   // 非ダンス時の基準曲(menu=タイトル / game=ステージ)
let bgmTargetDanceLevel = 0;        // 0=戦闘曲、1〜3=ダンス曲
let bgmPlayToken = 0;
let danceStopTimer: number | null = null; // 停止を少し遅延して、rhythm.active の一瞬のチラつきで止め→鳴り直しが起きないように

const cancelDanceStop = () => {
  if (danceStopTimer !== null) { clearTimeout(danceStopTimer); danceStopTimer = null; }
};

// danceTrackForLevel / DANCE_LOOP_TRACKS は退役に伴い削除(曲ファイルごと消したため、参照を残すと
// プリロード/解錠が404を掴む)。

const playBgmRobust = () => {
  ensureBgm();
  if (!bgm || !bgmActive || muted) return;
  const token = ++bgmPlayToken;
  const tryPlay = () => {
    if (!bgm || token !== bgmPlayToken || !bgmActive || muted) return;
    bgm.muted = wraithIosBgmMuted; // 事前解錠(primeMenuBgm)はミュートのまま置くので、実再生の瞬間にここで初めて解除(亡霊戦で消している間は消したまま)
    const v = effectiveBgmVolume() * (danceBeatDuckActive ? DANCE_BGM_BEAT_DUCK : 1);
    if (bgmGain) bgmGain.gain.value = v;
    else bgm.volume = v;
    void bgm.play().catch(() => {});
  };
  tryPlay();
  const events: Array<keyof HTMLMediaElementEventMap> = ['loadeddata', 'canplay', 'canplaythrough'];
  const cleanup = () => {
    if (!bgm) return;
    events.forEach(event => bgm?.removeEventListener(event, onReady));
  };
  const onReady = () => {
    cleanup();
    tryPlay();
  };
  events.forEach(event => bgm?.addEventListener(event, onReady, { once: true }));
  window.setTimeout(cleanup, 2200);
};

const setBgmTrack = (nextSrc: string, danceLevel = 0) => {
  ensureBgm();
  if (!bgm) return;
  if (bgmTargetSrc === nextSrc && bgmTargetDanceLevel === danceLevel && bgmSrc === nextSrc) {
    playBgmRobust();
    return;
  }
  bgmTargetSrc = nextSrc;
  bgmTargetDanceLevel = danceLevel;
  if (bgmSrc !== nextSrc) {
    bgmSrc = nextSrc;
    bgm.pause();
    bgm.src = nextSrc;
    try { bgm.load(); } catch { /* ignore */ }
  }
  playBgmRobust();
};

const applyDanceAudio = () => {
  if (!bgmActive || muted) {
    bgm?.pause();
    return;
  }
  // 深層域(逆再生版が再生対象)では通常BGMを絶対に鳴らさない。ここを deepActive 非対応のままにすると、
  // setAudioMuted/setBgmVolume 後の applyDanceAudio が通常BGMを再開し、逆再生版に重なって二重再生になる
  // (社長報告: 深層で音が止まる→ミュート切替で復帰すると通常BGMが重なる)。通常BGMは止めたまま逆再生版を鳴らし切る。
  if (deepActive) {
    try { bgm?.pause(); } catch { /* ignore */ }
    playDeepRobust();
    return;
  }
  if (danceActive) {
    // 退役後は専用曲なし=基準曲のまま(danceActiveはサブ退役で実質到達不能の死蔵経路)。
    cancelDanceStop();
    setBgmTrack(bgmBaseTrack, 0);
  } else if (bgmTargetDanceLevel !== 0 && danceStopTimer === null) {
    danceStopTimer = window.setTimeout(() => {
      danceStopTimer = null;
      setBgmTrack(bgmBaseTrack, 0);
    }, 300);
  } else if (bgmTargetDanceLevel === 0) {
    setBgmTrack(bgmBaseTrack, 0);
  }
};

// ダンスの開始/終了。BGM要素1本だけを使い、戦闘曲/ダンス曲でsrcを差し替える。
export const setDanceMode = (active: boolean, level = 2) => {
  ensureBgm();
  if (active) {
    if (danceActive && level === currentDanceLevel) return;
    danceActive = true;
    cancelDanceStop(); // 直前の終了で仕込まれた遅延停止タイマーを破棄(深層進入等で applyDanceAudio に到達せず生き残り、再開直後に戦闘曲へ戻る不具合の防止)
    currentDanceLevel = level; // 退役後は曲差し替えなし(専用曲は削除済み)
  } else {
    if (!danceActive) return;
    danceActive = false;
  }
  applyBgm();
};

// ダンス曲↔サークルの開始位相合わせ用(自動アンカー)。
// 戻り値 = いま鳴っているダンス曲の currentTime=0 に対応する壁時計時刻(Date.now 基準・ms)。
// ダンス曲はメインBGM要素の src 差し替え→load()→play() のレイテンシ後に鳴り出すため、
// 「ダンス開始時刻」基準のビートグリッドだと一定オフセットでズレる。曲が実際に鳴り出した
// 瞬間にこの値でグリッド起点を1回だけ合わせ直すと、その可変レイテンシを取り除ける。
// まだ鳴り出していない(差し替え/ロード中・一時停止・先頭で停止)場合は null を返す。
export const getDanceBeatAnchorMs = (): number | null => {
  if (!bgm) return null;
  if (bgmTargetDanceLevel === 0) return null;   // ダンス曲がターゲットでない(戦闘曲のまま)
  if (bgm.paused || bgm.ended) return null;     // まだ再生していない
  if (bgm.readyState < 2) return null;          // HAVE_CURRENT_DATA 未満(デコード前)
  const ct = bgm.currentTime;                   // src差し替え直後は load() で 0 に戻る
  if (!(ct > 0)) return null;                   // 新しいダンス曲が進み始めて初めて > 0 になる
  return Date.now() - ct * 1000;
};

// Route the BGM element through the SFX AudioContext + a gain node, so we can
// actually control its volume on iOS (where HTMLAudioElement.volume is ignored)
// and balance it against the SFX. Falls back to element.volume if unavailable.
// 切り分け(v0.25.266): BGM を WebAudio(MediaElementSource)経由にすると、要素を一度掴んだ後の src 差し替えで
// 無音になる(265で再現)。ここを false にして“要素の素再生(element.volume)”にし、差し替え後に音が出るか確認。
// ?bgmroute=on を付けると従来の WebAudio ルーティングに戻す。
// ★2026-10-30(社長の iPhone 実機確認「1〜3は大丈夫」=曲の切り替えで無音にならない・亡霊で段階的に下がる・音量が効く)で既定を経路に通す方へ戻した。
// `?bgmroute=off` で素再生(element.volume)に戻せる(逃げ道)。research/WRAITH_MUTANT.md §12-5。
const BGM_USE_WEBAUDIO_ROUTING = typeof window === 'undefined' || new URLSearchParams(window.location.search).get('bgmroute') !== 'off';
const ensureBgmRouting = () => {
  if (!BGM_USE_WEBAUDIO_ROUTING) return; // 素再生(element.volume)を使う
  if (bgmRouted) return;
  const ctx = ensureSfxContext();
  ensureBgm();
  if (!ctx || !bgm) return;
  try {
    const source = ctx.createMediaElementSource(bgm);
    bgmGain = ctx.createGain();
    bgmGain.gain.value = effectiveBgmVolume();
    source.connect(bgmGain);
    bgmHitDuck = ctx.createGain();
    bgmHitDuck.gain.value = 1;
    bgmGain.connect(bgmHitDuck);
    bgmHitDuck.connect(labBgmDuck ?? ctx.destination); // FEEL_LAB: 実験室の間だけダック→ローパスを通す
    // 確認用: 曲が実際に経路へ流れているか(差し替え後の無音=v0.25.265 の事故が今も起きるか)を数値で見る。
    try { bgmAnalyser = ctx.createAnalyser(); bgmAnalyser.fftSize = 512; source.connect(bgmAnalyser); } catch { bgmAnalyser = null; }
    bgmRouted = true;
  } catch {
    // Routing unsupported — fall back to element volume (works on desktop).
    bgmRouted = false;
  }
};

// 逆再生版BGMを堅牢に再生(playBgmRobust と同方式)。準備ゾーンで先読みしていても、
// 深層inの瞬間にまだデコード未完なら play() が即時に通らないことがあるため、ready 系イベントで再試行する。
// 通常BGMは深層中 pause なので、ここが鳴らないと無音=必ず鳴らし切る。
const playDeepRobust = () => {
  if (!deepBgm || !deepActive || !bgmActive || muted) return;
  const el = deepBgm;
  const token = ++deepPlayToken;
  const tryPlay = () => {
    if (deepBgm !== el || token !== deepPlayToken || !deepActive || !bgmActive || muted) return;
    el.volume = effectiveBgmVolume();
    void el.play().catch(() => {});
  };
  tryPlay();
  const events: Array<keyof HTMLMediaElementEventMap> = ['loadeddata', 'canplay', 'canplaythrough'];
  const cleanup = () => { events.forEach(event => el.removeEventListener(event, onReady)); };
  const onReady = () => { cleanup(); tryPlay(); };
  events.forEach(event => el.addEventListener(event, onReady, { once: true }));
  window.setTimeout(cleanup, 2500);
};

// Drive the single BGM element to the current battle/dance target.
// 深層域(deepActive)では通常BGMを pause(位置保持)し、逆再生版を play する(即時切替)。
const applyBgm = () => {
  ensureBgm();
  if (!bgm) return;
  if (bgmActive && !muted) {
    resumeSfxContext();
    ensureBgmRouting();
    if (deepActive) {
      ++bgmPlayToken;          // 通常BGMの遅延playをキャンセル
      try { bgm.pause(); } catch { /* ignore */ } // 位置は保持(resume時に続きから)
      playDeepRobust();        // 逆再生版を再生(未バッファでも ready イベントで再試行)
    } else {
      try { deepBgm?.pause(); } catch { /* ignore */ }
      applyDanceAudio();
    }
  } else {
    ++bgmPlayToken;
    bgm.pause();
    try { deepBgm?.pause(); } catch { /* ignore */ }
  }
};

const ensureSfxContext = () => {
  if (typeof window === 'undefined') return null;
  if (sfxContext) return sfxContext;
  const AudioContextCtor = window.AudioContext ?? (window as WindowWithWebAudio).webkitAudioContext;
  if (!AudioContextCtor) return null;
  // v0.25.3731(車載BT「キープアライブを入れてもブチブチ」の切り分けツマミ): `?btlat=` で
  // AudioContextのlatencyHint(出力バッファの大きさ)を指定できる。BTはレイテンシが大きく、
  // 既定の'interactive'(小バッファ)だとゲーム負荷でレンダリングが間に合わない瞬間に
  // アンダーラン=ブチブチが出る端末がある。'playback'=大バッファ(SE遅延は増える)。
  // 例: ?btlat=playback / ?btlat=balanced / ?btlat=0.15(秒)。指定なし=従来どおり既定。
  let ctxOptions: AudioContextOptions | undefined;
  try {
    const latRaw = new URLSearchParams(window.location.search).get('btlat');
    if (latRaw === 'playback' || latRaw === 'balanced' || latRaw === 'interactive') ctxOptions = { latencyHint: latRaw };
    else if (latRaw && Number.isFinite(Number(latRaw)) && Number(latRaw) > 0) ctxOptions = { latencyHint: Number(latRaw) };
  } catch { /* ignore */ }
  sfxContext = ctxOptions ? new AudioContextCtor(ctxOptions) : new AudioContextCtor();
  attachAudioRouteRecovery(sfxContext);
  return sfxContext;
};

// v0.25.3729(社長報告「Bluetooth繋ぐと音が飛び飛び(断続的に接続が切れる?)」): BTイヤホン/スピーカーは
// **無音が続くとA2DPリンクを省電力で眠らせ、次の音の頭で再接続する**機種が多い。SFX(WebAudio)は
// 単発音の合間が完全無音になるため、SEのたびに再接続=音の出だしが欠けて「断続的に切れる」ように
// 聞こえる。対策: **聴感上無音の極小信号(-80dB相当・50Hz)を常時流してリンクを起こしたままにする**
// キープアライブ。スピーカー再生には聞こえない・CPUもオシレータ1本=実害なし。`?btkeep=0` で無効化。
let btKeepAliveStarted = false;
let btKeepAliveOsc: OscillatorNode | null = null;
let btKeepAliveGain: GainNode | null = null;
const startBtKeepAlive = () => {
  if (btKeepAliveStarted) return;
  if (muted) return; // ★v0.25.3731: ミュート中は流さない(下のstopBtKeepAliveと対)
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('btkeep') === '0') return;
  const ctx = sfxContext;
  if (!ctx || ctx.state !== 'running') return; // 起動はrunningになってから(ジェスチャ前のstart()は無効)
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001; // -80dB=聴感無音
    osc.frequency.value = 50;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    btKeepAliveOsc = osc;
    btKeepAliveGain = gain;
    btKeepAliveStarted = true;
  } catch { /* ignore */ }
};

// ★v0.25.3731(社長報告・車載BT「ミュートにしてもすぐ再生される」): キープアライブ信号が
// ミュートと無関係に流れ続けていた実装漏れの修正。車のヘッドユニットはストリームに信号が
// ある限り「再生中」扱いに戻るため、ミュートの意図(車側も無音・停止扱い)に反していた。
// ミュートで止め、解除で再開する(setAudioMuted連動)。
const stopBtKeepAlive = () => {
  if (!btKeepAliveStarted) return;
  try { btKeepAliveOsc?.stop(); } catch { /* ignore */ }
  try { btKeepAliveOsc?.disconnect(); } catch { /* ignore */ }
  try { btKeepAliveGain?.disconnect(); } catch { /* ignore */ }
  btKeepAliveOsc = null;
  btKeepAliveGain = null;
  btKeepAliveStarted = false;
};

const resumeSfxContext = () => {
  const context = ensureSfxContext();
  if (!context) return;
  if (context.state === 'suspended') void context.resume().then(() => startBtKeepAlive()).catch(() => {});
  else if (context.state === 'running') startBtKeepAlive();
};

// --- 音声要素を作る窓口(マナーモード対策・社長報告2026-11-08「マナーモードにしてるのにBGMなるとこある オープニングとか」) ---
// iOS は音声要素を直接鳴らすと「音楽の再生」扱いになり、消音スイッチ(マナーモード)を無視して鳴る。
// WebAudio に通した音(本編の曲・効果音)は消音スイッチに従う。そこで**音を出す音声要素は全部ここで作り、
// WebAudio に通す**(要素 → MediaElementSource → その要素専用のつまみ(GainNode) → 出口)。
// - 出口は本編の曲(bgmGain)・効果音と同じ ctx.destination。ミュート/音量スライダーの効き方は呼び手が今までどおり持つ
//   (つまみに書く値=今まで element.volume に書いていた値。窓口は掛け算を足さない=聴こえ方を変えない)。
// - 呼び手のコードは変えずに済むよう、作った要素の `volume` をつまみへ付け替える(読むとつまみの値・書くとつまみへ)。
//   要素そのものの音量は 1 に固定する(iOS は要素の音量を無視するので、つまみに移すと iPhone でも音量・フェードが効くようになる)。
// - コンテキストが止まっている時(suspended/interrupted)に通すと動き出すまで無音になる。その時は**通さず素のまま鳴らし**、
//   動き出した瞬間(statechange)に通す=オープニングが無音にならないことを最優先。
// - `createMediaElementSource` は1要素に1回しか呼べない(作り直しは新しい要素で=ここを通す)。捨てる時は releaseAudioElement。
// - 音を出さない解錠・先読み専用の要素は `{ route: false }`(通さない・つまみも付けない)。本編の曲(bgm)も
//   ensureBgmRouting が自分で通すので `{ route: false }` で作る。
// - `?bgmroute=off`(素再生の確認モード)では通さない(今までどおりの素再生)。
// - ★ミュート(音なし)にも従う(社長指示2026-11-08「ミュートボタンオープニングから押せるようにしといて」): ミュート中はつまみを0にし、
//   要素も消音にする(呼び手が書く muted は覚えておき、ミュートを解いた時に戻す)。鳴っている位置は止めない=解けば続きから聞こえる。
type ManagedAudio = { level: number; userMuted: boolean; source: MediaElementAudioSourceNode | null; gain: GainNode | null; failed: boolean };
const managedAudio = new Map<HTMLAudioElement, ManagedAudio>();
const mediaVolumeDesc = typeof HTMLMediaElement !== 'undefined'
  ? Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume') : undefined;
const mediaPlay = typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype.play : undefined;
const mediaMutedDesc = typeof HTMLMediaElement !== 'undefined'
  ? Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted') : undefined;
const setRawVolume = (el: HTMLAudioElement, v: number) => { try { mediaVolumeDesc?.set?.call(el, v); } catch { /* ignore */ } };
/** 要素の実際の消音・つまみを、呼び手の値とミュート(音なし)から書き直す。 */
const syncManagedAudio = (el: HTMLAudioElement, st: ManagedAudio) => {
  try { mediaMutedDesc?.set?.call(el, st.userMuted || muted); } catch { /* ignore */ }
  if (st.gain) st.gain.gain.value = muted ? 0 : st.level;
  else setRawVolume(el, st.level); // まだ通していない間は要素の音量(=今までどおり)
};
const routeAudioElement = (el: HTMLAudioElement) => {
  const st = managedAudio.get(el);
  if (!st || st.source || st.failed || !BGM_USE_WEBAUDIO_ROUTING) return;
  const ctx = ensureSfxContext();
  if (!ctx) return;
  if (!canRouteElementNow(BGM_USE_WEBAUDIO_ROUTING, ctx.state)) { resumeSfxContext(); return; } // 動き出したら statechange で通す
  try {
    const source = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    source.connect(gain);
    gain.connect(ctx.destination);
    st.source = source; st.gain = gain;
    setRawVolume(el, 1); // 実際の音量はつまみ(要素の音量は 1 に固定)
    syncManagedAudio(el, st);
  } catch {
    st.failed = true; // 通せない端末は素のまま(要素の音量で鳴る=今までどおり)
  }
};
/** まだ通していない要素を通す(コンテキストが動き出した時)。 */
const routePendingAudioElements = () => { for (const el of managedAudio.keys()) routeAudioElement(el); };
/** 音声要素を作る唯一の窓口(src/ 内の `new Audio(` は ESLint で止めてある)。 */
export const createAudioElement = (src?: string, opts: { route?: boolean } = {}): HTMLAudioElement => {
  // eslint-disable-next-line no-restricted-syntax -- ここが窓口
  const el = new Audio(src);
  if (opts.route === false || !mediaVolumeDesc?.get || !mediaVolumeDesc.set || !mediaMutedDesc?.set || !mediaPlay) return el;
  const st: ManagedAudio = { level: 1, userMuted: false, source: null, gain: null, failed: false };
  managedAudio.set(el, st);
  Object.defineProperty(el, 'volume', {
    configurable: true,
    get: () => st.level,
    set: (v: number) => { st.level = clampElementLevel(v, st.level); syncManagedAudio(el, st); },
  });
  Object.defineProperty(el, 'muted', {
    configurable: true,
    get: () => st.userMuted,
    set: (v: boolean) => { st.userMuted = !!v; syncManagedAudio(el, st); },
  });
  syncManagedAudio(el, st);
  el.play = () => { routeAudioElement(el); return mediaPlay.call(el); };
  routeAudioElement(el);
  return el;
};
/** 窓口で作った要素を捨てる時に呼ぶ(つまみを外す・止めるのは呼び手)。 */
export const releaseAudioElement = (el: HTMLAudioElement | null | undefined) => {
  if (!el) return;
  const st = managedAudio.get(el);
  if (!st) return;
  managedAudio.delete(el);
  try { st.source?.disconnect(); } catch { /* ignore */ }
  try { st.gain?.disconnect(); } catch { /* ignore */ }
};
/** 開発用: 窓口で作った要素の今(ヘッドレスの確認用)。 */
export const getManagedAudioDebug = () => ({
  ctx: sfxContext?.state ?? null,
  els: Array.from(managedAudio.entries()).map(([el, st]) => ({
    src: (el.currentSrc || el.src).split('/').pop() ?? '',
    paused: el.paused, muted: el.muted, rawMuted: mediaMutedDesc?.get ? !!mediaMutedDesc.get.call(el) : null, ct: +el.currentTime.toFixed(2), loop: el.loop,
    level: +st.level.toFixed(3), routed: !!st.source, gain: st.gain ? +st.gain.gain.value.toFixed(3) : null,
    rawVolume: mediaVolumeDesc?.get ? +(mediaVolumeDesc.get.call(el) as number).toFixed(3) : null, failed: st.failed,
  })),
});
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __managedAudioDebug?: () => unknown }).__managedAudioDebug = getManagedAudioDebug; // __audioDebug(本編の曲)とは別
}

// Bluetooth 等の音声ルート変更で AudioContext が中断/suspend されると SFX も BGM も止まる。
// 可視状態のときに中断を検知したら自動で復帰(resume + BGM再開)。hidden 時は省電力のため触らない。
const recoverAudioRoute = () => {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  const context = sfxContext;
  if (context && context.state !== 'running' && context.state !== 'closed') {
    void context.resume().catch(() => {});
  }
  // BGM(HTMLAudio)はルート変更で止まることがあるので再開(bgmActive/muted/deep を尊重)。
  try {
    if (deepActive) applyBgm();
    else playBgmRobust();
  } catch { /* ignore */ }
};

let audioRouteRecoveryRegistered = false;
const attachAudioRouteRecovery = (context: AudioContext) => {
  // コンテキストの状態変化(中断→可視なら復帰)。
  context.onstatechange = () => {
    const st = context.state as string; // iOS は 'interrupted' を取り得る(型外)
    if (st === 'suspended' || st === 'interrupted') recoverAudioRoute();
    else if (st === 'running') routePendingAudioElements(); // 止まっている間に作った音声要素を WebAudio へ通す(マナーモード対策)
  };
  if (audioRouteRecoveryRegistered) return;
  audioRouteRecoveryRegistered = true;
  // デバイス着脱(Bluetooth 接続/切断 等)。ルート確定後に復帰。
  try {
    navigator.mediaDevices?.addEventListener?.('devicechange', () => {
      // ルート切替が落ち着くのを少し待ってから復帰。
      setTimeout(recoverAudioRoute, 250);
    });
  } catch { /* ignore */ }
};

// どのタップ/キー入力でも音声を拾い直す保険(v0.25.2160・実機の「音楽が鳴らない/SEだけ鳴らない」対策)。
// iOSのAudioContext.resume()はユーザージェスチャ中しか効かない場面があり、また自動リロード直後や
// play()拒否(再試行窓2.2sを逃した後)はBGMが止まりっぱなしになる。ジェスチャ毎(1秒スロットル)に
// 「コンテキストresume+鳴っているべきBGMが止まっていればapplyBgm」で確実に復帰させる。
let gestureRecoveryAttached = false;
let lastGestureKickAt = 0;
const kickAudioFromGesture = () => {
  const now = Date.now();
  if (now - lastGestureKickAt < 1000) return;
  lastGestureKickAt = now;
  resumeSfxContext();
  if (bgmActive && !muted) {
    const el = deepActive ? deepBgm : bgm;
    if (el && el.paused) applyBgm();
  }
};
export const attachAudioGestureRecovery = () => {
  if (gestureRecoveryAttached || typeof document === 'undefined') return;
  gestureRecoveryAttached = true;
  document.addEventListener('pointerdown', kickAudioFromGesture, { capture: true, passive: true });
  document.addEventListener('keydown', kickAudioFromGesture, { capture: true });
};

// (旧・合成キックplayDanceKickはv0.25.1373で削除: ダンスのタップ音はサンプル再生
//  playSfx('dance-kick'/'dance-kick-just')に完全移行済みで未参照だった。)

// 無線のノイズ(ザッ…ザザッ)を合成再生。サンプル不要(ホワイトノイズ+バンドパス+途切れエンベロープ)。
// 登場会話の「無線SE」用。アセット無しで「ガガー…」っぽい途切れ音を出す。
export const playRadioStatic = () => {
  if (muted) return;
  const ctx = ensureSfxContext();
  if (!ctx) return;
  resumeSfxContext();
  const t = ctx.currentTime;
  const dur = 1.0;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1700; // 無線っぽい中域
  bp.Q.value = 0.7;
  const gain = ctx.createGain();
  const v = 0.5 * sfxVolume;
  const lo = 0.05 * sfxVolume + 0.0001;
  // 途切れる無線: ザッ→プツ→ザザッ→フェードアウト。
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(v, t + 0.04);
  gain.gain.exponentialRampToValueAtTime(lo, t + 0.30);
  gain.gain.linearRampToValueAtTime(v * 0.9, t + 0.40);
  gain.gain.exponentialRampToValueAtTime(lo, t + 0.66);
  gain.gain.linearRampToValueAtTime(v * 0.6, t + 0.74);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp);
  bp.connect(gain);
  gain.connect(ctx.destination);
  src.start(t);
  src.stop(t + dur);
};

// テープが噛んだような「ブブブ」(オープニングの色抜け・社長指示2026-10-24「音がその間ブブブとなるのも。テープのバグみたいなやつ」)。
// 合成(素材なし)。画面が飛ぶ1コマごとに音色を切り替える:
//   芯=低いのこぎり波+1オクターブ下の矩形波を歪ませ、ローパスで籠もらせる。「ブブブ」の粒は 28〜36Hz の矩形で音量を刻んで作る。
//   ヒス=白ノイズの帯域(テープの擦れ)/ハム=60・120Hz の電源のうなり(乱れの間ずっと薄く)。
//   画面が元に戻るコマ(dx=dy=0=偽の回復)は芯を落としてヒスだけ残す。強さは飛び幅に比例。
//   最後の2コマはテープが伸びるように音程が半分へ沈み、籠もっていく。映像はブツっと戻るが音は 0.12秒ほど尾を引く(慣性)。
// steps=1コマずつの長さ(ms)と飛び幅(画面の飛びと同じ刻み)。戻り値=途中で止める。
export const playTapeGlitch = (steps: readonly { ms: number; dx: number; dy: number }[]): (() => void) => {
  if (muted || !steps.length) return () => {};
  const ctx = ensureSfxContext();
  if (!ctx) return () => {};
  resumeSfxContext();
  const t0 = ctx.currentTime + 0.005;
  const total = steps.reduce((t, k) => t + k.ms, 0) / 1000;
  const TAIL = 0.12;
  const end = t0 + total + TAIL;
  const out = ctx.createGain();
  out.gain.value = 0.6 * sfxVolume;
  out.connect(ctx.destination);
  // 芯
  const shaper = ctx.createWaveShaper();
  const curve = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const x = i / 127.5 - 1; curve[i] = Math.tanh(x * 3.2); }
  shaper.curve = curve;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass'; lp.Q.value = 2.5;
  const osc = ctx.createOscillator(); osc.type = 'sawtooth';
  const sub = ctx.createOscillator(); sub.type = 'square';
  const subGain = ctx.createGain(); subGain.gain.value = 0.5;
  const gate = ctx.createGain(); gate.gain.value = 0.5;
  const lfo = ctx.createOscillator(); lfo.type = 'square';
  const lfoDepth = ctx.createGain(); lfoDepth.gain.value = 0.5;
  lfo.connect(lfoDepth); lfoDepth.connect(gate.gain);
  const coreEnv = ctx.createGain(); coreEnv.gain.setValueAtTime(0, t0);
  osc.connect(shaper); sub.connect(subGain); subGain.connect(shaper);
  shaper.connect(lp); lp.connect(gate); gate.connect(coreEnv); coreEnv.connect(out);
  // ヒス
  const nLen = Math.floor(ctx.sampleRate * 0.5);
  const nBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
  const nd = nBuf.getChannelData(0);
  for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource(); noise.buffer = nBuf; noise.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3000; bp.Q.value = 0.8;
  const hissEnv = ctx.createGain(); hissEnv.gain.setValueAtTime(0, t0);
  noise.connect(bp); bp.connect(hissEnv); hissEnv.connect(out);
  // ハム
  const humEnv = ctx.createGain();
  humEnv.gain.setValueAtTime(0, t0);
  humEnv.gain.linearRampToValueAtTime(0.12, t0 + 0.01);
  humEnv.gain.setValueAtTime(0.12, t0 + total);
  humEnv.gain.linearRampToValueAtTime(0, end);
  const hum1 = ctx.createOscillator(); hum1.frequency.value = 60;
  const hum2 = ctx.createOscillator(); hum2.frequency.value = 120;
  const hum2g = ctx.createGain(); hum2g.gain.value = 0.6;
  hum1.connect(humEnv); hum2.connect(hum2g); hum2g.connect(humEnv); humEnv.connect(out);

  // コマごとの音色(同じ音の連続と大きな跳躍を混ぜる=交互にしない)
  const FREQS = [74, 74, 61, 61, 52, 88, 86, 70, 58];
  const LPS = [1800, 1100, 2200, 900, 1500, 2000, 1300, 1700, 1400];
  const RATES = [31, 34, 28, 30, 29, 36, 33, 30, 32];
  const n = steps.length;
  let at = t0;
  steps.forEach((k, i) => {
    const len = k.ms / 1000;
    const recovering = k.dx === 0 && k.dy === 0;
    const strength = recovering ? 0 : Math.min(1, 0.35 + Math.hypot(k.dx, k.dy) / 40);
    const f = FREQS[i % FREQS.length];
    const tail = i >= n - 2; // 最後の2コマ=テープが伸びる
    if (!tail) {
      osc.frequency.setValueAtTime(f, at); sub.frequency.setValueAtTime(f / 2, at);
      lp.frequency.setValueAtTime(LPS[i % LPS.length], at);
    } else if (i === n - 2) {
      osc.frequency.setValueAtTime(f, at); sub.frequency.setValueAtTime(f / 2, at);
      lp.frequency.setValueAtTime(1400, at);
      const stretchEnd = t0 + total;
      osc.frequency.exponentialRampToValueAtTime(f * 0.5, stretchEnd); sub.frequency.exponentialRampToValueAtTime(f * 0.25, stretchEnd);
      lp.frequency.exponentialRampToValueAtTime(350, stretchEnd);
    }
    lfo.frequency.setValueAtTime(RATES[i % RATES.length], at);
    coreEnv.gain.setValueAtTime(coreEnv.gain.value, at);
    coreEnv.gain.linearRampToValueAtTime(strength, at + 0.004);
    hissEnv.gain.setValueAtTime(hissEnv.gain.value, at);
    hissEnv.gain.linearRampToValueAtTime(recovering ? 0.05 : 0.25 * strength, at + 0.004);
    at += len;
  });
  // 映像は戻っても、音は少し尾を引いて消える
  coreEnv.gain.setValueAtTime(coreEnv.gain.value, t0 + total);
  coreEnv.gain.linearRampToValueAtTime(0, end);
  hissEnv.gain.setValueAtTime(hissEnv.gain.value, t0 + total);
  hissEnv.gain.linearRampToValueAtTime(0, end);
  const srcs: AudioScheduledSourceNode[] = [osc, sub, lfo, noise, hum1, hum2];
  srcs.forEach(x => { try { x.start(t0); x.stop(end + 0.02); } catch { /* ignore */ } });
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    const now = ctx.currentTime;
    try { out.gain.cancelScheduledValues(now); out.gain.setTargetAtTime(0, now, 0.01); } catch { /* ignore */ }
    srcs.forEach(x => { try { x.stop(now + 0.05); } catch { /* ignore */ } });
  };
};

// SFXのURLにクエリを足してキャッシュバスト(同名mp3/wav差し替えでも端末が古い音を掴まないように)。
// v0.25.2161(社長承認): 旧「?v=版数」一律は毎pushで全SEのURLが変わり、更新直後に全音声の
// 再DL+再デコードが走って起動ピーク(=iOSメモリ圧kill・勝手リロードの一因)を押し上げていた。
// →ファイル内容ハッシュに変更=「差し替えたSEだけ」URLが変わる。
// v0.25.2277: そのハッシュ表を public/ 全素材へ一般化(src/config/assetUrl.ts が唯一の出どころ)。
const withVersion = (src: string) => withAssetVersion(src);

const loadSfxBuffer = (key: SfxKey) => {
  const context = ensureSfxContext();
  const config = SFX_SOURCES[key];
  if (!context || !config || sfxBuffers.has(key) || sfxLoading.has(key)) return;

  const loading = fetch(withVersion(config.src))
    .then(response => response.arrayBuffer())
    .then(data => context.decodeAudioData(data))
    .then(buffer => {
      sfxBuffers.set(key, buffer);
    })
    .catch(() => {
      // Missing or undecodable SFX should never interrupt gameplay.
    })
    .finally(() => {
      sfxLoading.delete(key);
    });
  sfxLoading.set(key, loading);
};

const warmSfxBuffers = () => {
  resumeSfxContext();
  (Object.keys(SFX_SOURCES) as SfxKey[])
    .filter(key => SFX_SOURCES[key]?.warm !== false)
    .forEach(loadSfxBuffer);
};

// ゲーム起動時に音声素材を全てダウンロードし切る。再生はしない(ジェスチャ待ち)。
// SFXバッファ + メインBGM + ダンストラックの読み込み完了を待つ Promise を返す(安全タイムアウト付き)。
const waitAudioReady = (el: HTMLAudioElement | null, timeoutMs = 12000): Promise<void> =>
  new Promise(resolve => {
    if (!el) return resolve();
    if (el.readyState >= 4) return resolve(); // HAVE_ENOUGH_DATA
    let done = false;
    const finish = () => {
      if (done) return; done = true;
      el.removeEventListener('canplaythrough', finish);
      el.removeEventListener('error', finish);
      resolve();
    };
    el.addEventListener('canplaythrough', finish, { once: true });
    el.addEventListener('error', finish, { once: true });
    try { el.load(); } catch { /* ignore */ }
    window.setTimeout(finish, timeoutMs); // ダウンロードが長引いてもローディングを止めない
  });

export const preloadAllAudio = (): Promise<void> => {
  warmSfxBuffers();
  ensureBgm();
  // ダンス曲3本のプリロードは退役に伴い削除(ファイルごと消した=起動DLも約10MB軽くなる)。
  const sfxWaits = Array.from(sfxLoading.values()).map(p => p.catch(() => {}));
  // ローディング%(社長指示v0.25.1776): 音声ぶん(メインBGM1+SFX)を登録し、
  // 1ファイル完了ごとに進める。waitAudioReady/sfxWaits は reject しない(then で十分)。
  loadProgressBegin(1 + sfxWaits.length);
  const track = <T,>(p: Promise<T>): Promise<T> => p.then(v => { loadProgressDone(); return v; });
  return Promise.all([
    track(waitAudioReady(bgm)),
    Promise.allSettled(sfxWaits.map(track)),
  ]).then(() => {});
};

export const unlockDanceAudio = () => {
  // Web/iOS Safari only: unlock likely dance BGM resources during the start tap.
  // Native app builds should remove this and use the app audio session/engine instead.
  // 一時要素は解錠専用で使い捨て。最後までミュートのままにする(pause直後に un-mute すると
  // pause が効き切る前の一瞬が鳴り、スタート時に複数曲が重なって聞こえる ← v0.25.282の代償)。
  // このタップ(更新情報の OK・はじめる)の中でコンテキストを起こしておく=直後のオープニングの音声要素を
  // WebAudio に通して鳴らせる(止まったままだと通さず素で鳴る=消音スイッチを無視する・createAudioElement 参照)。
  resumeSfxContext();
  const urls = [GAME_BGM.default, ...Object.values(REVERSE_BGM)].filter(Boolean); // ダンス曲は退役で削除済み
  for (const url of urls) {
    if (typeof Audio === 'undefined') continue;
    const el = createAudioElement(url, { route: false }); // 解錠専用(音を出さない)
    el.preload = 'auto';
    (el as HTMLVideoElement).playsInline = true;
    el.muted = true;
    el.volume = 0;
    void el.play()
      .then(() => {
        el.pause();
        try { el.currentTime = 0; } catch { /* ignore */ }
      })
      .catch(() => { /* 解錠失敗してもゲームは止めない */ });
  }
};

// タイトルBGM(title.mp3)の事前解錠(v0.25.2061): オープニング終了時の setBgmScene('menu') は
// 更新情報OKタップから約40秒後=ユーザー操作の有効期限切れ後の再生になるため、本物の bgm 要素を
// タップのジェスチャ内で作って無音再生→停止し「操作済み」にしておく(後から作った要素はモバイルで
// ブロックされ無音になる=蘇生パートの心拍SEと同じ罠・v0.25.2054)。srcもタイトル曲を先に積んでおく。
export const primeMenuBgm = () => {
  if (bgmActive) return; // 既にBGMが動いている文脈では触らない(再生中の曲を止めないため)
  ensureBgm();
  if (!bgm) return;
  if (bgmSrc !== TITLE_TRACK) {
    bgmSrc = TITLE_TRACK;
    bgmTargetSrc = TITLE_TRACK;
    bgm.src = TITLE_TRACK;
    try { bgm.load(); } catch { /* ignore */ }
  }
  // 解錠後も【ミュートのまま】置く(v0.25.2072硬化): 解除は実際に鳴らす瞬間(playBgmRobust)が行う。
  // pause前にミュートを外す実装だと、play/pauseの競合時に一瞬〜継続の音漏れが起き得る(社長報告
  // 「OK押したらBGM流れちゃう」の再発防止)。ミュートのまま停止しておけば構造的に音は出ない。
  const el = bgm;
  el.muted = true;
  void el.play()
    .then(() => { el.pause(); try { el.currentTime = 0; } catch { /* ignore */ } })
    .catch(() => { /* 解錠失敗でもゲームは止めない(実再生時にplayBgmRobustが再試行) */ });
};

// BGMを曲頭へ巻き戻す(v0.25.2104): タイトル曲が過去に再生済みだと、OP明けの setBgmScene('menu') は
// 同srcのため再ロードが走らず、停止位置(currentTime)から途中再開してしまう(社長報告「蘇生シーンの
// BGM、途中から再生されちゃう」)。OP終了側がこれを呼んでから'menu'を要求する。
export const rewindBgm = () => {
  if (!bgm) return;
  try { bgm.currentTime = 0; } catch { /* ignore */ }
};

export const isAudioMuted = () => muted;

export const getBgmVolume = () => bgmVolume;

export const getSfxVolume = () => sfxVolume;

/** 「音なし」が変わった時に呼ぶ(ミュートのボタン・オプションの「音なし」が同じ値を見続けるため)。 */
const mutedListeners = new Set<() => void>();
export const subscribeAudioMuted = (fn: () => void): (() => void) => {
  mutedListeners.add(fn);
  return () => { mutedListeners.delete(fn); };
};
export const setAudioMuted = (nextMuted: boolean) => {
  const changed = muted !== nextMuted;
  muted = nextMuted;
  persistMuted();
  managedAudio.forEach((st, el) => syncManagedAudio(el, st)); // 窓口で作った要素(オープニング・エンディング等)も即座に黙る/戻る
  applyEndingAudio();
  if (muted) stopBtKeepAlive();       // ★v0.25.3731: ミュート中はBTキープアライブも停止(車側も停止扱いへ)
  else { warmSfxBuffers(); startBtKeepAlive(); }
  applyBgm();
  applyDanceAudio();
  applyRadioLayerAudio(); // ラジオ層(ステージ2クロスフェード)もmute設定に即追従
  if (changed) mutedListeners.forEach(fn => { try { fn(); } catch { /* ignore */ } });
};

// 監視カメラ映像の「ザー」(EXクリア後の記録映像・社長指示2026-11-18「ずっとザーというSEのみ。最後プツンとカメラが切れて終わり」)。
// 素材は無いので合成: 白ノイズ(2秒をループ)を帯域で少し籠もらせ、ごく薄い電源のうなりを混ぜる。音量はSE設定に従い、
// 「音なし」は途中で切り替えても即追従する。gate(false)=カメラの切替で音がブツっと途切れる(数msで落とす=ほぼ即断・クリック防止)、
// gate(true)=次のカメラが映った瞬間に戻る(数十msの立ち上がり)。stop()=最後のプツン(即断して破棄)。
export const startCctvStatic = (): { gate: (on: boolean) => void; stop: () => void } => {
  const noop = { gate: () => {}, stop: () => {} };
  const ctx = ensureSfxContext();
  if (!ctx) return noop;
  resumeSfxContext();
  const LEVEL = 0.22;
  const out = ctx.createGain();
  out.gain.value = muted ? 0 : LEVEL * sfxVolume;
  out.connect(ctx.destination);
  const gateNode = ctx.createGain();
  gateNode.gain.value = 1;
  gateNode.connect(out);
  const len = Math.floor(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 180;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6500;
  noise.connect(hp); hp.connect(lp); lp.connect(gateNode);
  const hum = ctx.createOscillator(); hum.frequency.value = 60;
  const humG = ctx.createGain(); humG.gain.value = 0.05;
  hum.connect(humG); humG.connect(gateNode);
  const t0 = ctx.currentTime;
  try { noise.start(t0); hum.start(t0); } catch { /* ignore */ }
  const unsub = subscribeAudioMuted(() => {
    try { out.gain.setTargetAtTime(muted ? 0 : LEVEL * sfxVolume, ctx.currentTime, 0.01); } catch { /* ignore */ }
  });
  let stopped = false;
  return {
    gate: (on: boolean) => {
      if (stopped) return;
      const now = ctx.currentTime;
      try {
        gateNode.gain.cancelScheduledValues(now);
        gateNode.gain.setValueAtTime(gateNode.gain.value, now);
        gateNode.gain.linearRampToValueAtTime(on ? 1 : 0, now + (on ? 0.03 : 0.004));
      } catch { /* ignore */ }
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      unsub();
      const now = ctx.currentTime;
      try { out.gain.cancelScheduledValues(now); out.gain.setValueAtTime(out.gain.value, now); out.gain.linearRampToValueAtTime(0, now + 0.004); } catch { /* ignore */ }
      [noise, hum].forEach(x => { try { x.stop(now + 0.02); } catch { /* ignore */ } });
      window.setTimeout(() => { try { out.disconnect(); } catch { /* ignore */ } }, 200);
    },
  };
};

// ---- エンディングBGM(社長支給 2026-08-20・public/audio/ending.mp3) --------------------------
// EndingScreen のマウント中だけ専用要素で再生する。gameState==='ending' 中は App が
// setBgmScene('off') にする=通常BGM機構は停止済みで重ならない。1画面限りの一本道なので
// シーン機構(GAME_BGM)には乗せない。音量はBGMスライダー(bgmVolume)に従う。
const ENDING_BGM_TRACK = assetUrl('audio/ending.mp3');
let endingEl: HTMLAudioElement | null = null;
/** エンディング画面が曲を求めているか(ミュート中に画面へ入っても、エンディング中にミュートを解けば曲が始まる)。 */
let endingWanted = false;
const applyEndingAudio = () => {
  if (!endingWanted || muted) { if (endingEl && !endingEl.paused) { try { endingEl.pause(); } catch { /* ignore */ } } return; }
  if (!endingEl) {
    const el = createAudioElement(ENDING_BGM_TRACK);
    el.loop = true;
    el.volume = bgmVolume;
    endingEl = el;
  }
  if (endingEl.paused) void endingEl.play().catch(() => { /* 自動再生拒否は無音のまま(エンディングはタップ操作があるので稀) */ });
};
export const setEndingBgm = (on: boolean) => {
  endingWanted = on;
  if (!on) {
    if (endingEl) { try { endingEl.pause(); } catch { /* ignore */ } releaseAudioElement(endingEl); endingEl = null; }
    return;
  }
  applyEndingAudio();
};

export const setBgmVolume = (volume: number) => {
  bgmVolume = Math.max(0, Math.min(1, volume));
  try { localStorage.setItem(BGM_VOLUME_KEY, String(bgmVolume)); } catch { /* ignore */ }
  applyBgm();
  applyDanceAudio();
  applyRadioLayerAudio(); // ラジオ層もBGM音量スライダーに即追従
};

export const setSfxVolume = (volume: number) => {
  sfxVolume = Math.max(0, Math.min(1, volume));
  try { localStorage.setItem(SFX_VOLUME_KEY, String(sfxVolume)); } catch { /* ignore */ }
};

export const setBgmActive = async (nextActive: boolean) => {
  bgmActive = nextActive;
  if (bgmActive && !muted) warmSfxBuffers();
  applyBgm();
  applyDanceAudio();
  applyRadioLayerAudio(); // ラジオ層もBGM有効/無効に追従(無効化時は確実に止まる)
};

// ★EXステージのボスBGM切替(社長指示2026-08-26「EXステージは、フィルと出会うまで音楽はステージ6で。
// フィルと出会ったらフィル戦BGMに切り替えて」「切り替えるときは元のBGMをフェードアウト後に、
// フェードせずにはっきり流し始めて」・v0.25.3953)。
// 元曲をfadeOutMsで無音まで落とし切ってから、新曲を**実効音量で即**(フェードイン無し)始める。
// 呼び出しはuseGameLoop(遭遇のエッジ検知)。同じ曲への再要求・メニュー復帰(bgmActive=false)は無害。
let bossBgmFadeToken = 0;
export const crossToBossBgm = (variant: string, fadeOutMs = 800): void => {
  ensureBgm();
  const nextSrc = GAME_BGM[variant] ?? GAME_BGM.default;
  if (bgmBaseTrack === nextSrc) return; // 既に切替済み
  bgmBaseTrack = nextSrc;
  currentGameVariant = variant;
  const wasHeld = bgmSilenceHeld;
  bgmSilenceHeld = false; // 新しい曲は実効音量で鳴らす
  if (!bgm || !bgmActive || muted) { setBgmTrack(nextSrc); return; }
  const token = ++bossBgmFadeToken;
  bgmFadeBusyUntil = performance.now() + fadeOutMs; // この間は亡霊の距離の下げが音量を直に書かない(§12)
  // 無音の保持中だった時は、今の音量(0)から落とす=一度戻ってから消える段差を作らない。
  const startVol = wasHeld ? currentBgmLevel() : effectiveBgmVolume() * (danceBeatDuckActive ? DANCE_BGM_BEAT_DUCK : 1);
  const t0 = performance.now();
  const step = () => {
    if (token !== bossBgmFadeToken || !bgm) return;
    const k = Math.min(1, (performance.now() - t0) / fadeOutMs);
    const v = startVol * (1 - k);
    if (bgmGain) bgmGain.gain.value = v; else bgm.volume = v;
    if (k < 1) requestAnimationFrame(step);
    else setBgmTrack(nextSrc); // 新曲はフェード無し=playBgmRobustが実効音量で即再生(社長指示)
  };
  requestAnimationFrame(step);
};

/**
 * ★v0.25.4109(社長指示2026-09-01「**フィル戦、フィルの紹介の時にBGMをフェードアウト。
 * 紹介終わったらBGMすぐ開始**」): `crossToBossBgm` を**前半と後半に割った**もの。
 *
 * こちらは前半=**今の曲を `fadeMs` かけて無音まで落とすだけ**(曲は替えない・落とし切っても無音のまま待つ)。
 * 紹介(出現アテンション)の頭で呼び、紹介が終わった瞬間に後半 `startBossBgmNow` を呼ぶ。
 * `crossToBossBgm` と**同じトークン**を共有するので、途中でどちらかが走れば後から来た方が勝つ
 * (フェードが二重に走らない)。
 */
export const fadeOutBgmToSilence = (fadeMs = 800): void => {
  ensureBgm();
  if (!bgm || !bgmActive || muted) return;
  if (bgmSilenceHeld) return; // 既に無音で保持している(スリィエル撃破後のEX)=鳴らし直してから落とす段差を作らない
  const token = ++bossBgmFadeToken;
  bgmFadedOutToken = token; // 落とし切った後に亡霊戦の音量の戻しが曲を鳴らし直さない(§12)
  bgmFadeBusyUntil = performance.now() + fadeMs;
  const startVol = effectiveBgmVolume() * (danceBeatDuckActive ? DANCE_BGM_BEAT_DUCK : 1);
  const t0 = performance.now();
  const step = () => {
    if (token !== bossBgmFadeToken || !bgm) return;
    const k = Math.min(1, (performance.now() - t0) / Math.max(1, fadeMs));
    const v = startVol * (1 - k);
    if (bgmGain) bgmGain.gain.value = v; else bgm.volume = v;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
};

/**
 * ★今の曲を `fadeMs` かけて無音まで落とし、**次の曲が始まるまで無音のまま保持する**
 * (社長指示2026-10-14「exステージ、スリィエル倒したら一旦bgmをフェードアウト」)。
 * `fadeOutBgmToSilence` との違いは保持: 落とした後に再生の掛け直し・音量設定が走っても曲は戻らない。
 * 外れるのは `startBossBgmNow` / `crossToBossBgm` / `setBgmScene`(リトライ・メニュー復帰)。
 */
export const holdBgmSilence = (fadeMs = 3000): void => {
  ensureBgm();
  if (bgmSilenceHeld) return;
  const startVol = currentBgmLevel();
  bgmSilenceHeld = true;
  if (!bgm || !bgmActive || muted) return;
  const token = ++bossBgmFadeToken;
  bgmFadeBusyUntil = performance.now() + fadeMs;
  const t0 = performance.now();
  const step = () => {
    if (token !== bossBgmFadeToken || !bgm || !bgmSilenceHeld) return;
    const k = Math.min(1, (performance.now() - t0) / Math.max(1, fadeMs));
    const e = 1 - (1 - k) * (1 - k); // 聞こえ方は頭で大きく落ちて、尾をゆっくり引く
    const v = startVol * (1 - e);
    if (bgmGain) bgmGain.gain.value = v; else bgm.volume = v;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
};

/**
 * `fadeOutBgmToSilence` で落とした**今の曲**を、曲を替えずに実効音量へ戻す(ステージ4のジュンの変身・research/JUN_ESCORT.md)。
 * 走っているフェードはトークンで打ち切る。曲は頭から鳴らし直さない(同じ曲なら setBgmTrack が音量だけ戻す)。
 */
export const resumeBgmAfterFade = (): void => {
  ensureBgm();
  bgmSilenceHeld = false;
  ++bossBgmFadeToken;
  if (!bgmTargetSrc) return;
  setBgmTrack(bgmTargetSrc, bgmTargetDanceLevel);
};

/**
 * 後半=**次の曲を実効音量で即始める**(フェードイン無し=社長の掟「フェードせずにはっきり流し始めて」)。
 * 走っているフェードはトークンで打ち切る(無音のまま置き去りにしない)。
 * 同じ曲を指していても `setBgmTrack` → `playBgmRobust` が音量を実効値へ戻すので、
 * 「フェードで0にしたまま鳴らない」にはならない。
 */
export const startBossBgmNow = (variant: string): void => {
  ensureBgm();
  bgmSilenceHeld = false;
  const nextSrc = GAME_BGM[variant] ?? GAME_BGM.default;
  bgmBaseTrack = nextSrc;
  currentGameVariant = variant;
  ++bossBgmFadeToken; // 走っているフェードを止める
  setBgmTrack(nextSrc);
};

// 画面に応じてBGMを切替: menu=タイトル曲(public/audio/title.mp3) / game=ステージ曲 / off=停止。
// menu→game でステージ曲へ、game→menu でタイトル曲へ自動で差し替わる(applyDanceAudio が bgmBaseTrack を流す)。
// ブラウザの自動再生制限で menu の初回はユーザー操作まで鳴らないことがあるため、初回タップで再度呼ぶ。
// ★オープニング中はタイトル曲を流さない(社長報告2026-10-23「オープニングの途中でタイトルのBGM流れてきちゃう」)。
// START でオープニングと素材の読み込みが同時に始まり、読み込みが終わるとタイトルの裏でメニューへ移る(App の gameState='menu')。
// その時の setBgmScene('menu')(と、メニューの最初のタップの再生キック)がオープニングの最中にタイトル曲を鳴らしていた。
// ⇒ App がオープニングを出している間 hold を立てる。hold 中の 'menu' は保留して無音のまま、hold が外れた時に流す。
let openingBgmHold = false;
let menuBgmPending = false;
export const setOpeningBgmHold = (on: boolean): void => {
  if (on === openingBgmHold) return;
  openingBgmHold = on;
  if (!on && menuBgmPending) { menuBgmPending = false; setBgmScene('menu'); }
};

export const setBgmScene = (scene: 'menu' | 'game' | 'off', variant: string = 'default') => {
  if (scene === 'menu' && openingBgmHold) { menuBgmPending = true; return; } // オープニングが明けたら流す
  menuBgmPending = false;
  bgmSilenceHeld = false; // 場面が変わったら無音の保持は外す(リトライ・メニュー復帰で曲が戻る)
  resetWraithBattleAudio(); // 亡霊戦の下げ・声も場面が変わったら即やめる(タイトルで曲が1割から上がらない・§12)
  if (scene === 'off') { releaseDeepReverseBgm(); stopCorridorRadioMix(); void setBgmActive(false); return; }
  if (scene === 'game') {
    if (variant !== currentGameVariant) { releaseDeepReverseBgm(); stopCorridorRadioMix(); currentGameVariant = variant; }
  } else {
    releaseDeepReverseBgm(); // メニューへ戻る=ステージ離脱: 逆再生版を解放
    stopCorridorRadioMix();  // ラジオ層(ステージ2クロスフェード)も解放
  }
  bgmBaseTrack = scene === 'menu'
    ? TITLE_TRACK
    : (GAME_BGM[variant] ?? GAME_BGM.default); // ステージ別BGM(未割当はdefault=stage1)
  void setBgmActive(true);
};

// 選択ステージのBGMをブラウザキャッシュへ先読みする(ステージ開始時のロード遅延対策・社長v0.25.1568)。
// preloadAllAudio は default(=stage1)のBGMしか温めないため、非デフォルトステージ(stage3〜6/lab)は
// ステージ開始の瞬間に初めてダウンロード=BGM開始が遅延していた。開始前(startGame)にこれを呼び、
// 使い捨て要素で当該mp3をHTTPキャッシュへ落としておく(本番の bgm 要素は同URL=キャッシュから即ロード)。
let stageBgmPreloadEl: HTMLAudioElement | null = null;
let stageBgmPreloadSrc = '';
export const preloadStageBgm = (variant: string) => {
  if (typeof Audio === 'undefined') return;
  const url = GAME_BGM[variant] ?? GAME_BGM.default;
  if (url === stageBgmPreloadSrc) return; // 同一曲は再先読みしない
  stageBgmPreloadSrc = url;
  if (stageBgmPreloadEl) { try { stageBgmPreloadEl.pause(); } catch { /* ignore */ } } // 前の先読み要素を解放(pauseはフェッチを中断しない)
  const el = createAudioElement(url, { route: false }); // 先読み専用(音を出さない)
  el.preload = 'auto';
  (el as HTMLVideoElement).playsInline = true;
  el.muted = true;
  try { el.load(); } catch { /* ignore */ }
  stageBgmPreloadEl = el; // フェッチ完了までGCで消えないよう参照を保持(次の先読みで置き換わる)
};

// --- 深層域BGM(逆再生版)切替 ----------------------------------------------
// 準備ゾーンで先読み(pause)→深層inで play/pause トグル。クロスフェード無し・無音ほぼ無し。
// 現在ステージに逆再生版が無ければ(lab等)すべて no-op。
const reverseSrcForVariant = (): string | null => REVERSE_BGM[currentGameVariant] ?? null;

// 準備ゾーン進入: 逆再生版を生成&ロードして pause(バッファ確保)。同 src なら何もしない。
export const prepareDeepReverseBgm = () => {
  if (typeof Audio === 'undefined') return;
  const src = reverseSrcForVariant();
  if (!src) return;
  if (deepBgm && deepBgmSrc === src) return;
  releaseDeepReverseBgm();
  deepBgmSrc = src;
  deepBgm = createAudioElement(src);
  deepBgm.loop = true;          // 深層滞在が長い前提=ループ
  deepBgm.preload = 'auto';
  (deepBgm as HTMLVideoElement).playsInline = true;
  deepBgm.volume = effectiveBgmVolume();
  try { deepBgm.load(); } catch { /* ignore */ } // pause のまま待機(明示playしない)
};

// 深層 in: 通常BGMを pause(位置保持) + 逆再生版 play(即時切替)。
export const enterDeepReverseBgm = () => {
  if (deepActive) return;
  if (!deepBgm) prepareDeepReverseBgm();
  if (!deepBgm) return; // 逆再生版が無いステージ
  deepActive = true;
  applyBgm();
};

// 深層 out(準備ゾーンへ): 逆再生版 pause + 通常BGM resume(続きから)。
export const exitDeepReverseBgm = () => {
  if (!deepActive) return;
  deepActive = false;
  applyBgm();
};

// 準備ゾーンより浅く戻る: 逆再生版を stop/解放(メモリ開放)。
export const releaseDeepReverseBgm = () => {
  const wasDeep = deepActive;
  deepActive = false;
  if (deepBgm) {
    try { deepBgm.pause(); } catch { /* ignore */ }
    try { deepBgm.removeAttribute('src'); deepBgm.load(); } catch { /* ignore */ }
    releaseAudioElement(deepBgm);
    deepBgm = null;
  }
  deepBgmSrc = '';
  if (wasDeep) applyBgm(); // 深層中に解放されたら通常BGMへ戻す
};

// 社長決定(v0.25.1566): **PEAK時はBGMを変えない**=PEAK重ねBGM(peak-layer.mp3=紅き夜/関所で鳴る打楽器)を
// **既定OFF**にする。理由=peak-layerは通常BGMに重ねる「2本目のHTMLAudio同時再生」で、この端末(iOS Safari)では
// 描画を引っかからせる(紅き夜が最初から重い原因=v0.25.1563で実証。ENGINEERING_NOTES音声節参照)。既定でBGMは
// PEAK/紅き夜でも通常のまま(重ね無し・ダッキング無し)。`?peaklayer=1`で従来の重ねを試聴可(A/B用に温存)。
const PEAK_LAYER_DISABLED = typeof window === 'undefined' || new URLSearchParams(window.location.search).get('peaklayer') !== '1';
const PEAK_LAYER_VOLUME = 0.9; // 社長指示: 0.55→0.9(+64%)
const PEAK_BGM_DUCK = 0.4;      // PEAK中は通常BGMを落とす(社長指示・v0.25.1290=0.65→さらに下げてほしいとの追加指示で0.4へ)。レイヤーのフェードと同時にランプ。
const PEAK_LAYER_FADE_MS = 700;

const ensurePeakLayer = (): HTMLAudioElement | null => {
  if (peakLayerEl) return peakLayerEl;
  if (typeof Audio === 'undefined') return null;
  const el = createAudioElement(PEAK_LAYER_TRACK);
  // v0.25.1375(社長指示「ピークは1回転だけ」): ループさせず1周で終える。PEAK窓(通常コマ)が
  // 続いていても打楽器は1回きり。自然終了時はBGMダッキングを滑らかに戻す(戻さないと
  // 打楽器なしのままBGMだけ小さい状態がコマ終端まで続いてしまう)。
  el.loop = false;
  el.addEventListener('ended', () => { fadePeakLayer(0, 1); });
  el.preload = 'auto';
  (el as HTMLVideoElement).playsInline = true;
  el.volume = 0;
  peakLayerEl = el;
  return el;
};

// 現在の bgmDuck/radioMix を通常/深層BGMへ即時適用(PEAKフェード中に毎ステップ呼ぶ。
// setCorridorRadioMix からも呼ぶ)。実効音量の計算は effectiveBgmVolume() の1箇所に集約。
const applyDuckedBgmVolume = () => {
  const v = effectiveBgmVolume();
  if (bgmGain) bgmGain.gain.value = v;
  else if (bgm) bgm.volume = v;
  if (deepBgm) deepBgm.volume = v;
};

const fadePeakLayer = (target: number, duckTarget: number) => {
  const el = peakLayerEl;
  if (!el) return;
  if (peakLayerFadeTimer != null) { clearInterval(peakLayerFadeTimer); peakLayerFadeTimer = null; }
  const steps = 14;
  const start = el.volume;
  const startDuck = bgmDuck;
  let i = 0;
  peakLayerFadeTimer = window.setInterval(() => {
    i++;
    const t = i / steps;
    el.volume = Math.max(0, Math.min(1, start + (target - start) * t));
    bgmDuck = startDuck + (duckTarget - startDuck) * t;
    applyDuckedBgmVolume();
    if (i >= steps) {
      el.volume = target;
      bgmDuck = duckTarget;
      applyDuckedBgmVolume();
      if (peakLayerFadeTimer != null) { clearInterval(peakLayerFadeTimer); peakLayerFadeTimer = null; }
      if (target <= 0) { try { el.pause(); } catch { /* ignore */ } }
    }
  }, PEAK_LAYER_FADE_MS / steps);
};

// active: 襲撃(台本の関所フェーズ)中か紅き月中か。呼び出し側(useGameLoop)が判定を持つ。
// 通常BGMを止めずに重ね、同時にBGMを少しダッキング(社長要望: PEAK突入/終了を体で感じさせる)。
export const setPeakLayer = (active: boolean) => {
  if (PEAK_LAYER_DISABLED) return; // ?peaklayer=0 診断: 重ねBGMを一切鳴らさない(起動時フラグ=最初から未再生)
  const shouldPlay = active && !muted && bgmActive;
  if (shouldPlay !== peakLayerActive) {
    peakLayerActive = shouldPlay;
    const el = ensurePeakLayer();
    if (!el) { bgmDuck = 1; applyDuckedBgmVolume(); return; }
    if (shouldPlay) {
      try { el.currentTime = 0; } catch { /* ignore */ } // 1回転仕様: 各PEAK窓の頭から鳴らし直す
      void el.play().catch(() => { /* ignore: unlocks on next user gesture like other tracks */ });
      fadePeakLayer(PEAK_LAYER_VOLUME * bgmVolume * wraithBgmDuck, PEAK_BGM_DUCK);
    } else {
      fadePeakLayer(0, 1);
    }
  } else if (shouldPlay && peakLayerEl && peakLayerFadeTimer == null) {
    peakLayerEl.volume = PEAK_LAYER_VOLUME * bgmVolume * wraithBgmDuck; // 稼働中の音量スライダー変更・亡霊戦の下げに追従
  }
};

// --- ステージ2(屋外ラボ廊下)専用: 通常BGM→廊下BGMのクロスフェード -----------------------------
// 社長指示: ゴール資料と反対方面(=idolの居る方向)へ進むほど、中盤くらいに差し掛かったら通常BGMから
// オープニングの廊下BGM(op-corridor.mp3。OpeningScene.tsx の WALK_AUDIO と同じ素材を再利用=新規素材なし)
// へ距離に比例してクロスフェードする。混合比 t は useGameLoop 側が labRadioMixT(純関数)で計算して渡す。
// `?labradio=0` で今日までの挙動(通常BGMのみ)に固定できる(フォールバック)。
const CORRIDOR_RADIO_TRACK = assetUrl('audio/op-corridor.mp3');
const LAB_RADIO_DISABLED = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('labradio') === '0';
let radioLayerEl: HTMLAudioElement | null = null;
let lastAppliedRadioMix = 0; // setCorridorRadioMix の書き込みスキップ判定用(直近に適用した値)
// アイドル戦の間だけ、裏のアイドルBGM(ラジオ層)を少し上げる倍率(社長指示2026-10-20「アイドル戦始まったら裏のアイドルBGM少しだけ音量上げて」)。
// 1=通常。呼び手(useGameLoop)が慣性つきで寄せた値を渡す。音量は 1 を超えない。
let radioBoost = 1;
let lastAppliedRadioBoost = 1;

const ensureRadioLayer = (): HTMLAudioElement | null => {
  if (radioLayerEl) return radioLayerEl;
  if (typeof Audio === 'undefined') return null;
  const el = createAudioElement(CORRIDOR_RADIO_TRACK);
  el.loop = true;
  el.preload = 'auto';
  (el as HTMLVideoElement).playsInline = true;
  el.volume = 0;
  radioLayerEl = el;
  return el;
};

// ステージ2に入った時点で裏で読み込んでおく(社長報告2026-10-24「アイドル方面のBGMが流れ始めるのが遅い」)。
// 以前は混ざり始める位置に着いてから初めて読み込みを始めていたので、ダウンロードが終わるまで鳴らなかった。
export const primeCorridorRadio = (): void => {
  if (LAB_RADIO_DISABLED || radioLayerEl) return;
  const el = ensureRadioLayer();
  try { el?.load(); } catch { /* ignore */ }
};

// ラジオ層の再生/停止と音量を現在の radioMix/bgmVolume/mute/bgmActive から再計算する。
// setCorridorRadioMix だけでなく、mute切替・音量スライダー・BGM有効化の各経路からも呼び、
// 「スライダーを動かしたら即反映」を保証する(社長指示)。
const applyRadioLayerAudio = () => {
  if (radioMix > 0 && bgmActive && !muted) {
    const el = ensureRadioLayer();
    if (!el) return;
    el.volume = Math.min(1, radioMix * bgmVolume * radioBoost);
    if (el.paused) void el.play().catch(() => { /* ignore: unlocks on next user gesture like other tracks */ });
  } else if (radioLayerEl) {
    try { radioLayerEl.pause(); } catch { /* ignore */ }
  }
};

// ラン終了/シーン切替/ステージ2以外で確実に止める(取り残して鳴り続けない)。setBgmScene の
// releaseDeepReverseBgm と同じ呼び出し箇所で面倒を見る。
export const stopCorridorRadioMix = (): void => {
  radioMix = 0;
  lastAppliedRadioMix = 0;
  applyDuckedBgmVolume();
  if (radioLayerEl) { try { radioLayerEl.pause(); } catch { /* ignore */ } }
};

// t=0: ラジオ層pause、通常BGMはそのまま。0<t<=1: ラジオ層をt*bgmVolumeでloop再生しつつ、通常BGM側は
// effectiveBgmVolume() の (1-radioMix) 項で自動的に (1-t) 倍になる(通常BGM音量計算の出どころは
// effectiveBgmVolume() の1箇所のみ)。t の変化が0.02未満ならvolume書き込みをスキップする(呼び出し側
// のuseGameLoopは毎フレーム呼ぶため、端末によっては毎フレームの HTMLMediaElement.volume 書き込みが
// 重い対策)。ただし0への遷移(資料側へ歩いた/ステージ離脱)は閾値を待たず即時反映する。
export const setCorridorRadioMix = (t: number): void => {
  const next = LAB_RADIO_DISABLED ? 0 : Math.max(0, Math.min(1, t));
  if (next === lastAppliedRadioMix) return;
  if (next !== 0 && Math.abs(next - lastAppliedRadioMix) < 0.02) return;
  lastAppliedRadioMix = next;
  radioMix = next;
  applyDuckedBgmVolume(); // 通常BGM(+深層逆再生版)の実効音量を1箇所の計算で更新
  applyRadioLayerAudio();
};

/** アイドル戦の間の、裏のアイドルBGMの倍率(1=通常)。変化が小さい時は書き込まない(毎フレーム呼ばれる)。 */
export const setCorridorRadioBoost = (b: number): void => {
  const next = Math.max(1, Math.min(2, b));
  if (Math.abs(next - lastAppliedRadioBoost) < 0.01 && !(next === 1 && lastAppliedRadioBoost !== 1)) return;
  lastAppliedRadioBoost = next;
  radioBoost = next;
  applyRadioLayerAudio();
};

// 電池対策: 裏(タブ/アプリ非表示)に回ったら BGM を一時停止し、復帰で再開(scene状態は保持)。
// HTMLAudioElement は hidden でも鳴り続け電池を食うため明示停止。SFXのAudioContextは
// ブラウザが hidden で自動 suspend するので復帰時に resume するだけ。
export const setAudioSuspended = (suspended: boolean) => {
  if (suspended) {
    try { bgm?.pause(); } catch { /* ignore */ }
    try { deepBgm?.pause(); } catch { /* ignore */ } // 深層域の逆再生版も止める(電池対策)
    try { peakLayerEl?.pause(); } catch { /* ignore */ }
    try { radioLayerEl?.pause(); } catch { /* ignore */ }
  } else {
    resumeSfxContext();
    if (deepActive) applyBgm();   // 深層中は逆再生版を再開(通常BGMは pause のまま)
    else playBgmRobust();         // bgmActive/muted を尊重して通常BGM復帰
    // 1回転仕様: 1周鳴り終えた後(ended)にタブ復帰しても再演奏しない(途中中断だけ再開する)。
    if (peakLayerActive && peakLayerEl && !peakLayerEl.ended) { try { void peakLayerEl.play().catch(() => {}); } catch { /* ignore */ } }
    applyRadioLayerAudio(); // radioMix>0のまま復帰していれば再開
  }
};

// ダンスタイム中はリズムに乗りやすいよう近接ダメージ音(スラッシュ/メレー)を鳴らさない。
const DANCE_MUTED_SFX = new Set<SfxKey>(['slash-damage', 'melee']);

// gainMult: 距離減衰など、その1回の再生だけ音量を倍率調整したい時に渡す(既定1)。0以下なら鳴らさない。
// durationMsOverride: その1回の再生だけ再生長を上書き(例: リロードSEを武器のリロード時間で止める)。
// 指定時は config.maxDurationMs より優先。fadeOutMs が設定されていれば終端が丸まる(ブツ切り防止)。
// 戦闘の手触り②(連続撃破の段): 撃破SEのピッチ倍率の出どころ。store→audio は静的importできない(循環)ので、
// useGameLoop が起動時に「今の段のピッチ」を返す関数を登録する。未登録(テスト等)=等倍。
let killChainSfxRateSource: (() => number) | null = null;
export const registerKillChainSfxRate = (fn: () => number) => { killChainSfxRateSource = fn; };

export const playSfx = (key: SfxKey, gainMult = 1, durationMsOverride?: number, rateMult = 1) => {
  if (muted) return;
  if (gainMult <= 0) return;
  // 格闘のレバーガードで受け切った直後は、被弾音を鳴らさない(ガードの音だけ・utils/leverGuardStamp)。
  if (key === 'player-damage' && leverGuardHurtMuted(Date.now())) return;
  if (danceActive && DANCE_MUTED_SFX.has(key)) return;
  const config = SFX_SOURCES[key];
  if (!config) return;

  const now = typeof window === 'undefined' ? Date.now() : (window.performance?.now() ?? Date.now());
  const lastPlayedAt = sfxLastPlayedAt.get(key) ?? 0;
  if (config.minIntervalMs && now - lastPlayedAt < config.minIntervalMs) return;

  const context = ensureSfxContext();
  if (!context) return;
  resumeSfxContext();

  const buffer = sfxBuffers.get(key);
  if (!buffer) {
    loadSfxBuffer(key);
    return;
  }

  sfxLastPlayedAt.set(key, now);
  if (import.meta.env.DEV && typeof window !== 'undefined') { // 開発用: 鳴らした SE の記録(ヘッドレスの確認用・本番には入らない)
    const w = window as unknown as { __sfxLog?: { key: string; gain: number; at: number }[] };
    (w.__sfxLog ??= []).push({ key, gain: +(gainMult).toFixed(3), at: Math.round(now) });
    if (w.__sfxLog.length > 200) w.__sfxLog.shift();
  }
  const source = context.createBufferSource();
  const gain = context.createGain();
  source.buffer = buffer;
  source.playbackRate.value = (config.playbackRate ?? 1) * rateMult;
  gain.gain.value = (config.volume ?? 1) * sfxVolume * gainMult;
  source.connect(gain);
  gain.connect(labOut(context)); // FEEL_LAB: 実験室の間だけローパスを通す(外では context.destination そのもの)

  const offset = Math.min(config.startAt ?? 0, Math.max(0, buffer.duration - 0.001));
  const capMs = durationMsOverride ?? config.maxDurationMs;
  const duration = capMs
    ? Math.min(capMs / 1000, Math.max(0.001, buffer.duration - offset))
    : undefined;

  // 長尺SEのフェードアウト: 再生終端(duration か曲尾)へ向けて fadeOutMs でゲインを0へ。
  if (config.fadeOutMs) {
    const playLen = duration ?? Math.max(0.001, buffer.duration - offset);
    const fade = Math.min(config.fadeOutMs / 1000, playLen);
    const peak = (config.volume ?? 1) * sfxVolume * gainMult;
    const t0 = context.currentTime;
    gain.gain.setValueAtTime(peak, t0 + Math.max(0, playLen - fade));
    gain.gain.linearRampToValueAtTime(0, t0 + playLen);
  }

  try {
    if (duration) {
      source.start(0, offset, duration);
    } else {
      source.start(0, offset);
    }
  } catch {
    // Ignore playback failures; gameplay must stay responsive.
  }
};

// 同じSEを、遅らせ・音程・音量を変えて重ねて鳴らす(社長指示2026-11-06 近接の命中音)。
// 間引き(minIntervalMs)は**束ごと**に1回だけ見る=重ねの2層目以降が自分の間引きで消えない。
export const playSfxLayers = (
  key: SfxKey, layers: readonly { delayMs: number; rate: number; gain: number; maxMs?: number }[],
  // ignoreInterval: 同じ音の間引き(minIntervalMs)を見ない。同じ当たりの1発目を鳴らした直後に、ずらした続きの層を予約する時だけ
  // (まとめて当てた時の命中音・utils/multiHitFeel)。層の数は呼び手が上限で切る。
  opts?: { ignoreInterval?: boolean },
) => {
  if (muted || layers.length === 0) return;
  if (danceActive && DANCE_MUTED_SFX.has(key)) return;
  const config = SFX_SOURCES[key];
  if (!config) return;
  const now = typeof window === 'undefined' ? Date.now() : (window.performance?.now() ?? Date.now());
  const lastPlayedAt = sfxLastPlayedAt.get(key) ?? 0;
  if (!opts?.ignoreInterval && config.minIntervalMs && now - lastPlayedAt < config.minIntervalMs) return;
  const context = ensureSfxContext();
  if (!context) return;
  resumeSfxContext();
  const buffer = sfxBuffers.get(key);
  if (!buffer) { loadSfxBuffer(key); return; }
  sfxLastPlayedAt.set(key, now);
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    const w = window as unknown as { __sfxLog?: { key: string; gain: number; at: number }[] };
    for (const l of layers) (w.__sfxLog ??= []).push({ key, gain: +(l.gain).toFixed(3), at: Math.round(now + l.delayMs) });
    if ((w.__sfxLog?.length ?? 0) > 200) w.__sfxLog!.splice(0, w.__sfxLog!.length - 200);
  }
  const offset = Math.min(config.startAt ?? 0, Math.max(0, buffer.duration - 0.001));
  const capMs = config.maxDurationMs;
  const duration = capMs ? Math.min(capMs / 1000, Math.max(0.001, buffer.duration - offset)) : undefined;
  for (const l of layers) {
    if (l.gain <= 0) continue;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = (config.playbackRate ?? 1) * l.rate;
    gain.gain.value = (config.volume ?? 1) * sfxVolume * l.gain;
    source.connect(gain);
    gain.connect(labOut(context)); // FEEL_LAB
    const at = context.currentTime + Math.max(0, l.delayMs) / 1000;
    // 層ごとに長さを切る(重ねの2層目以降は頭の当たりだけ)。切る所は短くフェードしてプツッと鳴らさない。
    const len = l.maxMs ? Math.min(l.maxMs / 1000, duration ?? Math.max(0.001, buffer.duration - offset)) : duration;
    if (l.maxMs && len) {
      const peak = gain.gain.value;
      const fade = Math.min(0.06, len * 0.5);
      gain.gain.setValueAtTime(peak, at + len - fade);
      gain.gain.linearRampToValueAtTime(0, at + len);
    }
    try {
      if (len) source.start(at, offset, len); else source.start(at, offset);
    } catch { /* 再生失敗はゲームを止めない */ }
  }
};

// ダンスビートB方式(v0.25.1339): 指定した AudioContext 時刻に予約再生する。playSfx とほぼ同じ経路
// (バッファ/ゲイン/接続)だが、即時(start(0,...))ではなく指定時刻に start する点だけが違う。
// minIntervalMs のスロットル/sfxLastPlayedAt 更新はしない(呼び出し側=danceBeat.tsが「次の1拍だけ」
// 予約するため二重発火はそもそも起きない。スロットルを混ぜるとむしろ正規の拍を落としかねない)。
export const playSfxAt = (key: SfxKey, atCtxTime: number) => {
  if (muted) return;
  const config = SFX_SOURCES[key];
  if (!config) return;
  const context = ensureSfxContext();
  if (!context) return;
  resumeSfxContext();
  const buffer = sfxBuffers.get(key);
  if (!buffer) { loadSfxBuffer(key); return; }
  const source = context.createBufferSource();
  const gain = context.createGain();
  source.buffer = buffer;
  source.playbackRate.value = config.playbackRate ?? 1;
  gain.gain.value = (config.volume ?? 1) * sfxVolume;
  source.connect(gain);
  gain.connect(context.destination);
  const offset = Math.min(config.startAt ?? 0, Math.max(0, buffer.duration - 0.001));
  const when = Math.max(context.currentTime, atCtxTime); // 過去時刻はcurrentTimeへクランプ(即時再生)
  try {
    source.start(when, offset);
  } catch {
    // Ignore playback failures; gameplay must stay responsive.
  }
};

// ダンスビートB方式: 呼び出し側(useGameLoop)はDate.now基準の壁時計時刻(リングと同じ時計)だけを
// 持てばよく、AudioContext時刻への変換はここに閉じ込める(音声内部実装をuseGameLoopへ漏らさない)。
// 変換は呼ぶたびにやり直す(壁時計とオーディオクロックの緩やかなドリフトを蓄積させないため)。
export const scheduleDanceBeatKick = (beatAtMs: number) => {
  const context = ensureSfxContext();
  if (!context) return;
  const ctxTime = context.currentTime + (beatAtMs - Date.now()) / 1000;
  playSfxAt('dance-kick', ctxTime);
};

// ジャスト吸着(社長指示2026-08-20): JUST成功音を「入力の瞬間」ではなく「その拍の時刻」に予約する。
// 早めのタップでも成功音が拍ぴったりに鳴る(=メトロノームと同時に重なって太い1発に聞こえる)。
// 過去時刻は playSfxAt が currentTime へクランプ=遅れたタップは従来どおり即時。
export const scheduleDanceJustKick = (beatAtMs: number) => {
  const context = ensureSfxContext();
  if (!context) return;
  const ctxTime = context.currentTime + (beatAtMs - Date.now()) / 1000;
  playSfxAt('dance-kick-just', ctxTime);
};

// --- Hurricane rumble: a continuous low "ゴゴゴゴ" bed that runs only while a
// whip-hurricane (or reaper suction) is active. The source clip is ~2.4s, so a
// hard native loop pulses at the seam. Instead we crossfade OVERLAPPING voices:
// each voice fades in while the previous fades out, so the tail of one loop
// overlaps the head of the next for a seamless bed (社長要望: 終わりかけに次の
// ループを重ねる). A short look-ahead timer schedules voices a little before they
// are needed; it only runs while active (event-bounded), so cost is negligible.
// Driven every frame from useGameLoop with the current boolean; idempotent so it
// starts/stops on the transition only.
type HurricaneVoice = { source: AudioBufferSourceNode; gain: GainNode; endsAt: number };
let hurricaneActive = false;
let hurricaneVoices: HurricaneVoice[] = [];
let hurricaneTimer: number | null = null;
let hurricaneNextStartAt = 0;            // context-time the next voice should begin
const HURRICANE_VOLUME = 0.7;
const HURRICANE_CROSSFADE = 0.6;         // tail/head overlap per loop (s)
const HURRICANE_SCHED_AHEAD = 1.0;       // queue voices this far ahead (s)

// Schedule one overlapping voice starting at startAt. Returns how far to advance
// the next voice start (loopLen − crossfade), or null if the buffer isn't ready.
const scheduleHurricaneVoice = (context: AudioContext, startAt: number): number | null => {
  const buffer = sfxBuffers.get('hurricane');
  if (!buffer) { loadSfxBuffer('hurricane'); return null; }
  const dur = buffer.duration;
  const xf = Math.min(HURRICANE_CROSSFADE, dur / 2);
  const vol = HURRICANE_VOLUME * sfxVolume;
  const source = context.createBufferSource();
  const gain = context.createGain();
  source.buffer = buffer;
  source.connect(gain);
  gain.connect(context.destination);
  // Fade in over the crossfade, hold, then fade the tail out so the next voice
  // (which starts xf before this one ends) covers the seam.
  gain.gain.setValueAtTime(0, startAt);
  gain.gain.linearRampToValueAtTime(vol, startAt + xf);
  gain.gain.setValueAtTime(vol, startAt + dur - xf);
  gain.gain.linearRampToValueAtTime(0, startAt + dur);
  try { source.start(startAt); source.stop(startAt + dur + 0.05); } catch { /* ignore */ }
  hurricaneVoices.push({ source, gain, endsAt: startAt + dur });
  return dur - xf;
};

const pumpHurricane = () => {
  hurricaneTimer = null;
  if (!hurricaneActive) return;
  const context = ensureSfxContext();
  if (!context) { hurricaneTimer = window.setTimeout(pumpHurricane, 120); return; }
  resumeSfxContext();
  const now = context.currentTime;
  hurricaneVoices = hurricaneVoices.filter(v => v.endsAt > now - 0.1); // drop finished
  if (hurricaneNextStartAt < now) hurricaneNextStartAt = now;
  let guard = 0;
  while (hurricaneNextStartAt < now + HURRICANE_SCHED_AHEAD && guard++ < 8) {
    const advance = scheduleHurricaneVoice(context, hurricaneNextStartAt);
    if (advance == null) { hurricaneTimer = window.setTimeout(pumpHurricane, 100); return; } // buffer not ready: retry
    hurricaneNextStartAt += advance;
  }
  hurricaneTimer = window.setTimeout(pumpHurricane, 200);
};

const stopHurricaneNode = () => {
  const context = sfxContext;
  const voices = hurricaneVoices;
  hurricaneVoices = [];
  hurricaneNextStartAt = 0;
  if (hurricaneTimer != null) { clearTimeout(hurricaneTimer); hurricaneTimer = null; }
  if (context) {
    const now = context.currentTime;
    for (const v of voices) {
      try { v.gain.gain.cancelScheduledValues(now); v.gain.gain.setTargetAtTime(0, now, 0.12); } catch { /* ignore */ }
      try { v.source.stop(now + 0.45); } catch { /* ignore */ }
    }
  } else {
    for (const v of voices) { try { v.source.stop(); } catch { /* ignore */ } }
  }
};

export const setHurricaneRumble = (active: boolean) => {
  const shouldPlay = active && !muted;
  if (shouldPlay === hurricaneActive) return; // idempotent: cheap per-frame no-op
  hurricaneActive = shouldPlay;
  if (shouldPlay) { hurricaneNextStartAt = 0; pumpHurricane(); }
  else stopHurricaneNode();
};

// --- Heartbeat bed: 瀕死(低HP)中だけ回す心音ループ(社長提供・約1.4s)。
// v0.25.1290: クロスフェード重ね方式(ハリケーン流)だと、リズム素材の拍が重なって
// 「ブブブブ」と連打に化ける(社長報告)ため、ネイティブループ1本(source.loop=true)+
// gainのフェードイン/アウトに変更。心音は拍の隙間があるので継ぎ目は自然に馴染む。
// useGameLoop から毎フレーム bool で駆動、idempotent なので遷移時だけ実処理が走る。
let heartbeatActive = false;
let heartbeatSource: AudioBufferSourceNode | null = null;
let heartbeatGain: GainNode | null = null;
let heartbeatStartTimer: number | null = null;
const HEARTBEAT_VOLUME = 0.3;  // ★v0.25.5069(社長裁定2026-10-16・C3「心音を小さく」): 0.55→0.3。縁の滲みが主役・心音は添える
const HEARTBEAT_FADE_S = 0.25;
// 事実として: v0.25.1567 の社長決定は**既定OFF**(「重くはないが、これもいらない」。連続ループの Web Audio バッファ=地雷候補)。
// ★v0.25.5069(社長裁定2026-10-16・まとめHTML C3「はい」=縁を濃く・脈を速く・**心音を小さく添える**)で**既定ON**へ戻した
//   (音量 0.3・体力の段で再生速度が上がる=`setHeartbeatLoop(active, rate)`)。`?heartbeat=0` で切れる(診断)。
//   v0.25.5033 のA/Bで「peak/心音はBGM遅延に無罪」が確定しているので、地雷の疑いは晴れている。
const HEARTBEAT_DISABLED = typeof window === 'undefined' || new URLSearchParams(window.location.search).get('heartbeat') === '0';

const startHeartbeatSource = () => {
  heartbeatStartTimer = null;
  if (!heartbeatActive || heartbeatSource) return;
  const context = ensureSfxContext();
  if (!context) { heartbeatStartTimer = window.setTimeout(startHeartbeatSource, 150); return; }
  resumeSfxContext();
  const buffer = sfxBuffers.get('heartbeat');
  if (!buffer) { loadSfxBuffer('heartbeat'); heartbeatStartTimer = window.setTimeout(startHeartbeatSource, 120); return; }
  const source = context.createBufferSource();
  const gain = context.createGain();
  source.buffer = buffer;
  source.loop = true; // 1本だけをネイティブループ(重ね無し=拍が二重にならない)
  source.connect(gain);
  gain.connect(labOut(context)); // FEEL_LAB
  const now = context.currentTime;
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(HEARTBEAT_VOLUME * sfxVolume, now + HEARTBEAT_FADE_S);
  try { source.start(now); } catch { /* ignore */ }
  heartbeatSource = source;
  heartbeatGain = gain;
  source.playbackRate.value = heartbeatRate; // 始動時点の段の速さで鳴り始める
  heartbeatAnchor = { t: now, pos: 0, rFrom: heartbeatRate, rTo: heartbeatRate };
};

// ---- 心音の再生位置(画面の赤い縁を音の「ドクン」に合わせる・社長指示2026-12-03「心拍に合わせて赤く脈打たせて」) ----
// 再生速度は applyHeartbeatRate が setTargetAtTime(時定数 HEARTBEAT_RATE_TAU_S)で寄せるので、位置はその指数の寄り方を積分して出す。
const HEARTBEAT_RATE_TAU_S = 0.25;
let heartbeatAnchor: { t: number; pos: number; rFrom: number; rTo: number } | null = null;
const heartbeatPosAt = (a: { t: number; pos: number; rFrom: number; rTo: number }, t: number): number => {
  const dt = Math.max(0, t - a.t);
  return a.pos + a.rTo * dt + (a.rFrom - a.rTo) * HEARTBEAT_RATE_TAU_S * (1 - Math.exp(-dt / HEARTBEAT_RATE_TAU_S));
};
const heartbeatRateAt = (a: { t: number; rFrom: number; rTo: number }, t: number): number =>
  a.rTo + (a.rFrom - a.rTo) * Math.exp(-Math.max(0, t - a.t) / HEARTBEAT_RATE_TAU_S);
/**
 * 心音ループの「今、耳に届いている」位置(素材の頭からの ms・0..素材の長さ)。鳴っていなければ null。
 * 出力の遅れ(outputLatency+baseLatency)を引く=画面の脈が音より先走らない。
 */
export const getHeartbeatSampleMs = (): number | null => {
  const context = sfxContext;
  const a = heartbeatAnchor;
  const buf = heartbeatSource?.buffer;
  if (!context || !a || !heartbeatSource || !buf || !(buf.duration > 0)) return null;
  const lat = (context.outputLatency || 0) + (context.baseLatency || 0);
  const pos = heartbeatPosAt(a, context.currentTime - lat);
  return ((pos % buf.duration) + buf.duration) % buf.duration * 1000;
};

const stopHeartbeatNode = () => {
  if (heartbeatStartTimer != null) { clearTimeout(heartbeatStartTimer); heartbeatStartTimer = null; }
  const context = sfxContext;
  const source = heartbeatSource;
  const gain = heartbeatGain;
  heartbeatSource = null;
  heartbeatGain = null;
  heartbeatAnchor = null;
  if (!source) return;
  if (context && gain) {
    const now = context.currentTime;
    try { gain.gain.cancelScheduledValues(now); gain.gain.setTargetAtTime(0, now, 0.12); } catch { /* ignore */ }
    try { source.stop(now + 0.45); } catch { /* ignore */ }
  } else {
    try { source.stop(); } catch { /* ignore */ }
  }
};

// active: 瀕死(低HP)状態か。呼び出し側(useGameLoop)が閾値判定を持つ(音声側は判定を持たない)。
// OFFは300msの猶予付き(ポーズ/回復瞬間の1フレームのチラつきでループを殺して再始動→連打化しない)。
// 猶予中にONへ戻れば同じソースをそのまま継続(新ソースを作らない)。
let heartbeatStopTimer: number | null = null;
let heartbeatRate = 1;
/** 再生速度(=鼓動の速さ)を体力の段に合わせる。走っている源へは滑らかに(0.25秒)寄せる=段を跨いだ瞬間に拍が跳ばない。 */
const applyHeartbeatRate = () => {
  const context = ensureSfxContext();
  if (!context || !heartbeatSource) return;
  const now = context.currentTime;
  if (heartbeatAnchor) heartbeatAnchor = { t: now, pos: heartbeatPosAt(heartbeatAnchor, now), rFrom: heartbeatRateAt(heartbeatAnchor, now), rTo: heartbeatRate };
  try { heartbeatSource.playbackRate.setTargetAtTime(heartbeatRate, now, HEARTBEAT_RATE_TAU_S); } catch { heartbeatSource.playbackRate.value = heartbeatRate; if (heartbeatAnchor) heartbeatAnchor.rFrom = heartbeatRate; }
};
export const setHeartbeatLoop = (active: boolean, rate = 1) => {
  if (HEARTBEAT_DISABLED) return; // ?heartbeat=0 診断: 心音ループを一切鳴らさない(連続バッファ地雷の切り分け)
  const shouldPlay = active && !muted;
  if (shouldPlay) {
    if (heartbeatStopTimer != null) { clearTimeout(heartbeatStopTimer); heartbeatStopTimer = null; }
    if (rate !== heartbeatRate) { heartbeatRate = rate; applyHeartbeatRate(); }
    if (heartbeatActive) return; // idempotent: cheap per-frame no-op
    heartbeatActive = true;
    startHeartbeatSource();
  } else {
    if (!heartbeatActive || heartbeatStopTimer != null) return;
    heartbeatStopTimer = window.setTimeout(() => {
      heartbeatStopTimer = null;
      heartbeatActive = false;
      stopHeartbeatNode();
    }, 300);
  }
};

// --- 英雄(変異)の蹄(research/MUTANT_HERO.md §7-2)。動いている間だけ鳴るループ。心音と同じ「ネイティブループ1本+gain」。
// gain=距離減衰(画面外の遠くは0)×速さ。rate=歩き0.8 / 駆け足1.0。毎フレーム呼んでよい(値が変わった時だけ ramp)。
const HERO_GALLOP_LOOP_END_S = 3.74; // 支給 3.84秒の末尾約0.1秒は無音=ループの継ぎ目で拍が抜けないよう手前で折り返す
let heroGallopSource: AudioBufferSourceNode | null = null;
let heroGallopGain: GainNode | null = null;
let heroGallopLast = { gain: -1, rate: -1 };
export const setHeroGallop = (gainMult: number, rate = 1): void => {
  const want = muted ? 0 : Math.max(0, Math.min(1, gainMult));
  const context = sfxContext ?? (want > 0 ? ensureSfxContext() : null);
  if (!context) return;
  if (want <= 0.001) {
    if (heroGallopSource && heroGallopGain) {
      const now = context.currentTime;
      try { heroGallopGain.gain.cancelScheduledValues(now); heroGallopGain.gain.setTargetAtTime(0, now, 0.15); } catch { /* ignore */ }
      const src = heroGallopSource;
      try { src.stop(now + 0.6); } catch { /* ignore */ }
      heroGallopSource = null; heroGallopGain = null; heroGallopLast = { gain: -1, rate: -1 };
    }
    return;
  }
  if (!heroGallopSource) {
    const buffer = sfxBuffers.get('hero-gallop');
    if (!buffer) { loadSfxBuffer('hero-gallop'); return; }
    resumeSfxContext();
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = Math.min(buffer.duration, HERO_GALLOP_LOOP_END_S);
    source.connect(gain);
    gain.connect(context.destination);
    gain.gain.setValueAtTime(0, context.currentTime);
    try { source.start(); } catch { /* ignore */ }
    heroGallopSource = source; heroGallopGain = gain;
  }
  const vol = want * 0.9 * sfxVolume;
  if (Math.abs(vol - heroGallopLast.gain) > 0.02 && heroGallopGain) {
    try { heroGallopGain.gain.setTargetAtTime(vol, context.currentTime, 0.12); } catch { /* ignore */ }
    heroGallopLast.gain = vol;
  }
  if (Math.abs(rate - heroGallopLast.rate) > 0.02 && heroGallopSource) {
    try { heroGallopSource.playbackRate.setTargetAtTime(rate, context.currentTime, 0.15); } catch { /* ignore */ }
    heroGallopLast.rate = rate;
  }
};

// --- ステージ2の変異塊が体を引きずる音(社長支給2026-10-19「塊が近いと流れてくる体を引きずる音。遠いと小さくなり、鳴らなくなる」)。
// 蹄と同じ「ネイティブループ1本+gain」。gain=距離減衰×這う速さ(呼び手=labCrawlerTick)。毎フレーム呼んでよい。
// ★呼ばれなくなったら(ポーズ・別画面・出撃の終わり・塊が消えた)約0.3秒で自分からフェードして止まる(番犬)=止め忘れが無い。
let crawlerDragSource: AudioBufferSourceNode | null = null;
let crawlerDragGain: GainNode | null = null;
let crawlerDragLast = -1;
let crawlerDragWatchdog: number | null = null;
const stopCrawlerDrag = () => {
  if (crawlerDragWatchdog != null) { clearTimeout(crawlerDragWatchdog); crawlerDragWatchdog = null; }
  const context = sfxContext;
  const src = crawlerDragSource, gain = crawlerDragGain;
  crawlerDragSource = null; crawlerDragGain = null; crawlerDragLast = -1;
  if (!src) return;
  if (context && gain) {
    const now = context.currentTime;
    try { gain.gain.cancelScheduledValues(now); gain.gain.setTargetAtTime(0, now, 0.15); } catch { /* ignore */ }
    try { src.stop(now + 0.6); } catch { /* ignore */ }
  } else {
    try { src.stop(); } catch { /* ignore */ }
  }
};
export const setCrawlerDrag = (gainMult: number): void => {
  const want = muted ? 0 : Math.max(0, Math.min(1, gainMult));
  if (want <= 0.001) { stopCrawlerDrag(); return; }
  const context = sfxContext ?? ensureSfxContext();
  if (!context) return;
  if (!crawlerDragSource) {
    const buffer = sfxBuffers.get('crawler-drag');
    if (!buffer) { loadSfxBuffer('crawler-drag'); return; }
    resumeSfxContext();
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    source.connect(gain);
    gain.connect(context.destination);
    gain.gain.setValueAtTime(0, context.currentTime);
    try { source.start(); } catch { /* ignore */ }
    crawlerDragSource = source; crawlerDragGain = gain;
  }
  const vol = want * 0.9 * sfxVolume;
  if (Math.abs(vol - crawlerDragLast) > 0.02 && crawlerDragGain) {
    try { crawlerDragGain.gain.setTargetAtTime(vol, context.currentTime, 0.2); } catch { /* ignore */ }
    crawlerDragLast = vol;
  }
  if (crawlerDragWatchdog != null) clearTimeout(crawlerDragWatchdog);
  crawlerDragWatchdog = window.setTimeout(() => { crawlerDragWatchdog = null; stopCrawlerDrag(); }, 300);
};

// --- ステージ2の帰り道の亡霊の声(社長指示2026-10-24「資料拾った後、塊が登場したらループ再生。塊が消えたら音も消す」)。
// 引きずる音と同じ「ネイティブループ1本+gain+番犬」。0..1 を毎フレーム渡す(呼び手=labCrawlerTick)。0 か呼ばれなくなったらフェードして止まる。
// mp3 は頭と尻に無音の詰め物が入るので、鳴っている区間だけを loopStart/loopEnd に取る(つなぎ目で途切れない)。
let escapeGhostSource: AudioBufferSourceNode | null = null;
let escapeGhostGain: GainNode | null = null;
let escapeGhostLast = -1;
let escapeGhostWatchdog: number | null = null;
const audibleSpan = (buffer: AudioBuffer): { start: number; end: number } => {
  const ch = buffer.getChannelData(0);
  const TH = 0.0008;
  let a = 0, b = ch.length - 1;
  while (a < b && Math.abs(ch[a]) < TH) a++;
  while (b > a && Math.abs(ch[b]) < TH) b--;
  if (b - a < buffer.sampleRate) return { start: 0, end: buffer.duration };
  return { start: a / buffer.sampleRate, end: (b + 1) / buffer.sampleRate };
};
const stopEscapeGhost = () => {
  if (escapeGhostWatchdog != null) { clearTimeout(escapeGhostWatchdog); escapeGhostWatchdog = null; }
  const context = sfxContext;
  const src = escapeGhostSource, gain = escapeGhostGain;
  escapeGhostSource = null; escapeGhostGain = null; escapeGhostLast = -1;
  if (!src) return;
  if (context && gain) {
    const now = context.currentTime;
    try { gain.gain.cancelScheduledValues(now); gain.gain.setTargetAtTime(0, now, 0.35); } catch { /* ignore */ }
    try { src.stop(now + 1.6); } catch { /* ignore */ }
  } else {
    try { src.stop(); } catch { /* ignore */ }
  }
};
export const setEscapeGhost = (gainMult: number): void => {
  const want = muted ? 0 : Math.max(0, Math.min(1, gainMult));
  if (want <= 0.001) {
    // 起動時には読まない(warm:false・長い素材)。ステージ2の間は 0 で呼ばれ続けるので、ここで先に読んでおく。
    if (!sfxBuffers.has('escape-ghost') && sfxContext) loadSfxBuffer('escape-ghost');
    stopEscapeGhost(); return;
  }
  const context = sfxContext ?? ensureSfxContext();
  if (!context) return;
  if (!escapeGhostSource) {
    const buffer = sfxBuffers.get('escape-ghost');
    if (!buffer) { loadSfxBuffer('escape-ghost'); return; }
    resumeSfxContext();
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    const span = audibleSpan(buffer);
    source.loopStart = span.start; source.loopEnd = span.end;
    source.connect(gain);
    gain.connect(context.destination);
    gain.gain.setValueAtTime(0, context.currentTime);
    try { source.start(0, span.start); } catch { /* ignore */ }
    escapeGhostSource = source; escapeGhostGain = gain;
  }
  const vol = want * (SFX_SOURCES['escape-ghost']?.volume ?? 0.7) * sfxVolume;
  if (Math.abs(vol - escapeGhostLast) > 0.02 && escapeGhostGain) {
    // 出だしはじわっと(慣性)・絞る側は呼び手の減衰に素直に付いていく。
    const tau = escapeGhostLast < 0 ? 0.6 : 0.2;
    try { escapeGhostGain.gain.setTargetAtTime(vol, context.currentTime, tau); } catch { /* ignore */ }
    escapeGhostLast = vol;
  }
  if (escapeGhostWatchdog != null) clearTimeout(escapeGhostWatchdog);
  escapeGhostWatchdog = window.setTimeout(() => { escapeGhostWatchdog = null; stopEscapeGhost(); }, 300);
};

// ---- 亡霊に近づいた時の音(research/WRAITH_MUTANT.md §12・§12-3) ----
// 社長指示2026-10-30「近づくと徐々にBGMがフェードアウトしていき(距離に応じて)、代わりにSEがフェードインしてくる。花とかと連動した距離間」。
// 毎フレーム setWraithAudioMix(mix) を呼ぶ(mix=0..1・wraithScript.wraithAudioMix=亡霊との距離)。BGM は mix に比例して約1割まで下がり、
// 2本の声は mix に比例して上がる。2本は交互に鳴らし、次は前の音の鳴っている部分が終わる少し前から重ねる(後ろの長い無音を待たない)。
// 呼ばれなくなったら(アンマウント等)見張りが自分で止める(setEscapeGhost と同じ型)。
const WRAITH_BGM_DUCK = 0.1;
const WRAITH_MIX_TAU_S = 0.5;  // mix の追従(距離が急に変わっても音がパッと変わらない)
const WRAITH_LAYER_OVERLAP_S = 0.9;
// 1本目は人の声として聞こえる voice。次を入れる時刻は1本ずつ耳で決めた値(鳴らし始めからの秒・クリエイティブ監査#12)。
const WRAITH_LAYER_KEYS: readonly SfxKey[] = ['wraith-voice', 'wraith-swell'];
const WRAITH_LAYER_NEXT_S: Readonly<Record<string, number>> = { 'wraith-swell': 4.0, 'wraith-voice': 5.6 };
let wraithMix = 0;
let wraithMixAt = 0;
let wraithBattleOn = false; // 声の層が立っているか
let wraithLayerGain: GainNode | null = null;
let wraithLayerPan: StereoPannerNode | null = null;
let wraithLayerVol = -1;
let wraithLayerSources: AudioBufferSourceNode[] = [];
let wraithLayerNextAt = 0;   // 次の音を鳴らし始める AudioContext の時刻
let wraithLayerIdx = 0;
let wraithWatchdog: number | null = null;
/**
 * iPhone/iPad は音声要素の音量の書き込みを無視する(BGM は素再生=element.volume)=近さに比例した下げが効かない
 * (社長報告2026-10-30「対策室の亡霊、BGM ずっと鳴ってる。ボリュームも変わらず」)。その端末だけ、近づいたら曲を消し離れたら戻す
 * (社長裁定2026-10-30「iPhoneは近づくと消す」)。`?iosbgm=1` で PC でもこの扱いにできる(確認用)。
 */
const FORCE_IOS_BGM = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('iosbgm') === '1';
const VOLUME_LOCKED = typeof navigator !== 'undefined' && (
  isVolumeLockedDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints ?? 0) || FORCE_IOS_BGM);
/**
 * 曲の要素を消音にすると、iOS は「音楽を再生中」の扱いを外し、効果音(WebAudio)まで消音スイッチ(マナーモード)に従って
 * 黙る(社長報告2026-10-30「亡霊戦の音の消え方がおかしい。すべての音が消える。そして出たりもする」)。
 * 消す前に音の扱いを「再生」に固定する(Safari 17〜 の navigator.audioSession)。固定できない端末では曲を消さない
 * (=鳴りっぱなしの方が、全部の音が消えるよりまし)。
 */
const holdPlaybackSession = (): boolean => {
  if (FORCE_IOS_BGM) return true; // 確認用(PC には音の扱いの切り替えが無い)
  const sess = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (!sess) return false;
  try {
    if (sess.type !== 'playback') { sess.type = 'playback'; playbackSessionHeld = true; }
    return sess.type === 'playback';
  } catch { return false; }
};
/** holdPlaybackSession で「再生」に固定したか(戻すのはこちらで固定した時だけ)。 */
let playbackSessionHeld = false;
/** 亡霊戦で曲を戻した/場面を離れた時、音の扱いを「周りの音」(消音スイッチに従う)へ戻す。`?bgmroute=off` では戻さない(setAmbientAudioSession が何もしない)。 */
const releasePlaybackSession = () => {
  if (!playbackSessionHeld) return;
  playbackSessionHeld = false;
  setAmbientAudioSession();
};
let wraithIosBgmMuted = false;
const applyWraithIosMute = (on: boolean) => {
  if (!on) releasePlaybackSession();
  if (on === wraithIosBgmMuted) { if (bgm && on && !bgm.muted) bgm.muted = true; return; }
  wraithIosBgmMuted = on;
  if (bgm) bgm.muted = on;
};
/** 鳴っている部分(約 -40dB より大きい所)。後ろの残響の薄い尾は「鳴っている」に数えない=次の音を前倒しで重ねる基準。 */
const wraithAudibleSpan = (buffer: AudioBuffer): { start: number; end: number } => {
  const ch = buffer.getChannelData(0);
  const TH = 0.01; // 約 -40dB(実測: 2本とも尾の残響はこれより小さい)
  let a = 0, b = ch.length - 1;
  while (a < b && Math.abs(ch[a]) < TH) a++;
  while (b > a && Math.abs(ch[b]) < TH) b--;
  if (b - a < buffer.sampleRate) return { start: 0, end: buffer.duration };
  return { start: a / buffer.sampleRate, end: (b + 1) / buffer.sampleRate };
};
/** BGM の倍率を書く。ボス曲・無音へのフェードの最中/無音へ落とし切っている間は書かない(次にどこかが実効音量を引いた時に効く・監査 A5)。 */
const writeWraithBgmDuck = () => {
  if (performance.now() < bgmFadeBusyUntil || bossBgmFadeToken === bgmFadedOutToken || bgmSilenceHeld) return;
  applyDuckedBgmVolume();
  if (peakLayerActive && peakLayerEl && peakLayerFadeTimer == null) peakLayerEl.volume = PEAK_LAYER_VOLUME * bgmVolume * wraithBgmDuck;
};
const stopWraithLayers = (tailS: number) => {
  if (!wraithBattleOn) return;
  wraithBattleOn = false;
  const context = sfxContext, gain = wraithLayerGain, srcs = wraithLayerSources;
  wraithLayerGain = null; wraithLayerSources = []; wraithLayerPan = null; wraithLayerVol = -1;
  if (context && gain) {
    const now = context.currentTime;
    try { gain.gain.cancelScheduledValues(now); gain.gain.setTargetAtTime(0, now, tailS / 3); } catch { /* ignore */ }
    for (const src of srcs) { try { src.stop(now + tailS + 0.5); } catch { /* ignore */ } }
  }
};
/** 場面の切り替え・アンマウント: BGM の下げを即やめ、声を止める。 */
export const resetWraithBattleAudio = (): void => {
  if (wraithWatchdog != null) { clearTimeout(wraithWatchdog); wraithWatchdog = null; }
  wraithMix = 0; wraithMixAt = 0;
  if (wraithBgmDuck !== 1) { wraithBgmDuck = 1; writeWraithBgmDuck(); }
  applyWraithIosMute(false);
  stopWraithLayers(0.25);
};
/**
 * 毎フレーム呼ぶ。mix=亡霊との近さ(0=遠い/居ない・1=すぐそば)。hold=ポーズ中(レベルアップ含む)は今の混ざり具合のまま保ち、
 * 新しい声を予約しない(鳴っている1本は鳴り切る)。pan=亡霊の左右(声を寄せる)。
 */
/** 開発用: 亡霊の音の今の状態(ヘッドレスの確認用)。 */
export const getWraithAudioDebug = () => ({ mix: wraithMix, duck: wraithBgmDuck, layers: wraithBattleOn, effective: effectiveBgmVolume(), bgmActive, muted, busy: performance.now() < bgmFadeBusyUntil, fadedOut: bossBgmFadeToken === bgmFadedOutToken, held: bgmSilenceHeld, elVol: bgm ? +bgm.volume.toFixed(3) : null, elMuted: bgm ? bgm.muted : null, locked: VOLUME_LOCKED, routed: bgmRouted, paused: bgm ? bgm.paused : null, src: bgmSrc, ct: bgm ? +bgm.currentTime.toFixed(2) : null, rs: bgm ? bgm.readyState : null, rms: bgmSignalRms(), gain: bgmGain ? +bgmGain.gain.value.toFixed(3) : null });
export const setWraithAudioMix = (mix: number, hold = false, pan = 0): void => {
  const nowP = performance.now();
  const dt = wraithMixAt === 0 ? 0 : Math.min(0.2, (nowP - wraithMixAt) / 1000);
  wraithMixAt = nowP;
  if (wraithWatchdog != null) clearTimeout(wraithWatchdog);
  // 呼ばれなくなったら(画面を離れた・アンマウント)戻す。カットインや一瞬の重い処理で毎フレームが途切れても戻さないよう長めに待つ
  // (旧0.4秒=カットインのたびに BGM が一気に戻っていた・社長報告2026-10-30「BGMもなりっぱなし」)。
  wraithWatchdog = window.setTimeout(() => { wraithWatchdog = null; resetWraithBattleAudio(); }, 3000);
  if (hold) { if (sfxContext && wraithBattleOn) wraithLayerNextAt = Math.max(wraithLayerNextAt, sfxContext.currentTime + 0.6); return; }
  const target = muted ? 0 : Math.max(0, Math.min(1, mix));
  wraithMix += (target - wraithMix) * (1 - Math.exp(-dt / WRAITH_MIX_TAU_S));
  if (target === 0 && wraithMix < 0.003) wraithMix = 0;
  // BGM は近さに比例して下がる(1 → 約1割)。
  const duck = 1 - (1 - WRAITH_BGM_DUCK) * wraithMix;
  if (Math.abs(duck - wraithBgmDuck) > 0.002 || (duck === 1 && wraithBgmDuck !== 1)) { wraithBgmDuck = duck; writeWraithBgmDuck(); }
  if (VOLUME_LOCKED && !bgmRouted) { const want = wraithBgmMuteNext(wraithIosBgmMuted, wraithMix); applyWraithIosMute(want && (wraithIosBgmMuted || holdPlaybackSession())); }
  // 素材は遠いうちに読む(長い素材=起動時には読まない)。
  if (sfxContext) for (const k of WRAITH_LAYER_KEYS) if (!sfxBuffers.has(k)) loadSfxBuffer(k);
  if (wraithMix < 0.005) { stopWraithLayers(0.6); return; }
  const context = sfxContext ?? ensureSfxContext();
  if (!context) return;
  if (!wraithBattleOn) {
    wraithBattleOn = true;
    resumeSfxContext();
    const gain = context.createGain();
    // 亡霊の左右に軽く寄せる(周りを回っているのが耳で分かる・クリエイティブ監査#13)。
    const panner = typeof context.createStereoPanner === 'function' ? context.createStereoPanner() : null;
    if (panner) { gain.connect(panner); panner.connect(context.destination); } else gain.connect(context.destination);
    gain.gain.setValueAtTime(0, context.currentTime);
    wraithLayerGain = gain; wraithLayerSources = []; wraithLayerPan = panner; wraithLayerVol = -1;
    wraithLayerNextAt = context.currentTime + 0.05; wraithLayerIdx = 0;
  }
  // 声の大きさ=SE の音量×近さ(SE の音量を途中で変えても追従・クリエイティブ監査#15)。左右は亡霊の位置へ(ゆっくり)。
  const vol = sfxVolume * wraithMix;
  if (wraithLayerGain && Math.abs(wraithLayerVol - vol) > 0.005) { try { wraithLayerGain.gain.setTargetAtTime(vol, context.currentTime, 0.15); } catch { /* ignore */ } wraithLayerVol = vol; }
  if (wraithLayerPan) { try { wraithLayerPan.pan.setTargetAtTime(Math.max(-0.6, Math.min(0.6, pan)), context.currentTime, 0.3); } catch { /* ignore */ } }
  // 次の音の予約(鳴らし始めの0.5秒前に組む)。読み込み前なら待つ。
  if (wraithLayerGain && context.currentTime >= wraithLayerNextAt - 0.5) {
    const key = WRAITH_LAYER_KEYS[wraithLayerIdx % WRAITH_LAYER_KEYS.length];
    const buffer = sfxBuffers.get(key);
    if (buffer) {
      const src = context.createBufferSource();
      const g = context.createGain();
      g.gain.value = SFX_SOURCES[key]?.volume ?? 0.8;
      src.buffer = buffer;
      src.connect(g); g.connect(wraithLayerGain);
      const span = wraithAudibleSpan(buffer);
      const at = Math.max(context.currentTime, wraithLayerNextAt);
      // 毎回少しだけ揺らす(鳴らし始めの位置・速さ±3%・次を入れる時刻)=周期が耳に残らない(クリエイティブ監査#10)。
      const rate = 0.97 + Math.random() * 0.06;
      src.playbackRate.value = rate;
      try { src.start(at, span.start + Math.random() * 0.25); } catch { /* ignore */ }
      src.onended = () => { wraithLayerSources = wraithLayerSources.filter(q => q !== src); };
      wraithLayerSources.push(src);
      const nextS = WRAITH_LAYER_NEXT_S[key] ?? Math.max(1, span.end - span.start - WRAITH_LAYER_OVERLAP_S);
      wraithLayerNextAt = at + (nextS + (Math.random() - 0.5) * 0.5) / rate;
      wraithLayerIdx++;
    }
  }
};

/**
 * 遠くから鳴る音(ステージ2・utils/labDistantSound.ts が時刻と遠さを決める)。音量・ローパス(遠いほどこもる)・左右・速さを付けて1回鳴らす。
 * cue を渡さずに呼ぶと素材の読み込みだけする(最初の1回を取りこぼさないため・毎フレーム呼んでよい)。
 * baseKey に種類の束があれば(DISTANT_VARIANTS)、cue.variant でその中の1本を選ぶ。
 */
const DISTANT_VARIANTS: Partial<Record<SfxKey, readonly SfxKey[]>> = {
  'lab-distant': ['lab-distant', 'lab-distant-2', 'lab-distant-3'],
};
export const playDistantSfx = (baseKey: SfxKey, cue?: { gain: number; pan: number; lowpassHz: number; rate: number; variant?: number }): void => {
  const context = sfxContext ?? ensureSfxContext();
  if (!context) return;
  const pool = DISTANT_VARIANTS[baseKey] ?? [baseKey];
  if (!cue) { for (const k of pool) if (!sfxBuffers.has(k)) loadSfxBuffer(k); return; }
  const key = pool[Math.max(0, Math.min(pool.length - 1, cue.variant ?? 0))];
  const buffer = sfxBuffers.get(key);
  if (!buffer) { loadSfxBuffer(key); return; }
  if (muted || cue.gain <= 0) return;
  const config = SFX_SOURCES[key];
  const now = typeof window === 'undefined' ? Date.now() : (window.performance?.now() ?? Date.now());
  if (config?.minIntervalMs && now - (sfxLastPlayedAt.get(key) ?? 0) < config.minIntervalMs) return;
  sfxLastPlayedAt.set(key, now);
  resumeSfxContext();
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = cue.rate;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cue.lowpassHz;
  const gain = context.createGain();
  gain.gain.value = (config?.volume ?? 1) * sfxVolume * cue.gain;
  source.connect(filter);
  filter.connect(gain);
  let last: AudioNode = gain;
  if (typeof context.createStereoPanner === 'function') {
    const pan = context.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, cue.pan));
    gain.connect(pan);
    last = pan;
  }
  last.connect(labOut(context)); // FEEL_LAB
  try { source.start(0); } catch { /* ignore */ }
};

// Random zombie death grunt on a kill. A shared throttle stops mass deaths
// (e.g. a spray of bullets) from stacking into a wall of grunts.
const ENEMY_DEATH_KEYS: SfxKey[] = ['zombie-1', 'zombie-2', 'zombie-3', 'zombie-4'];
const ENEMY_DEATH_MIN_INTERVAL_MS = 70;
let lastEnemyDeathAt = 0;

export const playEnemyDeath = () => {
  if (muted) return;
  const now = window.performance?.now() ?? Date.now();
  if (now - lastEnemyDeathAt < ENEMY_DEATH_MIN_INTERVAL_MS) return;
  lastEnemyDeathAt = now;
  const key = ENEMY_DEATH_KEYS[Math.floor(Math.random() * ENEMY_DEATH_KEYS.length)];
  // 連続撃破の段が上がるほど半音ずつ高く(combatFeel.killChainSfxRate・1発ごとに±3%揺れる)。数字を出さずに音で伝える。
  playSfx(key, 1, undefined, killChainSfxRateSource ? killChainSfxRateSource() : 1);
};

// DEV限定の診断窓口(ヘッドレスで「曲が止まったか」を読む・2026-10-14)。本番には出ない。
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__audioDebug = () => ({
    held: bgmSilenceHeld, active: bgmActive, muted,
    gain: bgmGain ? bgmGain.gain.value : null, vol: bgm?.volume ?? null, paused: bgm?.paused ?? null, src: bgmSrc,
    deep: deepActive, deepVol: deepBgm?.volume ?? null, deepPaused: deepBgm?.paused ?? null, radio: radioMix,
  });
}

// ---------------------------------------------------------------------------------------------
// 先行ダック(本編・utils/hitFeel.ts の値・呼び手は utils/hitFeelTick): 重い一撃・カウンター・強個体/ボス級へのとどめで曲を一瞬下げる。
// ---------------------------------------------------------------------------------------------
/** 曲を depth まで一瞬で下げ、保持して、慣性つきで戻す(秒ではなく ms)。WebAudio の経路が無い時(?bgmroute=off 等)は何もしない。 */
export const duckBgmForHit = (depth: number, attackMs: number, holdMs: number, releaseMs: number): void => {
  const ctx = sfxContext;
  if (!ctx || !bgmHitDuck) return;
  const g = bgmHitDuck.gain, t = ctx.currentTime;
  try {
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(depth, t + attackMs / 1000);
    g.setValueAtTime(depth, t + (attackMs + holdMs) / 1000);
    g.setTargetAtTime(1, t + (attackMs + holdMs) / 1000, releaseMs / 3000); // 指数で戻る(約 releaseMs で戻り切る)
  } catch { /* ignore */ }
};

// ---------------------------------------------------------------------------------------------
// FEEL_LAB 手触り実験室(utils/feelLab.ts の値)。消す時はこの節と labOut/labLp/labBgmDuck の行を消す。
// ---------------------------------------------------------------------------------------------
/** 実験室の音の経路を作る/外す(idempotent)。外す時は曲を出口へ直に繋ぎ直す。 */
export const setFeelLabAudio = (on: boolean): void => {
  const ctx = on ? ensureSfxContext() : sfxContext;
  if (!ctx) return;
  if (on) {
    if (labLp) return;
    labLp = ctx.createBiquadFilter();
    labLp.type = 'lowpass';
    labLp.frequency.value = 20000;
    labLp.Q.value = 0.7;
    labLp.connect(ctx.destination);
    labBgmDuck = ctx.createGain();
    labBgmDuck.gain.value = 1;
    labBgmDuck.connect(labLp);
    const bgmTail = bgmHitDuck ?? bgmGain;
    if (bgmTail) { try { bgmTail.disconnect(); } catch { /* ignore */ } bgmTail.connect(labBgmDuck); }
  } else {
    if (!labLp) return;
    const bgmTail = bgmHitDuck ?? bgmGain;
    if (bgmTail) { try { bgmTail.disconnect(); } catch { /* ignore */ } bgmTail.connect(ctx.destination); }
    try { labBgmDuck?.disconnect(); labLp.disconnect(); } catch { /* ignore */ }
    labLp = null;
    labBgmDuck = null;
  }
};
/** 先行ダック: 曲を depth まで一瞬で下げ、保持して、慣性つきで戻す(秒ではなく ms)。 */
export const feelLabDuckBgm = (depth: number, attackMs: number, holdMs: number, releaseMs: number): void => {
  const ctx = sfxContext;
  if (!ctx || !labBgmDuck) return;
  const g = labBgmDuck.gain, t = ctx.currentTime;
  try {
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(depth, t + attackMs / 1000);
    g.setValueAtTime(depth, t + (attackMs + holdMs) / 1000);
    g.setTargetAtTime(1, t + (attackMs + holdMs) / 1000, releaseMs / 3000); // 指数で戻る(約 releaseMs で戻り切る)
  } catch { /* ignore */ }
};
/** 被弾のこもり: 全部の音を hz のローパスへ落とし、保持して、慣性つきで開く。 */
export const feelLabHurtLowpass = (hz: number, holdMs: number, releaseMs: number, openHz: number): void => {
  const ctx = sfxContext;
  if (!ctx || !labLp) return;
  const f = labLp.frequency, t = ctx.currentTime;
  try {
    f.cancelScheduledValues(t);
    f.setValueAtTime(f.value, t);
    f.exponentialRampToValueAtTime(hz, t + 0.02);
    f.setValueAtTime(hz, t + 0.02 + holdMs / 1000);
    f.exponentialRampToValueAtTime(openHz, t + 0.02 + (holdMs + releaseMs) / 1000);
  } catch { /* ignore */ }
};
