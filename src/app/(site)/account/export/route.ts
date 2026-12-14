import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { achievements, consents, packState, userAchievements, users } from '@/db/schema';
import { getAuth } from '@/lib/auth';
import { playerReports } from '@/lib/catalog/reports';
import { coinBalance, playerLedger } from '@/lib/game/coins';
import { playerCards } from '@/lib/game/collection';
import { playerAuctions } from '@/lib/game/market';
import { playerOpenings } from '@/lib/game/packs';
import { playerChallengeClaims } from '@/lib/game/challenges';
import { playerFusions } from '@/lib/game/fusions';
import { playerGeoGames } from '@/lib/game/geo-games';
import { playerRiddles } from '@/lib/game/riddles';
import { playerTrades } from '@/lib/game/trades';
import { playerVisits } from '@/lib/game/visits';
import { playerWishlist } from '@/lib/game/wishlist';
import { allowHeavy, tooManyRequests } from '@/lib/heavy-requests';
import { playerNotifications } from '@/lib/notifications/notifications';
import { playerPushDevices } from '@/lib/notifications/push';
import { playerSignInMethods } from '@/lib/sign-in-methods';
import { playerFriendships } from '@/lib/social/friends';

// Self-service export of the player's data (GDPR right of access and
// portability). Each lot adds its own tables: collection, coins, friends, purchases.
export async function GET(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return new Response(null, { status: 401 });
  const userId = session.user.id;
  if (!allowHeavy('accountExport', userId)) return tooManyRequests();

  const [account] = await db
    .select({
      pseudo: users.name,
      email: users.email,
      emailVerified: users.emailVerified,
      birthDate: users.birthDate,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId));
  const signIn = await playerSignInMethods(userId);
  const acceptedDocuments = await db
    .select({ document: consents.document, version: consents.version, acceptedAt: consents.acceptedAt })
    .from(consents)
    .where(eq(consents.userId, userId))
    .orderBy(asc(consents.acceptedAt));

  const [
    reports,
    packReserve,
    openings,
    collection,
    wishlist,
    visits,
    coins,
    ledger,
    obtained,
    friends,
    trades,
    auctions,
    notifications,
    pushDevices,
    fusions,
    challenges,
    riddles,
    geoGames,
  ] = await Promise.all([
    playerReports(userId),
    db
      .select({
        packs: packState.packs,
        lastRefill: packState.lastRefill,
        streakDays: packState.streakDays,
        streakLastDay: packState.streakLastDay,
        streakGraceDay: packState.streakGraceDay,
      })
      .from(packState)
      .where(eq(packState.userId, userId)),
    playerOpenings(userId),
    playerCards(userId),
    playerWishlist(userId),
    playerVisits(userId),
    coinBalance(db, userId),
    playerLedger(userId),
    db
      .select({ achievement: achievements.code, obtainedAt: userAchievements.obtainedAt })
      .from(userAchievements)
      .innerJoin(achievements, eq(achievements.id, userAchievements.achievementId))
      .where(eq(userAchievements.userId, userId))
      .orderBy(asc(userAchievements.obtainedAt)),
    playerFriendships(userId),
    playerTrades(userId),
    playerAuctions(userId),
    playerNotifications(userId),
    playerPushDevices(userId),
    playerFusions(userId),
    playerChallengeClaims(userId),
    playerRiddles(userId),
    playerGeoGames(userId),
  ]);

  const body = JSON.stringify(
    {
      exportedAt: new Date(),
      account: { ...account, signIn },
      consents: acceptedDocuments,
      reports,
      game: {
        packReserve,
        openings,
        collection,
        wishlist,
        visits,
        coins: { balance: coins, ledger },
        achievements: obtained,
        fusions,
        challenges,
        riddles,
        geoGames,
      },
      social: { friends, trades, auctions },
      notifications,
      pushDevices,
    },
    null,
    2,
  );
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="patrimoine-de-france-mes-donnees.json"',
      'Cache-Control': 'no-store',
    },
  });
}
