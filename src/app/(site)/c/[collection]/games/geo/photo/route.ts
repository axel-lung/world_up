import { z } from 'zod';
import { geoRoundPhoto, practiceGeoPhoto } from '@/lib/game/geo-games';
import { photoResponse } from '@/lib/game/minigame-photo';
import { getActiveCollection } from '@/lib/game/rules';
import { allowHeavy, tooManyRequests } from '@/lib/heavy-requests';
import { getSession } from '@/lib/session';

// The map game's photo: ?day=2026-12-08&position=2 for one of the day's, once
// the ones before it are placed; ?t=<token> for a practice one.
export async function GET(request: Request, ctx: RouteContext<'/c/[collection]/games/geo/photo'>) {
  const [session, collection] = await Promise.all([getSession(), getActiveCollection((await ctx.params).collection)]);
  if (!collection) return new Response(null, { status: 404 });
  if (!session) return new Response(null, { status: 401 });
  if (!allowHeavy('gamePhoto', session.user.id)) return tooManyRequests();
  const params = new URL(request.url).searchParams;

  const token = params.get('t');
  if (token) {
    const image = await practiceGeoPhoto(token, new Date());
    return image ? photoResponse(image, 'private, max-age=3600') : new Response(null, { status: 404 });
  }
  const input = z
    .object({ day: z.iso.date(), position: z.coerce.number().int().min(1).max(50) })
    .safeParse({ day: params.get('day'), position: params.get('position') });
  if (!input.success) return new Response(null, { status: 400 });
  const image = await geoRoundPhoto(session.user.id, collection.id, input.data.day, input.data.position);
  return image ? photoResponse(image, 'private, max-age=86400') : new Response(null, { status: 403 });
}
