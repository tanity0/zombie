import React, { useState } from 'react';
import { useGameStore, subWeaponDisplayName, isBrawlerMode } from '../store/gameStore';
import { shallow } from 'zustand/shallow';
import { rafTimeout } from '../utils/rafTimeout';
import { formatTime } from '../utils/renderUtils';
import { hasWeaponIcon, weaponIconName, DESERTTECH_WEAPON_KEY, weaponRoundsPerAmmo } from '../utils/weaponUtils';
import { weaponSlotClass } from '../utils/weaponTierColor'; // 武器スロットの段の色(社長指示2026-09-16)
import { resolveDesertTechAmmoType } from '../utils/desertTechAmmo'; // UNIQUE_WEAPONS.md §16-2(バッチB・デザートテック)
import { spritePath } from '../utils/spriteLoader';
import { hasEquipIcon, equipIconName } from '../data/equipment';
import { SECRET_POI_NAMES } from '../world/secretPois';
import VitalsOrb from './VitalsOrb';
import { NpcDialogue } from './NpcDialogue';
import { useHudLandscape } from './HudScale';
import SubquestHud from './SubquestHud';
import { LowHpVignette } from './LowHpVignette';
import { BloodAwakenBanner } from './BloodAwakenBanner'; // ★B10 覚醒に入った瞬間の英字(社長「覚醒時、覚醒の英語を表示」)
import ScanBeatMeter from './ScanBeatMeter'; // research/NEW_GUNS.md §4: スキャンセンサーの拍
import { HitRetaliationCue } from './HitRetaliationCue'; // ★被弾反撃の知らせ(research/HIT_RETALIATION.md §5)
import BrawlerPointsBadge from './BrawlerPointsBadge'; // サブウェポン「格闘」の技ポイント(research/BRAWLER.md §2-5)
import BrawlerHitCount from './BrawlerHitCount'; // 格闘のヒット数(research/BRAWLER.md §11-4)
import type { AmmoType, SubWeaponKey } from '../types/game';
import './hudPulse.css';
import GunTechReadyFrame from './GunTechReadyFrame'; // ★武器の技の溜まりの枠
/** 銃の枠の大きさ: 選択中は少し前に出す(隣に被る)・それ以外は少し小さく(社長指示2026-12-05)。 */
const HUD_GUN_SLOT_ACTIVE_SCALE = 1.12;
const HUD_GUN_SLOT_IDLE_SCALE = 0.86;
import { subWeaponIconName } from '../data/subWeaponIcons'; // P15: 副武装の名前の札はレベルが上がった瞬間だけ出る
import { comboMilestoneCrossed, comboMilestoneAmp } from '../utils/comboMilestone';
import DirectorLine from './DirectorLine';
import { M0_CS_FADE_MS } from '../utils/m0Finale';
import { getSelectedStageId } from '../data/progress';
import { getEventQuestConfig } from '../utils/eventQuest';
import { loop1ObjectiveText } from '../utils/stage1FirstLoop';
import { HudKey } from './HudKey'; // ゲーム中のボタン札(research/PC_SUPPORT.md §14)
import { useHudHintStyle, useHudHasMouse, hudGlyph, hudGunSlotKey } from '../utils/hudHints';

// 二人組クエストv2(EVENT_QUEST_DESIGN.md §2-11・B4): S5だけの先行条件(拠点2か所確保)の掲示。
// サブクエスト欄の最上段に[拠点確保 n/2]。§2-7と同じ「メイン扱い」の色・同じ別コンポーネント
// (state.subquestsには触れない)。レスキュー出現(rescueSpawnedAt>0またはstatusがhiddenを離れた)と
// ともに消え、以後はRescueQuestGoalPill(§2-7)に置き換わる。basesRequired未設定のステージ(S1/S3/S4)
// では出さない(getEventQuestConfigはステージ設定の静的値=ラン中に変わらないため直接読む。
// GameOverScreen/DebugOverlayのgetSelectedStageId直呼びと同じ作法)。
const RescueBasesGatePill: React.FC = () => {
  const status = useGameStore(s => s.eventQuestNpc.status);
  const spawnedOnce = useGameStore(s => s.rescueSpawnedAt > 0);
  const captured = useGameStore(s => s.basesEverCaptured);
  const basesRequired = getEventQuestConfig(getSelectedStageId())?.basesRequired;
  if (basesRequired === undefined || status !== 'hidden' || spawnedOnce) return null;
  const n = Math.min(captured, basesRequired);
  return (
    <div
      className="glass-pill px-3 py-1 text-[12px] font-semibold tabular-nums gt-solid"
      style={{ color: '#facc15' }}
    >
      {`拠点確保 ${n}/${basesRequired}`}
    </div>
  );
};

// 二人組クエストv2(EVENT_QUEST_DESIGN.md §2-7・B3): 城ボスの出現アテンション後に出す黄色い討伐行。
// v1の受領制ピル(EventQuestPill・eventQuestActive等)はv2でこの表示に置き換わるため撤去(§2-14)。
// 表示条件は「このランでクエストが進行中(rescueClearedAt>0・納品未成立)」かつ
// 「アテンションが実際に張られた(castleAttnDoneAt>0)」のAND(§2-7確定)。
// 購読はプリミティブ4つだけを個別に引く(オブジェクト購読にすると warping 中の毎フレーム座標更新で
// 60fps再描画になる=React再描画規律違反・§2-7「★購読の形を確定する」)。
const RescueQuestGoalPill: React.FC = () => {
  const attnDone = useGameStore(s => s.castleAttnDoneAt > 0);
  const rescued = useGameStore(s => s.rescueClearedAt > 0);
  const qStatus = useGameStore(s => s.eventQuestNpc.status);
  const bossKilled = useGameStore(s => s.finaleDefeated);
  const inProgress = qStatus === 'briefed' || qStatus === 'accepted' || qStatus === 'warping' || qStatus === 'delivering'; // briefed=v4の通信済み
  if (!attnDone || !rescued || !inProgress) return null;
  return (
    <div
      className="glass-pill px-3 py-1 text-[12px] font-semibold tabular-nums gt-solid"
      style={{ color: '#facc15' }}
    >
      {bossKilled ? '[サンプルを届ける]' : '[搬送体の討伐 0/1]'}
    </div>
  );
};

// ステージ1の1周目(STAGE1_FIRST_LOOP.md §7.6 G / §7.7 B7): 目的を1行。段で文言を切り替える(社長指示2026-11-19・対応表は loop1ObjectiveText)。
// 購読は導いた文字列(プリミティブ)だけ=段が変わった時だけ再描画する。
const Loop1ObjectivePill: React.FC = () => {
  const text = useGameStore(s => (s.stage1Loop ? loop1ObjectiveText(s.stage1Loop.phase) : null));
  if (text === null) return null;
  return (
    <div
      className="glass-pill px-3 py-1 text-[12px] font-semibold tabular-nums gt-solid"
      style={{ color: '#facc15' }}
    >
      {text}
    </div>
  );
};

// 副武装の枠(research/UIUX_PROPOSAL.md P15): 武器の箱の一番上に、副武装の絵だけの小さな枠を並べる(名前は常時は出さない)。
// レベルが上がった瞬間だけ、枠の絵が灯り、名前の札が枠の左の外へ箱に接したまま滑り出て、しばらくして引っ込む(CSS アニメ1回・hudPulse.css)。
// チャージ(CD明け)の通知=ブーメラン型とは別物で、そちらは触らない。
// 再描画はレベルが変わった時だけ(親の shallow 購読のまま)。前のレベルは state で持つ(描画中の調整=React の作法)。
const SubWeaponSlot: React.FC<{ skey: SubWeaponKey; name: string; level: number; children?: React.ReactNode }> = ({ skey, name, level, children }) => {
  const [seen, setSeen] = useState({ level, seq: 0 });
  if (seen.level !== level) setSeen({ level, seq: level > seen.level ? seen.seq + 1 : seen.seq });
  const icon = subWeaponIconName(skey, level);
  const pop = seen.seq > 0;
  return (
    <div key={seen.seq} className={`sw-slot ${pop ? 'sw-slot--pop' : ''}`} title={name}>
      <span className="sw-slot-icon">
        {icon
          ? <img src={spritePath(icon)} alt="" draggable={false} />
          : <span className="sw-slot-glyph">{name.slice(0, 1)}</span>}
      </span>
      <span className="sw-tag gt-solid" aria-hidden={!pop}>
        <span className="sw-tag-name">{name}</span>
        <span className="sw-tag-lv tabular-nums">Lv{level}</span>
      </span>
      {children}
    </div>
  );
};

// ボタン札(research/PC_SUPPORT.md §14)の帯: 武器の箱の左の外(枠の左端から 箱の余白6px+間6px)、枠の縦の中央。
const HUD_KEY_BAND: React.CSSProperties = { right: 'calc(100% + 12px)', top: '50%', transform: 'translateY(-50%)' };

const GameHUD: React.FC = () => {
  const hudLandscape = useHudLandscape(); // PC の横長=武器の列を置き直す(research/PC_SUPPORT.md 段3)
  // ボタン札(§14): キー/パッドで遊んでいる時だけ。スマホ=null=札も包みも描かない(DOM を1つも足さない)。購読は機器が変わった時だけ。
  const hint = useHudHintStyle(hudLandscape);
  const hasMouse = useHudHasMouse();
  // 一時停止の間は札を沈める(窓の下で札が光ってメニューの案内と二重に出ない・監査 #14)。boolean 購読=開閉の時だけ。
  const paused = useGameStore(s => s.isPaused);
  React.useEffect(() => {
    if (!hint) return;
    document.documentElement.classList.toggle('hudhint-paused', paused);
    return () => { document.documentElement.classList.remove('hudhint-paused'); };
  }, [hint, paused]);
  // player 全体ではなく HUD が使うフィールドだけを shallow 購読(移動で毎フレーム再描画しないように)。
  const player = useGameStore(s => ({
    weapons: s.player.weapons,
    activeWeaponId: s.player.activeWeaponId,
    ammoHandgun: s.player.ammoHandgun,
    ammoShotgun: s.player.ammoShotgun,
    ammoRifle: s.player.ammoRifle,
    ammoPhill: s.player.ammoPhill,
    ammoGlauncher: s.player.ammoGlauncher, // v0.25.4000: 独立プール化

    subWeapons: s.player.subWeapons,
    subWeaponLevels: s.player.subWeaponLevels,
    straps: s.player.straps,
  }), shallow);
  // 装備中スキル(サブウェポン)のチップ表示用。村雨を持っていれば刀チップは出さない(同一系統)。
  const equippedSkills = player.subWeapons.filter(
    k => !(k === 'katana' && player.subWeapons.includes('murasame'))
  );
  const tapGunSlot = useGameStore(state => state.tapGunSlot);
  // 装備中の銃の枠タップで銃の装備を外している間は、どの銃の枠も「装備中でない」既存の見た目で出す(boolean 購読=毎フレーム再描画しない)。
  const gunUnequipped = useGameStore(state => state.autoFireOff);
  const lastWeaponGet = useGameStore(state => state.lastWeaponGet);
  const endingStage = useGameStore(state => state.farBackdrop === 'ending'); // UI系非表示(社長指示2026-08-28)
  // 時計/ボス警告は1秒粒度で十分。秒で購読し、毎フレーム再描画を避ける。
  const gameTime = useGameStore(state => Math.floor(state.gameTime / 1000)) * 1000;
  // 個別フィールドを購読(rhythm全体を購読すると resync の firstBeatAt 更新で毎フレーム再描画になり重い)。
  // コマンド/入力矢印は Pixi オーバーレイ側で描画。HUDはコンボ数のみ(左上)。
  // 近接フィニッシュのコンボ。ダンス(rhythm)中だけでなく通常の連続フィニッシュでも表示する。
  // コンボ窓(meleeFinishComboUntil)が有効な間だけ出す(7s窓・gameTimeは秒粒度なので失効後~1sで消える)。
  // 社長裁定2026-09-13「見せる数字をどうするかってだけ」: 左上の COMBO に見せるのは**近接ヒットの連続数**(表示専用・3秒窓)。
  // スキル/スコア/ダンス段階が読むフィニッシュ回数(meleeFinishComboCount)は中身のまま=ここでは読まない。
  // ★社長裁定2026-11-11「3;はい」: 左上の COMBO は**スキル・スコア・四神舞が読む回数**(meleeFinishComboCount=フィニッシュの回数。
  //   ナイフマスター持ちは近接の当たりも足される)を見せる=コンボマスター等の効き具合が数字で読める。旧(2026-09-13)は近接ヒットの連続数。
  const rhythmCombo = useGameStore(state => state.meleeFinishComboCount);
  const rhythmComboUntil = useGameStore(state => state.meleeFinishComboUntil);
  // 格闘を装備している間は左上の COMBO を出さない(近接枠の左の「N HIT」だけにする・社長承認2026-11-08・research/BRAWLER.md §9-58)。
  // 隠すのは表示だけ(集計・四神などの仕組みはそのまま)。購読は真偽値1つ。
  const brawlerHudMode = useGameStore(state => isBrawlerMode(state.player));
  // コンボの節目(社長承認2026-09-13): 10を跨いだ瞬間だけ数字が大きく飛び出す(CSS 変数 --combo-pop=ピーク倍率)。
  // 音は store 側の1経路(useGameLoop の購読)=HUD は絵だけ。前値を持って「跨いだか」で判定(9→11 でも出る・監査A)。
  const prevComboRef = React.useRef(rhythmCombo);
  const comboTier = comboMilestoneCrossed(prevComboRef.current, rhythmCombo);
  React.useEffect(() => { prevComboRef.current = rhythmCombo; }, [rhythmCombo]);
  // イベント発生告知バナー(コンボ表示付近。コンボがあればその下にずらす)。
  const eventBannerText = useGameStore(state => state.eventBannerText);
  const eventBannerUntil = useGameStore(state => state.eventBannerUntil);
  // ★v0.25.3743: EX(フィル戦)勝利の黒フェード(boolean購読=1回だけ変化・毎フレーム再描画なし)。
  const exOutroFading = useGameStore(state => state.exOutroFading);
  // 訓練(M0)#9 の暗転の幕(EX の exOutroFading と同じ型)。値は 'out'/'in'/null の3つ=切り替わりの数回だけ再描画。
  const m0Fade = useGameStore(state => state.m0Fade);
  // ステージ4のジュンが倒れていく寄り〜変身〜紹介が明けるまで(research/JUN_ESCORT.md): HUD をカットインと同じ暗さへ落とし、
  // 無関係なイベントの帯(救難信号受信 等)も隠す。boolean 購読=切り替わりの2回だけ再描画。
  const junHudDim = useGameStore(state => state.junDeparture?.phase === 'collapsing' || state.junDeparture?.phase === 'vanishing' || state.junTransformRealAt > 0);
  // 配列ではなく派生値だけ購読(敵の移動で配列参照が毎フレーム変わっても、件数/ボス有無が
  // 変わらなければ再描画しない)。FPS/負荷表示は PerfOverlay へ分離済み。
  const formattedTime = formatTime(gameTime / 1000);

  const itemGetHoldMs = lastWeaponGet?.holdMs ?? 5000;
  const itemGetVisible = lastWeaponGet !== null && Date.now() - lastWeaponGet.at < itemGetHoldMs;
  // 短い取得表示(holdMs・ステージ2の資料)は、時間停止中で時計の再描画が来なくても消えるよう、その時刻に1回だけ描き直す。
  const [, bumpItemGet] = useState(0);
  React.useEffect(() => {
    if (!lastWeaponGet?.holdMs) return;
    const left = lastWeaponGet.at + lastWeaponGet.holdMs - Date.now();
    if (left <= 0) return;
    // ★描画の周期でも進める(rafTimeout・コード監査2026-10-23 UI B-2⑦)。時刻は従来どおり。
    return rafTimeout(() => bumpItemGet(v => v + 1), left + 10);
  }, [lastWeaponGet]);
  const isTreasureGet = lastWeaponGet?.kind === 'treasure';
  const isDataGet = lastWeaponGet?.kind === 'data'; // 研究所の重要データ確保(武器/トレジャーと同じバナーUI)
  // 寄り道POIの入手(PACING_PUZZLE.md §6.24-UX 確定要件2): 警察署スキル/武器庫装備/病院ワクチンを
  // **この同じトースト枠**で出す(「何を貰ったか」と「それが何をするか」を同じ場所で読ませる)。
  // 説明文(desc)/但し書き(note)は store が既存定義(SKILLS・equipmentDescription)から詰めてくる。
  const poiGetKind =
    lastWeaponGet?.kind === 'poi-skill' || lastWeaponGet?.kind === 'poi-equip' || lastWeaponGet?.kind === 'poi-vaccine'
      ? lastWeaponGet.kind
      : null;
  const poiGetIcon = poiGetKind === 'poi-skill' ? '✨' : poiGetKind === 'poi-equip' ? '🎖️' : '💉';
  // 祠の装備はその装備の絵を出し、即座に装備されるので「身に着けた」(クリエイティブ監査2026-11-03 #5)。
  const poiEquipImg = poiGetKind === 'poi-equip' && lastWeaponGet?.equipDefId && hasEquipIcon(lastWeaponGet.equipDefId)
    ? spritePath(equipIconName(lastWeaponGet.equipDefId)) : null;
  const poiGetLabel =
    poiGetKind === 'poi-skill' ? 'スキルを入手！' : poiGetKind === 'poi-equip' ? '身に着けた' : 'ワクチンを入手！';
  const poiGetLabelClass =
    poiGetKind === 'poi-skill' ? 'text-sky-200/85' : poiGetKind === 'poi-equip' ? 'text-amber-100/85' : 'text-emerald-100/85';

  // エンディングステージはUI系を全部出さない(社長指示2026-08-28「エンディングはUI系非表示」。
  // boolean派生の購読=再レンダー規律どおり。フック群の後の早期returnなのでReactの規則にも適合)。
  if (endingStage) return null;

  return (
    <div
      className="absolute inset-0 z-40 pointer-events-none text-white"
      // カットインの暗幕(rgba 0.72)と同じ暗さ=明るさ 0.28。落ちる時は ease-out、戻る時はゆっくり(慣性)。
      style={{ filter: junHudDim ? 'brightness(0.28)' : undefined, transition: junHudDim ? 'filter 380ms ease-out' : 'filter 700ms ease-in-out' }}
    >
      <LowHpVignette />
      <HitRetaliationCue />{/* 低HPの縁取りの手前に描く(見分けがつくように) */}
      <BloodAwakenBanner />
      {/* ★v0.25.3743(社長指示): フィル撃破イベント後、帰還サークル無しでそのままフェードアウト
          →EXエンディングへ。CSSアニメ1.1秒(状態は1回の切替のみ=毎フレーム再描画なし)。 */}
      {exOutroFading && (
        <div
          className="absolute inset-0 z-[90] bg-black"
          style={{ animation: 'exOutroFadeIn 1.1s ease-in forwards' }}
        >
          <style>{'@keyframes exOutroFadeIn{from{opacity:0}to{opacity:1}}'}</style>
        </div>
      )}
      {/* 訓練(M0)#9 退場&救出の暗転(TUTORIAL_STAGE.md「★M0 #9・#10 実装仕様」)。加減速つき(ease-in-out・慣性MUST)。
          key で向きごとに付け直す='out'→'in' で幕が真っ暗から明け始める。長さは台本の段階と同じ1本(M0_CS_FADE_MS)。 */}
      {m0Fade && (
        <div
          key={m0Fade}
          className="absolute inset-0 z-[90] bg-black"
          style={{ animation: `${m0Fade === 'out' ? 'm0CsFadeOut' : 'm0CsFadeIn'} ${M0_CS_FADE_MS}ms ease-in-out forwards` }}
        >
          <style>{'@keyframes m0CsFadeOut{from{opacity:0}to{opacity:1}}@keyframes m0CsFadeIn{from{opacity:1}to{opacity:0}}'}</style>
        </div>
      )}
      {/* Acquisition popup — shows for 5s after picking up notable items. */}
      {itemGetVisible && (
        <div
          className="absolute left-1/2 -translate-x-1/2"
          style={{ top: 'calc(max(env(safe-area-inset-top), 8px) + 118px)', maxWidth: 'min(calc(88vw / var(--hud-s, 1)), 360px)' }}
        >
          <div className="glass-pill px-4 py-2 flex items-center gap-2 animate-pulse">
            {isTreasureGet && lastWeaponGet!.treasureVariant
              // トレジャーは拾った実物の画像(treasure-N)を表示(社長指示)。variant が無ければ💎にフォールバック。
              ? <img src={spritePath(`treasure-${lastWeaponGet!.treasureVariant}`)} alt="" className="w-7 h-7 object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />
              : poiEquipImg
              ? <img src={poiEquipImg} alt="" className="w-7 h-7 object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />
              : !isTreasureGet && !isDataGet && !poiGetKind && hasWeaponIcon(lastWeaponGet!.weaponKey)
              ? <img src={spritePath(weaponIconName(lastWeaponGet!.weaponKey!))} alt="" className="w-7 h-7 object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />
              : <span className="text-xl">{poiGetKind ? poiGetIcon : isTreasureGet ? '💎' : isDataGet ? '💾' : '🔫'}</span>}
            <div className="leading-tight gt-solid">
              <div
                className={`text-[10px] font-bold tracking-wide ${
                  poiGetKind ? poiGetLabelClass : isTreasureGet ? 'text-amber-100/85' : isDataGet ? 'text-emerald-100/85' : 'text-purple-200/80'
                }`}
              >
                {poiGetKind ? poiGetLabel : isTreasureGet ? 'TREASURE!' : isDataGet ? 'データを確保！' : '新しい武器を入手！'}
              </div>
              <div
                className="text-sm font-bold"
                style={{ color: lastWeaponGet!.color ?? '#ffffff' }}
              >
                {lastWeaponGet!.name}
              </div>
              {/* 効果説明1行(寄り道POIの入手のみ)。「何を貰ったか」だけでは何が起きたか分からない
                  =§6.24-UXの穴5への対応。但し書き(note)は警察署スキルの「この出撃のみ」。 */}
              {/* 社長指示2026-11-15「説明が長いのでプレイ中のここには出さない」: スキルの入手は名前だけ
                  (効果の説明は出撃前・結果のスキル一覧で読める)。但し書き(note)は短いので残す。 */}
              {poiGetKind === 'poi-skill'
                ? lastWeaponGet!.note && (
                  <div className="mt-0.5 text-[11px] font-medium text-amber-200/85">({lastWeaponGet!.note})</div>
                )
                : lastWeaponGet!.desc && (
                <div className="mt-0.5 text-[11px] font-medium text-white/75" style={{ whiteSpace: 'normal' }}>
                  {lastWeaponGet!.desc}
                  {lastWeaponGet!.note && <span className="ml-1 text-amber-200/85">({lastWeaponGet!.note})</span>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* フィニッシュカウンター表示は四神舞仕様で廃止(コンボ段階はミラーボールの色で表現)。
          コンボ状態(meleeFinishComboCount)は内部で継続使用。 */}

      {/* イベント発生告知バナー。コンボ表示があるときはその下にシームレスにずらす(規定秒数まで消えない)。 */}
      {eventBannerText && eventBannerUntil >= gameTime && !junHudDim && (
        <div
          className="absolute text-left"
          style={{
            top: (rhythmCombo >= 2 && rhythmComboUntil >= gameTime)
              ? 'calc(max(env(safe-area-inset-top), 8px) + 190px)'
              : 'calc(max(env(safe-area-inset-top), 8px) + 132px)',
            left: 'max(env(safe-area-inset-left), 18px)',
            transition: 'top 0.25s ease',
            // 長い文言(護衛が居ない出撃でPOIの通信がここへフォールバックする時)でも画面外へはみ出さない。
            // 既存のバナーはどれも短いので見た目は変わらない。
            maxWidth: 'min(calc(70vw / var(--hud-s, 1)), 320px)',
          }}
        >
          <div
            // §6.38 B4「退場通知」: 賞金首の退場だけ、出現バナーより控えめな小さい見た目にする
            // (社長指示「小さく『賞金首は去った』通知」)。他のバナーは既存の見た目のまま
            // (色分けの既存規約=text内容キーで判定する流儀に1本追加しただけ・新機構は作らない)。
            className={eventBannerText === '賞金首は去った'
              ? 'glass-pill px-2 py-0.5 text-[11px] font-semibold tracking-wide gt-solid'
              : 'glass-pill px-3 py-1 text-[13px] font-bold tracking-wide gt-solid'}
            style={{
              // research/MUTANT_HERO.md: 英雄(変異)の告知は骨の色(霧と刃の弧と同じ系統=この敵の色を HUD にも通す)。
              // research/HIDDEN_POI.md: 隠しPOIの発見は琥珀(出撃前の一覧の発見済みの札と同じ系統=危険の赤や事務の水色にしない)。
              color: SECRET_POI_NAMES.has(eventBannerText) ? '#fde6b8'
                : /蹄の音/.test(eventBannerText) ? '#e7dccb'
                : eventBannerText === '賞金首は去った' ? 'rgba(186,230,253,0.75)'
                : /成功|達成|救難|凌いだ/.test(eventBannerText) ? '#bbf7d0' : /危険|デンジャー|汚染|深層|検知/.test(eventBannerText) ? '#fecaca' : '#bae6fd',
              border: `1px solid ${SECRET_POI_NAMES.has(eventBannerText) ? 'rgba(253,230,184,0.4)' : /蹄の音/.test(eventBannerText) ? 'rgba(231,220,203,0.45)' : eventBannerText === '賞金首は去った' ? 'rgba(56,189,248,0.35)'
                : /成功|達成|救難|凌いだ/.test(eventBannerText) ? 'rgba(74,222,128,0.6)' : /危険|デンジャー|汚染|深層|検知/.test(eventBannerText) ? 'rgba(239,68,68,0.6)' : 'rgba(56,189,248,0.6)'}`,
            }}
          >
            {eventBannerText}
          </div>
        </div>
      )}

      {/* コンボ数を左上に表示(近接フィニッシュ/四神舞 共通)。コマンド/入力矢印は Pixi 頭上オーバーレイ側。 */}
      {!brawlerHudMode && rhythmCombo >= 2 && rhythmComboUntil >= gameTime && (
        <div
          className="absolute text-left"
          style={{
            top: 'calc(max(env(safe-area-inset-top), 8px) + 132px)',
            left: 'max(env(safe-area-inset-left), 18px)',
          }}
        >
          <div className="leading-none">
            <div
              key={comboTier > 0 ? `cap-${rhythmCombo}` : 'cap'}
              className={`text-[9px] tracking-[0.18em] text-amber-100/75 font-bold ${comboTier > 0 ? 'combo-caption-pop' : ''}`}
              style={{ textShadow: '0 1px 0 rgba(0,0,0,0.9), 0 0 6px rgba(251,191,36,0.35)' }}
            >
              COMBO
            </div>
            <div
              className="font-black tabular-nums text-amber-100"
              style={{ WebkitTextStroke: '1px rgba(20,12,4,0.86)', textShadow: '0 2px 0 rgba(0,0,0,0.55), 0 0 14px rgba(251,191,36,0.28)' }}
            >
              <span
                key={`combo-${rhythmCombo}`}
                className={`${comboTier >= 5 ? 'combo-count-pop-big combo-count-pop-max' : comboTier > 0 ? 'combo-count-pop-big' : 'combo-count-pop'} inline-block text-3xl`}
                style={comboTier > 0 ? ({ '--combo-pop': String(1 + comboMilestoneAmp(comboTier)) } as React.CSSProperties) : undefined}
              >{rhythmCombo}</span>
            </div>
          </div>
        </div>
      )}

      {/* NPCリアルタイムセリフ(コンボ/アテンションの下・優先度はその次)。 */}
      <NpcDialogue />

      {/* Timer(中央)=両サイドフェードの黒背景(枠なし) */}
      <div
        data-phone-guard-skip // 経過時間の数字で幅が揺れる=スマホの回帰チェックの対象外
        className="absolute left-1/2 -translate-x-1/2 glass-pill-both px-5 py-1 text-[13px] font-semibold tabular-nums gt-solid"
        style={{ top: 'max(env(safe-area-inset-top), 8px)' }}
      >
        {formattedTime}
      </div>
      {/* v0.25.3728: 戦況ライン(時計の直下)。色+脈動=コマ/満ち幅=ランク/紫=紅き夜/金縁=ボス戦。 */}
      <DirectorLine />
      {/* スクラップ(右)=右フェード(枠なし) */}
      <div
        className="absolute glass-pill px-3 py-1 text-[13px] font-semibold tabular-nums gt-solid"
        style={{
          top: 'max(env(safe-area-inset-top), 8px)',
          right: 'max(env(safe-area-inset-right), 12px)'
        }}
      >
        {/* v0.25.3509(社長支給): スクラップは絵文字ではなく専用アイコン。数字とベースラインを揃える。 */}
        <span className="inline-flex items-center gap-1">
          <img src={spritePath('scrap-icon')} alt="" className="w-[15px] h-[15px] object-contain shrink-0" style={{ imageRendering: 'pixelated' }} draggable={false} />
          {player.straps}
        </span>
      </div>
      {/* 右上・スクラップの下の「クエスト列」(research/SUBQUESTS.md v3裁定Q2)。
          二人組クエストv2の黄色い討伐行(RescueQuestGoalPill)と自動補充のサブクエスト(SubquestHud)を
          同じ縦積みに並べる。どちらも非表示の時は行ごと消えるので隙間は出ない(絶対配置は列側が1つ持つ)。 */}
      {/* ★v0.25.3649(成果物監査・中4): whitespace-nowrap=長い条件文(ハンター30秒等)が狭い画角で
          折り返して列が縦に伸び、下のStatsHud(撃破/DMG表示・オプション)へ届くのを防ぐ。 */}
      <div
        className="absolute flex flex-col items-end gap-1 whitespace-nowrap"
        style={{
          top: 'calc(max(env(safe-area-inset-top), 8px) + 34px)',
          right: 'max(env(safe-area-inset-right), 12px)',
        }}
      >
        <Loop1ObjectivePill />
        <RescueBasesGatePill />
        <RescueQuestGoalPill />
        <SubquestHud />
      </div>

      {/* フィナーレボスの予告/常時バナーは廃止。出現時の告知は city/castle 側の eventBanner「危険変異体出現」に一本化。 */}

      {/* バイタル: HP球体 + 外周EXPリング(被弾点滅)。左上に配置(タイマーが中央へ移った分、上へ)。 */}
      <div
        className="absolute"
        style={{
          top: 'max(env(safe-area-inset-top), 8px)',
          left: 'max(env(safe-area-inset-left), 12px)'
        }}
      >
        <VitalsOrb />
      </div>

      {/* 右側にまとめた装備UI: 装備スキル(詳細) + 武器(アイコンのみ・銃はタップで切替)。下端から上へ縦並び。 */}
      {(() => {
        const guns = player.weapons.filter(w => !w.isMelee);
        const melee = player.weapons.find(w => w.isMelee);
        const activeGun = guns.find(w => w.id === player.activeWeaponId) ?? guns[0];
        const ammoFieldFor = (t: AmmoType) =>
          t === 'handgun' ? player.ammoHandgun : t === 'shotgun' ? player.ammoShotgun : t === 'phill' ? player.ammoPhill : t === 'glauncher' ? player.ammoGlauncher : player.ammoRifle; // v0.25.4000: グレラン独立プール
        const murasameEquipped = player.subWeapons.includes('murasame');
        const katanaEquipped = murasameEquipped || player.subWeapons.includes('katana');
        const brawlerEquipped = !katanaEquipped && player.subWeapons.includes('brawler'); // 格闘(research/BRAWLER.md §2-5)
        const whipEquipped = !katanaEquipped && !brawlerEquipped && player.subWeapons.includes('whip'); // 格闘中は鞭にしない(§8-2)
        return (
          <div
            className="absolute flex flex-col items-end gap-1.5 pointer-events-none"
            // 58% はスマホで親指が届く高さ。PC の横長は右下(一時停止・音の上)へ落とす(クリエイティブ監査 #2)。
            style={hudLandscape ? {
              right: 16,
              bottom: 'calc(24px + 56px)',
            } : {
              right: 'max(env(safe-area-inset-right), 12px)',
              top: '58%',
              transform: 'translateY(-50%)'
            }}
          >
            {/* 武器: アイコンのみ。銃=タップで切替(押せるボタン)/弾数のみ表示・名前なし。メレー=表示のみ。 */}
            <div className="hud-translucent rounded-none p-1.5 flex flex-col items-end gap-1.5">
              {/* 装備スキル(サブウェポン)= 箱の一番上に絵だけの小さな枠(P15: 名前はレベルが上がった瞬間だけ、枠の左へ滑り出る)。 */}
              {equippedSkills.length > 0 && (
                <div className="sw-slots">
                  {equippedSkills.map(key => {
                    // 札(§14): はじく操作で出る物(一閃=刀・小烏丸 / ワイヤー)の行だけ、左の外(武器の札と同じ帯)に。
                    const flickSkill = key === 'katana' || key === 'murasame' || key === 'wire-anchor' || key === 'brawler'; // 格闘の技もはじく(札は記号だけ・research/BRAWLER.md §8-2)
                    return (
                      <SubWeaponSlot key={key} skey={key} name={subWeaponDisplayName(key)} level={player.subWeaponLevels[key] ?? 1}>
                        {hint && flickSkill && <HudKey key={hint} hint={hint} act="flick" glyph={hudGlyph(hint, 'flick', hasMouse)} style={HUD_KEY_BAND} />}
                      </SubWeaponSlot>
                    );
                  })}
                </div>
              )}
              {/* メレー枠(切替なし=アイコン表示のみ)。刀/鞭装備時はそれを表示。 */}
              {melee && (() => { const meleeSlot = (
                <div
                  className={`${brawlerEquipped ? 'relative ' : ''}w-11 h-11 rounded-none flex items-center justify-center text-lg ${weaponSlotClass(melee.tier, false, false)}`}
                  title={katanaEquipped ? (murasameEquipped ? '小烏丸' : '刀') : brawlerEquipped ? subWeaponDisplayName('brawler') : whipEquipped ? '鞭' : melee.name}
                >
                  {brawlerEquipped
                    // 格闘: 社長支給のアイコン(32×32・ドット)+右下に技ポイント(銃の弾数と同じ位置・書式)。
                    ? <><img src={spritePath('brawler-item')} alt="" className="w-8 h-8 object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} /><BrawlerPointsBadge /><BrawlerHitCount /></>
                    : katanaEquipped
                    // 刀/小烏丸(村雨)とも、背中に背負う鞘入り刀の絵(katana-item)をそのままアイコンへ流用(社長指示)。
                    ? <img src={spritePath('katana-item')} alt="" className="w-9 h-9 object-contain" draggable={false} />
                    // ★社長指示2026-08-24「武器アイコンも鞭にして」: 絵文字(➰)をやめ、実物の鞭の絵
                    // (sprites/whip.png=在世界の鞭と同じ素材)を使う。素材は横長7:1なので、
                    // 44pxの枠にそのまま入れると細い線になる ⇒ **斜めにして枠の対角へ通す**
                    // (柄→しなりが読める向き。刀が katana-item を流用しているのと同じ発想)。
                    : whipEquipped
                      ? <img
                          src={spritePath('whip')} alt=""
                          className="w-10 max-w-none object-contain"
                          style={{ imageRendering: 'pixelated', transform: 'rotate(-38deg) scale(1.45)' }}
                          draggable={false}
                        />
                    : hasWeaponIcon(melee.key)
                      ? <img src={spritePath(weaponIconName(melee.key!))} alt="" className="w-8 h-8 object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />
                      : '🔪'}
                </div>
              );
              // 札(§14): 近接・カウンター=指を置く/離す(左クリック / Space / A)。札は全部、武器の箱の左の外に1本の帯で並べる(各枠の縦の中央)。
              return hint ? (
                <div className="relative">
                  {meleeSlot}
                  <HudKey key={hint} hint={hint} act="press" glyph={hudGlyph(hint, 'press', hasMouse)} style={HUD_KEY_BAND} />
                </div>
              ) : meleeSlot; })()}
              {/* 銃スロット(所持カテゴリごと1つ)。タップで切替。弾数=装填/リザーブのみ(名前なし)。 */}
              {guns.map((gun, gunIndex) => {
                // UNIQUE_WEAPONS.md §16-2/§17-8 C-3(デザートテック・受け入れ条件6):
                // 専用弾(rifle)が尽きたら他カテゴリを代用するため、HUDの残弾は「今実際に消費する弾種」
                // (weaponAmmoTypeForと同じ優先順=desertTechAmmo.ts)を表示する。
                const ammoType = gun.key === DESERTTECH_WEAPON_KEY
                  ? resolveDesertTechAmmoType({
                      rifle: player.ammoRifle, handgun: player.ammoHandgun,
                      shotgun: player.ammoShotgun, glauncher: player.ammoGlauncher,
                    })
                  : gun.ammoType;
                // UNIQUE_WEAPONS.md §16-2/§17-3(監査A-3): 無限弾武器はHUDに実弾数ではなく「∞」を出す。
                const reserve = ammoType ? ammoFieldFor(ammoType) : 0;
                // 予備弾はこの銃の発数で出す(予備弾1つ=k発・weaponRoundsPerAmmo)。
                const reserveRounds = reserve * weaponRoundsPerAmmo(gun);
                const mag = gun.magazine ?? 0;
                // research/NEW_GUNS.md §3/§4: 弾倉も予備弾も持たない銃(衛星弾・スキャンセンサー)は弾切れにならない=数字も出さない。
                const dry = !gun.infiniteAmmo && !gun.noAmmo && mag <= 0 && reserve <= 0;
                const active = gun.id === activeGun?.id;
                const slotBtn = (
                  <button
                    key={gun.id}
                    // タッチでの反応を良くする: onClick(touchend待ち＋クリック遅延＋微ドラッグで無効化)ではなく
                    // onPointerDown で押した瞬間に切替。touchAction:manipulation でタップ遅延も除去(社長指示)。
                    // 装備中の銃をタップ=装備を外す/外している間はタップした銃を装備(utils/autoFireToggle)。
                    onPointerDown={(e) => { e.preventDefault(); tapGunSlot(gun.id); }}
                    // 社長指示2026-12-05「選択中はアイコンを今くらいの大きさで、それ以外を少しだけ小さく。選択アイコンが他のアイコンより少し浮き出て被って重なるイメージ」:
                    // 選択中=少し大きく前に出して影(隣の枠に被る)・それ以外=少し小さく。CSS の scale(transform と別の性質)なので配置は1pxも動かさず、
                    // 技が溜まった時のポップ(transform の animate)とも打ち消し合わない。切り替えは加減速つき(慣性)。
                    style={{
                      touchAction: 'manipulation',
                      scale: active && !gunUnequipped ? String(HUD_GUN_SLOT_ACTIVE_SCALE) : String(HUD_GUN_SLOT_IDLE_SCALE),
                      zIndex: active && !gunUnequipped ? 2 : undefined,
                      boxShadow: active && !gunUnequipped ? '0 3px 8px rgba(0,0,0,0.7), 0 0 0 1px rgba(0,0,0,0.5)' : undefined,
                      transition: 'scale 180ms cubic-bezier(0.2, 0.8, 0.3, 1.25), box-shadow 180ms ease-out',
                    }}
                    className={`pointer-events-auto relative w-11 h-11 rounded-none flex items-center justify-center overflow-hidden transition-colors ${
                      weaponSlotClass(gun.tier, active && !gunUnequipped, dry)
                    }`}
                    title={gun.name}
                    aria-label={gun.name}
                  >
                    {hasWeaponIcon(gun.key)
                      ? <img src={spritePath(weaponIconName(gun.key!))} alt="" className="w-8 h-8 object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />
                      : <span className="text-lg">🔫</span>}
                    {/* ★武器の技の溜まり(research/WEAPON_TECHNIQUES.md §1): 溜まると枠が黄色・溜まった瞬間にポップ。配置を動かさない重ね描き。 */}
                    <GunTechReadyFrame gunKey={gun.key} />
                    {/* 弾数バッジ(右下・小さく)。装填/リザーブ。弾倉の無い銃は出さない。 */}
                    {!gun.noAmmo && <span
                      className={`absolute bottom-0 right-0.5 text-[9px] font-bold tabular-nums leading-none gt-solid ${
                        dry ? 'text-red-400 animate-pulse' : 'text-white'
                      }`}
                    >
                      {mag}<span className="text-[7px] text-white/45">/{gun.infiniteAmmo ? '∞' : reserveRounds}</span>
                    </span>}
                  </button>
                );
                // 札(§14): 銃が2丁以上の時だけ。キー=その枠の番号 / パッド=今の銃の左に [▲前][▼次](どちらも左の帯)。
                if (!hint || guns.length < 2) return slotBtn;
                const slotKey = hudGunSlotKey(hint, gunIndex);
                return (
                  <div key={gun.id} className="relative">
                    {slotBtn}
                    {slotKey && <HudKey hint={hint} act={`slot${gunIndex + 1}`} glyph={slotKey} style={HUD_KEY_BAND} />}
                    {hint !== 'key' && active && (
                      <span className="hud-key-stack">
                        <HudKey hint={hint} act="gunPrev" glyph={hudGlyph(hint, 'gunPrev', hasMouse)} className="hud-key--static"><span className="hud-key-arrow">▲</span></HudKey>
                        <HudKey hint={hint} act="gunNext" glyph={hudGlyph(hint, 'gunNext', hasMouse)} className="hud-key--static"><span className="hud-key-arrow">▼</span></HudKey>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Stats(撃破/DMG/SCRAP)は StatsHud に分離(頻繁な再描画をHUD本体から切り離す)。 */}

      {/* research/NEW_GUNS.md §4: スキャンセンサーの拍(持っている時だけ・持っていなければ何も描かない)。 */}
      <ScanBeatMeter />

      {/* 音のボタンは戦闘中の画面には置かない(research/UIUX_PROPOSAL.md P2)。一時停止の左の列の「音」の行(PauseMenu の PauseSoundRow)で切り替える。 */}
    </div>
  );
};

export default GameHUD;
