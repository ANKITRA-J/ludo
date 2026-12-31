import type { DiceMode } from '../types/game';
import { BASE_ROLL_LIMIT } from '../game/rules';

export function DiceRules({ mode }: { mode?: DiceMode }) {
  return mode === 'balanced' ? (
    <>If all remaining pieces are in base, you’ll roll a 6 within {BASE_ROLL_LIMIT} tries. If a rival lands on or passes your start while you have a piece in base, the chance of a 6 doubles to 1 in 3 for your next roll.</>
  ) : (
    <>Every face has a 1 in 6 chance on every roll.</>
  );
}
