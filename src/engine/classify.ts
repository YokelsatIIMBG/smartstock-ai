// Default WasteReasonClassifier adapter: transparent keyword rules (offline).
// Production mapping (Stage 5 T4): Microsoft-Decision-1.1 could implement the same interface.
import type { WasteReason } from '../shared/types.ts';

export interface Classification { reason: WasteReason; confidence: 'high' | 'low'; matched: string | null; provider: string }

const RULES: [WasteReason, RegExp][] = [
  ['spoilage', /\b(spoil\w*|rott\w*|smell\w*|expired?|fung\w*|mould\w*|mold\w*|stale|sour(ed)?|curdled)\b/i],
  ['plate', /\b(plate|plates|returned|left on (the )?plate|uneaten|thali)\b/i],
  ['prep', /\b(trim\w*|peel\w*|prep\w*|burnt|burned|spilt|spilled|dropped)\b/i],
  ['overproduction', /\b(extra|excess|over\w*|left ?over\w*|surplus|too much|unsold|not served|remaining)\b/i],
];

export function classifyWasteNote(note: string): Classification {
  for (const [reason, re] of RULES) {
    const m = note.match(re);
    if (m) return { reason, confidence: 'high', matched: m[0], provider: 'keyword-rules (offline)' };
  }
  return { reason: 'other', confidence: 'low', matched: null, provider: 'keyword-rules (offline)' };
}
