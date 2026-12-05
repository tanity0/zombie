import React, { useCallback, useEffect, useRef, useState } from 'react';
import { playSfx } from '../audio/audioManager';
import {
  useGameStore,
  isInputLocked,
  isWorldFrozen,
  isAttackLocked, // v0.25.2589: 死亡モーション/アテンション/帰還サークル内の攻撃禁止(共通ゲート)
  KATANA_FLICK_WINDOW_MS,
  KATANA_FLICK_MIN_DIST,
  KATANA_FLICK_MIN_SPEED, // KILL処刑演出中の通常近接SE抑止(FB5/FB7)
  isBrawlerMode, // ★サブウェポン「格闘」(research/BRAWLER.md)
  hasSkill,
} from '../store/gameStore';
import {
  RHYTHM_FLICK_FIRE_DIST,
  RHYTHM_FLICK_FIRE_SPEED,
  RHYTHM_FLICK_FIRE_WINDOW_MS
} from '../config/shijin';
import { isRetaliationWindowOpen } from '../utils/hitRetaliation'; // ★被弾反撃(research/HIT_RETALIATION.md)
import { detectFlickFromSamples } from '../utils/brawler'; // フリック判定(格闘と共有)
import { detectStickReversalFromSamples, STEP_REVERSAL_LEG_MAX_MS } from '../utils/brawlerStepInput'; // ★格闘のステップ(research/BRAWLER.md §12-3b)
import { skaterPressResult, shouldMountSkaterTouch } from '../utils/brawlerSkaterMount'; // ★スケボー=2回目を押したまま動かすと乗る(全員)
import { gunTechPressDown, gunTechReleaseHandled, gunTechClear } from '../utils/gunTechRun'; // ★武器の技(research/WEAPON_TECHNIQUES.md)

// Floating thumb-stick. The user can place a finger anywhere inside the
// activation zone (the left half of the screen, below the HUD), and the
// stick base appears under their finger. Dragging produces a normalized
// 2D direction that is fed into the game store as a swipe direction.
const STICK_RADIUS = 56; // px — visible base radius
const NUB_RADIUS = 28;
const DEAD_ZONE = 0.18; // ignore tiny movements
// スケボー(新仕様)ダブルタップ判定: 直前が「短く小移動のタップ」で、離しからこの時間内に再タップ=ダブルタップ=乗車。
// 1タップ目の離し→2タップ目の押下 までの許容間隔(300ms)は utils/brawlerSkaterMount の SKATER_MOUNT_DOUBLETAP_MS(skaterPressResult が使う)。
const SKATER_TAP_MAX_MS = 220;     // 「タップ」とみなす最大接触時間
const SKATER_TAP_MAX_DRAG = 24;    // 「タップ」とみなす最大ドラッグ量(px)
// 指の軌跡を残す長さ。フリックは直近 KATANA_FLICK_WINDOW_MS しか見ない(古い点を残しても結果は同じ)。格闘のステップ(切り返し)は
// 2本の振りぶん(各 STEP_REVERSAL_LEG_MAX_MS)を見るので、その長さまで残す。
const FLICK_SAMPLE_KEEP_MS = Math.max(KATANA_FLICK_WINDOW_MS * 2, STEP_REVERSAL_LEG_MAX_MS * 2 + 40);

const VirtualJoystick: React.FC = () => {
  const zoneRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const originRef = useRef<{ x: number; y: number } | null>(null);
  // 刀フリック判定用の直近ポインタ軌跡(古いサンプルは捨てる)。
  const flickSamplesRef = useRef<{ x: number; y: number; t: number }[]>([]);
  // 指が触れ始めた時刻(performance.now)。リズムのフリックは接触区間でジャスト判定するのに使う。
  const pointerDownTimeRef = useRef<number>(0);
  // フリックは「スワイプした瞬間に即発火」する(スマホ音ゲー方式)。リズムの四神技も刀の一閃ダッシュも共通。
  // 1接触で一度だけ発火。
  const flickFiredRef = useRef<boolean>(false);

  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  // ★ノブの位置(指の移動ぶん)は React の state にしない(コード監査2026-10-23 UI B-8・社長承認「画面全体の不要な再描画をやめる」)。
  // 指を置いている間ずっと pointermove ごとに再描画していた。値は ref に持ち、ノブの div の left/top を直接書く
  // (描画時も同じ ref を読む=見え方は1pxも変わらない)。台座を置く/離すの2回だけ state(origin)で再描画する。
  const deltaRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const nubRef = useRef<HTMLDivElement>(null);
  const applyDelta = useCallback((d: { x: number; y: number }) => {
    deltaRef.current = d;
    const o = originRef.current;
    const el = nubRef.current;
    if (o && el) {
      el.style.left = `${o.x + d.x - NUB_RADIUS}px`;
      el.style.top = `${o.y + d.y - NUB_RADIUS}px`;
    }
  }, []);

  const setSwipeDirection = useGameStore(state => state.setSwipeDirection);
  const setTouchActive = useGameStore(state => state.setTouchActive);
  const setLastDirection = useGameStore(state => state.setLastDirection);
  const beginMeleeSwing = useGameStore(state => state.beginMeleeSwing);
  const triggerKatanaDash = useGameStore(state => state.triggerKatanaDash);
  const triggerWireAnchor = useGameStore(state => state.triggerWireAnchor);
  const tryHitRetaliation = useGameStore(state => state.tryHitRetaliation);
  const rhythmInput = useGameStore(state => state.rhythmInput);
  const mountSkater = useGameStore(state => state.mountSkater);
  const dismountSkater = useGameStore(state => state.dismountSkater);
  // スケボー(新仕様): ダブルタップで乗車。直前タップの離し時刻/それがタップ(短く小移動)だったか、最大ドラッグ量。
  const lastUpAtRef = useRef(0);
  const lastWasTapRef = useRef(false);
  const maxDragRef = useRef(0);
  // ★スケボー(社長指示2026-11-28 格闘中 → 2026-12-04 全員「移動開始してから乗る」): 2度押しの2回目を押した瞬間には乗らず
  // 「構え」だけ立てる。押したまま動かしたら乗る(utils/brawlerSkaterMount)=鞭などの連打で毎回乗ってしまわない。指が止まっていても判定できるよう、構えている間だけ短い間隔で見に行く(離す・乗るで止める)。
  const skaterArmedRef = useRef(false);
  const skaterArmTimerRef = useRef<number | null>(null);
  const disarmSkater = useCallback(() => {
    skaterArmedRef.current = false;
    if (skaterArmTimerRef.current !== null) { window.clearInterval(skaterArmTimerRef.current); skaterArmTimerRef.current = null; }
  }, []);
  const tryMountSkater = useCallback(() => {
    if (!skaterArmedRef.current) return;
    const o = originRef.current;
    if (!o || pointerIdRef.current === null) { disarmSkater(); return; }
    if (isInputLocked()) return;
    const gs = useGameStore.getState();
    if (isRetaliationWindowOpen(gs.hitRetaliation, Date.now())) return; // 反撃の窓の間は乗らない(押下の時と同じ・検収監査 A-1)
    if (!shouldMountSkaterTouch(flickSamplesRef.current, o, pointerDownTimeRef.current, performance.now())) return;
    disarmSkater();
    mountSkater();
    gs.brawlerGougeClear(); // 乗った押下は抉り打ちの溜めにしない
  }, [disarmSkater, mountSkater]);

  // 指離し直前の短い窓だけを見るフリック判定。通常のジョイスティック
  // ドラッグは低速・小移動なのでしきい値に届かず、一閃は暴発しない。
  // 判定の式は utils/brawler.ts へ移して共有(格闘のフリックも同じ1本・research/BRAWLER.md §8-4)。式・しきい値は不変。
  // dt = フリックの所要時間(振り始め→振り終わり)。リズム判定の遅延補正に使う。
  const detectFlick = useCallback((): { x: number; y: number; dt: number } | null =>
    detectFlickFromSamples(flickSamplesRef.current, KATANA_FLICK_WINDOW_MS, KATANA_FLICK_MIN_DIST, KATANA_FLICK_MIN_SPEED), []);

  // リズム中: スワイプが閾値を超えた「その瞬間」にフリックを即確定する(離す瞬間に依存しない)。
  // 1接触につき一度だけ。方向は発火時の直近軌跡ベクトルで固定(=取り違えにくい)。
  const tryFireRhythmFlick = useCallback(() => {
    if (flickFiredRef.current) return;
    // 判定の式は他のフリックと同じ1本(utils/brawler の detectFlickFromSamples)。しきい値だけリズム用(式は従来と同じ)。
    const f = detectFlickFromSamples(flickSamplesRef.current, RHYTHM_FLICK_FIRE_WINDOW_MS, RHYTHM_FLICK_FIRE_DIST, RHYTHM_FLICK_FIRE_SPEED);
    if (!f) return;
    flickFiredRef.current = true;
    // 発火の瞬間で判定(contactMs は渡さない=その時刻でジャスト判定)。攻撃実行は useGameLoop 側。
    rhythmInput('flick', { x: f.x, y: f.y });
  }, [rhythmInput]);

  // 刀の一閃ダッシュは「指を離した瞬間」にフリックか判定して発火する(即発火ではない)。
  // 1接触一度だけ。実際にダッシュした(triggerKatanaDash=true)時だけ消費する。
  const tryFireKatanaDash = useCallback(() => {
    if (flickFiredRef.current) return;
    const flick = detectFlick();
    if (!flick) return;
    if (triggerKatanaDash(flick.x, flick.y)) {
      flickFiredRef.current = true;
      playSfx('katana-dash');
    }
  }, [detectFlick, triggerKatanaDash]);

  // ワイヤーアンカー: 指を離した瞬間にフリックか判定して、フリック方向にワイヤーを刺す(即発火しない)。
  // 装備していない/CD中等なら triggerWireAnchor が false を返すので無害。
  const tryFireWireAnchor = useCallback(() => {
    if (flickFiredRef.current) return;
    const flick = detectFlick();
    if (!flick) return;
    if (triggerWireAnchor(flick.x, flick.y)) {
      flickFiredRef.current = true;
      // 打ち込み音SEは store の anchorPlantFxAt 経由(useGameLoop)で鳴るのでここでは鳴らさない。
    }
  }, [detectFlick, triggerWireAnchor]);

  // 被弾反撃: 指離しのフリックを反撃として試す。成立したら true(1接触で一度だけ)。窓が開いていなければ何もしない(従来経路に影響しない)。
  const tryFireRetaliation = useCallback((): boolean => {
    if (flickFiredRef.current) return false;
    if (!isRetaliationWindowOpen(useGameStore.getState().hitRetaliation, Date.now())) return false;
    const flick = detectFlick();
    if (!flick) return false;
    if (!tryHitRetaliation(flick.x, flick.y)) return false;
    flickFiredRef.current = true;
    return true;
  }, [detectFlick, tryHitRetaliation]);

  // ★当たった直後のフリックの追加攻撃(刀の燕返し=research/KATANA_TSUBAME.md。鞭のフリックの技は廃止=research/WHIP_FOLLOWUP.md §7)。
  // 受付(当たってから300ms)の間だけ、ほかのフリック(被弾反撃・一閃・ワイヤー)より先に試す。受付の外・向きが外れたら何もせず従来の経路へ。
  const tryFireFlickFollowup = useCallback((): boolean => {
    if (flickFiredRef.current) return false;
    if (!useGameStore.getState().flickFollowupOpen()) return false;
    const flick = detectFlick();
    if (!flick) return false;
    if (!useGameStore.getState().tryFlickFollowup(flick.x, flick.y)) return false;
    flickFiredRef.current = true;
    return true;
  }, [detectFlick]);

  const release = useCallback((fireCounter = true) => {
    // The core gameplay hook: lifting the finger fires the counter window.
    // The store enforces the cooldown so spam-tapping doesn't help.
    const pointerId = pointerIdRef.current;
    disarmSkater();
    // 会話/登場演出(ゲーム内時間停止)＋一時停止(レベルアップ/ショップ/クエスト等のメニュー)中は
    // 指離しの攻撃入力を一切受け付けない(メニューを閉じた瞬間にカウンター/PHILL/一閃が暴発しないように)。
    // v0.25.2589(社長報告「死にモーション中に攻撃できちゃう/アテンション中も/ゴール内から一方的に攻撃」):
    // 判定を共通ゲート isAttackLocked() へ置換。旧は時間停止と一時停止しか見ていないため、
    // **死亡モーション中(health<=0)・アテンション演出中・帰還サークル内**では指離しの近接/カウンター/
    // 一閃/PHILL/ホーミングが全部通っていた(押下は isInputLocked で弾かれても、押しっぱなしからの
    // 指離しは素通りする=死ぬ瞬間に握っていると必ず暴発する)。
    const returnPromptOpened = pointerId !== null && fireCounter
      ? useGameStore.getState().requestStoryReturnPrompt()
      : false;
    if (pointerId !== null && fireCounter && !returnPromptOpened && !isAttackLocked()) {
      // 四神舞リズムモード中は、タップ/フリックをリズム入力へ振り分ける(カウンター/一閃は出さない)。
      // 攻撃の実行と効果音は useGameLoop 側(pending 消化)が担当する。
      if (useGameStore.getState().rhythm.active) {
        // フリックは move 中に即発火済み(スマホ音ゲー方式)。発火していなければ=タップ。
        if (!flickFiredRef.current) rhythmInput('tap');
      } else if (tryFireFlickFollowup()) {
        // ★当たった直後の追加攻撃(鞭/燕返し)が出た指離しでは、ほかの攻撃・発射を出さない(受付の間だけの優先)。
      } else if (tryFireRetaliation()) {
        // ★被弾反撃(research/HIT_RETALIATION.md §3): 窓の間の「フリックして指を離す」を**最初に**反撃として判定する。
        // 成立したら、この指離しでは一閃・ワイヤー・近接(カウンター)・各種の発射を出さない(反撃が出た=攻めに転じた)。
        // 不成立(向きが外れた/相手が条件外/フリックでない/窓が無い)なら何も起きず、下の従来どおりの経路へ落ちる。
      } else if (isBrawlerMode(useGameStore.getState().player)) {
        // ★格闘(research/BRAWLER.md §2-1・§3-1): フリックが成立した指離しでは通常攻撃を出さない(技だけ出す)。
        // 刀と同じく銃・他のサブは使えないので、PHILL・シグナル・レールガン・錬金砲・ホーミング・一閃・ワイヤーは通さない。
        // ★ステップ(§12-3b): 一方へ振ってすぐ反対へ切り返して離した=ステップ(向き=切り返した先)。フリックより先に判定し、
        // 成立した指離しでは通常攻撃も技も出さない(切り返しの2本目の振りはフリックの形をしているため)。
        const rev = flickFiredRef.current ? null : detectStickReversalFromSamples(flickSamplesRef.current, performance.now());
        const flick = flickFiredRef.current || rev ? null : detectFlick();
        if (rev) { flickFiredRef.current = true; useGameStore.getState().brawlerStep(rev.x, rev.y); }
        else if (flick) { flickFiredRef.current = true; useGameStore.getState().brawlerTech(flick.x, flick.y); }
        // ★抉り打ち(research/BRAWLER.md §37): 0.5秒溜めた指離しは抉り打ち(溜めの途中で被弾した押下は何も出さない)。それ以外は今までどおり通常攻撃。
        else if (useGameStore.getState().brawlerGougeRelease() === 'normal') beginMeleeSwing();
      } else if (gunTechReleaseHandled()) {
        // ★武器の技(research/WEAPON_TECHNIQUES.md §1・§1b): 動かず0.5秒押して離した=構えている銃の技が出た(または溜めが消えて何も出さない)。
        // この指離しでは PHILL・シグナル・レールガン・錬金砲・ホーミング・一閃・ワイヤー・近接の振りを出さない。
        // カウンターの窓が開いていた時だけ、振りを見た目なしで出す(カウンターの効果は全部乗る=§5 #5 訂正)。
      } else {
        // PHILL銃(研究所): 立ち止まってタップ(=移動せず指を離す)で狙いサークル方向へ1発。
        // 移動中(ドラッグ)に離した時は store 側の isMoving ガードで発砲しない。撃てたら発砲SE。
        const gs = useGameStore.getState();
        const gun = gs.player.weapons.find(w => w.id === gs.player.activeWeaponId);
        if (gun?.key === 'phill-revolver') {
          const before = gun.magazine ?? 0;
          gs.firePhillShot();
          const after = useGameStore.getState().player.weapons.find(w => w.id === gs.player.activeWeaponId)?.magazine ?? 0;
          if (after < before) playSfx('handgun-fire');
        }
        // UNIQUE_WEAPONS.md §16-2/§16-3b(バッチD): シグナルランチャーも同じ「指を離した瞬間」の形
        // (PHILLと同じ手動専用・store側で未装備/CD中は無害に抜ける)。SEはstore側(fireSignalLauncher)で鳴らす。
        gs.fireSignalLauncher();
        // UNIQUE_WEAPONS.md §17-10(#U16裁定): レールガンは「オート+手動」の併存なのでPHILLのような
        // 単体ifゲートに入れず、シグナルと同じ形(常に呼ぶ・未装備/CD中はstore側で無害に抜ける)にする。
        // SEはstore側(fireRailgunShot)で鳴らす。
        gs.fireRailgunShot();
        // UNIQUE_WEAPONS.md §16-2(バッチD・錬金砲): 石を付けた敵を全部まとめて起爆(未装備/石0は無害)。
        gs.detonateAlchemyStones();
        // ホーミング弾: 指を離した時にロック済み敵へ一斉発射(装備/CDチェックはstore側=未装備は無害)。
        const hadHomingLocks = useGameStore.getState().homingLocks.length > 0;
        gs.fireHoming();
        if (hadHomingLocks) playSfx('homing-fire');
        // 刀の一閃ダッシュは「指を離した瞬間」にフリックか判定して発火(即発火しない)。
        // 非刀装備なら triggerKatanaDash が false を返すので無害(=何も起きない)。
        tryFireKatanaDash();
        // ワイヤーアンカーも同様にフリックで発動(フリック方向に刺す)。未装備なら無害。
        tryFireWireAnchor();
        // ★近接の前隙(社長裁定2026-08-24・SAME_ARENA.md §7): 「指を離した瞬間」に開くのは
        // **カウンター窓とCDと絵**だけで、**当たり判定は MELEE_WINDUP_MS(200ms)後**に
        // useGameLoop が解決する(近接SE・キル音もそちらへ移した=判定と同時に鳴らすため)。
        // 守りは即応・攻めは約束。刀ダッシュ/ワイヤーのフリックは上のとおり従来どおり即発火。
        beginMeleeSwing();
      }
    }
    // スケボー(新仕様): この接触が「タップ」(短く小移動)だったかを記録し、次回押下のダブルタップ判定に使う。
    // また、乗車中に指を離したら降車(=1秒以上乗っていれば進行方向へスケボーを投げてバッシュ)。dismountSkater は
    // 未装備/非乗車なら無害。カウンター(上の triggerCounter)は従来どおり出るので、両立する。
    if (pointerId !== null && !returnPromptOpened) {
      // タップ記録(ダブルタップ判定用)は「本物の指離し」の時だけ更新する。強制/中断リリース(fireCounter=false)
      // で更新すると、多点タッチで先発ポインタが強制解放された際に偽のタップが記録されダブルタップが誤爆する。
      if (fireCounter) {
        const now = performance.now();
        // 被弾反撃の窓の間の短いタッチは「触れ直してはじく」ための操作なので、スケボーのダブルタップ乗車に数えない(乗車の誤爆を防ぐ)。
        const inRetaliationWindow = isRetaliationWindowOpen(useGameStore.getState().hitRetaliation, Date.now());
        lastWasTapRef.current =
          !inRetaliationWindow &&
          now - pointerDownTimeRef.current < SKATER_TAP_MAX_MS &&
          maxDragRef.current < SKATER_TAP_MAX_DRAG;
        lastUpAtRef.current = now;
      }
      dismountSkater();
    }
    flickSamplesRef.current = [];
    // ★抉り打ち: 離した(撃たずに離した・別の入力に食われた離しも)=溜めを消す(出した時は上で消えている=何もしない)。
    if (pointerId !== null) useGameStore.getState().brawlerGougeClear();
    if (pointerId !== null) gunTechClear(); // ★武器の技: 離した=溜めを消す(出した時はもう消えている)
    if (pointerId !== null && zoneRef.current?.hasPointerCapture(pointerId)) {
      zoneRef.current.releasePointerCapture(pointerId);
    }
    pointerIdRef.current = null;
    originRef.current = null;
    setOrigin(null);
    deltaRef.current = { x: 0, y: 0 };
    setTouchActive(false);
    setSwipeDirection(null);
  }, [setSwipeDirection, setTouchActive, beginMeleeSwing, rhythmInput, tryFireKatanaDash, tryFireWireAnchor, tryFireRetaliation, tryFireFlickFollowup, dismountSkater, detectFlick, disarmSkater]);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    // 操作不可(ヘリ登場/セリフ/一時停止/死亡)中は移動・向き・攻撃を一切受け付けない(社長指示)。
    if (isInputLocked()) return;
    if (pointerIdRef.current !== null) release(false);
    pointerIdRef.current = e.pointerId;
    // 錬金術の溜めの間は、触れた瞬間をリズムの判定にも使う(タイミングは触れた時刻で見る・research/ALCHEMY_RHYTHM.md)。
    // 判定するだけで接触は食べない=指離しの近接・スケボーの2度押しは今までどおり(社長指示2026-11-20「ちゃんと近接も発動できるように」)。
    if (!useGameStore.getState().rhythm.active) useGameStore.getState().alchemyRhythmTap();
    setTouchActive(true);
    const nowT = performance.now();
    // スケボー: 直前が短い小移動タップで、離しから SKATER_MOUNT_DOUBLETAP_MS 以内の再タップ=ダブルタップ=構える。
    // 2発目を押したまま動かしたら乗る(下の構え)。release で降車(+条件で投擲)。
    // ★被弾反撃の窓の中の触れ直しは乗車に数えない(カウンターを外す短いタップ→被弾→はじくために触れ直す、で乗車して
    // 反撃が不発になる穴・検収監査 A-1)。
    // ★押した瞬間には乗らない(連打が乗車に食われる・社長指示2026-12-04=格闘かどうかに関係なく全員)。2回目を押したまま動かしたら乗る。
    const pNow = useGameStore.getState().player;
    const skaterPress = skaterPressResult({
      lastWasTap: lastWasTapRef.current, sinceLastUpMs: nowT - lastUpAtRef.current,
      retaliationOpen: isRetaliationWindowOpen(useGameStore.getState().hitRetaliation, Date.now()),
      canRide: hasSkill(pNow, 'skater') && !pNow.skaterRiding,
    });
    pointerDownTimeRef.current = nowT;
    maxDragRef.current = 0;
    flickFiredRef.current = false;
    const o = { x: e.clientX, y: e.clientY };
    originRef.current = o;
    flickSamplesRef.current = [{ x: e.clientX, y: e.clientY, t: nowT }];
    // ★抉り打ち(research/BRAWLER.md §37): 指を置いた瞬間に溜めを始める(格闘で、溜められる体の時だけ・store が判断)。押した時の攻撃は今までどおり何も出さない。
    if (isBrawlerMode(useGameStore.getState().player)) useGameStore.getState().brawlerGougePress();
    else gunTechPressDown(null); // ★武器の技(research/WEAPON_TECHNIQUES.md §1): 構えている銃の技の溜めを始める(出せる時だけ・store を読んで判断)
    setOrigin(o);
    applyDelta({ x: 0, y: 0 });
    zoneRef.current?.setPointerCapture(e.pointerId);
    if (skaterPress === 'arm') {
      skaterArmedRef.current = true;
      skaterArmTimerRef.current = window.setInterval(tryMountSkater, 30);
    }
  }, [release, setTouchActive, applyDelta, tryMountSkater]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (pointerIdRef.current !== e.pointerId) return;
      // ドラッグ中に操作不可へ移行したら向き/移動の更新を止める(セリフ/ヘリ/死亡中に向きが変わらないように)。
      if (isInputLocked()) { setSwipeDirection(null); return; }
      const o = originRef.current;
      if (!o) return;

      // フリック判定用に直近の軌跡だけ残す。
      const tNow = performance.now();
      const samples = flickSamplesRef.current;
      samples.push({ x: e.clientX, y: e.clientY, t: tNow });
      while (samples.length > 0 && samples[0].t < tNow - FLICK_SAMPLE_KEEP_MS) {
        samples.shift();
      }

      // リズム中(四神技)はスワイプ即発火(スマホ音ゲー方式)のまま。
      // 刀の一閃ダッシュは「指を離した瞬間」にフリックか判定する(= release 側で実行。即発火しない)。
      if (useGameStore.getState().rhythm.active) tryFireRhythmFlick();
      tryMountSkater(); // ★2度押しの後: 押したまま動かしたら乗る(構えていなければ何もしない)

      const rawX = e.clientX - o.x;
      const rawY = e.clientY - o.y;
      const dist = Math.hypot(rawX, rawY);
      if (dist > maxDragRef.current) maxDragRef.current = dist; // ダブルタップ判定用: この接触の最大ドラッグ量
      const max = STICK_RADIUS;
      const clamped = Math.min(dist, max);
      const nx = dist > 0 ? rawX / dist : 0;
      const ny = dist > 0 ? rawY / dist : 0;

      applyDelta({ x: nx * clamped, y: ny * clamped });

      const norm = clamped / max;
      if (norm < DEAD_ZONE) {
        // デッドゾーン未満では強度を更新しない(直前値を保持 → 離してもアンカー/
        // レティクル/歩行強度が固定される)。方向のみ null にして停止。
        setSwipeDirection(null);
        return;
      }

      // デッドゾーンを0、外周を1に正規化した傾き強度。
      const strength = Math.max(0, Math.min(1, (norm - DEAD_ZONE) / (1 - DEAD_ZONE)));
      const dir = { x: nx, y: ny };
      setSwipeDirection(dir, strength);
      // 世界が止まっている間(ボス撃破のアテンション等)は向きを書き換えない(社長報告2026-09-13・gameStore.isWorldFrozen)。
      if (!isWorldFrozen()) setLastDirection(dir);
    },
    [setSwipeDirection, setLastDirection, tryFireRhythmFlick, applyDelta, tryMountSkater]
  );

  const handlePointerEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (pointerIdRef.current !== e.pointerId) return;
      release(e.type === 'pointerup');
    },
    [release]
  );

  useEffect(() => {
    const handleGlobalPointerEnd = (e: PointerEvent) => {
      if (pointerIdRef.current !== e.pointerId) return;
      release(e.type === 'pointerup');
    };
    const clearWithoutCounter = () => release(false);
    window.addEventListener('pointerup', handleGlobalPointerEnd);
    window.addEventListener('pointercancel', handleGlobalPointerEnd);
    window.addEventListener('blur', clearWithoutCounter);
    window.addEventListener('pagehide', clearWithoutCounter);
    return () => {
      window.removeEventListener('pointerup', handleGlobalPointerEnd);
      window.removeEventListener('pointercancel', handleGlobalPointerEnd);
      window.removeEventListener('blur', clearWithoutCounter);
      window.removeEventListener('pagehide', clearWithoutCounter);
    };
  }, [release]);

  // Safety: clear movement state if the component unmounts mid-touch
  useEffect(() => {
    return () => {
      disarmSkater();
      // ★武器の技: 押したまま操作層が外れた(タッチ⇔マウスの切り替え等)=離しは届かない → 溜めを消す(オート射撃を止めたまま残さない)。
      if (pointerIdRef.current !== null) gunTechClear();
      setTouchActive(false);
      setSwipeDirection(null);
    };
  }, [setSwipeDirection, setTouchActive, disarmSkater]);

  return (
    <div
      ref={zoneRef}
      className="absolute inset-0 z-20"
      style={{ touchAction: 'none' }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onPointerLeave={handlePointerEnd}
      onLostPointerCapture={() => release(false)}
    >
      {origin && (
        <>
          <div
            className="pointer-events-none absolute rounded-full"
            style={{
              left: origin.x - STICK_RADIUS,
              top: origin.y - STICK_RADIUS,
              width: STICK_RADIUS * 2,
              height: STICK_RADIUS * 2,
              // 旧: backdrop-filter: blur(14px)。指追従で毎フレ背景キャンバスを再サンプル合成する
              // のがモバイルWKWebViewで重い。背景をぼかさず自己完結の半透明グラデで擦りガラス感を再現。
              background:
                'radial-gradient(circle at 50% 45%, rgba(255,255,255,0.10), rgba(255,255,255,0.05) 60%, rgba(255,255,255,0.02))',
              border: '1px solid rgba(255, 255, 255, 0.18)',
              boxShadow: 'inset 0 1px 6px rgba(255,255,255,0.10)'
            }}
          />
          <div
            ref={nubRef}
            className="pointer-events-none absolute rounded-full"
            style={{
              left: origin.x + deltaRef.current.x - NUB_RADIUS,
              top: origin.y + deltaRef.current.y - NUB_RADIUS,
              width: NUB_RADIUS * 2,
              height: NUB_RADIUS * 2,
              background:
                'radial-gradient(circle at 35% 30%, rgba(255,255,255,0.85), rgba(255,255,255,0.35) 60%, rgba(255,255,255,0.15))',
              boxShadow: '0 6px 18px rgba(0, 0, 0, 0.35)'
            }}
          />
        </>
      )}
    </div>
  );
};

export default VirtualJoystick;
