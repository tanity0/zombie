import { syncFeatChronicle } from '../utils/chronicleFeatsSync';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal as createReactPortal } from 'react-dom';
import './commandHome.css';
import './loadoutEmpty.css'; // 空っぽの装備画面(research/UIUX_PROPOSAL.md P9)
import './opsRoomPc.css'; // PC(横長)の作戦室の文字を一段大きく(research/UIUX_PROPOSAL.md P16)
import { COMMAND_UI_ENABLED, REGION_ART, regionArtWideClass } from '../config/uiDesign';
import { useHudPortalRoot } from './HudScale';

// ポータルも同じテーマを継承。ラッパーは含有ブロックを作るCSSを持たない。
const createPortal = (children: React.ReactNode, container: Element | DocumentFragment, key?: string | null) =>
  createReactPortal(COMMAND_UI_ENABLED ? <div className="command-ui">{children}</div> : children, container, key);

// 任務詳細のタイピング表示(社長指示v0.25.1847: クリア前=状況説明/クリア後=任務後の記録のみ)。
// 行ごとに順に1文字ずつ表示(タイプ中は▌カーソル)。メニュー画面(ゲーム外)専用で、
// 短周期の再レンダーはこの小コンポーネント内に閉じる(打ち終わったらタイマー停止)。
// 資料本文の強調語(共有パッケージ2026-07-23): 該当フレーズを太字+琥珀で表示。
// 「色だけに依存せず、通常文字でも意味が通るように」(パッケージ実装原則)=装飾のみで情報は本文に完結。
const renderEmphasizedLine = (line: string, emphasis?: string[]): React.ReactNode => {
  if (!emphasis?.length) return line;
  let parts: React.ReactNode[] = [line];
  emphasis.forEach((em, ei) => {
    if (!em) return;
    parts = parts.flatMap((p, pi) => {
      if (typeof p !== 'string' || !p.includes(em)) return [p];
      const segs = p.split(em);
      const out: React.ReactNode[] = [];
      segs.forEach((s, si) => {
        if (si > 0) out.push(<strong key={`em-${ei}-${pi}-${si}`} className="font-semibold text-amber-200">{em}</strong>);
        if (s) out.push(s);
      });
      return out;
    });
  });
  return parts;
};

const TYPE_CHAR_MS = 28;      // 1文字あたり(叩き台。IntroDialogueの55msより読み物向けに速め)
const TYPE_LINE_GAP_MS = 260; // 行間の間
// クリエイティブ監査第2回・第2手 B-5: タイプ中の「▌」カーソルは撤去(監査#10「ハッカー物の借り物」)。
// clampLines指定時は複数行を1つの流し込みブロックへ束ね、-webkit-line-clampで表示だけを指定行数に
// 収める(本文=dataはそのまま。切るのは見た目だけ)。
const TypewriterLines: React.FC<{ lines: string[]; className: string; resetKey: string; onDone?: () => void; clampLines?: number }> = ({ lines, className, resetKey, onDone, clampLines }) => {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    const startedAt = Date.now();
    const total = lines.reduce((s, l) => s + l.length * TYPE_CHAR_MS + TYPE_LINE_GAP_MS, 0);
    if (total <= 0) { onDone?.(); return; }
    const iv = window.setInterval(() => {
      const el = Date.now() - startedAt;
      setElapsed(el);
      if (el >= total) { window.clearInterval(iv); onDone?.(); }
    }, 33);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);
  let remaining = elapsed;
  const shownLines = lines.map((line, i) => {
    const lineTotal = line.length * TYPE_CHAR_MS + TYPE_LINE_GAP_MS;
    const local = remaining;
    remaining -= lineTotal;
    if (local <= 0) return null; // まだ到達していない行
    const shown = Math.min(line.length, Math.floor(local / TYPE_CHAR_MS));
    return { key: i, text: line.slice(0, shown) };
  });
  if (clampLines) {
    return (
      <p className={className} style={{ display: '-webkit-box', WebkitLineClamp: clampLines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
        {shownLines.map(l => l && <React.Fragment key={l.key}>{l.text}{' '}</React.Fragment>)}
      </p>
    );
  }
  return (
    <>
      {shownLines.map(l => l && <p key={l.key} className={className}>{l.text}</p>)}
    </>
  );
};

// クリア前ブリーフィング: 状況説明タイプ→完了で「任務目標」を一気にフェードイン(社長指示v0.25.1848)。
// key付きでページごとにマウントし直すローカルstate=ページを跨いでtyped状態が残らない
// (v0.25.1850「任務目標が一瞬チラついて消える」修正。旧実装は親の共有stateで前ページの完了が漏れて
// 開いた瞬間に一瞬見えてから消えていた)。
const PreClearBriefing: React.FC<{ synopsis: string[]; summary: string; resetKey: string }> = ({ synopsis, summary, resetKey }) => {
  const [typed, setTyped] = useState(false);
  return (
    <>
      {/* クリエイティブ監査第2回・第2手 B-24/B-25: 任務名の直下に流し込む帳票型。見出し+罫線は無くす。 */}
      <div className="space-y-1.5">
        <TypewriterLines
          lines={synopsis}
          className="text-[13px] leading-relaxed text-white/85"
          resetKey={resetKey}
          onDone={() => setTyped(true)}
        />
      </div>
      <div style={{ opacity: typed ? 1 : 0, transition: 'opacity 600ms ease' }}>
        <Section label="任務目標">
          <p className="text-[13px] leading-relaxed text-white/85">{summary}</p>
        </Section>
      </div>
    </>
  );
};
// クリエイティブ監査第2回・第2手 B-2(research/CREATIVE_AUDIT_2026-09-11.md): 汎用線アイコン(lucide)は
// ドット絵の素材と混ざると出自が2つに見えるため、この12×12格子アイコンへ統一する(画像資産なし)。
// 対応表にない名前(Ghost/Skull/ShoppingBag)は意味が近いドット絵へ読み替え(守護霊=shield、変異体対策室=
// crosshair、開発施設=bag)——判断の根拠は最終報告に記載。
import { PixelIcon, type PixelIconName } from './PixelIcon';
import MuteButton from './MuteButton';
import PageHeader from './PageHeader';
import { PriceTag } from './PriceTag'; // 値段の札(research/UIUX_PROPOSAL.md P10)
import { useAudioMuted } from '../hooks/useAudioMuted';
// 作戦室DS2化(UI_OVERHAUL.md §3 バッチ①): ホームの計器化+作戦地図(v0.25.5096〜 架空列島+ストーリーの軌跡=DsStoryMap。旧=等高線の飾り)。旧ホームは?dshome=0で丸ごと復帰。
import DsStoryMap from './DsStoryMap';
import { SwapText } from './SwapText'; // 作戦室の地図=架空列島+ストーリーの軌跡(THEONE_ROUND2 §2-5)
import NoBounceScroller from './NoBounceScroller';
import { nextOperationStage, sortieTarget } from '../utils/dsHome';
import { currentMapPick, lockedPreviewStage, lockedSortieHint, LOCKED_PLACE_NAME, openMapStages } from '../utils/opsMapSelect';
import { OPENING_HERO, OPENING_WALK_BG_BLUR } from '../data/openingWalkAssets';
import { reportTestScreen, type TestScreenId } from '../utils/testBridge';
import { STAGE1_FIRST_LOOP_ENABLED, stage1GuardianLockShown, stage1RunCompanion, STAGE1_GUARDIAN_LOCK_NOTE } from '../utils/stage1FirstLoop'; // STAGE1_FIRST_LOOP.md §7.8(守護霊のマスト化)
import { getBloomEnabled, setBloomEnabled } from '../config/graphics';
import { useNpcChatterEnabled, setNpcChatterEnabled } from '../utils/npcChatter'; // オプション「仲間の雑談」
import { useHudHintsEnabled, setHudHintsEnabled, useWindowLandscape, usePadKindActive } from '../utils/hudHints'; // ゲーム中のボタン札の表示/非表示(research/PC_SUPPORT.md §14-7)
import { subWeaponDisplayName, useGameStore, getCarriedEquipId, PLAYER_HITBOX, type GachaPullResult } from '../store/gameStore';
import { equipmentById, equipIconName, hasEquipIcon } from '../data/equipment';
import { AVATARS, AVATAR_IDS, type AvatarId } from '../data/avatars';
import { AvatarSprite } from './AvatarSprite';
import { placeAvatarPart, headAnchorDelta, spriteNameFromUrl, avatarPartPieces, avatarPartSrcRect } from '../utils/avatarPlacement';
import { isAvatarUnlocked } from '../utils/avatarUnlock';
import { loadKenkiLevel } from '../utils/kenkiLevel';
import { PLAYER_VISUAL_SCALE } from '../pixi/renderSpec';
import { PLAYER_ART_BASE_W } from '../pixi/pixiTextures';
import { subWeaponIconName, avatarIconName } from '../data/subWeaponIcons';
import { spritePath } from '../utils/spriteLoader';
import { DEV_TOOLS_ENABLED } from '../config/devtools';
import { setCaptureMode, useCaptureMode } from '../utils/captureMode';
import { Ff7rButton } from './ff7r';
import type { CharacterClass, SubWeaponKey, SkillKey } from '../types/game';
import { portraitSrcFor, menuWalkFrameSrc } from '../data/portraits';
import { walkSequenceForIdleSrc } from '../pixi/playerWalkSheets';
import { TUTORIALS, tutorialLinesFor, isMoveTable, parseTutorialLine, type TutorialId } from '../data/tutorials';
import { usePlayDevice } from '../utils/inputDevice';
import TutorialMedia from './TutorialMedia';
import { loadSeenTutorials } from '../utils/tutorialArchive';
import { loadPlayerName, savePlayerName, normalizePlayerNameInput, PLAYER_NAME_MAX_LEN, PLAYER_NAME_WHEN_BLANK } from '../utils/playerName';
import {
  GHOST_COMMENT_MAX_LEN, loadGhostComments, saveGhostComments,
} from '../utils/ghostComment';
// BOT_AND_GHOST.md §2.14/§2.16 C: 独立メニュー「守護霊」= 名前の決定 + 討伐の保持記録(G5アルバム)。
// カードはリザルト年表と**同じ部品**を流用する(§2.16 B)。
import { loadPlayerProfile, type BossStyleSlot } from '../utils/playerTraits';
import { buildAlbumCards, buildDuoAlbumCards, type BossClearCard } from '../utils/ghostAlbum';
import { loadDuoAlbum } from '../utils/duoRecords';
import type { GhostAllySnapshot } from '../utils/playerBuild';
import { GhostAllyCard } from './GhostRecordCards';
import { GhostBossDossier } from './GhostBossDossier';
import { GHOST_DOSSIER_SLOTS } from '../utils/ghostDossier';
import {
  acknowledgeGhostInbox, ghostNetworkSlotKey, hasGhostOnlineConsent,
  loadFixedGhostStats, loadGhostInbox, refreshGhostInbox,
  requestGhostOnlineConsent, type FixedGhostStat, type GhostInboxItem,
} from '../utils/ghostOnline';

import { prefetchStageTextures } from '../pixi/stageTextures';
import {
  STAGES, getStage, CHARACTER_CLASSES, SUB_WEAPON_KEYS, CHARACTER_SUBWEAPON_KEYS, RETIRED_SUB_WEAPONS, SKILLS, OBTAINABLE_SKILL_KEYS, COMPANION_SKILL_KEYS, BESTIARY,
  shownOwnedSkills, shownOwnedSkillLevels, shownSubShelfLevel,
  gachaPullCostFor, RARITY_LABEL, skillMaxLevel, skillDescForLevel, stageDateLabel, REVISIT_MISSION,
  gachaSuperPercent, gachaPityRemaining, gachaPromotePercent, gachaRateTable, skillIcon, type SkillRarity, type Stage
} from '../data/campaign';
import { gachaGuaranteeRemaining, isGachaComplete, gachaObtainableSkills } from '../utils/gachaGuarantee';
import { skillIconStyle, hasSkillIcon, skillSingleIconName } from '../data/skillIcons';
import { useSkillIconSheet } from '../utils/useSkillIconSheet';
import {
  getClearedStages, isStageUnlocked, getSelectedStageId, setSelectedStageId, setSelectedFreeMode, unlockAllStages, resetProgress,
  clearWeaponUnlocks, clearWeaponBlueprints, markWeaponUnlocked, getStageHighScore,
  getStoryFlags, updateStoryFlags, setSelectedMission, getEventQuestMeta, getWallMeta, type SelectedMission,
  hasSubBlueprint, // UNIQUE_WEAPONS.md §19-6: ボス撃破解放のサブウェポン(現状=金環)の陳列ゲート
  getCastleBossCleared,
  loadChronicle,
} from '../data/progress';
// research/SORTIE_MAP_BOSS_ICONS.md: 作戦室の地図にボスの顔(出会った・倒していない)+徘徊の枠の抽選を作戦室で引く。
import { loadEncounteredBosses } from '../utils/bossEncounter';
import { loadDefeatedBosses } from '../utils/bossDefeated';
import { archiveRecordGroups } from '../utils/archiveRecordGroups'; // 資料室: 入手時期ごとの小見出し(社長指示2026-11-18)
import { buildBossStoryGroups, BOSS_STORY_ARCHIVE_ALL, loadReadBossStories, markBossStoryRead } from '../utils/bossStoryArchive'; // 資料室「特殊変異体」(社長指示2026-11-16「ボス全種にバックストーリー」)
import { BossStoryShelf, BossStoryBody } from './BossStoryShelf';
import { loadKenkiArchive } from '../utils/kenkiArchive'; // 資料室の孫悟空の欄=倒した時の名前と討伐の記録(社長指示2026-11-27)
import { ensureSortiePatrolPlan, patrolBossStages, type SortiePatrolPlan } from '../utils/sortiePatrolPlan';
import { mapBossFaces, PATROL_MAP_BOSS, stageFixedMapBossCandidates } from '../utils/sortieMapBosses';
import { OPS_MAP_PLACES } from '../data/opsMapPlaces';
// ユニーク武器システム(UNIQUE_WEAPONS.md §11-6): 装備設定画面の「銃スロット」欄+開発施設の棚。
import { SLOT_CATEGORIES, SLOT_TIERS, SLOT_CANDIDATES, bossUnlockSubKeys, subShelfVisible, type SlotCategory, type SlotTier } from '../data/weaponSlots';
import { getSlotLoadout, setSlotCandidate, unlockedWeaponKeys, shelfWeaponKeys, isTestWeaponUnlockAll, setTestWeaponUnlockAll } from '../utils/weaponSlot';
import { weaponDisplayName, weaponDescription, weaponIconName, gunMasteryKeyOfWeaponKey } from '../utils/weaponUtils';
// 熟練度の段階の札(research/MASTERY.md §6-3): 値は装備画面を描く時に保存から1回読む。
import { loadMastery, resetAllMastery, setAllMasteryMax } from '../utils/mastery';
import { masteryBadgeOf, masteryKeyOfSub } from '../utils/masteryView';
import { MasteryTag, MasteryMeter } from './MasteryBadge';
import { WeaponSkillLines } from './WeaponSkillLines'; // 武器の熟練度スキル(research/WEAPON_SKILLS.md §4)
import { weaponSkillLabelsForLevel } from '../utils/weaponSkills';
const GUN_CATEGORY_LABEL: Record<SlotCategory, string> = {
  handgun: 'ハンドガン', shotgun: 'ショットガン', rifle: 'ライフル', glauncher: 'グレネードガン',
};
// ステージ別の自己最高ランク表示(社長指示v0.25.3182)。rankLabel=「ランクn 罪名」の唯一の出どころ。
import { rankLabel } from '../utils/wallProgress';
import { clampRank } from '../utils/rankAssessor';
import { subsAllCompletedFromMeta, revisitCardState, canShowEx } from '../utils/storyProgress';
import {
  ARCHIVE_RECORDS, getArchiveRecord, loadStoryArchive, markRecordRead, consumeLatestUnlocked,
  isRecordUnlocked, shownUnlockedRecordIds,
  type ArchiveRecord, type StoryArchiveState,
} from '../data/storyArchive';
import { isUnlockAllOn, setUnlockAllOn, withUnlockAll } from '../utils/unlockAll'; // 開発用「すべて解放」(オンの間だけ全部解放済みに見える・記録は書き換えない)
import {
  getBgmVolume, getSfxVolume, setAudioMuted, setBgmVolume, setSfxVolume, setBgmScene, playSfx
} from '../audio/audioManager';
import BossRush from './BossRush'; // BOSS_MAKER.md §20: ボスラッシュ(練習モード)
// research/GROWTH.md v4(永続育成「強化」): 台帳=data、価格/上限の判定=utils。効果の適用はresetGame。
import { PLAYER_UPGRADES, PLAYER_UPGRADE_MAX_LEVEL } from '../data/playerUpgrades';
import { subWeaponBlurb } from '../data/subWeaponBlurbs';
import { playerUpgradeCost, growthScoreMult } from '../utils/playerUpgrades';
import type { PracticeSlot } from '../utils/bossPractice';
import { navSelectEl } from '../utils/menuNav'; // キャラを選んだら START へ選択の印を送る(キー/パッドの時だけ)

interface MissionSelectProps {
  /** 開いた直後に表示する画面(`?screen=bossrush` 等)。未指定なら拠点。v0.25.2861。 */
  initialScreen?: string | null;
  /** ボスラッシュの練習出撃。★ページ再読込せず通常の出撃と同じ経路で戦闘へ(v0.25.2862)。 */
  onStartPractice: (slot: PracticeSlot, characterClass: string) => void;
  onStartGame: (characterClass: string) => void;
  onStartBenchmark: (characterClass: string) => void;
  /** 資料室の「記録映像」からオープニングを見返す(research/UIUX_PROPOSAL.md P7)。App がオープニングを上に重ねる。 */
  onReplayOpening?: () => void;
}

// キャラ選択チップ: 選択中のクラスだけ、ドット絵をゲーム内と同じ「5コマ×ピンポン」歩きモーションで再生
// (社長指示v0.25.1578)。メニュー画面限定の孤立小コンポーネント=再レンダは自分(56ms間隔)に閉じる
// (CLAUDE.md再レンダ規律。プレイ中のHUDではないので毎フレーム相当でも影響なし)。
// コマのURLは idle スプライトURLの命名規則(…-idle.png → …-walk-N.png)から導出(全4クラス共通規則)。
// 並びはゲーム本体と同じ台帳(walkSequenceForIdleSrc)から引く=クラスごとのコマ数・順送り/往復に従う(v0.25.4922)。
const MENU_WALK_CYCLE_MS = 900;                      // 同 PINGPONG_WALK_CYCLE_MS
const MENU_WALK_DISPLAY_H = 50;                      // 旧 max-h-[50px] と同じ表示高さ
const MENU_WALK_ENABLED = typeof window === 'undefined' || new URLSearchParams(window.location.search).get('menuwalk') !== '0'; // ?menuwalk=0 で静止画へ復帰
// menuWalkFrameSrc は src/data/portraits.ts に集約(先読みと同じ規則を使うため・v0.25.2233)。
// 実機バグ修正(v0.25.1580「ガタガタずれる/つなぎがおかしい」): <img>+pixelated の非整数スケールは
// コマごとに nearest の間引き/太りが変わって輪郭が這う。→ キャンバスへ「整数倍nearest焼き→最終フィットは
// 平滑」の2段にして、全コマ同一の量子化=剛体的な動きにする(setStateも廃止=再レンダ0)。
// 社長指示2026-10-27「アバターは選択画面…にも反映」: 選んでいるアバターをコマごとに描き込む(置き方はゲーム中の焼き込みと同じ式・
// utils/avatarPlacement)。耳は頭の位置の台帳(playerHeadAnchors)で各コマの頭に付く。
const WalkingClassSprite: React.FC<{ idleSrc: string; alt: string; nudgeY: number; avatarId: AvatarId | null }> = ({ idleSrc, alt, nudgeY, avatarId }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const k = Math.min(3, Math.max(1, Math.ceil((MENU_WALK_DISPLAY_H * dpr) / 73))); // 整数倍(端末密度ぶんを確保)
    canvas.width = 86 * k;
    canvas.height = 73 * k;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false; // 焼きは nearest(ドットの太りを全コマ均一に)
    const imgs: HTMLImageElement[] = [];
    const seq = walkSequenceForIdleSrc(idleSrc);
    const frames = Math.max(...seq) + 1;
    for (let f = 0; f < frames; f++) { const im = new Image(); im.src = menuWalkFrameSrc(idleSrc, f); imgs.push(im); }
    const avParts = avatarId && AVATARS[avatarId] ? AVATARS[avatarId].parts : [];
    const partImgs = avParts.map(pt => { const im = new Image(); im.src = `${import.meta.env.BASE_URL}sprites/${pt.tex}.png`; return im; });
    const baseName = spriteNameFromUrl(idleSrc);
    const avBox = PLAYER_HITBOX * PLAYER_VISUAL_SCALE;
    let lastStep = -1;
    const stepMs = MENU_WALK_CYCLE_MS / seq.length;
    const draw = () => {
      const step = Math.floor((Date.now() % MENU_WALK_CYCLE_MS) / stepMs);
      if (step === lastStep) return;
      const im = imgs[seq[step] ?? 0];
      if (!im || !im.complete || im.naturalWidth === 0) return; // 未ロード中は前コマ表示のまま(チラつき防止)
      if (partImgs.some(pi => !pi.complete || pi.naturalWidth === 0)) return; // アバターが揃うまで前コマのまま(耳だけ遅れて出ない)
      lastStep = step;
      // 高解像度素材(社長決定v0.25.1763・NPC方式)の受け入れ: 素材がキャンバスより大きい=縮小になる時だけ
      // 平滑(linear相当)で焼く。等倍素材(現行)は従来どおり nearest(ドットの太りを全コマ均一に)=挙動不変。
      ctx.imageSmoothingEnabled = im.naturalWidth > canvas.width;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // アバター: 体の絵1px=キャンバスの kx px。足元=キャンバスの下端中央。尻尾(below)→体→耳(above)の順に描く。
      const kx = canvas.width / im.naturalWidth, ky = canvas.height / im.naturalHeight;
      const frameName = spriteNameFromUrl(im.src);
      const d = headAnchorDelta(frameName, baseName) ?? { dx: 0, dy: 0 };
      // 描く単位(avatarPartPieces)ごと=`leadingHalfBehind` の耳は進行方向側(右向きの絵の右半分)だけ体の後ろ。
      const drawParts = (which: 'above' | 'below') => avParts.forEach((pt, i) => {
        const pi = partImgs[i];
        const sr = avatarPartSrcRect(pt, pi.naturalWidth, pi.naturalHeight); // crop=1枚の絵から切った四角(無ければ全体)
        const r = placeAvatarPart(pt, sr.w, sr.h, avBox, avBox, PLAYER_ART_BASE_W / im.naturalWidth, d.dx, d.dy);
        for (const pc of avatarPartPieces([pt])) {
          if (pc.layer !== which) continue;
          const du = pc.u1 - pc.u0;
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(pi, sr.x + sr.w * pc.u0, sr.y, sr.w * du, sr.h,
            canvas.width / 2 + (r.left + r.width * pc.u0) * kx, canvas.height + r.top * ky, r.width * du * kx, r.height * ky);
        }
      });
      drawParts('below');
      ctx.imageSmoothingEnabled = im.naturalWidth > canvas.width;
      ctx.drawImage(im, 0, 0, canvas.width, canvas.height);
      drawParts('above');
    };
    draw();
    const iv = window.setInterval(draw, stepMs / 2);
    return () => window.clearInterval(iv);
  }, [idleSrc, avatarId]);
  return (
    <canvas
      ref={canvasRef}
      aria-label={alt}
      className="relative"
      style={{ height: MENU_WALK_DISPLAY_H, width: 'auto', transform: `translateY(${nudgeY}px) scale(1.08)`, transformOrigin: '50% 100%', transition: 'transform 140ms ease-out' }}
    />
  );
};

// 画面(導線): ホーム → ステージ選択 → ミッション詳細 → キャラ選択 → 装備選択 → スタート。
// ホームからはオプション / 開発施設 / 資料室 へも分岐する。UIデザインは後追い(ここは導線優先の仮UI)。
type Screen =
  | { name: 'home' }
  | { name: 'options' }
  | { name: 'weaponDev' }
  // research/GROWTH.md v4: 永続育成「強化」(ゴールド購入・4系統×5段・メーター式)。
  | { name: 'growth' }
  | { name: 'archive' }
  // BOT_AND_GHOST.md §2.14/§2.16 C: 独立メニュー「守護霊」(名前の決定+討伐の保持記録)。
  | { name: 'ghost' }
  | { name: 'bossRush' }
  | { name: 'stageSelect' }
  // from='home': 作戦室の地図/出撃の帯から直行した(research/UIUX_PROPOSAL.md P1)=任務詳細の「戻る」は作戦室へ(一覧を経由していない)。
  | { name: 'missionDetail'; stageId: string; mission?: SelectedMission; from?: 'home' }
  | { name: 'characterSelect'; stageId: string; mission?: SelectedMission; from?: 'home' }
  | { name: 'loadout' };

// 作戦室DS2化(UI_OVERHAUL.md §3-1-1・監査B-5): `?dshome=0` で旧ホーム(renderHome)へ丸ごと復帰。
// 既定=DS版。実装層は config/devtools.ts のモジュール定数の型(LowHpVignette.tsx:5と同型)。
const DS_HOME_DISABLED = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('dshome') === '0';
// 任意プレビュー。未指定なら既存の装備画面へ戻る(保存データには書かない)。
const COMMAND_PREVIEW = COMMAND_UI_ENABLED;
const DS_LOADOUT_PREVIEW = COMMAND_UI_ENABLED;

const LoadoutBody: React.FC<{ children: React.ReactNode }> = ({ children }) => DS_LOADOUT_PREVIEW ? (
  <NoBounceScroller className="ds-loadout-body min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain" style={{ touchAction: 'pan-y' }} moreColor="rgba(255, 179, 64, 0.85)">{children}</NoBounceScroller>
) : <>{children}</>;

// NoBounceScroller(縁バウンス殺し+続き下矢印)は共有部品化した(UI監査2026-08-29で全画面へ展開)。

// メニュー操作の「画面ごとの地図」を宣言済みの画面(1回目・research/MENU_NAV.md)。characterSelect は Shell を介さず自分の根に宣言している。
// ここに無い画面は従来の「矢印の向きで一番近い所へ」で動く。
const NAV_DECLARED_SCREENS: ReadonlySet<string> = new Set(['home', 'stageSelect', 'missionDetail', 'bossRush']);

// ★testScreen(TEST_HANDOFF/REQUEST-devbridge.md §D): いま出している画面の名前を DOM に置く
// (値は reportTestScreen と同じ TestScreenId)。**属性を足すだけ**で、見た目・レイアウトは変わらない。
// navScreen: メニュー操作の層の名前(data-nav-screen・research/MENU_NAV.md v3)。宣言のある画面(home/stageSelect/missionDetail/bossRush)だけ渡す=
// 渡さない画面は従来の「近い所へ飛ぶ」まま。属性を足すだけ=見た目・並びは不変。
const Shell: React.FC<{ children: React.ReactNode; fill?: boolean; dsHome?: boolean; loadout?: boolean; testScreen?: string; navScreen?: string }> = ({ children, fill, dsHome, loadout, testScreen, navScreen }) => (
  dsHome ? (
    // DS版ホームの地(UI_OVERHAUL.md §3-1-3): 背景=DS地(タイトル絵は使わない)+走査線+fill(全高)。
    // safe-areaは外周paddingのまま(帯・罫はパネル幅いっぱいでモックの計器感は成立)。
    // ★禁止プロパティ(監査A-3): このラッパー以下の祖先に transform/filter/backdrop-filter/
    // contain/will-change を付けない(glass-panelも使わない)=fixedモーダル2種が全画面に出る。
    // ※PC の横長では App の HudScale(transform: scale)がこの外側の祖先になる=fixed の基準はゲームの枠。これは設計どおり
    //   (小窓のポータル先も useHudPortalRoot で同じ包みの中・research/PC_SUPPORT.md 段3-2)。外さないこと。
    // 内容列は max-width 420px 中央寄せ(監査B-8: モック=340px電話判の構図保持)。
    // 縦に入らない端末(監査B-6)はパネル内スクロールを許容(overflow-y-auto)。
    <div
      data-screen={testScreen}
      data-nav-screen={navScreen}
      // 横長(PC)はスマホのホームバー避けの下余白(40px)を持ち込まない=盤の上下を揃える(クリエイティブ監査 #13)。
      className={`screen-in ds-home relative h-full w-full flex flex-col items-center justify-start overflow-hidden landscape:!pb-4 ${COMMAND_PREVIEW && loadout ? 'command-shell' : ''}`}
      style={{
        maxHeight: 'calc(100svh / var(--hud-s, 1))',
        paddingTop: 'max(env(safe-area-inset-top), 16px)',
        // 下余白は index.css の .ds-home(縦の短い画面=SE 級は小さく・社長報告2026-12-03「メニューが2行ずつ位しか見えてない」)。
        paddingLeft: 'max(env(safe-area-inset-left), 12px)',
        paddingRight: 'max(env(safe-area-inset-right), 12px)',
      }}
    >
      <div className="ds-scanline" aria-hidden="true" />
      {/* ★固定化(社長指示2026-08-29「基本固定するところは固定して」): ラッパーはスクロールさせない。
          スクロールするのは renderDsHome 内のリスト領域(ds-rows)だけ=計器(上段/マップ/出撃/フッタ)は
          常に固定で、ブラウザのページスクロール感を出さない。 */}
      {/* PC横長(PC_SUPPORT.md 段3-2): ホームだけ2列(左=計器と出撃/右=行リスト)にするので列を広げる。
          スマホは横向きを塞いでいる(OrientationGuard)ので landscape: はPCだけに効く。 */}
      <div className={`relative h-full w-full overflow-hidden ${loadout ? '' : 'landscape:!max-w-[1080px]'}`} style={{ maxWidth: COMMAND_PREVIEW && loadout ? 1180 : 420 }}>{children}</div>
    </div>
  ) : COMMAND_UI_ENABLED ? (
    <div data-screen={testScreen} data-nav-screen={navScreen} className="command-page-shell h-full w-full flex flex-col items-center overflow-hidden" style={{
      maxHeight: 'calc(100svh / var(--hud-s, 1))', paddingTop: 'max(env(safe-area-inset-top), 12px)',
      paddingBottom: 'max(env(safe-area-inset-bottom), 16px)',
      paddingLeft: 'max(env(safe-area-inset-left), 12px)', paddingRight: 'max(env(safe-area-inset-right), 12px)',
    }}>
      <NoBounceScroller nav={{ 'data-nav-scroll': '' }} className={`command-page w-full overflow-y-auto overflow-x-hidden overscroll-contain ${fill ? 'h-full' : 'max-h-full'}`} style={{ touchAction: 'pan-y' }} moreColor="#e9bd79">{children}</NoBounceScroller>
    </div>
  ) : (
  <div
    data-screen={testScreen}
    data-nav-screen={navScreen}
    className="screen-in h-full w-full flex flex-col items-center justify-start bg-[#0b0b12] overflow-hidden"
    style={{
      // 社長報告2026-08-20「ページが長いと下の方が少し切れる。スクロールしても届かない(守護霊メニュー)」:
      // body は position:fixed + height:100% で、モバイルのブラウザUI(アドレスバー)が出ている間は
      // 100% が可視領域より大きい。パネル(max-h-full)の下端が画面外に落ち、スクロール自体は末尾まで
      // 行けても「見える範囲」に最後の数十pxが入らない。可視ビューポート(svh)でクランプして直す
      // (svh未対応ブラウザでは無効値として無視され従来どおり=安全なフォールバック)。
      maxHeight: 'calc(100svh / var(--hud-s, 1))',
      backgroundImage: `linear-gradient(rgba(8,7,14,0.6), rgba(8,7,14,0.82)), url(${import.meta.env.BASE_URL}backgrounds/title-the-one.png)`,
      backgroundSize: 'cover',
      backgroundPosition: 'center top',
      backgroundAttachment: 'local',
      paddingTop: 'max(env(safe-area-inset-top), 16px)',
      paddingBottom: 'max(calc(env(safe-area-inset-bottom) + 24px), 40px)',
      paddingLeft: 'max(env(safe-area-inset-left), 12px)',
      paddingRight: 'max(env(safe-area-inset-right), 12px)',
    }}
  >
    {/* ページ全体(背景ごと)はスクロールさせない=ブラウザっぽさの元を排除。はみ出す時は
        枠(panel)の中だけがスクロールする(スクロールバーは全要素で非表示済み・overscroll-contain)。 */}
    {/* fill=true(任務詳細): パネルを常に全高にする=内容が短くても最下部固定フッター(ロール選択)が
        画面下端に落ちる(社長指示v0.25.1852。max-h-fullのままだと短いページでパネルが縮み中腰になる)。 */}
    {/* overflow-x-hidden + pan-y(社長報告2026-08-29「横にずれたり」): メニューのページは縦専用。
        iOSは overflow-y:auto だけだと横も auto 扱いになり、僅かな横はみ出しで横パンできてしまう。
        Shell配下に横スクロール容器は無い(キャラ選択のチップ帯はShell外)ので一律に殺してよい。 */}
    <NoBounceScroller nav={{ 'data-nav-scroll': '' }} className={`max-w-3xl w-full glass-panel rounded-none overflow-y-auto overflow-x-hidden overscroll-contain no-scrollbar ${fill ? 'h-full' : 'max-h-full'}`} style={{ touchAction: 'pan-y' }}>{children}</NoBounceScroller>
  </div>
  )
);

// 戻る/タイトルは常時表示=スクロール領域の先頭で sticky 固定(社長指示)。
// 戻る(Header共通)の音は1箇所に集約(監査B-3): 呼び出し側が個別にui-backを鳴らす必要はない
// (goHomeFromArchive等、遷移そのものに副作用がある戻るはここで音だけ足し、呼び出し元はそのまま渡せる)。
// 見た目は全画面共通の見出しの部品(PageHeader・research/UIUX_PROPOSAL.md P5)。en=英字の小注記(作戦室の行と同じ語)。
// subtitle は旧版(?design=0)の副題。新しい見出しでは note(その画面で知っておくべき一言)だけを出す。
const Header: React.FC<{ title: string; en?: string; note?: string; subtitle?: string; quiet?: boolean; onBack?: () => void }> = ({ title, en, note, subtitle, quiet, onBack }) => {
  const back = onBack ? () => { playSfx('ui-back'); onBack(); } : undefined;
  return (
  COMMAND_UI_ENABLED ? (
    <PageHeader title={title} en={en} note={note} quiet={quiet} onBack={onBack} />
  ) : (
  <div className="sticky top-0 z-20 px-5 pt-5 pb-3 text-center bg-[rgba(11,9,16,0.94)] backdrop-blur-md" style={{ borderBottom: '1px solid rgba(168,85,247,0.45)' }}>
    {back && (
      <button
        onClick={back}
        className="absolute top-3 left-3 h-9 px-2 text-purple-100/80 flex items-center gap-1 active:text-white"
        aria-label="戻る" data-nav-back
      >
        <PixelIcon name="chevron-left" size={16} /><span className="text-[12px] tracking-wide">戻る</span>
      </button>
    )}
    <h1 className="text-2xl font-semibold tracking-[0.08em] text-white gt-emboss ui-head-serif">{title}</h1>
    {subtitle && <p className="text-[12px] text-purple-200/55 mt-1 tracking-wide">{subtitle}</p>}
  </div>
  )
  );
};

// スキルのレア度別カラー(装備カード枠/ガチャ結果で共用)。
const RARITY_TEXT: Record<SkillRarity, string> = {
  normal: 'text-white/60', rare: 'text-sky-300', super: 'ui-acc-text',
};

// SKILL_BUILD_REDESIGN.md §16-10 ★A(持ち込み廃止)+§1-3/§20(B4・同行者枠の正式化): 出撃前スキル
// 持ち込みUIは撤去済み。装備メニューに残るのは「同行者」選択(守護霊系3種=COMPANION_SKILL_KEYS。
// 単一選択=gameStore.companionSkill/setCompanionSkillが正式フィールド。候補列挙のみここで使う)。
// **所持判定は掛けない**: 守護霊は全員が最初から所持(DEFAULT_OWNED_SKILLS)・ガチャ対象外
// (GACHA_EXCLUDED_SKILLS)・同行者枠=スキル枠の外(RUN_DRAFT_EXCLUDED_SKILLS)なので、
// 「解禁済みだけ出す」は成立しない(社長指摘2026-08-24)。3種は常に並ぶ。

// PACING_PUZZLE.md §6.19 M42 / STORY_UI_SPEC.md追補1-3: ミッション種別ラベル。文字で識別できるように
// し、色だけに依存しない(「色だけに依存せず、文字でも識別可能にする」)。stage.kind から導出する
// (追補1のStoryMissionType 'main'/'sub'/'ex' は新設せず、既存のStage.kindで代用=マッピング確定)。
const MISSION_TYPE_LABEL: Record<Stage['kind'], string> = { main: 'MAIN', ex: 'EX', free: 'FREE' };
// クリエイティブ監査第2回・第2手 B-1: タグ色を世界の紫黒トーンへ(MAIN/EXは琥珀の枡・角丸は付けない)。
const MISSION_TYPE_BADGE_CLS: Record<Stage['kind'], string> = {
  main: 'ui-acc-tag',
  ex: 'ui-acc-tag',
  free: 'bg-emerald-400/15 text-emerald-100',
};
// SUBミッション(任意サブ表示カード/洋館再訪)のバッジ。MAIN/EXと同じく文字で識別(色だけに依存しない)。
const SUB_BADGE_CLS = 'bg-purple-400/15 text-purple-100';

// キャラ選択の立ち絵URLは src/data/portraits.ts が唯一の出どころ(起動時プリロードと共用・v0.25.2224)。

// キャラ選択 左下の情報行(ラベル＋値＋補足)。立ち絵の上に出すので影を強めに。
const InfoLine: React.FC<{ label: string; value: string; sub?: string }> = ({ label, value, sub }) => (
  <div>
    <span className="text-[9px] uppercase tracking-wider text-white/55">{label}</span>
    <div className="text-[12.5px] font-semibold leading-snug text-white" style={{ textShadow: '0 1px 6px rgba(0,0,0,0.95)' }}>{value}</div>
    {sub && <div className="text-[10px] leading-snug text-white/70" style={{ textShadow: '0 1px 5px rgba(0,0,0,0.9)' }}>{sub}</div>}
  </div>
);

// キャラ選択の立ち絵。画像のロード完了後に「下からスッと」アニメを再生する(=未キャッシュの初回でも
// ロード前にアニメが終わって出てこない問題を防ぐ)。ロード前は非表示、完了で portrait-rise を付与。
// キャッシュ済みで onLoad を取りこぼす場合に備え img.complete も拾う。key=クラスで切替ごとに再マウント。
const CharPortrait: React.FC<{ src: string; alt: string }> = ({ src, alt }) => {
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => { if (ref.current?.complete) setLoaded(true); }, [src]);
  return (
    <img
      ref={ref}
      src={src}
      alt={alt}
      draggable={false}
      onLoad={() => setLoaded(true)}
      // PC の横長(段3-2): 全面に cover すると縦長の立ち絵(2:3)の胸から上しか映らない → 高さいっぱいに全身(index.css の .char-portrait)。
      className={`char-portrait pointer-events-none absolute inset-0 h-full w-full object-cover object-top ${loaded ? 'portrait-rise' : 'opacity-0'}`}
    />
  );
};

// キャラ選択の「光の粒」: 立ち絵の発光と同系(主に金色＋一部薄紫)が足元から立ち上ってフェード。
// CSS駆動・GPU合成で軽量(spanの transform/opacity のみ動かす)。index 由来の決定的シードなので
// キャラ切替で再レンダーしても値が変わらず=アニメが途切れない。
const CHAR_PARTICLE_COUNT = 20;
const CharSelectParticles: React.FC = () => {
  const rnd = (i: number, s: number) => { const x = Math.sin(i * 12.9898 + s * 78.233) * 43758.5453; return x - Math.floor(x); };
  return (
    <div className="char-particles pointer-events-none absolute inset-0 z-[5] overflow-hidden">
      {Array.from({ length: CHAR_PARTICLE_COUNT }).map((_, i) => {
        const left = 5 + rnd(i, 1) * 90;          // %
        const size = 2 + rnd(i, 2) * 4;           // px
        const dur = 5 + rnd(i, 3) * 6;            // s
        const delay = -rnd(i, 4) * dur;           // 負=最初からバラけて再生
        const rise = -(130 + rnd(i, 5) * 230);    // px 上へ
        const dx = (rnd(i, 6) - 0.5) * 60;        // px 横ドリフト
        const op = 0.35 + rnd(i, 7) * 0.5;
        const gold = rnd(i, 8) > 0.25;            // 大半は金、一部は薄紫
        const startBottom = 4 + rnd(i, 9) * 46;   // %（下〜中央から）
        const core = gold ? 'rgba(255,214,140,1)' : 'rgba(214,170,255,1)';
        const halo = gold ? 'rgba(255,200,110,0.55)' : 'rgba(190,140,255,0.5)';
        return (
          <span
            key={i}
            className="char-particle"
            style={{
              left: `${left}%`,
              bottom: `${startBottom}%`,
              width: size,
              height: size,
              background: `radial-gradient(circle, ${core} 0%, rgba(0,0,0,0) 70%)`,
              boxShadow: `0 0 ${size * 2.6}px ${size * 0.8}px ${halo}`,
              ['--p-rise' as string]: `${rise}px`,
              ['--p-dx' as string]: `${dx}px`,
              ['--p-dur' as string]: `${dur}s`,
              ['--p-delay' as string]: `${delay}s`,
              ['--p-op' as string]: op,
            }}
          />
        );
      })}
    </div>
  );
};

/**
 * 画面(Screen)→ テストブリッジの screenId。**唯一の対応表**にして、
 * `reportTestScreen`(A の read().screenId)と DOM の `data-screen`(D)が食い違わないようにする。
 */
const testScreenIdFor = (name: Screen['name']): TestScreenId => {
  switch (name) {
    case 'home': return 'opsRoom';
    case 'stageSelect': return 'stagePick';
    case 'missionDetail': return 'briefing';
    case 'characterSelect': return 'charSelect';
    case 'loadout': return 'loadout';
    default: return 'other';
  }
};

// 資料室の「操作記録」に出すチュートリアル(既読 ∪ 開発用「すべて解放」中は全部)。**ゲーム中に出す/出さないの判定(loadSeenForGate)には混ぜない。**
const loadSeenTutorialsShown = (): Set<TutorialId> => withUnlockAll(loadSeenTutorials(), TUTORIALS.map(t => t.id));

// 今の進行で出撃できるステージ(作戦地域の一覧と同じ条件=本編は解放済み、EXは条件成立(か ?exshow=1)で解放済み)。
const sortieableStages = (cleared: Set<string>): { mains: typeof STAGES; exs: typeof STAGES } => {
  const mains = STAGES.filter(s => s.kind === 'main' && isStageUnlocked(s, cleared));
  // EXノード(統合正本10.1 / 指示書8.1): 条件成立(再訪で薬を使用)まで一切出さない(伏せ表示もしない)。
  // hidden=旧ex2の残置データ(導線なし)。
  const storyFlags = getStoryFlags();
  // v0.25.3717(実機テスト用・社長「EXステージどこ」): `?exshow=1` でストーリー条件(薬使用)と
  // 解放条件を無視してEXを一覧に出す。製品挙動は不変(パラメータ無しなら従来どおり)。
  const exForced = (() => { try { return new URLSearchParams(window.location.search).get('exshow') === '1'; } catch { return false; } })();
  const exs = STAGES.filter(s => s.kind === 'ex' && !s.hidden && (exForced || (canShowEx(storyFlags) && isStageUnlocked(s, cleared))));
  return { mains, exs };
};

// 確認用(research/SORTIE_MAP_BOSS_ICONS.md・撮影用): `?mapbossdemo=1` で、地図に出し得る全ボスを「出会った・倒していない」扱いにし、
// 全ステージを出撃できる扱いにし、徘徊の枠の抽選を毎回「枠が開く」で引き直す。製品挙動は不変(パラメータ無しなら何もしない)。
// `?mapbossdemo=2` は同じ扱いで、徘徊の枠だけ「まだ出会っていない」=顔の代わりの「?」を見る(社長指示2026-12-01)。
// `?mapbosspatrol=astro|wraith|brawler|lake` を足すと、枠の1人をその人に決める(出られる最初のステージ)。
const MAP_BOSS_DEMO_PARAM = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('mapbossdemo') : null;
const MAP_BOSS_DEMO = MAP_BOSS_DEMO_PARAM === '1' || MAP_BOSS_DEMO_PARAM === '2';
const MAP_BOSS_DEMO_UNMET = MAP_BOSS_DEMO_PARAM === '2';
const MAP_BOSS_DEMO_PATROL = (() => {
  if (!MAP_BOSS_DEMO || typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('mapbosspatrol');
  return v === 'astro' || v === 'wraith' || v === 'brawler' || v === 'lake' ? v : null;
})();

const MissionSelect: React.FC<MissionSelectProps> = ({ onStartGame, onStartBenchmark, initialScreen, onStartPractice, onReplayOpening }) => {
  // 小窓のポータル先: PC の拡大の包みの中(包みの外=body)。fixed の基準も包み=ゲームの枠になる(段3-2 品質監査 A-2)。
  const portalRoot = useHudPortalRoot();
  const playDevice = usePlayDevice(); // 資料室の操作記録も PC は今手にある物の言葉で(§11-6)
  const padKind = usePadKindActive() || 'xbox'; // パッドの説明文に差し込む刻印の系統(系統が変わった時も描き直す)
  const captureMode = useCaptureMode(); // オプション「撮影モード」: 版数を隠す
  const [screen, setScreen] = useState<Screen>(initialScreen === 'bossrush' ? { name: 'bossRush' } : { name: 'home' });
  // 年表の実績(社長指示2026-10-14): 拠点で画面が変わるたびに達成を見る(強化・購入・ガチャの直後を拾う。初回だけ書く=軽い)。
  useEffect(() => { syncFeatChronicle(); }, [screen.name]);

  // ★テストブリッジ(TEST_HANDOFF/REQUEST-devbridge.md A)へ今の枝を報告する。
  // `?testbridge=1` が無ければ reportTestScreen は即returnする=通常プレイでは何も起きない。
  // 親(App)は 'menu' の時に何も書かないので、ここが唯一の書き手になる。
  useEffect(() => { reportTestScreen(testScreenIdFor(screen.name)); }, [screen.name]);
  // 出撃素材の先読み(社長報告v0.25.2230「ステージ開始時に10秒くらい固まる」)。ミッション詳細/キャラ選択に
  // 入った時点で、そのステージのテクスチャをバックグラウンドで取り始める。滞在中(ブリーフィングを読む・
  // キャラを選ぶ)に落とし終えれば出撃時の待ちがほぼ消える。キャッシュ済みなら即解決=無害。
  useEffect(() => {
    const stageId = 'stageId' in screen ? screen.stageId : '';
    if (stageId) prefetchStageTextures(getStage(stageId));
  }, [screen]);
  const [selectedClass, setSelectedClass] = useState<CharacterClass>('warrior');
  const [freeMode, setFreeMode] = useState(false);               // 出撃がフリー(周回・会話なし)か
  // 守護霊(同行者)ピッカー(社長指示2026-08-20: 装備から同行者欄を外し、キャラ選択の右端の
  // 「守護霊枠」から選ぶ)。開閉だけのUI状態なのでローカルstate。
  const [ghostPickerOpen, setGhostPickerOpen] = useState(false);
  const skillSheet = useSkillIconSheet(); // ピッカーのスキルアイコン(素材が無ければnull=絵文字)
  // 装備(サブ/スキル)はトップの独立「装備メニュー」で選び、store に永続。出撃時に resetGame が反映。
  const equippedSubs = useGameStore(state => state.pendingLoadout);
  const companionSkill = useGameStore(state => state.companionSkill);
  const ownedSkillLevels = shownOwnedSkillLevels(useGameStore(state => state.ownedSkillLevels)); // 開発用「すべて解放」中は全種最大Lv(保存は不変)
  // 装備メニュー最下部の「取得済みスキル」一覧(社長指示2026-08-25)。
  // ★React再描画規律: これは**メニュー画面でしか読まない永続値**(ガチャで増える)で、
  // ラン中に毎フレーム書き換わる類ではないので、配列購読でも毎フレーム再描画は起きない。
  const ownedSkills = shownOwnedSkills(useGameStore(state => state.ownedSkills));
  const setPendingLoadout = useGameStore(state => state.setPendingLoadout);
  const setCompanionSkill = useGameStore(state => state.setCompanionSkill);
  // アバターシステム(試験・第1弾)。装備メニュー内の独立枠。プリミティブ(string|null)購読のみ=React再描画規律に沿う。
  const avatarId = useGameStore(state => state.avatarId);
  const setAvatarId = useGameStore(state => state.setAvatarId);
  // DS版ホームの上段計器「G」(UI_OVERHAUL.md §3-0: 実データが引ける物だけ実値)。プリミティブ購読
  // (number)のみ・メニュー時の購入操作でしか変わらない=React再レンダ規律に沿う。
  const goldBalance = useGameStore(state => state.goldBalance);
  const [cleared, setCleared] = useState<Set<string>>(() => getClearedStages());
  // research/SORTIE_MAP_BOSS_ICONS.md §3: 作戦室(home)が表示された時に、次の出撃の徘徊の枠を引いて保存する
  // (保存があれば引き直さない=開き直し・再起動で変わらない。出撃した時にゲームループが取り出して消す)。
  // 地図の部品には置かない(?dsmap=0・旧ホームでも引く)。
  const [patrolPlan, setPatrolPlan] = useState<SortiePatrolPlan | null>(null);
  const homeShown = screen.name === 'home';
  const sortieableIds = useMemo(() => {
    if (MAP_BOSS_DEMO) return new Set(Object.keys(OPS_MAP_PLACES));
    const { mains, exs } = sortieableStages(cleared);
    return new Set([...mains, ...exs].map(s => s.id));
  }, [cleared]);
  useEffect(() => {
    if (!homeShown) return;
    const rollIn = {
      sortieableStageIds: [...sortieableIds],
      stage1CastleCleared: MAP_BOSS_DEMO || getCastleBossCleared('stage-1'),
      forceOpen: MAP_BOSS_DEMO,
    };
    if (MAP_BOSS_DEMO_PATROL) { // 確認用: 枠の1人を決め打ち(保存はしない)
      const st = patrolBossStages(MAP_BOSS_DEMO_PATROL, rollIn)[0];
      setPatrolPlan(st ? { boss: MAP_BOSS_DEMO_PATROL, stageId: st } : { boss: 'none' });
      return;
    }
    setPatrolPlan(ensureSortiePatrolPlan(rollIn, Math.random, MAP_BOSS_DEMO));
  }, [homeShown, sortieableIds]);
  // 地図に出す顔(§2)。作戦室を開いた時だけ計算する(毎フレームの購読はしない)。
  const mapFaces = useMemo(() => {
    if (!homeShown) return [];
    const demoKeys = MAP_BOSS_DEMO
      ? new Set([...stageFixedMapBossCandidates().map(f => f.key), ...(MAP_BOSS_DEMO_UNMET ? [] : Object.values(PATROL_MAP_BOSS).map(p => p.key))])
      : null;
    return mapBossFaces({
      encountered: demoKeys ?? loadEncounteredBosses(),
      defeated: demoKeys ? new Set<string>() : loadDefeatedBosses(),
      sortieableStageIds: sortieableIds,
      patrol: patrolPlan,
      kenkiLevel: loadKenkiLevel(),
    });
  }, [homeShown, sortieableIds, patrolPlan]);
  // 作戦室の地図で選んだ作戦地域(社長 2026-11-25「ボスアイコンで、ステージカテゴリが選択される」)。null=開いた時の出撃先(NEXT/前回)。
  // 押した時だけ変わる React の state(毎フレーム再描画しない)。この画面を開き直すと(部品が作り直されると)開いた時の形に戻る。
  const [mapPickId, setMapPickId] = useState<string | null>(null);

  // PACING_PUZZLE.md §6.18 バッチM41: 資料室(未読バッジ+閲覧)+「資料が追加されました」ポップアップ。
  // storyArchive は heartbeat/chronicle と同じ「必要時に1回読む」方針(store購読なし・React再描画規律)。
  // archiveState はマウント時に1回読み、資料を開いた(既読化した)/資料室に入った時だけ明示的に
  // 読み直す(毎フレーム購読ではなく、ユーザー操作起点の局所的な再計算)。
  const [archiveState, setArchiveState] = useState<StoryArchiveState>(() => loadStoryArchive());
  const refreshArchiveState = () => setArchiveState(loadStoryArchive());
  const unreadArchiveCount = shownUnlockedRecordIds(archiveState).filter(id => !archiveState.readRecordIds.includes(id)).length;
  const goArchive = () => { playSfx('ui-select'); refreshArchiveState(); setSeenTutorials(loadSeenTutorialsShown()); setScreen({ name: 'archive' }); };
  const goHomeFromArchive = () => { refreshArchiveState(); setScreen({ name: 'home' }); };
  const [openArchiveRecordId, setOpenArchiveRecordId] = useState<string | null>(null);
  const handleOpenArchiveRecord = (id: string) => {
    playSfx('ui-select');
    markRecordRead(id);
    refreshArchiveState();
    setOpenArchiveRecordId(id);
  };
  const closeArchiveRecord = () => { playSfx('ui-back'); setOpenArchiveRecordId(null); };
  // 操作記録(社長指示v0.25.2252「一度見たやつ資料室にまとめよう」): 一度見たチュートリアルを読み返す。
  // archiveState と同じ方針で、資料室に入った時だけ読み直す(store購読なし=毎フレーム再描画しない)。
  const [seenTutorials, setSeenTutorials] = useState<Set<TutorialId>>(() => loadSeenTutorialsShown());
  // ユニーク武器システム(UNIQUE_WEAPONS.md §3-3/§6): 銃スロットの装備設定(恒久・localStorage 1キー)。
  const [slotLoadout, setSlotLoadoutState] = useState(() => getSlotLoadout());
  const [weaponCategory, setWeaponCategory] = useState<SlotCategory>('handgun');
  const [loadoutSection, setLoadoutSection] = useState<'guns' | 'subs' | 'avatar' | 'skills'>('guns');
  const pickSlotCandidate = (category: SlotCategory, tier: SlotTier, key: string) => {
    playSfx('ui-select');
    setSlotCandidate(category, tier, key);
    setSlotLoadoutState(getSlotLoadout());
  };
  const [openTutorialId, setOpenTutorialId] = useState<TutorialId | null>(null);
  const openTutorial = TUTORIALS.find(t => t.id === openTutorialId) ?? null;
  const handleOpenTutorial = (id: TutorialId) => { playSfx('ui-select'); setOpenTutorialId(id); };
  const closeTutorial = () => { playSfx('ui-back'); setOpenTutorialId(null); };
  // 特殊変異体(社長指示2026-11-16「ボス全種にバックストーリー」): 倒した記録は資料室を開いた時に1回だけ読む
  // (store購読なし=毎フレーム再描画しない)。開発用の ?archiveall=1 は全部開く(表示だけ)。
  const archiveShown = screen.name === 'archive';
  // 既読(本文を開いたか)は開いた時に書き、この状態だけ差し替える(倒した記録は読み直さない)。
  const [bossStoryRead, setBossStoryRead] = useState<Set<string>>(() => loadReadBossStories());
  const bossStoryDefeated = useMemo(() => (archiveShown ? loadDefeatedBosses() : new Set<string>()), [archiveShown]);
  const kenkiArchive = useMemo(() => (archiveShown ? loadKenkiArchive(loadChronicle()) : null), [archiveShown]);
  const bossStoryGroups = useMemo(
    () => (archiveShown ? buildBossStoryGroups(bossStoryDefeated, BOSS_STORY_ARCHIVE_ALL, bossStoryRead, kenkiArchive) : []),
    [archiveShown, bossStoryDefeated, bossStoryRead, kenkiArchive],
  );
  const [openBossStoryKey, setOpenBossStoryKey] = useState<string | null>(null);
  const openBossStory = bossStoryGroups.flatMap(g => g.cells).find(c => c.entry.key === openBossStoryKey && c.unlocked) ?? null;
  const handleOpenBossStory = (key: string) => { playSfx('ui-select'); setBossStoryRead(markBossStoryRead(key)); setOpenBossStoryKey(key); };
  const closeBossStory = () => { playSfx('ui-back'); setOpenBossStoryKey(null); };
  // 「資料が追加されました」ポップアップ: ホーム表示(=このコンポーネントのマウント)時に1回だけ
  // latestUnlockedRecordIds を読む。閉じたら consumeLatestUnlocked() で永続側もクリアし、再表示しない。
  const [newRecordsNotice, setNewRecordsNotice] = useState<string[]>(() => loadStoryArchive().latestUnlockedRecordIds);
  const closeNewRecordsNotice = () => {
    playSfx('ui-back');
    consumeLatestUnlocked();
    setNewRecordsNotice([]);
  };
  // 統合正本8.2 / 指示書6.2: サブ未完了で初回エンディングを見た後だけ、一度きりのヒントを出す。
  // 閉じたら hintShown を永続化して二度と出さない(通常EDを「バッドエンド」とは呼ばない)。
  const [storyHintNotice, setStoryHintNotice] = useState<boolean>(() => {
    const f = getStoryFlags();
    return f.endingSeen && !f.hintShown && !subsAllCompletedFromMeta();
  });
  const closeStoryHintNotice = () => {
    playSfx('ui-back');
    updateStoryFlags({ hintShown: true });
    setStoryHintNotice(false);
  };

  // BOT_AND_GHOST.md §2.14/§2.16 C: 独立メニュー「守護霊」。討伐記録(G5アルバム)は
  // storyArchive と同じ「入った時に1回だけ読む」方針(store購読なし=毎フレーム再描画しない)。
  const [ghostAlbum, setGhostAlbum] = useState<BossClearCard[]>([]);
  // §2.17(GHOST-DUO-RECORDS): 同行撃破台帳(二枠のうちの同行枠)。ソロ台帳と同じく入った時に1回だけ読む。
  const [duoAlbum, setDuoAlbum] = useState<BossClearCard[]>([]);
  const [ghostSlotRecords, setGhostSlotRecords] = useState<Record<string, BossStyleSlot>>({});
  const [selectedGhostSlot, setSelectedGhostSlot] = useState(GHOST_DOSSIER_SLOTS[0].slotKey);
  const [ghostInbox, setGhostInbox] = useState<Record<string, GhostInboxItem>>({});
  const [fixedGhostStats, setFixedGhostStats] = useState<Record<string, FixedGhostStat>>({});
  const [ghostSyncState, setGhostSyncState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [ghostSyncUpdatedAt, setGhostSyncUpdatedAt] = useState(0);
  const [ghostNewSummary, setGhostNewSummary] = useState({ uses: 0, likes: 0 });
  const [ghostInboxCursor, setGhostInboxCursor] = useState(0);
  const [openAlly, setOpenAlly] = useState<GhostAllySnapshot | null>(null);
  const goGhost = () => {
    playSfx('ui-select');
    const profile = loadPlayerProfile();
    const album = buildAlbumCards(profile);
    setGhostAlbum(album);
    setGhostSlotRecords(profile?.bossStyles ?? {});
    setSelectedGhostSlot(album.find(card => GHOST_DOSSIER_SLOTS.some(slot => slot.slotKey === card.slotKey))?.slotKey ?? GHOST_DOSSIER_SLOTS[0].slotKey);
    setDuoAlbum(buildDuoAlbumCards(loadDuoAlbum()));
    setGhostInbox(loadGhostInbox());
    setFixedGhostStats(loadFixedGhostStats());
    setGhostSyncState('loading');
    setGhostNewSummary({ uses: 0, likes: 0 });
    setGhostInboxCursor(0);
    setScreen({ name: 'ghost' });
    void refreshGhostInbox().then(result => {
      if (!result) {
        setGhostSyncState('error');
        return;
      }
      setGhostInbox(result.inbox);
      setFixedGhostStats(result.fixedStats);
      setGhostSyncUpdatedAt(result.updatedAt);
      setGhostNewSummary({ uses: result.newUses, likes: result.newLikes });
      setGhostInboxCursor(result.cursor);
      setGhostSyncState('ready');
    });
  };

  // 新着は守護霊部屋へ反映された後にだけ既読にする。通信失敗時は次回入室で再取得できる。
  useEffect(() => {
    if (screen.name !== 'ghost' || ghostInboxCursor <= 0) return;
    const timer = window.setTimeout(() => {
      void acknowledgeGhostInbox(ghostInboxCursor).then(ok => {
        if (ok) setGhostInboxCursor(0);
      });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [screen.name, ghostInboxCursor]);

  // タイトル曲の自動再生制限対策(初回タップで確実に再生開始)。
  useEffect(() => {
    const kick = () => setBgmScene('menu');
    window.addEventListener('pointerdown', kick, { once: true });
    return () => window.removeEventListener('pointerdown', kick);
  }, []);
  // ステージ選択へ入るたびにクリア状況を読み直す(ゲームから戻った直後の解放を反映)。
  const goBossRush = () => { playSfx('ui-select'); setScreen({ name: 'bossRush' }); };
  const goStageSelect = () => { playSfx('ui-select'); setCleared(getClearedStages()); setScreen({ name: 'stageSelect' }); };

  // --- 開始処理 ---------------------------------------------------------
  const startMission = (stageId: string, charId: CharacterClass, mission: SelectedMission = 'main') => {
    playSfx('mission-start');
    useGameStore.getState().setDanceTestMode(false);
    setSelectedStageId(stageId);          // 勝利時にこのステージをクリア扱いにする(App側)
    setSelectedFreeMode(freeMode);        // フリー(周回)=会話なし & クリア進行に影響させない
    setSelectedMission(mission);          // 'revisit'=洋館［SUB］再訪(会話なし・保存槽ゴール・任務報告なし)
    // 装備(サブ/スキル)はトップの装備メニューで選んだ永続値を resetGame がそのまま反映する(ここでは触らない)。
    onStartGame(charId);
  };

  // ====================================================================
  // ホーム(ミッション選択画面)
  // ====================================================================
  const renderHome = () => (
    <>
      <Header title="拠点" />
      <div className="p-3 space-y-2">
        <HubButton icon={<PixelIcon name="swords" size={18} />} label="作戦準備" desc="作戦地域を選ぶ" onClick={goStageSelect} accent delay={0} />
        {/* BOSS_MAKER.md §20(社長指示「ボスラッシュを正式にメニュー化。作戦室にならぶ形」)。
            一度戦ったことのあるボスと何度でも練習できる。進行・記録・所持金には一切残らない。
            v0.25.3358 社長指示: 名称「ボスラッシュ」→「変異体対策室」(賞金首=小ボスも並べる方針とセット)。 */}
        <HubButton icon={<PixelIcon name="crosshair" size={18} />} label="変異体対策室" desc="戦った変異体と練習する" onClick={goBossRush} delay={25} />
        {/* SKILL_BUILD_REDESIGN.md §16-10 ★A(持ち込み廃止): スキルの持ち込みは撤去。ここで選ぶのは
            サブウェポンと同行者(守護霊)のみ。ラン中のスキルは全てレベルアップの抽選で組む。 */}
        <HubButton icon={<PixelIcon name="check" size={18} />} label="装備" desc="サブウェポン1 / アバター" onClick={() => setScreen({ name: 'loadout' })} delay={50} />
        <HubButton icon={<PixelIcon name="wrench" size={18} />} label="開発施設" desc="銃 / サブウェポン / スキル解放" onClick={() => setScreen({ name: 'weaponDev' })} delay={100} />
        {/* research/GROWTH.md v4(永続育成): ゴールドで4系統を段階購入。有効段数は次の出撃から反映。 */}
        <HubButton icon={<PixelIcon name="trending-up" size={18} />} label="強化" desc="体力 / 攻撃力 / 弾数 / ゴールド" onClick={() => setScreen({ name: 'growth' })} delay={125} />
        <HubButton icon={<PixelIcon name="book" size={18} />} label="資料室" desc="記録 / 変異体資料" onClick={goArchive} delay={150} badge={unreadArchiveCount > 0 ? 'NEW' : undefined} />
        {/* BOT_AND_GHOST.md §2.14(社長裁定「独立メニュー化しよう」): 守護霊=名前の決定+討伐の保持記録。
            資料室(操作記録・物語資料)とは別物なので独立させる。名称/位置は叩き台。 */}
        <HubButton icon={<PixelIcon name="flame" size={18} />} label="守護霊" desc="名前 / 討伐記録" onClick={goGhost} delay={175} />
        {/* オプションは最下段(社長指示v0.25.1781)。 */}
        <HubButton icon={<PixelIcon name="gear" size={18} />} label="オプション" desc="音量 / 各種設定" onClick={() => setScreen({ name: 'options' })} delay={200} />
        <p className="pt-1 text-center text-[11px] text-white/35" style={captureMode ? { visibility: 'hidden' } : undefined}>v{__APP_VERSION__}</p>
      </div>
      {renderHomeNotices()}
    </>
  );

  // ホームのfixedモーダル2種(旧ホーム/DS版ホーム共通・UI_OVERHAUL.md §3-3-3の検収点)。JSXは従来の
  // renderHome内にあったものをそのまま切り出し(見た目・挙動は不変)。DS版ではShellのDSラッパーに
  // transform/filter/backdrop-filter/contain/will-change が無い(監査A-3)ので viewport全画面に出る。
  const renderHomeNotices = () => (
    <>
      {/* PACING_PUZZLE.md §6.18 M41 / STORY_UI_SPEC.md 8章: エンディング(勝利)後にメニューへ戻った時の
          「資料が追加されました」ポップアップ。ホーム表示(=マウント)時に非空なら1回だけ出す。閉じるだけで
          強制遷移なし(仕様書11章「非採用」)。見た目は既存モーダルと同じglass-panelトーン・強glowなし。 */}
      {newRecordsNotice.length > 0 && (
        <div
          data-nav-modal="home-notice"
          className="fixed inset-0 z-50 flex items-center justify-center px-3"
          style={{ background: 'rgba(11, 11, 18, 0.85)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' }}
        >
          <div className="glass-panel command-panel w-full max-w-sm rounded-none px-4 py-5 text-center">
            <div className="mb-1 text-[10px] uppercase tracking-widest text-amber-200/70">お知らせ</div>
            {/* 統合正本8.1 / 指示書6.1の確定文言。 */}
            <h3 className="mb-2 text-lg font-semibold text-amber-100">
              新しい資料が資料室に追加されました
            </h3>
            <p className="mb-4 text-[12px] leading-relaxed text-white/75">
              追加された記録は{newRecordsNotice.length}件
            </p>
            <button
              type="button"
              onClick={closeNewRecordsNotice}
              data-nav-default data-nav-back
              className="w-full rounded-none bg-amber-400/15 px-3 py-2.5 text-[12px] font-semibold text-amber-100"
            >
              閉じる
            </button>
          </div>
        </div>
      )}
      {/* 統合正本8.2: サブ未完了ヒント(初回EDの後のみ・一度きり)。資料追加ポップアップとは排他
          (medicine経路=サブ3本完了とhint経路=未完了は同時に成立しない)。 */}
      {newRecordsNotice.length === 0 && storyHintNotice && (
        <div
          data-nav-modal="home-notice"
          className="fixed inset-0 z-50 flex items-center justify-center px-3"
          style={{ background: 'rgba(11, 11, 18, 0.85)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' }}
        >
          <div className="glass-panel command-panel w-full max-w-sm rounded-none px-4 py-5 text-center">
            <div className="mb-1 text-[10px] uppercase tracking-widest text-purple-200/70">お知らせ</div>
            <p className="mb-4 text-[13px] leading-relaxed text-white/85">
              サブミッション「身元不明民間人の救助」をすべて達成すると、新しい資料が見つかる。
            </p>
            <button
              type="button"
              onClick={closeStoryHintNotice}
              data-nav-default data-nav-back
              className="w-full rounded-none bg-purple-400/15 px-3 py-2.5 text-[12px] font-semibold text-white/85"
            >
              閉じる
            </button>
          </div>
        </div>
      )}
    </>
  );

  // ====================================================================
  // ホーム(DS2版・UI_OVERHAUL.md §3-1。ビジュアルの正=アーティファクトv3「01 作戦室ホーム」)
  // 旧renderHomeは ?dshome=0 用のlegacyとして残す(§3-1-1)。Screen状態機械・遷移ハンドラ・
  // モーダル・NEWバッジ算出は現行のまま=このバッチで触るのはホーム画面の見た目だけ。
  // ====================================================================
  const renderDsHome = () => {
    // 次の作戦地域(§3-1-2b・純関数)。cleared はホーム再表示のたびに最新state、storyFlags は描画時読取
    // (renderStageSelectと同じ作法。メニュー画面のみの読取=毎フレーム再レンダなし)。
    const opStage = nextOperationStage(STAGES, cleared, getStoryFlags());
    // 地図から直接出撃(research/UIUX_PROPOSAL.md P1): 地図の NEXT の印と同じ任務(sortieTarget・決め方は1本)。
    // 出撃の帯・NEXT の印を押すと任務詳細へ直行(作戦地域の一覧を経由しない)。次が無い(全部クリア等)時は
    // 最後に出撃した任務(出撃時に書く selectedStage の記録)=地図は「前回」の印。記録も無ければ null
    // =帯は今までどおり一覧へ行く(地図の下端の任務名も出ない)。
    const target = sortieTarget(STAGES, opStage, cleared, getStoryFlags(), getSelectedStageId());
    // 地図で選んだ作戦地域(utils/opsMapSelect)。選べるのは地図の印かボスの顔があるステージ+NEXT の1つ先の未解放だけ。
    // 出撃の帯・地図の下端の札と場所名・SECTOR の札は選択中を言う(開いた時は NEXT / 前回=target)。
    const mapLocked = lockedPreviewStage(STAGES, target);
    const mapCtx = { stages: STAGES, cleared, target, sortieableIds, locked: mapLocked };
    const mapPick = currentMapPick(mapPickId, mapCtx);
    // まだ行っていないが出撃できる場所(通常は任意のチュートリアル=目標にはしない・押せば選べる)。
    const mapOpen = openMapStages(mapCtx);
    const pickLocked = mapPick?.kind === 'locked';
    const sortieDest = mapPick && !pickLocked ? mapPick.stage : null;
    // DAY は開いた時の出撃先のまま(選び直しで変えない)。
    const nextStage = target?.kind === 'last' ? target.stage : opStage;
    const sectorName = mapPick ? (pickLocked ? LOCKED_PLACE_NAME : mapPick.stage.locationTitle) : nextStage?.locationTitle ?? '—';
    // DAYの掟(監査A-8): 次の作戦地域が timeLabel を持つ(=日時を意図的にぼかすステージ)場合は
    // DAY項目ごと省く(数字で暴露しない)。
    const showDay = !!nextStage && !nextStage.timeLabel;
    const goSortieDest = sortieDest
      ? () => { playSfx('ui-select'); setScreen({ name: 'missionDetail', stageId: sortieDest.id, from: 'home' }); }
      : null;
    // 地図の印・顔を押した時: 選択中を移すだけ(画面は移らない)。選択中のステージをもう一度押すと出撃の帯と同じ任務詳細へ
    // (地図の輪が縮んで弾けてから呼ばれる=DsStoryMap)。未解放を選んだ時・未解放をもう一度押した時は鈍い音(行けない)。
    const onMapPick = (stageId: string) => {
      if (mapPick && mapPick.stage.id === stageId) {
        if (goSortieDest) goSortieDest(); else if (pickLocked) playSfx('ui-deny');
        return;
      }
      const lockedPick = !!mapLocked && mapLocked.id === stageId;
      playSfx(lockedPick ? 'ui-deny' : 'ui-select');
      setMapPickId(stageId);
    };
    // 灰の帯(未解放)を押した時: 重く小さく沈んで戻る(押したが開かない手応え)+鈍い音。
    const bumpLockedBand = (el: HTMLElement) => {
      playSfx('ui-deny');
      el.animate?.([
        { transform: 'translateY(0) scale(1)' },
        { transform: 'translateY(2px) scale(0.985)', offset: 0.35, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
        { transform: 'translateY(0) scale(1)' },
      ], { duration: 280, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' });
    };
    // 新しい行は自分で playSfx('ui-select') を鳴らす(監査A-2: HubButton内蔵の音が消えるため)。
    // goStageSelect / goArchive / goGhost / goBossRush は自前発音ハンドラ=ここでは鳴らさない(二重防止)。
    const dsRow = (
      label: string, en: string, desc: string, onClick: () => void, delay: number, badge?: string
    ) => (
      <button type="button" data-nav-cursor="row" className="ds-row menu-item-in" style={{ animationDelay: `${delay}ms` }} onClick={onClick}>
        <span>
          <span className="ds-row-l">{label}{badge && <span className="ds-row-new">{badge}</span>}</span>
          <span className="ds-row-en">{en}</span>
        </span>
        <span className="ds-row-d">{desc}</span>
      </button>
    );
    return (
      <>
        {/* 内容列(★v0.25.4060で固定化・社長指示「基本固定するところは固定して」): 計器
            (上段/飾り計器/マップ/出撃)とフッタは**固定**。スクロールするのは行リスト領域
            (ds-rows・flex-1)だけで、通常の端末では行も全部収まる=何もスクロールしない。
            短い可視域(iPhone SE級・監査B-6)でも動くのはリストだけ。入り=menu-item-inカスケード(監査B-7)。 */}
        {/* PC横長(段3-2・クリエイティブ監査 #1〜#4/#9〜#11): 上段(OPERATIONS ROOM/G)とフッタは盤の上辺・下辺に全幅で取り付き、
            その間に2列(左=マップ/出撃・右=行リスト)を上辺を揃えて上下中央に置く。縦720の1列では行リストが入り切らなかった。
            縦持ちは列の箱を display:contents で消して従来の1列のまま(DOM の順=上から下)。 */}
        <div className="flex h-full w-full flex-col" style={{ padding: '10px 12px' }}>
          <div className="ds-top menu-item-in" style={{ animationDelay: '0ms' }}>
            <span className="ds-top-big gt-emboss">OPERATIONS ROOM ── 作戦室</span>
            {/* 実データが引ける物だけ実値(§3-0): G=goldBalance。RANK等の嘘の数字は出さない。 */}
            <span><span className="ds-top-v type-num">{goldBalance.toLocaleString()}G</span></span>
          </div>
          <div className="contents landscape:my-auto landscape:flex landscape:min-h-0 landscape:items-start landscape:gap-x-14">
            <div className="ds-home-left contents landscape:flex landscape:min-w-0 landscape:flex-[58] landscape:flex-col">
              {/* 横長の時だけ: 地図の見出しを箱の外へ(右の列の「PREP ── 準備」と同じ書式・同じ高さ)。縦持ちは地図の中の札のまま=これは出ない。 */}
              <div className="ds-glabel ds-glabel-sector menu-item-in" style={{ animationDelay: '25ms' }}>SECTOR ── <SwapText value={sectorName} /></div>
              {showDay && <div className="ds-deco menu-item-in" style={{ animationDelay: '25ms' }}>
                <span className="type-num">DAY {nextStage.day}</span>
              </div>}
              <div className="menu-item-in" style={{ animationDelay: '50ms' }}>
                <DsStoryMap stages={STAGES} cleared={cleared} target={target} pick={mapPick} locked={mapLocked} open={mapOpen} sectorLabel={sectorName} bossFaces={mapFaces}
                  onPick={onMapPick} onOthers={goStageSelect} />
              </div>
              {/* 出撃=アンバーの主役行。次の任務があれば帯に任務名を載せ、押すと任務詳細へ直行(P1)。無ければ作戦地域の一覧(従来どおり)。
                  サブ行「作戦地域: 〇〇」は廃止(社長指示2026-08-29「いらないかも。その上の図にあるから」
                  =マップのSECTORタグが同じ情報を持つため重複)。 */}
              {/* 未解放を選んだ時は灰色の帯で「未解放」+開く条件だけ(任務名は出さない・右の矢印なし・押しても何もしない)。 */}
              {/* 帯は1本のまま琥珀⇄灰を切り替える(光が抜ける/灯る=index.css .ds-sortie.is-locked)。字は地図の下端の場所名より少し遅れて入れ替わる。 */}
              <button type="button" data-testid="ops-sortie" data-nav-default data-nav-cursor="dark" className={`ds-sortie menu-item-in${pickLocked ? ' is-locked' : ''}`} style={{ animationDelay: '320ms' }}
                aria-disabled={pickLocked || undefined}
                onClick={pickLocked ? e => bumpLockedBand(e.currentTarget) : (goSortieDest ?? goStageSelect)}>
                <span className="ds-sortie-t1 block shrink-0"><SwapText value={pickLocked ? '未解放' : '出撃'} delayMs={70} /></span>
                {/* 帯は任務名だけ(場所の名は地図の下端が持つ=同じ名を2度言わない)。 */}
                {(sortieDest || pickLocked) && (
                  <span className="ds-sortie-dest"><SwapText value={pickLocked ? lockedSortieHint(mapPick?.after) : sortieDest?.main.title ?? ''} delayMs={70} /></span>
                )}
                <PixelIcon name="chevron-right" size={18} className="ds-sortie-chev shrink-0" />
              </button>
            </div>
            {/* 行リストだけがスクロール領域(通常は全部収まる=スクロール発生なし)。縁バウンスも殺す。
                続き矢印は作戦室色=アンバー。 */}
            <NoBounceScroller nav={{ 'data-nav-group': 'rows', 'data-nav-kind': 'list', 'data-nav-scroll': '' }} className="ds-home-rows flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain no-scrollbar landscape:max-h-full landscape:min-w-0 landscape:flex-[42]" style={{ touchAction: 'pan-y' }} moreColor="rgba(255, 179, 64, 0.85)">
              <div className="ds-glabel menu-item-in" style={{ animationDelay: '100ms' }}>PREP ── 準備</div>
              {dsRow('装備', 'LOADOUT', '銃 / サブウェポン / アバター', () => { playSfx('ui-select'); setScreen({ name: 'loadout' }); }, 125)}
              {dsRow('強化', 'GROWTH', '体力 / 攻撃 / 弾数 / G', () => { playSfx('ui-select'); setScreen({ name: 'growth' }); }, 150)}
              {dsRow('開発施設', 'R&D', 'スキル / サブウェポン解放', () => { playSfx('ui-select'); setScreen({ name: 'weaponDev' }); }, 175)}
              <div className="ds-glabel menu-item-in" style={{ animationDelay: '200ms' }}>RECORDS ── 記録</div>
              {dsRow('資料室', 'ARCHIVE', '記録 / 変異体資料', goArchive, 225, unreadArchiveCount > 0 ? 'NEW' : undefined)}
              {dsRow('守護霊', 'GUARDIANS', '名前 / 討伐記録', goGhost, 250)}
              {dsRow('変異体対策室', 'DRILLS', 'ボス再戦 / 演習', goBossRush, 275)}
            </NoBounceScroller>
          </div>
          <div className="ds-foot menu-item-in landscape:!mt-0" style={{ animationDelay: '300ms' }}>
            {/* 音を消す/戻すボタンはオプションの右隣(社長指示2026-11-08「ミュートボタンオープニングから押せるようにしといて」)。 */}
            <span className="flex items-center gap-1">
              <button
                type="button"
                className="ds-foot-options"
                aria-label="オプション"
                onClick={() => { playSfx('ui-select'); setScreen({ name: 'options' }); }}
              >
                OPTIONS ── オプション
              </button>
              <MuteButton variant="ds" />
            </span>
            {/* 撮影モード: 版数だけ隠す(場所は残す=並びを動かさない)。 */}
            <span style={captureMode ? { visibility: 'hidden' } : undefined}>SYSTEM v{__APP_VERSION__}</span>
            {/* メニュー操作の案内の置き場(キー/パッドを使っている間だけ場所を取る・components/NavPrompt) */}
            <div data-nav-prompt-slot className="nav-prompt-slot" />
          </div>
        </div>
        {renderHomeNotices()}
      </>
    );
  };

  // ====================================================================
  // ステージ選択
  // PACING_PUZZLE.md §6.19 M42 / STORY_UI_SPEC.md追補1: 「日時・場所」を親ノード見出しとし、その下に
  // ミッション種別ラベル([MAIN]/[EX])付きの子カードを縦積みする構造(旧: ステージ名を並べたフラットな
  // 一覧)。開発コード(M1〜EX2)はここでは表示しない。
  // ====================================================================
  const renderStageSelect = () => {
    // ロック中ノードは一覧に出さない(社長決定v0.25.1779・No.5)。進行に応じてリストが伸びていく。
    const { mains, exs } = sortieableStages(cleared);
    return (
      <>
        <Header title="作戦地域" en="SECTORS" quiet onBack={() => setScreen({ name: 'home' })} />
        <div data-nav-group="stages" data-nav-kind="list" className="p-3 space-y-4">
          {mains.map((stage, i) => <StageNode key={stage.id} stage={stage} index={i} />)}
          {exs.length > 0 && (
            <div className="pt-2 text-[11px] uppercase tracking-widest text-fuchsia-200/60 px-1">作戦外行動</div>
          )}
          {exs.map((stage, i) => <StageNode key={stage.id} stage={stage} index={mains.length + i} />)}
        </div>
      </>
    );
  };

  // ステージ選択のノード(社長指示v0.25.1772でUI刷新): 「日付+場所」の親見出しをボタンの顔にして
  // ノード全体を1つのタップ対象にする。ミッション行は枠なしの状態表示のみ=ボタンに見せない
  // (旧: ミッションごとに枠ボタン→SUB情報カードが「押せないボタン」に見えて紛らわしかった)。
  // SUBはB案(社長決定v0.25.1777)=タイトルを並べず「SUB n/N」1行に集約する。今後サブミッションが
  // 何本増えてもノードの高さは一定(MAIN行+SUB集約行の最大2行)。サブの内訳・出撃導線は
  // ミッション詳細ページ側(サブミッション欄)が正。
  const StageNode: React.FC<{ stage: Stage; index?: number }> = ({ stage, index = 0 }) => {
    const unlocked = isStageUnlocked(stage, cleared);
    const done = cleared.has(stage.id);
    const hiScore = getStageHighScore(stage.id);
    // 自己最高ランク(社長指示v0.25.3182「ステージ選ぶところに現状のランクを表示」)。
    // ランク自体はラン内の値(毎回R1から)なので、ここに出す「現状」=**このステージの自己最高**
    // (wallMeta.selfHighestRank=リザルトの断面図と同じ正本)。未出撃(記録なし)の初期値は1なので、
    // 一度もランクを上げた記録が無いステージ(rankReachedが全false)では出さない=空欄。
    const wallMeta = unlocked ? getWallMeta(stage.id) : null;
    const bestRank = wallMeta && wallMeta.rankReached.some(Boolean) ? clampRank(wallMeta.selfHighestRank) : null;
    // 任意サブ(二人組クエスト)の納品状況(表示用CLEAR)。メニュー描画時のみのlocalStorage読取。
    const subQuestDone = stage.subs.length > 0 && getEventQuestMeta(stage.id).delivered;
    // 洋館［SUB］再訪(stage-6のみ・統合正本9章)。ここでは行の状態表示のみ(導線は詳細ページ)。
    const revisitState = stage.id === 'stage-6'
      ? revisitCardState(getStoryFlags(), subsAllCompletedFromMeta())
      : 'hidden';
    // SUB集約カウント(B案v0.25.1777): 総数=任意サブ+再訪(表示中のみ)、完了=納品済み+再訪クリア。
    // 各サブのクリア判定は従来の行表示と同じソース(subQuestDone / revisitState)を使う。
    const subTotal = stage.subs.length + (revisitState !== 'hidden' ? 1 : 0);
    const subCleared = (subQuestDone ? stage.subs.length : 0) + (revisitState === 'cleared' ? 1 : 0);
    // ミッション状態行(枠なし)。バッジ+タイトル+CLEAR等のテキストのみ。
    const missionLine = (badgeCls: string, badge: string, title: string, tags: React.ReactNode) => (
      <span className="flex items-center gap-2 min-w-0">
        <span className={`type-tag shrink-0 rounded-none px-1.5 py-0.5 text-[9px] font-bold tracking-wider ${badgeCls}`}>{badge}</span>
        <span className="min-w-0 truncate text-[13px] font-semibold text-white/90">{title}</span>
        {tags}
      </span>
    );
    return (
      <button
        type="button"
        data-testid={`stage-card-${stage.id}`}
        data-nav-id={stage.id}
        onClick={() => {
          if (!unlocked) { playSfx('ui-deny'); return; }
          playSfx('ui-select'); setScreen({ name: 'missionDetail', stageId: stage.id });
        }}
        className={`ff7r-fade-right ${COMMAND_UI_ENABLED ? 'command-stage-card' : ''} w-full rounded-none px-3 py-3 text-left transition-[filter] ${
          unlocked ? 'active:brightness-110 menu-item-in' : 'is-off'
        }`}
        style={unlocked ? { animationDelay: `${index * 50}ms` } : undefined}
      >
        {COMMAND_UI_ENABLED && REGION_ART[stage.id] && <img className={`command-stage-art ${regionArtWideClass(REGION_ART[stage.id])}`} src={`${import.meta.env.BASE_URL}backgrounds/${REGION_ART[stage.id]}`} alt="" loading="lazy" />}
        {/* 親見出し(日付+場所)=ボタンの顔。右にシェブロン/ロック。 */}
        <span className="flex items-center gap-3">
          <span className="flex-1 min-w-0">
            <span className="block text-[11px] font-semibold tracking-wide text-purple-200/70 tabular-nums">
              {stageDateLabel(stage)}
            </span>
            <span className="type-world block text-[16px] font-semibold tracking-[0.08em] text-white truncate">{stage.locationTitle}</span>
          </span>
          {unlocked
            ? <PixelIcon name="chevron-right" size={16} className="shrink-0 text-white/40" />
            : <PixelIcon name="lock" size={15} className="shrink-0 text-white/40" />}
        </span>
        {/* ミッション状態(枠なし・押せる見た目にしない)。ロック中は解放条件のみ。 */}
        {unlocked ? (
          <span className="mt-2 block space-y-1">
            {missionLine(
              MISSION_TYPE_BADGE_CLS[stage.kind], MISSION_TYPE_LABEL[stage.kind], stage.main.title,
              <>
                {done && <span className="shrink-0 text-[10px] text-emerald-300/90">CLEAR</span>}
                {hiScore > 0 && <span className="shrink-0 text-[10px] ui-acc-text/85 tabular-nums">HI {hiScore}</span>}
                {bestRank !== null && (
                  <span className="shrink-0 text-[10px] tabular-nums" style={{ color: '#ff6a55' }}>{rankLabel(bestRank)}</span>
                )}
              </>
            )}
            {subTotal > 0 && missionLine(
              SUB_BADGE_CLS, 'SUB', `${subCleared}/${subTotal}`,
              <>
                {subCleared >= subTotal && <span className="shrink-0 text-[10px] text-emerald-300/90">CLEAR</span>}
                {revisitState === 'available' && <span className="shrink-0 text-[10px] text-sky-300/90">出撃可</span>}
              </>
            )}
          </span>
        ) : (
          <span className="mt-1.5 block text-[12px] leading-snug text-white/50">前ステージのクリアで解放</span>
        )}
      </button>
    );
  };

  // ====================================================================
  // ミッション詳細(出撃ページ。メインミッションのブリーフィング + サブミッション)
  // PACING_PUZZLE.md §6.19 M42 / STORY_UI_SPEC.md追補1-3: ヘッダ=日時/場所名/ミッション名 →
  // 状況説明(synopsis) → 任務後の記録(debrief・クリア後のみ) → 任務目標(summary) →
  // 特殊条件(specialConditions・あれば) → 特殊支給装備(specialEquipment・あれば)。
  // 開発コード(M1等)はここでも表示しない。
  // ====================================================================
  const renderMissionDetail = (stageId: string, missionKind: SelectedMission = 'main', from?: 'home') => {
    const stage = getStage(stageId);
    if (!stage) return null;
    // 洋館［SUB］再訪(統合正本9章): stage-6と同じ親ノード情報の下に REVISIT_MISSION を表示する。
    // 出撃導線はこの詳細ページ内(サブミッション欄→再訪の詳細ページ)。ステージ選択には枠ボタンを置かない。
    const isRevisit = missionKind === 'revisit';
    const revisitState = stage.id === 'stage-6'
      ? revisitCardState(getStoryFlags(), subsAllCompletedFromMeta())
      : 'hidden';
    const m = isRevisit ? REVISIT_MISSION : stage.main;
    const done = isRevisit ? getStoryFlags().revisitCleared : cleared.has(stage.id);
    // クリエイティブ監査第2回・第2手 B-5: 目標をタグ+数値で(stage.main/subsから取れる語だけ・文章は作らない)。
    // 種別=既存のMISSION_TYPE_LABEL/SUB_BADGE_CLSをそのまま流用(このページ専用の新しい文言は作らない)。
    const objectiveTag = isRevisit
      ? { cls: SUB_BADGE_CLS, label: 'SUB' }
      : { cls: MISSION_TYPE_BADGE_CLS[stage.kind], label: MISSION_TYPE_LABEL[stage.kind] };
    const subTagTotal = stage.subs.length + (revisitState !== 'hidden' ? 1 : 0);
    const art = REGION_ART[stage.id];
    return (
      <div className="flex min-h-full flex-col">
        {/* ブリーフィング(監査B-5): 上部36vhに地域の絵(無いステージは絵を敷かず地=パネル色のまま)。
            見出しはほかの画面と同じ部品(research/UIUX_PROPOSAL.md P5)。画面に固定(社長指示2026-10-24「作戦室の戻るとかボタンのUIは画面固定」)=sticky。 */}
        <Header title="任務詳細" en="MISSION" quiet onBack={() => setScreen(from === 'home' ? { name: 'home' } : { name: 'stageSelect' })} />
        <div className="relative flex-1 overflow-hidden" style={{ minHeight: 'calc(36vh / var(--hud-s, 1))' }}>
          {art && (
            <img
              className={`absolute inset-0 h-full w-full object-cover ${regionArtWideClass(art)}`}
              src={`${import.meta.env.BASE_URL}backgrounds/${art}`}
              alt=""
              loading="lazy"
            />
          )}
          {/* 下端をpanel色へグラデで溶かす(絵が無いステージでも同じグラデのみ乗る=破綻しない)。 */}
          <div className="absolute inset-0" style={{ background: 'linear-gradient(to bottom, rgba(8,7,14,0) 45%, rgba(8,7,14,0.94) 100%)' }} />
          {/* B-24/B-25: 黒い箱を捨て、絵の上に直置き(縁=gt-outline/gt-icon-outline)。 */}
          <div className="absolute inset-x-0 bottom-0 px-4 pb-3">
            <p className="gt-outline text-[12px] font-semibold tracking-wide text-white/90">{stageDateLabel(stage)}</p>
            <p className="type-world gt-outline text-[28px] font-normal leading-tight tracking-[0.1em] text-white landscape:text-[32px]">{stage.locationTitle}</p>
          </div>
        </div>
        <div className="menu-stagger p-3 space-y-3">
          <div className="flex items-center gap-2">
            <h2 className="type-world min-w-0 flex-1 truncate text-[18px] font-semibold tracking-[0.08em] text-white">{m.title}</h2>
            <span className={`type-tag shrink-0 rounded-none px-1.5 py-0.5 text-[9px] font-bold tracking-wider ${objectiveTag.cls}`}>{objectiveTag.label}</span>
            {subTagTotal > 0 && <span className={`type-tag shrink-0 rounded-none px-1.5 py-0.5 text-[9px] font-bold tracking-wider ${SUB_BADGE_CLS}`}>SUB {subTagTotal}</span>}
          </div>

          {/* 状況説明は常時表示。クリア後は差し替えず、下に「任務後の記録(debrief)」を追加表示
              (社長指示v0.25.1836)。debrief空のミッション(再訪=秘密行動)は状況説明のみ。
              タイピング表示(社長指示v0.25.1847): クリア前=状況説明をタイプ/クリア後=任務後の記録
              のみタイプ(状況説明は既読扱い=即表示)。クリア前はPreClearBriefing(key=ページ毎マウント)に
              集約=v0.25.1850「任務目標が一瞬チラつく」修正(ページを跨いで残るtyped状態を撲滅)。
              クリエイティブ監査B-5: 状況説明のタイピングは2行に収め(本文はdataのまま・表示だけ2行clamp)、
              カーソル「▌」は出さない(TypewriterLines側で撤去)。 */}
          {done ? (
            <>
              {/* B-24/B-25: こちらも見出し無しの帳票型(サブミッション等の見出しは残す)。 */}
              <div className="space-y-1.5">
                {m.synopsis.map((line, i) => (
                  <p key={i} className="text-[13px] leading-relaxed text-white/85">{line}</p>
                ))}
              </div>
              {m.debrief.length > 0 && (
                <Section label="任務後の記録">
                  <TypewriterLines
                    lines={m.debrief}
                    className="text-[13px] leading-relaxed text-white/85"
                    resetKey={`${stage.id}:${missionKind}:deb`}
                  />
                </Section>
              )}
              <Section label="任務目標">
                <p className="text-[13px] leading-relaxed text-white/85">{m.summary}</p>
              </Section>
            </>
          ) : (
            <PreClearBriefing
              key={`${stage.id}:${missionKind}`}
              synopsis={m.synopsis}
              summary={m.summary}
              resetKey={`${stage.id}:${missionKind}:syn`}
            />
          )}

          {m.specialConditions && m.specialConditions.length > 0 && (
            <Section label="特殊条件">
              <p className="text-[12px] leading-relaxed text-white/80">
                {m.specialConditions.map(c => `・${c}`).join(' ')}
              </p>
            </Section>
          )}

          {m.specialEquipment && m.specialEquipment.length > 0 && (
            <Section label="特殊支給装備">
              <p className="text-[12px] leading-relaxed text-white/80">{m.specialEquipment.join(' / ')}</p>
            </Section>
          )}

          {!isRevisit && (
            <Section label="サブミッション">
              {stage.subs.length === 0 && revisitState === 'hidden'
                ? <p className="text-[12px] text-white/45">{stage.kind === 'free' ? 'なし（周回ミッション）' : 'なし'}</p>
                : (
                  <>
                    {stage.subs.map(s => (
                      <div key={s.id} className="rounded-none bg-purple-400/5 px-3 py-2">
                        <div className="text-[13px] font-semibold text-white">
                          {s.title}
                          {getEventQuestMeta(stage.id).delivered && <span className="ml-2 align-middle text-[10px] text-emerald-300/90">CLEAR</span>}
                        </div>
                        <div className="text-[11px] text-white/55">{s.desc}</div>
                      </div>
                    ))}
                    {/* 洋館［SUB］再訪: 出撃導線はここ(条件成立時のみ)。クリア後はCLEAR表示のみ。 */}
                    {revisitState !== 'hidden' && (
                      <div className="rounded-none bg-purple-400/5 px-3 py-2">
                        <div className="text-[13px] font-semibold text-white">
                          {REVISIT_MISSION.title}
                          {revisitState === 'cleared' && <span className="ml-2 align-middle text-[10px] text-emerald-300/90">CLEAR</span>}
                        </div>
                        <div className="text-[11px] text-white/55">{REVISIT_MISSION.summary}</div>
                        {revisitState === 'available' && (
                          <Ff7rButton
                            onClick={() => { playSfx('ui-select'); setScreen({ name: 'missionDetail', stageId, mission: 'revisit', from }); }}
                            className="mt-2 w-full"
                            fade="both"
                            paddingY="0.55rem"
                          >
                            再訪の詳細へ
                          </Ff7rButton>
                        )}
                      </div>
                    )}
                  </>
                )}
            </Section>
          )}

        </div>
        {/* 出撃導線=「ロール選択」(社長決定2026-11-25: 旧「ジョブ選択」)(社長指示v0.25.1850: 旧「担当指名」から改名+最下部固定)。
            mt-auto=内容が短い時もパネル最下部へ(Shell fill=全高パネルとセット・v0.25.1852)。
            sticky bottom=内容が長い時はスクロール中も画面下端に常時固定し、上の内容が下をくぐる。
            グラデ下地でくぐる文字を沈める。 */}
        <div
          className="sticky bottom-0 z-20 mt-auto flex justify-end px-3 pb-3 pt-7"
          style={{ background: 'linear-gradient(to top, rgba(11,9,16,0.96) 62%, rgba(11,9,16,0))' }}
        >
          {/* primaryの幅は文字幅+余白に揃える(監査A-2の琥珀ボタンと同型)。w-fullは付けない。 */}
          <Ff7rButton
            onClick={() => { playSfx('ui-select'); setFreeMode(false); setScreen({ name: 'characterSelect', stageId, mission: missionKind, from }); }}
            testId="briefing-jobselect"
            navDefault
            emphasis
            fade="both"
            paddingY="0.8rem"
          >
            ロール選択
          </Ff7rButton>
        </div>
      </div>
    );
  };

  // ====================================================================
  // キャラクター選択
  // ====================================================================
  // 参考レイアウト(社長提供): 全画面=選択中キャラの立ち絵 / 左下=情報集約 / 最下段=キャラ選択。
  const renderCharacterSelect = (stageId: string, missionKind: SelectedMission = 'main', from?: 'home') => {
    // 前ランからの持ち越し装備(localStorage)。ラン開始時に該当スロットへ自動装備される。
    const carriedDef = equipmentById(getCarriedEquipId());
    const carriedIcon = carriedDef && hasEquipIcon(carriedDef.id) ? spritePath(equipIconName(carriedDef.id)) : null;
    // M0(訓練・stage-tutorial)はヘビーガンナー固定・守護霊枠なし(社長指示2026-08-20)。
    // チュートリアルは1キャラに絞って説明を単純に保つ(選択肢と同行者は本編から)。
    const isTutorial = stageId === 'stage-tutorial';
    // 守護霊のマスト化(STAGE1_FIRST_LOOP.md §7.8): ステージ1をクリアするまで、ステージ1の守護霊枠は守護霊で固定(選択の保存値は変えない=表示だけ)。
    const guardianLocked = !isTutorial && stage1GuardianLockShown({
      enabled: STAGE1_FIRST_LOOP_ENABLED, stageId, stageCleared: cleared.has(stageId), free: freeMode,
    });
    const shownCompanion = stage1RunCompanion(companionSkill, guardianLocked);
    const selectableClasses = isTutorial ? CHARACTER_CLASSES.filter(x => x.id === 'warrior') : CHARACTER_CLASSES;
    const effectiveClass = isTutorial ? 'warrior' : selectedClass;
    const c = CHARACTER_CLASSES.find(x => x.id === effectiveClass) ?? CHARACTER_CLASSES[0];
    // maxHeight 100svh(UI監査2026-08-29 #11): body{position:fixed;height:100%}配下の inset-0 は
    // iOSのURLバー表示中に可視域より縦長になり、下部UI(START/チップ帯)が画面外へ落ちる。
    // Shellと同じく可視ビューポートでクランプ(未対応ブラウザでは無視=安全)。
    return (
      <div data-screen="charSelect" data-nav-screen="characterSelect" className={`char-select screen-in fixed inset-0 z-0 overflow-hidden bg-black select-none ${COMMAND_UI_ENABLED ? 'command-character' : ''}`} style={{ maxHeight: 'calc(100svh / var(--hud-s, 1))' }}>
        {/* 全画面=選択中キャラの立ち絵。クラス切替=key 再マウント。ロード完了後に下からスッと表示。 */}
        <CharPortrait key={effectiveClass} src={portraitSrcFor(effectiveClass)} alt={c.name} />
        {/* 視認性スクリム(上=戻る帯 / 下=情報・選択帯)。立ち絵の暗背景に馴染ませる。 */}
        <div className="char-scrim-top pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/70 to-transparent" />
        <div className="char-scrim-bottom pointer-events-none absolute inset-x-0 bottom-0 h-[56%] bg-gradient-to-t from-black/95 via-black/72 to-transparent" />

        {/* 立ち絵の発光と同系の光の粒(足元から立ち上る) */}
        <CharSelectParticles />

        {/* 見出し(左上の戻る+題字)。ほかの画面と同じ部品で、地だけ立ち絵へ溶かす(research/UIUX_PROPOSAL.md P5)。 */}
        <PageHeader overlay title="ロール選択" en="ROLE" onBack={() => { setGhostPickerOpen(false); setScreen({ name: 'missionDetail', stageId, mission: missionKind, from }); }} />

        {/* 下部UI: 左=情報集約 + 右=スタート、最下段=キャラ選択チップ */}
        <div
          className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-3"
          style={{
            paddingLeft: 'max(env(safe-area-inset-left), 16px)',
            paddingRight: 'max(env(safe-area-inset-right), 16px)',
            paddingBottom: 'max(calc(env(safe-area-inset-bottom) + 14px), 18px)',
          }}
        >
          <div className="flex items-end justify-between gap-3">
            {/* 情報パネル(左下=今ある情報を集約)。キャラ切替=key 再マウントで都度フェードイン。 */}
            <div key={effectiveClass} className="info-rise min-w-0 max-w-[64%]">
              <div className="text-[22px] font-bold leading-tight text-white" style={{ textShadow: '0 2px 10px rgba(0,0,0,0.95)' }}>{c.name}</div>
              <div className="mt-2 space-y-1.5">
                <InfoLine label="初期装備" value={c.gear} />
                <InfoLine label="専用サブウェポン" value={subWeaponDisplayName(c.skillKey)} sub={c.skillDesc} />
                <InfoLine label="固有スキル（自動）" value={c.charSkillDesc} />
              </div>
              {carriedDef && (
                <div className="mt-2 inline-flex items-center gap-2 rounded-none bg-amber-400/15 px-2 py-1">
                  <div className="w-6 h-6 rounded bg-purple-400/10 flex items-center justify-center overflow-hidden shrink-0 text-[12px]">
                    {carriedIcon
                      ? <img src={carriedIcon} alt="" className="w-full h-full object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />
                      : (carriedDef.special ? '🏯' : '🛡️')}
                  </div>
                  <span className="text-[10px] text-amber-100/90 truncate max-w-[150px]">持ち越し: {carriedDef.name}</span>
                </div>
              )}
            </div>
            {/* スタート(右下)=FF7R風の紫ボタン(社長指示で旧・緑PNGは破棄)。 */}
            <Ff7rButton
              onClick={() => startMission(stageId, effectiveClass, missionKind)}
              className="shrink-0 min-w-[150px] active:scale-95 transition-transform"
              ariaLabel="出撃"
              testId="charselect-start"
              emphasis
              fade="both"
              paddingY="0.8rem"
            >
              出撃
            </Ff7rButton>
          </div>

          {/* キャラ選択(最下段。ドット絵チップ。タップで立ち絵＋情報が切替) */}
          {/* 横帯の作法(UI監査2026-08-29 #9): 縦はhiddenで殺し、containは横だけ。 */}
          <div data-nav-group="chars" data-nav-kind="row" className="flex items-end gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain pb-0.5">
            {selectableClasses.map(cc => {
              const on = cc.id === selectedClass;
              return (
                <button
                  key={cc.id}
                  data-nav-id={cc.id}
                  {...(on ? { 'data-nav-default': '' } : {})}
                  onClick={() => {
                    playSfx('ui-move'); setSelectedClass(cc.id);
                    // キー/パッドで選んだ時だけ、選択の印を START へ送る(PC・社長指示2026-10-20)。マウス・タッチは何もしない。
                    requestAnimationFrame(() => navSelectEl(document.querySelector<HTMLElement>('[data-testid="charselect-start"]')));
                  }}
                  className={`relative shrink-0 flex flex-col items-center justify-end rounded-none pt-2 pb-1 px-2 transition-[filter] ${
                    on ? '' : 'active:brightness-110'
                  }`}
                  style={{
                    width: 74, height: 80,
                    // 枠は上下のみ＋右へフェード(社長指示: 左右の枠は無し、線も右で透明に)。背景も右フェード。
                    background: on
                      ? 'linear-gradient(95deg, rgba(168,85,247,0.26) 0%, rgba(168,85,247,0.09) 55%, transparent 100%)'
                      : 'linear-gradient(95deg, rgba(24,15,38,0.42) 0%, rgba(24,15,38,0.18) 55%, transparent 100%)',
                    borderTop: '1px solid transparent',
                    borderBottom: '1px solid transparent',
                    borderImage: `linear-gradient(90deg, rgba(168,85,247,${on ? 0.9 : 0.45}) 0%, rgba(168,85,247,${on ? 0.5 : 0.25}) 45%, transparent 100%) 1`,
                  }}
                  aria-pressed={on}
                >
                  <div className="absolute bottom-1 h-3 w-10 rounded-full blur-md" style={{ backgroundColor: cc.accent, opacity: on ? 0.85 : 0.3 }} />
                  {/* 選択中のクラスだけ歩きモーション(ドット絵)。非選択は従来の待機立ち絵。?menuwalk=0で全静止。 */}
                  {on && MENU_WALK_ENABLED ? (
                    <WalkingClassSprite idleSrc={cc.sprite} alt={cc.name} nudgeY={cc.portraitNudgeY} avatarId={avatarId} />
                  ) : (
                    <AvatarSprite
                      src={cc.sprite}
                      avatarId={avatarId}
                      alt={cc.name}
                      className="relative max-h-[50px] object-contain"
                      style={{ transform: `translateY(${cc.portraitNudgeY}px) ${on ? 'scale(1.08)' : 'scale(1)'}`, transformOrigin: '50% 100%', transition: 'transform 140ms ease-out' }}
                    />
                  )}
                  <span className={`relative mt-0.5 text-[8px] leading-none ${on ? 'text-purple-100' : 'text-white/55'}`}>{cc.name}</span>
                </button>
              );
            })}
            {/* 守護霊枠(社長指示2026-08-20)。一番右・ヘビーガンナーのシルエット。押すとピッカーが
                開き、どの守護霊を連れて行くか(なし=初期値)を選ぶ。装備メニューの同行者欄から移設。
                M0(訓練)では出さない(社長指示: チュートリアルはヘビーガンナーのみ・守護霊なし)。 */}
            {!isTutorial && <button
              data-nav-id="ghost"
              onClick={() => { playSfx('ui-select'); setGhostPickerOpen(true); }}
              className="relative shrink-0 flex flex-col items-center justify-end rounded-none pt-2 pb-1 px-2 transition-[filter] active:brightness-110"
              style={{
                width: 74, height: 80,
                background: shownCompanion
                  ? 'linear-gradient(95deg, rgba(232,121,249,0.22) 0%, rgba(232,121,249,0.08) 55%, transparent 100%)'
                  : 'linear-gradient(95deg, rgba(24,15,38,0.42) 0%, rgba(24,15,38,0.18) 55%, transparent 100%)',
                borderTop: '1px solid transparent',
                borderBottom: '1px solid transparent',
                borderImage: `linear-gradient(90deg, rgba(232,121,249,${shownCompanion ? 0.9 : 0.45}) 0%, rgba(232,121,249,${shownCompanion ? 0.5 : 0.25}) 45%, transparent 100%) 1`,
              }}
              aria-label="守護霊を選ぶ"
            >
              <div className="absolute bottom-1 h-3 w-10 rounded-full blur-md" style={{ backgroundColor: 'rgba(232,121,249,0.6)', opacity: shownCompanion ? 0.7 : 0.25 }} />
              {/* ステージ1をクリアするまでは守護霊で固定(STAGE1_FIRST_LOOP.md §7.8)。枠の右上に錠。 */}
              {guardianLocked && <PixelIcon name="lock" size={11} className="absolute right-1 top-1 text-fuchsia-200/80" />}
              {/* 未選択=ヘビーガンナーのシルエット(黒塗り)。選択後=そのスキルのアイコン
                  (社長指示2026-08-20「選択した後の画像もスキルアイコンに合わせた方がいい」)。 */}
              {shownCompanion ? (
                <span className="relative w-[44px] h-[44px] flex items-center justify-center text-2xl overflow-hidden">
                  {(() => {
                    const single = skillSingleIconName(shownCompanion);
                    if (single) return <img src={spritePath(single)} alt="" className="w-full h-full object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />;
                    const st = skillSheet && hasSkillIcon(shownCompanion) ? skillIconStyle(shownCompanion, skillSheet.url, 44, skillSheet) : null;
                    return st ? <span style={st} aria-hidden /> : skillIcon(shownCompanion);
                  })()}
                </span>
              ) : (
                <img
                  src={CHARACTER_CLASSES[0].sprite}
                  alt=""
                  draggable={false}
                  className="relative max-h-[50px] object-contain"
                  style={{ imageRendering: 'pixelated', filter: 'brightness(0) opacity(0.8)' }}
                />
              )}
              <span className={`relative mt-0.5 text-[8px] leading-none ${shownCompanion ? 'text-fuchsia-200' : 'text-white/55'}`}>
                {shownCompanion ? SKILLS[shownCompanion].name : '守護霊：なし'}
              </span>
            </button>}
          </div>
        </div>

        {/* 守護霊ピッカー(枠タップで開く)。なし/解禁済みの守護霊系3種から単一選択。 */}
        {!isTutorial && ghostPickerOpen && (
          <div data-nav-modal="ghost-picker" className="absolute inset-0 z-30" onClick={() => { playSfx('ui-back'); setGhostPickerOpen(false); }}>
            {/* 背景(押すと閉じる)は選ばれないが B/Esc で押される(research/MENU_NAV.md v3 A-2) */}
            <div data-nav-back data-nav-skip className="absolute inset-0 bg-black/70" />
            <NoBounceScroller
              nav={{ 'data-nav-scroll': '' }}
              // スクロール作法(UI監査2026-08-29 #3): シートは縦専用+連鎖遮断+横パン封じ+続き下矢印。
              className="screen-in absolute inset-x-0 bottom-0 max-h-[70%] overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y no-scrollbar px-4 pt-4"
              style={{ paddingBottom: 'max(calc(env(safe-area-inset-bottom) + 16px), 20px)' }}
              onClick={e => e.stopPropagation()}
            >
              <div className="mb-2 text-[11px] uppercase tracking-widest text-fuchsia-200/70">守護霊を連れて行く</div>
              {guardianLocked && (
                <div className="mb-2 flex items-center gap-1.5 text-[11px] text-fuchsia-100/85">
                  <PixelIcon name="lock" size={12} className="shrink-0" />
                  <span>{STAGE1_GUARDIAN_LOCK_NOTE}</span>
                </div>
              )}
              <div data-nav-group="ghost-picks" data-nav-kind="list" className="menu-stagger space-y-2">
                {/* なし(初期値) */}
                <button
                  {...(shownCompanion === null ? { 'data-nav-default': '' } : {})}
                  disabled={guardianLocked}
                  onClick={() => { if (guardianLocked) return; playSfx('ui-move'); setCompanionSkill(null); setGhostPickerOpen(false); }}
                  className={`ff7r-fade-right flex w-full items-center justify-between gap-2 rounded-none px-3 py-2.5 text-left transition-[filter] ${
                    shownCompanion === null ? 'is-on text-white' : guardianLocked ? 'text-white/85 opacity-40' : 'text-white/85 active:brightness-110'
                  }`}
                >
                  <span className="text-[13px] font-semibold">なし</span>
                  {shownCompanion === null && <PixelIcon name="check" size={15} className="shrink-0" />}
                </button>
                {/* レア度表記は出さない(社長指示2026-08-20「超レアとか消して。もはやスキル枠とは別枠なので」)。
                    スキルアイコン(①単体ファイル ②1枚シート ③絵文字の優先順=UpgradeMenuと同じ文法)を付ける。 */}
                {COMPANION_SKILL_KEYS.map(k => {
                  const on = shownCompanion === k;
                  const lockedOut = guardianLocked && !on; // ロック中は守護霊以外を選べない
                  return (
                    <button
                      key={k}
                      {...(on ? { 'data-nav-default': '' } : {})}
                      disabled={lockedOut}
                      onClick={() => { if (guardianLocked) { setGhostPickerOpen(false); return; } playSfx('ui-move'); setCompanionSkill(k); setGhostPickerOpen(false); }}
                      className={`ff7r-fade-right flex w-full items-start gap-3 rounded-none px-3 py-2.5 text-left transition-[filter] ${
                        on ? 'is-on text-white' : lockedOut ? 'text-white/85 opacity-40' : 'text-white/85 active:brightness-110'
                      }`}
                    >
                      <span className="w-9 h-9 shrink-0 rounded-none flex items-center justify-center text-base bg-purple-400/10 overflow-hidden">
                        {(() => {
                          const single = skillSingleIconName(k);
                          if (single) return <img src={spritePath(single)} alt="" className="w-full h-full object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />;
                          const st = skillSheet && hasSkillIcon(k) ? skillIconStyle(k, skillSheet.url, 36, skillSheet) : null;
                          return st ? <span style={st} aria-hidden /> : skillIcon(k);
                        })()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex w-full items-center justify-between gap-2">
                          {/* Lv/MAX表記は出さない(社長指示2026-08-20「レベルのMAXって表記もいらん」=スキル枠とは別枠)。 */}
                          <span className="text-[13px] font-semibold">{SKILLS[k].name}</span>
                          {on && <PixelIcon name="check" size={15} className="shrink-0" />}
                        </span>
                        <span className="block text-[10px] leading-snug text-white/50">{skillDescForLevel(k, ownedSkillLevels[k] ?? 1)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </NoBounceScroller>
          </div>
        )}
      </div>
    );
  };

  // ====================================================================
  // 装備メニュー(トップから独立) — サブウェポン + 同行者。store に永続。出撃時に反映。
  // SKILL_BUILD_REDESIGN.md §16-10 ★A: スキルの持ち込みは廃止(ラン中は全てレベルアップの抽選で
  // 組む)。ここに残るのは「同行者」(守護霊系3種)の選択のみ。
  // ====================================================================
  const renderLoadout = () => {
    // サブウェポンは1つだけ選択(単一選択=選び直しで置き換え。同じものを再タップで解除)。
    // v0.25.3187(社長報告「買ってないのに全種装備できちゃう」): 開発施設で陳列Lv1を購入したサブだけ
    // 装備できる(未購入はロック表示)。出撃時にも resetGame が同じ条件で落とす=二重の守り。
    const purchasedSubLevels = useGameStore.getState().purchasedSubLevels;
    const subOwned = (k: SubWeaponKey) => shownSubShelfLevel(k, purchasedSubLevels) >= 1; // 開発用「すべて解放」中は全部買った扱い
    // v0.25.4084(社長指示2026-08-30「買ったやつだけ表示にしといて」): 未購入はロック行(v0.25.3187)
    // ではなく**載せない**。解放の入口は開発施設に一本化(この画面は「持ち物から選ぶ」だけ)。
    const visibleSubs = SUB_WEAPON_KEYS.filter(
      k => !CHARACTER_SUBWEAPON_KEYS.includes(k) && !RETIRED_SUB_WEAPONS.includes(k) && subOwned(k));
    // 熟練度の段階(名前の横の札+次までの棒)。描く時に1回だけ読む。
    const masterySaved = loadMastery();
    const toggleSub = (k: SubWeaponKey) => {
      if (!subOwned(k)) return;
      playSfx('ui-select');
      setPendingLoadout(equippedSubs.includes(k) ? [] : [k]);
    };
    // 同行者(守護霊)の選択はここから撤去(社長指示2026-08-20)。キャラクター選択の右端
    // 「守護霊枠」へ移設した(renderCharacterSelect の ghostPicker)。companionSkill 自体は不変。
    // 「装備」の札: 縦持ちはカードの右(weapon-selection)、横長(PC)は銃の名前のすぐ横(inline)。片方だけが見える(commandHome.css)。
    const equippedBadge = <span className="inline-flex items-center gap-1 rounded-none bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-100"><PixelIcon name="check" size={12} />装備</span>;
    const equippedBadgeInline = <span className="weapon-on-inline self-center">{equippedBadge}</span>;
    return (
      <>
        <Header title="装備" en="LOADOUT" subtitle="全作戦共通" onBack={() => setScreen({ name: 'home' })} />
        <LoadoutBody>
        {/* 切り替えは画面に固定(社長指示2026-10-24「戻るとかボタンのUIは画面固定」)。装備の本文だけがスクロールする。 */}
        {COMMAND_UI_ENABLED && <nav className="development-tabs loadout-tabs sticky top-0 z-10" style={{ background: 'var(--menu-bg, #07060d)' }} aria-label="装備内容">
          {/* 英語の見出し+小さく日本語(社長指示2026-09-12「このメニュー部分は英語がいい」= 作戦室ホームの LOADOUT/GROWTH と同じ流儀) */}
          {/* 語はクリエイティブ監査(2026-09-12)で選び直し: 4タブとも「英語=種別の名詞 / 日本語=その訳語」で揃える(状態語・音写を混ぜない)。
              FIREARMS(GUNS はこの作品の重さに軽い)・SECONDARY(1語=幅が揃う)・OUTFIT(AVATAR は汎用語)。日本語の添えは作戦室の行と同じ語(サブウェポン・アバター=社長決定2026-11-25の用語統一)。 */}
          {([['guns', 'FIREARMS', '銃'], ['subs', 'SECONDARY', 'サブウェポン'], ['avatar', 'OUTFIT', 'アバター'], ['skills', 'SKILLS', 'スキル']] as const).map(([id, en, jp]) =>
            <button type="button" key={id} aria-pressed={loadoutSection === id}
              onClick={() => { playSfx('ui-move'); setLoadoutSection(id); }}><span className="tab-en">{en}</span><span className="tab-jp">{jp}</span></button>)}
        </nav>}
        <div className="p-3 space-y-4">
          {/* 銃スロット(UNIQUE_WEAPONS.md §11-6④): カテゴリ×Tierのマス。各マスは購入済み候補のセレクタ。
              **未購入は載せない**(社長裁定・v0.25.4084の作法と揃える。灰表示ロックはしない)。
              横(=表示できる候補が2つ以上)が無いスロットは選ぶ意味が無いので表示自体を省く。 */}
          {(() => {
            const unlockedNow = unlockedWeaponKeys();
            const visibleCandidates = (cat: SlotCategory, tier: SlotTier) =>
              SLOT_CANDIDATES[cat][tier].filter(k => k === SLOT_CANDIDATES[cat][tier][0] || unlockedNow.has(k));
            const categories = SLOT_CATEGORIES.filter(cat => SLOT_TIERS.some(t => visibleCandidates(cat, t).length > 1));
            // 空っぽの装備(research/UIUX_PROPOSAL.md P9): 持ち替える銃が無くても、今の銃をカードで1枚出し、
            // その下に Tier 2・3 の空き枠を影で並べる(=ここが埋まっていく)。開発施設へ直行できる。
            if (categories.length === 0) {
              if (!COMMAND_UI_ENABLED || loadoutSection !== 'guns') return null;
              const cat = weaponCategory;
              const curKey = slotLoadout[cat]?.[1] ?? SLOT_CANDIDATES[cat][1][0];
              const mBadge = masteryBadgeOf(gunMasteryKeyOfWeaponKey(curKey), masterySaved);
              const desc = weaponDescription(curKey, playDevice, padKind);
              return (
                <div className="loadout-empty menu-stagger">
                  <div className="weapon-tier">
                    <h3 className="weapon-tier-title">Tier 1<span>出撃はここから</span></h3>
                    <div className="weapon-candidates grid grid-cols-2 gap-2">
                      <div className="ff7r-fade-right is-current flex items-center justify-between gap-2 rounded-none px-3 py-2 text-left text-white">
                        <span className="weapon-art"><img src={spritePath(weaponIconName(curKey))} alt="" draggable={false} loading="lazy" /></span>
                        <span className="weapon-copy min-w-0">
                          <span className="flex items-baseline gap-2"><span className="min-w-0 truncate text-[12px] font-semibold">{weaponDisplayName(curKey)}</span><MasteryTag badge={mBadge} />{equippedBadgeInline}</span>
                          <MasteryMeter badge={mBadge} className="my-1 max-w-[9rem]" />
                          <WeaponSkillLines skills={weaponSkillLabelsForLevel(curKey, mBadge?.level)} showDesc className="mb-0.5" />
                          {desc && <span className="block text-[10px] leading-snug text-white/50">{desc}</span>}
                        </span>
                        <span className="weapon-selection">{equippedBadge}</span>
                      </div>
                    </div>
                  </div>
                  {/* まだ無い枠: 見出しも枠も沈める(今ある銃より一段暗い)。文言は最初の枠だけ=同じ言葉を繰り返さない。 */}
                  {([2, 3] as const).map((tier, i) => (
                    <div key={tier} className="weapon-tier is-vacant">
                      <h3 className="weapon-tier-title">Tier {tier}</h3>
                      <div className="loadout-slot-empty"><span className="loadout-slot-empty-art" aria-hidden />{i === 0 && <span>選べる銃はまだ無い</span>}</div>
                    </div>
                  ))}
                  <div className="loadout-empty-go">
                    <button type="button" onClick={() => { playSfx('ui-select'); setScreen({ name: 'weaponDev' }); }}><span>開発施設へ</span><span className="loadout-empty-go-chev" aria-hidden><i /></span></button>
                  </div>
                </div>
              );
            }
            const activeCategory = categories.includes(weaponCategory) ? weaponCategory : categories[0];
            return (
              <div hidden={COMMAND_UI_ENABLED && loadoutSection !== 'guns'}>
                <p className="weapon-slot-guide">Tierごとに銃を1つ選ぶ。出撃はTier 1から。</p>
                {COMMAND_UI_ENABLED && <nav className="command-weapon-tabs" aria-label="武器種">
                  {categories.map(cat => <button type="button" key={cat} aria-pressed={cat === activeCategory}
                    onClick={() => { playSfx('ui-move'); setWeaponCategory(cat); }}>{GUN_CATEGORY_LABEL[cat]}</button>)}
                </nav>}
                <div className="menu-stagger space-y-2">
                  {(COMMAND_UI_ENABLED ? [activeCategory] : categories).map(cat => {
                    const tiersWithChoice = SLOT_TIERS.filter(t => visibleCandidates(cat, t).length > 1);
                    if (tiersWithChoice.length === 0) return null;
                    return (
                      <div key={cat} className="weapon-category space-y-1">
                        <h2 className="weapon-category-title">{GUN_CATEGORY_LABEL[cat]}</h2>
                        {tiersWithChoice.map(tier => {
                          const candidates = visibleCandidates(cat, tier);
                          const selected = slotLoadout[cat]?.[tier] ?? candidates[0];
                          return (
                            <div key={tier} className="weapon-tier"><h3 className="weapon-tier-title">Tier {tier}<span>この枠で1挺</span></h3><div className="weapon-candidates grid grid-cols-2 gap-2">
                              {candidates.map(key => {
                                const on = selected === key;
                                const mBadge = masteryBadgeOf(gunMasteryKeyOfWeaponKey(key), masterySaved);
                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() => pickSlotCandidate(cat, tier, key)}
                                    aria-pressed={DS_LOADOUT_PREVIEW ? on : undefined}
                                    className={`ff7r-fade-right flex items-center justify-between gap-2 rounded-none px-3 py-2 text-left transition-[filter] ${
                                      on ? 'is-on text-white' : 'text-white/85 active:brightness-110'
                                    }`}
                                  >
                                    {COMMAND_UI_ENABLED && <span className="weapon-art"><img src={spritePath(weaponIconName(key))} alt="" draggable={false} loading="lazy" /></span>}
                                    <span className="weapon-copy min-w-0">
                                      <span className="flex items-baseline gap-2"><span className="min-w-0 truncate text-[12px] font-semibold">{weaponDisplayName(key)}</span><MasteryTag badge={mBadge} />{COMMAND_UI_ENABLED && on && equippedBadgeInline}</span>
                                      <MasteryMeter badge={mBadge} className="my-1 max-w-[9rem]" />
                                      <WeaponSkillLines skills={weaponSkillLabelsForLevel(key, mBadge?.level)} showDesc className="mb-0.5" />
                                      {/* 社長指示2026-09-05「装備欄の武器にも説明入れて。スキルとかと同じく」:
                                          開発施設のサブ解放リストと同じ見せ方(名前の下に小さい1行)。 */}
                                      {weaponDescription(key, playDevice, padKind) && (
                                        <span className="block text-[10px] leading-snug text-white/50">{weaponDescription(key, playDevice, padKind)}</span>
                                      )}
                                    </span>
                                    {/* クリエイティブ監査第2回・第2手 B-8: 「✓ 装備中」を琥珀の枡(PixelIcon 'check'+文字)へ。 */}
                                    {COMMAND_UI_ENABLED
                                      ? <span className="weapon-selection">{on && equippedBadge}</span>
                                      : on && <span className="shrink-0 flex items-center gap-1"><PixelIcon name="check" size={14} /></span>}
                                  </button>
                                );
                              })}
                            </div></div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
          {/* サブウェポン */}
          <div hidden={COMMAND_UI_ENABLED && loadoutSection !== 'subs'}>
            <div className="px-1 mb-1.5 text-[11px] uppercase tracking-widest text-emerald-200/70 loadout-glabel">CARRY ONE<span>── 携行は1つ</span></div>
            {/* キャラ固有スキル(職スキル枠)はトップの装備メニューには載せない(自動付与・選択不可)。
                退役サブ(ダンスフロア)も載せない(社長裁定2026-08-20)。未購入も載せない(上のvisibleSubs)。 */}
            {visibleSubs.length === 0 ? (
              <p className="px-1 text-[11px] text-white/40">まだない（開発施設で解放）</p>
            ) : (
              <div className="menu-stagger weapon-candidates grid grid-cols-2 gap-2">
                {visibleSubs.map(k => {
                  const on = equippedSubs.includes(k);
                  const icon = subWeaponIconName(k);
                  const mBadge = masteryBadgeOf(masteryKeyOfSub(k), masterySaved);
                  return (
                    <button
                      key={k}
                      onClick={() => toggleSub(k)}
                      aria-pressed={DS_LOADOUT_PREVIEW ? on : undefined}
                      className={`ff7r-fade-right flex items-center justify-between gap-2 rounded-none px-3 py-2.5 text-left transition-[filter] ${
                        on ? 'is-on text-white' : 'text-white/85 active:brightness-110'
                      }`}
                    >
                      {/* 銃と同じ絵の枡(社長指示2026-09-12)。在世界スプライトを流用・無い物は空の枡 */}
                      {COMMAND_UI_ENABLED && <span className="weapon-art">{icon && <img src={spritePath(icon)} alt="" draggable={false} loading="lazy" />}</span>}
                      <span className="min-w-0">
                        <span className="flex items-baseline gap-2"><span className="min-w-0 truncate text-[13px] font-semibold">{subWeaponDisplayName(k)}</span><MasteryTag badge={mBadge} /></span>
                        <MasteryMeter badge={mBadge} className="my-1 max-w-[9rem]" />
                        {/* 一言(社長指示2026-09-12): 職の固有サブは職データの説明、それ以外は棚の台帳 subWeaponBlurbs。台帳に無い物は出さない
                            (一時停止の部隊情報と同じ規則)。 */}
                        {(() => {
                          const cls = CHARACTER_CLASSES.find(c => c.skillKey === k);
                          const b = cls ? cls.skillDesc : subWeaponBlurb(k, playDevice, padKind);
                          return b && b !== '未解放' ? <span className="block text-[10px] leading-snug text-white/50">{b}</span> : null;
                        })()}
                      </span>
                      {on && <span className="shrink-0 flex items-center gap-1"><PixelIcon name="check" size={15} />{DS_LOADOUT_PREVIEW && <span className="ds-loadout-state">装備中</span>}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {/* アバター(試験・第1弾)。トグル選択式(なし/猫耳セット)。見た目は既存の装備欄に合わせる=磨き込み不要(試験機能)。 */}
          <div hidden={COMMAND_UI_ENABLED && loadoutSection !== 'avatar'}>
            <div className="px-1 mb-1.5 text-[11px] uppercase tracking-widest text-sky-200/70 loadout-glabel">APPEARANCE<span>── アバター</span></div>
            <div className="menu-stagger weapon-candidates grid grid-cols-2 gap-2">
              {/* 手に入れるまで選べないアバター(斗戦勝仏セット)は、未購入のサブウェポンと同じく手に入れるまで載せない。 */}
              {([null, ...AVATAR_IDS.filter(isAvatarUnlocked)] as (AvatarId | null)[]).map(id => {
                const on = avatarId === id;
                const label = id === null ? 'なし' : AVATARS[id].name;
                const icon = id === null ? null : avatarIconName(id);
                return (
                  <button
                    key={id ?? 'none'}
                    onClick={() => { playSfx('ui-move'); setAvatarId(id); }}
                    aria-pressed={DS_LOADOUT_PREVIEW ? on : undefined}
                    className={`ff7r-fade-right flex items-center justify-between gap-2 rounded-none px-3 py-2.5 text-left transition-[filter] ${
                      on ? 'is-on text-white' : 'text-white/85 active:brightness-110'
                    }`}
                  >
                    {COMMAND_UI_ENABLED && <span className="weapon-art">{icon && <img src={spritePath(icon)} alt="" draggable={false} loading="lazy" />}</span>}
                    <span className="block truncate text-[13px] font-semibold">{label}</span>
                    {on && <span className="shrink-0 flex items-center gap-1"><PixelIcon name="check" size={15} />{DS_LOADOUT_PREVIEW && <span className="ds-loadout-state">選択中</span>}</span>}
                  </button>
                );
              })}
            </div>
          </div>
          {/* ★取得済みスキル一覧(社長指示2026-08-25「装備の一番下に取得済みスキル一覧を表示」)。
              **読むだけの一覧**(ここでは選べない)——スキルの持ち込みは廃止済みで、ラン中は
              レベルアップの抽選で組む(SKILL_BUILD_REDESIGN.md §16-10 ★A)。
              「何を解禁したか」を確認する場所が無かったので、装備の下に置く。
              並びは**レア度の高い順→名前順**(超レア→レア→通常)。 */}
          <div hidden={COMMAND_UI_ENABLED && loadoutSection !== 'skills'}>
            <div className="px-1 mb-1.5 flex items-baseline justify-between">
              <span className="text-[11px] uppercase tracking-widest text-purple-200/70 loadout-glabel">ACQUIRED</span>
              <span className="text-[10px] text-white/40 tabular-nums">{ownedSkills.length}/{OBTAINABLE_SKILL_KEYS.length}</span>
            </div>
            {ownedSkills.length === 0 ? (
              <p className="px-1 text-[11px] text-white/40">まだない（開発施設のスキル強化訓練で解放）</p>
            ) : (
              /* 1列(社長指示2026-09-12「改行ずれないで」): 2列だと名前の幅が7字しか無く「クリティカルダメージ上\n昇」と折れていた。
                 銃・サブと同じ weapon-candidates の枡(絵の列+本文)に揃える。 */
              <div className="menu-stagger weapon-candidates grid grid-cols-2 gap-2">
                {[...ownedSkills]
                  .sort((x, y) => {
                    const rank: Record<SkillRarity, number> = { super: 0, rare: 1, normal: 2 };
                    const d = rank[SKILLS[x].rarity] - rank[SKILLS[y].rarity];
                    return d !== 0 ? d : SKILLS[x].name.localeCompare(SKILLS[y].name, 'ja');
                  })
                  .map(k => {
                    const lv = ownedSkillLevels[k] ?? 1;
                    const max = skillMaxLevel(k);
                    return (
                      <div
                        key={k}
                        className="ff7r-fade-right flex items-center gap-2 rounded-none px-3 py-2.5 text-left text-white/85"
                      >
                        {/* 絵の箱に塗りを置かない(社長指摘2026-09-12「透過されてない素材がある」=この紫10%の塗りが四角に見えていた) */}
                        <span className="w-9 h-9 shrink-0 rounded-none flex items-center justify-center text-base overflow-hidden">
                          {(() => {
                            const single = skillSingleIconName(k);
                            if (single) return <img src={spritePath(single)} alt="" className="w-full h-full object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />;
                            const st = skillSheet && hasSkillIcon(k) ? skillIconStyle(k, skillSheet.url, 36, skillSheet) : null;
                            return st ? <span style={st} aria-hidden /> : skillIcon(k);
                          })()}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex w-full items-baseline justify-between gap-2">
                            <span className={`truncate text-[13px] font-semibold ${RARITY_TEXT[SKILLS[k].rarity]}`}>{SKILLS[k].name}</span>
                            <span className="shrink-0 text-[10px] text-white/45 tabular-nums">{lv >= max ? 'MAX' : `Lv${lv}`}</span>
                          </span>
                          <span className="block text-[10px] leading-snug text-white/50">{skillDescForLevel(k, lv)}</span>
                        </span>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
          {/* 今のサブウェポンとアバター(P9): 無い時は「なし」の行。 */}
          {COMMAND_UI_ENABLED ? (
            <dl className="loadout-summary">
              <div><dt>サブウェポン</dt><dd className={equippedSubs.length === 0 ? 'is-none' : ''}>{equippedSubs.length === 0 ? 'なし' : equippedSubs.map(k => subWeaponDisplayName(k)).join(' / ')}</dd></div>
              <div><dt>アバター</dt><dd className={avatarId ? '' : 'is-none'}>{avatarId ? AVATARS[avatarId].name : 'なし'}</dd></div>
            </dl>
          ) : (
            <p className="text-[11px] text-white/45 text-center">
              サブウェポン: {equippedSubs.length === 0 ? 'なし' : equippedSubs.map(k => subWeaponDisplayName(k)).join(' / ')}
              {' ／ '}アバター: {avatarId ? AVATARS[avatarId].name : 'なし'}
            </p>
          )}
        </div>
        </LoadoutBody>
      </>
    );
  };

  // ====================================================================
  // オプション(音量 + テスト開発ツール)
  // ====================================================================
  const renderOptions = () => (
    <>
      <Header title="オプション" en="OPTIONS" onBack={() => setScreen({ name: 'home' })} />
      <div className="menu-stagger p-3 space-y-3">
        <AudioSettings />
        <GraphicsSettings />
        <DialogueSettings />
        <ControlSettings />
        {/* 名前の決定は守護霊メニューへ一本化(社長裁定v0.25.2555「オプションから名前は外して」)。 */}
        {DEV_TOOLS_ENABLED && <DevTools selectedClass={selectedClass} onStartBenchmark={onStartBenchmark} onRefreshCleared={() => setCleared(getClearedStages())} />}
      </div>
    </>
  );

  // ====================================================================
  // 開発施設(スキルショップ: サブウェポンの陳列レベル解放)
  // ====================================================================
  const renderWeaponDev = () => <WeaponDev onBack={() => setScreen({ name: 'home' })} />;

  // ====================================================================
  // 強化(永続育成・research/GROWTH.md v4)
  // ====================================================================
  const renderGrowth = () => <PlayerGrowth onBack={() => setScreen({ name: 'home' })} />;

  // ====================================================================
  // 資料室(ストーリー記録 + 図鑑) — PACING_PUZZLE.md §6.18 バッチM41で刷新。
  // STORY_UI_SPEC.md 6章のカテゴリ構成へ: 任務記録は ArchiveRecord ベース(解放済み=タイトル一覧+
  // 未読マーク→タップで本文/既読化、未解放=伏せ表示)に差し替え。旧・debrief転載セクションは撤去
  // (仕様書7章・11章「同一内容の別文章を管理しない」)。武器/アイテム/用語は台帳に項目がある時だけ表示。
  // ====================================================================
  const renderArchiveRecordList = (records: ArchiveRecord[]) => (
    <div className="flex flex-col gap-1.5">
      {records.map(r => {
        const unlocked = isRecordUnlocked(r.id, archiveState);
        const unread = unlocked && !archiveState.readRecordIds.includes(r.id);
        return unlocked ? (
          <button
            key={r.id}
            type="button"
            onClick={() => handleOpenArchiveRecord(r.id)}
            className="flex items-center gap-2 rounded-none bg-purple-400/5 px-3 py-2 text-left active:bg-purple-400/10"
          >
            {unread && <span className="h-1.5 w-1.5 shrink-0 rounded-full ui-acc-bg" aria-label="未読" />}
            <span className="text-[13px] font-semibold text-white/90">{r.title}</span>
          </button>
        ) : (
          <div key={r.id} className="flex items-center gap-2 rounded-none bg-black/20 px-3 py-2 opacity-55">
            <PixelIcon name="lock" size={12} className="shrink-0 text-white/40" />
            <span className="text-[13px] text-white/40">？？？（未回収）</span>
          </div>
        );
      })}
    </div>
  );

  // 入手時期(初期/各ステージの日時・場所/聴取記録の後)ごとに小見出しを付けて時系列に並べる(社長指示2026-11-18)。
  const renderArchiveRecordGroups = (records: ArchiveRecord[]) => (
    <div className="flex flex-col gap-2.5">
      {archiveRecordGroups(records).map(g => (
        <div key={g.key}>
          <div className="mb-1 px-1 text-[10px] tracking-widest text-purple-200/50">{g.label}</div>
          {renderArchiveRecordList(g.records)}
        </div>
      ))}
    </div>
  );

  const renderArchive = () => {
    // 共有パッケージ2026-07-23: sortOrderで整列(未指定=末尾・既存順維持)。調査記録(world)/変異体の
    // 資料セクションを追加(既存の変異体図鑑=BESTIARYはそのまま・非干渉)。
    const bySort = (a: ArchiveRecord, b: ArchiveRecord) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999);
    const recordsOf = (cat: ArchiveRecord['category']) => ARCHIVE_RECORDS.filter(r => r.category === cat).sort(bySort);
    const worldRecords = recordsOf('world');
    const mutantRecords = recordsOf('mutant');
    const missionRecords = recordsOf('mission');
    const weaponRecords = recordsOf('weapon');
    const itemRecords = recordsOf('item');
    const termRecords = recordsOf('term');
    const openRecord = openArchiveRecordId ? getArchiveRecord(openArchiveRecordId) : null;
    // PACING_PUZZLE.md §6.19 M42 / STORY_UI_SPEC.md追補1-7: 任務記録の本文モーダルへ、日時/場所名の
    // メタ行を unlockStageId → Stageノード参照で表示する(本文へ書き込まない=データの重複管理を避ける)。
    const openRecordStage = openRecord?.unlockStageId ? getStage(openRecord.unlockStageId) : undefined;
    return (
      <>
        <Header title="資料室" en="ARCHIVE" subtitle="記録 / 変異体資料" onBack={goHomeFromArchive} />
        <div className="menu-stagger p-3 space-y-3">
          {/* 記録映像(research/UIUX_PROPOSAL.md P7): 起動のたびには流さなくなったオープニングを、ここから見返す。
              1本しか無いので章(Section)にはせず、資料室の頭に1行の帯で置く。チュートリアルの「操作記録」とは別物
              (既読の記録も別=utils/openingReplay)。 */}
          {onReplayOpening && (
            <button
              type="button"
              data-testid="archive-opening"
              onClick={() => { playSfx('ui-select'); onReplayOpening(); }}
              className="archive-film flex w-full items-center gap-3 rounded-none text-left"
            >
              <OpeningThumb />
              <span className="archive-film-no tabular-nums">記録 001</span>
              <span className="archive-film-t min-w-0 flex-1 truncate">オープニング</span>
              <PixelIcon name="chevron-right" size={12} className="shrink-0 text-white/40" />
            </button>
          )}
          {/* 操作記録(社長指示v0.25.2252): 一度見たチュートリアルを読み返す。「どう狙うんだっけ」を
              探しに来る場所なので、物語の記録より先に置く。1件も見ていない間はセクションごと出さない。 */}
          {(seenTutorials.size > 0 || TUTORIALS.some(t => t.archiveAlways)) && (
            <Section label="操作記録">
              <div className="flex flex-col gap-1.5">
                {TUTORIALS.map(t => (seenTutorials.has(t.id) || t.archiveAlways) ? (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleOpenTutorial(t.id)}
                    className="flex items-center gap-2 rounded-none bg-purple-400/5 px-3 py-2 text-left active:bg-purple-400/10"
                  >
                    {/* 入手地点の表示は資料(下の記録)の方だけ。操作記録には出さない(社長指示2026-11-19)。 */}
                    <span className="text-[13px] font-semibold text-white/90">{t.title}</span>
                  </button>
                ) : (
                  // 未取得は他セクションと同じ伏せ表示(まだ習っていない操作があることは伝える)。
                  <div key={t.id} className="flex items-center gap-2 rounded-none bg-black/20 px-3 py-2 opacity-55">
                    <PixelIcon name="lock" size={12} className="shrink-0 text-white/40" />
                    <span className="text-[13px] text-white/40">？？？（未習得）</span>
                  </div>
                ))}
              </div>
            </Section>
          )}
          {worldRecords.length > 0 && (
            <Section label="調査記録">{renderArchiveRecordGroups(worldRecords)}</Section>
          )}
          {missionRecords.length > 0 && (
            <Section label="任務記録">{renderArchiveRecordGroups(missionRecords)}</Section>
          )}
          {mutantRecords.length > 0 && (
            <Section label="変異体">{renderArchiveRecordGroups(mutantRecords)}</Section>
          )}
          {weaponRecords.length > 0 && (
            <Section label="武器・特殊装備">{renderArchiveRecordGroups(weaponRecords)}</Section>
          )}
          {itemRecords.length > 0 && (
            <Section label="アイテム">{renderArchiveRecordGroups(itemRecords)}</Section>
          )}
          {termRecords.length > 0 && (
            <Section label="用語">{renderArchiveRecordGroups(termRecords)}</Section>
          )}
          {/* 特殊変異体(社長指示2026-11-16「ボス全種にバックストーリー」): 文章量が多いので顔アイコンだけで並べ、倒した個体をタップで本文。 */}
          <Section label="特殊変異体">
            <BossStoryShelf groups={bossStoryGroups} onOpen={handleOpenBossStory} />
          </Section>
          <Section label="変異体図鑑">
            {BESTIARY.map(b => (
              <div key={b.id} className="flex gap-2 text-[12px] leading-snug">
                <span className="shrink-0 min-w-[7rem] font-semibold text-white/85">{b.name}</span>
                <span className="text-white/55">{b.note}</span>
              </div>
            ))}
          </Section>
        </div>
        {/* 資料本文モーダル(既存GameOverScreenの回収資料モーダルと同トーン=glass-panel・金色明朝見出し)。
            v0.25.2146(社長報告「スクロール中はその場に出ない」): menu-stagger等のtransform祖先の中では
            fixedが画面基準にならずページ上部に張り付くため、他モーダルと同じくbody直下へポータル。
            ※段3-2: ポータル先は useHudPortalRoot(スマホ=body / PC=拡大の包みの直下=枠いっぱい・拡大つき)。 */}
        {openRecord && createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-3"
            style={{ background: 'rgba(11, 11, 18, 0.85)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' }}
          >
            <NoBounceScroller className="glass-panel command-panel max-h-[calc(100svh/var(--hud-s,1)-36px)] w-full max-w-lg overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y no-scrollbar rounded-none">
              <div className="px-4 py-5">
                <div className="mb-1 text-[10px] uppercase tracking-widest text-amber-200/70">資料</div>
                <h3 className="type-world mb-3 text-lg font-semibold text-amber-100">
                  {openRecord.title}
                </h3>
                {openRecordStage && (
                  <p className="mb-3 text-[11px] text-purple-200/55 tracking-wide">
                    {/* timeLabel があるステージは日時を意図的にぼかす(showDay と同じ掟)=DAY/時刻を出さず timeLabel を出す。 */}
                    {openRecordStage.timeLabel
                      ? <>{openRecordStage.timeLabel}・{openRecordStage.locationTitle}</>
                      : <>DAY {openRecordStage.day} / {openRecordStage.time}・{openRecordStage.locationTitle}</>}
                  </p>
                )}
                <div className="space-y-2 text-[13px] leading-relaxed text-white/85">
                  {/* 強調語(emphasis)は太字+琥珀で表示(共有パッケージ実装原則: 色だけに依存しない=太字併用)。 */}
                  {openRecord.body.map((line, i) => <p key={i}>{renderEmphasizedLine(line, openRecord.emphasis)}</p>)}
                </div>
                <button
                  type="button"
                  onClick={closeArchiveRecord}
                  className="sticky bottom-2 mt-4 w-full rounded-none bg-[#1a1426]/95 px-3 py-2 text-[12px] font-semibold text-white/85 backdrop-blur-sm"
                >
                  閉じる
                </button>
              </div>
            </NoBounceScroller>
          </div>,
          portalRoot
        )}
        {/* 特殊変異体の本文(社長指示2026-11-16)。資料本文と同じ包み(glass-panel・ポータル)。 */}
        {openBossStory && createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-3"
            style={{ background: 'rgba(11, 11, 18, 0.85)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' }}
          >
            <NoBounceScroller className="glass-panel command-panel max-h-[calc(100svh/var(--hud-s,1)-36px)] w-full max-w-lg overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y no-scrollbar rounded-none">
              <BossStoryBody cell={openBossStory} onClose={closeBossStory} />
            </NoBounceScroller>
          </div>,
          portalRoot
        )}
        {/* 操作記録の本文(社長指示v0.25.2252)。ゲーム中のポップアップと同じ台帳(src/data/tutorials.ts)を
            引くので、文章は常に一致する。挿絵(img)があれば同じものを出す。 */}
        {openTutorial && createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-3"
            style={{ background: 'rgba(11, 11, 18, 0.85)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' }}
          >
            <NoBounceScroller className="glass-panel command-panel max-h-[calc(100svh/var(--hud-s,1)-36px)] w-full max-w-lg overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y no-scrollbar rounded-none">
              <div className="px-4 py-5">
                <div className="mb-1 text-[10px] uppercase tracking-widest text-amber-200/70">操作記録</div>
                <h3 className="mb-3 text-lg font-semibold text-amber-100">
                  {openTutorial.title}
                </h3>
                {openTutorial.slides?.length ? (
                  <div className="space-y-5">
                    {openTutorial.slides.map((slide, slideIndex) => (
                      <section key={`${slide.title}:${slideIndex}`} className="border-t border-purple-200/10 pt-3 first:border-t-0 first:pt-0">
                        <h4 className="mb-2 text-[14px] font-semibold tracking-wide text-purple-100/85">{slide.title}</h4>
                        {slide.img && (
                          <div className="relative mb-3 aspect-[16/10] w-full overflow-hidden" style={{ border: '1px solid rgba(168,85,247,0.4)' }}>
                            <TutorialMedia src={slide.img} />
                          </div>
                        )}
                        <div className="space-y-2 text-[13px] leading-relaxed text-white/85">
                          {slide.lines.map((line, lineIndex) => <p key={lineIndex}>{line}</p>)}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  <>
                    {openTutorial.img && (
                      <div className="relative mb-3 aspect-[16/10] w-full overflow-hidden" style={{ border: '1px solid rgba(168,85,247,0.4)' }}>
                        {/* 手本の表示はゲーム中のポップアップと共用(mp4/GIF判定・読み込み中のスピナー込み)。 */}
                        <TutorialMedia src={openTutorial.img} />
                      </div>
                    )}
                    <TutorialArchiveBody lines={tutorialLinesFor(openTutorial, playDevice, padKind)} />
                  </>
                )}
                <button
                  type="button"
                  onClick={closeTutorial}
                  className="sticky bottom-2 mt-4 w-full rounded-none bg-[#1a1426]/95 px-3 py-2 text-[12px] font-semibold text-white/85 backdrop-blur-sm"
                >
                  閉じる
                </button>
              </div>
            </NoBounceScroller>
          </div>,
          portalRoot
        )}
      </>
    );
  };

  // ====================================================================
  // 守護霊(BOT_AND_GHOST.md §2.14/§2.16 C): ①名前の決定 ②討伐の保持記録(G5アルバム)。
  // **アップロードボタンは置かない**(オンライン基盤と同時=死にボタン回避の裁定)。
  // 資料室は不変(操作記録専用)=ここへは何も移していない。文言/並びは叩き台。
  // ====================================================================
  const publishedGhostCount = ghostAlbum.reduce((sum, card) =>
    sum + (ghostInbox[ghostNetworkSlotKey(card.slotKey)]?.published ? 1 : 0), 0);
  const ghostInboxTotals = ghostAlbum.reduce((totals, card) => {
    const inbox = ghostInbox[ghostNetworkSlotKey(card.slotKey)];
    return {
      used: totals.used + (inbox?.used ?? 0),
      likes: totals.likes + (inbox?.likes ?? 0),
    };
  }, { used: 0, likes: 0 });
  const ghostSyncTimeLabel = ghostSyncUpdatedAt > 0
    ? new Date(ghostSyncUpdatedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
    : '未取得';

  // ボスラッシュ(練習モード)。出撃は location 差し替え=ページ再読込(強制出現フラグは
  // useGameLoop のモジュールロード時定数なので React 遷移では効かない・BOSS_MAKER.md §20-7)。
  const renderBossRush = () => (
    <>
      <Header title="変異体対策室" en="DRILLS" subtitle="演習。記録には残らない" note="演習。記録には残らない" onBack={() => setScreen({ name: 'home' })} />
      <BossRush
        clearedSlotKeys={new Set(ghostAlbum.map(card => card.slotKey))}
        onStartPractice={onStartPractice}
      />
    </>
  );

  const renderGhost = () => (
    <>
      <Header title="守護霊" en="GUARDIANS" subtitle="名前 / 討伐記録" onBack={() => setScreen({ name: 'home' })} />
      <div className="menu-stagger p-3 space-y-3">
        <Section label="オンライン共有">
          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span className="text-white/65">共有状態</span>
            <span className={`font-semibold ${publishedGhostCount > 0 ? 'text-emerald-200' : 'text-white/55'}`}>
              {!hasGhostOnlineConsent()
                ? '未設定'
                : ghostSyncState === 'loading'
                  ? '確認中…'
                  : publishedGhostCount > 0
                    ? `公開中 ${publishedGhostCount}体`
                    : '未公開'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 bg-purple-400/[0.06] px-2.5 py-2 text-center tabular-nums">
            <div>
              <div className="text-[9px] text-white/40">他プレイヤーに同行</div>
              <div className="text-[14px] font-semibold text-sky-100">{ghostInboxTotals.used.toLocaleString()}回</div>
            </div>
            <div>
              <div className="text-[9px] text-white/40">いいね</div>
              <div className="text-[14px] font-semibold text-pink-100">♥ {ghostInboxTotals.likes.toLocaleString()}</div>
            </div>
          </div>
          {ghostNewSummary.uses > 0 && (
            <p className="bg-pink-400/10 px-2.5 py-1.5 text-[11px] font-semibold text-pink-100">
              新着：{ghostNewSummary.uses.toLocaleString()}回同行・{ghostNewSummary.likes.toLocaleString()}いいね
            </p>
          )}
          <div className="flex items-center justify-between text-[10px] text-white/40">
            <span>{ghostSyncState === 'error' ? '通信できなかった（保存済みの値を表示）' : 'ボスごとの内訳は討伐記録に表示'}</span>
            <span>最終更新 {ghostSyncTimeLabel}</span>
          </div>
        </Section>
        <GhostBossDossier
          selectedSlotKey={selectedGhostSlot}
          onSelect={slotKey => { playSfx('ui-move'); setSelectedGhostSlot(slotKey); }}
          cards={ghostAlbum}
          duoCards={duoAlbum}
          slotRecords={ghostSlotRecords}
          inbox={ghostInbox}
          fixedStats={fixedGhostStats}
          networkSlotKey={ghostNetworkSlotKey}
          onAllyTap={setOpenAlly}
        />
        <PlayerNameSettings />
        <GhostCommentSettings />
      </div>
      {/* §2.15 置き場所の訂正③: 同行者の名前タップ→ビルド/ステータスのポップアップ。
          他のモーダルと同じくbody直下へポータル(menu-stagger等のtransform祖先の影響を受けないため)。
          ※段3-2: ポータル先は useHudPortalRoot(スマホ=body / PC=拡大の包みの直下)。 */}
      {openAlly && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center px-3"
          style={{ background: 'rgba(11, 11, 18, 0.85)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' }}
        >
          <NoBounceScroller className="glass-panel command-panel max-h-[calc(100svh/var(--hud-s,1)-36px)] w-full max-w-lg overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y no-scrollbar rounded-none">
            <div className="px-4 py-5">
              <GhostAllyCard ally={openAlly} />
              <button
                type="button"
                onClick={() => { playSfx('ui-back'); setOpenAlly(null); }}
                className="sticky bottom-2 mt-4 w-full rounded-none bg-[#1a1426]/95 px-3 py-2 text-[12px] font-semibold text-white/85 backdrop-blur-sm"
              >
                閉じる
              </button>
            </div>
          </NoBounceScroller>
        </div>,
        portalRoot
      )}
    </>
  );

  // --- ルーティング ----------------------------------------------------
  // キャラ選択は全画面(立ち絵を画面いっぱい)なので Shell(中央パネル)を介さず単独描画。
  // 音を消す/戻すボタンは作戦室の下段(オプションの右隣)だけ。ほかの画面の右上の丸は外した(research/UIUX_PROPOSAL.md P5
  // =見出しの右は空ける)。音はオプションの「音」と一時停止の「音」の行からも切れる(同じ1つの状態=setAudioMuted)。
  if (screen.name === 'characterSelect') return renderCharacterSelect(screen.stageId, screen.mission ?? 'main', screen.from);
  return (
    <Shell loadout={screen.name === 'loadout'} fill={screen.name === 'missionDetail'} dsHome={(!DS_HOME_DISABLED && screen.name === 'home') || (DS_LOADOUT_PREVIEW && screen.name === 'loadout')} testScreen={testScreenIdFor(screen.name)}
      navScreen={NAV_DECLARED_SCREENS.has(screen.name) ? screen.name : undefined}>
      {screen.name === 'home' && (DS_HOME_DISABLED ? renderHome() : renderDsHome())}
      {screen.name === 'stageSelect' && renderStageSelect()}
      {screen.name === 'missionDetail' && renderMissionDetail(screen.stageId, screen.mission ?? 'main', screen.from)}
      {screen.name === 'loadout' && (DS_LOADOUT_PREVIEW ? <div className="ds-loadout h-full flex flex-col">{renderLoadout()}</div> : renderLoadout())}
      {screen.name === 'options' && renderOptions()}
      {screen.name === 'weaponDev' && renderWeaponDev()}
      {screen.name === 'growth' && renderGrowth()}
      {screen.name === 'archive' && renderArchive()}
      {screen.name === 'ghost' && renderGhost()}
      {screen.name === 'bossRush' && renderBossRush()}
    </Shell>
  );
};

// === 共通の小物 =========================================================
// FF7R風メニュー行: 左に紫アクセントバー＋右へフェードする半透明、選択(active/hover)で紫帯が左から差し込む。
const HubButton: React.FC<{ icon: React.ReactNode; label: string; desc: string; onClick: () => void; accent?: boolean; delay?: number; badge?: string }> = ({ icon, label, desc, onClick, accent, delay = 0, badge }) => (
  <button
    onClick={() => { playSfx('ui-select'); onClick?.(); }}
    style={{
      animationDelay: `${delay}ms`,
      background: 'linear-gradient(95deg, rgba(9,8,14,0.9) 0%, rgba(9,8,14,0.7) 55%, rgba(9,8,14,0.18) 100%)',
      borderLeft: `${accent ? 2 : 1}px solid rgba(168,85,247,${accent ? 0.9 : 0.55})`,
    }}
    className="menu-item-in group relative w-full flex items-center gap-3 overflow-hidden px-4 py-3.5 text-left"
  >
    <span className="absolute inset-0 -translate-x-full transition-transform duration-200 ease-out group-hover:translate-x-0 group-active:translate-x-0" style={{ background: 'linear-gradient(95deg, rgba(168,85,247,0.3), rgba(168,85,247,0.03))' }} />
    <span className="relative z-10 shrink-0 w-10 h-10 flex items-center justify-center text-purple-200/90">{icon}</span>
    <span className="relative z-10 flex-1">
      <span className="flex items-center gap-1.5">
        <span className="text-[15px] font-semibold tracking-wide text-white">{label}</span>
        {/* PACING_PUZZLE.md §6.18 M41: 未読資料あり=NEWバッジ(資料室ボタンのみ想定・汎用propとして追加)。 */}
        {badge && (
          <span className="type-tag shrink-0 rounded-full bg-amber-400/25 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-amber-100">
            {badge}
          </span>
        )}
      </span>
      <span className="block text-[11px] text-white/50">{desc}</span>
    </span>
    <PixelIcon name="chevron-right" size={16} className="relative z-10 text-purple-300/45" />
  </button>
);

// 資料室「記録映像」の小さな画(P7): オープニングの楽屋通路の一場面(ぼかした通路+主人公)を、フィルムの1コマとして見せる
// (上下の送り穴・走査線・隅のコマ番号)。新しい画像は足さない(public/opening の素材をそのまま使う)。
const OpeningThumb: React.FC = () => (
  <span className="archive-film-th" aria-hidden="true">
    <span className="archive-film-frame">
      <img className="archive-film-bg" src={OPENING_WALK_BG_BLUR} alt="" loading="lazy" />
      <img className="archive-film-hero" src={OPENING_HERO} alt="" loading="lazy" />
      <span className="archive-film-scan" />
      <span className="archive-film-stamp tabular-nums">00:00:14</span>
    </span>
  </span>
);

const Section: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className={COMMAND_UI_ENABLED ? 'command-section' : 'p-3'} style={COMMAND_UI_ENABLED ? undefined : { background: 'linear-gradient(95deg, rgba(11,9,16,0.55), rgba(11,9,16,0.15))' }}>
    <div className="mb-2 text-[11px] uppercase tracking-widest text-purple-200/55">{label}</div>
    <div className="space-y-1.5">{children}</div>
  </div>
);

// === オプション内: 音量設定 =============================================
// クリエイティブ監査第2回・第2手 B-7: <input type=range>ではなく10段の枡(button×10)にする。
// 段を丸める以外は既存のsetBgmVolume/setSfxVolumeをそのまま呼ぶだけ(値の意味は変えない)。
const VolumeSteps: React.FC<{ icon: PixelIconName; label: string; value: number; onStep: (v: number) => void }> = ({ icon, label, value, onStep }) => {
  const filled = Math.round(value * 10);
  return (
    <div className="flex items-center gap-2">
      <PixelIcon name={icon} size={15} className="shrink-0 text-white/55" />
      <span className="w-8 shrink-0 text-[12px] text-white/70">{label}</span>
      <span className="flex flex-1 gap-1">
        {Array.from({ length: 10 }, (_, i) => {
          const stepN = i + 1;
          const on = stepN <= filled;
          return (
            <button
              key={i}
              type="button"
              aria-label={`${label} ${stepN * 10}%`}
              onClick={() => { playSfx('ui-move'); onStep(stepN === filled ? 0 : stepN / 10); }}
              className={`h-4 flex-1 rounded-none ${on ? 'ui-acc-bg' : 'ui-dim-line'} ${i === 5 ? 'ml-1' : ''}`}
            />
          );
        })}
      </span>
      <span className="w-8 shrink-0 text-right text-[11px] tabular-nums text-white/50">{filled * 10}%</span>
    </div>
  );
};

const AudioSettings: React.FC = () => {
  const audioMuted = useAudioMuted(); // 音のボタン(右上)と常に揃う
  const [bgmVol, setBgmVol] = useState(getBgmVolume);
  const [sfxVol, setSfxVol] = useState(getSfxVolume);
  return (
    <Section label="サウンド">
      <VolumeSteps icon="note" label="BGM" value={bgmVol} onStep={v => { setBgmVol(v); setBgmVolume(v); }} />
      <VolumeSteps icon="volume-on" label="SE" value={sfxVol} onStep={v => { setSfxVol(v); setSfxVolume(v); }} />
      {/* 「音なし」は行末のトグルへ格下げ(監査B-7): ON(琥珀の枡)=ミュート/OFF(線の枡)=通常。 */}
      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="flex items-center gap-2 text-[12px] text-white/70">
          <PixelIcon name={audioMuted ? 'volume-off' : 'volume-on'} size={15} className="text-white/55" />
          ミュート
        </span>
        {/* トグルの型は画面で1つ=BLOOM と同じ ON/OFF の2枡(監査A-29) */}
        <span className="flex gap-1">
          {([true, false] as const).map(v => (
            <button key={String(v)} type="button" aria-pressed={audioMuted === v}
              onClick={() => { if (v === audioMuted) return; playSfx('ui-move'); setAudioMuted(v); }}
              className={`rounded-none px-3 py-1 text-[11px] font-semibold ${audioMuted === v ? 'ui-acc-tag' : 'ui-dim-bg text-white/50'}`}>{v ? 'ON' : 'OFF'}</button>
          ))}
        </span>
      </div>
    </Section>
  );
};

// === オプション内: グラフィック設定 =====================================
// ブルーム(発光)= gameplay world 全体にかかる AdvancedBloomFilter。明るいピクセル(光・
// 銃口炎・宝石・クリ・松明・月など)を全画面でにじませて HD-2D らしい発光感を出す効果。
// 反面、明るい演出が増えるほど全画面ブラーが重くなる=実機の最大ボトルネック。OFFで軽くなる。
const GraphicsSettings: React.FC = () => {
  const [bloom, setBloom] = useState(getBloomEnabled);
  // クリエイティブ監査第2回・第2手 B-7: 「BLOOM ON/OFF」の2択トグルにし、説明文は消す。
  const setVal = (v: boolean) => { if (v === bloom) return; playSfx('ui-move'); setBloom(v); setBloomEnabled(v); };
  return (
    <Section label="グラフィック">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-[12px] text-white/70">
          <PixelIcon name="sparkles" size={15} className="text-white/55" />BLOOM
        </span>
        <span className="flex gap-1">
          <button type="button" onClick={() => setVal(true)} className={`rounded-none px-3 py-1 text-[11px] font-semibold ${bloom ? 'ui-acc-tag' : 'ui-dim-bg text-white/50'}`}>ON</button>
          <button type="button" onClick={() => setVal(false)} className={`rounded-none px-3 py-1 text-[11px] font-semibold ${!bloom ? 'ui-acc-tag' : 'ui-dim-bg text-white/50'}`}>OFF</button>
        </span>
      </div>
      {/* 社長指示2026-11-18「ブルーム切ると具体的にどんな描写が無くなるか、目立つところだけ小さく注釈」(B-7で消した説明文の、短い版の復活) */}
      <p className="mt-1.5 pl-[23px] text-[10px] leading-snug text-white/40">OFFで銃口の火・爆発・松明や宝石の光のにじみが消える。動作は軽くなる。</p>
    </Section>
  );
};

// === 会話: 仲間の雑談=進軍NPCの物語に関係ない一言(出撃・並走・称賛など)の有無。既定=ON(今までどおり)。
// OFF でも助けを求める声・援護要請・ボスの予告・拠点の通信・物語の会話は出る(判定は utils/npcChatter.ts)。BLOOM と同じ2択。
const DialogueSettings: React.FC = () => {
  const on = useNpcChatterEnabled();
  const setVal = (v: boolean) => { if (v === on) return; playSfx('ui-move'); setNpcChatterEnabled(v); };
  return (
    <Section label="会話">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-[12px] text-white/70"><PixelIcon name="users" size={15} className="text-white/55" />仲間の雑談</span>
        <span className="flex gap-1">
          <button type="button" onClick={() => setVal(true)} className={`rounded-none px-3 py-1 text-[11px] font-semibold ${on ? 'ui-acc-tag' : 'ui-dim-bg text-white/50'}`}>ON</button>
          <button type="button" onClick={() => setVal(false)} className={`rounded-none px-3 py-1 text-[11px] font-semibold ${!on ? 'ui-acc-tag' : 'ui-dim-bg text-white/50'}`}>OFF</button>
        </span>
      </div>
    </Section>
  );
};

// === 操作: ボタンガイド=ゲーム中のボタン札の表示/非表示(research/PC_SUPPORT.md §14-7・社長「はい」2026-10-10。既定=あり) ===
// 札は横長の画面でしか出ないので、この項目も横長の時だけ出す(スマホのオプション画面は1pxも変えない)。BLOOM と同じ2択。
const ControlSettings: React.FC = () => {
  const landscape = useWindowLandscape();
  const on = useHudHintsEnabled();
  if (!landscape) return null;
  const setVal = (v: boolean) => { if (v === on) return; playSfx('ui-move'); setHudHintsEnabled(v); };
  return (
    <Section label="操作">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-[12px] text-white/70"><PixelIcon name="gamepad" size={15} className="text-white/55" />ボタンガイド</span>
        <span className="flex gap-1">
          <button type="button" onClick={() => setVal(true)} className={`rounded-none px-3 py-1 text-[11px] font-semibold ${on ? 'ui-acc-tag' : 'ui-dim-bg text-white/50'}`}>ON</button>
          <button type="button" onClick={() => setVal(false)} className={`rounded-none px-3 py-1 text-[11px] font-semibold ${!on ? 'ui-acc-tag' : 'ui-dim-bg text-white/50'}`}>OFF</button>
        </span>
      </div>
    </Section>
  );
};

// === プレイヤー名(守護霊の頭上に表示される名前・v0.25.2477) ==============================
// 台帳は utils/playerName.ts(初期値=player+ランダム5桁を自動生成)。React再描画規律:
// 入力値はローカルstate(store購読なし・毎フレーム再描画なし)。保存ボタン/Enterでのみ確定し、
// 公開注意の確認を通してから保存する。blurだけでは保存しない。
// normalizePlayerNameInput(★文字種フィルタ・trim・最大10文字へ切り詰め・空なら「名無し」
// =§2.16 C-1の叩き台)を通してから savePlayerName し、正規化後の値へ戻す。
// ★v0.25.2765: 不許可文字は**入力中は弾かず、確定時に黙って除去する**(IME変換の途中で
// 文字を奪うと日本語入力が壊れるため)。何が消えるかは下のヘルプ文で先に伝える。
// v0.25.2553: 独立メニュー「守護霊」(§2.14)からも同じ部品を出す(名前の決定はそこが本籍。
// オプション側もこの1部品を使い続ける=文言・挙動が2箇所で食い違わない)。
const PlayerNameSettings: React.FC = () => {
  const [name, setName] = useState(loadPlayerName); // マウント時に1回読む(無ければ生成・保存される)
  // 未変更なら保存しない: 初期ランダム名(player+5桁=11文字)は生成物なので、触らず確定した時に
  // 10文字へ切り詰めてしまわない(切り詰めは手入力に対する正規化)。
  const commit = () => {
    if (!requestGhostOnlineConsent()) return;
    setName(prev => (prev === loadPlayerName() ? prev : savePlayerName(normalizePlayerNameInput(prev))));
  };
  return (
    <Section label="プレイヤー名">
      <div className="flex gap-2">
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            commit();
          }}
          // ★v0.25.2766(品質監査E-1): HTMLの maxLength は**UTF-16コードユニット長**、こちらのロジックは
          // **コードポイント単位**。同じ数を渡すと `𠮟`(U+20B9F・実在の姓に出る字)が半分しか打てない。
          // 2倍を渡して入力欄では止めず、確定時の normalizePlayerNameInput でコードポイント単位に揃える
          // (暴走ペースト防止の上限としてだけ効かせる)。
          maxLength={PLAYER_NAME_MAX_LEN * 2}
          aria-label="プレイヤー名"
          className="min-w-0 flex-1 rounded-none border border-purple-400/20 bg-black/30 px-3 py-2 text-[14px] text-white/90 outline-none focus:border-purple-300/60"
        />
        <button
          type="button"
          onClick={commit}
          className="shrink-0 border border-purple-300/35 bg-purple-400/15 px-4 py-2 text-[13px] font-semibold text-purple-50 active:bg-purple-400/25"
        >
          保存
        </button>
      </div>
      <p className="text-[11px] leading-relaxed text-white/45">
        守護霊(スキル)の頭上に表示される名前。最大{PLAYER_NAME_MAX_LEN}文字。
        絵文字は使えない(記号は <span className="whitespace-nowrap">_ - . ・ ' ! ?</span> と空白のみ)。
        空のまま保存すると「{PLAYER_NAME_WHEN_BLANK}」になる。
      </p>
    </Section>
  );
};

const GhostCommentSettings: React.FC = () => {
  const initial = loadGhostComments();
  const [arrivalComment, setArrivalComment] = useState(initial.arrivalComment);
  const [departureComment, setDepartureComment] = useState(initial.departureComment);
  const commit = () => {
    if (!requestGhostOnlineConsent()) return;
    const next = saveGhostComments({ arrivalComment, departureComment });
    setArrivalComment(next.arrivalComment);
    setDepartureComment(next.departureComment);
  };
  const fields = [
    { label: '登場コメント', value: arrivalComment, setValue: setArrivalComment },
    { label: '退場コメント', value: departureComment, setValue: setDepartureComment },
  ];
  return (
    <Section label="守護霊コメント">
      {fields.map(field => (
        <label key={field.label} className="block">
          <span className="mb-1 block text-[12px] text-white/70">{field.label}</span>
          <input
            type="text"
            value={field.value}
            onChange={e => field.setValue(e.target.value)}
            onKeyDown={e => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              commit();
            }}
            maxLength={GHOST_COMMENT_MAX_LEN}
            aria-label={field.label}
            className="w-full rounded-none border border-purple-400/20 bg-black/30 px-3 py-2 text-[14px] text-white/90 outline-none focus:border-purple-300/60"
          />
        </label>
      ))}
      <button
        type="button"
        onClick={commit}
        className="w-full border border-purple-300/35 bg-purple-400/15 px-4 py-2 text-[13px] font-semibold text-purple-50 active:bg-purple-400/25"
      >
        保存
      </button>
      <p className="text-[11px] leading-relaxed text-white/45">
        各{GHOST_COMMENT_MAX_LEN}文字まで。登場・退場時に画面左上へ出て、他のプレイヤーにも公開される。
        空欄で保存すると既定文に戻る。
      </p>
    </Section>
  );
};

// === オプション内: テスト開発ツール(FPS/撃破数表示・BENCH・デバッグ入力) ===
const DevTools: React.FC<{
  selectedClass: CharacterClass;
  onStartBenchmark: (c: string) => void;
  onRefreshCleared: () => void;
}> = ({ selectedClass, onStartBenchmark, onRefreshCleared }) => {
  const showStatsOverlay = useGameStore(s => s.showStatsOverlay);
  const setShowStatsOverlay = useGameStore(s => s.setShowStatsOverlay);
  const captureMode = useCaptureMode();
  // ダンスモード(練習)パネルは撤去(社長裁定2026-08-20: ダンスフロア=shijin退役。曲も削除)。
  const ammoPickupAmounts = useGameStore(s => s.ammoPickupAmounts);
  const setAmmoPickupAmount = useGameStore(s => s.setAmmoPickupAmount);
  // 武器解放(テスト用・社長指示2026-09-05): ユニーク武器の候補を全部解放済み扱いにする。
  // 端末に残る(localStorage)ので `?unlockall=1` を毎回付けなくてよい。BOSS_UNLOCK が空の間の確認手段。
  const [weaponUnlockAll, setWeaponUnlockAllState] = useState(() => isTestWeaponUnlockAll());
  // すべて解放(開発用・社長指示2026-11-28): 資料・技・武器・ステージ等を、オンの間だけ全部解放済みに見せる(utils/unlockAll)。
  // 進行の記録は書き換えない=オフにすれば元の進み具合に戻る。
  const [unlockAll, setUnlockAllState] = useState(() => isUnlockAllOn());
  // 1000スクラップ開始(テスト用): 公開版の世界観を保つため開発施設からここへ移した(社長指示2026-11-25)。
  const startWithTestStraps = useGameStore(s => s.startWithTestStraps);
  const setStartWithTestStraps = useGameStore(s => s.setStartWithTestStraps);

  // 自動回収量を調整できるのは handgun/shotgun/rifle のみ(phill は手動射撃で対象外)。
  const [ammoInputs, setAmmoInputs] = useState<Record<'handgun' | 'shotgun' | 'rifle', string>>({
    handgun: String(ammoPickupAmounts.handgun), shotgun: String(ammoPickupAmounts.shotgun), rifle: String(ammoPickupAmounts.rifle),
  });

  const ammoFields: { type: 'handgun' | 'shotgun' | 'rifle'; label: string }[] = [
    { type: 'handgun', label: 'ハンドガン' }, { type: 'shotgun', label: 'ショットガン' }, { type: 'rifle', label: 'ライフル' },
  ];

  return (
    <div className="rounded-none ui-acc-bg/[0.06] p-3 space-y-3">
      <div className="text-[11px] uppercase tracking-widest text-amber-200/70">テスト開発用（?dev=0 で非表示）</div>

      {/* FPS/撃破数表示 on/off */}
      <button
        type="button"
        onClick={() => setShowStatsOverlay(!showStatsOverlay)}
        className={`w-full flex items-center justify-between gap-3 rounded-none border px-3 py-2.5 text-left ${showStatsOverlay ? 'border-emerald-300/35 bg-emerald-300/15 text-emerald-50' : 'border-purple-400/10 bg-purple-400/5 text-white/80 active:bg-purple-400/10'}`}
        aria-pressed={showStatsOverlay}
      >
        <span><span className="block text-[13px] font-semibold">撃破数/FPS表示</span><span className="block text-[11px] text-white/50">{showStatsOverlay ? '表示ありで開始' : '通常は無し'}</span></span>
        <span className="text-[11px] font-semibold shrink-0">{showStatsOverlay ? 'ON' : 'OFF'}</span>
      </button>

      {/* 撮影モード(チュートリアルの手本などを撮る用): 版数・診断の行・撃破数/FPS など開発用の表示を隠す。ゲームの HUD はそのまま。 */}
      <button
        type="button"
        onClick={() => setCaptureMode(!captureMode)}
        className={`w-full flex items-center justify-between gap-3 rounded-none border px-3 py-2.5 text-left ${captureMode ? 'border-emerald-300/35 bg-emerald-300/15 text-emerald-50' : 'border-purple-400/10 bg-purple-400/5 text-white/80 active:bg-purple-400/10'}`}
        aria-pressed={captureMode}
      >
        <span><span className="block text-[13px] font-semibold">撮影モード</span><span className="block text-[11px] text-white/50">{captureMode ? '開発用の表示を隠す' : '開発用の表示もそのまま'}</span></span>
        <span className="text-[11px] font-semibold shrink-0">{captureMode ? 'ON' : 'OFF'}</span>
      </button>

      {/* 武器解放(テスト用・UNIQUE_WEAPONS.md §13-3-7)。装備設定→銃スロットで全候補を選べるようになる。 */}
      <button
        type="button"
        onClick={() => { const next = !weaponUnlockAll; setTestWeaponUnlockAll(next); setWeaponUnlockAllState(next); }}
        className={`w-full flex items-center justify-between gap-3 rounded-none border px-3 py-2.5 text-left ${weaponUnlockAll ? 'border-emerald-300/35 bg-emerald-300/15 text-emerald-50' : 'border-purple-400/10 bg-purple-400/5 text-white/80 active:bg-purple-400/10'}`}
        aria-pressed={weaponUnlockAll}
      >
        <span><span className="block text-[13px] font-semibold">武器解放</span><span className="block text-[11px] text-white/50">{weaponUnlockAll ? 'ユニーク武器を全解放(開発施設の棚にも全部並び、装備設定でも選べる)' : '設計図/購入したものだけ'}</span></span>
        <span className="text-[11px] font-semibold shrink-0">{weaponUnlockAll ? 'ON' : 'OFF'}</span>
      </button>

      {/* すべて解放(開発用): 見え方だけを切り替える。オフに戻した時、手に入れていないアバターを付けていたら外す(進行リセットと同じ扱い)。 */}
      <button
        type="button"
        onClick={() => {
          const next = !unlockAll;
          setUnlockAllOn(next);
          setUnlockAllState(next);
          onRefreshCleared();
          if (!next) { const g = useGameStore.getState(); if (g.avatarId && !isAvatarUnlocked(g.avatarId)) g.setAvatarId(null); }
        }}
        className={`w-full flex items-center justify-between gap-3 rounded-none border px-3 py-2.5 text-left ${unlockAll ? 'border-emerald-300/35 bg-emerald-300/15 text-emerald-50' : 'border-purple-400/10 bg-purple-400/5 text-white/80 active:bg-purple-400/10'}`}
        aria-pressed={unlockAll}
      >
        <span><span className="block text-[13px] font-semibold">すべて解放（開発用）</span><span className="block text-[11px] text-white/50">{unlockAll ? '資料・技・武器・ステージを全部解放済みに見せる(記録はそのまま)' : '今の進み具合のまま'}</span></span>
        <span className="text-[11px] font-semibold shrink-0">{unlockAll ? 'ON' : 'OFF'}</span>
      </button>

      {/* 1000スクラップ開始: 次の出撃を1000スクラップ所持で始める(store の startWithTestStraps)。 */}
      <button
        type="button"
        onClick={() => setStartWithTestStraps(!startWithTestStraps)}
        className={`w-full flex items-center justify-between gap-3 rounded-none border px-3 py-2.5 text-left ${startWithTestStraps ? 'border-emerald-300/35 bg-emerald-300/15 text-emerald-50' : 'border-purple-400/10 bg-purple-400/5 text-white/80 active:bg-purple-400/10'}`}
        aria-pressed={startWithTestStraps}
      >
        <span><span className="block text-[13px] font-semibold">1000スクラップ開始</span><span className="block text-[11px] text-white/50">{startWithTestStraps ? '次の開始時に1000s所持' : '通常の所持で開始'}</span></span>
        <span className="text-[11px] font-semibold shrink-0">{startWithTestStraps ? 'ON' : 'OFF'}</span>
      </button>

      {/* 武器解放リセット(社長指示2026-09-05「あ、リセットもね」): 恒久解放の台帳(設計図/購入の記録)を
          消してトグルもOFFへ戻す。**進行リセットでも一緒に消える**(小烏丸と同じ扱い)が、
          ステージ等を巻き込まずに武器だけ初期状態へ戻したい時はこちら。 */}
      <button
        type="button"
        onClick={() => { clearWeaponUnlocks(); clearWeaponBlueprints(); setTestWeaponUnlockAll(false); setWeaponUnlockAllState(false); }}
        className="w-full py-2 rounded-none text-[12px] font-semibold bg-purple-400/5 text-white/80 active:bg-purple-400/10"
      >
        武器解放リセット（解放記録を消す・トグルもOFF）
      </button>

      {/* ダンスモード(練習)パネルは撤去(社長裁定2026-08-20: ダンスフロア退役)。 */}

      {/* BENCH */}
      <button type="button" onClick={() => { setSelectedStageId(''); setSelectedFreeMode(false); useGameStore.getState().setPendingLoadout([]); onStartBenchmark(selectedClass); }}
        className="w-full py-2.5 rounded-none text-sm font-semibold bg-purple-300/10 text-purple-100 active:bg-purple-300/15">
        BENCH（ベンチマーク開始）
      </button>

      {/* DPS部屋(開発用・DPSシミュレーションモード=main.tsx の DPS_SIM_ENTRY)。他のクエリは落として `?dpssim=1` だけで開き直す。 */}
      <button type="button" onClick={() => { window.location.search = '?dpssim=1'; }}
        className="w-full py-2.5 rounded-none text-sm font-semibold bg-purple-300/10 text-purple-100 active:bg-purple-300/15">
        DPS部屋
      </button>

      {/* デバッグ入力: 弾薬箱取得量(弾ドロップ率の項目はv0.25.2152で撤去=コード既定値・社長指示) */}
      <div className="rounded-none bg-black/15 p-2.5 space-y-2">
        <div className="grid grid-cols-3 gap-2">
          {ammoFields.map(f => (
            <label key={f.type} className="block">
              <span className="mb-1 block text-[10px] text-white/60">{f.label}</span>
              <input type="number" inputMode="numeric" min={0} max={999} value={ammoInputs[f.type]}
                onChange={e => { setAmmoInputs(prev => ({ ...prev, [f.type]: e.target.value })); const n = parseInt(e.target.value, 10); if (!Number.isNaN(n)) setAmmoPickupAmount(f.type, n); }}
                onBlur={() => setAmmoInputs(prev => ({ ...prev, [f.type]: String(useGameStore.getState().ammoPickupAmounts[f.type]) }))}
                className="w-full text-right bg-purple-400/10 rounded-none px-2 py-1 text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-purple-400/60" />
            </label>
          ))}
        </div>
      </div>

      {/* ステージ進行(導線テスト用) */}
      <div className="flex gap-2">
        <button type="button" onClick={() => { unlockAllStages(); onRefreshCleared(); }} className="flex-1 py-2 rounded-none text-[12px] font-semibold bg-purple-400/5 text-white/80 active:bg-purple-400/10">全ステージ+ボス解放</button>
        <button type="button" onClick={() => { resetProgress(); onRefreshCleared(); { const g = useGameStore.getState(); if (g.avatarId && !isAvatarUnlocked(g.avatarId)) g.setAvatarId(null); } }} className="flex-1 py-2 rounded-none text-[12px] font-semibold bg-purple-400/5 text-white/80 active:bg-purple-400/10">進行リセット</button>
      </div>
      {/* ガチャだけ初手へ戻す(進行リセットはガチャ状態を消さないので別ボタン)。
          「初戦の稼ぎで2回引ける」等の初回体験を実機で試すため(社長指示v0.25.2347)。 */}
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => { useGameStore.getState().resetGachaProgress(); }} className="flex-1 py-2 rounded-none text-[12px] font-semibold bg-fuchsia-400/10 text-fuchsia-50/85 active:bg-fuchsia-400/20">ガチャリセット(所持スキル・サブ装備・G・階段・強化)</button>
      </div>
      {/* 熟練度(社長指示2026-11-28「熟練度の最大にする設定とリセットも欲しい」)。装備画面の札は描く時に保存を読むので、画面を移れば反映される。 */}
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => { setAllMasteryMax(); }} className="flex-1 py-2 rounded-none text-[12px] font-semibold bg-purple-400/5 text-white/80 active:bg-purple-400/10">熟練度を最大(全武器Lv10)</button>
        <button type="button" onClick={() => { resetAllMastery(); }} className="flex-1 py-2 rounded-none text-[12px] font-semibold bg-purple-400/5 text-white/80 active:bg-purple-400/10">熟練度リセット(確定前の分も消す)</button>
      </div>
    </div>
  );
};

// === 強化訓練(スキルガチャ。開発施設トップに組み込み) ===========================
// レア度=pity(直近superからのpull数)で重み変動。Lv=スキル別の被り回数で抽選。逐次処理。
// 演出: 1枚絵+[撃つ]→暗転→上から順にレア度/レベルを表示。レア度で出方が変わり、レベルは
// 名前の後にワンテンポ置いて飛び出す(Lv3が最も派手)。すべてCSS駆動(初期render後はReact非介入)。
type RevealCfg = { nameCls: string; beat: number; step: number; ring: string };
const REVEAL_BY_RARITY: Record<SkillRarity, RevealCfg> = {
  // step = カードの表示時間。レベルは beat 遅延後にポップ(pop=0.34s / pop3=0.6s)するので、
  // step は「beat + ポップ尺 + 見え切る保持 + (superは退場フェード320ms)」を必ず上回るよう長めに取る。
  // レア度が高いほど長く見せる(社長指示)。手動タップ/矢印で早送り可。
  normal: { nameCls: 'gacha-name-normal', beat: 300,  step: 950,  ring: 'border-purple-400/15' },
  rare:   { nameCls: 'gacha-name-rare',   beat: 620,  step: 1400, ring: 'border-purple-400/50 shadow-[0_0_18px_rgba(168,85,247,0.45)]' },
  super:  { nameCls: 'gacha-name-super',  beat: 1150, step: 2500, ring: 'border-amber-300/70 shadow-[0_0_30px_rgba(251,191,36,0.7)]' },
};

// 破裂演出のレア度段階: 引いた中の最高レア度で 色/フラッシュ/破片量/リング/光/揺れ をエスカレートする。
// すべてCSS駆動の一発演出・要素数に上限あり(破片≤22+リング≤2+光1)・~800msで停止=負荷1/10。
const RARITY_RANK: Record<SkillRarity, number> = { normal: 0, rare: 1, super: 2 };
const bestRarity = (rs: GachaPullResult[]): SkillRarity =>
  rs.reduce<SkillRarity>((m, r) => (RARITY_RANK[r.rarity] > RARITY_RANK[m] ? r.rarity : m), 'normal');
type BurstCfg = { dim: string; flash: string; shard: string; shardCount: number; distBonus: number; shake: boolean; rings: string[]; glow: boolean };
const BURST_FX: Record<SkillRarity, BurstCfg> = {
  normal: { dim: 'bg-black/90', flash: 'bg-white',     shard: 'bg-slate-200/90', shardCount: 12, distBonus: 0,  shake: false, rings: [],                                          glow: false },
  rare:   { dim: 'bg-black/90', flash: 'bg-purple-200',   shard: 'bg-purple-200/90',   shardCount: 16, distBonus: 14, shake: false, rings: ['border-sky-300/70'],                       glow: false },
  // dim: v0.25.2146修正——旧'bg-black/92'は【Tailwind未生成クラス(92はスケール外)=完全透明】で、
  // superの破裂中は暗幕ゼロ→背後の開発施設メニューが丸見えだった(社長報告の真犯人)。/90へ。
  super:  { dim: 'bg-black/90', flash: 'bg-amber-200', shard: 'bg-amber-200/95', shardCount: 22, distBonus: 30, shake: true,  rings: ['border-amber-300/80', 'border-fuchsia-300/55'], glow: true  },
};

// レベル表記: 上限(maxLv)に達していたら「Lv3」等ではなく「MAX」と表示する(死神など maxLv1 は常にMAX)。
const lvText = (key: SkillKey, level: number): string => (level >= skillMaxLevel(key) ? 'MAX' : `Lv${level}`);

// 排出一覧の率の表記(小数2桁まで・末尾の0は落とす)。
const fmtRate = (n: number): string => `${Math.round(n * 100) / 100}%`;
// 排出一覧のレア度の色(RARITY_TEXT と同じ色の rgb。枠・未所持の「?」の淡色に使う)。
const RARITY_RGB: Record<SkillRarity, string> = { normal: '255,255,255', rare: '125,211,252', super: '255,179,64' };
// 枠の線=見出しの文字色と同じ1色。
const RATE_FRAME: Record<SkillRarity, React.CSSProperties> = {
  normal: { borderColor: 'rgba(255,255,255,0.16)' },
  rare: { borderColor: 'rgba(125,211,252,0.5)', boxShadow: '0 0 16px rgba(125,211,252,0.18)' },
  super: { borderColor: 'rgba(255,179,64,0.7)', boxShadow: '0 0 24px rgba(255,179,64,0.32)' },
};
// 未所持の並びから名前を推せないよう、内部キーのハッシュで並べる(固定の順)。
const keyHash = (k: string): number => {
  let h = 2166136261;
  for (let i = 0; i < k.length; i++) { h ^= k.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
const EASE_OUT = 'cubic-bezier(.2,.8,.2,1)';
const EASE_IN = 'cubic-bezier(.4,0,1,1)';
const RATE_CLOSE_MS = 160;

// 排出一覧(社長指示2026-11-14「ソシャゲでよくある排出一覧みたいな簡易的なやつ。出てないやつは？？？表記で」)。
// 率は gachaRateTable(rollGachaSkill と同じ式)から出す。未所持のスキルは名前もアイコンも出さない。
// 開く=暗幕180ms/本体 下16px→0 240ms(ease-out)、閉じる=逆向き160ms(ease-in)で消え切ってから外す。
const GachaRateList: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const portalRoot = useHudPortalRoot();
  const skillSheet = useSkillIconSheet();
  // 引いた時だけ変わる値(毎フレームは変わらない)。
  const pity = useGameStore(s => s.gachaPitySinceSuper);
  const owned = shownOwnedSkills(useGameStore(s => s.ownedSkills)); // 開発用「すべて解放」中は全部見せる
  const levels = shownOwnedSkillLevels(useGameStore(s => s.ownedSkillLevels));
  const rows = gachaRateTable(pity);
  const [phase, setPhase] = useState<'enter' | 'open' | 'closing'>('enter');
  const [hasMore, setHasMore] = useState(false);
  const scrollWrap = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setPhase('open')));
    return () => cancelAnimationFrame(id);
  }, []);
  const checkMore = (el: Element | null | undefined) => {
    if (!(el instanceof HTMLElement)) return;
    setHasMore(el.scrollHeight - el.clientHeight - el.scrollTop > 4);
  };
  useEffect(() => {
    const el = scrollWrap.current?.firstElementChild;
    checkMore(el);
    const t = window.setTimeout(() => checkMore(scrollWrap.current?.firstElementChild), 300);
    return () => window.clearTimeout(t);
  }, []);
  // silent: 見出しの戻る(PageHeader)は自分で ui-back を鳴らす=二重に鳴らさない。
  const close = (silent = false) => {
    if (phase === 'closing') return;
    if (!silent) playSfx('ui-back');
    setPhase('closing');
    window.setTimeout(onClose, RATE_CLOSE_MS);
  };
  const shown = phase === 'open';
  const closing = phase === 'closing';
  const dimT = closing ? `opacity ${RATE_CLOSE_MS}ms ${EASE_IN}` : `opacity 180ms ${EASE_OUT}`;
  const bodyT = closing
    ? `opacity ${RATE_CLOSE_MS}ms ${EASE_IN}, transform ${RATE_CLOSE_MS}ms ${EASE_IN}`
    : `opacity 240ms ${EASE_OUT}, transform 240ms ${EASE_OUT}`;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex justify-center bg-black/90 backdrop-blur-sm"
      style={{ opacity: shown ? 1 : 0, transition: dimT }}
      onClick={() => close()}
    >
      <div
        className="flex h-full w-full max-w-md flex-col"
        style={{ opacity: shown ? 1 : 0, transform: shown ? 'translateY(0)' : 'translateY(16px)', transition: bodyT }}
        onClick={(e) => e.stopPropagation()}
      >
        <PageHeader title="排出一覧" en="LINEUP" sticky={false} onBack={() => close(true)} />
        <div ref={scrollWrap} className="relative min-h-0 flex-1" onScrollCapture={(e) => checkMore(e.target as Element)}>
          <NoBounceScroller className="h-full overflow-y-auto overflow-x-hidden touch-pan-y overscroll-contain no-scrollbar px-3 pb-6 pt-3">
            <div className="flex w-full flex-col gap-3">
              {rows.map(row => {
                const raised = Math.abs(row.percent - row.basePercent) > 1e-9;
                const rgb = RARITY_RGB[row.rarity];
                const ownedKeys = row.skills.filter(s => owned.includes(s.key))
                  .sort((x, y) => SKILLS[x.key].name.localeCompare(SKILLS[y.key].name, 'ja'));
                const unknown = row.skills.filter(s => !owned.includes(s.key))
                  .sort((x, y) => keyHash(x.key) - keyHash(y.key));
                const perOne = row.skills[0]?.percent ?? 0;
                return (
                  <div key={row.rarity} className="rounded-none border bg-black/40" style={RATE_FRAME[row.rarity]}>
                    <div className="border-b border-white/10 px-3 py-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className={`text-[12px] font-bold uppercase tracking-wider ${RARITY_TEXT[row.rarity]}`}>
                          {RARITY_LABEL[row.rarity]}
                          <span className="ml-2 text-[10px] font-normal tracking-normal text-white/40 tabular-nums">{ownedKeys.length}/{row.skills.length}</span>
                        </span>
                        <span className="text-[12px] font-semibold tabular-nums text-white/85">
                          {fmtRate(row.percent)}
                          {raised && <span className="ml-1.5 text-[10px] font-normal text-white/45">通常 {fmtRate(row.basePercent)}</span>}
                        </span>
                      </div>
                      <p className="mt-0.5 text-right text-[10px] tabular-nums text-white/40">1種あたり {fmtRate(perOne)}</p>
                    </div>
                    <div className="flex flex-col py-1">
                      {[...ownedKeys, ...unknown].map(({ key, percent }) => {
                        const has = owned.includes(key);
                        const lv = levels[key] ?? 1;
                        const isMax = lv >= skillMaxLevel(key);
                        return (
                          <div key={key} className="flex items-center gap-2 px-3 py-1.5">
                            {has ? (
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-none text-sm">
                                {(() => {
                                  const single = skillSingleIconName(key);
                                  if (single) return <img src={spritePath(single)} alt="" className="h-full w-full object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />;
                                  const st = skillSheet && hasSkillIcon(key) ? skillIconStyle(key, skillSheet.url, 28, skillSheet) : null;
                                  return st ? <span style={st} aria-hidden /> : skillIcon(key);
                                })()}
                              </span>
                            ) : (
                              <span
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-none border text-[13px] font-bold"
                                style={{ borderColor: `rgba(${rgb},0.15)`, color: `rgba(${rgb},0.2)` }}
                                aria-hidden
                              >?</span>
                            )}
                            {has ? (
                              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white/85">{SKILLS[key].name}</span>
                            ) : (
                              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white/45" style={{ letterSpacing: '-0.1em' }}>？？？</span>
                            )}
                            {has && (
                              <span className={`shrink-0 text-[11px] tabular-nums ${isMax ? `font-bold ${RARITY_TEXT[row.rarity]}` : 'text-white/45'}`}>{lvText(key, lv)}</span>
                            )}
                            <span className="w-12 shrink-0 text-right text-[10px] tabular-nums text-white/35">{fmtRate(percent)}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </NoBounceScroller>
          {/* 下端の帯(続きの記号はこの帯の中に乗る)。末尾まで送ったら消す。 */}
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-10"
            style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,0), rgba(0,0,0,0.92))', opacity: hasMore ? 1 : 0, transition: `opacity 200ms ${EASE_OUT}` }}
          />
        </div>
      </div>
    </div>,
    portalRoot
  );
};

// 「習得 X/Y」の分母=ガチャから出うるスキル(コンプリートで X=Y に揃う)。排出の枠は固定なので1度だけ作る。
const GACHA_POOL_KEYS: readonly SkillKey[] = gachaObtainableSkills();

const SkillGacha: React.FC = () => {
  const portalRoot = useHudPortalRoot(); // 演出のポータル先(PC の拡大の包みの中・段3-2 品質監査 A-2)
  // 毎フレーム購読しない: プリミティブ/派生のみ購読(CLAUDE.md React再レンダー規律)。
  const goldBalance = useGameStore(s => s.goldBalance);
  // ガチャから出うるスキルのうち持っている数(数値で購読)。「すべて解放」中は見えている所持で数える=コンプリート判定と揃える。
  const ownedCount = useGameStore(s => { const own = shownOwnedSkills(s.ownedSkills); return GACHA_POOL_KEYS.filter(k => own.includes(k)).length; });
  const pity = useGameStore(s => s.gachaPitySinceSuper);
  const pullsTotal = useGameStore(s => s.gachaPullsTotal); // 階段式価格の段(プリミティブ購読)
  const missStreak = useGameStore(s => s.gachaMissStreak); // 10回に1回の保証(プリミティブ購読)
  // コンプリート(出うる全スキルが上限Lv)=引くボタンを塞ぐ。boolean で購読(配列は丸ごと購読しない)。
  // 開発用「すべて解放」中は見えている所持(全種・最大Lv)で判定する=画面の「習得」表示と食い違わせない。
  const complete = useGameStore(s => isGachaComplete(shownOwnedSkills(s.ownedSkills), shownOwnedSkillLevels(s.ownedSkillLevels)));
  const [showRates, setShowRates] = useState(false);        // 排出一覧を開いているか
  const pullGacha = useGameStore(s => s.pullGacha);
  const [pendingCount, setPendingCount] = useState<1 | 10 | null>(null); // 選択した訓練回数(=射撃練習場へ遷移中)
  const [results, setResults] = useState<GachaPullResult[] | null>(null); // null=暗転演出オフ(射撃場表示)
  const [idx, setIdx] = useState(0); // 排出結果のページ(矢印めくり。スクロールは使わない)
  const [showList, setShowList] = useState(false); // 排出結果の一覧(サマリー)表示中か(10連で何が出たか振り返る用)
  const [bursting, setBursting] = useState(false); // 撃つ→的が破裂する演出中(results確定済み・暗転前)
  const [leaving, setLeaving] = useState(false);   // 超レアカードが次へ送る前にフェードアウト中か
  const [noGold, setNoGold] = useState(false);

  const coverSrc = `${import.meta.env.BASE_URL}gacha/cover.png`;
  const targetSrc = `${import.meta.env.BASE_URL}gacha/target.png`;

  // n回 逐次で引く(各 pullGacha が get/set で最新stateを参照=スナップショット一括禁止)。
  // 撃つ→的破裂(BURST)→暗転リザルト の順に遷移する。
  const BURST_MS = 820;
  const SHOT_STAGGER = 200; // 連射の1発間隔ms
  const SUPER_INTRO_MS = 650; // super時: 連打前に画面全体パーティクルを広げる導入の長さ
  const pullMany = (n: number) => {
    setNoGold(false);
    const got: GachaPullResult[] = [];
    for (let i = 0; i < n; i++) {
      const r = pullGacha();
      // ゴールド切れ/途中でコンプリートしたら打ち切り(1回も引けなければ「足りない」はゴールドの時だけ出す)
      if (!r) { if (got.length === 0) { setNoGold(!isGachaComplete(useGameStore.getState().ownedSkills, useGameStore.getState().ownedSkillLevels)); setResults(null); return; } break; }
      got.push(r);
    }
    const best = bestRarity(got);
    const m = got.length;
    // ★v0.25.3664(社長指示「ガチャ単発のは10連の流用して直して」): 単発専用のSE枝を廃止し、
    // 発数1でも複数連と同じ流れ(super導入号砲→撃つ×m→着弾+レア度SE)を通す。
    const intro = best === 'super' ? SUPER_INTRO_MS : 0;
    if (best === 'super') window.setTimeout(() => playSfx('event-clear'), 0); // 導入パーティクルの号砲
    for (let i = 0; i < m; i++) window.setTimeout(() => playSfx('rifle-fire'), intro + i * SHOT_STAGGER);
    window.setTimeout(() => {
      playSfx('bomb');
      if (best === 'rare') playSfx('homing-lock2');
      else if (best === 'super') playSfx('heavy-impact');
    }, intro + m * SHOT_STAGGER);
    setIdx(0);
    setLeaving(false);
    setResults(got);     // リザルトは確定(暗転は破裂後に出す)
    setBursting(true);   // まず破裂演出
    // 連射ぶん+(superは導入ぶん)長め。単発も同じ式(m=1で従来のBURST_MSに落ちる)。
    const burstMs = Math.max(BURST_MS, intro + m * SHOT_STAGGER + 430);
    setTimeout(() => setBursting(false), burstMs);
  };
  const closeReveal = () => { playSfx('ui-back'); setResults(null); setBursting(false); setPendingCount(null); setIdx(0); setShowList(false); setLeaving(false); };

  // 排出結果は「矢印めくり」で1枚ずつ見せる(スクロール無し=ネイティブ感)。破裂明けで先頭(0)から、
  // レア度のテンポで自動的にめくり進む。以後は ◀▶ で前後に見返せる(手動操作で自動送りは停止)。
  const revealTimers = useRef<number[]>([]);
  const clearRevealTimers = () => { revealTimers.current.forEach(clearTimeout); revealTimers.current = []; };
  const LEAVE_MS = 320; // 超レアの退場フェード時間
  useEffect(() => {
    if (!results || bursting) return;
    setIdx(0);
    setShowList(false); // 新しい結果は必ず演出(矢印めくり)から
    setLeaving(false);
    clearRevealTimers();
    let acc = 0;
    for (let i = 1; i < results.length; i++) {
      // 表示中のカード(i-1)の尺(step)で次へ送る。※従来は results[i](次のカード)の step を使っており、
      // 「死神(super)でも次が低レアだと一瞬で送られる」不安定の原因だった。
      acc += REVEAL_BY_RARITY[results[i - 1].rarity].step;
      // 直前(i-1)が超レアなら、切り替え前にフェードアウトしてから次のカードへ。
      if (results[i - 1].rarity === 'super') {
        revealTimers.current.push(window.setTimeout(() => setLeaving(true), Math.max(0, acc - LEAVE_MS)));
        revealTimers.current.push(window.setTimeout(() => { setIdx(i); setLeaving(false); }, acc));
      } else {
        revealTimers.current.push(window.setTimeout(() => setIdx(i), acc));
      }
    }
    return clearRevealTimers;
  }, [results, bursting]);
  // ◀▶ で前後にめくる(手動操作したら自動送りは止める)。
  const pageBy = (d: number) => {
    playSfx('ui-move');
    clearRevealTimers();
    setLeaving(false);
    setIdx(i => Math.max(0, Math.min((results?.length ?? 1) - 1, i + d)));
  };

  const superPct = gachaSuperPercent(pity);
  const pityLeft = gachaPityRemaining(pity);

  // --- 撃つ→的が破裂する演出(レア度でエスカレート) --------------------
  if (bursting) {
    const best = bestRarity(results ?? []);
    const fx = BURST_FX[best];
    const shotCount = Math.max(1, (results ?? []).length);
    // 的「1枚」を食い気味に連打(通常の撃つ演出=フラッシュ＋破片。パーティクルは混ぜない)。
    // super を含む時のみ「最初にパーティクルがパー!っと画面全体に広がってから」連打に入る(導入だけ特別)。
    // ★v0.25.3664(社長指示「ガチャ単発のは10連の流用」): 単発専用の破裂ブロックを廃止し、
    //   この演出を発数1でも使う(音と同じ非対称の解消。旧単発ブロックの的破裂・リングは撤去)。
    {
      const isSuper = best === 'super';
      const intro = isSuper ? SUPER_INTRO_MS : 0; // superは導入パーティクルぶん連打開始を後ろへ
      const SHARDS_PER = 4;
      return createPortal(
        <div className="gacha-dim fixed inset-0 z-50 flex items-center justify-center bg-black">
          {/* v0.25.2146(社長報告「10連演出中に開発室メニューへ戻ってる」): 従来は半透明の暗幕だけを
              返していた=この間は射撃場がアンマウントされ、暗幕越しに背後の開発施設メニューが透けていた。
              不透明の黒を土台に射撃場の絵を敷いたまま破裂させる(場面の連続性も保つ)。 */}
          <img src={coverSrc} alt="" draggable={false} className="absolute inset-0 h-full w-full object-contain" />
          <div className={`absolute inset-0 ${fx.dim}`} />
          {/* super導入: 画面全体に広がるパーティクル(最初に1回だけ。その後に通常の撃つ演出) */}
          {isSuper && Array.from({ length: 30 }).map((_, p) => {
            const ang = (Math.PI * 2 * p) / 30 + 0.2;
            const dist = 300 + (p % 5) * 80; // 画面全体まで広がる大きめの距離
            return <span key={`intro${p}`} className={`gacha-super-particle absolute left-1/2 top-1/2 h-2 w-2 rounded-full ${p % 3 === 0 ? 'bg-fuchsia-300' : 'bg-amber-200'}`} style={{ animationDelay: `${(p % 5) * 35}ms`, ['--tx' as string]: `${Math.cos(ang) * dist}px`, ['--ty' as string]: `${Math.sin(ang) * dist}px` }} />;
          })}
          <div className={`relative flex items-center justify-center ${isSuper ? 'gacha-burst-shake' : 'gacha-hitshake'}`} style={{ width: '70%', maxWidth: 340, aspectRatio: '3 / 4' }}>
            {isSuper && <span className="gacha-burst-glow absolute inset-[-30%] rounded-full" style={{ background: 'radial-gradient(circle, rgba(251,191,36,0.5), rgba(251,191,36,0) 70%)', animationDelay: `${intro}ms` }} />}
            {/* v0.25.3184: 的の1発ごとの反動。1周期=SHOT_STAGGER・発数ぶん反復=各ショットのフラッシュ/
                破片/SE(同じ delay 式)と厳密に同期する。既存の微振動(hitshake)は親に残す=反動の上に乗る。 */}
            <img src={targetSrc} alt="" draggable={false} className="gacha-target-recoil absolute inset-0 h-full w-full object-contain"
              style={{ imageRendering: 'pixelated', animationDuration: `${SHOT_STAGGER}ms`, animationDelay: `${intro}ms`, animationIterationCount: shotCount }} />
            {/* 連打: 各ショットで素早いフラッシュ＋破片を的中心に重ねる(superは導入後=intro遅延)。 */}
            {Array.from({ length: shotCount }).map((_, s) => {
              const delay = intro + s * SHOT_STAGGER;
              return (
                <React.Fragment key={s}>
                  <span className={`gacha-shot-flash absolute inset-[18%] rounded-full ${fx.flash}`} style={{ animationDelay: `${delay}ms`, filter: 'blur(8px)' }} />
                  {Array.from({ length: SHARDS_PER }).map((_, k) => {
                    const ang = (Math.PI * 2 * (k + s * 0.4)) / SHARDS_PER;
                    const dist = 70 + (k % 3) * 22 + fx.distBonus;
                    return <span key={k} className={`gacha-shard absolute left-1/2 top-1/2 h-2 w-2 rounded-[2px] ${fx.shard}`} style={{ animationDelay: `${delay}ms`, ['--tx' as string]: `${Math.cos(ang) * dist}px`, ['--ty' as string]: `${Math.sin(ang) * dist}px` }} />;
                  })}
                </React.Fragment>
              );
            })}
          </div>
        </div>,
        portalRoot
      );
    }
  }

  // --- 排出結果(矢印めくり・スクロール無しの専用全画面) ----------------
  // 多くのゲームと同様、1枚ずつ中央に大きく見せて ◀▶ でめくる(全画面スクロールを使わない)。
  // 破裂明けにレア度テンポで自動送り→以後は矢印/タップで前後に見返せる。body直下へポータル。
  if (results) {
    const total = results.length;
    const cur = Math.max(0, Math.min(idx, total - 1));
    const r = results[cur];
    const cfg = REVEAL_BY_RARITY[r.rarity];
    const maxLv = skillMaxLevel(r.key);
    const nextPromote = gachaPromotePercent(r.rarity, r.newLevel, r.dupeCount + 1, maxLv);
    const atMax = r.newLevel >= maxLv;
    const lvlCls = atMax ? 'gacha-lvl-pop3' : 'gacha-lvl-pop';
    const lvlColor = atMax ? 'ui-acc-text' : r.newLevel === 2 ? 'text-purple-200' : 'text-white';
    const atFirst = cur === 0;
    const atLast = cur === total - 1;
    return createPortal(
      // v0.25.2146: 旧bg-black/92はTailwind未生成=透明(リザルト中も背後メニューがblur越しに透けていた)。/90へ。
      <div className="gacha-dim fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm">
        <p className="px-4 pt-5 text-center text-[12px] uppercase tracking-[0.3em] text-fuchsia-200/70">
          スキル強化訓練 結果{showList ? '（一覧）' : ''}
        </p>

        {showList ? (
          // 一覧(サマリー): 10連で何が出たか振り返る。枠内のみスクロール(全画面/バー無し)。
          <NoBounceScroller className="flex-1 overflow-y-auto overflow-x-hidden touch-pan-y overscroll-contain no-scrollbar px-3 py-2">
            <div className="mx-auto flex w-full max-w-md flex-col gap-1.5">
              {results.map((rr, i) => {
                const rc = REVEAL_BY_RARITY[rr.rarity];
                const rMax = rr.newLevel >= skillMaxLevel(rr.key);
                const lc = rMax ? 'ui-acc-text' : rr.newLevel === 2 ? 'text-purple-200' : 'text-white';
                return (
                  <div key={i} className={`rounded-none border bg-black/40 px-3 py-2 ${rc.ring}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[14px] font-bold text-white">
                        {SKILLS[rr.key].name}
                        <span className={`ml-2 text-[15px] font-extrabold ${lc}`}>{lvText(rr.key, rr.newLevel)}</span>
                        {rr.firstAcquire && <span className="ml-2 align-middle rounded bg-emerald-400/20 px-1 text-[9px] font-bold text-emerald-200">New</span>}
                      </span>
                      <span className={`shrink-0 text-[10px] font-bold uppercase tracking-wider ${RARITY_TEXT[rr.rarity]}`}>{RARITY_LABEL[rr.rarity]}</span>
                    </div>
                    <p className={`mt-0.5 text-[10px] font-semibold ${rr.promoted ? 'text-emerald-300' : 'text-amber-200'}`}>
                      {rr.firstAcquire ? `新規解放！ Lv${rr.newLevel}`
                        : rr.promoted ? `Lv${rr.prevLevel} → Lv${rr.newLevel} 昇格！`
                        : `Lvは上がらず ${rr.refund}G返金`}
                    </p>
                  </div>
                );
              })}
            </div>
          </NoBounceScroller>
        ) : (
        <>
        {/* 中央に1枚ずつ。◀▶でめくる(スクロール無し)。中央タップでも次へ。 */}
        <div
          className="relative flex flex-1 items-center justify-center px-3"
          onClick={() => { if (!atLast) pageBy(1); }}
        >
          {total > 1 && (
            <button
              type="button"
              aria-label="前へ"
              disabled={atFirst}
              onClick={(e) => { e.stopPropagation(); pageBy(-1); }}
              className={`absolute left-1 z-10 flex h-12 w-12 items-center justify-center rounded-full text-4xl font-bold leading-none ${atFirst ? 'text-white/15' : 'text-white/80 active:scale-90'}`}
            >
              ‹
            </button>
          )}

          <div
            key={cur}
            className={`${leaving ? 'gacha-card-out' : `gacha-card ${cfg.nameCls}`} w-full max-w-sm rounded-none border bg-black/40 px-5 py-6 ${cfg.ring}`}
          >
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-bold uppercase tracking-[0.2em] ${RARITY_TEXT[r.rarity]}`}>{RARITY_LABEL[r.rarity]}</span>
              {r.firstAcquire && <span className="rounded-md bg-emerald-400/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200">New</span>}
            </div>
            <div className="mt-2 flex items-baseline gap-3">
              <span className="text-[22px] font-extrabold text-white">{SKILLS[r.key].name}</span>
              <span className={`gacha-lvl ${lvlCls} text-[26px] font-extrabold ${lvlColor}`} style={{ animationDelay: `${cfg.beat}ms` }}>
                {lvText(r.key, r.newLevel)}
              </span>
            </div>
            <p className="mt-2 text-[12px] leading-snug text-white/60">{skillDescForLevel(r.key, r.promoted ? r.newLevel : r.prevLevel)}</p>
            <p className={`mt-2 text-[13px] font-semibold ${r.promoted ? 'text-emerald-300' : 'text-amber-200'}`}>
              {r.firstAcquire ? `新規解放！ ${lvText(r.key, r.newLevel)}`
                : r.promoted ? `${lvText(r.key, r.prevLevel)} → ${lvText(r.key, r.newLevel)} 昇格！`
                : `Lvは上がらず ${r.refund}G返金（抽選Lv${r.rolledLevel}）`}
            </p>
            <p className="mt-1 text-[11px] leading-snug text-white/45">
              被り {r.dupeCount + 1}回{r.newLevel < maxLv ? ` ／ 次の昇格確率 ${nextPromote}%` : ' ／ 最大Lv'}
            </p>
          </div>

          {total > 1 && (
            <button
              type="button"
              aria-label="次へ"
              disabled={atLast}
              onClick={(e) => { e.stopPropagation(); pageBy(1); }}
              className={`absolute right-1 z-10 flex h-12 w-12 items-center justify-center rounded-full text-4xl font-bold leading-none ${atLast ? 'text-white/15' : 'text-white/80 active:scale-90'}`}
            >
              ›
            </button>
          )}
        </div>

        {/* ページ位置インジケータ(ドット＋カウンタ)。スクロールバーの代わり。 */}
        {total > 1 && (
          <div className="flex items-center justify-center gap-1.5 pb-1">
            {results.map((_rr, i) => (
              <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: i === cur ? 'rgba(244,114,182,0.95)' : 'rgba(255,255,255,0.22)' }} />
            ))}
          </div>
        )}
        {total > 1 && <p className="pb-1 text-center text-[10px] tracking-wider text-white/35">{cur + 1} / {total}</p>}
        </>
        )}

        <div className="border-t border-purple-400/10 bg-black/60 p-3">
          {total > 1 ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => { playSfx('ui-move'); clearRevealTimers(); setShowList(v => !v); }}
                className="rounded-none bg-purple-400/5 px-3 py-3 text-[14px] font-semibold text-white/80 active:bg-purple-400/10"
              >
                {showList ? '演出にもどる' : '一覧で見る'}
              </button>
              <button
                type="button"
                onClick={closeReveal}
                className="rounded-none bg-fuchsia-400/20 px-3 py-3 text-[14px] font-semibold text-fuchsia-50 active:bg-fuchsia-400/30"
              >
                とじる
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={closeReveal}
              className="w-full rounded-none bg-fuchsia-400/20 px-3 py-3 text-[14px] font-semibold text-fuchsia-50 active:bg-fuchsia-400/30"
            >
              とじる
            </button>
          )}
        </div>
      </div>,
      portalRoot
    );
  }

  // 階段式(v0.25.2344): 10連は段をまたぐので「単価×10」では嘘になる。必ず合計額を出す。
  const cost1 = gachaPullCostFor(pullsTotal, 1);
  const cost10 = gachaPullCostFor(pullsTotal, 10);
  const cant1 = complete || goldBalance < cost1;
  const cant10 = complete || goldBalance < cost10;
  const costLabel = (c: number) => (c > 0 ? `${c.toLocaleString()}G` : '無料');

  // --- 射撃練習場(別画面) ----------------------------------------------
  // 回数選択後にここへ遷移。射撃場の絵を画面内に収め(contain)、的(target.png)を画像中央に重ね、
  // その的の下に「撃つ」を画像内テキストとして置く(ボタン見た目にしない)。値段は前画面で確認済みのため非表示。
  // 画面のどこを押しても発射(戻る除く)→破裂→暗転リザルト(上の分岐)へ。
  if (pendingCount !== null) {
    const cantPull = complete || goldBalance < gachaPullCostFor(pullsTotal, pendingCount);
    // 撃つ画面も body 直下へポータル(施設の scroll/transform から独立した専用フルスクリーン)。
    return createPortal(
      <div
        className="gacha-dim fixed inset-0 z-50 flex cursor-pointer items-center justify-center bg-black"
        role="button"
        tabIndex={0}
        onClick={() => { if (cantPull) { playSfx('ui-deny'); return; } pullMany(pendingCount); }}
      >
        {/* 射撃場の絵を画面内に収める(contain)。縦長に伸ばさない。 */}
        <img
          src={coverSrc}
          alt=""
          className="absolute inset-0 h-full w-full object-contain"
          onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-transparent to-black/70" />

        {/* 見出し(ほかの画面と同じ部品・地は絵へ溶かす)。発射のタップとは区別する(isolate=押しても下へ渡さない)。 */}
        <PageHeader overlay isolate title="射撃練習場" en="RANGE" onBack={() => { setPendingCount(null); setNoGold(false); }} />

        {/* 的＋「撃つ」を画像中央に重ねる。クリックは下の画面全体へ通す(pointer-events-none)。 */}
        <div className="pointer-events-none relative flex flex-col items-center justify-center gap-1 px-6">
          <img
            src={targetSrc}
            alt="的"
            // ★v0.25.4599: `max-h` は**上限**なので、的の素材を軽くした(1254→74)瞬間に
            // **素の74pxで出る**(BossCutin と同型の事故)。高さを固定して枠いっぱいに出す。
            // ドット絵になったので `pixelated`——無いと4.7倍拡大でぼやける。
            className="h-[calc(46svh/var(--hud-s,1))] w-auto max-w-[72%] object-contain drop-shadow-[0_6px_24px_rgba(0,0,0,0.75)]"
            style={{ imageRendering: 'pixelated' }}
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
          />
          {/* 「撃つ」: ボタンではなく的の下の画像内テキスト(画面どこでもタップで発射)。 */}
          <span className={`pl-[0.4em] text-[30px] font-extrabold tracking-[0.4em] drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)] ${cantPull ? 'text-white/30' : 'text-white gacha-shoot-text'}`}>
            撃つ
          </span>
          {noGold && <p className="text-[11px] text-rose-300">ゴールドが足りない。</p>}
        </div>
      </div>,
      portalRoot
    );
  }

  // --- 回数選択(開発施設トップ) ---------------------------------------
  // 横長バナーのみ表示。画像の上にタイトル、下に[1回訓練][10回訓練]、その下に金額。
  return (
    <div className="rounded-none bg-fuchsia-300/[0.06] p-3 mb-3">
      {/* 画像の上にタイトル */}
      <div className="flex items-center justify-between px-0.5 mb-2">
        <span className="text-[13px] font-bold text-fuchsia-100">スキル強化訓練</span>
        <span className="text-[12px] text-amber-200 font-semibold">開発資金 <span className="type-num">{goldBalance.toLocaleString()}G</span></span>
      </div>
      {/* 射撃練習場の横長バナー */}
      <div className="relative mb-3 overflow-hidden rounded-none" style={{ aspectRatio: '16 / 7' }}>
        <img
          src={coverSrc}
          alt=""
          className="h-full w-full object-cover"
          style={{ objectPosition: 'center 40%' }}
          onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/45 to-transparent" />
      </div>
      {/* 1回訓練 / 10回訓練 */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={complete}
          onClick={() => { if (cant1) { playSfx('ui-deny'); return; } playSfx('ui-select'); setPendingCount(1); setNoGold(false); }}
          className={`rounded-none px-3 py-3 text-[15px] font-bold ${
            cant1
              ? ' bg-purple-400/[0.03] text-white/30'
              : ' bg-fuchsia-400/20 text-fuchsia-50 active:bg-fuchsia-400/30'
          }`}
        >
          1回だけ
        </button>
        <button
          type="button"
          disabled={complete}
          onClick={() => { if (cant10) { playSfx('ui-deny'); return; } playSfx('ui-select'); setPendingCount(10); setNoGold(false); }}
          className={`rounded-none px-3 py-3 text-[15px] font-bold ${
            cant10
              ? ' bg-purple-400/[0.03] text-white/30'
              : ' bg-fuchsia-400/20 text-fuchsia-50 active:bg-fuchsia-400/30'
          }`}
        >
          10回まとめて
        </button>
      </div>
      {/* ボタンの下に金額表示 */}
      {complete ? (
        <p className="mt-1.5 text-center text-[12px] font-semibold text-white/55">コンプリート</p>
      ) : (
        <div className="mt-1.5 grid grid-cols-2 gap-2 text-center text-[12px] font-semibold">
          <span className={cant1 ? 'text-rose-300' : 'text-amber-200'}>{costLabel(cost1)}</span>
          <span className={cant10 ? 'text-rose-300' : 'text-amber-200'}>{costLabel(cost10)}</span>
        </div>
      )}
      {/* 超レアの確率と、10回に1回の保証を1つの枠に。右に排出一覧。
          コンプリート中は確率と保証の行を出さない(もう引けない)。排出一覧への入口だけ右に残す。 */}
      {complete ? (
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            onClick={() => { playSfx('ui-select'); setShowRates(true); }}
            className="flex min-h-[32px] items-center px-3 text-[11px] font-semibold text-fuchsia-200 underline decoration-fuchsia-200/40 underline-offset-4 active:text-white"
          >
            排出一覧
          </button>
        </div>
      ) : (
      <div className="mt-2 flex items-stretch gap-2 rounded-none bg-black/20 py-1 pl-2 pr-1 text-[10px]">
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-fuchsia-100/80">{RARITY_LABEL.super}の確率 <span className="font-semibold text-fuchsia-200">{superPct}%</span></span>
            <span className="text-white/55">{pityLeft > 0 ? `確率上昇はあと${pityLeft}回` : '確率は最大'}</span>
          </div>
          <span className="text-fuchsia-100/80">
            {gachaGuaranteeRemaining(missStreak) <= 1
              ? <span className="font-semibold text-fuchsia-200">次で新規かLv上昇</span>
              : <>新規かLv上昇まで <span className="font-semibold text-fuchsia-200">あと{gachaGuaranteeRemaining(missStreak)}回</span></>}
          </span>
        </div>
        <button
          type="button"
          onClick={() => { playSfx('ui-select'); setShowRates(true); }}
          className="flex min-h-[32px] shrink-0 items-center border-l border-white/10 px-3 text-[11px] font-semibold text-fuchsia-200 underline decoration-fuchsia-200/40 underline-offset-4 active:text-white"
        >
          排出一覧
        </button>
      </div>
      )}
      {showRates && <GachaRateList onClose={() => setShowRates(false)} />}
      <p className="mt-2 text-[10px] leading-snug text-white/50">
        外すほど{RARITY_LABEL.super}が出やすくなり、被るほど高いLvに寄る。被ってLvが上がらなければ返金。習得 {ownedCount}/{GACHA_POOL_KEYS.length}
      </p>
    </div>
  );
};

// === 開発施設(スキルショップ) ==========================================
// サブウェポン陳列レベル解放のゴールド価格(社長指示v0.25.3185「20G 50G 100G」)。
// index = 現在Lv(0→1 / 1→2 / 2→3)。通貨はガチャと同じ永続ゴールド(goldBalance/spendGold)。
const SHELF_UNLOCK_COST_BY_LEVEL = [20, 50, 100] as const;
// ユニーク武器(銃スロット)の購入価格(社長裁定2026-09-05「全部同じ価格でいい。200gにしよう」・
// UNIQUE_WEAPONS.md §11-6-2)。設計図(ボス撃破)/店売りのどちらでも一律。
const GUN_SLOT_PURCHASE_COST = 200;
// UNIQUE_WEAPONS.md §19-6項目4: ボス撃破で設計図を得るサブウェポン(現状=金環・矢の雨)は、
// 設計図を持っていなければ棚に並べない。★「設計図が無いサブは載せない」と書いてはいけない
// (既存サブは台帳を持たないので全部消える)——ゲート対象は SUB_BOSS_UNLOCK の値だけ(互換のため)。
// research/BRAWLER_PHANTOM.md §7: 固有の幻影の報酬(格闘)もこの集合に入る(bossUnlockSubKeys=SUB_BOSS_UNLOCK の値 ∪ 固有の幻影の報酬)。
const SUB_BOSS_UNLOCK_KEYS = bossUnlockSubKeys();

const WeaponDev: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const playDevice = usePlayDevice(); // 説明文の操作の言葉を今手にある物に合わせる(research/PC_SUPPORT.md §11-6)
  const padKind = usePadKindActive() || 'xbox'; // パッドの説明文に差し込む刻印の系統
  const [department, setDepartment] = useState<'guns' | 'subs' | 'skills'>('guns');
  const [shelfCategory, setShelfCategory] = useState<SlotCategory>('handgun');
  // v0.25.3187: 陳列解放の正本を purchasedSubLevels(永続)へ。旧 unlockedShopSkillCards は
  // ラン内値(resetGameが毎出撃上書き)で、ここで買っても次の出撃で消えていた。
  const purchasedSubLevels = useGameStore(s => s.purchasedSubLevels);
  const setPurchasedSubLevel = useGameStore(s => s.setPurchasedSubLevel);
  const goldBalance = useGameStore(s => s.goldBalance);
  const spendGold = useGameStore(s => s.spendGold);
  // ユニーク武器の棚(UNIQUE_WEAPONS.md §11-6): shelfWeaponKeys() は localStorage 直読みで
  // zustand を経由しないため、購入のたびに再レンダーを起こして棚を再計算させる(値そのものは使わない)。
  const [, forceGunShelfRerender] = useState(0);
  const gunShelf = shelfWeaponKeys();
  const orderedGunShelfKeys = SLOT_CATEGORIES.flatMap(cat => SLOT_TIERS.flatMap(tier => SLOT_CANDIDATES[cat][tier].filter(k => gunShelf.has(k))));
  const shelfCategories = SLOT_CATEGORIES.filter(cat => SLOT_TIERS.some(tier => SLOT_CANDIDATES[cat][tier].some(k => gunShelf.has(k))));
  const activeShelfCategory = shelfCategories.includes(shelfCategory) ? shelfCategory : shelfCategories[0];
  const visibleShelfKeys = COMMAND_UI_ENABLED ? orderedGunShelfKeys.filter(key => SLOT_TIERS.some(tier => SLOT_CANDIDATES[activeShelfCategory][tier].includes(key))) : orderedGunShelfKeys;
  return (
    <>
      {/* 見出し・開発資金・部門の切り替えは画面に固定(社長指示2026-10-24「戻るとかボタンのUIは画面固定」)。 */}
      <div className="sticky top-0 z-20" style={{ background: 'var(--menu-bg, #07060d)' }}>
      <Header title="開発施設" en="R&D" subtitle="銃の開発 / サブウェポン解放 / スキル強化訓練" onBack={onBack} />
      {COMMAND_UI_ENABLED && <div className="development-toolbar px-3">
        <div className="development-balance">開発資金 <strong className="type-num">{goldBalance.toLocaleString()}G</strong></div>
        <nav className="development-tabs" aria-label="開発内容">{([
          ['guns', '銃の開発'], ['subs', 'サブウェポン'], ['skills', 'スキル訓練'],
        ] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={department === id}
          onClick={() => { playSfx('ui-move'); setDepartment(id); }}>{label}</button>)}</nav>
      </div>}
      </div>
      <div hidden={COMMAND_UI_ENABLED && department !== 'skills'} className="p-3">
        <SkillGacha />
      </div>
      <div hidden={COMMAND_UI_ENABLED && department !== 'subs'}>
      {COMMAND_UI_ENABLED && <p className="development-guide px-3">Lv1で装備できる。Lv2・3にすると、商人でそのLvまで強化できる。</p>}
      {/* 解放(購入)リスト: 2列表示(社長指示v0.25.2147)。1000スクラップ開始のテスト用トグルはオプションのテスト開発用欄へ移した(社長指示2026-11-25)。 */}
      <div className="development-subs menu-stagger px-3 pb-3 grid grid-cols-2 gap-2">
        {/* 社長指示v0.25.3323: 固定(クラス固有)サブは自クラス専用+最初から上限解放(v0.25.3322)のため
            陳列解放リストから除外(買っても意味のないG消費を並べない)。
            UNIQUE_WEAPONS.md §19-6項目4: ボス撃破解放のサブ(SUB_BOSS_UNLOCKの値=現状は金環・矢の雨。矢の雨は入手と同時にLv1)は、
            設計図が無ければ棚に並べない。対象外のキーは従来どおり無条件で並ぶ(互換)。 */}
        {SUB_WEAPON_KEYS.filter(k =>
          !CHARACTER_SUBWEAPON_KEYS.includes(k) && !RETIRED_SUB_WEAPONS.includes(k)
          && subShelfVisible(k, SUB_BOSS_UNLOCK_KEYS, hasSubBlueprint(k), shownSubShelfLevel(k, purchasedSubLevels)) // 既に買った人は並べ続ける(BRAWLER_PHANTOM §7)。「すべて解放」中は全部
        ).map(skillKey => {
          const level = shownSubShelfLevel(skillKey, purchasedSubLevels); // 「すべて解放」中は全部 MAX(買えない)
          const maxed = level >= 3;
          // v0.25.3185(社長指示): 解放は有料(20G/50G/100G)。支払いはガチャと同じ永続ゴールド。
          // v0.25.3187: Lv1解放が**装備の条件**になった(未購入のサブは装備メニューでロック)。
          const cost = maxed ? 0 : SHELF_UNLOCK_COST_BY_LEVEL[level] ?? 0;
          const cantPay = !maxed && goldBalance < cost;
          return (
            <button key={skillKey} type="button" disabled={maxed}
              onClick={() => {
                if (cantPay) { playSfx('ui-deny'); return; }
                if (spendGold(cost)) { playSfx('ui-select'); setPurchasedSubLevel(skillKey, Math.min(3, level + 1)); }
              }}
              className={`ff7r-fade-right flex items-center justify-between gap-2 rounded-none px-3 py-2 text-left text-white transition-[filter] active:brightness-110 ${maxed ? 'is-on' : ''}`}>
              <span className="min-w-0"><span className="block truncate text-[13px] font-semibold">{subWeaponDisplayName(skillKey)}</span><span className="block text-[11px] text-white/50">{level === 0 ? subWeaponBlurb(skillKey, playDevice, padKind) : `商人にLv${Math.min(3, level + 1)}が並ぶようになる。`}</span></span>
              {/* 値段は琥珀/払えない時は沈んだ灰+あと◯G(P10・赤は使わない)。 */}
              {maxed
                ? <span className="shrink-0 text-[10px] font-semibold tabular-nums text-white/45">MAX</span>
                : <PriceTag cost={cost} gold={goldBalance} className="shrink-0 text-[10px] font-semibold" />}
            </button>
          );
        })}
      </div>
      </div>
      <div hidden={COMMAND_UI_ENABLED && department !== 'guns'} className="development-guns">
      {COMMAND_UI_ENABLED && <div className="px-3 development-guide"><p>開発した銃は「装備」で選べる。</p>
        <nav className="command-weapon-tabs" aria-label="開発する武器種">{shelfCategories.map(cat => <button type="button" key={cat} aria-pressed={cat === activeShelfCategory}
          onClick={() => { playSfx('ui-move'); setShelfCategory(cat); }}>{GUN_CATEGORY_LABEL[cat]}</button>)}</nav>
        {orderedGunShelfKeys.length === 0 && <p>今は開発できる銃がない。新しい設計図を入手すると、ここに並ぶ。</p>}
      </div>}
      {/* 銃スロット(ユニーク武器)の棚(UNIQUE_WEAPONS.md §11-6): (設計図 ∪ 店売り) − 購入済み。
          購入すると markWeaponUnlocked で「購入済み」台帳へ移り、棚から消える(装備設定で選べるようになる)。 */}
      {orderedGunShelfKeys.length > 0 && (
        <div className="menu-stagger px-3 pb-3 space-y-1.5">
          <div className="px-1 text-[11px] uppercase tracking-widest text-orange-200/70">銃スロット</div>
          <div className="development-weapon-list grid grid-cols-2 gap-2">
            {visibleShelfKeys.map(key => {
              const cat = SLOT_CATEGORIES.find(c => SLOT_TIERS.some(t => SLOT_CANDIDATES[c][t].includes(key)))!;
              const tier = SLOT_TIERS.find(t => SLOT_CANDIDATES[cat][t].includes(key))!;
              const cantPayGun = goldBalance < GUN_SLOT_PURCHASE_COST;
              return (
                <button key={key} type="button"
                  onClick={() => {
                    if (cantPayGun) { playSfx('ui-deny'); return; }
                    if (spendGold(GUN_SLOT_PURCHASE_COST)) {
                      markWeaponUnlocked(key);
                      playSfx('ui-select');
                      forceGunShelfRerender(t => t + 1);
                    }
                  }}
                  className="ff7r-fade-right flex items-center justify-between gap-2 rounded-none px-3 py-2 text-left text-white transition-[filter] active:brightness-110">
                  {COMMAND_UI_ENABLED && <span className="development-art"><img src={spritePath(weaponIconName(key))} alt="" draggable={false} loading="lazy" /></span>}
                  <span className="min-w-0"><span className="block text-[11px] text-amber-200/75 mb-2">{GUN_CATEGORY_LABEL[cat]} · Tier {tier}</span><span className="block truncate text-[13px] font-semibold">{weaponDisplayName(key)}</span><span className="block text-[12px] leading-relaxed text-white/60 mt-2">{weaponDescription(key, playDevice, padKind)}</span></span>
                  {/* クリエイティブ監査第2回・第2手 B-8: 「資金不足」小文字は消し、価格の色だけで伝える(B-6と同じ規則)。 */}
                  {/* P10: 赤をやめ、払える=琥珀/払えない=沈んだ灰+「あと ◯G」。 */}
                  <span className="development-price shrink-0 text-[10px] font-semibold tabular-nums"><PriceTag cost={GUN_SLOT_PURCHASE_COST} gold={goldBalance}>{COMMAND_UI_ENABLED && <small className="ui-acc-text">開発する</small>}</PriceTag></span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      </div>
    </>
  );
};

// === 強化(永続育成・research/GROWTH.md v4) ==================================
// 購入UIの作法は開発施設の解放リストをそのまま流用(spendGold→ui-select SE→Lv表示/MAX/価格→
// 残高不足はdisabled)。各行に**メーター**(有効段数の±)を足したのがこの画面の差分。
// ★この画面は保存を書き換えるだけで、ゲームの数値には**その場では何も起きない**——効果が乗るのは
//   次の出撃(resetGame)の焼き込みから(「メーター変更は次の出撃から」を機械的に保証する形)。
const PlayerGrowth: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const playerUpgrades = useGameStore(s => s.playerUpgrades);
  const goldBalance = useGameStore(s => s.goldBalance);
  const buyPlayerUpgrade = useGameStore(s => s.buyPlayerUpgrade);
  const setPlayerUpgradeActive = useGameStore(s => s.setPlayerUpgradeActive);
  // 買ったばかりの枡(P10): その1つだけ下から琥珀が積み上がって埋まる。n は同じ枡を続けて買った時に描き直すための通し番号。
  const [justBought, setJustBought] = useState<{ id: string; idx: number; n: number } | null>(null);
  return (
    <>
      <Header title="強化" en="GROWTH" subtitle="次の出撃から反映" note="次の出撃から反映" onBack={onBack} />
      {/* スコア補正の現在値(社長指示2026-08-20「マイナスになるスコアも表示」)。リザルトの
          「強化補正 ×0.xx」と同じ値=有効メーターに応じて growthScoreMult をその場で再計算。 */}
      <div className="px-3 pb-1 flex items-center justify-between text-[11px] tabular-nums">
        {(() => { const m = growthScoreMult(playerUpgrades); return (
          <span className={m < 1 ? 'text-rose-300/90' : 'text-white/40'}>スコア補正 ×{m.toFixed(2)}{m < 1 ? '（強化したぶん、スコアと獲得ゴールドが減る）' : ''}</span>
        ); })()}
        {/* 所持金・開発資金・値段は同じ書体(数字の役割)と同じ琥珀でそろえる。 */}
        <span className="text-white/45">所持 <span className="type-num ui-acc-text">{goldBalance.toLocaleString()}G</span></span>
      </div>
      {/* クリエイティブ監査第2回・第2手 B-6: 「名前/5段ピップ/現在値」の1行構成に凝縮。「+0(+20/段)」
          「0/5段」の説明文は消す(値・段数・価格の計算そのものは一切変えない=表示だけの変更)。 */}
      <div className={`menu-stagger px-3 pb-3 space-y-2 ${COMMAND_UI_ENABLED ? 'command-growth-grid' : ''}`}>
        {PLAYER_UPGRADES.map(def => {
          const cur = playerUpgrades[def.id] ?? { bought: 0, active: 0 };
          const maxed = cur.bought >= PLAYER_UPGRADE_MAX_LEVEL;
          const cost = playerUpgradeCost(cur.bought);
          const cantPay = !maxed && goldBalance < cost;
          // 累計アップ数(社長指示2026-08-20「4%の部分を書き換えで3段で12%とかの表示」)。
          // 基準は有効段数(メーター)=いま実際に効いている量。体力は加算値・他は%。
          const cumLabel = def.id === 'health'
            ? `+${def.perLevel * cur.active}`
            // カウンター受付は秒(2026-10-28)。
            : def.id === 'counter' ? `+${(def.perLevel * cur.active).toFixed(2)}秒`
            : `+${Math.round(def.perLevel * cur.active * 100)}%`;
          return (
            <div key={def.id} className="ff7r-fade-right flex items-center gap-2 rounded-none px-3 py-2 text-white">
              <button type="button" disabled={maxed}
                onClick={() => {
                  if (cantPay) { playSfx('ui-deny'); return; }
                  if (buyPlayerUpgrade(def.id)) {
                    playSfx('ui-select');
                    const after = useGameStore.getState().playerUpgrades[def.id];
                    setJustBought(prev => ({ id: def.id, idx: (after?.active ?? 1) - 1, n: (prev?.n ?? 0) + 1 }));
                  }
                }}
                className="flex min-w-0 flex-1 items-center gap-2 text-left transition-[filter] active:brightness-110">
                <span className="w-[92px] shrink-0 whitespace-nowrap text-[12px] font-semibold">{def.label}</span>
                <span className="flex shrink-0 gap-1" aria-hidden>
                  {Array.from({ length: PLAYER_UPGRADE_MAX_LEVEL }, (_, i) => (
                    <span key={justBought?.id === def.id && justBought.idx === i ? `${i}-${justBought.n}` : i}
                      className={`growth-pip h-3 w-3 ${i < cur.active ? 'ui-acc-bg' : 'ui-dim-line'}${justBought?.id === def.id && justBought.idx === i && i < cur.active ? ' is-new' : ''}`} />
                  ))}
                </span>
                <span className="shrink-0 text-[12px] tabular-nums text-white/70">{cumLabel}</span>
                {/* P10: 値段は琥珀/払えない時は沈んだ灰+「あと ◯G」(赤は使わない)。 */}
                {maxed
                  ? <span className="ml-auto shrink-0 text-[13px] font-bold tabular-nums text-white/45">MAX</span>
                  : <PriceTag cost={cost} gold={goldBalance} className="ml-auto shrink-0 text-[13px] font-bold" />}
              </button>
              {/* −/+ = 有効段数(0〜購入済み段数)の増減。28pxの角無しボタン(監査B-6)。 */}
              {/* 未購入の行も同じ幅を先に空ける(買った瞬間にその行だけ値段が左へずれない=値段の縦の線がそろう)。 */}
              {cur.bought === 0 ? <span className="shrink-0" style={{ width: 60 }} aria-hidden /> : <span className="flex shrink-0 items-center gap-1">
                <button type="button"
                  onClick={() => { if (cur.active <= 0) { playSfx('ui-deny'); return; } setPlayerUpgradeActive(def.id, cur.active - 1); playSfx('ui-move'); }}
                  style={{ width: 28, height: 28 }}
                  className={`flex items-center justify-center rounded-none text-[14px] font-semibold text-white/80 bg-purple-400/5 active:bg-purple-400/10 ${cur.active <= 0 ? 'invisible' : ''}`}>−</button>
                <button type="button"
                  onClick={() => { if (cur.active >= cur.bought) { playSfx('ui-deny'); return; } setPlayerUpgradeActive(def.id, cur.active + 1); playSfx('ui-move'); }}
                  style={{ width: 28, height: 28 }}
                  className={`flex items-center justify-center rounded-none text-[14px] font-semibold text-white/80 bg-purple-400/5 active:bg-purple-400/10 ${cur.active >= cur.bought ? 'invisible' : ''}`}>＋</button>
              </span>}
            </div>
          );
        })}
      </div>
    </>
  );
};

/**
 * 資料室の操作記録の本文。ふつうの項目は段落を並べる(今までどおり)。
 * 技表の書き方(見出し `# 区分` と「技名\tコマンド」の行=格闘)だけ、格闘ゲームのコマンド表の形に組む:
 * 区分の見出しの下に、技名の欄とコマンドの欄を左右に揃えて並べる。
 */
function TutorialArchiveBody({ lines }: { lines: string[] }) {
  if (!isMoveTable(lines)) {
    return (
      <div className="space-y-2 text-[13px] leading-relaxed text-white/85">
        {lines.map((line, i) => <p key={i}>{line}</p>)}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-[auto_1fr] gap-x-4 text-[13px] leading-snug text-white/85">
      {lines.map((line, i) => {
        const part = parseTutorialLine(line);
        if (part.kind === 'heading') {
          return (
            <h5
              key={i}
              className="col-span-2 mt-3 mb-1 border-b pb-0.5 text-[11px] font-semibold tracking-[0.2em] text-purple-200/70 first:mt-0"
              style={{ borderColor: 'rgba(168,85,247,0.3)' }}
            >
              {part.text}
            </h5>
          );
        }
        if (part.kind === 'text') {
          // 凡例の1行(先頭)と、伏せた技の「？？？」。伏せは技名の欄に置き、コマンドの欄は空ける。
          return i === 0
            ? <p key={i} className="col-span-2 mb-1 text-[11px] text-white/50">{part.text}</p>
            : <div key={i} className="contents"><span className="py-[3px] text-white/40">{part.text}</span><span /></div>;
        }
        return (
          <div key={i} className="contents">
            <span className="whitespace-nowrap py-[3px] font-semibold text-white/90">{part.name}</span>
            <span className="py-[3px] text-white/75">
              {part.command}
              {part.note && <span className="ml-2 text-[11px] text-white/45">{part.note}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default MissionSelect;
