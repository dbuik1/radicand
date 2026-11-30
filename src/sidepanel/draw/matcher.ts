/**
 * Draw-to-find's matcher over a set of prototypes.
 *
 * Matching is two-stage, or a few hundred prototype comparisons per stroke
 * would stall the ink: a coarse 16-point $P pass over every class picks a
 * shortlist, then the full-resolution comparison – aspect-preserved and
 * stretch-invariant, whichever reads better, plus a soft aspect penalty –
 * ranks the shortlist. The panel builds one from the committed prototypes
 * (templates.ts); the accuracy benchmark builds one from the same file or
 * a candidate set, so the figures it reports describe this code. Imports
 * carry their extension so Node can run this module directly.
 */
import { toCloud, cloudDistance, boundingAspect } from './recogniser.ts';
import type { Stroke, Cloud } from './recogniser.ts';
import {
  NO_MATCH_THRESHOLD,
  CONFIDENT_THRESHOLD,
  CONFIDENT_MARGIN,
  MAX_CANDIDATES,
  COARSE_SIZE,
  COARSE_PROTOTYPES,
  SHORTLIST,
  aspectPenalty,
  strokeCountPenalty,
  groupPartners,
  groupAdjacently,
} from './matching-policy.ts';

export interface DrawCandidate {
  /** LaTeX inserted on activation; `#?` marks tab-navigable placeholders. */
  latex: string;
  /** The symbol's character, shown in the candidate row. */
  glyph: string;
  /** Accessible/visible name, matching the search results' naming. */
  name: string;
  /** Match distance – lower is closer; see the thresholds below. */
  score: number;
  /** False when pruning clipped the score (it is then only a lower bound). */
  exact?: boolean;
}

export interface PrototypeEntry {
  c: string;
  g: string;
  n: string;
  /** Prototype drawings, each strokes of [x, y] points on a 0..1000 grid. */
  p: number[][][][];
}

interface CompiledClass {
  latex: string;
  glyph: string;
  name: string;
  coarse: Cloud[];
  /** Aspect-preserving clouds: noise-robust, stretch-intolerant. */
  preserved: Cloud[];
  /** Per-axis-normalised clouds: stretch-invariant. */
  stretched: Cloud[];
  aspects: number[];
  strokeCounts: number[];
}

function compile(entry: PrototypeEntry): CompiledClass {
  const drawings: Stroke[][] = entry.p.map((strokes) =>
    strokes.map((stroke) => stroke.map(([x, y]) => [x!, y!] as const)),
  );
  return {
    latex: entry.c,
    glyph: entry.g,
    name: entry.n,
    coarse: drawings.map((strokes) => toCloud(strokes, 'preserve', COARSE_SIZE)),
    preserved: drawings.map((strokes) => toCloud(strokes, 'preserve')),
    stretched: drawings.map((strokes) => toCloud(strokes, 'stretch')),
    aspects: drawings.map((strokes) => boundingAspect(strokes)),
    strokeCounts: drawings.map((strokes) => strokes.length),
  };
}

export interface DrawRecognition {
  /** Top candidates (at most MAX_CANDIDATES); empty means no close match. */
  candidates: DrawCandidate[];
  /**
   * How many symbols score as plausible, counting exactly-scored ones only
   * – a floor, not a total, and never more than the shortlist.
   */
  matches: number;
  /** The best match is close AND clear of any differently-shaped runner-up. */
  confident: boolean;
}

export interface Matcher {
  /** Precompile the prototype clouds (idempotent). */
  warmUp(): void;
  /** The candidates, match count and confidence the panel shows. */
  recognise(strokes: readonly Stroke[]): DrawRecognition;
  /**
   * The shortlist ranked best first, with no gate applied. Scores past the
   * shown candidates may be clipped lower bounds (`exact: false`).
   */
  rank(strokes: readonly Stroke[]): DrawCandidate[];
  /** Every class in coarse-gate order, best first: the shortlist's source. */
  coarseOrder(strokes: readonly Stroke[]): string[];
}

export function createMatcher(entries: readonly PrototypeEntry[]): Matcher {
  /**
   * Prototype clouds are compiled lazily (~180 ms for 1,360 prototypes):
   * doing it at module evaluation would block the click that opens the draw
   * region, since the dynamic import resolves inside that handler. warmUp()
   * lets the caller spend the cost during idle time instead of on the first
   * stroke.
   */
  let compiledClasses: CompiledClass[] | null = null;
  let compiledByLatex: Map<string, CompiledClass> | null = null;

  function getCompiled(): CompiledClass[] {
    compiledClasses ??= entries.map(compile);
    return compiledClasses;
  }

  function getCompiledByLatex(): Map<string, CompiledClass> {
    compiledByLatex ??= new Map(getCompiled().map((template) => [template.latex, template]));
    return compiledByLatex;
  }

  function coarseGates(strokes: readonly Stroke[]): { template: CompiledClass; gate: number }[] {
    const coarse = toCloud(strokes, 'preserve', COARSE_SIZE);
    return getCompiled()
      .map((template) => ({
        template,
        gate: Math.min(
          ...template.coarse
            .slice(0, COARSE_PROTOTYPES)
            .map((cloud) => cloudDistance(coarse, cloud)),
        ),
      }))
      .sort((a, b) => a.gate - b.gate);
  }

  /**
   * Every drawable symbol ranked against a drawing, unfiltered beyond the
   * coarse shortlist (plus the shortlisted classes' group partners, which
   * are always scored so the adjacency guarantee never lacks a row).
   */
  function rankStrokes(strokes: readonly Stroke[]): DrawCandidate[] {
    if (strokes.length === 0) return [];
    const preserved = toCloud(strokes, 'preserve');
    const stretched = toCloud(strokes, 'stretch');
    const aspect = boundingAspect(strokes);

    const shortlist = coarseGates(strokes).slice(0, SHORTLIST);

    // A grouped class's partners always get scored, even when the coarse
    // gate dropped them – otherwise "the twin is the next row" would have
    // no row to offer.
    const shortlisted = new Set(shortlist.map(({ template }) => template.latex));
    for (const { template } of [...shortlist]) {
      for (const partner of groupPartners(template.latex)) {
        if (shortlisted.has(partner)) continue;
        const partnerClass = getCompiledByLatex().get(partner);
        if (!partnerClass) continue;
        shortlisted.add(partner);
        shortlist.push({ template: partnerClass, gate: Infinity });
      }
    }

    // Rank the shortlist with cross-template pruning: once the displayed top
    // is full, a comparison that cannot enter it is abandoned early (the
    // shortlist arrives best-gate-first, so the bound tightens quickly). The
    // displayed candidates stay exact; a clipped score is only a LOWER
    // bound, so clipped entries are marked inexact and excluded from the
    // plausible-match count (a slight undercount, never an overcount).
    const scores: number[] = [];
    const ranked = shortlist.map(({ template }) => {
      const kept = [...scores].sort((a, b) => a - b);
      const bound = (kept[MAX_CANDIDATES] ?? Infinity) + 0.01;
      let score = Infinity;
      for (let i = 0; i < template.preserved.length; i++) {
        const penalty =
          aspectPenalty(aspect, template.aspects[i]!) +
          strokeCountPenalty(strokes.length, template.strokeCounts[i]!);
        // The penalty is fixed before any distance work, so it tightens the
        // abandon bound: a comparison only matters below bound − penalty.
        const innerBound = bound - penalty;
        if (innerBound <= 0) continue; // cannot enter the displayed top
        // The stretched reading only matters when it beats the preserved one,
        // so it inherits that result as a further bound.
        const preservedDistance = cloudDistance(preserved, template.preserved[i]!, innerBound);
        const inner = Math.min(
          preservedDistance,
          cloudDistance(stretched, template.stretched[i]!, Math.min(innerBound, preservedDistance)),
        );
        score = Math.min(score, inner + penalty);
      }
      scores.push(score);
      return {
        latex: template.latex,
        glyph: template.glyph,
        name: template.name,
        score,
        exact: score < bound,
      };
    });
    return ranked.sort((a, b) => a.score - b.score);
  }

  /**
   * Rank the drawable symbols against a drawing. No candidates means "no
   * close match": nothing scored below the no-match threshold. Otherwise the
   * top MAX_CANDIDATES, weaker runners-up included – the ranking, not an
   * absolute score, is what the candidate list presents – plus the count of
   * plausible matches for the status line and the confidence verdict.
   */
  function recogniseStrokes(strokes: readonly Stroke[]): DrawRecognition {
    const ranked = rankStrokes(strokes);
    if (
      ranked.length === 0 ||
      !Number.isFinite(ranked[0]!.score) ||
      ranked[0]!.score > NO_MATCH_THRESHOLD
    ) {
      return { candidates: [], matches: 0, confident: false };
    }
    const best = ranked[0]!;
    const runnerUp = ranked.find((candidate) => candidate.score > best.score + 1e-9);
    return {
      // Grouped classes take adjacent rows (best match never moves), so a
      // top answer's inseparable twin is one arrow key away, never rank 9.
      candidates: groupAdjacently(ranked, (candidate) => candidate.latex).slice(0, MAX_CANDIDATES),
      matches: ranked.filter(
        (candidate) => candidate.exact !== false && candidate.score <= NO_MATCH_THRESHOLD,
      ).length,
      confident:
        best.score <= CONFIDENT_THRESHOLD &&
        (runnerUp === undefined || runnerUp.score - best.score >= CONFIDENT_MARGIN),
    };
  }

  return {
    warmUp: () => void getCompiled(),
    recognise: recogniseStrokes,
    rank: rankStrokes,
    coarseOrder: (strokes) =>
      strokes.length === 0 ? [] : coarseGates(strokes).map(({ template }) => template.latex),
  };
}
