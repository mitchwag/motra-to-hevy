// Normalised Motra-name key -> Hevy exercise title, for names whose words genuinely differ.
// Anything not here still goes through fuzzy matching; entries whose Hevy title isn't in the user's
// library are ignored. Add more via PR once real Motra names show up (normalizeName(...).key is the key).
import { normalizeName } from './match.js';

const PAIRS = [
  ['Military Press (Barbell)', 'Overhead Press (Barbell)'],
  ['Military Press (Dumbbell)', 'Overhead Press (Dumbbell)'],
  ['Standing Overhead Press', 'Overhead Press (Barbell)'],
  ['Back Squat', 'Squat (Barbell)'],
  ['Barbell Back Squat', 'Squat (Barbell)'],
];

export const ALIASES = Object.fromEntries(PAIRS.map(([from, to]) => [normalizeName(from).key, to]));
