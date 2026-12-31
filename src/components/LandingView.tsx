import { useState } from 'react';
import { ArrowRight, Crown, Eye, Link2 } from 'lucide-react';
import type { PlayerProfile, RoomConfig, SeatCapacity, TokenCount, TurnTimerSeconds } from '../types/game';
import { AVATAR_EMOJIS } from '../game/colors';
import { normalizeRoomCode } from '../net/roomUrl';
import { sfx } from '../audio/sfx';

interface LandingViewProps {
  profile: PlayerProfile;
  pendingRoomCode: string | null;
  onUpdateProfile: (name: string, emoji: string) => void;
  onCreateRoom: (config: RoomConfig, profile: PlayerProfile) => void;
  onJoinRoom: (roomCode: string, profile: PlayerProfile, wantsSpectate?: boolean) => void;
}

export function LandingView({
  profile,
  pendingRoomCode,
  onUpdateProfile,
  onCreateRoom,
  onJoinRoom,
}: LandingViewProps) {
  const [name, setName] = useState(profile.name);
  const [emoji, setEmoji] = useState(profile.emoji);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

  const [seatsPerBoard, setSeatsPerBoard] = useState<SeatCapacity>(4);
  const [tokensPerPlayer, setTokensPerPlayer] = useState<TokenCount>(4);
  const [turnTimerSec, setTurnTimerSec] = useState<TurnTimerSeconds>(20);

  const [joinCode, setJoinCode] = useState(pendingRoomCode ?? '');
  const [mode, setMode] = useState<'create' | 'join'>(pendingRoomCode ? 'join' : 'create');

  const currentProfile = (): PlayerProfile => {
    const clean = name.trim();
    onUpdateProfile(clean, emoji);
    return { clientId: profile.clientId, name: clean, emoji };
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    sfx.unlock();
    sfx.playUiClick();
    onCreateRoom(
      {
        boardCount: 1,
        seatsPerBoard,
        tokensPerPlayer,
        turnTimerSec,
        allowThreeSixesPenalty: true,
        diceMode: 'balanced',
      },
      currentProfile(),
    );
  };

  const handleJoin = (wantsSpectate = false) => {
    const code = normalizeRoomCode(pendingRoomCode ?? joinCode);
    if (code.length < 4) return;
    sfx.unlock();
    sfx.playUiClick();
    onJoinRoom(code, currentProfile(), wantsSpectate);
  };

  if (pendingRoomCode) {
    return (
      <div className="studio-canvas h-dvh w-full flex items-center justify-center p-4 overflow-y-auto slim-scroll">
        <div className="w-full max-w-[390px] apple-glass rounded-[28px] p-6 sm:p-7">
          <div className="flex flex-col items-center text-center mb-6">
            <BrandMark />
            <div className="mt-4 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.07] border border-white/[0.08] text-white/70 text-xs font-medium">
              <Link2 className="w-3.5 h-3.5" />
              <span className="font-mono font-semibold tracking-wider text-white">{pendingRoomCode}</span>
            </div>
          </div>

          <ProfilePicker
            name={name}
            emoji={emoji}
            showEmojiPicker={showEmojiPicker}
            onToggleEmoji={() => setShowEmojiPicker((v) => !v)}
            onNameChange={(v) => {
              setName(v);
              onUpdateProfile(v, emoji);
            }}
            onEmojiPick={(e) => {
              setEmoji(e);
              setShowEmojiPicker(false);
              onUpdateProfile(name, e);
            }}
          />

          <div className="mt-5 space-y-2">
            <button
              type="button"
              onClick={() => handleJoin(false)}
              className="apple-primary-btn w-full py-3.5 rounded-2xl font-display font-semibold text-[15px] flex items-center justify-center gap-2 cursor-pointer"
            >
              Join Match <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleJoin(true)}
              className="w-full py-2.5 rounded-2xl text-[13px] font-medium text-white/60 hover:text-white hover:bg-white/[0.06] flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" /> Watch live
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="studio-canvas h-dvh w-full flex items-center justify-center p-4 overflow-y-auto slim-scroll relative">
      {/* Ultra-subtle warm ambient halo behind the card */}
      <div className="pointer-events-none fixed top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[520px] rounded-full bg-amber-400/[0.04] blur-3xl" />

      <div className="w-full max-w-[420px] apple-glass rounded-[30px] p-6 sm:p-7 my-auto relative z-10">
        <div className="flex flex-col items-center text-center mb-6">
          <BrandMark />
          <p className="text-[13px] text-white/50 mt-2">
            Online Ludo · up to 8 players · one link
          </p>
        </div>

        <ProfilePicker
          name={name}
          emoji={emoji}
          showEmojiPicker={showEmojiPicker}
          onToggleEmoji={() => setShowEmojiPicker((v) => !v)}
          onNameChange={(v) => {
            setName(v);
            onUpdateProfile(v, emoji);
          }}
          onEmojiPick={(e) => {
            setEmoji(e);
            setShowEmojiPicker(false);
            onUpdateProfile(name, e);
          }}
        />

        {/* Dark Segmented Control */}
        <div className="grid grid-cols-2 p-1 rounded-2xl bg-black/35 border border-white/[0.06] mt-5 mb-5">
          <button
            type="button"
            onClick={() => setMode('create')}
            className={`py-1.5 rounded-xl text-[13px] font-semibold transition cursor-pointer ${
              mode === 'create'
                ? 'bg-white/[0.14] text-white shadow-sm'
                : 'text-white/50 hover:text-white/85'
            }`}
          >
            New Game
          </button>
          <button
            type="button"
            onClick={() => setMode('join')}
            className={`py-1.5 rounded-xl text-[13px] font-semibold transition cursor-pointer ${
              mode === 'join'
                ? 'bg-white/[0.14] text-white shadow-sm'
                : 'text-white/50 hover:text-white/85'
            }`}
          >
            Join Code
          </button>
        </div>

        {mode === 'create' ? (
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1.5 px-0.5">
                <label className="text-[12px] font-semibold text-white/60">Players</label>
                <span className="text-[11px] font-medium text-white/40">
                  {seatsPerBoard === 2
                    ? '1v1 Cross'
                    : seatsPerBoard === 4
                    ? 'Classic Cross'
                    : seatsPerBoard === 6
                    ? 'Hexagon'
                    : 'Octagon'}
                </span>
              </div>
              <div className="grid grid-cols-4 p-1 rounded-2xl bg-black/35 border border-white/[0.06] gap-1">
                {([2, 4, 6, 8] as SeatCapacity[]).map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => setSeatsPerBoard(cap)}
                    className={`py-2 rounded-xl text-[13px] font-semibold transition cursor-pointer ${
                      seatsPerBoard === cap
                        ? 'bg-white/[0.16] text-white shadow-sm'
                        : 'text-white/50 hover:text-white/85'
                    }`}
                  >
                    {cap}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1.5 px-0.5">
                  <label className="text-[12px] font-semibold text-white/60">Pieces each</label>
                </div>
                <div className="grid grid-cols-2 p-1 rounded-2xl bg-black/35 border border-white/[0.06] gap-1">
                  {([4, 2] as TokenCount[]).map((tok) => (
                    <button
                      key={tok}
                      type="button"
                      onClick={() => setTokensPerPlayer(tok)}
                      className={`py-1.5 rounded-xl text-[11px] font-semibold transition cursor-pointer ${
                        tokensPerPlayer === tok
                          ? 'bg-white/[0.16] text-white shadow-sm'
                          : 'text-white/50 hover:text-white/85'
                      }`}
                    >
                      {tok === 4 ? '4 Classic' : '2 Quick'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-white/60 mb-1.5 px-0.5">
                  Turn Timer
                </label>
                <div className="grid grid-cols-3 p-1 rounded-2xl bg-black/35 border border-white/[0.06] gap-0.5">
                  {([15, 20, 30] as TurnTimerSeconds[]).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setTurnTimerSec(sec)}
                      className={`py-1.5 rounded-xl text-[12px] font-semibold transition cursor-pointer ${
                        turnTimerSec === sec
                          ? 'bg-white/[0.16] text-white shadow-sm'
                          : 'text-white/50 hover:text-white/85'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <button
              type="submit"
              className="apple-primary-btn w-full py-3.5 mt-1 rounded-2xl font-display font-semibold text-[15px] flex items-center justify-center gap-2 cursor-pointer"
            >
              Create Match <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        ) : (
          <div className="space-y-3">
            <input
              type="text"
              value={joinCode}
              onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
              placeholder="Room code"
              maxLength={8}
              className="w-full px-4 py-3 rounded-2xl bg-black/35 border border-white/[0.09] focus:border-white/30 focus:bg-black/50 focus:outline-none text-center font-mono text-lg font-bold tracking-[0.22em] text-white uppercase placeholder:text-white/30 placeholder:tracking-normal placeholder:font-sans placeholder:text-sm transition"
            />
            <button
              type="button"
              disabled={joinCode.length < 4}
              onClick={() => handleJoin(false)}
              className="apple-primary-btn w-full py-3.5 rounded-2xl font-display font-semibold text-[15px] flex items-center justify-center gap-2 cursor-pointer"
            >
              Join Match <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={joinCode.length < 4}
              onClick={() => handleJoin(true)}
              className="w-full py-2 rounded-2xl text-[13px] font-medium text-white/55 hover:text-white disabled:opacity-35 flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" /> Spectate
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function BrandMark() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="w-10 h-10 rounded-[13px] bg-white/[0.09] border border-white/[0.14] flex items-center justify-center shadow-[0_8px_20px_-6px_rgba(0,0,0,0.65)]">
        <Crown className="w-5 h-5 text-[#f5b942]" />
      </div>
      <h1 className="font-display font-extrabold text-[28px] text-[#f5f5f7] leading-none">
        LoduKing
      </h1>
    </div>
  );
}

function ProfilePicker({
  name,
  emoji,
  showEmojiPicker,
  onToggleEmoji,
  onNameChange,
  onEmojiPick,
}: {
  name: string;
  emoji: string;
  showEmojiPicker: boolean;
  onToggleEmoji: () => void;
  onNameChange: (val: string) => void;
  onEmojiPick: (val: string) => void;
}) {
  return (
    <div>
      <div className="flex items-center gap-2.5 p-2 rounded-2xl bg-black/35 border border-white/[0.08] focus-within:border-white/25 transition">
        <button
          type="button"
          onClick={onToggleEmoji}
          title="Choose avatar emoji"
          className="w-11 h-11 rounded-xl bg-white/[0.09] hover:bg-white/[0.15] border border-white/[0.1] flex items-center justify-center text-2xl shrink-0 transition active:scale-95 cursor-pointer"
        >
          {emoji}
        </button>
        <input
          type="text"
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          maxLength={18}
          placeholder="Player 1"
          className="flex-1 min-w-0 bg-transparent text-white font-semibold text-[15px] focus:outline-none placeholder:text-white/30"
        />
      </div>

      {showEmojiPicker && (
        <div className="mt-2 p-2 rounded-2xl bg-[#1a1c22]/98 border border-white/[0.1] shadow-2xl grid grid-cols-8 gap-1 animate-toast-in">
          {AVATAR_EMOJIS.map((em) => (
            <button
              key={em}
              type="button"
              onClick={() => onEmojiPick(em)}
              className={`h-8 rounded-lg text-lg flex items-center justify-center transition hover:bg-white/10 cursor-pointer ${
                emoji === em ? 'bg-white/18 ring-1 ring-white/30' : ''
              }`}
            >
              {em}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
