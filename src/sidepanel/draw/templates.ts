/**
 * Draw-to-find's symbol prototypes and the matcher the panel runs on them.
 *
 * The prototypes are real human drawings: for each symbol, a handful of
 * representative samples distilled from the Detexify training data (ODbL –
 * see docs/symbol-index-licences.md) by scripts/generate-draw-prototypes.mjs
 * and committed as src/assets/draw-prototypes.json. Every prototype class
 * is also in the text-search index, so anything drawable is searchable,
 * with the same insert commands, glyphs and names. The matching itself is
 * in matcher.ts. This module is lazy-loaded (with its data) on first use
 * of the draw region.
 */
import prototypeData from '../../assets/draw-prototypes.json';
import { createMatcher } from './matcher';
import type { PrototypeEntry } from './matcher';

export type { DrawCandidate, DrawRecognition } from './matcher';

// The tunables live in matching-policy.ts and are re-exported here for the
// module's consumers.
export {
  NO_MATCH_THRESHOLD,
  CONFIDENT_THRESHOLD,
  CONFIDENT_MARGIN,
  MAX_CANDIDATES,
} from './matching-policy';

/**
 * The dataset's ODbL attribution notice. Exported and attached to the live
 * interface (see draw-find.ts) so it survives into the shipped bundle – a
 * static JSON import is tree-shaken to the fields actually referenced.
 */
export const DATA_NOTICE: string = prototypeData.sources;

const matcher = createMatcher(prototypeData.entries as PrototypeEntry[]);

/** Precompile the prototype clouds (idempotent). */
export const warmUp = matcher.warmUp;

/**
 * Rank the drawable symbols against a drawing. No candidates means "no
 * close match": nothing scored below the no-match threshold. Otherwise the
 * top MAX_CANDIDATES, weaker runners-up included – the ranking, not an
 * absolute score, is what the candidate list presents – plus the count of
 * plausible matches for the status line and the confidence verdict.
 */
export const recogniseStrokes = matcher.recognise;
