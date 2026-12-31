import { useState } from 'react';
import { Check, Copy, Crown, Eye, LogOut, Play, Share2 } from 'lucide-react';
import type { RoomConfig, RoomState, SeatCapacity, TokenCount } from '../types/game';
import { getSeatColor, getSeatColorIndex } from '../game/colors';
import { buildInviteUrl } from '../net/roomUrl';
import { DiceRules } from './DiceRules';

interface LobbyViewProps {
  roomState: RoomState;
  myClientId: string;
  isHost: boolean;
  isSpectator: boolean;
  connectionState: string;
  onClaimSeat: (boardId: number, seatIndex: number) => void;
  onBecomeSpectator: () => void;
  onUpdateConfig: (cfg: Partial<RoomConfig>) => void;
  onStartMatch: () => void;
  onLeave: () => void;
}

export function LobbyView({
  roomState,
  myClientId,
  isHost,
  isSpectator,
  connectionState,
  onClaimSeat,
  onBecomeSpectator,
  onUpdateConfig,
  onStartMatch,
  onLeave,
}: LobbyViewProps) {
  const [copied, setCopied] = useState(false);
  const inviteUrl = buildInviteUrl(roomState.roomCode);
  const board = roomState.boards[0];
  const filled = board.seats.filter((s) => s !== null).length;
  const canStart = filled >= 2;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      window.prompt('Copy invite link:', inviteUrl);
    }
  };

  const shareLink = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'LoduKing', url: inviteUrl });
      } catch {
        // dismissed
      }
    } else {
      void copyLink();
    }
  };

  return (
    <div className="studio-canvas h-dvh w-full flex flex-col overflow-hidden">
      <header className="flex items-center justify-between px-4 sm:px-6 py-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-[10px] bg-white/[0.09] border border-white/[0.14] flex items-center justify-center">
            <Crown className="w-4 h-4 text-[#f5b942]" />
          </div>
          <span className="font-display font-bold text-[17px] text-[#f5f5f7]">LoduKing</span>
          <span
            className={`w-2 h-2 rounded-full ${
              connectionState === 'connected' ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
            }`}
            title={connectionState}
          />
        </div>

        <button
          type="button"
          onClick={onLeave}
          className="px-3 py-1.5 rounded-full apple-pill text-[12px] font-semibold text-white/75 hover:text-white flex items-center gap-1.5 cursor-pointer transition"
        >
          <LogOut className="w-3.5 h-3.5" /> Leave
        </button>
      </header>

      <div className="flex-1 overflow-y-auto slim-scroll px-4 pb-6 flex items-center justify-center">
        <div className="w-full max-w-[540px] apple-glass rounded-[30px] p-5 sm:p-7 space-y-5 my-auto">
          {/* Invite Link Pill */}
          <div className="flex items-center gap-2 p-1.5 pl-3.5 rounded-2xl bg-black/35 border border-white/[0.08]">
            <div className="flex-1 min-w-0 font-mono text-[12px] text-white/75 truncate">
              {inviteUrl}
            </div>
            <button
              type="button"
              onClick={() => void copyLink()}
              className={`px-3.5 py-2 rounded-xl text-[12px] font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                copied
                  ? 'bg-emerald-500 text-black'
                  : 'bg-white/[0.14] hover:bg-white/[0.2] text-white border border-white/[0.1]'
              }`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() => void shareLink()}
              className="p-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white/75 hover:text-white border border-white/[0.08] cursor-pointer shrink-0 transition"
              aria-label="Share link"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-white">
              {filled}/{board.seatsPerBoard} Players
            </span>

            {isHost ? (
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Players"
                  value={roomState.config.seatsPerBoard}
                  onChange={(e) => onUpdateConfig({ seatsPerBoard: Number(e.target.value) as SeatCapacity })}
                  className="bg-white/[0.08] border border-white/[0.08] rounded-xl px-2.5 py-1 text-[12px] font-semibold text-white focus:outline-none cursor-pointer"
                >
                  {[2, 4, 6, 8].map((s) => (
                    <option key={s} value={s}>{s} players</option>
                  ))}
                </select>
                <select
                  aria-label="Pieces per player"
                  value={roomState.config.tokensPerPlayer}
                  onChange={(e) => onUpdateConfig({ tokensPerPlayer: Number(e.target.value) as TokenCount })}
                  className="bg-white/[0.08] border border-white/[0.08] rounded-xl px-2.5 py-1 text-[12px] font-semibold text-white focus:outline-none cursor-pointer"
                >
                  <option value={4}>4 pieces</option>
                  <option value={2}>2 quick</option>
                </select>
              </div>
            ) : (
              <span className="text-[12px] text-white/45">
                {board.tokensPerPlayer} pieces · {roomState.config.turnTimerSec}s
              </span>
            )}
          </div>

          <div className="rounded-2xl bg-black/20 border border-white/[0.08] px-3 py-2.5">
            <div className="flex items-center justify-between text-[12px] font-semibold">
              <span>Dice rules</span>
              {isHost ? (
                <select
                  aria-label="Dice rules"
                  value={roomState.config.diceMode ?? 'classic'}
                  onChange={(e) => onUpdateConfig({ diceMode: e.target.value === 'balanced' ? 'balanced' : 'classic' })}
                  className="bg-white/[0.08] border border-white/[0.08] rounded-xl px-2.5 py-1 cursor-pointer"
                >
                  <option value="balanced">Balanced</option>
                  <option value="classic">Classic</option>
                </select>
              ) : (
                <span className="text-emerald-300">{roomState.config.diceMode === 'balanced' ? 'Balanced' : 'Classic'}</span>
              )}
            </div>
            <p className="mt-1.5 text-[12px] text-white/65">
              <DiceRules mode={roomState.config.diceMode} />
            </p>
          </div>

          {/* Seat Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            {board.seats.map((seat, sIdx) => {
              const col = getSeatColor(getSeatColorIndex(board.seatsPerBoard, sIdx));
              const isMeHere = seat?.clientId === myClientId;
              return (
                <button
                  key={sIdx}
                  type="button"
                  disabled={Boolean(seat && !isMeHere)}
                  onClick={() => {
                    if (!seat) onClaimSeat(board.boardId, sIdx);
                  }}
                  className={`p-2.5 rounded-2xl border text-left flex items-center gap-2.5 transition ${
                    seat
                      ? isMeHere
                        ? 'bg-white/[0.12] border-white/25'
                        : 'bg-white/[0.06] border-white/[0.07] cursor-default'
                      : 'bg-black/20 border-dashed border-white/[0.14] hover:bg-white/[0.08] hover:border-white/25 cursor-pointer'
                  }`}
                >
                  <div
                    className="w-9 h-9 rounded-full flex items-center justify-center text-lg shrink-0"
                    style={{
                      backgroundColor: seat ? col.soft : 'transparent',
                      border: `2px solid ${col.light}`,
                    }}
                  >
                    {seat ? (
                      seat.emoji
                    ) : (
                      <span className="text-sm font-semibold" style={{ color: col.light }}>
                        +
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold text-white truncate">
                      {seat ? seat.name : 'Open'}
                    </div>
                    <div className="text-[11px] font-medium" style={{ color: seat ? 'rgba(255,255,255,0.48)' : col.text }}>
                      {seat ? (seat.clientId === roomState.hostClientId ? 'Host' : col.name) : col.name}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {(roomState.spectators.length > 0 || !isSpectator) && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.07] text-[12px]">
              <div className="flex flex-wrap items-center gap-1.5 text-white/50">
                <Eye className="w-3.5 h-3.5" />
                <span>{roomState.spectators.length} watching</span>
                {roomState.spectators.map((sp) => (
                  <span
                    key={sp.clientId}
                    className="px-2 py-0.5 rounded-full bg-white/[0.08] text-white/85 text-[11px] font-medium"
                  >
                    {sp.emoji} {sp.name}
                  </span>
                ))}
              </div>
              {!isSpectator && (
                <button
                  type="button"
                  onClick={onBecomeSpectator}
                  className="text-[12px] font-medium text-white/50 hover:text-white cursor-pointer"
                >
                  Spectate
                </button>
              )}
            </div>
          )}

          {isHost ? (
            <button
              type="button"
              disabled={!canStart}
              onClick={onStartMatch}
              className="apple-primary-btn w-full py-3.5 rounded-2xl font-display font-semibold text-[15px] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              {canStart ? 'Start Match' : 'Waiting for 1 more player…'}
            </button>
          ) : (
            <div className="text-center py-2.5 text-[13px] font-medium text-white/50">
              Waiting for host to start…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
