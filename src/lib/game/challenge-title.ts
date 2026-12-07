import type { Rarity } from '@/lib/rarity';
import type { ChallengeKind } from './challenges';

// The title of a weekly challenge, from messages/fr.json (Challenges.kinds),
// like achievementTitle().

type Translate = (key: `kinds.${ChallengeKind}`, values: Record<string, string | number>) => string;

export function challengeTitle(
  t: Translate,
  rarityLabel: (rarity: Rarity) => string,
  challenge: { kind: ChallengeKind; threshold: number; rarity: Rarity | null },
): string {
  return t(`kinds.${challenge.kind}`, {
    count: challenge.threshold,
    rarity: challenge.rarity ? rarityLabel(challenge.rarity) : '',
  });
}
