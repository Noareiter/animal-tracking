import { describe, expect, it } from 'vitest';
import { foodSummary, piecesText } from './food';

describe('daily food', () => {
  it('counts one piece per animal by weight, adds up grams, and sets aside animals with no amount', () => {
    const f = foodSummary([{ food_per_day: 2.65 }, { food_per_day: 3 }, { food_per_day: 2.65 }, { food_per_day: null }, {}, { food_per_day: 0 }]);
    expect(f.pieces).toEqual([{ grams: 2.65, count: 2 }, { grams: 3, count: 1 }]);
    expect(f.totalGrams).toBe(8.3);
    expect(f.unset).toBe(3);
    expect(piecesText(f)).toBe('2 × 2.65 g, 1 × 3 g');
  });
  it('is empty when nobody is restricted', () => {
    expect(foodSummary([{}, {}])).toEqual({ pieces: [], totalGrams: 0, unset: 2 });
  });
});
