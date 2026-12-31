import type { RollAssist } from '../types/game';

const UINT32_RANGE = 2 ** 32;
const encoder = new TextEncoder();

export function generateSeed(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createRollCommitment(): Promise<{ seed: string; commitHash: string }> {
  const seed = generateSeed(16);
  const commitHash = await sha256Hex(seed);
  return { seed, commitHash };
}

/**
 * Replay a roll from the committed seed, player nonce, seat, sequence and
 * announced rule. Classic and unassisted rolls have six equal outcomes.
 */
export async function computeFairDieRoll(
  hostSeed: string,
  clientNonce: string,
  rollSeq: number,
  seatIndex = 0,
  assist?: RollAssist,
): Promise<number> {
  if (assist === 'base') return 6;
  // Crossing uses 15 equally likely slots. Faces 1–5 get two each, and
  // the remaining five slots give a six. Discard incomplete groups.
  const slots = assist === 'crossing' ? 15 : 6;
  const limit = UINT32_RANGE - UINT32_RANGE % slots;
  // Big-endian words preserve existing records without a hex round trip.
  // Always retry from the recorded inputs, even if every word is rejected.
  for (let attempt = 0; ; attempt++) {
    const input = encoder.encode(`${hostSeed}:${clientNonce}:${seatIndex}:${rollSeq}:${attempt}`);
    const words = new DataView(await crypto.subtle.digest('SHA-256', input));
    for (let offset = 0; offset < words.byteLength; offset += 4) {
      const val = words.getUint32(offset);
      if (val >= limit) continue;
      const slot = val % slots;
      if (assist !== 'crossing') return slot + 1;
      return slot < 10 ? slot % 5 + 1 : 6;
    }
  }
}

export async function verifyRollRecord(record: {
  hostSeed: string;
  commitHash: string;
  clientNonce: string;
  rollSeq: number;
  seatIndex?: number;
  assist?: RollAssist;
  value: number;
}): Promise<{ commitOk: boolean; valueOk: boolean; recomputedValue: number; recomputedCommit: string }> {
  const recomputedCommit = await sha256Hex(record.hostSeed);
  const recomputedValue = await computeFairDieRoll(
    record.hostSeed,
    record.clientNonce,
    record.rollSeq,
    record.seatIndex ?? 0,
    record.assist,
  );
  return {
    commitOk: recomputedCommit === record.commitHash,
    valueOk: recomputedValue === record.value,
    recomputedValue,
    recomputedCommit,
  };
}

/** Synchronous fast unbiased CSPRNG roll (used strictly if subtle crypto unavailable) */
export function csprngDieFallback(): number {
  const arr = new Uint32Array(1);
  do {
    crypto.getRandomValues(arr);
  } while (arr[0] >= UINT32_RANGE - UINT32_RANGE % 6);
  return (arr[0] % 6) + 1;
}
