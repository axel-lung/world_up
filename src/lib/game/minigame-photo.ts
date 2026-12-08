import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { resolveUploadPath } from '@/lib/uploads';
import { cropRect } from './riddle';

// The mini-games' photos (decided on 2026-12-08), served by their own routes
// under an address that names no monument: /uploads would tell the card by
// its file. The riddle's detail is cut here, so the page never has more of
// the photo than the step the player reached.

const DETAIL_WIDTH = 640;

async function readPhoto(image: string): Promise<Buffer | null> {
  const file = resolveUploadPath(['cards', `${image}-800.webp`]);
  if (!file) return null;
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

const headers = (cache: string) => ({
  'Content-Type': 'image/webp',
  'Cache-Control': cache,
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Cookie',
});

/** A detail of the photo around the focus, at this step, as WebP. */
export async function detailResponse(image: string, focusX: number, focusY: number, step: number, cache: string): Promise<Response> {
  const photo = await readPhoto(image);
  if (!photo) return new Response(null, { status: 404 });
  const { width = 0, height = 0 } = await sharp(photo).metadata();
  if (!width || !height) return new Response(null, { status: 404 });
  const rect = cropRect(width, height, focusX, focusY, step);
  const body = await sharp(photo)
    .extract(rect)
    .resize({ width: DETAIL_WIDTH, withoutEnlargement: false })
    .webp({ quality: 80 })
    .toBuffer();
  return new Response(new Uint8Array(body), { headers: headers(cache) });
}

/** The whole photo, as WebP. */
export async function photoResponse(image: string, cache: string): Promise<Response> {
  const photo = await readPhoto(image);
  if (!photo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(photo), { headers: headers(cache) });
}
