/**
 * Generated links for the comparison with Blind 0.6.0 in
 * `test/consumer-regressions.test.ts`: addresses with escaped letters and
 * separators, held hosts, the separators `+ _ - %` between them, and chains
 * of addresses where one starts on another's host (`ana@cedar.example@...`),
 * and identifiers glued before or after a held host (`12345quorvex.example`,
 * `quorvex.exampleab12cd34`), the host written plainly or with escapes
 * (`quo%72vex.example`, `quorvex%2Eexample`), after a separator, glued to
 * what comes before, or right after an address (`ana@host.example12345...`),
 * with an escape before them now and then: a control character (`%0A`), a
 * UTF-8 character (`%C3%A9`) or an escaped digit (`%35`), held hosts glued
 * to one another (`quorvex.examplequorvex.example`, the dotless `intranet`
 * repeated), and a known address written with an escaped dot after an
 * allowed host (`t%65am%40post.example%2Eex%61m%70le`, `b%69lling@post.example%2Ea.example`)
 * in several shapes,
 * from fixed sequences, so the same seed gives the same links. Every value is
 * invented and every host is under `.example`. `scripts/kept-by-060.ts`
 * rebuilds `kept-by-060.json` from them.
 */
export interface GeneratedLink {
  link: string;
  /** The local-part words of the link's addresses. */
  words: string[];
  /** The label of each address host (`harlow` of `harlow.example`). */
  hosts: string[];
  /** The identifiers glued to a held host, read as substrings (see `idLeft`). */
  ids: string[];
}

export function makeLinks(n: number, seed0 = 20261130): GeneratedLink[] {
  let seed = seed0;
  const next = (k: number): number => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % k;
  // A second sequence for the glued identifiers, so the rest of each link is what it was before they were added.
  let seed2 = seed0 + 7;
  const next2 = (k: number): number => ((seed2 = (Math.imul(seed2, 1103515245) + 12345) >>> 0) >>> 16) % k;
  // Digits, letters and digits, and letters only: 0.6.0 scrambled the first two with the host's first label. The short
  // one is three characters, ending in `qz`, which starts no fake host label, so neither a scrambled digit before a fake
  // host nor a scramble that happens to give a character back reads as it.
  const IDS = ['12345', '73019', 'ab12cd34', 'q7x2m9', '9qz', 'tuvwxy', 'kqzrnv'];
  const pick = <T>(xs: readonly T[]): T => xs[next(xs.length)] as T;
  // No word of the fake host lists (`vidal` is one), so a fake host never reads as a word left in place.
  const NAMES = ['ana', 'ruiz', 'belen', 'ortega', 'dana', 'mercer', 'rosa', 'quillon', 'ines', 'marlow'];
  const HOSTS = ['harlow.example', 'thirdhost.example', 'quorvex.example', 'sns.quorvex.example'];
  const JOIN = ['.', '_', '+', '-', '%2E', '%2B', '%5F', '%2D'];
  const SEP = ['/', '?q=', '&e=', '%2F', '-', '+', '_', '%3A', '=', '%20', '100%'];
  const escapeOne = (w: string): string => {
    const i = next(w.length);
    return `${w.slice(0, i)}%${w.charCodeAt(i).toString(16).toUpperCase()}${w.slice(i + 1)}`;
  };
  const links: GeneratedLink[] = [];
  for (let k = 0; k < n; k++) {
    const words: string[] = [];
    const hosts: string[] = [];
    let path = 'https://app.payhost.example/';
    const parts = 1 + next(3);
    for (let p = 0; p < parts; p++) {
      if (p > 0) path += pick(SEP);
      if (next(4) === 0) {
        path += pick(['files', 'page', '2026', 'inv']);
        continue;
      }
      const ws = [pick(NAMES), ...(next(2) ? [pick(NAMES)] : [])];
      words.push(...ws);
      const written = ws.map((w) => (next(5) === 0 ? escapeOne(w) : w));
      const host = pick(HOSTS);
      hosts.push(host.split('.').at(-2) as string);
      path += written.join(pick(JOIN)) + (next(3) === 0 ? '%40' : '@') + host;
      if (next(5) === 0) {
        // A chain: another at sign and host right after, then another address after `_`, `-` or `+`.
        const second = pick(HOSTS);
        const third = pick(HOSTS);
        const local = [pick(NAMES), pick(NAMES)];
        words.push(...local);
        hosts.push(second.split('.').at(-2) as string, third.split('.').at(-2) as string);
        path += `@${second}${pick(['_', '-', '+'])}${local.join('.')}@${third}`;
      }
    }
    const ids: string[] = [];
    if (next2(3) === 0) {
      const id = IDS[next2(IDS.length)] as string;
      const held = ['quorvex.example', 'sns.quorvex.example', 'quo%72vex.example', 'quorvex%2Eexample', 'quorv%65x.example'][next2(5)] as string;
      ids.push(id);
      hosts.push('quorvex');
      // After a separator, glued to what comes before, or right after an address of its own.
      const where = next2(3);
      if (where === 0) path += ['/', '?q=', '%2F', '-'][next2(4)];
      if (where === 2) {
        const local = pick(NAMES);
        const host = pick(HOSTS);
        words.push(local);
        hosts.push(host.split('.').at(-2) as string);
        path += `/${local}@${host}`;
      }
      path += ['', '', '', '%0A', '%09', '%7F', '%C3%A9', '%E2%80%9C', '%35'][next2(9)] as string;
      path += next2(2) ? `${id}${held}` : `${held}${id}`;
    }
    if (next2(4) === 0) {
      // Held hosts glued to one another, dotted or dotless: each is replaced once, and the link stays about as long.
      const glued = ['quorvex.example', 'intranet', 'quo%72vex.example'][next2(3)] as string;
      path += `/${glued.repeat(2 + next2(6))}`;
      hosts.push(glued === 'intranet' ? 'intranet' : 'quorvex');
    }
    if (next2(5) === 0) {
      // A known address whose host goes on past an escaped dot after the allowed `post.example`: `team@post.example.example`
      // or `billing@post.example.a.example`, the local part plain, with an escaped letter (its last one too) or escaped whole, the
      // labels after `post.example` plain or escaped and their dots written or escaped, mixed, then the end of the link, a
      // trailing at sign, more of the link, or a second address right after it. Or `billing@post.examplex.example`, an
      // escaped letter inside the label after `post.example` (`post.example%78.example`).
      if (next2(4) === 0) {
        path += `/${['b%69lling', 'billing'][next2(2)] as string}${['%40', '@'][next2(2)] as string}post.example%78${['.', '%2E'][next2(2)] as string}example`;
      }
      const billing = next2(2) === 0;
      const local = billing ? ['billing', 'b%69lling', 'billin%67', '%62%69%6C%6C%69%6E%67'][next2(4)] : ['team', 't%65am', 'tea%6D', '%74%65%61%6D'][next2(4)];
      const dot = (): string => ['%2E', '%2e', '.'][next2(3)] as string;
      const rest = billing ? `${['%2E', '%2e'][next2(2)] as string}${['a', '%61'][next2(2)] as string}${dot()}example` : `${['%2E', '%2e'][next2(2)] as string}${['example', 'ex%61m%70le'][next2(2)] as string}`;
      path += `/${local as string}${['%40', '@'][next2(2)] as string}post.example${rest}${['', '', '@', '/next', '?x=1', '@other.example', '+a@other.example', '%2Ba@other.example'][next2(8)] as string}`;
    }
    if (next2(5) === 0) {
      // A known role address at the allowed `post.example`, its host ending there, in a role word or in two letters
      // (`info@post.example`, `.info`, `.mx`), its last letter escaped or not, and a second address glued after it.
      const tail = ['', '%2Einfo', '%2Emx'][next2(3)] as string;
      path += `/${['inf%6F', 'info', '%69%6E%66%6F'][next2(3)] as string}${['%40', '@'][next2(2)] as string}post.example${tail}${['%2Bx%40', '_x@', '@', '+a@'][next2(4)] as string}other.example`;
    }
    if (next2(6) === 0) {
      // A held host whose reading goes on past an escaped dot into an allowed provider's host: still replaced.
      path += `/${['info', 'ana'][next2(2)] as string}@quorvex.example%2E${['gmail.com', 'post.example'][next2(2)] as string}`;
      hosts.push('quorvex');
    }
    links.push({ link: path, words: [...new Set(words)], hosts: [...new Set(hosts)], ids });
  }
  return links;
}

/** Whether `word` is left in `out` as a word of its own, as written or with its ASCII escapes decoded, in any letter case. */
export function wordLeft(out: string, word: string): boolean {
  const re = new RegExp(`(?<![a-z])${word}(?![a-z])`);
  const lower = out.toLowerCase();
  return re.test(lower) || re.test(lower.replace(/%([0-9a-f]{2})/g, (m: string, h: string) => (parseInt(h, 16) < 0x80 ? String.fromCharCode(parseInt(h, 16)) : m)));
}

/**
 * Whether the identifier `id` is left anywhere in `out`, as written or with its ASCII escapes decoded, in any letter
 * case. An escape's own hex digits are no identifier (`%C3%A9` before `brindle` holds no `9b`): the rest of an escape
 * is read as a `%` alone.
 */
export function idLeft(out: string, id: string): boolean {
  const lower = out.toLowerCase();
  const written = lower.replace(/%[0-9a-f]{2}/g, '%');
  const decoded = lower.replace(/%([0-9a-f]{2})/g, (m: string, h: string) => (parseInt(h, 16) < 0x80 ? String.fromCharCode(parseInt(h, 16)) : '%'));
  return written.includes(id) || decoded.includes(id);
}

/** The known role addresses the generator writes at `post.example` (the last two built so no literal reads as a host outside `.example`). */
export const KNOWN_ROLE = ['info@post.example', ['info@post.example.', 'info'].join(''), ['info@post.example.', 'mx'].join('')];

/** The options each generated link is blinded with, the same for 0.6.0 and for this branch. */
export const LINK_OPTIONS = (i: number) => ({
  seed: `cmp-${i}`,
  replaceWith: 'fake' as const,
  allowDomains: ['post.example'],
  known: [
    { kind: 'domain' as const, value: 'quorvex.example' },
    { kind: 'domain' as const, value: 'intranet' },
    { kind: 'email' as const, value: 'team@post.example.example' },
    { kind: 'email' as const, value: 'billing@post.example.a.example' },
    { kind: 'email' as const, value: 'billing@post.examplex.example' },
    ...KNOWN_ROLE.map((value) => ({ kind: 'email' as const, value })),
  ],
});

/**
 * How `kept-by-060.json` reads what is left: address words as whole words, held hosts and identifiers as substrings.
 * Change it with the reading, so a fixture read another way is refused.
 */
export const KEPT_RULES = 'words whole, hosts and ids as substrings';

/**
 * A short fingerprint (FNV-1a) of everything the comparison reads for each link: its text, the options it is blinded
 * with, the words, hosts and identifiers it tracks, and `KEPT_RULES`, so a fixture built from other links, other
 * options or another reading is refused.
 */
export function linksFingerprint(links: readonly GeneratedLink[]): string {
  let h = 0x811c9dc5;
  const feed = (s: string): void => {
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    h = Math.imul(h ^ 10, 0x01000193) >>> 0;
  };
  feed(KEPT_RULES);
  links.forEach(({ link, words, hosts, ids }, i) => feed(JSON.stringify([link, LINK_OPTIONS(i), words, hosts, ids])));
  return h.toString(16).padStart(8, '0');
}
