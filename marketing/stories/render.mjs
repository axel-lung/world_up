#!/usr/bin/env node
// Renders a story's vertical video (1080 × 1920, 30 fps) from its story.md: the
// shots with their camera moves, the voice's text as subtitles, and a music bed.
// The voice is recorded over it afterwards.
//
//   node marketing/stories/render.mjs 01-la-punta            the video
//   node marketing/stories/render.mjs 01-la-punta --stills   one image per shot, to check the framing
//
// It needs ffmpeg, on the PATH or named by the FFMPEG variable, and the network
// for the two Google Fonts of the game.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const FPS = 30;
const WIDTH = 1080;
const HEIGHT = 1920;
const PAGES = 4; // frames are drawn by this many pages side by side

const [name, ...flags] = process.argv.slice(2);
if (!name) {
  console.error('Usage: node marketing/stories/render.mjs <episode> [--stills]');
  process.exit(1);
}
const episode = path.join(HERE, name);
const outDir = path.join(episode, 'out');
fs.mkdirSync(outDir, { recursive: true });

/** The shots of a story.md: "### 5 s · image x.jpg · cadre x,y,zoom > x,y,zoom", then the text said. */
function readShots(file) {
  const section = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n').split(/^## /m).find((s) => s.startsWith('Plans'));
  if (!section) throw new Error(`${file}: no "## Plans" section`);
  let start = 0;
  return section
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/^### /m)
    .slice(1)
    .map((block) => {
      const [head, ...lines] = block.split('\n');
      const shot = { text: lines.join(' ').replace(/\s+/g, ' ').trim() };
      for (const token of head.split(' · ').map((s) => s.trim())) {
        const seconds = token.match(/^([\d.]+) s$/);
        const [key] = token.split(' ');
        const value = token.slice(key.length + 1);
        if (seconds) shot.seconds = Number(seconds[1]);
        else if (key === 'cadre') shot.camera = value.split(' > ').map((p) => p.split(',').map(Number));
        else if (['image', 'date', 'lieu', 'credit', 'effet'].includes(key)) shot[key] = value;
        else if (['carte', 'fin', 'entier'].includes(key)) shot[key] = true;
        else throw new Error(`${file}: unknown setting "${token}"`);
      }
      if (!(shot.seconds > 0)) throw new Error(`${file}: a shot has no duration: ${head}`);
      if (shot.image) {
        const image = path.join(path.dirname(file), 'images', shot.image);
        if (!fs.existsSync(image)) throw new Error(`Missing image: ${image}`);
        shot.src = pathToFileURL(image).href;
      }
      shot.start = start;
      start += shot.seconds;
      return shot;
    });
}

const shots = readShots(path.join(episode, 'story.md'));
const total = shots.reduce((sum, { seconds }) => sum + seconds, 0);
const words = shots.reduce((sum, { text }) => sum + text.split(' ').filter((w) => /\p{L}|\d/u.test(w)).length, 0);
console.log(`${shots.length} shots, ${total.toFixed(1)} s, ${words} words (${(words / total).toFixed(1)} a second)`);
for (const shot of shots) {
  const pace = shot.text.length / shot.seconds;
  if (pace > 18) console.warn(`  Fast to say (${pace.toFixed(0)} signs a second): ${shot.text}`);
}

const { metro } = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/lib/map/france-departments.json'), 'utf8'));
const data = {
  shots,
  total,
  departments: metro.departments.map(({ d, bbox }) => ({ d, bbox })),
  map: { width: metro.width, height: metro.height },
  logo: pathToFileURL(path.join(ROOT, 'design/logo/world-up-cutout.png')).href,
};

const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
async function openPage() {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  page.on('pageerror', (error) => console.error(error));
  await page.goto(pathToFileURL(path.join(HERE, 'stage.html')).href);
  await page.evaluate((value) => window.setup(value), data);
  return page;
}
async function frame(page, t) {
  await page.evaluate((time) => window.seek(time), t);
  return page.screenshot({ type: 'jpeg', quality: 93 });
}

if (flags.includes('--stills')) {
  const page = await openPage();
  for (const [i, shot] of shots.entries()) {
    const file = path.join(outDir, `plan-${String(i + 1).padStart(2, '0')}.jpg`);
    fs.writeFileSync(file, await frame(page, shot.start + shot.seconds * 0.6));
  }
  console.log(`Stills in ${outDir}`);
  await browser.close();
  process.exit(0);
}

// The bed is written as loud as a finished track: the voice needs it lower
const music = path.join(ROOT, 'marketing/tiktok-music/world-up-histoire-voix-off.wav');
const video = path.join(outDir, `${name}.mp4`);
const ffmpeg = spawn(
  process.env.FFMPEG ?? 'ffmpeg',
  [
    ...['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-'],
    ...(fs.existsSync(music) ? ['-i', music, '-af', `volume=-8dB,afade=t=out:st=${(total - 1.5).toFixed(2)}:d=1.5`, '-c:a', 'aac', '-b:a', '192k'] : []),
    // The frames are full-range JPEGs: phones expect a video in BT.709's limited range
    ...['-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-color_range', 'tv'],
    ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
    ...['-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-movflags', '+faststart'],
    ...['-t', total.toFixed(3), video],
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
const encoded = new Promise((resolve, reject) => {
  ffmpeg.on('error', (error) => reject(new Error(`ffmpeg can't start (set FFMPEG to its path): ${error.message}`)));
  ffmpeg.on('close', (code) => (code ? reject(new Error(`ffmpeg failed (${code})`)) : resolve()));
});
encoded.catch((error) => {
  console.error(error.message);
  process.exit(1);
});
if (!fs.existsSync(music)) console.warn('No music bed (node marketing/tiktok-music/generate.mjs writes it): the video is silent.');

const pages = await Promise.all(Array.from({ length: PAGES }, openPage));
const frames = Math.round(total * FPS);
for (let i = 0; i < frames; i += PAGES) {
  const batch = await Promise.all(pages.slice(0, frames - i).map((page, k) => frame(page, (i + k) / FPS)));
  for (const image of batch) {
    if (!ffmpeg.stdin.write(image)) await new Promise((resolve) => ffmpeg.stdin.once('drain', resolve));
  }
  if (i % (FPS * 10) < PAGES) console.log(`${Math.round((i / frames) * 100)} %`);
}
ffmpeg.stdin.end();
await encoded;
await browser.close();
console.log(video);
