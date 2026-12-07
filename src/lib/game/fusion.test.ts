import { describe, expect, it } from 'vitest';
import { fusionTarget, pickConsumed, spareCopies } from './fusion';

describe('fusionTarget', () => {
  it('gives the rarity above', () => {
    expect(fusionTarget('common')).toBe('uncommon');
    expect(fusionTarget('ultra')).toBe('legendary');
  });

  it('gives nothing above the legendaries', () => {
    expect(fusionTarget('legendary')).toBeNull();
  });
});

describe('spareCopies', () => {
  it('always keeps one copy', () => {
    expect(spareCopies(1, 0)).toBe(0);
    expect(spareCopies(4, 0)).toBe(3);
  });

  it('keeps the reserved copies', () => {
    expect(spareCopies(4, 2)).toBe(2);
    expect(spareCopies(2, 3)).toBe(0);
  });
});

describe('pickConsumed', () => {
  it('takes from the cards with the most spare copies first', () => {
    const spares = [
      { cardId: 1, spare: 1 },
      { cardId: 2, spare: 3 },
      { cardId: 3, spare: 2 },
    ];
    expect(pickConsumed(spares, 5)).toEqual([
      { cardId: 2, copies: 3 },
      { cardId: 3, copies: 2 },
    ]);
  });

  it('breaks ties by the lowest card ID', () => {
    const spares = [
      { cardId: 9, spare: 2 },
      { cardId: 4, spare: 2 },
    ];
    expect(pickConsumed(spares, 3)).toEqual([
      { cardId: 4, copies: 2 },
      { cardId: 9, copies: 1 },
    ]);
  });

  it('refuses when there are not enough', () => {
    expect(pickConsumed([{ cardId: 1, spare: 4 }], 5)).toBeNull();
    expect(pickConsumed([], 1)).toBeNull();
  });
});
