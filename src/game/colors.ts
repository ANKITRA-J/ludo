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

// Crisp classic Ludo colors — unmistakable against white tiles and wells,
// balanced like a real painted board (no muddy dark tint, no neon glow).
export const PLAYER_COLORS: readonly PlayerColorTheme[] = [
  classicColor('ruby', 'Red', '#e03e3e', '#f06e6e', '#a62424'),
  classicColor('emerald', 'Green', '#2ea44f', '#57c274', '#1d6e34'),
  classicColor('amber', 'Yellow', '#f0cb2d', '#f7dd63', '#b8940e'),
  classicColor('sapphire', 'Blue', '#3289e6', '#61a9f5', '#1d5ca3'),
  classicColor('amethyst', 'Purple', '#8e44c9', '#b275e3', '#5c268a'),
  classicColor('coral', 'Orange', '#e8832a', '#f5a65b', '#a85712'),
  classicColor('teal', 'Teal', '#1ca3b5', '#52cad9', '#106975'),
  classicColor('rose', 'Pink', '#d9488a', '#ed7cb0', '#912356'),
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
