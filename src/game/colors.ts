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

function neonColor(id: string, name: string, primary: string, light: string, dark: string): PlayerColorTheme {
  return { id, name, primary, light, dark, soft: primary + '24', glow: primary + '50', text: light, ring: primary };
}

export const PLAYER_COLORS: readonly PlayerColorTheme[] = [
  neonColor('ruby', 'Ruby', '#ff2857', '#ff8092', '#8e0a3a'),
  neonColor('emerald', 'Emerald', '#00f39a', '#6effc3', '#04644d'),
  neonColor('amber', 'Gold', '#ffca19', '#ffe977', '#975809'),
  neonColor('sapphire', 'Sapphire', '#2885ff', '#79c4ff', '#153cad'),
  neonColor('amethyst', 'Plum', '#9952ff', '#d3a7ff', '#5322ae'),
  neonColor('coral', 'Coral', '#ff661d', '#ffad6c', '#9d2d05'),
  neonColor('teal', 'Cyan', '#00d9ff', '#78f4ff', '#026389'),
  neonColor('rose', 'Rose', '#ff33d4', '#ff9af4', '#99096c'),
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
