// Daily food. Each restricted animal gets one pre-weighed piece a day, so
// "how many pieces of each weight" is a count of animals per daily amount.
// Animals with no amount set are not restricted and are counted separately.
import { Row } from './ops';

export interface FoodSummary {
  /** piece weight in grams -> how many pieces a day */
  pieces: { grams: number; count: number }[];
  totalGrams: number;
  /** animals with no daily amount (free food) */
  unset: number;
}

export function foodSummary(animals: Row[]): FoodSummary {
  const counts = new Map<number, number>();
  let unset = 0;
  for (const a of animals) {
    const g = typeof a.food_per_day === 'number' && a.food_per_day > 0 ? a.food_per_day : null;
    if (g == null) unset++;
    else counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const pieces = [...counts.entries()].map(([grams, count]) => ({ grams, count })).sort((a, b) => a.grams - b.grams);
  const totalGrams = Math.round(pieces.reduce((n, p) => n + p.grams * p.count, 0) * 100) / 100;
  return { pieces, totalGrams, unset };
}

export const piecesText = (f: FoodSummary) => f.pieces.map((p) => `${p.count} × ${p.grams} g`).join(', ');
