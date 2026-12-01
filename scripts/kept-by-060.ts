/**
 * Rebuilds `test/support/kept-by-060.json`: for each link `makeLinks(2000)`
 * generates, the address words, host labels and identifiers glued to a held
 * host that Blind 0.6.0 left in its blind text, by the link's index, with a fingerprint of all the links: the test
 * refuses a fixture whose fingerprint differs, so a changed generator cannot be
 * read against an old fixture.
 *
 * Run against a build of 0.6.0 (see TESTING.md):
 *   pnpm kept-by-060 ../blind-060/dist/index.js
 */
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { idLeft, linksFingerprint, LINK_OPTIONS, makeLinks, wordLeft } from '../test/support/link-gen.js';
import { ROOT } from '../test/support/corpus.js';

const target = process.argv[2];
if (!target) {
  console.error('usage: pnpm kept-by-060 <path to the dist/index.js of a Blind 0.6.0 build>');
  process.exit(2);
}
const old = (await import(pathToFileURL(resolve(target)).href)) as { blind: (texts: string[], opts: object) => { texts: string[] } };
const links = makeLinks(2000);
const kept: Record<string, string[]> = {};
links.forEach(({ link, words, hosts, ids }, i) => {
  const out = old.blind([`Link: ${link}`], LINK_OPTIONS(i)).texts[0] as string;
  const left = [...[...words, ...hosts].filter((w) => wordLeft(out, w)), ...ids.filter((id) => idLeft(out, id))];
  if (left.length) kept[i] = left;
});
const file = join(ROOT, 'test', 'support', 'kept-by-060.json');
writeFileSync(file, `${JSON.stringify({ fingerprint: linksFingerprint(links), links: links.length, kept })}\n`);
console.log(`wrote ${file}: ${Object.keys(kept).length} of ${links.length} links keep a word under 0.6.0`);
