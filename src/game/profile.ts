import { pickRandomEmoji } from './colors';

const PROFILE_KEY = 'loduking_profile_v1';
const CLIENT_ID_KEY = 'loduking_client_id_v1';
const SESSION_EMOJI_KEY = 'loduking_emoji_session_v1';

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
