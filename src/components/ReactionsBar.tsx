import { useState } from 'react';
import { Smile } from 'lucide-react';
import { REACTION_EMOJIS } from '../game/colors';
import type { ReactionMessage } from '../types/game';

interface ReactionsBarProps {
  onSend: (emoji: string) => void;
}

export function ReactionsBar({ onSend }: ReactionsBarProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Send reaction"
        title="React"
        className={`w-9 h-9 rounded-full apple-pill flex items-center justify-center text-white/75 hover:text-white transition cursor-pointer ${
          open ? 'ring-2 ring-white/25' : ''
        }`}
      >
        <Smile className="w-[18px] h-[18px]" />
      </button>

      {open && (
        <div className="absolute bottom-11 right-0 p-1.5 rounded-full apple-glass flex items-center gap-0.5 animate-toast-in z-40">
          {REACTION_EMOJIS.slice(0, 6).map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                onSend(emoji);
                setOpen(false);
              }}
              aria-label={`React ${emoji}`}
              className="w-8 h-8 rounded-full text-lg flex items-center justify-center hover:bg-white/12 active:scale-125 transition cursor-pointer"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReactionOverlay({ reactions }: { reactions: ReactionMessage[] }) {
  if (reactions.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden z-30">
      {reactions.map((r) => (
        <div
          key={r.id}
          className="absolute bottom-4 flex flex-col items-center animate-reaction-rise"
          style={
            {
              left: `${(r.xSeed * 100).toFixed(1)}%`,
              '--drift': `${((r.xSeed - 0.5) * 44).toFixed(0)}px`,
            } as React.CSSProperties
          }
        >
          <span className="text-3xl drop-shadow-[0_6px_12px_rgba(0,0,0,0.65)]">{r.emoji}</span>
          <span className="mt-0.5 px-2 py-0.5 rounded-full bg-black/75 text-[10px] font-semibold text-white whitespace-nowrap border border-white/15 backdrop-blur-md flex items-center gap-1">
            <span>{r.senderName}</span>
            {r.isSpectator && <span className="text-[9px] text-teal-300">👁</span>}
          </span>
        </div>
      ))}
    </div>
  );
}
