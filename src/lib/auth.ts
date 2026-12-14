import { and, eq, ne, sql } from 'drizzle-orm';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { defineRequestState } from '@better-auth/core/context';
import { addOAuthServerContext, APIError, createAuthMiddleware, getOAuthState, getSessionFromCtx, isAPIError } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import { twoFactor } from 'better-auth/plugins';
import { db } from '@/db';
import { accounts, consents, sessions, twoFactors, users, verifications } from '@/db/schema';
import {
  isAdult,
  isValidBirthDate,
  isValidPseudo,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  normalizePseudo,
  TERMS_VERSION,
} from './account-rules';
import { markActive } from './account-retention';
import { alertAdmin, watchSignInFailure } from './admin-alerts';
import { isAdminEmail } from './admin-email';
import { endpointRefusal, needsSecondFactor } from './auth-access';
import { ACCOUNT_ERRORS, type AccountErrorCode } from './auth-errors';
import { allowAccountEmail, allowSignIn, allowSignUp, clearSignIns } from './auth-limits';
import type { EmailJob } from './email';
import { requireEnv } from './env';
import { cancelOrphanAuctions } from './game/auctions';
import { cancelOrphanTrades } from './game/trades';
import { enqueueEmail } from './job-queue';
import { hashPassword, verifyPassword } from './password';
import { googleCredentials } from './sign-in-methods';

const reject = (code: AccountErrorCode) =>
  APIError.from('BAD_REQUEST', { code, message: ACCOUNT_ERRORS[code] });

// The same answer as Better Auth's limits per IP, for the limits per address
const tooManyRequests = () =>
  APIError.from('TOO_MANY_REQUESTS', { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again later.' });

// In development, the end-to-end tests would meet the limits
const limitsApply = () => process.env.NODE_ENV === 'production';

// Past the limit the e-mail is dropped without a word: the answer stays the
// same, and the address has had several of the same kind within the hour.
async function sendAccountEmail(job: EmailJob): Promise<void> {
  if (limitsApply() && !allowAccountEmail(job)) return;
  await enqueueEmail(job);
}

/** Tells the owner, who may not be the one who changed it. */
const passwordChanged = (email: string) =>
  sendAccountEmail({ template: 'passwordChanged', to: email, url: `${requireEnv('APP_URL')}/forgot-password` });

// Nobody learns which endpoints Better Auth has and this site doesn't
const REFUSALS = {
  absent: () => new APIError('NOT_FOUND'),
  signedOut: () => new APIError('UNAUTHORIZED'),
  secondFactor: () =>
    APIError.from('FORBIDDEN', { code: 'SECOND_FACTOR_REQUIRED', message: ACCOUNT_ERRORS.SECOND_FACTOR_REQUIRED }),
};

async function isPseudoTaken(pseudo: string, exceptUserId?: string): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(sql`lower(${users.name}) = lower(${pseudo})`, exceptUserId ? ne(users.id, exceptUserId) : undefined))
    .limit(1);
  return Boolean(row);
}

/** Valid and free pseudo, normalized; throws otherwise. */
async function checkPseudo(value: unknown, exceptUserId?: string): Promise<string> {
  const pseudo = typeof value === 'string' ? normalizePseudo(value) : '';
  if (!isValidPseudo(pseudo)) throw reject('INVALID_PSEUDO');
  if (await isPseudoTaken(pseudo, exceptUserId)) throw reject('PSEUDO_TAKEN');
  return pseudo;
}

interface CheckedSignup {
  name: string;
  birthDate: string;
}

/** What a signup must bring, by e-mail or with Google: returns the normalized pseudo and the birth date. */
async function checkSignup(input: Record<string, unknown>): Promise<CheckedSignup> {
  const now = new Date();
  const birthDate = typeof input.birthDate === 'string' ? input.birthDate : '';
  if (!isValidPseudo(normalizePseudo(String(input.name ?? '')))) throw reject('INVALID_PSEUDO');
  if (!isValidBirthDate(birthDate, now)) throw reject('INVALID_BIRTH_DATE');
  if (!isAdult(birthDate, now)) throw reject('UNDERAGE');
  if (input.acceptTerms !== true) throw reject('TERMS_NOT_ACCEPTED');
  return { name: await checkPseudo(input.name), birthDate };
}

// A signup with Google, checked before leaving for Google, waits in the OAuth
// state's server context (which the browser can't alter) until the callback
// creates the account. In the Android app, Google's sign-in is native and the
// app sends its ID token: the account is created in that same request, which
// holds the checked signup instead.
const inAppGoogleSignup = defineRequestState<CheckedSignup | null>(() => null);

async function pendingGoogleSignup(): Promise<CheckedSignup | null> {
  const signup = ((await getOAuthState())?.serverContext?.signup ?? (await inAppGoogleSignup.get())) as
    | Partial<CheckedSignup>
    | null
    | undefined;
  return typeof signup?.name === 'string' && typeof signup.birthDate === 'string'
    ? { name: signup.name, birthDate: signup.birthDate }
    : null;
}

// Request-level checks, before Better Auth runs the endpoint. They answer the
// same whether the e-mail already has an account or not, so they reveal nothing
// about existing accounts (a duplicate signup gets the generic success).
const checkAccountInput = createAuthMiddleware(async (ctx) => {
  // First of all: what isn't listed doesn't exist, and a session opened without
  // the account's second factor can't touch what protects it (auth-access.ts)
  const current = needsSecondFactor(ctx.path) ? await getSessionFromCtx(ctx) : null;
  const refusal = endpointRefusal(
    ctx.path,
    current && {
      admin: isAdminEmail(current.user.email),
      twoFactorEnabled: current.user.twoFactorEnabled === true,
      twoFactorVerified: current.session.twoFactorVerified === true,
    },
  );
  if (refusal) throw REFUSALS[refusal]();

  // No "trust this device", even asked for by hand
  if (ctx.path.startsWith('/two-factor/verify')) {
    return { context: { ...ctx, body: { ...(ctx.body as Record<string, unknown>), trustDevice: false } } };
  }

  const limited = ctx.context.rateLimit.enabled;

  if (ctx.path === '/sign-in/email' && limited) {
    const email = String((ctx.body as Record<string, unknown>).email);
    if (!allowSignIn(email)) {
      await watchSignInFailure({ admin: isAdminEmail(email) });
      throw tooManyRequests();
    }
  }

  if (ctx.path === '/sign-up/email') {
    const body = ctx.body as Record<string, unknown>;
    const { name } = await checkSignup(body);
    // After the checks: a taken pseudo doesn't use up the address's signups
    if (limited && !allowSignUp(String(body.email))) throw tooManyRequests();
    return { context: { ...ctx, body: { ...body, name } } };
  }

  // Signing in with Google creates no account by itself (disableImplicitSignUp):
  // the signup form sends requestSignUp with the pseudo, birth date and terms.
  // The address is Google's: an existing account with it just signs in.
  if (ctx.path === '/sign-in/social' && (ctx.body as Record<string, unknown>).requestSignUp === true) {
    const body = ctx.body as Record<string, unknown>;
    const signup = await checkSignup((body.additionalData ?? {}) as Record<string, unknown>);
    if (body.idToken) await inAppGoogleSignup.set(signup);
    else await addOAuthServerContext({ signup });
    return { context: { ...ctx, body: { ...body, additionalData: undefined } } };
  }

  // A new password closes the other sessions, whoever opened them
  if (ctx.path === '/change-password') {
    return { context: { ...ctx, body: { ...(ctx.body as Record<string, unknown>), revokeOtherSessions: true } } };
  }

  if (ctx.path === '/update-user') {
    const body = ctx.body as Record<string, unknown>;
    if ('birthDate' in body) throw reject('BIRTH_DATE_LOCKED');
    // The pseudo alone: Better Auth would also store an `image` of any length.
    // Refused rather than dropped, since it merges what a hook returns into the body.
    if (Object.keys(body).some((field) => field !== 'name')) throw new APIError('BAD_REQUEST');
    if ('name' in body) {
      const session = await getSessionFromCtx(ctx);
      const name = await checkPseudo(body.name, session?.user.id);
      return { context: { ...ctx, body: { ...body, name } } };
    }
  }
});

// Refusals of a code by someone who already gave the password. Without it, the
// answer is INVALID_TWO_FACTOR_COOKIE, which any visitor can obtain.
const REFUSED_CODES = new Set([
  'INVALID_CODE',
  'INVALID_BACKUP_CODE',
  'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE',
  'ACCOUNT_TEMPORARILY_LOCKED',
]);

// Once the endpoint has answered: the sign-in counts, and who must hear of it.
const afterEndpoint = createAuthMiddleware(async (ctx) => {
  const { returned, newSession } = ctx.context;
  const refused = isAPIError(returned) && (returned.statusCode === 401 || returned.statusCode === 429);

  if (ctx.path === '/sign-in/email') {
    // A successful sign-in starts the address's count again
    if (newSession) clearSignIns(newSession.user.email);
    if (refused) await watchSignInFailure({ admin: isAdminEmail(String((ctx.body as Record<string, unknown>).email)) });
  }

  if (ctx.path === '/change-password' && newSession && !isAPIError(returned)) await passwordChanged(newSession.user.email);

  // Only the back-office account sets up a second factor (auth-access.ts)
  if (ctx.path.startsWith('/two-factor/verify')) {
    if (isAPIError(returned) && REFUSED_CODES.has(String(returned.body?.code))) await watchSignInFailure({ admin: true });
    // With a session already open, this code was the first: the app is set up
    if (newSession && isAdminEmail(newSession.user.email)) await alertAdmin(ctx.context.session ? 'adminTwoFactor' : 'adminSignIn');
  }
});

// Google's tokens are of no use to the game: the accounts table keeps none.
const NO_TOKENS = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
};

function createAuth() {
  const appUrl = requireEnv('APP_URL');
  const google = googleCredentials();
  return betterAuth({
    appName: 'World Up',
    baseURL: appUrl,
    secret: requireEnv('AUTH_SECRET'),
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user: users, session: sessions, account: accounts, verification: verifications, twoFactor: twoFactors },
    }),
    advanced: { database: { generateId: 'uuid' } },
    // Its info messages contain e-mail addresses: keep them out of the logs.
    logger: { level: 'warn' },
    // A Google sign-in that fails before its own error address is known
    onAPIError: { errorURL: `${appUrl}/login` },

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      password: { hash: hashPassword, verify: verifyPassword },
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) => sendAccountEmail({ template: 'resetPassword', to: user.email, url }),
      // The way out for a player whose address met the sign-in limit
      onPasswordReset: async ({ user }) => {
        clearSignIns(user.email);
        await passwordChanged(user.email);
      },
      // A signup with a known address: tell its owner instead of the visitor.
      onExistingUserSignUp: ({ user }) =>
        sendAccountEmail({ template: 'existingAccount', to: user.email, url: `${appUrl}/login` }),
    },
    emailVerification: {
      sendOnSignUp: true,
      // Signing in before verifying sends a new link.
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 24 * 60 * 60,
      sendVerificationEmail: ({ user, url }) => sendAccountEmail({ template: 'verifyEmail', to: user.email, url }),
    },
    // Signing in with Google an address that already has a confirmed account
    // links Google to it (Better Auth's default account linking).
    socialProviders: google
      ? {
          google: {
            ...google,
            // The address and the account ID only: neither the name nor the photo
            disableDefaultScope: true,
            scope: ['openid', 'email'],
            prompt: 'select_account',
            disableImplicitSignUp: true,
            requireEmailVerification: true,
            // The account takes the pseudo and birth date checked before leaving
            // for Google, never Google's name (the pseudo is public) nor its photo.
            // Without a pending signup the birth date is missing, so no account
            // can be created.
            mapProfileToUser: async () => {
              const signup = await pendingGoogleSignup();
              return { name: signup?.name ?? '', image: undefined, ...(signup && { birthDate: signup.birthDate }) };
            },
          },
        }
      : undefined,

    user: {
      additionalFields: {
        birthDate: { type: 'string', required: true, input: true },
        // Set by the back-office only (src/lib/players/admin.ts)
        bannedAt: { type: 'date', required: false, input: false },
      },
      deleteUser: {
        enabled: true,
        // The player's open offers and auctions are void once their row is
        // gone: record it, and tell the other players of their auctions
        afterDelete: async () => {
          const now = new Date();
          await cancelOrphanTrades(db, now);
          await cancelOrphanAuctions(db, now);
        },
      },
    },
    session: {
      expiresIn: 30 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      additionalFields: {
        twoFactorVerified: { type: 'boolean', required: false, defaultValue: false, input: false },
      },
    },

    // Per client IP and path, in memory: one web process. The IP comes from
    // X-Forwarded-For, which Traefik sets. The limits per e-mail address are in
    // auth-limits.ts.
    rateLimit: {
      enabled: limitsApply(),
      customRules: {
        '/sign-in/email': { window: 15 * 60, max: 10 },
        '/sign-in/social': { window: 15 * 60, max: 10 },
        '/sign-up/email': { window: 60 * 60, max: 5 },
        '/request-password-reset': { window: 60 * 60, max: 5 },
        '/change-password': { window: 15 * 60, max: 10 },
        '/delete-user': { window: 15 * 60, max: 10 },
        '/two-factor/*': { window: 15 * 60, max: 10 },
      },
    },

    hooks: { before: checkAccountInput, after: afterEndpoint },
    databaseHooks: {
      user: {
        create: {
          // Only signups that accepted the terms get here, by e-mail or with
          // Google (checkAccountInput).
          after: async (user) => {
            await db.insert(consents).values({ userId: user.id, document: 'terms', version: TERMS_VERSION });
          },
        },
      },
      account: {
        create: { before: async (account) => ({ data: { ...account, ...NO_TOKENS } }) },
        update: { before: async (account) => ({ data: { ...account, ...NO_TOKENS } }) },
      },
      session: {
        create: {
          // A banned player gets no session. This runs once the password is
          // checked, so it tells nothing to someone who doesn't know it.
          // We collect e-mail, birth date and purchases only: no IP or browser.
          // Only a session opened by a second factor (code from the app, or a
          // backup code) gets to /admin.
          before: async (session, ctx) => {
            const [user] = await db.select({ bannedAt: users.bannedAt }).from(users).where(eq(users.id, session.userId));
            if (user?.bannedAt) throw reject('ACCOUNT_BANNED');
            return {
              data: {
                ...session,
                ipAddress: null,
                userAgent: null,
                twoFactorVerified: Boolean(ctx?.path.startsWith('/two-factor/verify')),
              },
            };
          },
          // A sign-in, and below a session refresh (once a day at most):
          // what keeps an account from being deleted as inactive.
          after: (session) => markActive(session.userId),
        },
        update: {
          after: (session) => markActive(session.userId),
        },
      },
    },

    // Authenticator app for the back-office account (src/lib/admin.ts), without
    // "trust this device": every sign-in to /admin asks for a code.
    // nextCookies lets server actions set the session cookie; it must stay last.
    plugins: [twoFactor(), nextCookies()],
  });
}

export type Auth = ReturnType<typeof createAuth>;

let auth: Auth | undefined;

/**
 * Built on first use rather than at import: `next build` loads this module
 * without the runtime secrets.
 */
export function getAuth(): Auth {
  auth ??= createAuth();
  return auth;
}
