import { useLayoutEffect, useRef, useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import type { ChatMessage } from '../types/game';
import { getSeatColor } from '../game/colors';

interface ChatPanelProps {
  messages: ChatMessage[];
  myClientId: string;
  onSend: (text: string) => void;
  onClose?: () => void;
  compactHeader?: boolean;
}

export function ChatPanel({ messages, myClientId, onSend, onClose, compactHeader }: ChatPanelProps) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  // Revealing a roll can insert a line above a newer chat message.
  useLayoutEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length, messages.at(-1)?.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim().slice(0, 180);
    if (!clean) return;
    onSend(clean);
    setDraft('');
  };

  return (
    <div className="flex flex-col h-full apple-glass rounded-[22px] overflow-hidden">
      <div
        className={`flex items-center justify-between border-b border-white/[0.08] shrink-0 ${
          compactHeader ? 'px-4 py-3' : 'px-3.5 py-2.5'
        }`}
      >
        <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
          <MessageSquare className="w-3.5 h-3.5 text-white/60" />
          <span>Chat</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat"
            className="w-6 h-6 rounded-full bg-white/[0.08] hover:bg-white/[0.16] flex items-center justify-center text-white/70 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto slim-scroll p-3 space-y-2">
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center text-[12px] text-white/35 px-4">
            Match events &amp; messages appear here.
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.kind === 'system') {
              return (
                <div
                  key={msg.id}
                  className="text-[11px] leading-snug text-white/48 text-center py-0.5 px-2"
                >
                  {msg.text}
                </div>
              );
            }
            const isMine = msg.senderClientId === myClientId;
            const accent =
              msg.colorIndex !== undefined ? getSeatColor(msg.colorIndex).light : '#f5b942';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                {!isMine && (
                  <span
                    className="text-[10px] font-semibold mb-0.5 px-1 flex items-center gap-1.5"
                    style={{ color: msg.isSpectator ? '#5eead4' : accent }}
                  >
                    <span>{msg.senderEmoji}</span>
                    <span>{msg.senderName}</span>
                    {msg.isSpectator && (
                      <span className="px-1.5 py-[1px] rounded-full bg-teal-400/15 border border-teal-300/25 text-[9px] font-semibold text-teal-200 leading-tight">
                        Spectator
                      </span>
                    )}
                  </span>
                )}
                {isMine && msg.isSpectator && (
                  <span className="text-[9px] font-semibold mb-0.5 px-1.5 py-[1px] rounded-full bg-teal-400/15 border border-teal-300/25 text-teal-200">
                    Spectator
                  </span>
                )}
                <div
                  className={`max-w-[88%] px-2.5 py-1.5 rounded-2xl text-[12px] leading-snug break-words ${
                    isMine
                      ? 'bg-white/[0.16] text-white rounded-br-sm border border-white/[0.12]'
                      : 'bg-black/35 text-white/90 rounded-bl-sm border border-white/[0.06]'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-1.5 p-2 border-t border-white/[0.08] bg-black/20 shrink-0"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={180}
          placeholder="Message…"
          className="flex-1 min-w-0 bg-white/[0.07] focus:bg-white/[0.11] border border-white/[0.08] focus:border-white/25 rounded-full px-3 py-1.5 text-[12px] text-white placeholder:text-white/35 focus:outline-none transition"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          aria-label="Send message"
          className="w-8 h-8 rounded-full bg-white text-[#111113] flex items-center justify-center shrink-0 disabled:opacity-30 hover:brightness-95 active:scale-95 transition cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
}
