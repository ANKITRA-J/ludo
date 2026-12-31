import { useEffect, useRef, useState } from 'react';
import { Smile } from 'lucide-react';
import { getSeatColor, REACTION_EMOJIS } from '../game/colors';
import type { ReactionMessage } from '../types/game';

interface ReactionsBarProps {
  onSend: (emoji: string) => void;
}

export function ReactionsBar({ onSend }: ReactionsBarProps) {
  const [open, setOpen] = useState(false);

  const picker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!picker.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div ref={picker} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Send reaction"
        aria-expanded={open}
        title="React"
        className={`reaction-toggle ${
          open ? 'ring-2 ring-white/25' : ''
        }`}
      >
        <Smile className="w-[18px] h-[18px]" />
      </button>

      {open && (
        <div className="reaction-menu absolute bottom-[calc(100%+6px)] right-0 p-1.5 rounded-full apple-glass flex items-center gap-0.5 animate-toast-in z-40">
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

// Spectators on desktop have a separate space by the chat panel.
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
