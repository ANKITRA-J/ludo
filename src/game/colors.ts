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

function calmColor(id: string, name: string, primary: string, light: string, dark: string): PlayerColorTheme {
  return { id, name, primary, light, dark, soft: primary + '22', glow: primary + '3d', text: light, ring: primary };
}

// Restful, desaturated matte jewel palette — clearly distinct across 8 players
// without fluorescent neon glare or eye strain on dark mode.
export const PLAYER_COLORS: readonly PlayerColorTheme[] = [
  calmColor('ruby', 'Coral', '#c45c67', '#de8b94', '#6d2f36'),
  calmColor('emerald', 'Sage', '#499477', '#78ba9f', '#25503f'),
  calmColor('amber', 'Amber', '#c49a47', '#dfbe7a', '#6b511f'),
  calmColor('sapphire', 'Slate Blue', '#517ec0', '#81a6db', '#284369'),
  calmColor('amethyst', 'Plum', '#886bb4', '#ad95d1', '#483566'),
  calmColor('coral', 'Terracotta', '#c2714a', '#dd9877', '#693922'),
  calmColor('teal', 'Teal', '#428e9f', '#75b5c4', '#204d57'),
  calmColor('rose', 'Rose', '#b0648b', '#ce8dae', '#5d3148'),
];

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

export function pickRandomEmoji(exclude?: Set<string>): string {
  const pool = exclude ? AVATAR_EMOJIS.filter((e) => !exclude.has(e)) : [...AVATAR_EMOJIS];
  const list = pool.length > 0 ? pool : [...AVATAR_EMOJIS];
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return list[buf[0] % list.length];
}
