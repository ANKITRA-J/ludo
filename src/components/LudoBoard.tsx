import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BoardState, ReactionMessage } from '../types/game';
import { getBoardGeometry } from '../game/boardGeometry';
import { BoardBase, BoardTrack } from './BoardSurface';
import { getSeatColor } from '../game/colors';
import { animateMove } from './animateMove';
import { layoutTokens } from '../game/tokenLayout';
import { Dice3D } from './Dice3D';
import { ReactionOverlay } from './ReactionsBar';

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
  reactions?: ReactionMessage[];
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
  reactions = [],
}: LudoBoardProps) {
  const geom = useMemo(() => getBoardGeometry(board.seatsPerBoard), [board.seatsPerBoard]);
  const boardHostRef = useRef<HTMLDivElement | null>(null);
  const [boardSidePx, setBoardSidePx] = useState<number | null>(null);
  const arenaRingRef = useRef<SVGCircleElement | null>(null);
  const badgeRingRefs = useRef<Map<number, SVGCircleElement>>(new Map());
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

  // Center 3D Dice Arena dimensions scaled accurately for 2P/4P vs 6P vs 8P!
  const arenaR = geom.seatsPerBoard === 8 ? 86 : geom.seatsPerBoard === 6 ? 72 : 54;
  const arenaDiameterPct = ((arenaR * 2) / geom.viewBoxSize) * 100;
  const arenaRingCirc = 2 * Math.PI * (arenaR + 5);

  useLayoutEffect(() => {
    if (board.status !== 'playing') return;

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

  const isOpeningBaseSix =
    isMyTurnToMove &&
    board.diceValue === 6 &&
    Boolean(activeSeat && board.legalMoves.every((idx) => activeSeat.tokens[idx] === -1));

  const legalSet = useMemo(
    () => new Set(isMyTurnToMove ? board.legalMoves : []),
    [isMyTurnToMove, board.legalMoves],
  );

  // Keep the die inside its arena, including on narrow phones.
  const resolvedSide = boardSidePx ?? 520;
  const arenaPx = Math.max(26, Math.round((resolvedSide - 16) * (arenaDiameterPct / 100)));
  const cubePx = Math.round(arenaPx * (geom.isClassicSquare ? 0.64 : 0.54));

  const forcedMove = board.autoPlayPendingAtMs !== null && board.legalMoves.length === 1;
  const diceLabel =
    board.status === 'finished' || dieSpinning || requestingRoll || forcedMove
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

  const vb = geom.viewBoxSize;

  return (
    <div ref={boardHostRef} className="w-full h-full flex items-center justify-center min-w-0 min-h-0">
      <div
        className="relative aspect-square select-none flex items-center justify-center rounded-[1.6rem] p-2 neon-frame"
        style={
          boardSidePx
            ? { width: `${boardSidePx}px`, height: `${boardSidePx}px` }
            : { width: 'min(100%, 100%)', aspectRatio: '1 / 1' }
        }
      >
      {/* Inlaid matte slate-obsidian board surface */}
      <div className="relative aspect-square w-full h-full rounded-[1.2rem] overflow-hidden bg-[#0b1022] board-inlay">
        <svg
          viewBox={`0 0 ${vb} ${vb}`}
          className="w-full h-full block"
          role="group"
          aria-label={`${board.seatsPerBoard}-player Ludo board`}
        >
          <BoardBase geom={geom} boardId={board.boardId} />

          {/* Sculpted Enamel Home Yards */}
          {geom.yards.map((yard) => {
            const seat = board.seats[yard.seatIndex];
            const color = getSeatColor(yard.colorIndex);
            const isActive = board.status === 'playing' && board.turnSeatIndex === yard.seatIndex;
            const isEmpty = !seat;
            const isKicked = seat?.status === 'kicked' || seat?.status === 'left';

            return (
              <g className="home-yard" key={`yard-${yard.seatIndex}`} opacity={isEmpty || isKicked ? 0.66 : 1}>
                {yard.innerBox ? (
                  <>
                    <rect
                      x={yard.polygon[0].x}
                      y={yard.polygon[0].y}
                      width={360}
                      height={360}
                      fill={`url(#enamel-${board.boardId}-${yard.seatIndex})`}
                    />
                    <rect
                      x={yard.polygon[0].x + 4}
                      y={yard.polygon[0].y + 4}
                      width="352" height="352" rx="6" fill="none"
                      stroke={color.primary} strokeWidth="3" opacity={isActive ? 1 : 0.55}
                    />
                    {/* Recessed dark obsidian velvet well card */}
                    <rect
                      x={yard.innerBox.x}
                      y={yard.innerBox.y}
                      width={yard.innerBox.size}
                      height={yard.innerBox.size}
                      rx={yard.innerBox.rx + 4}
                      fill="#090e20"
                      stroke={color.primary}
                      strokeWidth="3"
                    />
                    <rect
                      x={yard.innerBox.x - 10}
                      y={yard.innerBox.y - 10}
                      width={yard.innerBox.size + 20}
                      height={yard.innerBox.size + 20}
                      rx={yard.innerBox.rx + 12}
                      fill="none"
                      stroke={color.light}
                      strokeWidth="7"
                      opacity={isActive ? 0.95 : 0}
                    />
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
                      fill="#090e20"
                      stroke={isActive ? color.light : color.primary}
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

          <BoardTrack geom={geom} boardId={board.boardId} />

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

            {/* Contact shadow */}
            <circle r={arenaR + 13} cy="4" fill="rgba(0,0,0,0.42)" />
            {/* Die rim */}
            <circle
              r={arenaR + 9}
              fill={`url(#rim-${board.boardId})`}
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
                key={board.turnDeadlineMs}
                className="turn-ring"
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
                      key={board.turnDeadlineMs}
                      className="turn-ring"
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
                  fill="#11182e"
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

          {/* The outer group owns each confirmed position during animation. */}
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
                  <ellipse cy={r * 0.55} rx={r * 0.98} ry={r * 0.66} fill="#000" opacity=".56" />
                  <circle r={r * 1.4} fill={`url(#halo-${board.boardId}-${tok.seatIndex})`} />
                  {isLegal && !forcedMove && (
                    <circle
                      cx="0"
                      cy="0"
                      r={r + 8}
                      fill="none"
                      stroke="#fff7a0"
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
                      stroke={col.light}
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
                    stroke={isLegal && !forcedMove ? '#fff7a0' : '#06091c'}
                    strokeWidth={isLegal && !forcedMove ? 3.5 : 1.5}
                  />

                  {/* Glossy domed enamel body */}
                  <circle cx="0" cy="-0.5" r={r - 2.8} fill={`url(#pawn-dome-${board.boardId}-${tok.seatIndex})`} />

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

                  {isLegal && <circle cx="0" cy="0" r={Math.max(r + 10, 30 / tok.scale)} fill="transparent" />}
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
            accentColor={activeColor.light}
            canRoll={isMyTurnToRoll}
            onRoll={onRollDice}
            arenaPx={arenaPx}
            cubePx={cubePx}
            statusLabel={arenaPx < 62 || positions.some(t => t.progress === geom.winProgress)
              ? undefined : diceLabel}
          />
        </div>

        <div ref={effectsRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-25" />

        {/* Floating emoji reactions */}
        <ReactionOverlay reactions={reactions} />
      </div>
      </div>
    </div>
  );
}
