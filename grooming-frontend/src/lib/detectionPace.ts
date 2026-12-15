// How often the camera looks at the picture.
//
// A full reading (is the body whole, is everybody facing the camera) is taken
// on the same beat as it always was, so nothing about when a photograph fires
// changes. What changed is the time in between: while somebody is in view a
// fast device uses it for extra quick looks that only move the face boxes,
// so a box keeps up with the person instead of trailing a third of a second
// behind. With nobody in view, or on a slow device, there are no extra looks.

// The pause after one full reading before the next is started.
export const DECISION_INTERVAL_MS = 200;

// Between quick looks the device rests at least as long as a look takes, so
// the detection never holds the graphics chip more than about half the time
// and the live picture keeps moving smoothly.
export const FOLLOW_MIN_GAP_MS = 40;
export const FOLLOW_MAX_GAP_MS = 120;

// A device that needs longer than this for one look makes no quick looks at
// all: its full readings already keep it busy, and extra looks made the live
// picture stutter.
export const QUICK_LOOK_MAX_COST_MS = 80;

export interface ReadPlan {
  delayMs: number;
  quick: boolean;
}

export function followGap(readCostMs: number): number {
  const cost = Number.isFinite(readCostMs) && readCostMs > 0 ? readCostMs : 0;
  return Math.max(FOLLOW_MIN_GAP_MS, Math.min(FOLLOW_MAX_GAP_MS, cost));
}

// What to do next: a quick look if one fits before the next full reading is
// due, otherwise wait for that reading. A full reading is never pushed back.
export function planNextRead(
  { sinceDecisionMs, readCostMs, personInView }: { sinceDecisionMs: number; readCostMs: number; personInView: boolean },
): ReadPlan {
  const untilDecision = Math.max(0, DECISION_INTERVAL_MS - Math.max(0, sinceDecisionMs));
  if (!personInView) return { delayMs: untilDecision, quick: false };
  if (Number.isFinite(readCostMs) && readCostMs > QUICK_LOOK_MAX_COST_MS) return { delayMs: untilDecision, quick: false };
  const gap = followGap(readCostMs);
  const cost = Number.isFinite(readCostMs) && readCostMs > 0 ? readCostMs : 0;
  return gap + cost <= untilDecision
    ? { delayMs: gap, quick: true }
    : { delayMs: untilDecision, quick: false };
}

// A running estimate of how long one look at the picture takes.
export function smoothedCost(previous: number, latest: number): number {
  if (!(latest >= 0) || !Number.isFinite(latest)) return previous;
  return previous > 0 ? previous * 0.7 + latest * 0.3 : latest;
}
