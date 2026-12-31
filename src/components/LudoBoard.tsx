import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BoardState } from '../types/game';
import { getBoardGeometry } from '../game/boardGeometry';
import { BoardBase, BoardTrack } from './BoardSurface';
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

  const vpPad = !geom.isClassicSquare && geom.outerRimRadius ? (geom.seatsPerBoard === 6 ? 438 : 458) : geom.viewBoxSize / 2;
  const vbMin = geom.center.x - vpPad;
  const vb = vpPad * 2;

  // Center 3D Dice Arena dimensions scaled accurately to the active viewport crop!
  const arenaR = geom.seatsPerBoard === 8 ? 86 : geom.seatsPerBoard === 6 ? 72 : 54;
  const arenaDiameterPct = ((arenaR * 2) / vb) * 100;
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

  const framePadding = geom.isClassicSquare ? 6 : 0;
  const resolvedSide = boardSidePx ?? 520;
  const arenaPx = Math.max(26, Math.round((resolvedSide - framePadding) * (arenaDiameterPct / 100)));
  const cubePx = Math.round(arenaPx * (geom.isClassicSquare ? 0.64 : 0.56));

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

  const isRadial = !geom.isClassicSquare;

  // Exact geometric incenter inset so white inner triangle keeps an even colored frame on all 3 sides
  const insetTriangle = (pts: Array<{ x: number; y: number }>, d: number) => {
    const [a, b, c] = pts;
    const len = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(q.x - p.x, q.y - p.y);
    const la = len(b, c), lb = len(a, c), lc = len(a, b);
    const ix = (la * a.x + lb * b.x + lc * c.x) / (la + lb + lc);
    const iy = (la * a.y + lb * b.y + lc * c.y) / (la + lb + lc);
    const inradius = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / (la + lb + lc);
    const frac = Math.min(0.45, d / Math.max(1, inradius));
    return pts.map(p => `${(p.x + (ix - p.x) * frac).toFixed(2)},${(p.y + (iy - p.y) * frac).toFixed(2)}`).join(' ');
  };

  return (
    <div ref={boardHostRef} className="w-full h-full flex items-center justify-center min-w-0 min-h-0">
      <div
        className={`relative aspect-square select-none flex items-center justify-center ${
          isRadial ? '' : 'rounded-[1rem] sm:rounded-[1.25rem] p-[3px] bg-[#1e2430] shadow-[0_14px_34px_-12px_rgba(0,0,0,0.65)]'
        }`}
        style={
          boardSidePx
            ? { width: `${boardSidePx}px`, height: `${boardSidePx}px` }
            : { width: 'min(100%, 100%)', aspectRatio: '1 / 1' }
        }
      >
      <div
        className={`relative aspect-square w-full h-full overflow-hidden ${
          isRadial ? '' : 'rounded-[0.8rem] sm:rounded-[1rem] bg-white'
        }`}
      >
        <svg
          viewBox={`${vbMin} ${vbMin} ${vb} ${vb}`}
          className="w-full h-full block"
          role="group"
          aria-label={`${board.seatsPerBoard}-player Ludo board`}
        >
          <BoardBase geom={geom} boardId={board.boardId} />

          {/* Crisp classic Home Yards — bold solid color with pure white inner well */}
          {geom.yards.map((yard) => {
            const seat = board.seats[yard.seatIndex];
            const color = getSeatColor(yard.colorIndex);
            const isActive = board.status === 'playing' && board.turnSeatIndex === yard.seatIndex;
            const isEmpty = !seat;
            const isKicked = seat?.status === 'kicked' || seat?.status === 'left';

            return (
              <g className="home-yard" key={`yard-${yard.seatIndex}`} opacity={isEmpty || isKicked ? 0.55 : 1}>
                {yard.innerBox ? (
                  <>
                    <rect
                      x={yard.polygon[0].x}
                      y={yard.polygon[0].y}
                      width={360}
                      height={360}
                      fill={color.primary}
                      stroke="#1f2937"
                      strokeWidth="2.4"
                    />
                    <rect
                      x={yard.innerBox.x}
                      y={yard.innerBox.y}
                      width={yard.innerBox.size}
                      height={yard.innerBox.size}
                      rx={20}
                      fill="#ffffff"
                      stroke={isActive ? '#111827' : '#1f2937'}
                      strokeWidth={isActive ? 4.5 : 2.4}
                    />
                    {isActive && (
                      <rect
                        x={yard.innerBox.x + 6}
                        y={yard.innerBox.y + 6}
                        width={yard.innerBox.size - 12}
                        height={yard.innerBox.size - 12}
                        rx={14}
                        fill="none"
                        stroke={color.primary}
                        strokeWidth="4"
                        strokeOpacity="0.55"
                      />
                    )}
                  </>
                ) : (
                  <>
                    <path
                      d={yard.pathD ?? ''}
                      fill={color.primary}
                      stroke="#1f2937"
                      strokeWidth="2.6"
                      strokeLinejoin="round"
                    />
                    <polygon
                      points={insetTriangle(yard.polygon, geom.seatsPerBoard === 6 ? 25 : 18)}
                      fill="#ffffff"
                      stroke="#1f2937"
                      strokeWidth={isActive ? 3.5 : 2}
                      strokeLinejoin="round"
                    />
                    {isActive && (
                      <polygon
                        points={insetTriangle(yard.polygon, geom.seatsPerBoard === 6 ? 31 : 23)}
                        fill="none"
                        stroke={color.primary}
                        strokeWidth="3.2"
                        strokeOpacity="0.45"
                        strokeLinejoin="round"
                      />
                    )}
                  </>
                )}

                {/* Minimal subtle ring slots on classic square boards only (clean open white triangle on radial!) */}
                {yard.innerBox && yard.slots.slice(0, board.tokensPerPlayer).map((slot, sIdx) => (
                  <circle
                    key={`ped-${yard.seatIndex}-${sIdx}`}
                    cx={slot.x}
                    cy={slot.y}
                    r={geom.yardTokenRadius + 5}
                    fill="#f8fafc"
                    stroke={color.primary}
                    strokeWidth="2.2"
                  />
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
                r={arenaR + 10}
                fill="none"
                stroke={activeColor.light}
                strokeWidth="5"
                className="animate-arena-pulse"
              />
            )}

            <circle r={arenaR + 8} fill="#141820" stroke="#1f2937" strokeWidth="2.5" />
            <circle r={arenaR} fill={`url(#arena-well-${board.boardId})`} />

            <circle
              r={arenaR + 4}
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="4.5"
            />
            {board.status === 'playing' && (
              <circle
                key={board.turnDeadlineMs}
                className="turn-ring"
                ref={arenaRingRef}
                r={arenaR + 4}
                fill="none"
                stroke={activeColor.light}
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray={arenaRingCirc}
                strokeDashoffset={0}
                transform="rotate(-90)"
              />
            )}
          </g>

          {/* On-board Nameplate Tabs (radial 6P/8P) or clean corner badges (classic 2P/4P) */}
          {geom.yards.map((yard) => {
            const seat = board.seats[yard.seatIndex];
            if (!seat) return null;
            const col = getSeatColor(yard.colorIndex);
            const isActive = board.status === 'playing' && board.turnSeatIndex === yard.seatIndex;
            if (isRadial) {
              const N = geom.seatsPerBoard;
              // Tangential to the yard's flat outer edge (matches classic polygon tabs)
              const angleDeg = (yard.seatIndex + 0.5) * (360 / N);
              const norm = ((angleDeg % 360) + 360) % 360;
              const flip = norm > 90 && norm < 270;
              const textAngle = flip ? norm + 180 : norm;
              const tabW = N === 6 ? 136 : 98;
              const tabH = N === 6 ? 28 : 24;
              const isLight = col.id === 'amber';
              return (
                <g
                  key={`badge-${yard.seatIndex}`}
                  transform={`translate(${yard.badgePos.x},${yard.badgePos.y}) rotate(${textAngle})`}
                  opacity={seat.status === 'kicked' || seat.status === 'left' ? 0.45 : 1}
                >
                  <rect
                    x={-tabW / 2}
                    y={-tabH / 2}
                    width={tabW}
                    height={tabH}
                    rx={8}
                    fill={col.primary}
                    stroke={isActive ? '#ffffff' : '#1f2937'}
                    strokeWidth={isActive ? 3.5 : 2}
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={N === 6 ? 14 : 11.5}
                    fontWeight="800"
                    fill={isLight ? '#1a1d24' : '#ffffff'}
                  >
                    {seat.status === 'kicked' ? 'Out' : seat.status === 'left' ? 'Left' : seat.name.slice(0, N === 6 ? 11 : 8)}
                  </text>
                  {seat.missedTurns > 0 && seat.status === 'active' && (
                    <g transform={`translate(${tabW / 2 - 4},${-tabH / 2 + 2})`}>
                      <circle r="9" fill={seat.missedTurns >= 2 ? '#dc2626' : '#d97706'} stroke="#fff" strokeWidth="1.5" />
                      <text textAnchor="middle" dominantBaseline="central" fontSize="10" fontWeight="800" fill="#fff">
                        {seat.missedTurns}
                      </text>
                    </g>
                  )}
                </g>
              );
            }
            const r = 21;
            const circ = 2 * Math.PI * (r + 4);
            return (
              <g key={`badge-${yard.seatIndex}`} transform={`translate(${yard.badgePos.x},${yard.badgePos.y})`}>
                {isActive && (
                  <>
                    <circle r={r + 6} fill="#141820" opacity="0.95" />
                    <circle r={r + 3.5} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="3.5" />
                    <circle
                      key={board.turnDeadlineMs}
                      className="turn-ring"
                      ref={(el) => {
                        if (el) badgeRingRefs.current.set(yard.seatIndex, el);
                        else badgeRingRefs.current.delete(yard.seatIndex);
                      }}
                      r={r + 3.5}
                      fill="none"
                      stroke={activeColor.light}
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeDasharray={circ}
                      strokeDashoffset={0}
                      transform="rotate(-90)"
                    />
                  </>
                )}
                <circle
                  r={r}
                  fill="#ffffff"
                  stroke={isActive ? col.dark : col.primary}
                  strokeWidth={2.5}
                  opacity={seat.status === 'kicked' ? 0.45 : 1}
                />
                <text textAnchor="middle" dominantBaseline="central" fontSize={20}>
                  {seat.status === 'kicked' ? '🚫' : seat.status === 'left' ? '🚪' : seat.emoji}
                </text>
                {seat.missedTurns > 0 && seat.status === 'active' && (
                  <g transform={`translate(${r * 0.72},${-r * 0.72})`}>
                    <circle
                      r="9"
                      fill={seat.missedTurns >= 2 ? '#dc2626' : '#d97706'}
                      stroke="#fff"
                      strokeWidth="1.6"
                    />
                    <text textAnchor="middle" dominantBaseline="central" fontSize="10" fontWeight="800" fill="#fff">
                      {seat.missedTurns}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Iconic Classic Ludo Teardrop Pin Pawns */}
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
            const headY = -r * 0.3;
            const tipY = r * 0.92;
            const pinPath = `M 0 ${tipY} C ${-r * 0.34} ${r * 0.36} ${-r * 0.86} ${r * 0.06} ${-r * 0.86} ${headY} A ${r * 0.86} ${r * 0.86} 0 1 1 ${r * 0.86} ${headY} C ${r * 0.86} ${r * 0.06} ${r * 0.34} ${r * 0.36} 0 ${tipY} Z`;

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
                  {/* Tiny grounded tip dot only — no muddy blob shadow */}
                  <ellipse cx="0" cy={tipY + 0.5} rx={r * 0.34} ry={r * 0.14} fill="#000" opacity=".24" />
                  {isLegal && !forcedMove && (
                    <circle
                      cx="0"
                      cy={headY}
                      r={r * 1.16}
                      fill="none"
                      stroke="#111827"
                      strokeWidth="3.5"
                      strokeDasharray="6 4"
                      className="animate-token-ring"
                    />
                  )}
                  {isAutoTarget && (
                    <circle
                      cx="0"
                      cy={headY}
                      r={r * 1.12}
                      fill="none"
                      stroke={col.primary}
                      strokeWidth="3"
                      strokeDasharray="5 3"
                    />
                  )}
                  {/* Outer crisp white map-pin body */}
                  <path
                    d={pinPath}
                    fill="#ffffff"
                    stroke={isLegal && !forcedMove ? '#f59e0b' : '#1f2937'}
                    strokeWidth={isLegal && !forcedMove ? 2.8 : 1.7}
                    strokeLinejoin="round"
                  />
                  {/* Bold solid colored circular pin head */}
                  <circle
                    cx="0"
                    cy={headY}
                    r={r * 0.54}
                    fill={col.primary}
                    stroke={col.dark}
                    strokeWidth="1.2"
                  />
                  {/* Clean subtle specular dot */}
                  <circle cx={-r * 0.16} cy={headY - r * 0.18} r={r * 0.14} fill="#ffffff" opacity="0.65" />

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

      </div>
      </div>
    </div>
  );
}
