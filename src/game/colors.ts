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

function classicColor(id: string, name: string, primary: string, light: string, dark: string): PlayerColorTheme {
  return { id, name, primary, light, dark, soft: primary + '26', glow: primary + '55', text: light, ring: primary };
}

// Distinct paint, label and shadow colors for each seat.
export const PLAYER_COLORS: readonly PlayerColorTheme[] = [
  classicColor('ruby', 'Red', '#ed495e', '#ff8894', '#ae1e3c'),
  classicColor('emerald', 'Green', '#13b881', '#55e2ad', '#007658'),
  classicColor('amber', 'Yellow', '#f6bf32', '#ffdc72', '#b97609'),
  classicColor('sapphire', 'Blue', '#3985f4', '#81baff', '#1751b5'),
  classicColor('amethyst', 'Purple', '#9062e8', '#c5a2ff', '#5929b2'),
  classicColor('coral', 'Orange', '#f58034', '#ffb075', '#bf490b'),
  classicColor('teal', 'Teal', '#1eb9d2', '#70e0f3', '#007b98'),
  classicColor('rose', 'Pink', '#e554ab', '#ff9ed4', '#ae2477'),
];

export function getSeatColorIndex(seatsPerBoard: SeatCapacity, seatIndex: number): number {
  if (seatsPerBoard === 2) {
    // Opposite corners on 4-arm board: Ruby vs Gold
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
