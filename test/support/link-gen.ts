/**
 * Generated links for the round-7 comparison with Blind 0.6.0 in
 * `test/consumer-regressions.test.ts`: addresses with escaped letters and
 * separators, held hosts and the separators `+ _ - %` between them, from a
 * fixed sequence, so the same seed gives the same links. Every value is
 * invented and every host is under `.example`.
 */
export interface GeneratedLink {
  link: string;
  /** The local-part words of the link's addresses. */
  words: string[];
  /** The label of each address host (`harlow` of `harlow.example`). */
  hosts: string[];
}

export function makeLinks(n: number, seed0 = 20261130): GeneratedLink[] {
  let seed = seed0;
  const next = (k: number): number => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % k;
  const pick = <T>(xs: readonly T[]): T => xs[next(xs.length)] as T;
  const NAMES = ['ana', 'ruiz', 'belen', 'ortega', 'dana', 'mercer', 'rosa', 'vidal', 'ines', 'marlow'];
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
    }
    links.push({ link: path, words: [...new Set(words)], hosts: [...new Set(hosts)] });
  }
  return links;
}
