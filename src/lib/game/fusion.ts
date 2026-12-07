import { RARITIES, type Rarity } from '@/lib/rarity';

// Fusing duplicates (decided on 2026-12-07), the pure part: which rarity a
// fusion gives, and which copies it takes. src/lib/game/fusions.ts runs it.

/** The rarity a fusion of `rarity` gives: the one above; null for the rarest. */
export function fusionTarget(rarity: Rarity): Rarity | null {
  const index = RARITIES.indexOf(rarity);
  return index > 0 ? RARITIES[index - 1] : null;
}

/** A card's copies the player may give: one is always kept, and the reserved ones too. */
export const spareCopies = (quantity: number, reserved: number) => Math.max(0, quantity - Math.max(1, reserved));

export interface Spare {
  cardId: number;
  spare: number;
}

/**
 * The copies a fusion of `cost` takes: from the cards with the most spare
 * copies first (then the lowest ID), so the collection keeps its variety.
 * Null when there aren't enough.
 */
export function pickConsumed(spares: Spare[], cost: number): { cardId: number; copies: number }[] | null {
  const total = spares.reduce((sum, card) => sum + card.spare, 0);
  if (cost < 1 || total < cost) return null;
  const consumed: { cardId: number; copies: number }[] = [];
  let left = cost;
  for (const card of [...spares].sort((a, b) => b.spare - a.spare || a.cardId - b.cardId)) {
    if (left === 0) break;
    const copies = Math.min(card.spare, left);
    if (copies > 0) consumed.push({ cardId: card.cardId, copies });
    left -= copies;
  }
  return consumed;
}
