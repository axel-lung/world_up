import { z } from 'zod';
import { detailResponse } from '@/lib/game/minigame-photo';
import { practiceRiddlePhoto, riddlePhoto } from '@/lib/game/riddles';
import { getActiveCollection } from '@/lib/game/rules';
import { allowHeavy, tooManyRequests } from '@/lib/heavy-requests';
import { getSession } from '@/lib/session';

// The riddle's detail: ?day=2026-12-08&step=1 for the day's riddle, up to the
// step the player reached, while a step runs or once it is over; ?t=<token>&step=1 for a practice one, any step.
export async function GET(request: Request, ctx: RouteContext<'/c/[collection]/games/riddle/photo'>) {
  const [session, collection] = await Promise.all([getSession(), getActiveCollection((await ctx.params).collection)]);
  if (!collection) return new Response(null, { status: 404 });
  if (!session) return new Response(null, { status: 401 });
  if (!allowHeavy('gamePhoto', session.user.id)) return tooManyRequests();
  const params = new URL(request.url).searchParams;
  const step = z.coerce.number().int().min(0).max(3).safeParse(params.get('step') ?? '0');
  if (!step.success) return new Response(null, { status: 400 });

  const token = params.get('t');
  if (token) {
    const photo = await practiceRiddlePhoto(token, new Date());
    if (!photo) return new Response(null, { status: 404 });
    return detailResponse(photo.image, photo.focusX, photo.focusY, step.data, 'private, max-age=3600');
  }
  const day = z.iso.date().safeParse(params.get('day'));
  if (!day.success) return new Response(null, { status: 400 });
  const photo = await riddlePhoto(session.user.id, collection.id, day.data);
  if (!photo) return new Response(null, { status: 404 });
  // A step not reached yet stays hidden, and so does any before the riddle is
  // started or between two steps: its clock must run while it is looked at
  if (!photo.shown || step.data > photo.step) return new Response(null, { status: 403 });
  return detailResponse(photo.image, photo.focusX, photo.focusY, step.data, 'private, max-age=86400');
}
