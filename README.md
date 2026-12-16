# Motra → Hevy

A static page that imports a Motra CSV export into Hevy through the [Hevy API](https://developers.hevy.com).
It runs entirely in the browser: your CSV and your API key go only to `api.hevyapp.com` (Hevy sends permissive CORS
headers, so no proxy is needed). No build step, no dependencies, no analytics; a CSP meta tag restricts the page to
`connect-src https://api.hevyapp.com`.

You need Hevy Pro (the API key is a Pro feature): <https://developers.hevy.com/api-key>.

## Run

```sh
npm run serve        # python3 -m http.server on :8080, serving ./site
npm test             # node:test, no dependencies
```

Modules are ES modules, so open it over http (not `file://`). `.github/workflows/pages.yml` deploys `site/` to
GitHub Pages: enable *Settings → Pages → Source: GitHub Actions*.

## How it works

1. **Connect**: validates the key, then downloads your whole exercise library (100/page) and existing workouts (10/page).
2. **Parse** the Motra block format (`<title>` / `Workout Start` / `Workout End` / `All Sets` / header / set rows),
   following the layout handled by [LiftShift's parser](https://github.com/aree6/LiftShift/blob/main/frontend/utils/csv/motraParser.ts).
   Columns come from the header row when recognisable, positional otherwise. Raw values are kept so units and time zone can be
   changed in the UI. The "What the parser saw" panel shows delimiter, header, column map, units and the first lines, which is
   what to look at if an export doesn't parse.
3. **Match exercises** (the hard part, below).
4. **Preview** every workout with warnings, then import sequentially. "Download payloads" gives the exact JSON without sending anything.

## Exercise matching

Hevy names are `Bench Press (Barbell)`; Motra (and everyone else) may say `Barbell Bench Press`, `Bench press`, `DB bench`,
`Pull-Ups`. Matching is deliberately conservative:

- Names are normalised: case/accents, plural stemming (`Triceps`/`Tricep`), spacing (`Pull Down`/`Pulldown`),
  abbreviations (`DB`, `BB`, `RDL`, `OHP`), and **equipment is pulled out as a separate feature** wherever it appears in the name.
- Equal normalised word-sets = **exact** (`Barbell Bench Press` = `Bench Press (Barbell)`). `Pushdown` ≠ `Pressdown` (both exist in Hevy).
- Otherwise a fuzzy score (word overlap + equipment agreement). A bare name like `Lat Pulldown` fits Cable, Machine and Band
  variants equally, so it is **never auto-accepted**: it's pre-selected (barbell > dumbbell > cable > …) and flagged *check*.
- Nothing flagged *check* or *no match* can be imported until you pick a Hevy exercise, create a custom one, or skip it.
  Your decisions are stored in `localStorage` and can be exported/imported as JSON, which is how coverage grows without needing
  a catalogue of every Motra exercise name. Extra synonyms go in `site/js/aliases.js`.

## Edge cases handled

| Case | Behaviour |
|---|---|
| Export has no timezone | Interpreted in a chosen IANA zone (default: your browser's), DST-aware, converted to UTC |
| `lbs` vs `kg`, distance `m/km/mi/yd/ft` | Read from header (`Weight (lbs)`), overridable; Hevy gets kg and whole metres |
| Logged data doesn't fit the Hevy exercise type (reps on a duration exercise) | Dropped fields are listed per workout as warnings |
| Empty sets (all zero) | Skipped by default (toggle) |
| Missing/invalid `Workout End` | Estimated from set durations and flagged (Hevy requires an end time) |
| Bodyweight (weight 0) | Sent as `null`, not `0` |
| Duplicates on re-import | Hevy has no dedupe: start times within 2 min of an existing workout, or one imported from this browser, are unchecked and flagged |
| Can't undo | Hevy's API has no DELETE for workouts. Confirm dialog + "Only newest" for a trial run |
| Rate limits | 429 retried with backoff; `POST /v1/workouts` is capped at 1000/24h per account |
| Network failure mid-POST | Not retried (could create a duplicate); import stops and asks you to reconnect, which reloads existing workouts |
| Custom exercises | Created lazily at import with type/equipment inferred from the data; muscle group defaults to `other` |
| Set notes | Mapped to Hevy `pinned_notes` on the exercise |
| CSV quirks | BOM, CRLF, quoted commas, `;`/tab delimiters, decimal commas, `mm:ss` durations |

## Known gaps

- **Only synthetic test data.** The parser was written from the LiftShift layout and a synthetic fixture
  (`test/fixture.js`), not a real Motra file. If your export doesn't parse or a column lands wrong, open the parser panel;
  adding a real (anonymised) export to `test/` would be the best next step.
- Supersets and per-set rest times aren't mapped. Rest isn't in the Hevy API, and superset structure isn't known to be in the export.
- Set types (warm-up/drop/failure) are only read if the set table has a `Type` column; RPE only from an `RPE` column and only Hevy's accepted values (6–10 in halves).
- The Hevy docs' spec is the source of truth for payloads (`https://developers.hevy.com/openapi.json`); the client was
  tested against mocks and the documented schema, not a live account.
