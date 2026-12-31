import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BoardState } from '../types/game';
import { getBoardGeometry } from '../game/boardGeometry';
import { BoardSurface } from './BoardSurface';
import { getSeatColor } from '../game/colors';
import { animateMove } from './animateMove';
import { layoutTokens } from '../game/tokenLayout';
import { Dice3D } from './Dice3D';

interface LudoBoardProps {
  board: BoardState;
  myClientId: string;
  clockOffsetMs: number;
  dieSpinning: boolean;
  requestingRoll: boolean;
  onRollSettled: () => void;
  turnTimerSec: number;
  onRollDice: () => void;
  onMoveToken: (tokenIndex: number) => void;
}

export function LudoBoard({
  board,
  myClientId,
  clockOffsetMs,
  dieSpinning,
  requestingRoll,
  onRollSettled,
  turnTimerSec,
  onRollDice,
  onMoveToken,
}: LudoBoardProps) {
  const geom = useMemo(() => getBoardGeometry(board.seatsPerBoard), [board.seatsPerBoard]);
  const boardHostRef = useRef<HTMLDivElement | null>(null);
  const [boardSidePx, setBoardSidePx] = useState<number | null>(null);
  const arenaRingRef = useRef<SVGCircleElement | null>(null);
  const tokenElsRef = useRef<Map<string, SVGGElement>>(new Map());
  const effectsRef = useRef<HTMLDivElement>(null);
  const positions = useMemo(() => layoutTokens(board, geom), [board.seats, geom]);
  const previousMove = useRef({ seq: board.moveSeq, positions });
  const stopMove = useRef<ReturnType<typeof animateMove>>(undefined);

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

  useLayoutEffect(() => {
    const previous = previousMove.current;
    previousMove.current = { seq: board.moveSeq, positions };
    if (board.moveSeq === previous.seq) return;
    const from = stopMove.current?.() ?? previous.positions;
    stopMove.current = undefined;
    const move = board.lastMove;
    // Reconnects, missed moves and background tabs should show the latest positions immediately.
    if (!move || move.moveSeq !== previous.seq + 1 || move.moveSeq !== board.moveSeq ||
        !effectsRef.current || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        Date.now() + clockOffsetMs - move.timestamp > 1200) return;
    const color = getSeatColor(board.seats[move.seatIndex]?.colorIndex ?? 0);
    stopMove.current = animateMove(move, geom, from, positions, tokenElsRef.current, effectsRef.current, color.light);
  }, [board.moveSeq, board.lastMove, board.seats, clockOffsetMs, geom, positions]);

  useLayoutEffect(() => () => {
    stopMove.current?.();
    stopMove.current = undefined;
  }, []);

  const activeSeat = board.seats[board.turnSeatIndex];
  const activeColor = getSeatColor(activeSeat?.colorIndex ?? 0);

  const vbMin = geom.center.x - geom.viewportRadius;
  const vb = geom.viewportRadius * 2;
  const arenaR = geom.arenaRadius;
  const arenaDiameterPct = ((arenaR * 2) / vb) * 100;
  const arenaRingCirc = 2 * Math.PI * (arenaR + 5);

  useLayoutEffect(() => {
    if (board.status !== 'playing') return;

    const tick = () => {
      const rem = Math.max(0, board.turnDeadlineMs - (Date.now() + clockOffsetMs));
      const ratio = Math.min(1, rem / (turnTimerSec * 1000));
      const stroke = ratio > 0.45 ? activeColor.light : ratio > 0.2 ? '#F59E0B' : '#EF4444';

      const ar = arenaRingRef.current;
      if (ar) {
        ar.setAttribute('stroke-dashoffset', (arenaRingCirc * (1 - ratio)).toFixed(2));
        ar.setAttribute('stroke', stroke);
      }
    };
    tick();
    const timer = window.setInterval(tick, 150);
    return () => clearInterval(timer);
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

  const legalSet = useMemo(
    () => new Set(isMyTurnToMove ? board.legalMoves : []),
    [isMyTurnToMove, board.legalMoves],
  );

  const resolvedSide = boardSidePx ?? 520;
  const arenaPx = Math.max(26, Math.round(resolvedSide * arenaDiameterPct / 100));
  const cubePx = Math.round(arenaPx * (geom.isClassicSquare ? 0.65 : 0.59));
  const forcedMove = board.autoPlayPendingAtMs !== null && board.legalMoves.length === 1;

  const renderTokens = useMemo(() => {
    const move = board.lastMove;
    const priority = (token: typeof positions[number]) => {
      if (token.seatIndex === board.turnSeatIndex && legalSet.has(token.tokenIndex)) return 3;
      if (move && ((token.seatIndex === move.seatIndex && token.tokenIndex === move.tokenIndex) ||
          move.captured.some(c => c.seatIndex === token.seatIndex && c.tokenIndex === token.tokenIndex))) return 2;
      return token.seatIndex === board.turnSeatIndex ? 1 : 0;
    };
    return [...positions].sort((a, b) => priority(a) - priority(b));
  }, [positions, board.turnSeatIndex, board.lastMove, legalSet]);

  // Use a stable primitive so a new seat array on each network tick does
  // not cause every track tile to render again.
  const occupiedMask = board.seats.reduce((mask, seat, i) => seat ? mask | (1 << i) : mask, 0);
  const { x: cx, y: cy } = geom.center;
  return (
    <div ref={boardHostRef} className="w-full h-full flex items-center justify-center min-w-0 min-h-0">
      <div
        className="board-face relative shrink-0 select-none"
        style={{ width: resolvedSide, height: resolvedSide }}
      >
        <svg viewBox={`${vbMin} ${vbMin} ${vb} ${vb}`} className="w-full h-full block"
          role="group" aria-label={`${board.seatsPerBoard}-player Ludo board`}>
          <BoardSurface geom={geom} boardId={board.boardId}
            tokensPerPlayer={board.tokensPerPlayer} occupiedMask={occupiedMask} />
          <g transform={`translate(${cx} ${cy}) rotate(-90)`}>
            <circle r={arenaR + 9} fill={`url(#well-${board.boardId})`} />
            <circle r={arenaR + 5} fill="none" stroke="#364258" strokeWidth="5" />
            {board.status === 'playing' && (
              <circle ref={arenaRingRef} className="turn-ring" r={arenaR + 5} fill="none"
                strokeWidth="5" strokeLinecap="round" strokeDasharray={arenaRingCirc} />
            )}
          </g>

          {renderTokens.map((tok) => {
            const seat = board.seats[tok.seatIndex];
            if (!seat) return null;
            const col = getSeatColor(seat.colorIndex);
            const isLegal = tok.seatIndex === board.turnSeatIndex && legalSet.has(tok.tokenIndex);
            const isAutoTarget =
              !isLegal && !dieSpinning && !forcedMove &&
              board.autoPlayPendingAtMs !== null &&
              tok.seatIndex === board.turnSeatIndex &&
              board.autoPlayTokenIndex === tok.tokenIndex;
            const r = geom.tokenRadius;
            // Keep adjacent choices independently tappable, including pieces in a stack.
            let hitRadius = Math.max(r * tok.scale + 6, 22 * vb / resolvedSide);
            if (isLegal) {
              for (const other of positions) {
                if (other === tok || other.seatIndex !== tok.seatIndex || !legalSet.has(other.tokenIndex)) continue;
                hitRadius = Math.min(hitRadius, Math.hypot(tok.x - other.x, tok.y - other.y) / 2);
              }
            }
            return (
              <g
                key={tok.key}
                className="token-node"
                transform={`translate(${tok.x} ${tok.y}) scale(${tok.scale})`}
                data-token={tok.key}
                data-progress={tok.progress}
                role={isLegal ? 'button' : undefined}
                tabIndex={isLegal ? 0 : undefined}
                aria-label={`${seat.name}, piece ${tok.tokenIndex + 1}`}
                style={{ cursor: isLegal ? 'pointer' : 'default', pointerEvents: isLegal ? 'auto' : 'none' }}
                onKeyDown={(e) => {
                  if (isLegal && !e.repeat && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    e.stopPropagation();
                    onMoveToken(tok.tokenIndex);
                  }
                }}
                onClick={(e) => {
                  if (isLegal) {
                    e.stopPropagation();
                    onMoveToken(tok.tokenIndex);
                  }
                }}
              >
                <g ref={(el) => {
                  if (el) tokenElsRef.current.set(tok.key, el);
                  else tokenElsRef.current.delete(tok.key);
                }}>
                  <ellipse pointerEvents="none" cy={r * 0.87} rx={r * 0.95} ry={r * 0.29} fill="#081127" opacity=".32" />
                  {((isLegal && !forcedMove) || isAutoTarget) && (
                    <g fill="none" pointerEvents="none" className={isLegal ? 'animate-token-ring' : undefined}>
                      <circle r={r * 1.27} stroke="#10182a" strokeWidth="6.5" />
                      <circle r={r * 1.27} stroke={isLegal ? '#fff2a2' : col.light} strokeWidth="3.6" />
                    </g>
                  )}
                  <use href={`#pawn-${board.boardId}-${seat.colorIndex}`} transform={`scale(${r / 24})`} pointerEvents="none" />
                  {isLegal && <circle r={hitRadius / tok.scale} fill="transparent" />}
                </g>
              </g>
            );
          })}
        </svg>

        {/* Center die */}
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full z-20"
          style={{
            width: `${arenaPx}px`,
            height: `${arenaPx}px`,
          }}
        >
          <Dice3D
            value={board.diceValue ?? board.fairnessLog.at(-1)?.value ?? null}
            spinning={dieSpinning}
            requesting={requestingRoll}
            onRollSettled={onRollSettled}
            rollSeq={board.rollSeq}
            canRoll={isMyTurnToRoll}
            onRoll={onRollDice}
            arenaPx={arenaPx}
            cubePx={cubePx}
          />
        </div>

        <div ref={effectsRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-25" />
      </div>
    </div>
  );
}
