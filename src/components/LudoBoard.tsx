import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BoardState, ReactionMessage } from '../types/game';
import {
  getBoardGeometry,
  getTokenPoint,
  polygonToPointsAttr,
  type Point,
} from '../game/boardGeometry';
import { getSeatColor } from '../game/colors';
import { sfx } from '../audio/sfx';
import { Dice3D } from './Dice3D';
import { ReactionOverlay } from './ReactionsBar';

interface LudoBoardProps {
  board: BoardState;
  myClientId: string;
  clockOffsetMs: number;
  turnTimerSec: number;
  onRollDice: () => void;
  onMoveToken: (tokenIndex: number) => void;
  reactions?: ReactionMessage[];
}

interface BurstEffect {
  id: number;
  x: number;
  y: number;
  color: string;
  shockwave?: boolean;
}

interface CometDot {
  id: number;
  x: number;
  y: number;
  color: string;
}

interface RenderToken {
  key: string;
  seatIndex: number;
  tokenIndex: number;
  x: number;
  y: number;
  scale: number;
  zOrder: number;
}

function makeStarPath(cx: number, cy: number, outerR: number, innerR: number, points = 5): string {
  const step = Math.PI / points;
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = i * step - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return `${d}Z`;
}

export function LudoBoard({
  board,
  myClientId,
  clockOffsetMs,
  turnTimerSec,
  onRollDice,
  onMoveToken,
  reactions = [],
}: LudoBoardProps) {
  const geom = useMemo(() => getBoardGeometry(board.seatsPerBoard), [board.seatsPerBoard]);
  // Avoid redundant React state churn every 100ms — animate timer rings directly on SVG DOM!
  const [shaking, setShaking] = useState(false);
  const [bursts, setBursts] = useState<BurstEffect[]>([]);
  const [comets, setComets] = useState<CometDot[]>([]);
  const [dieSpinning, setDieSpinning] = useState(false);

  const boardHostRef = useRef<HTMLDivElement | null>(null);
  const [boardSidePx, setBoardSidePx] = useState<number | null>(null);
  const arenaRingRef = useRef<SVGCircleElement | null>(null);
  const badgeRingRefs = useRef<Map<number, SVGCircleElement>>(new Map());
  const tokenElsRef = useRef<Map<string, SVGGElement>>(new Map());
  const shadowElsRef = useRef<Map<string, SVGEllipseElement>>(new Map());
  const bodyElsRef = useRef<Map<string, SVGGElement>>(new Map());
  const lastAnimatedMoveSeqRef = useRef<number>(board.moveSeq);
  const lastRollSeqRef = useRef<number>(board.rollSeq);
  const rafIdsRef = useRef<number[]>([]);
  const effectTimersRef = useRef<number[]>([]);
  const burstSeqRef = useRef(0);
  const cometSeqRef = useRef(0);
  const activeKeysRef = useRef<Set<string>>(new Set());

  // Measure available container so the walnut frame is ALWAYS a mathematically exact square on every viewport!
  useLayoutEffect(() => {
    const el = boardHostRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const side = Math.floor(Math.min(rect.width, rect.height));
      if (side > 0) setBoardSidePx(side);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Track exact 760ms canvas 3D roll window so PASS/AUTO labels never spoil mid-air!
  useEffect(() => {
    if (board.rollSeq === 0 || board.rollSeq === lastRollSeqRef.current) return;
    lastRollSeqRef.current = board.rollSeq;
    setDieSpinning(true);
    const done = window.setTimeout(() => setDieSpinning(false), 760);
    return () => window.clearTimeout(done);
  }, [board.rollSeq]);

  // Direct DOM pose updater (zero React re-renders per frame -> locked 60/120fps!)
  const applyTokenPose = (
    key: string,
    x: number,
    y: number,
    lift: number,
    scaleX: number,
    scaleY: number,
    rotDeg = 0,
  ) => {
    const g = tokenElsRef.current.get(key);
    if (g) {
      g.style.transform = `translate3d(${x.toFixed(2)}px, ${(y - lift).toFixed(2)}px, 0)`;
    }
    const body = bodyElsRef.current.get(key);
    if (body) {
      body.style.transform = `rotate(${rotDeg.toFixed(1)}deg) scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)})`;
    }
    const sh = shadowElsRef.current.get(key);
    if (sh) {
      const r = geom.tokenRadius;
      const ratio = Math.min(0.65, lift / 110);
      sh.setAttribute('cy', (r * 0.54 + lift).toFixed(2));
      sh.setAttribute('rx', (r * (0.9 - ratio * 0.48)).toFixed(2));
      sh.setAttribute('ry', (r * (0.42 - ratio * 0.22)).toFixed(2));
      sh.setAttribute('opacity', Math.max(0.1, 0.38 - ratio * 0.34).toFixed(2));
    }
  };

  // Silky requestAnimationFrame hop-by-hop + dramatic capture cut-and-fly-back sequence!
  useLayoutEffect(() => {
    const lm = board.lastMove;
    if (!lm || lm.moveSeq <= lastAnimatedMoveSeqRef.current) {
      lastAnimatedMoveSeqRef.current = board.moveSeq;
      return;
    }
    lastAnimatedMoveSeqRef.current = lm.moveSeq;

    // Cancel any leftover animation frames cleanly
    rafIdsRef.current.forEach((id) => cancelAnimationFrame(id));
    rafIdsRef.current = [];
    effectTimersRef.current.forEach((id) => window.clearTimeout(id));
    effectTimersRef.current = [];

    const attackerKey = `${lm.seatIndex}:${lm.tokenIndex}`;
    const movingSeat = board.seats[lm.seatIndex];
    const movingColor = movingSeat ? getSeatColor(movingSeat.colorIndex).light : '#f5b942';

    const path: Point[] = [];
    if (lm.fromProgress === -1 && lm.toProgress === 0) {
      path.push(getTokenPoint(geom, lm.seatIndex, lm.tokenIndex, -1));
      path.push(getTokenPoint(geom, lm.seatIndex, lm.tokenIndex, 0));
    } else {
      for (let p = lm.fromProgress; p <= lm.toProgress; p++) {
        path.push(getTokenPoint(geom, lm.seatIndex, lm.tokenIndex, p));
      }
    }

    const isExitBase = lm.fromProgress === -1 && lm.toProgress === 0;
    const totalSteps = Math.max(1, path.length - 1);
    const stepMs = isExitBase ? 480 : 140;
    const travelMs = totalSteps * stepMs;
    const yardSettleScale = geom.yardTokenRadius / geom.tokenRadius;
    const initAttackerScale = isExitBase ? yardSettleScale : 1;

    activeKeysRef.current.add(attackerKey);
    // Lock attacker at starting tile immediately BEFORE first paint so zero teleport flash!
    applyTokenPose(attackerKey, path[0].x, path[0].y, 0, initAttackerScale, initAttackerScale, 0);

    // Opening ripple ring right inside the base pedestal when deploying on a 6!
    if (isExitBase) {
      sfx.playDeploy();
      const originId = ++burstSeqRef.current;
      setBursts((prev) => [
        ...prev,
        { id: originId, x: path[0].x, y: path[0].y, color: movingColor, shockwave: true },
      ]);
      effectTimersRef.current.push(
        window.setTimeout(() => setBursts((prev) => prev.filter((b) => b.id !== originId)), 550),
      );
    }

    // Pin captured victim pawns at their impact square immediately before attacker arrives!
    const victims = lm.captured.map((cap) => {
      const vKey = `${cap.seatIndex}:${cap.tokenIndex}`;
      const fromPt = getTokenPoint(geom, cap.seatIndex, cap.tokenIndex, cap.fromProgress);
      const yardPt = getTokenPoint(geom, cap.seatIndex, cap.tokenIndex, -1);
      const vSeat = board.seats[cap.seatIndex];
      const vColor = vSeat ? getSeatColor(vSeat.colorIndex).light : '#f87171';
      activeKeysRef.current.add(vKey);
      applyTokenPose(vKey, fromPt.x, fromPt.y, 0, 1, 1, 0);
      return { vKey, fromPt, yardPt, vColor };
    });

    const startTime = performance.now();
    let lastSoundedStep = -1;
    let firedImpact = false;
    let firedReturnBase = false;
    let firedHome = false;
    let lastCometTime = 0;

    let firedDeployLand = false;
    const hitStopMs = victims.length > 0 ? 85 : 0;
    const flyMs = victims.length > 0 ? 580 : 0;
    const totalAnimMs = travelMs + hitStopMs + flyMs + 140;

    const frame = (now: number) => {
      const elapsed = now - startTime;

      // 1. ATTACKER: Special soaring base-launch arc on a 6 OR smooth parabolic hop-by-hop across track!
      if (elapsed <= travelMs) {
        if (isExitBase) {
          const u = Math.min(1, elapsed / travelMs);
          const a = path[0];
          const b = path[1];
          // Phase 1 (0..0.18): anticipatory lift-pop inside base nest
          if (u < 0.18) {
            const p = u / 0.18;
            const lift = p * 16;
            const pop = yardSettleScale + (1.28 - yardSettleScale) * Math.sin(p * Math.PI * 0.5);
            applyTokenPose(attackerKey, a.x, a.y, lift, pop * 0.94, pop * 1.06, 0);
          } else if (u < 0.86) {
            // Phase 2 (0.18..0.86): graceful high parabolic arc straight onto the starting square!
            const p = (u - 0.18) / 0.68;
            const ease = p * p * (3 - 2 * p);
            const x = a.x + (b.x - a.x) * ease;
            const y = a.y + (b.y - a.y) * ease;
            const lift = 16 * (1 - p) + Math.sin(p * Math.PI) * 62;
            const sc = 1.24 - 0.24 * ease + Math.sin(p * Math.PI) * 0.14;
            applyTokenPose(attackerKey, x, y, lift, sc, sc, ease * 360);

            if (now - lastCometTime > 48) {
              lastCometTime = now;
              const cId = ++cometSeqRef.current;
              setComets((prev) => [...prev.slice(-14), { id: cId, x, y: y - lift, color: movingColor }]);
              effectTimersRef.current.push(
                window.setTimeout(() => setComets((prev) => prev.filter((c) => c.id !== cId)), 360),
              );
            }
          } else {
            // Phase 3 (0.86..1.0): crisp satisfying landing squash & settle on starting stage!
            const p = (u - 0.86) / 0.14;
            const sq = Math.sin(p * Math.PI);
            applyTokenPose(attackerKey, b.x, b.y, 0, 1 + sq * 0.22, 1 - sq * 0.18, 0);
            if (!firedDeployLand) {
              firedDeployLand = true;
              const landId = ++burstSeqRef.current;
              setBursts((prev) => [
                ...prev,
                { id: landId, x: b.x, y: b.y, color: movingColor, shockwave: true },
              ]);
              effectTimersRef.current.push(
                window.setTimeout(() => setBursts((prev) => prev.filter((bu) => bu.id !== landId)), 550),
              );
            }
          }
        } else {
          const rawIdx = Math.min(totalSteps - 0.0001, elapsed / stepMs);
          const stepIdx = Math.floor(rawIdx);
          const u = rawIdx - stepIdx;

          const ease = u * u * (3 - 2 * u);
          const a = path[stepIdx];
          const b = path[stepIdx + 1];
          const x = a.x + (b.x - a.x) * ease;
          const y = a.y + (b.y - a.y) * ease;

          const lift = Math.sin(u * Math.PI) * 26;
          let sx = 1 + Math.sin(u * Math.PI) * 0.14;
          let sy = 1 + Math.sin(u * Math.PI) * 0.24;
          if (u > 0.88) {
            const sq = (u - 0.88) / 0.12;
            sx = 1 + Math.sin(sq * Math.PI) * 0.16;
            sy = 1 - Math.sin(sq * Math.PI) * 0.14;
          }
          applyTokenPose(attackerKey, x, y, lift, sx, sy, 0);

          if (u > 0.82 && stepIdx > lastSoundedStep) {
            lastSoundedStep = stepIdx;
            sfx.playHop(stepIdx);
          }
        }
      } else {
        // Attacker rests cleanly on destination tile (with brief impact pop if cutting!)
        const endPt = path[path.length - 1];
        if (victims.length > 0 && elapsed < travelMs + hitStopMs + 140) {
          const p = (elapsed - travelMs) / (hitStopMs + 140);
          const pop = 1 + Math.sin(p * Math.PI) * 0.24;
          applyTokenPose(attackerKey, endPt.x, endPt.y, Math.sin(p * Math.PI) * 8, pop, pop, 0);
        } else {
          const destScale = lm.toProgress >= geom.winProgress ? 1 : 1;
          applyTokenPose(attackerKey, endPt.x, endPt.y, 0, destScale, destScale, 0);
        }
      }

      // 2. HOME celebration
      if (lm.reachedHome && !firedHome && elapsed >= travelMs) {
        firedHome = true;
        sfx.playHome();
        const endPt = path[path.length - 1];
        const bId = ++burstSeqRef.current;
        setBursts((prev) => [...prev, { id: bId, x: endPt.x, y: endPt.y, color: '#f5b942', shockwave: true }]);
        effectTimersRef.current.push(
          window.setTimeout(() => setBursts((prev) => prev.filter((b) => b.id !== bId)), 700),
        );
      }

      // 3. DRAMATIC CUTTING / CAPTURE IMPACT + SOARING SPINNING FLY-BACK!
      if (victims.length > 0 && elapsed >= travelMs) {
        if (!firedImpact) {
          firedImpact = true;
          sfx.playCapture();
          setShaking(true);
          const impactPt = path[path.length - 1];
          const bId = ++burstSeqRef.current;
          setBursts((prev) => [
            ...prev,
            { id: bId, x: impactPt.x, y: impactPt.y, color: movingColor, shockwave: true },
          ]);
          effectTimersRef.current.push(window.setTimeout(() => setShaking(false), 260));
          effectTimersRef.current.push(
            window.setTimeout(() => setBursts((prev) => prev.filter((b) => b.id !== bId)), 700),
          );
        }

        const flyElapsed = elapsed - (travelMs + hitStopMs);
        if (flyElapsed < 0) {
          // Hit-stop squash anticipation right before launching victim!
          const sq = 1 + (1 - Math.abs(flyElapsed) / hitStopMs) * 0.25;
          for (const v of victims) {
            applyTokenPose(v.vKey, v.fromPt.x, v.fromPt.y, 0, sq * 1.15, 0.72, 0);
          }
        } else if (flyElapsed <= flyMs) {
          const u = flyElapsed / flyMs;
          const ease = u * u * (3 - 2 * u);
          for (const v of victims) {
            const x = v.fromPt.x + (v.yardPt.x - v.fromPt.x) * ease;
            const y = v.fromPt.y + (v.yardPt.y - v.fromPt.y) * ease;
            const lift = Math.sin(u * Math.PI) * 94;
            const scale = 1 + Math.sin(u * Math.PI) * 0.42 - (1 - yardSettleScale) * u;
            const rot = ease * 720;
            applyTokenPose(v.vKey, x, y, lift, scale, scale, rot);

            // Spawn fading comet dots along the arc every 55ms
            if (now - lastCometTime > 55) {
              lastCometTime = now;
              const cId = ++cometSeqRef.current;
              setComets((prev) => [...prev.slice(-14), { id: cId, x, y: y - lift, color: v.vColor }]);
              effectTimersRef.current.push(
                window.setTimeout(() => setComets((prev) => prev.filter((c) => c.id !== cId)), 380),
              );
            }
          }
        } else {
          // Soft nest bounce landing back in home yard!
          if (!firedReturnBase) {
            firedReturnBase = true;
            sfx.playReturnToBase();
          }
          const settleU = Math.min(1, (flyElapsed - flyMs) / 120);
          const bounce = Math.sin(settleU * Math.PI) * 0.14;
          for (const v of victims) {
            applyTokenPose(
              v.vKey,
              v.yardPt.x,
              v.yardPt.y,
              0,
              yardSettleScale + bounce,
              yardSettleScale - bounce * 0.7,
              0,
            );
          }
        }
      }

      if (elapsed < totalAnimMs) {
        const id = requestAnimationFrame(frame);
        rafIdsRef.current.push(id);
      } else {
        activeKeysRef.current.delete(attackerKey);
        const attBody = bodyElsRef.current.get(attackerKey);
        if (attBody) attBody.style.transform = '';
        for (const v of victims) {
          activeKeysRef.current.delete(v.vKey);
          const vBody = bodyElsRef.current.get(v.vKey);
          if (vBody) vBody.style.transform = '';
        }
      }
    };

    const id = requestAnimationFrame(frame);
    rafIdsRef.current.push(id);

    return () => {
      rafIdsRef.current.forEach((rid) => cancelAnimationFrame(rid));
      rafIdsRef.current = [];
      effectTimersRef.current.forEach((tid) => window.clearTimeout(tid));
      effectTimersRef.current = [];
    };
  }, [board.moveSeq, geom]);

  const activeSeat = board.seats[board.turnSeatIndex];
  const activeColor = getSeatColor(activeSeat?.colorIndex ?? 0);

  // Center 3D Dice Arena dimensions scaled accurately for 2P/4P vs 6P vs 8P!
  const arenaR = geom.seatsPerBoard === 8 ? 86 : geom.seatsPerBoard === 6 ? 72 : 54;
  const arenaDiameterPct = ((arenaR * 2) / geom.viewBoxSize) * 100;
  const arenaRingCirc = 2 * Math.PI * (arenaR + 5);

  // Zero-React-re-render direct SVG DOM timer ring animator (butter-smooth 60fps, never interrupts pawn hops!)
  useEffect(() => {
    if (board.status !== 'playing') return;
    let rafId = 0;
    const badgeR = geom.seatsPerBoard === 8 ? 14.5 : geom.seatsPerBoard === 6 ? 17.5 : 23;
    const badgeCirc = 2 * Math.PI * (badgeR + 4);
    const tick = () => {
      const rem = Math.max(0, board.turnDeadlineMs - (Date.now() + clockOffsetMs));
      const ratio = Math.min(1, rem / (turnTimerSec * 1000));
      const stroke = ratio > 0.45 ? activeColor.light : ratio > 0.2 ? '#F59E0B' : '#EF4444';

      const ar = arenaRingRef.current;
      if (ar) {
        ar.setAttribute('stroke-dashoffset', (arenaRingCirc * (1 - ratio)).toFixed(2));
        ar.setAttribute('stroke', stroke);
      }
      const br = badgeRingRefs.current.get(board.turnSeatIndex);
      if (br) {
        br.setAttribute('stroke-dashoffset', (badgeCirc * (1 - ratio)).toFixed(2));
        br.setAttribute('stroke', stroke);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    board.status,
    board.turnDeadlineMs,
    board.turnSeatIndex,
    clockOffsetMs,
    turnTimerSec,
    activeColor.light,
    arenaRingCirc,
    geom.seatsPerBoard,
  ]);

  const isMyTurnToRoll =
    board.status === 'playing' &&
    board.turnPhase === 'await_roll' &&
    Boolean(activeSeat && activeSeat.clientId === myClientId);

  // Allow clicking ANY legal piece immediately once the die lands — even while auto-play countdown ticks!
  const isMyTurnToMove =
    board.status === 'playing' &&
    board.turnPhase === 'await_move' &&
    !dieSpinning &&
    Boolean(activeSeat && activeSeat.clientId === myClientId) &&
    board.noMovePassAtMs === null &&
    board.legalMoves.length > 0;

  const isOpeningBaseSix =
    isMyTurnToMove &&
    board.diceValue === 6 &&
    Boolean(activeSeat && board.legalMoves.every((idx) => activeSeat.tokens[idx] === -1));

  const legalSet = useMemo(
    () => new Set(isMyTurnToMove ? board.legalMoves : []),
    [isMyTurnToMove, board.legalMoves],
  );

  // Pixel-exact arena/cube dimensions driven by boardSidePx (no flaky cqw / preserve-3d!)
  const resolvedSide = boardSidePx ?? 520;
  const arenaPx = Math.max(64, Math.round((resolvedSide - 20) * (arenaDiameterPct / 100)));
  const cubePx = Math.max(30, Math.round(arenaPx * (geom.seatsPerBoard === 8 ? 0.5 : 0.54)));

  const diceLabel =
    board.status === 'finished' || dieSpinning
      ? undefined
      : isMyTurnToRoll
      ? 'Roll'
      : board.noMovePassAtMs !== null
      ? board.consecutiveSixes >= 3
        ? '3×6'
        : 'Pass'
      : isOpeningBaseSix
      ? 'Tap piece'
      : isMyTurnToMove
      ? `Move ${board.diceValue}`
      : board.autoPlayPendingAtMs !== null
      ? 'Auto'
      : undefined;

  // Group co-located tokens cleanly
  const { renderTokens, stackBadges } = useMemo(() => {
    const groups = new Map<
      string,
      Array<{ seatIndex: number; tokenIndex: number; progress: number; pt: Point }>
    >();
    for (const seat of board.seats) {
      if (!seat || seat.status === 'kicked' || seat.status === 'left') continue;
      for (let ti = 0; ti < seat.tokens.length; ti++) {
        const p = seat.tokens[ti];
        const pt = getTokenPoint(geom, seat.seatIndex, ti, p);
        const gKey = `${Math.round(pt.x / 6)}:${Math.round(pt.y / 6)}`;
        const arr = groups.get(gKey) ?? [];
        arr.push({ seatIndex: seat.seatIndex, tokenIndex: ti, progress: p, pt });
        groups.set(gKey, arr);
      }
    }

    const out: RenderToken[] = [];
    const badges: Array<{ x: number; y: number; count: number; color: string; key: string }> = [];

    for (const [gKey, list] of groups.entries()) {
      const n = list.length;
      const spread = n === 1 ? 0 : n === 2 ? 11.5 : n === 3 ? 14 : 15;
      const scale = n === 1 ? 1 : n === 2 ? 0.84 : n === 3 ? 0.74 : 0.68;

      const bySeat = new Map<number, number>();
      for (const item of list) {
        if (item.progress >= 0 && item.progress < geom.winProgress) {
          bySeat.set(item.seatIndex, (bySeat.get(item.seatIndex) ?? 0) + 1);
        }
      }
      for (const [sIdx, count] of bySeat.entries()) {
        if (count >= 2 && list[0].progress >= 0) {
          const seatObj = board.seats[sIdx];
          if (seatObj) {
            badges.push({
              key: `${gKey}_${sIdx}`,
              x: list[0].pt.x + 16,
              y: list[0].pt.y - 16,
              count,
              color: getSeatColor(seatObj.colorIndex).primary,
            });
          }
        }
      }

      list.forEach((item, i) => {
        const key = `${item.seatIndex}:${item.tokenIndex}`;
        const angle = n === 1 ? 0 : (i * 2 * Math.PI) / n - Math.PI / 4;
        const ox = n === 1 ? 0 : Math.cos(angle) * spread;
        const oy = n === 1 ? 0 : Math.sin(angle) * spread;
        const isLegal = item.seatIndex === board.turnSeatIndex && legalSet.has(item.tokenIndex);

        out.push({
          key,
          seatIndex: item.seatIndex,
          tokenIndex: item.tokenIndex,
          x: item.pt.x + ox,
          y: item.pt.y + oy,
          scale: item.progress < 0 ? geom.yardTokenRadius / geom.tokenRadius : scale,
          zOrder:
            board.lastMove &&
            (key === `${board.lastMove.seatIndex}:${board.lastMove.tokenIndex}` ||
              board.lastMove.captured.some((c) => key === `${c.seatIndex}:${c.tokenIndex}`))
              ? 35
              : isLegal
              ? 20
              : item.seatIndex === board.turnSeatIndex
              ? 12
              : 5 + i,
        });
      });
    }

    out.sort((a, b) => a.zOrder - b.zOrder);
    return { renderTokens: out, stackBadges: badges };
  }, [board.seats, board.turnSeatIndex, board.lastMove, geom, legalSet]);

  const vb = geom.viewBoxSize;

  return (
    <div ref={boardHostRef} className="w-full h-full flex items-center justify-center min-w-0 min-h-0">
      <div
        className={`relative aspect-square select-none flex items-center justify-center rounded-[1.8rem] p-2.5 sm:p-3 walnut-frame ${
          shaking ? 'animate-board-shake' : ''
        }`}
        style={
          boardSidePx
            ? { width: `${boardSidePx}px`, height: `${boardSidePx}px` }
            : { width: 'min(100%, 100%)', aspectRatio: '1 / 1' }
        }
      >
      {/* Inlaid matte slate-obsidian board surface */}
      <div className="relative aspect-square w-full h-full rounded-[1.2rem] overflow-hidden bg-[#1b1d23] board-inlay">
        <svg
          viewBox={`0 0 ${vb} ${vb}`}
          className="w-full h-full block"
          role="img"
          aria-label={`${board.seatsPerBoard}-player Ludo board`}
        >
          <defs>
            {/* Deep velvet matte charcoal-slate base */}
            <radialGradient id={`porcelain-${board.boardId}`} cx="48%" cy="40%" r="70%">
              <stop offset="0%" stopColor="#262932" />
              <stop offset="65%" stopColor="#1b1d24" />
              <stop offset="100%" stopColor="#121318" />
            </radialGradient>

            {/* Satin brushed-obsidian center dice arena well */}
            <radialGradient id={`arena-well-${board.boardId}`} cx="38%" cy="32%" r="72%">
              <stop offset="0%" stopColor="#2b2d36" />
              <stop offset="62%" stopColor="#141519" />
              <stop offset="100%" stopColor="#090a0d" />
            </radialGradient>

            {/* Brushed champagne brass bezel */}
            <linearGradient id={`brass-ring-${board.boardId}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#e8d09e" />
              <stop offset="48%" stopColor="#b08b49" />
              <stop offset="100%" stopColor="#664e24" />
            </linearGradient>

            {/* Sculpted dark slate raised cushion tile */}
            <linearGradient id={`tile-bevel-${board.boardId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#323641" />
              <stop offset="100%" stopColor="#252830" />
            </linearGradient>

            {/* Smoked bronze safe-star tile */}
            <linearGradient id={`tile-star-${board.boardId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#423929" />
              <stop offset="100%" stopColor="#2c261c" />
            </linearGradient>

            {/* Deep elevation shadows */}
            <filter id={`yard-elev-${board.boardId}`} x="-12%" y="-12%" width="124%" height="124%">
              <feDropShadow dx="0" dy="4" stdDeviation="6" floodColor="#000000" floodOpacity="0.45" />
            </filter>

            <filter id={`tile-lift-${board.boardId}`} x="-10%" y="-10%" width="120%" height="120%">
              <feDropShadow dx="0" dy="1.4" stdDeviation="1.4" floodColor="#000000" floodOpacity="0.38" />
            </filter>

            <filter id={`arena-shadow-${board.boardId}`} x="-25%" y="-25%" width="150%" height="150%">
              <feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="#000" floodOpacity="0.68" />
            </filter>

            {/* Satin anodized jewel enamel & deeply recessed dark wells */}
            {geom.yards.map((y) => {
              const col = getSeatColor(y.colorIndex);
              return (
                <g key={`defs-${y.seatIndex}`}>
                  <linearGradient id={`start-tile-${board.boardId}-${y.seatIndex}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor={col.light} />
                    <stop offset="55%" stopColor={col.primary} />
                    <stop offset="100%" stopColor={col.dark} />
                  </linearGradient>
                  <linearGradient id={`enamel-${board.boardId}-${y.seatIndex}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor={col.primary} />
                    <stop offset="56%" stopColor={col.dark} />
                    <stop offset="100%" stopColor="#14151a" />
                  </linearGradient>
                  <radialGradient id={`pawn-dome-${board.boardId}-${y.seatIndex}`} cx="34%" cy="26%" r="72%">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
                    <stop offset="20%" stopColor={col.light} />
                    <stop offset="68%" stopColor={col.primary} />
                    <stop offset="100%" stopColor={col.dark} />
                  </radialGradient>
                  <radialGradient id={`well-nest-${board.boardId}-${y.seatIndex}`} cx="50%" cy="62%" r="62%">
                    <stop offset="0%" stopColor="#282b33" />
                    <stop offset="72%" stopColor="#16181e" />
                    <stop offset="100%" stopColor={col.primary} stopOpacity="0.42" />
                  </radialGradient>
                </g>
              );
            })}
          </defs>

          {/* Matte dark slate base */}
          <rect x="0" y="0" width={vb} height={vb} fill={`url(#porcelain-${board.boardId})`} />

          {/* Brushed champagne-brass compass rim tightly embracing full-fill 6P/8P mandala boards */}
          {!geom.isClassicSquare && geom.outerRimRadius && (
            <g>
              <circle
                cx={geom.center.x}
                cy={geom.center.y}
                r={geom.outerRimRadius + 5}
                fill="#14161c"
                stroke={`url(#brass-ring-${board.boardId})`}
                strokeWidth="4.5"
              />
              <circle
                cx={geom.center.x}
                cy={geom.center.y}
                r={geom.outerRimRadius + 1.5}
                fill="none"
                stroke="rgba(255,255,255,0.12)"
                strokeWidth="1.2"
              />
            </g>
          )}

          {/* Neutral minimalist corners for 2P 1v1 */}
          {geom.isClassicSquare && geom.seatsPerBoard === 2 && (
            <>
              {[
                { x: 0, y: 0 },
                { x: 540, y: 540 },
              ].map((u, i) => (
                <g key={`unused-${i}`}>
                  <rect x={u.x} y={u.y} width={360} height={360} fill="#181a20" />
                  <rect
                    x={u.x + 48}
                    y={u.y + 48}
                    width={264}
                    height={264}
                    rx={34}
                    fill="#1f2128"
                    stroke="rgba(255,255,255,0.06)"
                    strokeWidth="2"
                  />
                </g>
              ))}
              <polygon points="360,360 360,540 450,450" fill="#22252d" stroke="rgba(255,255,255,0.09)" strokeWidth="2.5" />
              <polygon points="540,360 540,540 450,450" fill="#22252d" stroke="rgba(255,255,255,0.09)" strokeWidth="2.5" />
            </>
          )}

          {/* Sculpted Enamel Home Yards */}
          {geom.yards.map((yard) => {
            const seat = board.seats[yard.seatIndex];
            const color = getSeatColor(yard.colorIndex);
            const isActive = board.status === 'playing' && board.turnSeatIndex === yard.seatIndex;
            const isEmpty = !seat;
            const isKicked = seat?.status === 'kicked' || seat?.status === 'left';

            return (
              <g key={`yard-${yard.seatIndex}`} opacity={isEmpty || isKicked ? 0.52 : 1}>
                {yard.innerBox ? (
                  <>
                    <rect
                      x={yard.polygon[0].x}
                      y={yard.polygon[0].y}
                      width={360}
                      height={360}
                      fill={`url(#enamel-${board.boardId}-${yard.seatIndex})`}
                    />
                    {/* Crisp satin sheen across top half of enamel */}
                    <rect
                      x={yard.polygon[0].x}
                      y={yard.polygon[0].y}
                      width={360}
                      height={180}
                      fill="#ffffff"
                      opacity="0.06"
                    />
                    {/* Recessed dark obsidian velvet well card */}
                    <rect
                      x={yard.innerBox.x}
                      y={yard.innerBox.y}
                      width={yard.innerBox.size}
                      height={yard.innerBox.size}
                      rx={yard.innerBox.rx + 4}
                      fill="#181a20"
                      stroke="rgba(255,255,255,0.14)"
                      strokeWidth="2.5"
                    />
                    {isActive && (
                      <rect
                        x={yard.innerBox.x - 10}
                        y={yard.innerBox.y - 10}
                        width={yard.innerBox.size + 20}
                        height={yard.innerBox.size + 20}
                        rx={yard.innerBox.rx + 12}
                        fill="none"
                        stroke={color.light}
                        strokeWidth="6"
                        opacity="0.95"
                      />
                    )}
                  </>
                ) : (
                  <>
                    <path
                      d={yard.pathD ?? ''}
                      fill={`url(#enamel-${board.boardId}-${yard.seatIndex})`}
                      stroke={isActive ? color.light : 'rgba(255,255,255,0.16)'}
                      strokeWidth={isActive ? 6 : 1.8}
                      strokeLinejoin="round"
                    />
                    <circle
                      cx={yard.center.x}
                      cy={yard.center.y}
                      r={yard.radius}
                      fill="#181a20"
                      stroke={isActive ? color.light : 'rgba(255,255,255,0.14)'}
                      strokeWidth={isActive ? 3.5 : 2.2}
                    />
                  </>
                )}

                {/* Carved circular token pedestals */}
                {yard.slots.slice(0, board.tokensPerPlayer).map((slot, sIdx) => (
                  <g key={`ped-${yard.seatIndex}-${sIdx}`}>
                    <circle
                      cx={slot.x}
                      cy={slot.y}
                      r={geom.yardTokenRadius + (geom.seatsPerBoard === 8 ? 4.5 : 7)}
                      fill={`url(#well-nest-${board.boardId}-${yard.seatIndex})`}
                      stroke={color.light}
                      strokeWidth="1.6"
                      strokeOpacity="0.45"
                    />
                    <circle
                      cx={slot.x}
                      cy={slot.y}
                      r={geom.yardTokenRadius + 1.5}
                      fill="none"
                      stroke="rgba(255,255,255,0.16)"
                      strokeWidth="1.2"
                    />
                  </g>
                ))}
              </g>
            );
          })}

          {/* Crisp fast SVG track tiles (zero per-tile Gaussian blur filters -> locked 60/120fps!) */}
          {geom.trackTiles.map((tile) => {
            const ownerColor =
              tile.ownerColorIndex !== undefined ? getSeatColor(tile.ownerColorIndex) : null;
            const isActiveStart = Boolean(tile.isStart && tile.ownerSeatIndex !== undefined && ownerColor);
            const fill = isActiveStart
              ? `url(#start-tile-${board.boardId}-${tile.ownerSeatIndex})`
              : tile.isStar
              ? `url(#tile-star-${board.boardId})`
              : `url(#tile-bevel-${board.boardId})`;

            return (
              <g key={`track-${tile.index}`}>
                <polygon
                  points={polygonToPointsAttr(tile.polygon)}
                  fill={fill}
                  stroke={isActiveStart ? 'rgba(255,255,255,0.52)' : 'rgba(255, 255, 255, 0.08)'}
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                />
                {isActiveStart && (
                  <path
                    d={makeStarPath(tile.center.x, tile.center.y, 16, 7.2, 5)}
                    fill="rgba(255,255,255,0.34)"
                    stroke="rgba(255,255,255,0.92)"
                    strokeWidth="1.5"
                  />
                )}
                {tile.isStar && !isActiveStart && (
                  <path
                    d={makeStarPath(tile.center.x, tile.center.y, 15.5, 6.8, 5)}
                    fill={tile.isStart ? '#94a3b8' : '#eab755'}
                    opacity={tile.isStart ? '0.45' : '0.88'}
                    stroke={tile.isStart ? '#475569' : '#8f6318'}
                    strokeWidth="1.1"
                  />
                )}
                {tile.isHomeEntry && tile.ownerSeatIndex !== undefined && ownerColor && tile.entryAngleDeg !== undefined && (
                  <g transform={`translate(${tile.center.x},${tile.center.y}) rotate(${tile.entryAngleDeg})`}>
                    <polygon points="-10,-10 13,0 -10,10 -5,0" fill={ownerColor.light} opacity="0.95" />
                  </g>
                )}
              </g>
            );
          })}

          {/* Glossy Anodized Home Lanes */}
          {geom.homeLanes.map((lane, seatIdx) =>
            lane.map((tile, step) => (
              <g key={`home-${seatIdx}-${step}`}>
                <polygon
                  points={polygonToPointsAttr(tile.polygon)}
                  fill={`url(#enamel-${board.boardId}-${seatIdx})`}
                  stroke="rgba(255,255,255,0.22)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                <polygon
                  points={polygonToPointsAttr(tile.polygon)}
                  fill="#ffffff"
                  opacity={0.03 + step * 0.04}
                />
              </g>
            )),
          )}

          {/* Center Polygon & Rich Enamel Crown Triangles */}
          <polygon
            points={polygonToPointsAttr(geom.centerPolygon)}
            fill="#191b22"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="2"
          />
          {geom.homeTriangles.map((tri) => (
            <polygon
              key={`tri-${tri.seatIndex}`}
              points={polygonToPointsAttr(tri.polygon)}
              fill={`url(#enamel-${board.boardId}-${tri.seatIndex})`}
              stroke="rgba(255,255,255,0.26)"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
          ))}

          {/* CENTER SCULPTED DICE ARENA (shared focal point for all players, esp. 8P!) */}
          <g transform={`translate(${geom.center.x},${geom.center.y})`}>
            {/* Breathing halo when it's your turn to roll */}
            {isMyTurnToRoll && (
              <circle
                r={arenaR + 12}
                fill="none"
                stroke={activeColor.light}
                strokeWidth="6"
                className="animate-arena-pulse"
              />
            )}

            {/* Soft vector contact shadow under brass bezel (zero blur filter lag!) */}
            <circle r={arenaR + 13} cy="4" fill="rgba(0,0,0,0.42)" />
            {/* Outer satin brass bezel */}
            <circle
              r={arenaR + 9}
              fill={`url(#brass-ring-${board.boardId})`}
            />

            {/* Recessed obsidian graphite well */}
            <circle r={arenaR} fill={`url(#arena-well-${board.boardId})`} />
            <circle
              r={arenaR - 2}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1.5"
            />

            {/* Live turn countdown progress ring encircling the 3D dice! */}
            <circle
              r={arenaR + 5}
              fill="none"
              stroke="rgba(28,28,30,0.65)"
              strokeWidth="5"
            />
            {board.status === 'playing' && (
              <circle
                ref={arenaRingRef}
                r={arenaR + 5}
                fill="none"
                stroke={activeColor.light}
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={arenaRingCirc}
                strokeDashoffset={0}
                transform="rotate(-90)"
              />
            )}
          </g>

          {/* Compact On-Board Avatar Badges (clean, quiet, zero duplicate text) */}
          {geom.yards.map((yard) => {
            const seat = board.seats[yard.seatIndex];
            if (!seat) return null;
            const col = getSeatColor(yard.colorIndex);
            const isActive = board.status === 'playing' && board.turnSeatIndex === yard.seatIndex;
            const r = geom.seatsPerBoard === 8 ? 14.5 : geom.seatsPerBoard === 6 ? 17.5 : 23;
            const circ = 2 * Math.PI * (r + 4);

            return (
              <g key={`badge-${yard.seatIndex}`} transform={`translate(${yard.badgePos.x},${yard.badgePos.y})`}>
                {isActive && (
                  <>
                    <circle r={r + 7} fill="#1d1d1f" opacity="0.92" />
                    <circle r={r + 4} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="4" />
                    <circle
                      ref={(el) => {
                        if (el) badgeRingRefs.current.set(yard.seatIndex, el);
                        else badgeRingRefs.current.delete(yard.seatIndex);
                      }}
                      r={r + 4}
                      fill="none"
                      stroke={activeColor.light}
                      strokeWidth="4"
                      strokeLinecap="round"
                      strokeDasharray={circ}
                      strokeDashoffset={0}
                      transform="rotate(-90)"
                    />
                  </>
                )}
                <circle
                  r={r}
                  fill="#1e2028"
                  stroke={isActive ? '#fff8db' : col.light}
                  strokeWidth={2.5}
                  opacity={seat.status === 'kicked' ? 0.45 : 1}
                />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={geom.seatsPerBoard === 8 ? 14.5 : geom.seatsPerBoard === 6 ? 17.5 : 22}
                >
                  {seat.status === 'kicked' ? '🚫' : seat.status === 'left' ? '🚪' : seat.emoji}
                </text>
                {seat.missedTurns > 0 && seat.status === 'active' && (
                  <g transform={`translate(${r * 0.72},${-r * 0.72})`}>
                    <circle
                      r="9.5"
                      fill={seat.missedTurns >= 2 ? '#e11d48' : '#d97706'}
                      stroke="#fff"
                      strokeWidth="1.8"
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="10.5"
                      fontWeight="800"
                      fill="#fff"
                    >
                      {seat.missedTurns}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Sculpted Glossy 3D Lacquered Pawns (rAF Direct-DOM animated!) */}
          {renderTokens.map((tok) => {
            const seat = board.seats[tok.seatIndex];
            if (!seat) return null;
            const col = getSeatColor(seat.colorIndex);
            const isLegal = tok.seatIndex === board.turnSeatIndex && legalSet.has(tok.tokenIndex);
            const isAutoTarget =
              !isLegal &&
              board.autoPlayPendingAtMs !== null &&
              tok.seatIndex === board.turnSeatIndex &&
              board.autoPlayTokenIndex === tok.tokenIndex;
            const r = geom.tokenRadius;

            return (
              <g
                key={tok.key}
                ref={(el) => {
                  if (el) tokenElsRef.current.set(tok.key, el);
                  else tokenElsRef.current.delete(tok.key);
                }}
                className="token-node"
                style={{
                  transform: activeKeysRef.current.has(tok.key)
                    ? undefined
                    : `translate3d(${tok.x.toFixed(2)}px, ${tok.y.toFixed(2)}px, 0)`,
                  cursor: isLegal ? 'pointer' : 'default',
                }}
                onClick={(e) => {
                  if (isLegal) {
                    e.stopPropagation();
                    onMoveToken(tok.tokenIndex);
                  }
                }}
              >
                {/* Grounded dynamic contact shadow stays on the board surface while pawn hops! */}
                <ellipse
                  ref={(el) => {
                    if (el) shadowElsRef.current.set(tok.key, el);
                    else shadowElsRef.current.delete(tok.key);
                  }}
                  cx="0"
                  cy={r * 0.54}
                  rx={r * 0.9}
                  ry={r * 0.42}
                  fill="rgba(0, 0, 0, 0.42)"
                  opacity="0.38"
                />

                {/* Inner pawn body group (receives smooth rAF squash/stretch & capture spin!) */}
                <g
                  ref={(el) => {
                    if (el) bodyElsRef.current.set(tok.key, el);
                    else bodyElsRef.current.delete(tok.key);
                  }}
                  style={{
                    transform: activeKeysRef.current.has(tok.key)
                      ? undefined
                      : `scale(${tok.scale.toFixed(3)})`,
                    transformOrigin: '0 0',
                  }}
                >
                  {isLegal && (
                    <circle
                      cx="0"
                      cy="0"
                      r={r + 8}
                      fill="none"
                      stroke="#f5b942"
                      strokeWidth="4.5"
                      className="animate-token-ring"
                    />
                  )}

                  {isAutoTarget && (
                    <circle
                      cx="0"
                      cy="0"
                      r={r + 7}
                      fill="none"
                      stroke="#34d399"
                      strokeWidth="4"
                      strokeDasharray="6 4"
                    />
                  )}

                  {/* Pawn base skirt */}
                  <circle cx="0" cy="2.8" r={r} fill={col.dark} />

                  {/* Porcelain rim collar */}
                  <circle
                    cx="0"
                    cy="0"
                    r={r}
                    fill="#ffffff"
                    stroke={isLegal ? '#f5b942' : 'rgba(0,0,0,0.2)'}
                    strokeWidth={isLegal ? 3.5 : 1.5}
                  />

                  {/* Glossy domed enamel body */}
                  <circle cx="0" cy="-0.5" r={r - 3.6} fill={`url(#pawn-dome-${board.boardId}-${tok.seatIndex})`} />

                  {/* Carved ivory crown button */}
                  <circle cx="0" cy="-1" r={r * 0.38} fill={col.dark} opacity="0.28" />
                  <circle cx="0" cy="-1.8" r={r * 0.25} fill="#ffffff" opacity="0.92" />

                  {/* Crisp crescent specular gleam */}
                  <ellipse
                    cx={-r * 0.28}
                    cy={-r * 0.32}
                    rx={r * 0.28}
                    ry={r * 0.13}
                    fill="#ffffff"
                    opacity="0.7"
                    transform="rotate(-30)"
                  />

                  {isLegal && <circle cx="0" cy="0" r={r + 22} fill="transparent" />}
                </g>
              </g>
            );
          })}

          {/* Safe-pair stack count pills */}
          {stackBadges.map((b) => (
            <g key={b.key} transform={`translate(${b.x},${b.y})`} pointerEvents="none">
              <circle r="11" fill={b.color} stroke="#ffffff" strokeWidth="2.2" />
              <text
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="11"
                fontWeight="800"
                fill="#ffffff"
              >
                ×{b.count}
              </text>
            </g>
          ))}
        </svg>

        {/* Bulletproof Retina Canvas 3D Ceramic Die in center arena */}
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full z-20"
          style={{
            width: `${arenaPx}px`,
            height: `${arenaPx}px`,
          }}
        >
          <Dice3D
            value={board.diceValue}
            rollSeq={board.rollSeq}
            accentColor={activeColor.primary}
            canRoll={isMyTurnToRoll}
            onRoll={onRollDice}
            arenaPx={arenaPx}
            cubePx={cubePx}
            statusLabel={diceLabel}
          />
        </div>

        {/* Capture Comet Trail Dots */}
        {comets.length > 0 && (
          <div className="pointer-events-none absolute inset-0 z-25">
            {comets.map((dot) => (
              <span
                key={dot.id}
                className="absolute w-3 h-3 rounded-full animate-comet-dot"
                style={{
                  left: `${(dot.x / vb) * 100}%`,
                  top: `${(dot.y / vb) * 100}%`,
                  backgroundColor: dot.color,
                  boxShadow: `0 0 10px ${dot.color}`,
                }}
              />
            ))}
          </div>
        )}

        {/* Capture / Home shockwave rings & spark bursts */}
        {bursts.map((burst) => (
          <div key={burst.id} className="pointer-events-none absolute inset-0 z-30">
            {burst.shockwave && (
              <span
                className="absolute w-14 h-14 rounded-full border-[3px] animate-shockwave"
                style={{
                  left: `${(burst.x / vb) * 100}%`,
                  top: `${(burst.y / vb) * 100}%`,
                  borderColor: burst.color,
                }}
              />
            )}
            {Array.from({ length: 14 }).map((_, i) => {
              const ang = (i * Math.PI * 2) / 14;
              const dist = 38 + (i % 3) * 20;
              return (
                <span
                  key={i}
                  className="absolute w-2.5 h-2.5 rounded-full animate-burst-pop"
                  style={
                    {
                      left: `${(burst.x / vb) * 100}%`,
                      top: `${(burst.y / vb) * 100}%`,
                      backgroundColor: i % 2 === 0 ? burst.color : '#f5b942',
                      '--tx': `${Math.cos(ang) * dist}px`,
                      '--ty': `${Math.sin(ang) * dist}px`,
                    } as React.CSSProperties
                  }
                />
              );
            })}
          </div>
        ))}

        {/* Floating emoji reactions */}
        <ReactionOverlay reactions={reactions} />
      </div>
      </div>
    </div>
  );
}
