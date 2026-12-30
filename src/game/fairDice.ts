/**
 * Provably Fair Commit-Reveal Dice Generator
 * - Uses Web Crypto SHA-256 + CSPRNG (crypto.getRandomValues)
 * - Unbiased rejection sampling (zero modulo bias)
 * - Neither the host nor the rolling player can predict or manipulate the roll!
 */

const UINT32_LIMIT = 4294967292; // largest multiple of 6 <= 2^32

export function generateSeed(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(input: string): Promise<string> {
  const enc = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createRollCommitment(): Promise<{ seed: string; commitHash: string }> {
  const seed = generateSeed(16);
  const commitHash = await sha256Hex(seed);
  return { seed, commitHash };
}

/**
 * Derive a provably uniform die value in 1..6 from hostSeed + clientNonce + seatIndex + rollSeq
 * using rejection sampling across SHA-256 32-bit chunks (re-hashing if needed).
 * Per-seat domain separation keeps each player's random roll stream completely independent.
 */
export async function computeFairDieRoll(
  hostSeed: string,
  clientNonce: string,
  rollSeq: number,
  seatIndex = 0,
): Promise<number> {
  for (let attempt = 0; attempt < 16; attempt++) {
    const hex = await sha256Hex(`${hostSeed}:${clientNonce}:${seatIndex}:${rollSeq}:${attempt}`);
    for (let offset = 0; offset <= hex.length - 8; offset += 8) {
      const val = parseInt(hex.slice(offset, offset + 8), 16) >>> 0;
      if (val < UINT32_LIMIT) {
        return (val % 6) + 1;
      }
    }
  }
  const arr = new Uint32Array(1);
  do {
    crypto.getRandomValues(arr);
  } while (arr[0] >= UINT32_LIMIT);
  return (arr[0] % 6) + 1;
}

export async function verifyRollRecord(record: {
  hostSeed: string;
  commitHash: string;
  clientNonce: string;
  rollSeq: number;
  seatIndex?: number;
  value: number;
}): Promise<{ commitOk: boolean; valueOk: boolean; recomputedValue: number; recomputedCommit: string }> {
  const recomputedCommit = await sha256Hex(record.hostSeed);
  const recomputedValue = await computeFairDieRoll(
    record.hostSeed,
    record.clientNonce,
    record.rollSeq,
    record.seatIndex ?? 0,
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
  } while (arr[0] >= UINT32_LIMIT);
  return (arr[0] % 6) + 1;
}
