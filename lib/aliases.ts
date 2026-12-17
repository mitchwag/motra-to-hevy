// Motra exercise name -> Hevy exercise title, for names whose words genuinely differ.
//
// Motra's exercise names come from its own fixed catalogue, so these apply to every Motra user. Targets are real
// Hevy library titles; an entry whose title isn't in the user's library is ignored. Entries marked `true` are
// judgement calls (a variant mapped to its nearest Hevy exercise): they are pre-selected but still need an
// explicit confirmation. Unmarked entries are straight renames. Anything not listed goes through fuzzy matching.
import { normalizeName, type AliasMap } from "./match";

const PAIRS: [string, string, boolean?][] = [
  // chest
  ["Machine Seated Chest Press", "Chest Press (Machine)"],
  ["Machine Hammer-Grip Seated Chest Press", "Chest Press (Machine)", true],
  ["Cable Chest Press", "Bench Press (Cable)", true],
  ["Machine Fly (Pec Dec)", "Butterfly (Pec Deck)"],
  ["Dumbbell Fly", "Chest Fly (Dumbbell)"],
  ["Cable Fly Low", "Low Cable Fly Crossovers"],
  ["Cable Fly Mid", "Cable Fly Crossovers", true],
  // back
  ["Machine Row", "Seated Row (Machine)"],
  ["Machine Hammer-Grip Row", "Seated Row (Machine)", true],
  ["Cable V-Handle Seated Row", "Seated Cable Row - V Grip (Cable)"],
  ["Cable Lat Pull Down Wide-Grip", "Lat Pulldown (Cable)"],
  ["Cable Lat Pull Down Wide Hammer", "Lat Pulldown (Cable)", true],
  ["Cable Lat Pull Down V-Grip (Narrow Hammer)", "Lat Pulldown - Close Grip (Cable)"],
  ["Machine Lat Pull Down Wide-Grip", "Lat Pulldown (Machine)"],
  ["Cable Bar Straight Arm Pull Down", "Straight Arm Lat Pulldown (Cable)"],
  ["Machine Assisted Pull-Up", "Pull Up (Assisted)"],
  ["Machine Assisted Chin-Up", "Chin Up (Assisted)"],
  ["Machine Assisted Dip", "Triceps Dip (Assisted)", true],
  // shoulders
  ["Machine Shoulder Press", "Seated Shoulder Press (Machine)"],
  ["Machine Hammer-Grip Shoulder Press", "Seated Shoulder Press (Machine)", true],
  ["Barbell Overhead Press / Military Press", "Overhead Press (Barbell)"],
  ["Military Press (Barbell)", "Overhead Press (Barbell)"],
  ["Military Press (Dumbbell)", "Overhead Press (Dumbbell)"],
  ["Standing Overhead Press", "Overhead Press (Barbell)"],
  // arms
  ["Machine Tricep Extension", "Triceps Extension (Machine)"],
  ["Cable Rope Tricep Pushdown / Extension", "Triceps Rope Pushdown"],
  ["Cable Bar Tricep Pushdown / Extension", "Triceps Pushdown"],
  ["Cable V-Bar Tricep Pushdown / Extension", "Triceps Pushdown"],
  ["Cable Rope Overhead Tricep Extension Low", "Overhead Triceps Extension (Cable)"],
  ["Cable Rope Overhead Tricep Extension High", "Overhead Triceps Extension (Cable)"],
  ["Cable Rope Bicep Curl", "Rope Cable Curl"],
  ["Cable Bar Bicep Curl", "Bicep Curl (Cable)"],
  ["Cable Single-Arm Bicep Curl", "Single Arm Curl (Cable)"],
  ["Machine Alternate Arm Curl", "Bicep Curl (Machine)"],
  ["Machine Hammer-Grip Preacher Curl", "Preacher Curl (Machine)", true],
  ["Cable Reverse-Grip Curl Bar", "Reverse Curl (Cable)"],
  ["Barbell Reverse-Grip Curl", "Reverse Curl (Barbell)"],
  ["EZ-Bar Reverse-Grip Bicep Curls", "Reverse Curl (Barbell)", true],
  ["EZ-Bar Bicep Curl", "EZ Bar Biceps Curl"],
  ["EZ-Bar Skull Crusher", "Skullcrusher (Barbell)", true],
  ["Dumbbell Reverse-Grip Forearm Curl", "Reverse Wrist Curl (Dumbbell)"],
  ["Dumbbell Reverse-Grip Bicep Curl", "Reverse Curl (Dumbbell)"],
  ["Dumbbell Incline Bicep Curl", "Seated Incline Curl (Dumbbell)"],
  ["Single Dumbbell Overhead Tricep Extension", "Triceps Extension (Dumbbell)", true],
  // legs / glutes / core
  ["Back Squat", "Squat (Barbell)"],
  ["Barbell Back Squat", "Squat (Barbell)"],
  ["Hack Squat (Facing Out)", "Hack Squat (Machine)", true],
  ["Machine Leg Press (Moving Chair)", "Leg Press Horizontal (Machine)", true],
  ["Leg / Hamstring Curl Seated", "Seated Leg Curl (Machine)"],
  ["Machine Leg / Hamstring Curl Prone", "Lying Leg Curl (Machine)"],
  ["Machine Hip Thrust (Glute Bridge)", "Hip Thrust (Machine)"],
  ["Machine Ab Crunch", "Crunch (Machine)"],
];

export const ALIASES: AliasMap = Object.fromEntries(
  PAIRS.map(([from, to, approx]) => [normalizeName(from).key, { title: to, approx: !!approx }]),
);
