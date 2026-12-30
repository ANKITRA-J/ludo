const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_PUBLIC_ORIGIN = 'https://loduking.vercel.app';

export function generateRoomCode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return out;
}

export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

/**
 * Always generate clean shareable invite links pointing to the live origin
 * (e.g. https://loduking.vercel.app/?room=XXXXXX). If someone tests locally via
 * 127.0.0.1 or localhost, keep same-origin so multi-tab local dev works seamlessly;
 * non-http origins fall back to https://loduking.vercel.app.
 */
export function buildInviteUrl(roomCode: string): string {
  const code = normalizeRoomCode(roomCode);
  const envOrigin = import.meta.env.VITE_PUBLIC_ORIGIN as string | undefined;
  let origin = DEFAULT_PUBLIC_ORIGIN;
  if (envOrigin && envOrigin.startsWith('http')) {
    origin = envOrigin.replace(/\/+$/, '');
  } else if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
    origin = window.location.origin;
  }
  const url = new URL('/', origin);
  url.searchParams.set('room', code);
  return url.toString();
}

export function readRoomCodeFromUrl(): string | null {
  try {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('room');
    if (code) {
      const clean = normalizeRoomCode(code);
      return clean.length >= 4 ? clean : null;
    }
  } catch {
    // ignore
  }
  return null;
}

export function setRoomCodeInUrl(roomCode: string | null): void {
  try {
    const url = new URL(window.location.href);
    if (roomCode) {
      url.searchParams.set('room', normalizeRoomCode(roomCode));
    } else {
      url.searchParams.delete('room');
    }
    window.history.replaceState({}, '', url.toString());
  } catch {
    // ignore
  }
}
