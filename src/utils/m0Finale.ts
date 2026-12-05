// 訓練(M0)の終盤: #9 退場&救出のカットシーン と #10 単独の終盤ダンジョン の**進行の判定**(純関数)。
// 仕様の正は TUTORIAL_STAGE.md「★M0 #9・#10 実装仕様(発注書)」(とその「追加の決め」「整合監査(2巡目)の反映」)。
//
// ここには「いつ・どの段階へ進むか」だけを置く(CLAUDE.md 実装精度の規律4「配線ロジックは純関数に切り出してテスト」)。
// 実際に store を書き換える配線は src/utils/m0FinaleTick.ts(store を読む/書く)、描画は pixiScene(読むだけ)。
// 時計はすべて gameTime(ms)。ポップアップ中はゲームループ自体が止まる(isPaused)ので、ここへ渡る経過も進まない。

// ---------------------------------------------------------------------------
// #9 退場&救出(全編 操作不可)
// ---------------------------------------------------------------------------

/** #9 の段階。上から順に進む(戻らない)。 */
export type M0CutsceneStage =
  | 'fade-out'    // 暗転(加減速つきのフェード)
  | 'set'         // 暗転の中で仕切り直し(弾・敵を片付け、4人を置き直す)
  | 'fade-in'     // 明ける
  | 'greg-jump'   // ハンターの溜め→跳び(グレッグへ)。予告の赤は溜めの頭から
  | 'greg-line'   // グレッグ「ぐぁ！お前ら逃げろ！」→ 倒れる
  | 'flare-fly'   // 右画面外からフレアの弾が飛来し、左奥へ着弾・発光
  | 'flare-jump'  // ハンターがフレア目掛けて跳ぶ(引き付けの実演)
  | 'mira'        // ミラ「こっちだよ！」(二人組の絵が右から少しだけ入る)
  | 'glen'        // グレン「おい、走れ！」
  | 'jun'         // ジュン「グレッグさん……！」
  | 'run'         // プレイヤーとジュンが右へ走って見切れる
  | 'fade-out-2'  // 走ったまま暗転
  | 'warp'        // 暗転の中で片付け、終盤ダンジョンの開始位置へ置き直す
  | 'fade-in-2'   // 明ける(ここからは #10)
  | 'done';

/** store に置く #9 の状態(描画が読むのは gregFallAt と duo だけ)。 */
export interface M0CutsceneView {
  stage: M0CutsceneStage;
  /** 今の段階に入った gameTime。 */
  stageAt: number;
  /** グレッグが倒れ始めた gameTime(null=立っている)。描画は立ち絵→倒れの絵を重ねて替える。 */
  gregFallAt: number | null;
  /** 二人組(quest-futari の1枚)。足元の座標で、fromX→toX へ加減速つきに入る。走りの段で右へ抜ける(exitAt)。 */
  duo: { fromX: number; toX: number; y: number; enterAt: number; exitAt: number | null } | null;
  /** 発火した時のカメラ−プレイヤー中心(置き直しの後も同じ構図に戻すため)。 */
  camOffX: number;
  camOffY: number;
  /** 台本のハンターの id。 */
  hunterId: string | null;
}

/** 二人組の絵の足元x(描画も配線も同じ式)。 */
export const m0CsDuoX = (duo: NonNullable<M0CutsceneView['duo']>, gameTime: number): number => {
  const inX = duo.fromX + (duo.toX - duo.fromX) * m0CsDuoEnterK(gameTime - duo.enterAt);
  if (duo.exitAt === null || gameTime < duo.exitAt) return inX;
  const t = gameTime - duo.exitAt;
  // 抜け: 走りと同じ立ち上がりで右へ(先に走り出す)。
  return inX + 0.5 * 0.36 * t * m0CsRunK(t);
};

/** 暗転・明けの長さ(gameTime ms)。描画の幕(GameHUD)は同じ値で加減速つきに動く。 */
export const M0_CS_FADE_MS = 700;
/** 真っ暗のまま置き直す間。 */
export const M0_CS_BLACK_HOLD_MS = 350;
/** 台本の跳びの溜め(gameTime ms)。自律の跳び(PUMPKIN_CROUCH_MS)より短い=場面のテンポ。叩き台。 */
export const M0_CS_CROUCH_MS = 1100;
/** 台詞の段の最短の長さ(会話が流れ切っていても、入った瞬間には次へ進まない)。 */
export const M0_CS_LINE_MIN_MS = 400;
/** 台本のフレアの飛ぶ時間(右の画面外から左奥まで=自分で撃つ時より遠い。飛来が目で追える長さ・叩き台)。 */
export const M0_CS_FLARE_FLIGHT_MS = 650;
/** フレアの着弾から、ハンターが跳ぶ溜めに入るまでの間。 */
export const M0_CS_FLARE_LEAD_MS = 250;
/** 二人組の絵が右の画面外から入り切るまで(加減速つき)。 */
export const M0_CS_DUO_ENTER_MS = 900;
/** 走り出してから暗転を始めるまで。 */
export const M0_CS_RUN_MS = 1300;
/** 走りの立ち上がり(0→最高速)の長さ。 */
export const M0_CS_RUN_RAMP_MS = 380;

/** 台詞(社長確定 2026-11-29・一字一句)。通信の欄(enqueueNpcDialogue と同じ見た目)で出す。 */
export const M0_CS_LINES: Readonly<Partial<Record<M0CutsceneStage, { speaker: string; text: string }>>> = {
  'greg-line': { speaker: 'グレッグ', text: 'ぐぁ！お前ら逃げろ！' },
  mira: { speaker: 'ミラ', text: 'こっちだよ！' },
  glen: { speaker: 'グレン', text: 'おい、走れ！' },
  jun: { speaker: 'ジュン', text: 'グレッグさん……！' },
};

export interface M0CutsceneFacts {
  /** 通信の欄が空になった(表示中の行も待ち行列も無い)。 */
  lineDone: boolean;
  /** 台本の跳びが着地した(溜め・跳びの最中ではない)。 */
  hunterLanded: boolean;
  /** フレアの飛ぶ時間(ms)。 */
  flareFlightMs: number;
}

/**
 * 今の段階に `elapsedMs` 居た時、次の段階(進まないなら同じ段階)。
 * 「段階×時刻→次の段階」の純関数(追加の決め「進行は純関数」)。
 */
export const m0CutsceneNext = (stage: M0CutsceneStage, elapsedMs: number, f: M0CutsceneFacts): M0CutsceneStage => {
  switch (stage) {
    case 'fade-out': return elapsedMs >= M0_CS_FADE_MS ? 'set' : stage;
    case 'set': return elapsedMs >= M0_CS_BLACK_HOLD_MS ? 'fade-in' : stage;
    case 'fade-in': return elapsedMs >= M0_CS_FADE_MS ? 'greg-jump' : stage;
    case 'greg-jump': return elapsedMs > 0 && f.hunterLanded ? 'greg-line' : stage;
    case 'greg-line': return elapsedMs >= M0_CS_LINE_MIN_MS && f.lineDone ? 'flare-fly' : stage;
    case 'flare-fly': return elapsedMs >= f.flareFlightMs + M0_CS_FLARE_LEAD_MS ? 'flare-jump' : stage;
    case 'flare-jump': return elapsedMs > 0 && f.hunterLanded ? 'mira' : stage;
    case 'mira': return elapsedMs >= Math.max(M0_CS_LINE_MIN_MS, M0_CS_DUO_ENTER_MS) && f.lineDone ? 'glen' : stage;
    case 'glen': return elapsedMs >= M0_CS_LINE_MIN_MS && f.lineDone ? 'jun' : stage;
    case 'jun': return elapsedMs >= M0_CS_LINE_MIN_MS && f.lineDone ? 'run' : stage;
    case 'run': return elapsedMs >= M0_CS_RUN_MS ? 'fade-out-2' : stage;
    case 'fade-out-2': return elapsedMs >= M0_CS_FADE_MS ? 'warp' : stage;
    case 'warp': return elapsedMs >= M0_CS_BLACK_HOLD_MS ? 'fade-in-2' : stage;
    case 'fade-in-2': return elapsedMs >= M0_CS_FADE_MS ? 'done' : stage;
    case 'done': return stage;
  }
};

/** 幕(暗転)の向き。null=幕なし。GameHUD はこれだけを購読する(切り替わりの数回だけ再描画)。 */
export const m0CutsceneFade = (stage: M0CutsceneStage): 'out' | 'in' | null => {
  if (stage === 'fade-out' || stage === 'set' || stage === 'fade-out-2' || stage === 'warp') return 'out';
  if (stage === 'fade-in' || stage === 'fade-in-2') return 'in';
  return null;
};

export interface M0CutsceneTriggerGate {
  /** ハンターを出した(教習ビート 'hunter' が出た)。 */
  hunterSpawned: boolean;
  /** #9 を既に始めた。 */
  started: boolean;
  /** ハンターを出した後に、プレイヤーの体力が減った(被弾1回)。 */
  hitSinceHunter: boolean;
  /** ハンターが場に居る(居なくなった=撃破)。 */
  hunterAlive: boolean;
}
/** #9 の発火: ハンター出現後、被弾1回 または ハンター撃破 のどちらか早い方。 */
export const shouldStartM0Cutscene = (g: M0CutsceneTriggerGate): boolean =>
  g.hunterSpawned && !g.started && (g.hitSinceHunter || !g.hunterAlive);

/** 走りの速さの立ち上がり(0..1)。easeInOut で上がって最高速を保つ(慣性MUST)。 */
export const m0CsRunK = (elapsedMs: number): number => {
  const k = Math.max(0, Math.min(1, elapsedMs / M0_CS_RUN_RAMP_MS));
  return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
};

/** 二人組の絵の入り(0..1)。easeOutCubic=勢いよく入って止まる。 */
export const m0CsDuoEnterK = (elapsedMs: number): number => {
  const k = Math.max(0, Math.min(1, elapsedMs / M0_CS_DUO_ENTER_MS));
  return 1 - Math.pow(1 - k, 3);
};

/** グレッグが倒れる重ね合わせ(0..1・立ち絵→倒れの絵)。easeInOut。 */
export const M0_CS_GREG_FALL_MS = 420;
export const m0CsGregFallK = (sinceFallMs: number): number => {
  const k = Math.max(0, Math.min(1, sinceFallMs / M0_CS_GREG_FALL_MS));
  return k * k * (3 - 2 * k);
};

/**
 * 台本の跳びの予告の進み(0..1・1=消え切る=着地)。溜めの頭(startAt)から着地(landAt)までを1本で流す
 * (赤い予告の掟②出る=溜め開始 ③消え切る=当たる)。
 */
export const m0JumpTelegraphProgress = (gameTime: number, startAt: number, landAt: number): number => {
  const span = landAt - startAt;
  if (!(span > 0)) return 1;
  return Math.max(0, Math.min(1, (gameTime - startAt) / span));
};

// ---------------------------------------------------------------------------
// #10 単独の終盤ダンジョン
// ---------------------------------------------------------------------------

/** 開始位置(プレイヤーの中心x)。区域の境(デンジャー=3000)より奥。叩き台。 */
export const M0_DUNGEON_START_X = 3600;
/** 左の透明壁(開始位置の少し左・敵・落とし物にも効く=world の PlayableAreaCtx.m0LeftLimitX)。 */
export const M0_DUNGEON_LEFT_X = 3540;
/** 右の透明壁(プレイヤーにだけ効く・武器箱が出るまで=PlayableAreaCtx.m0DungeonRightX)。 */
export const M0_DUNGEON_RIGHT_X = 4200;
/** 座標端末(区域の境 5000 の手前)。足元の座標。 */
export const M0_TERMINAL_X = 4700;
export const M0_TERMINAL_Y = 0;
/** 端末に触れたとみなす距離(プレイヤーの中心から端末の足元まで)。 */
export const M0_TERMINAL_REACH_PX = 70;
/** 松明(開始位置から3本・間隔150 → 足元 ≈3750/3900/4050 = 右の壁の内側)。 */
export const M0_DUNGEON_TORCH_COUNT = 3;
export const M0_DUNGEON_TORCH_SPACING_PX = 150;
export const M0_DUNGEON_TORCH_Y_OFFSETS: readonly number[] = [-35, 40, -20];
export const m0DungeonTorchLayout = (startX: number, baseY: number): { footX: number; footY: number }[] =>
  Array.from({ length: M0_DUNGEON_TORCH_COUNT }, (_, i) => ({
    footX: startX + (i + 1) * M0_DUNGEON_TORCH_SPACING_PX,
    footY: baseY + M0_DUNGEON_TORCH_Y_OFFSETS[i % M0_DUNGEON_TORCH_Y_OFFSETS.length],
  }));

/** 一巡(30秒)の内訳: 0〜10秒=静 / 10秒=ピーク一括 / 10〜30秒=倒した分を即補充 / 30秒=強制ランクアップ。 */
export const M0_DUNGEON_QUIET_MS = 10000;
export const M0_DUNGEON_CYCLE_MS = 30000;
/** ピークの体数(ランク1の盤面上限=10・叩き台)。 */
export const M0_DUNGEON_PEAK_COUNT = 10;
/** 静の間に場に居させる数(ぽつぽつ)と、1体ずつ出す間。 */
export const M0_DUNGEON_QUIET_COUNT = 2;
export const M0_DUNGEON_QUIET_GAP_MS = 1500;
/** 到達の帯が流れ切ってから `m0-rank` を出すまでの一拍(区域の銘打ちと同じ作法・M0_AREA_CEREMONY_DELAY_MS と同じ長さ)。 */
export const M0_RANK_POPUP_BEAT_MS = 800;
/** 帯がいつまでも流れ切らない時の保険(帯の表示は約4秒)。 */
export const M0_RANK_BAND_MAX_WAIT_MS = 6500;
/** 武器箱をプレイヤーの何px右・何px奥(上)に置くか(縦持ちの右下の武器の欄に隠れない所・帯の内側)。 */
export const M0_BOX_AHEAD_PX = 100;
export const M0_BOX_BACK_PX = 45;
/** 端末の手前に置く群れの数(厚め・バット+スケルトン)。 */
export const M0_SWARM_COUNT = 9;
/** 端末に触れてから任務達成までの間(最後の一文を読ませる)。 */
export const M0_REPORT_HOLD_MS = 2600;
/** 端末に触れた時の一文(画面の文字=帯。主人公は喋らない)。 */
export const M0_REPORT_TEXT = '座標を確認。帰還する。';
/** 帯の表示時間(実時間 ms)。 */
export const M0_REPORT_BAND_MS = 3200;
/** ジュンの無線(通信の欄)。 */
export const M0_DUNGEON_RADIO = { speaker: 'ジュン', text: '……はぐれました。先に出口で待ってます！' } as const;

/** #10 の30秒で見せる M0 専用の強制ランクアップの段(HUD の hudDirector.rank・帯・効果音)。gameStats には書かない。 */
export const M0_FINALE_RANK = 2;

/**
 * リザルト(勝利画面)の「到達ランク」の**表示だけ**に使う値。洞窟(stage-tutorial)の勝利の時だけ、#10 の強制ランクアップ
 * (M0_FINALE_RANK)を下限にする=体験と画面を一致させる。本編の記録(gameStats.maxRankReached・到達譜の記録 pushRunCore・
 * wallMeta の初到達/自己最高・年表・ハイスコア)は生の値のまま=この関数の値を書き込まない。
 */
export const m0ResultDisplayRank = (stageId: string, won: boolean, rawRank: number): number =>
  stageId === 'stage-tutorial' && won ? Math.max(M0_FINALE_RANK, rawRank) : rawRank;

export type M0DungeonPhase =
  | 'radio'       // ジュンの無線が流れ切るまで
  | 'torch'       // 松明を置いた。最初の1本が近づいたら説明、閉じたら計時開始
  | 'cycle'       // 30秒の一巡
  | 'rank-band'   // 到達の帯 → 一拍
  | 'rank-popup'  // m0-rank(閉じたら武器箱)
  | 'box'         // 武器箱を受け取るまで
  | 'sub-popup'   // m0-subweapon(閉じたら群れ)
  | 'run'         // 端末へ
  | 'report'      // 最後の一文 → 間
  | 'done';

export interface M0DungeonState {
  phase: M0DungeonPhase;
  /** 今の段階に入った gameTime。 */
  phaseAt: number;
  radioQueued: boolean;
  torchPopupShown: boolean;
  /** 一巡の経過(ms)。ポップアップ中は進まない(ループが止まる+ popupOpen の時は足さない)。 */
  cycleMs: number;
  peakFired: boolean;
  /** 静の間に最後に1体出した時の cycleMs。 */
  lastQuietSpawnMs: number;
  /** 到達の帯が流れ切ったのを最初に見た gameTime。 */
  bandClearAt: number | null;
}

export const m0DungeonInitial = (gameTime: number): M0DungeonState => ({
  phase: 'radio', phaseAt: gameTime, radioQueued: false, torchPopupShown: false,
  cycleMs: 0, peakFired: false, lastQuietSpawnMs: -Infinity, bandClearAt: null,
});

export interface M0DungeonInput {
  gameTime: number;
  dtMs: number;
  popupOpen: boolean;
  /** 通信の欄が空。 */
  lineDone: boolean;
  /** 最初の松明が近づいた(または松明がもう無い)。 */
  torchNear: boolean;
  /** 場に居る敵の数。 */
  aliveEnemies: number;
  /** フレアガンを受け取った。 */
  hasFlare: boolean;
  /** 銘打ち(到達の帯)の待ち行列が空。 */
  wallIdle: boolean;
  playerX: number;
  playerY: number;
}

export type M0DungeonAction =
  | { kind: 'radio' }
  | { kind: 'place-torches' }   // 松明を並べる+弾薬ドロップの解禁(m0Unlocked.ammo)
  | { kind: 'torch-popup' }
  | { kind: 'spawn'; count: number }  // 右の画面外から(バット+スケルトン)
  | { kind: 'peak'; count: number }   // ピークの一括湧き(+HUD の戦況をピークに)
  | { kind: 'rank-up' }         // 表示ランク2・到達の帯・効果音(年表・wallMeta・gameStats は書かない)
  | { kind: 'rank-popup' }
  | { kind: 'place-box' }       // 武器箱(フレアガン固定)・右の壁を外す・補充を止める
  | { kind: 'sub-popup' }
  | { kind: 'swarm' }           // 端末の手前の進路上に群れ
  | { kind: 'report' }          // 帯「座標を確認。帰還する。」
  | { kind: 'win' };            // 既存の victory の経路(gameWon)

const enter = (s: M0DungeonState, phase: M0DungeonPhase, at: number): M0DungeonState => ({ ...s, phase, phaseAt: at });

/** #10 の1歩(段階×入力→次の状態と、やること)。 */
export const m0DungeonStep = (s: M0DungeonState, i: M0DungeonInput): { state: M0DungeonState; actions: M0DungeonAction[] } => {
  const actions: M0DungeonAction[] = [];
  let st = s;
  const refill = () => {
    if (i.aliveEnemies < M0_DUNGEON_PEAK_COUNT) actions.push({ kind: 'spawn', count: M0_DUNGEON_PEAK_COUNT - i.aliveEnemies });
  };
  switch (s.phase) {
    case 'radio':
      if (!s.radioQueued) { actions.push({ kind: 'radio' }); st = { ...st, radioQueued: true }; }
      else if (i.lineDone) { actions.push({ kind: 'place-torches' }); st = enter(st, 'torch', i.gameTime); }
      break;
    case 'torch':
      if (!s.torchPopupShown) {
        if (i.torchNear && !i.popupOpen) { actions.push({ kind: 'torch-popup' }); st = { ...st, torchPopupShown: true }; }
      } else if (!i.popupOpen) {
        // 30秒の計時は松明の説明を閉じてから(整合監査2巡目)。
        st = { ...enter(st, 'cycle', i.gameTime), cycleMs: 0, lastQuietSpawnMs: -Infinity };
      }
      break;
    case 'cycle': {
      const cycleMs = s.cycleMs + (i.popupOpen ? 0 : i.dtMs);
      st = { ...st, cycleMs };
      if (cycleMs < M0_DUNGEON_QUIET_MS) {
        if (i.aliveEnemies < M0_DUNGEON_QUIET_COUNT && cycleMs - s.lastQuietSpawnMs >= M0_DUNGEON_QUIET_GAP_MS) {
          actions.push({ kind: 'spawn', count: 1 });
          st = { ...st, lastQuietSpawnMs: cycleMs };
        }
      } else if (!s.peakFired) {
        actions.push({ kind: 'peak', count: Math.max(0, M0_DUNGEON_PEAK_COUNT - i.aliveEnemies) });
        st = { ...st, peakFired: true };
      } else {
        refill();
      }
      if (cycleMs >= M0_DUNGEON_CYCLE_MS) {
        actions.push({ kind: 'rank-up' });
        st = { ...enter(st, 'rank-band', i.gameTime), bandClearAt: null };
      }
      break;
    }
    case 'rank-band': {
      refill(); // ランクの説明を閉じるまではピークを保つ
      // 帯が流れ切ってから一拍(説明の裏で帯が流れ切る事故=v0.25.2297 を避ける)。
      const clearAt = s.bandClearAt ?? (i.wallIdle && i.gameTime > s.phaseAt ? i.gameTime : null);
      st = { ...st, bandClearAt: clearAt };
      const beatDone = clearAt !== null && i.gameTime - clearAt >= M0_RANK_POPUP_BEAT_MS;
      if ((beatDone || i.gameTime - s.phaseAt >= M0_RANK_BAND_MAX_WAIT_MS) && !i.popupOpen) {
        actions.push({ kind: 'rank-popup' });
        st = enter(st, 'rank-popup', i.gameTime);
      }
      break;
    }
    case 'rank-popup':
      if (!i.popupOpen) { actions.push({ kind: 'place-box' }); st = enter(st, 'box', i.gameTime); }
      break;
    case 'box':
      if (i.hasFlare && !i.popupOpen) { actions.push({ kind: 'sub-popup' }); st = enter(st, 'sub-popup', i.gameTime); }
      break;
    case 'sub-popup':
      if (!i.popupOpen) { actions.push({ kind: 'swarm' }); st = enter(st, 'run', i.gameTime); }
      break;
    case 'run':
      if (Math.hypot(i.playerX - M0_TERMINAL_X, i.playerY - M0_TERMINAL_Y) <= M0_TERMINAL_REACH_PX) {
        actions.push({ kind: 'report' });
        st = enter(st, 'report', i.gameTime);
      }
      break;
    case 'report':
      if (i.gameTime - s.phaseAt >= M0_REPORT_HOLD_MS) { actions.push({ kind: 'win' }); st = enter(st, 'done', i.gameTime); }
      break;
    case 'done':
      break;
  }
  return { state: st, actions };
};

/** 右の壁(プレイヤーだけ)が要る段階か=武器箱が出るまで。 */
export const m0DungeonRightWallUp = (phase: M0DungeonPhase): boolean =>
  phase === 'radio' || phase === 'torch' || phase === 'cycle' || phase === 'rank-band' || phase === 'rank-popup';

/** 湧かせる型(バット+スケルトンだけ・交互に混ぜる)。 */
export const m0DungeonEnemyType = (n: number): 'bat' | 'skeleton' => (n % 3 === 2 ? 'skeleton' : 'bat');

/**
 * 右からだけ湧かせる点(敵の体の中心)。画面の右端より外、縦は可動域の内側に散らす。
 * viewRight=今の画面の右端(world)。rand は 0..1。
 */
export const M0_DUNGEON_SPAWN_MARGIN_PX = 70;
export const m0DungeonSpawnPoint = (viewRight: number, playerX: number, k: number, rand: () => number): { x: number; y: number } => ({
  x: Math.max(viewRight + M0_DUNGEON_SPAWN_MARGIN_PX, playerX + 320) + k * 46 + rand() * 30,
  y: -80 + rand() * 160,
});

/** 端末の手前の進路上の群れの並び(体の中心)。端末より手前、右の壁があった所より奥。 */
export const m0SwarmLayout = (count: number): { x: number; y: number }[] =>
  Array.from({ length: count }, (_, i) => ({
    x: M0_TERMINAL_X - 300 + (i % 3) * 70 + Math.floor(i / 3) * 18,
    y: -75 + Math.floor(i / 3) * 75 + ((i % 3) - 1) * 10,
  }));
