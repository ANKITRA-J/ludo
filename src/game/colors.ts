import type { SeatCapacity } from '../types/game';

export interface PlayerColorTheme {
  id: string;
  name: string;
  primary: string;
  light: string;
  dark: string;
  soft: string;
  glow: string;
  text: string;
  ring: string;
}

export const PLAYER_COLORS: readonly PlayerColorTheme[] = [
  {
    id: 'ruby',
    name: 'Ruby',
    primary: '#E04848',
    light: '#FF7D7D',
    dark: '#7F1D1D',
    soft: 'rgba(224, 72, 72, 0.18)',
    glow: 'rgba(224, 72, 72, 0.32)',
    text: '#FCA5A5',
    ring: '#F05A5A',
  },
  {
    id: 'emerald',
    name: 'Emerald',
    primary: '#26A962',
    light: '#5AE095',
    dark: '#0E5530',
    soft: 'rgba(38, 169, 98, 0.18)',
    glow: 'rgba(38, 169, 98, 0.32)',
    text: '#86EFAC',
    ring: '#34C775',
  },
  {
    id: 'amber',
    name: 'Gold',
    primary: '#E09A19',
    light: '#FFD066',
    dark: '#7A4F04',
    soft: 'rgba(224, 154, 25, 0.18)',
    glow: 'rgba(224, 154, 25, 0.32)',
    text: '#FDE047',
    ring: '#F5B942',
  },
  {
    id: 'sapphire',
    name: 'Sapphire',
    primary: '#3584E4',
    light: '#78B7FF',
    dark: '#143F7A',
    soft: 'rgba(53, 132, 228, 0.18)',
    glow: 'rgba(53, 132, 228, 0.32)',
    text: '#93C5FD',
    ring: '#4D97F2',
  },
  {
    id: 'amethyst',
    name: 'Plum',
    primary: '#A152C6',
    light: '#D391F2',
    dark: '#4D1D66',
    soft: 'rgba(161, 82, 198, 0.18)',
    glow: 'rgba(161, 82, 198, 0.32)',
    text: '#E0B4FA',
    ring: '#B66BD9',
  },
  {
    id: 'coral',
    name: 'Coral',
    primary: '#E86A38',
    light: '#FF9E75',
    dark: '#822C0E',
    soft: 'rgba(232, 106, 56, 0.18)',
    glow: 'rgba(232, 106, 56, 0.32)',
    text: '#FDBA74',
    ring: '#F48152',
  },
  {
    id: 'teal',
    name: 'Teal',
    primary: '#1BA396',
    light: '#5ADBD0',
    dark: '#0A4E47',
    soft: 'rgba(27, 163, 150, 0.18)',
    glow: 'rgba(27, 163, 150, 0.32)',
    text: '#5EEAD4',
    ring: '#2BC2B3',
  },
  {
    id: 'rose',
    name: 'Rose',
    primary: '#DC3D78',
    light: '#FF7CAA',
    dark: '#75153A',
    soft: 'rgba(220, 61, 120, 0.18)',
    glow: 'rgba(220, 61, 120, 0.32)',
    text: '#F9A8D4',
    ring: '#EA568D',
  },
] as const;

export function getSeatColorIndex(seatsPerBoard: SeatCapacity, seatIndex: number): number {
  if (seatsPerBoard === 2) {
    // Opposite corners on 4-arm board: Ruby vs Amber
    return seatIndex === 0 ? 0 : 2;
  }
  return seatIndex % PLAYER_COLORS.length;
}

export function getSeatColor(colorIndex: number): PlayerColorTheme {
  return PLAYER_COLORS[Math.abs(colorIndex) % PLAYER_COLORS.length];
}

export const AVATAR_EMOJIS = [
  '👑', '🦁', '🐯', '🦊',
  '🐼', '🐸', '🦄', '🐉',
  '🦅', '🐺', '🐙', '🦈',
  '🔥', '⚡', '💎', '🚀',
  '😎', '🤩', '🥳', '😈',
  '🥷', '🧙', '🤖', '👾',
] as const;

export const REACTION_EMOJIS = ['🔥', '😂', '😱', '👑', '👏', '🎲', '💀', '🎯'] as const;

const PROFILE_KEY = 'loduking_profile_v1';
const CLIENT_ID_KEY = 'loduking_client_id_v1';
const SESSION_EMOJI_KEY = 'loduking_emoji_session_v1';

export function pickRandomEmoji(exclude?: Set<string>): string {
  const pool = exclude ? AVATAR_EMOJIS.filter((e) => !exclude.has(e)) : [...AVATAR_EMOJIS];
  const list = pool.length > 0 ? pool : [...AVATAR_EMOJIS];
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return list[buf[0] % list.length];
}

export function getOrCreateClientId(): string {
  // Use sessionStorage so multiple tabs in the same browser behave as distinct online players
  // while page refreshes preserve the player's identity and seat!
  try {
    const existing = sessionStorage.getItem(CLIENT_ID_KEY);
    if (existing) return existing;
    const id = `lk_${randomHex(8)}`;
    sessionStorage.setItem(CLIENT_ID_KEY, id);
    return id;
  } catch {
    return `lk_${randomHex(8)}`;
  }
}

export function loadSavedProfile(): { name: string; emoji: string } {
  let savedName = '';
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { name?: string };
      if (parsed && typeof parsed.name === 'string') {
        savedName = parsed.name.slice(0, 18);
      }
    }
  } catch {
    // ignore storage errors
  }

  // Randomize emoji PER TAB SESSION so joining from multiple tabs/devices never defaults everyone to the same emoji!
  try {
    const sessionEmoji = sessionStorage.getItem(SESSION_EMOJI_KEY);
    if (sessionEmoji) {
      return { name: savedName, emoji: sessionEmoji };
    }
    const fresh = pickRandomEmoji();
    sessionStorage.setItem(SESSION_EMOJI_KEY, fresh);
    return { name: savedName, emoji: fresh };
  } catch {
    return { name: savedName, emoji: pickRandomEmoji() };
  }
}

export function saveProfile(name: string, emoji: string): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ name: name.trim().slice(0, 18) }));
    sessionStorage.setItem(SESSION_EMOJI_KEY, emoji);
  } catch {
    // ignore
  }
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}
