import type { ClientAction, PlayerProfile, RoomConfig, RoomState } from '../src/types/game';
import { REACTION_EMOJIS } from '../src/game/colors.ts';
import { findPlayerSeat } from '../src/game/roomEngine.ts';

export function cleanConfig(input: Partial<RoomConfig>, base?: RoomConfig): RoomConfig | undefined {
  if (!input || typeof input !== 'object') return;
  const { seatsPerBoard, tokensPerPlayer, turnTimerSec, diceMode, boardCount } = { ...base, ...input };
  if (boardCount !== 1 || !seatsPerBoard || ![2, 4, 6, 8].includes(seatsPerBoard) ||
      (tokensPerPlayer !== 2 && tokensPerPlayer !== 4) || !turnTimerSec || ![15, 20, 30].includes(turnTimerSec) ||
      (diceMode !== 'classic' && diceMode !== 'balanced')) return;
  return { boardCount, seatsPerBoard, tokensPerPlayer, turnTimerSec, diceMode, allowThreeSixesPenalty: true };
}

export function cleanProfile(p: PlayerProfile): PlayerProfile | undefined {
  if (!p || typeof p.clientId !== 'string' || !/^lk_[a-f0-9]{16}$/.test(p.clientId) ||
      typeof p.name !== 'string' || typeof p.emoji !== 'string') return;
  return { clientId: p.clientId, name: p.name.trim().slice(0, 18), emoji: p.emoji.slice(0, 12) || '😀' };
}

// Never trust a client-supplied actor, chat role, position, proof or timer.
export function readAction(raw: ClientAction, state: RoomState, clientId: string): ClientAction | undefined {
  if (!raw || typeof raw !== 'object') return;
  const seat = findPlayerSeat(state, clientId)?.seat;
  const spectator = state.spectators.find(s => s.clientId === clientId);
  const member = spectator ?? seat;
  if (!member) return;
  const isSpectator = !!spectator || seat?.status === 'left' || seat?.status === 'kicked';
  const sender = { senderClientId: clientId, senderName: member.name, senderEmoji: member.emoji, isSpectator };
  switch (raw.type) {
    case 'CHAT': {
      const text = raw.message?.text;
      if (typeof text !== 'string' || !text.trim()) return;
      return { type: raw.type, message: { ...sender, kind: 'chat', id: crypto.randomUUID(),
        colorIndex: isSpectator ? undefined : seat?.colorIndex, text: text.trim().slice(0, 180), timestamp: Date.now() } };
    }
    case 'REACTION': {
      const r = raw.reaction;
      if (typeof r?.id !== 'string' || !r.id.startsWith(clientId + '_') || r.id.length > 80 ||
          !REACTION_EMOJIS.some(e => e === r.emoji)) return;
      return { type: raw.type, reaction: { ...sender, emoji: r.emoji, id: r.id, boardId: 0, timestamp: Date.now() } };
    }
    case 'CLAIM_SEAT':
      if (Number.isInteger(raw.seatIndex)) return { type: raw.type, boardId: 0, seatIndex: raw.seatIndex,
        profile: { clientId, name: member.name, emoji: member.emoji } };
      return;
    case 'UPDATE_CONFIG': {
      const config = cleanConfig(raw.config, state.config);
      if (config) return { type: raw.type, clientId, config };
      return;
    }
    case 'BECOME_SPECTATOR':
    case 'START_MATCH':
    case 'REMATCH':
      return { type: raw.type, clientId };
    case 'LEAVE_ROOM':
      return { type: raw.type, clientId, voluntary: true };
    case 'KICK_PLAYER':
      if (Number.isInteger(raw.targetSeatIndex) &&
          (raw.vote === undefined || raw.vote === 'add' || raw.vote === 'remove')) {
        return {
          type: raw.type,
          clientId,
          boardId: 0,
          targetSeatIndex: raw.targetSeatIndex,
          ...(raw.vote ? { vote: raw.vote } : {}),
        };
      }
      return;
    case 'ROLL_DICE':
      if (typeof raw.clientNonce === 'string' && /^[a-f0-9]{24}$/.test(raw.clientNonce)) {
        return { type: raw.type, clientId, boardId: 0, turnId: raw.turnId, clientNonce: raw.clientNonce };
      }
      return;
    case 'MOVE_TOKEN':
      if (Number.isInteger(raw.tokenIndex)) {
        return { type: raw.type, clientId, boardId: 0, turnId: raw.turnId, tokenIndex: raw.tokenIndex };
      }
  }
}
