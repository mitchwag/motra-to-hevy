# Motra → Hevy

A static Next.js site that imports a Motra workout export (`.xlsx` or `.csv`) into Hevy through the
[Hevy API](https://developers.hevy.com). It runs entirely in the browser: your API key and workout data are only ever
sent to `api.hevyapp.com`. There is no server.

```
npm install
npm run dev     # http://localhost:3000
npm test        # Vitest
npm run build   # static export to ./out
```

Deployed by `.github/workflows/pages.yml` (`BASE_PATH=/<repo>`). Hevy's API needs a Hevy Pro account.

## Libraries

[read-excel-file](https://www.npmjs.com/package/read-excel-file) (.xlsx), [PapaParse](https://www.papaparse.com) (.csv),
[react-dropzone](https://react-dropzone.js.org) (drag and drop, whole page), Tailwind CSS, Vitest.
The domain logic is in `lib/` (`motra` parsing, `match` exercise matching, `payload` Hevy payloads, `hevy` API client).

## Privacy

The production build ships a `Content-Security-Policy` meta tag with `connect-src https://api.hevyapp.com`, so even a
compromised dependency cannot send your key or workouts elsewhere from the page. (`worker-src blob:` is allowed because
read-excel-file parses in a web worker.) "Remember key" stores the key in `localStorage`; it is off by default.

## Edge cases handled

| Problem | Handling |
| --- | --- |
| Exercise names differ (`Machine Seated Chest Press` vs `Chest Press (Machine)`) | Normalised and fuzzy-matched against your Hevy library; Motra-style equipment-first names are reordered; a small alias table covers known differences |
| Ambiguous equipment variants (Barbell vs Dumbbell) | Never auto-picked: marked "check" and must be confirmed |
| No match | Pick manually, create a custom exercise (type/equipment/muscle prefilled from the export), or skip |
| Choices | Remembered in `localStorage`; exportable/importable as JSON |
| Units | lb/ft/seconds read from the header; converted to kg/meters |
| Timestamps without a timezone | Interpreted in a zone you choose (DST-aware); missing end time estimated |
| Hevy exercise types | Fields Hevy can't store for a type (e.g. weight on `reps_only`) are dropped with a warning; sets that become empty are skipped |
| Duplicates | Workouts starting within 2 minutes of an existing or previously imported one are flagged |
| Failures | Each workout imports with its own button and Retry. 429s are retried with backoff. A POST is never blindly retried after a network error or 5xx, because it may have been created |
| No undo | Hevy's API has no delete endpoint; the bulk import asks for confirmation |

## Known gaps

Supersets and rest times are not mapped; Motra's "Effort" column is ignored (it isn't RPE); Motra's negative weights on assisted
machines are sent as assistance weight on Hevy's assisted exercises (and dropped with a warning elsewhere); the alias table was built from one real export. Everything was tested against mocked
Hevy responses and the documented schema, not a live account, so try one workout first (or "Download payloads (dry run)").
