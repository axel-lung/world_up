import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// A server action is a public endpoint: anyone can call it, whatever page shows
// its button. These read the source, so that a new action can't forget to check
// who is calling.

const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).map((file) => path.posix.join('src', file.replaceAll('\\', '/')));
const read = (file: string) => readFileSync(file, 'utf8');
const inAdmin = (file: string) => file.includes('/admin/(granted)/');

/** Open to visitors on purpose. */
const PUBLIC = new Set(['joinBeta', 'googleClientIdAction']);

const actions = files
  .filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.') && /^'use server';/m.test(read(file)))
  .flatMap((file) =>
    read(file)
      .split(/^(?=export )/m)
      .slice(1)
      .filter((part) => !/^export (type|interface) /.test(part))
      .map((part) => ({ file, part, name: /^export async function (\w+)/.exec(part)?.[1] ?? part.slice(0, 60) })),
  );

describe('server actions', () => {
  it('are found', () => expect(actions.length).toBeGreaterThan(40));

  it.each(actions)('$name checks who calls it', ({ file, part, name }) => {
    if (PUBLIC.has(name)) return;
    expect(part, file).toMatch(inAdmin(file) ? /await requireAdmin\(\)/ : /await (requireSession|getSession|playerIn)\(/);
  });
});

describe('back-office pages', () => {
  const pages = files.filter((file) => inAdmin(file) && /\/(page|route)\.tsx?$/.test(file));

  it.each(pages)('%s asks for the administrator', (file) => {
    expect(read(file)).toMatch(/await requireAdmin\(\)|requireAdmin\(\)[,\]]/);
  });
});
