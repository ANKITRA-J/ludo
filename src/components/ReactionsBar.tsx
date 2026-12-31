import { useState } from 'react';
import { Smile } from 'lucide-react';
import { getSeatColor, REACTION_EMOJIS } from '../game/colors';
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

// Desktop bubbles live outside the board. Keep only the latest reaction in
// each seat's slot so a burst cannot cover a neighboring player or the die.
export function ReactionBubble({ reaction, colorIndex }: { reaction: ReactionMessage; colorIndex?: number }) {
  const color = colorIndex === undefined ? '#c4d2fa' : getSeatColor(colorIndex).light;
  return (
    <div className="reaction-bubble pointer-events-none flex items-center gap-2 max-w-full rounded-full pl-2 pr-3 py-1 bg-[#1b1d22] border"
      data-reaction={reaction.senderClientId} style={{ borderColor: color + '88', color }}>
      <span className="text-2xl leading-tight">{reaction.emoji}</span>
      <span className="truncate text-xs font-semibold">{reaction.senderName}</span>
      {reaction.isSpectator && <span aria-label="Spectator">👁</span>}
    </div>
  );
}
