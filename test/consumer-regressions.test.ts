import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { blind, createUnblinder, unblind, type KnownValue, type Mapping } from '../src/index.js';
import { idLeft, KNOWN_ROLE, linksFingerprint, LINK_OPTIONS, makeLinks, wordLeft } from './support/link-gen.js';
import { matches } from '../src/matches.js';

/** A later turn of the conversation `first` started, on a copy of its mapping. */
const later = (texts: string[], mapping: Mapping, known: KnownValue[] = []) =>
  blind(texts, { known, mapping: structuredClone(mapping) });
const roundTrips = (r: ReturnType<typeof blind>, texts: string[]): void => {
  expect(r.texts.map((t) => unblind(t, r.mapping).text)).toEqual(texts);
};
const people = (m: Mapping): string[] => m.pairs.filter((p) => p.kind === 'person').map((p) => p.real);

/** A mapping as blind 0.6.0 wrote it for `"QUORVEX LTD" <billing@quorvex.example>`: every word a person, legal form included. */
const OLD_CAPITALS: Mapping = {
  version: 1, seed: 'capitals-0.6.0', replaceWith: 'fake', factor: 1.2, dayShift: 7, dateOrder: 'dmy', refYear: 2026,
  pairs: [
    { kind: 'person', real: 'QUORVEX', fake: 'HOLLOWAY' },
    { kind: 'person', real: 'LTD', fake: 'MERCER' },
    { kind: 'email', real: 'billing@quorvex.example', fake: 'billing@ashby-studio.example' },
    { kind: 'person', real: 'Quorvex', fake: 'Holloway' },
    { kind: 'person', real: 'Ltd', fake: 'Mercer' },
    { kind: 'domain', real: 'quorvex.example', fake: 'ashby-studio.example' },
  ],
};

describe('a company sender written in capitals (#80)', () => {
  it.each([
    '"QUORVEX LTD" <billing@quorvex.example>',
    'QUORVEX LTD <billing@quorvex.example>',
    '"NORVALE TRADING GMBH" <rechnung@norvale.example>',
    '"HARLOW PTE" <accounts@harlow.example>',
  ])('C2: %s keeps its trailing legal form out of the person name, which is replaced as before', (header) => {
    const r = blind([header], { replaceWith: 'fake', known: [], seed: 'capitals' });
    const legal = /(?:GMBH|LTD|PTE)(?=")|LTD(?= <)/.exec(header)![0];
    expect(people(r.mapping)).not.toContain(legal);
    expect(people(r.mapping).length).toBeGreaterThan(0);
    expect(r.texts[0]).toContain(` ${legal}`);
    expect(r.texts[0]).not.toMatch(/QUORVEX|NORVALE|TRADING|HARLOW/);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [header]);
  });

  it('C21: a later turn whose footer writes a legal form is no person hit', () => {
    const first = blind(['"QUORVEX LTD" <billing@quorvex.example>'], { replaceWith: 'fake', known: [], seed: 'capitals' });
    const src = ['© 2026 Harlow Pte Ltd. 16 Marlow Quay, Singapore', 'Thanks, QUORVEX LTD and Quorvex Ltd.'];
    const next = later(src, first.mapping, [{ kind: 'org', value: 'Harlow Pte Ltd.' }]);
    expect(next.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    expect(next.texts[0]).toMatch(/ Ltd\. 16 Marlow Quay/);
    expect(next.texts[1]).not.toMatch(/quorvex/i);
    expect(people(next.mapping).filter((w) => /^(?:LTD|Ltd)$/.test(w))).toEqual([]);
    roundTrips(next, src);
  });

  it('C21: a mapping from an earlier version that holds a legal form as a person word is taken, and the legal form is still looked for', () => {
    const src = ['Thanks, Quorvex. LTD stays.'];
    const next = later(src, OLD_CAPITALS);
    expect(next.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    expect(next.texts[0]).toBe('Thanks, Holloway. MERCER stays.');
    // Every earlier pair stays, so an answer that writes an earlier fake still comes back.
    expect(next.mapping.pairs.slice(0, OLD_CAPITALS.pairs.length)).toEqual(OLD_CAPITALS.pairs);
    roundTrips(next, src);
  });

  it('C3: every word of a known person is a person word, a legal form included, as the caller gave it', () => {
    const src = ['Thanks from Quorvex Ltd.', 'Registered as a private Ltd. in 2019, LTD for short.'];
    const r = blind(src, { replaceWith: 'fake', known: [{ kind: 'person', value: 'quorvex ltd' }], seed: 'capitals' });
    expect(people(r.mapping)).toEqual(expect.arrayContaining(['Quorvex', 'Ltd', 'LTD']));
    expect(r.texts.join('\n')).not.toMatch(/Quorvex|Ltd/i);
    expect(r.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    roundTrips(r, src);
  });

  it('C2: a sender in mixed case ending in a legal form in capitals is read as before, a person', () => {
    const r = blind(['"Quorvex LTD" <billing@quorvex.example>'], { replaceWith: 'fake', known: [], seed: 'capitals' });
    expect(people(r.mapping)).toContain('Quorvex');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, ['"Quorvex LTD" <billing@quorvex.example>']);
  });

  it('C3: a known person made only of a legal form is still replaced, as the caller gave it', () => {
    const src = ['Ask Pte about it.'];
    const r = blind(src, { replaceWith: 'fake', known: [{ kind: 'person', value: 'Pte' }], seed: 'capitals' });
    expect(r.texts[0]).not.toMatch(/Pte/);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, src);
  });
});

describe('a held host inside another link (#81)', () => {
  const ENCODED = 'Unsubscribe: https://tracker.mailhub.example/r?u=https%3A%2F%2Fsns.us-east-1.tealcloud.example%2Funsubscribe.html%3Fid%3D42';
  const PATH = 'Pay online: https://invoice.payhost.example/i/quorvex.example/inv/2026-0042';
  const escapes = (s: string): string[] => s.match(/%[0-9A-Fa-f]{2}/g) ?? [];

  it('C2: a host from an earlier turn inside a percent-encoded link is replaced, and every escape stays as written', () => {
    const first = blind(['From: <no-reply@sns.tealcloud.example>'], { replaceWith: 'fake', known: [], seed: 'links' });
    const next = later([ENCODED], first.mapping);
    const out = next.texts[0]!;
    expect(out).not.toMatch(/tealcloud/i);
    expect(escapes(out)).toEqual(escapes(ENCODED));
    // As in 0.6.0 the word after `%2F` is scrambled (the escape's digits made it a run of six or more), the escape kept.
    expect(out).toMatch(/%2F[a-z]{11}\.html%3Fid%3D42$/);
    // The inner link still decodes to a link.
    const inner = decodeURIComponent(new URL(out.slice('Unsubscribe: '.length)).searchParams.get('u')!);
    expect(new URL(inner).hostname.endsWith('.example')).toBe(true);
    expect(next.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    roundTrips(next, [ENCODED]);
  });

  it('C2: a host from an earlier turn as a path segment of another link is replaced', () => {
    const first = blind(['From: Billing <billing@quorvex.example>'], { replaceWith: 'fake', known: [], seed: 'links' });
    const next = later([PATH], first.mapping);
    expect(next.texts[0]).not.toMatch(/quorvex/i);
    expect(next.texts[0]).toMatch(/\/i\/[a-z-]+\.example\/inv\//);
    expect(next.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    roundTrips(next, [PATH]);
  });

  it('C2: the same in one call, with the host found in the header of the same text', () => {
    const src = ['From: <no-reply@sns.tealcloud.example>\n' + ENCODED, 'From: <billing@quorvex.example>\n' + PATH];
    const r = blind(src, { replaceWith: 'fake', known: [], seed: 'links' });
    expect(r.texts.join('\n')).not.toMatch(/tealcloud|quorvex/i);
    expect(escapes(r.texts[0]!)).toEqual(escapes(src[0]!));
    expect(r.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    roundTrips(r, src);
  });

  it('C3: a known host written only inside another link is replaced there', () => {
    const r = blind([PATH], { replaceWith: 'fake', known: [{ kind: 'domain', value: 'quorvex.example' }], seed: 'links' });
    expect(r.texts[0]).not.toMatch(/quorvex/i);
    expect(r.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    roundTrips(r, [PATH]);
  });

  it('C1: escapes stay as written when scrambling a link, and a dotted file name that is no held host stays', () => {
    const src = ['See https://files.harbourline.example/docs%2Funsubscribe.html%3Fid%3D42%26ref%3Dabcdef12 now'];
    const r = blind(src, { replaceWith: 'fake', known: [], seed: 'links' });
    expect(escapes(r.texts[0]!)).toEqual(escapes(src[0]!));
    expect(r.texts[0]).toMatch(/\/docs%2F[a-z]{11}\.html%3Fid%3D\d+%26ref%3D[A-Za-z0-9]{8} now$/);
    expect(r.texts[0]).not.toContain('unsubscribe');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, src);
  });
});

describe('a substitute host label written alone (#37)', () => {
  const header = ['From: Dana Mercer <dana@northwind.example>', 'Audit from sa@site-audit.example'];
  const first = blind(header, { replaceWith: 'fake', known: [], seed: 'org-domain' });
  const labelOf = (real: string): string => first.mapping.pairs.find((p) => p.kind === 'domain' && p.real === real)!.fake.split('.')[0]!;
  const north = labelOf('northwind.example');
  const audit = labelOf('site-audit.example');
  const titled = (label: string, join: string): string => label.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(join);
  const sentence = (label: string): string => label[0]!.toUpperCase() + label.slice(1);

  it('C60: the fakes are two words joined by a hyphen', () => {
    expect(north).toMatch(/^[a-z]+-[a-z]+$/);
    expect(audit).toMatch(/^[a-z]+-[a-z]+$/);
  });

  it('C60: restores the label with its hyphen as written, in sentence case, capitalised and in capitals', () => {
    const answer = `Not sent to your ${north} address. ${sentence(audit)} sent a report (the ${audit} email, ${audit.toUpperCase()}, ${titled(audit, '-')}). Write to ${north}.example or www.${north}.example.`;
    expect(unblind(answer, first.mapping)).toEqual({
      text: 'Not sent to your northwind address. Site-audit sent a report (the site-audit email, SITE-AUDIT, Site-Audit). Write to northwind.example or www.northwind.example.',
      invented: [],
      collisions: [],
    });
    expect(unblind(`${sentence(north)} wrote.`, first.mapping).text).toBe('Northwind wrote.');
  });

  it('C60: the label written with a space stays; each word capitalised it is listed in invented, in any other form not', () => {
    const answer = `${titled(audit, ' ')} says so; the ${audit.replace('-', ' ')} team, ${titled(audit, ' ').toUpperCase()}, ${titled(audit, '  ')} and ${titled(audit, '\n')}.`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [titled(audit, ' ')], collisions: [] });
  });

  it('C60: the label with its hyphen in another letter case stays and is not listed', () => {
    const odd = audit.replace(/-(\w)/, (_m, c: string) => `-${c.toUpperCase()}`);
    const answer = `the ${odd} team`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it('C60: leaves a label inside a longer word or address alone', () => {
    const answer = `pre-${north} and ${north}-ish and x@${north} and ${north}.co.uk`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it('C60: never restores a one-word label, which may be an ordinary word (#72)', () => {
    const mapping: Mapping = { ...first.mapping, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'harbour.example' }] };
    expect(unblind('Meet at the harbour, not Harbour.', mapping)).toEqual({ text: 'Meet at the harbour, not Harbour.', invented: [], collisions: [] });
  });

  it('C60: leaves a label that a real value of the mapping is written as, and one two hosts share, and lists them', () => {
    const mapping: Mapping = {
      ...first.mapping,
      pairs: [
        { kind: 'org', real: 'North Consulting', fake: 'Kestrel Partners' },
        { kind: 'domain', real: 'northwind.example', fake: 'north-consulting.example' },
        { kind: 'domain', real: 'fernway.example', fake: 'south-studio.example' },
        { kind: 'domain', real: 'sub.ashgrove.example', fake: 'mail.south-studio.example' },
      ],
    };
    const answer = 'North-Consulting, North Consulting and south-studio wrote.';
    expect(unblind(answer, mapping)).toEqual({ text: answer, invented: ['North-Consulting', 'North Consulting', 'south-studio'], collisions: [] });
  });

  it('C22/C60: streamed unblind restores labels exactly as one-shot unblind, in any chunking', () => {
    const answer = Array.from({ length: 40 }, (_, i) => `Line ${i}: ${titled(audit, '-')} flagged ${north}; ${audit.replace('-', ' ')} too.`).join('\n');
    const whole = unblind(answer, first.mapping);
    expect(whole.text).toContain('Site-Audit flagged northwind;');
    for (const size of [1, 5, 17, 64]) {
      const u = createUnblinder(first.mapping);
      let out = '';
      for (let i = 0; i < answer.length; i += size) out += u.push(answer.slice(i, i + size));
      const end = u.end();
      expect(out + end.text).toBe(whole.text);
      expect(end.invented).toEqual(whole.invented);
    }
  });

  it('C1/C60: a host label the input already writes is drawn again, so the text round trips', () => {
    const hostLabel = (r: ReturnType<typeof blind>): string => r.mapping.pairs.find((p) => p.kind === 'domain' && p.real === 'northwind.example')!.fake.split('.')[0]!;
    // Without the label in the input, this seed draws it.
    expect(hostLabel(blind([header[0]!, 'The parts came too.'], { replaceWith: 'fake', known: [], seed: 'org-domain' }))).toBe(north);
    const plain = `${titled(north, ' ')} sent the parts, and ${north} too.`;
    const src = [header[0]!, plain];
    const r = blind(src, { replaceWith: 'fake', known: [], seed: 'org-domain' });
    expect(hostLabel(r)).not.toBe(north);
    expect(r.texts[1]).toBe(plain);
    roundTrips(r, src);
  });

  it('C1/C60: the same for a label the input writes in capitals with its hyphen', () => {
    const plain = `See ${north.toUpperCase()} for parts.`;
    const r = blind([header[0]!, plain], { replaceWith: 'fake', known: [], seed: 'org-domain' });
    expect(r.mapping.pairs.find((p) => p.kind === 'domain' && p.real === 'northwind.example')!.fake.split('.')[0]).not.toBe(north);
    expect(r.collisions).toEqual([]);
    roundTrips(r, [header[0]!, plain]);
  });

  it('C60: a later turn that writes an earlier host label with its hyphen lists that domain pair in collisions', () => {
    const index = first.mapping.pairs.findIndex((p) => p.kind === 'domain' && p.real === 'northwind.example');
    const src = [`Their slug is ${north}.`, `${titled(north, '-')} ships parts.`];
    const next = later(src, first.mapping);
    expect(next.texts).toEqual(src);
    expect(next.collisions).toEqual([{ kind: 'domain', index }]);
    // That is the text that would not come back as written.
    expect(unblind(next.texts[0]!, next.mapping).text).not.toBe(src[0]);
  });

  it('C1/C60: a later turn that writes an earlier host label with a space, or in Spanish prose, round trips with no collision', () => {
    const es = blind(['De: <info@quorvex.example>'], { replaceWith: 'fake', known: [], seed: 'etiqueta' });
    const label = es.mapping.pairs.find((p) => p.kind === 'domain')!.fake.split('.')[0]!;
    const src = [`Quedamos en ${titled(label, ' ')} a las cinco.`, `We met ${titled(north, ' ')} at the fair.`];
    const both: Mapping = { ...first.mapping, pairs: [...first.mapping.pairs, ...es.mapping.pairs.filter((p) => p.kind === 'domain')] };
    const next = later(src, both);
    expect(next.collisions).toEqual([]);
    roundTrips(next, src);
  });
});

describe('legal forms that are also names (#80, round 2)', () => {
  it('C2: a person whose name is a short legal form or a Title-case Inc or Corp is replaced everywhere', () => {
    const src = ['From: "Marta Sau" <msau_77@gmail.com>\n\nMarta Sau will call you. Sau said so.'];
    const r = blind(src, { replaceWith: 'fake', known: [], seed: 'names' });
    expect(r.texts[0]).not.toMatch(/Marta|Sau/);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, src);
    for (const [value, text] of [['Marta Sau', 'Marta Sau called. Sau will call back.'], ['Ada Ag', 'Thanks for asking Ada Ag. Ag replied.'], ['Lena Corp', 'Lena Corp called. Corp will write.'], ['Ivo Inc', 'Ivo Inc called. Inc will write.']] as const) {
      const k = blind([text], { replaceWith: 'fake', known: [{ kind: 'person', value }], seed: 'names' });
      expect(k.texts[0]).not.toContain(value.split(' ')[1]);
      expect(k.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
      roundTrips(k, [text]);
    }
  });

  it('C2: a greeting to a company and a surname that is a short legal form are no hit', () => {
    const src = ['Dear Quorvex Ltd,\n\nThe report is ready. Dr. Sau will call.\n\nRegards,\nMarta Sau'];
    const r = blind(src, { replaceWith: 'fake', known: [], seed: 'names' });
    expect(r.texts[0]).not.toMatch(/Sau/);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, src);
  });

  it.each([
    '"QUORVEX PTE" <billing_q@gmail.com>',
    '"HARLOW PTE" <harlow_pte@gmail.com>',
  ])('C2: %s at a public provider has its name replaced as before and its legal form kept', (header) => {
    const r = blind([header], { replaceWith: 'fake', known: [], seed: 'names' });
    expect(r.texts[0]).not.toMatch(/QUORVEX|HARLOW/);
    expect(r.texts[0]).toMatch(/ PTE" </);
    expect(people(r.mapping)).not.toContain('PTE');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [header]);
  });

  it('C2: a sender with a company word at a public provider stays as written, as before', () => {
    const src = ['"Support Team" <help_desk@gmail.com>'];
    const r = blind(src, { replaceWith: 'fake', known: [], seed: 'names' });
    expect(r.texts[0]).toMatch(/^"Support Team" </);
    expect(r.mapping.pairs.some((p) => p.kind === 'org')).toBe(false);
  });

  it.each(['"NORVALE SA" <facturas@norvale.example>', '"KESTREL AG" <rechnung@kestrel.example>'])(
    'C2: %s, ending in a short legal form in capitals, is an org',
    (header) => {
      const r = blind([header], { replaceWith: 'fake', known: [], seed: 'names' });
      expect(people(r.mapping)).toEqual([]);
      expect(r.mapping.pairs.some((p) => p.kind === 'org')).toBe(true);
      expect(r.leaks.ok).toBe(true);
      roundTrips(r, [header]);
    },
  );

  it('C21: a legal form listed as a person, carried in one letter case only, is looked for as before', () => {
    const first = blind(['Ask Pte about it.'], { replaceWith: 'fake', known: [{ kind: 'person', value: 'Pte' }], seed: 'names' });
    const next = later(['Pte replied.'], first.mapping);
    expect(next.texts[0]).not.toMatch(/Pte/);
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, ['Pte replied.']);
  });

  it('C21: a mapping from an earlier version that holds a short surname is looked for as before', () => {
    const old: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'person', real: 'Sau', fake: 'Holloway' }] };
    const src = ['Sau confirmed the meeting. Marta Sau signed.'];
    const next = later(src, old);
    expect(next.texts[0]).not.toMatch(/Sau/);
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, src);
  });

  it('C21: an earlier version\'s INC and Inc person pairs are looked for as any carried name', () => {
    const old: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'person', real: 'INC', fake: 'WHEELER' }, { kind: 'person', real: 'Inc', fake: 'Wheeler' }] };
    const src = ['Harlow Inc. wrote too.'];
    const next = later(src, old);
    expect(next.texts[0]).toBe('Harlow Wheeler. wrote too.');
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, src);
  });

  it('C3: a known person made only of a legal form is looked for by the leak check', () => {
    const r = blind(['Write to LTD today.'], { replaceWith: 'fake', known: [{ kind: 'person', value: 'LTD' }], keep: ['person'], seed: 'names' });
    expect(r.texts).toEqual(['Write to LTD today.']);
    expect(r.leaks.ok).toBe(false);
    expect(r.leaks.hits.map((h) => h.kind)).toEqual(['person']);
  });
});

describe('held hosts and secrets inside links (#81, round 2)', () => {
  const known = [{ kind: 'domain' as const, value: 'quorvex.example' }];

  it('C2: a secret field value is scrambled as a whole, whatever escapes it holds, and the escapes stay', () => {
    const src = ['Reset: https://app.harbourline.example/reset?token=abcd%2Dabcdefgh&x=1'];
    const r = blind(src, { replaceWith: 'fake', known: [], seed: 'links' });
    const value = /token=([^&]*)&x=1$/.exec(r.texts[0]!)![1]!;
    expect(value).toMatch(/^[a-z]{4}%2D[a-z]{8}$/);
    expect(value).not.toContain('abcd');
    expect(value.split('%2D')[1]).not.toBe('abcdefgh');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, src);
  });

  it('C3: a held host written with an encoded dot or hyphen inside a link is replaced, with the same escapes', () => {
    const src = ['Go: https://cdn.payhost.example/r?u=quorvex%2Eexample%2Fx&v=harlow%2Dquay.example'];
    const r = blind(src, { replaceWith: 'fake', known: [...known, { kind: 'domain', value: 'harlow-quay.example' }], seed: 'links' });
    const out = r.texts[0]!;
    expect(out).not.toMatch(/quorvex|harlow/i);
    // A dot written `%2E` is written `%2E` in the fake host, and a hyphen written `%2D` is written `%2D`.
    expect(out).toMatch(/u=[a-z]+-[a-z]+%2Eexample%2Fx&v=[a-z]+%2D[a-z]+\.example$/);
    expect(r.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    roundTrips(r, src);
  });

  it.each([
    'https://cdn.payhost.example/logos/quorvex.example.png',
    `https://cdn.payhost.example/www.quorvex.example${'.html'}`,
    'https://cdn.payhost.example/web/2026/quorvex.example.zip?x=1',
    'https://cdn.payhost.example/i/quorvex.example.invalid/inv',
  ])('C2: a held host followed by more labels is replaced and the rest kept: %s', (link) => {
    const first = blind(['From: Billing <billing@quorvex.example>'], { replaceWith: 'fake', known: [], seed: 'links' });
    const next = later([link], first.mapping);
    expect(next.texts[0]).not.toMatch(/quorvex/i);
    expect(next.texts[0]!.slice(-12)).toBe(link.slice(-12));
    expect(next.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    roundTrips(next, [link]);
  });

  timed('C41: runs of many labels and links with very long hyphenated words take time linear in their length', () => {
    const time = (text: string): number => cpuTime(() => blind([text], { replaceWith: 'fake', known, seed: 'links' }));
    const dots = time(`https://cdn.payhost.example/${'a.'.repeat(16000)}other.example`);
    expect(dots, `a link of 16,000 \`a.\` labels: ${dots.toFixed(2)} ms`).toBeLessThan(3000);
    const word = Array.from({ length: 4000 }, () => 'abcd').join('-');
    const words = time(Array.from({ length: 20 }, (_, i) => `https://h${i}.payhost.example/${word}`).join('\n'));
    expect(words, `20 links with a word of 4,000 hyphenated parts: ${words.toFixed(2)} ms`).toBeLessThan(3000);
  });

  it('C2: a link the mapping already holds keeps its saved fake, and the leak check still fails closed on a host in it', () => {
    const link = 'https://invoice.payhost.example/i/quorvex.example/inv/2026-0042';
    const saved = 'https://ashby.meadow-advisory.example/i/quorvex.example/inv/7391-2208';
    const old: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'quorvex.example', fake: 'brindle-studio.example' }, { kind: 'url', real: link, fake: saved }] };
    const next = later([`Pay: ${link}`], old);
    expect(next.texts[0]).toBe(`Pay: ${saved}`);
    expect(next.leaks.ok).toBe(false);
    expect(next.leaks.hits.map((h) => h.kind)).toEqual(['domain']);
  });

  it('C1: after an escape a mapped name gets its fake, and any other word is scrambled as 0.6.0 did', () => {
    const first = blind(['Dana Mercer <dana@northwind.example>'], { replaceWith: 'fake', known: [], seed: 'links' });
    const src = ['Form: https://forms.payhost.example/f?n=Dana%20Mercer&q=Quillon%20Lane'];
    const next = later(src, first.mapping);
    const fake = (real: string): string => first.mapping.pairs.find((p) => p.kind === 'person' && p.real === real)!.fake;
    expect(next.texts[0]).toMatch(new RegExp(`n=${fake('Dana')}%20${fake('Mercer')}&q=Quillon%20[A-Z][a-z]{3}$`));
    expect(next.texts[0]).not.toContain('Lane');
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, src);
  });
});

/** The least CPU time of five runs of `run`, in milliseconds, after one run to warm up: other work on the machine adds to it, never takes away. */
const cpuTime = (run: () => void): number => {
  run();
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const t = process.cpuUsage();
    run();
    const d = process.cpuUsage(t);
    best = Math.min(best, (d.user + d.system) / 1000);
  }
  return best;
};
/** `parts` joined by at signs: a chained address such as `x@harlow.example.dana@...` written whole would read to the fixture lint as a host outside `.example`. */
const at = (...parts: string[]): string => parts.join('@');

/** A text as written and with its ASCII escapes decoded, in lower case: a word kept as escapes is still read. */
const readable = (t: string): string => {
  const lower = t.toLowerCase();
  return `${lower}\n${lower.replace(/%([0-9a-f]{2})/g, (m: string, h: string) => (parseInt(h, 16) < 0x80 ? String.fromCharCode(parseInt(h, 16)) : m))}`;
};
/** Below this many milliseconds a ratio says little, so a smaller run is held to the floor instead. */
const FLOOR = 10;
/** The timing tests, skipped like the C41 tests where `BLIND_SKIP_PERF` is set. */
const timed = it.skipIf(Boolean(process.env.BLIND_SKIP_PERF));
/**
 * Holds `run` to time linear in its size: `run(2 * n)` takes less than three times `run(n)`, or `FLOOR`, whichever is
 * more. Each is the least CPU time of five runs. A machine busy with other work (CI runs every test file at once on
 * two CPUs) can push one measurement over, so when the first is over the bound both sizes are measured again, and the
 * test fails only when that second measurement is over too. A failure names the input and gives all four times. `n`
 * is chosen so the smaller run takes well over `FLOOR` here. Time that grows with the square of the size comes to
 * about four times the smaller run, over the bound of three, in both measurements; time that grows faster is further
 * over.
 */
const expectLinear = (input: string, run: (n: number) => void, n: number, scale: 2 | 4 | 16 = 2, bound: number = scale === 2 ? 3 : 9): void => {
  // Twice the size against three times the time; four times the size against nine times, for inputs whose time varies
  // more between runs: time that grows with the square comes to sixteen times there. A smaller bound holds work that
  // should not grow with `n` at all.
  const measure = (): [number, number] => [cpuTime(() => run(n)), cpuTime(() => run(scale * n))];
  const over = ([small, large]: [number, number]): boolean => large >= Math.max(bound * small, FLOOR);
  const times = (t: [number, number]): string => `size ${n} took ${t[0].toFixed(2)} ms, size ${scale * n} took ${t[1].toFixed(2)} ms`;
  const first = measure();
  const second = over(first) ? measure() : first;
  if (process.env.BLIND_TIMING_LOG) console.log(`TIMING ${input}: ${times(first)}${second === first ? '' : `; again ${times(second)}`}`);
  expect(over(second), `${input}: ${times(first)}; measured again, ${times(second)}`).toBe(false);
};

/**
 * Holds the work on `text` to no more than the known list itself adds: blind on `text` with four times as many known
 * addresses takes less than 1.5 times blind on it with the smaller list plus blind on a short text with the larger
 * one, measured again before failing as `expectLinear` does. Work that compares each address with each known one
 * grows with both, far over the bound.
 */
const expectKnownListAdds = (input: string, text: string, known: (n: number) => KnownValue[], n: number): void => {
  const run = (t: string, k: number) => cpuTime(() => blind([t], { seed: 'review', replaceWith: 'fake', known: known(k) }));
  const measure = (): [number, number, number] => [run(text, n), run(text, 4 * n), run('hello there', 4 * n)];
  const over = ([small, large, list]: [number, number, number]): boolean => large >= Math.max(1.5 * (small + list), FLOOR);
  const times = (t: [number, number, number]): string => `${n} known took ${t[0].toFixed(2)} ms, ${4 * n} known took ${t[1].toFixed(2)} ms, the ${4 * n} known alone ${t[2].toFixed(2)} ms`;
  const first = measure();
  const second = over(first) ? measure() : first;
  if (process.env.BLIND_TIMING_LOG) console.log(`TIMING ${input}: ${times(first)}${second === first ? '' : `; again ${times(second)}`}`);
  expect(over(second), `${input}: ${times(first)}; measured again, ${times(second)}`).toBe(false);
};

describe('capitals company senders, round 3 (#80)', () => {
  it('C21: a legal form listed as a person and written in capitals too is looked for in the next turn', () => {
    const first = blind(['Ask Pte about it. PTE replied.'], { replaceWith: 'fake', known: [{ kind: 'person', value: 'Pte' }], seed: 'names' });
    expect(people(first.mapping)).toEqual(expect.arrayContaining(['Pte', 'PTE']));
    const next = later(['Pte replied.'], first.mapping);
    expect(next.texts[0]).not.toMatch(/Pte/);
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, ['Pte replied.']);
  });

  it.each([
    ['From: "MARTA SAU" <msau_77@gmail.com>\n\nSau will call.', /Sau|SAU/],
    ['From: "Marta Pte" <mpte_77@gmail.com>\n\nPte will call.', /Pte/],
    ['From: "MARTA SAU" <marta@quorvex.example>\n\nMarta will call you tomorrow. Ask Sau.', /Sau|SAU|Marta|MARTA/],
  ])('C2: a person whose surname is a legal form keeps every copy replaced: %s', (text, original) => {
    const r = blind([text], { replaceWith: 'fake', known: [], seed: 'names' });
    expect(r.texts[0]).not.toMatch(original);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it('C2: a sender ending in a two-letter legal form at a public provider is left as before, as the provider\'s own name', () => {
    const r = blind(['"NORVALE AG" <norvale_ag@gmail.com>'], { replaceWith: 'fake', known: [], seed: 'names' });
    expect(r.texts[0]).toMatch(/^"NORVALE AG" </);
    expect(r.mapping.pairs.some((p) => p.kind === 'org')).toBe(false);
  });
});

describe('held hosts in links, round 3 (#81)', () => {
  const known = [{ kind: 'domain' as const, value: 'quorvex.example' }];
  const run = (text: string, k = known) => blind([text], { replaceWith: 'fake', known: k, seed: 'links' });

  it('C2: a secret value is counted and scrambled on its decoded letters', () => {
    const src = 'Reset: https://app.payhost.example/r?token=abcd%4Aefghijk&x=1';
    const r = run(src, []);
    const value = /token=([^&]*)&x=1$/.exec(r.texts[0]!)![1]!;
    expect(value).toMatch(/^[a-z]{4}%[0-9A-F]{2}[a-z]{7}$/);
    expect(value).not.toContain('efghijk');
    expect(String.fromCharCode(parseInt(value.slice(5, 7), 16))).toMatch(/^[A-Z]$/);
    expect(value.slice(4, 7)).not.toBe('%4A');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [src]);
  });

  it.each([
    ['https://app.payhost.example/r?u=quorvex.ex%61mple', /quorvex/i],
    ['https://cdn.payhost.example/i/pre-quorvex.example', /quorvex/i],
    ['https://cdn.payhost.example/site-quorvex.example/x', /quorvex/i],
    ['https://cdn.payhost.example/u/quorvex.example%40campaign', /quorvex/i],
    [`https://cdn.payhost.example/two/quorvex.example.harlow-quay.example${'.html'}`, /quorvex|harlow-quay/i],
  ])('C2: a held host is replaced where the leak check finds it: %s', (src, original) => {
    const r = run(src, [...known, { kind: 'domain', value: 'harlow-quay.example' }]);
    expect(r.texts[0]).not.toMatch(original);
    expect(r.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    roundTrips(r, [src]);
  });

  it('C2: each separator of the fake is written as the one in its place, and the labels before the host stay', () => {
    const r = run('https://cdn.payhost.example/i/sns.quorvex%2Eexample');
    expect(r.texts[0]).toMatch(/\/i\/sns\.[a-z]+-[a-z]+%2Eexample$/);
    expect(r.leaks.ok).toBe(true);
  });

  timed('C41: work on a link stays linear in its length, with long components and held hosts of hundreds of labels', () => {
    const host = `${Array.from({ length: 300 }, (_, i) => `l${i}`).join('.')}.quorvex.example`;
    const first = blind([`From: <ops@${host}>`], { replaceWith: 'fake', known: [], seed: 'links' });
    const link = (n: number): string => `https://cdn.payhost.example/${'a.'.repeat(n)}${host}/${'b.'.repeat(n)}x`;
    expectLinear('a link with a held host of 300 labels between runs of `a.` and `b.`', (n) => later([link(n)], first.mapping), 2000);
    const large = cpuTime(() => later([link(4000)], first.mapping));
    expect(large, `the same link, 4,000 of each: ${large.toFixed(2)} ms`).toBeLessThan(2000);
    const comp = (n: number): string => `https://cdn.payhost.example/${'a'.repeat(n)}.quorvex.example.pdf`;
    expectLinear('a link with one long component before a held host', (n) => run(comp(n)), 24000, 4);
    const claude = `See https://${'a.'.repeat(1000)}evil.example/${'b.'.repeat(2000)}x`;
    const long = cpuTime(() => blind([claude], { replaceWith: 'fake', known: [], seed: 'links' }));
    expect(long, `a link of 1,000 \`a.\` labels in its host and 2,000 in its path: ${long.toFixed(2)} ms`).toBeLessThan(1000);
    const evil = blind(['From: <a@evil.example>'], { replaceWith: 'fake', known: [], seed: 'links' });
    const held = cpuTime(() => later([`https://cdn.payhost.example/${'a.'.repeat(1000)}evil.example`], evil.mapping));
    expect(held, `a link of 1,000 \`a.\` labels before a held host: ${held.toFixed(2)} ms`).toBeLessThan(1000);
    const at = (n: number): string => `https://cdn.payhost.example/${'ab.'.repeat(n)}@`;
    expectLinear('a link of `ab.` runs ending in an at sign', (n) => run(at(n), []), 10000);
  });
});

describe('host labels, round 3 (#37)', () => {
  const header = ['From: Dana Mercer <dana@northwind.example>'];
  const first = blind(header, { replaceWith: 'fake', known: [], seed: 'org-domain' });
  const index = first.mapping.pairs.findIndex((p) => p.kind === 'domain' && p.real === 'northwind.example');
  const label = first.mapping.pairs[index]!.fake.split('.')[0]!;

  it('C60: a label written with a letter that folds to another case is no match and throws nothing, in blind, unblind and a stream', () => {
    // The long s and the Kelvin sign match `s` and `k` under case folding.
    expect(label).toMatch(/s.*k|k.*s/);
    const answer = `see ${label.replace('s', '\u017f').replace('k', '\u212a')} now`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [], collisions: [] });
    const u = createUnblinder(first.mapping);
    expect(u.push(answer) + u.end().text).toBe(answer);
    expect(later([answer], first.mapping).collisions).toEqual([]);
    const ess = `see ${label.replaceAll('s', '\u017f')} now`;
    expect(unblind(ess, first.mapping).text).toBe(ess);
    expect(() => later([ess], first.mapping)).not.toThrow();
  });

  it('C60: a later turn that writes the label as part of another host lists the domain pair, and the label stays in answers', () => {
    const next = later([`Archive: https://${label}.test/archive`], first.mapping);
    expect(next.collisions).toEqual([{ kind: 'domain', index }]);
    expect(unblind(label, next.mapping)).toEqual({ text: label, invented: [label], collisions: [] });
  });

  it('C60: a label inside a link is never touched', () => {
    const answer = `See https://other.example/${label}, www.harbourline.example/a/${label}/b, https://other.example/?q=${label}&x=1 and the path a/${label} here.`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it('C60: Markdown marks and a non-breaking hyphen keep a label a word of its own', () => {
    const nb = label.replace('-', '\u2011');
    expect(unblind(`_${label}_, *${label}* and ${nb}`, first.mapping).text).toBe('_northwind_, *northwind* and northwind');
    const two = blind(['From: <sa@site-audit.example>'], { replaceWith: 'fake', known: [], seed: 'org-domain' });
    const l2 = two.mapping.pairs.find((p) => p.kind === 'domain')!.fake.split('.')[0]!;
    expect(unblind(l2.replace('-', '\u2011'), two.mapping).text).toBe('site\u2011audit');
  });

  it('C60: a label wins over a shorter fake it holds as a word', () => {
    // These invented seeds draw an org fake that is the first word of the host label.
    let shown = 0;
    for (let i = 0; i < 400 && shown < 2; i++) {
      const r = blind(['From: Dana Mercer <dana@northwind.example>\n\nRegards,\nDana Mercer\nQuorvex Ltd'], { replaceWith: 'fake', known: [], seed: `w${i}` });
      const host = r.mapping.pairs.find((p) => p.kind === 'domain' && p.real === 'northwind.example')!.fake.split('.')[0]!;
      const org = r.mapping.pairs.find((p) => p.kind === 'org' && p.real === 'Quorvex')?.fake;
      if (!org || host.split('-')[0] !== org.toLowerCase()) continue;
      shown++;
      expect(unblind(`It came from your ${host} address, ${org}.`, r.mapping).text).toBe('It came from your northwind address, Quorvex.');
    }
    expect(shown).toBeGreaterThan(0);
  });

  it('C60: blind never draws an ordinary Spanish word as a host label, and unblind never gives one back', () => {
    for (let i = 0; i < 300; i++) {
      const r = blind(['De: Pilar Gómez <pilar@quorvex.example>\n\nGracias por su consulta.'], { replaceWith: 'fake', known: [], seed: `es${i}` });
      expect(r.mapping.pairs.filter((p) => p.kind === 'domain').map((p) => p.fake.split('.')[0])).not.toContain('centro-sur');
      expect(r.mapping.pairs.filter((p) => p.kind === 'domain').map((p) => p.fake.split('.')[0])).not.toContain('centro-norte');
    }
    const mapping: Mapping = { ...first.mapping, pairs: [{ kind: 'domain', real: 'quorvex.example', fake: 'centro-sur.example' }] };
    const answer = 'La oficina de la zona centro-sur abre a las nueve.';
    expect(unblind(answer, mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it('C1/C60: the turn after a restore: blind finds no bare real label, which is why the restored answer is not sent back', () => {
    const restored = unblind(`Write to your ${label} address.`, first.mapping).text;
    expect(restored).toBe('Write to your northwind address.');
    const next = later([restored], first.mapping);
    expect(next.texts[0]).toBe(restored);
    expect(next.leaks.ok).toBe(true);
  });
});

/**
 * #80 inputs from the review rounds, with the blind text this branch writes
 * (`now`) and the text Blind 0.6.0 wrote for them (`was`, from `main`), seed
 * `r4`. The two differ only where 0.6.0 replaced a legal form as a person word
 * and in fakes drawn after it; the leak result differs only for the issue's
 * footer, which 0.6.0 withheld.
 */
const AS_IN_060: Array<{ title: string; turns: string[][]; known?: KnownValue[]; now: string[][]; ok: boolean[]; was: string[][]; wasOk: boolean[] }> = [
  { title: "a capitals sender, then its name in the next text", turns: [["From: \"NORVALE KESTREL LTD\" <info@harbourline.example>", "Ask Kestrel."]], known: undefined, now: [["From: \"RODNEY ASHBY LTD\" <info@brindle-works.example>", "Ask Ashby."]], ok: [true], was: [["From: \"RODNEY ASHBY JARVIS\" <info@brindle-works.example>", "Ask Ashby."]], wasOk: [true] },
  { title: "one letter before the legal form, kept whole as before", turns: [["From: \"Q LTD\" <billing@quorvex.example>"]], known: undefined, now: [["From: \"Q RODNEY\" <billing@brindle-works.example>"]], ok: [true], was: [["From: \"Q RODNEY\" <billing@brindle-works.example>"]], wasOk: [true] },
  { title: "one letter before the legal form at a public provider", turns: [["From: \"Q PTE\" <billing_q@gmail.com>"]], known: undefined, now: [["From: \"Q RODNEY\" <billing_q@gmail.com>"]], ok: [true], was: [["From: \"Q RODNEY\" <billing_q@gmail.com>"]], wasOk: [true] },
  { title: "an LLC sender at a public provider", turns: [["From: \"NORVALE LLC\" <billing_n@gmail.com>", "Thanks for choosing Norvale."]], known: undefined, now: [["From: \"REDFERN LLC\" <billing_n@gmail.com>", "Thanks for choosing Norvale."]], ok: [false], was: [["From: \"REDFERN LLC\" <billing_n@gmail.com>", "Thanks for choosing Norvale."]], wasOk: [false] },
  { title: "a sender named by an ordinary word", turns: [["From: \"WORK LTD\" <info@harbourline.example>", "We work every day."]], known: undefined, now: [["From: \"RODNEY LTD\" <info@brindle-works.example>", "We work every day."]], ok: [false], was: [["From: \"RODNEY ASHBY\" <info@brindle-works.example>", "We work every day."]], wasOk: [false] },
  { title: "the name in a link", turns: [["From: NORVALE LTD <info@nv.example>\n\nUnsubscribe: https://links.mailer.example/norvale/unsubscribe?utm_source=norvale"]], known: undefined, now: [["From: RODNEY LTD <info@brindle-works.example>\n\nUnsubscribe: https://links.fernhill-services.example/rodney/unsubscribe?utm_source=rodney"]], ok: [true], was: [["From: RODNEY ASHBY <info@brindle-works.example>\n\nUnsubscribe: https://links.fernhill-services.example/rodney/unsubscribe?utm_source=rodney"]], wasOk: [true] },
  { title: "the name in an image link", turns: [["From: NORVALE INC <info@nv.example>\n\nLogo: https://cdn.mailer.example/img/Norvale.png"]], known: undefined, now: [["From: RODNEY INC <info@brindle-works.example>\n\nLogo: https://cdn.fernhill-services.example/img/Rodney.png"]], ok: [true], was: [["From: RODNEY ASHBY <info@brindle-works.example>\n\nLogo: https://cdn.fernhill-services.example/img/Rodney.png"]], wasOk: [true] },
  { title: "a PTE sender, then a later turn", turns: [["From: \"NORVALE PTE\" <info@nv.example>\n\nHello."], ["Norvale sent the invoice. NORVALE again."]], known: undefined, now: [["From: \"RODNEY PTE\" <info@brindle-works.example>\n\nHello."], ["Rodney sent the invoice. RODNEY again."]], ok: [true, true], was: [["From: \"RODNEY ASHBY\" <info@brindle-works.example>\n\nHello."], ["Rodney sent the invoice. RODNEY again."]], wasOk: [true, true] },
  { title: "an LLP sender, then a later turn", turns: [["From: \"NORVALE LLP\" <info@nv.example>\n\nHello."], ["Norvale sent the invoice. NORVALE again."]], known: undefined, now: [["From: \"RODNEY LLP\" <info@brindle-works.example>\n\nHello."], ["Rodney sent the invoice. RODNEY again."]], ok: [true, true], was: [["From: \"RODNEY BAENA\" <info@brindle-works.example>\n\nHello."], ["Rodney sent the invoice. RODNEY again."]], wasOk: [true, true] },
  { title: "the first word of a longer name", turns: [["From: \"NORVALE SUPPLY LTD\" <info@nv.example>\n\nThanks for choosing Norvale."]], known: undefined, now: [["From: \"RODNEY ASHBY LTD\" <info@brindle-works.example>\n\nThanks for choosing Rodney."]], ok: [true], was: [["From: \"RODNEY ASHBY JARVIS\" <info@brindle-works.example>\n\nThanks for choosing Rodney."]], wasOk: [true] },
  { title: "a PTE. LTD. sender", turns: [["From: \"NORVALE PTE. LTD.\" <info@nv.example>\n\nNorvale Pte. Ltd. thanks you."]], known: undefined, now: [["From: \"RODNEY PTE. LTD.\" <info@brindle-works.example>\n\nRodney Pte. Ltd. thanks you."]], ok: [true], was: [["From: \"RODNEY ASHBY. JARVIS.\" <info@brindle-works.example>\n\nRodney Ashby. Jarvis. thanks you."]], wasOk: [true] },
  { title: "a PLC sender", turns: [["From: \"NORVALE PLC\" <info@nv.example>\n\nNorvale PLC."]], known: undefined, now: [["From: \"REDFERN LABS\" <info@meadow-studio.example>\n\nRedfern LABS."]], ok: [true], was: [["From: \"REDFERN LABS\" <info@meadow-studio.example>\n\nRedfern LABS."]], wasOk: [true] },
  { title: "an INC sender with its name in lower case", turns: [["From: \"NORVALE INC\" <info@nv.example>\n\nNorvale Inc. thanks you, and so does norvale."]], known: undefined, now: [["From: \"RODNEY INC\" <info@brindle-works.example>\n\nQuarrendon Inc. thanks you, and so does norvale."]], ok: [false], was: [["From: \"RODNEY ASHBY\" <info@brindle-works.example>\n\nFarrowdale Inc. thanks you, and so does norvale."]], wasOk: [false] },
  { title: "a GMBH sender", turns: [["\"NORVALE TRADING GMBH\" <rechnung@norvale.example>\n\nNorvale Trading thanks you."]], known: undefined, now: [["\"RODNEY ASHBY GMBH\" <reginald@brindle-works.example>\n\nRodney Ashby thanks you."]], ok: [true], was: [["\"RODNEY ASHBY JARVIS\" <reginald@brindle-works.example>\n\nRodney Ashby thanks you."]], wasOk: [true] },
  { title: "the issue footer after a capitals sender", turns: [["\"QUORVEX LTD\" <billing@quorvex.example>"], ["© 2026 Harlow Pte Ltd. 16 Marlow Quay, Singapore"]], known: [{"kind": "org", "value": "Harlow Pte Ltd."}], now: [["\"RODNEY LTD\" <billing@brindle-works.example>"], ["© 2026 Redfern Labs Ltd. 16 Marlow Quay, Singapore"]], ok: [true, true], was: [["\"RODNEY ASHBY\" <billing@brindle-works.example>"], ["© 2026 Redfern Labs Ltd. 16 Marlow Quay, Singapore"]], wasOk: [true, false] },
];
const LEGAL_WORD = /^(?:LTD\.?|LLC|LLP|INC\.?|GMBH|PLC|CORP\.?|PTE\.?|LIMITED)$/i;

describe('capitals senders behave as in 0.6.0 except for their legal form (#80, round 4)', () => {
  it.each(AS_IN_060)('C2/C21: $title', ({ turns, known, now, ok, was, wasOk }) => {
    let mapping: Mapping | undefined;
    turns.forEach((texts, i) => {
      const r = blind(texts, { seed: 'r4', ...(mapping ? { mapping } : { replaceWith: 'fake' as const }), known: i > 0 && known ? known : [] });
      mapping = r.mapping;
      expect(r.texts).toEqual(now[i]);
      expect(r.leaks.ok).toBe(ok[i]);
      // Against 0.6.0: a word differs only where this branch keeps a legal form, or where both write a fake no input holds.
      const input = texts.join('\n');
      r.texts.forEach((text, t) => {
        const a = text.split(/[\s"<>]+/);
        const b = (was[i] as string[])[t]!.split(/[\s"<>]+/);
        expect(a.length).toBe(b.length);
        a.forEach((word, w) => {
          if (word === b[w]) return;
          const bare = (x: string): string => x.replace(/^[^\p{L}]+|[^\p{L}.]+$/gu, '');
          expect(LEGAL_WORD.test(bare(word)) || (!input.includes(bare(word)) && !input.includes(bare(b[w]!)))).toBe(true);
        });
      });
      // The leak result is 0.6.0's, except the issue's footer, which 0.6.0 withheld for a person hit on `Ltd.`:
      // that one is computed from 0.6.0's own mapping in the round-5 test below.
      if (!(known && i === turns.length - 1)) expect(r.leaks.ok).toBe(wasOk[i]);
      roundTrips(r, texts);
    });
  });

  it('C2: a capitals sender never throws, whatever is left before its legal form', () => {
    for (const name of ['Q LTD', 'Q PTE', 'LTD', 'PTE. LTD.', 'A B LTD', 'NORVALE , LTD']) {
      for (const at of ['billing@quorvex.example', 'billing_q@gmail.com']) {
        expect(() => blind([`From: "${name}" <${at}>`], { replaceWith: 'fake', known: [], seed: 'r4' })).not.toThrow();
      }
    }
  });
});

describe('links, round 4 (#81)', () => {
  const known = [{ kind: 'domain' as const, value: 'quorvex.example' }];

  timed('C41: work stays linear in the number of held hosts a link repeats', () => {
    const first = blind(['From: <ops@quorvex.example>'], { replaceWith: 'fake', known: [], seed: 'links' });
    const link = (n: number): string => `https://t.payhost.example/${'quorvex.example/ops@haven.example/'.repeat(n)}`;
    expectLinear('a link that repeats a held host and an address', (n) => later([link(n)], first.mapping), 250);
    const out = later([link(3)], first.mapping);
    expect(out.texts[0]).not.toMatch(/quorvex/);
    expect(out.leaks.ok).toBe(true);
  });

  it('C2: an id with an escape inside it is scrambled as when written plainly, the escape kept as an escape', () => {
    const plain = blind(['https://tracker.mailhub.example/r?id=71234567'], { replaceWith: 'fake', known: [], seed: 'links' });
    const escaped = blind(['https://tracker.mailhub.example/r?id=712%334567'], { replaceWith: 'fake', known: [], seed: 'links' });
    const plainValue = /id=(.*)$/.exec(plain.texts[0]!)![1]!;
    const value = /id=(.*)$/.exec(escaped.texts[0]!)![1]!;
    expect(value).toMatch(/^\d{3}%3\d\d{4}$/);
    // Decoded, the fake has the plain fake's shape and class, eight digits, and differs from the id.
    const shape = (v: string): string => v.replace(/\d/g, '9').replace(/[a-z]/g, 'a').replace(/[A-Z]/g, 'A');
    expect(shape(decodeURIComponent(value))).toBe(shape(plainValue));
    expect(shape(plainValue)).toBe('99999999');
    expect(decodeURIComponent(value)).not.toBe('71234567');
    expect(plainValue).not.toBe('71234567');
    roundTrips(escaped, ['https://tracker.mailhub.example/r?id=712%334567']);
  });

  it('C2: an address inside an encoded link keeps the escape before it', () => {
    const src = 'https://app.payhost.example/r?u=mailto%3Aops%40quorvex.example';
    const r = blind([src], { replaceWith: 'fake', known, seed: 'links' });
    expect(r.texts[0]).toMatch(/\?u=mailto%3A[a-z]+%40[a-z]+-[a-z]+\.example$/);
    expect(r.texts[0]).not.toMatch(/quorvex/);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [src]);
  });

  it('C2: overlapping held hosts fail closed, and a double-encoded escape is scrambled as in 0.6.0', () => {
    const overlap = blind(['https://app.payhost.example/r?q=quorvex.example.example'], { replaceWith: 'fake', known: [...known, { kind: 'domain', value: 'example.example' }], seed: 'links' });
    expect(overlap.leaks.ok).toBe(false);
    expect(overlap.leaks.hits.map((h) => h.kind)).toEqual(['domain']);
    const double = blind(['https://app.payhost.example/r%252Fquorvex%252Eexample'], { replaceWith: 'fake', known, seed: 'links' });
    expect(double.texts[0]).toMatch(/\/r%25[0-9A-Za-z]{8,}%25[0-9A-Za-z]+$/);
    expect(double.texts[0]).not.toMatch(/quorvex/);
  });
});

describe('labels, round 4 (#37)', () => {
  const first = blind(['From: Dana Mercer <dana@northwind.example>'], { replaceWith: 'fake', known: [], seed: 'org-domain' });
  const label = first.mapping.pairs.find((p) => p.kind === 'domain' && p.real === 'northwind.example')!.fake.split('.')[0]!;
  const spaced = label.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');

  it('C60: a label inside a link blind reads without a scheme is never given back', () => {
    const answer = `See other.example/?q=${label}&x=1 and harbourline.example/files/${label}`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it('C60: a label in a file name inside a link is no collision', () => {
    expect(later([`Download https://other.example/files/${label}.pdf`], first.mapping).collisions).toEqual([]);
  });

  it('C60: the label with its hyphen comes back, and each word capitalised with a space is listed', () => {
    expect(unblind(`the ${label} notification and ${spaced} says`, first.mapping)).toEqual({
      text: `the northwind notification and ${spaced} says`,
      invented: [spaced],
      collisions: [],
    });
  });

  it('C60: a pair\'s fake that reads as the spaced label is restored as that pair, not listed', () => {
    const mapping: Mapping = { ...first.mapping, pairs: [...first.mapping.pairs, { kind: 'org', real: 'Quorvex Trading', fake: spaced }] };
    expect(unblind(`${spaced} wrote.`, mapping)).toEqual({ text: 'Quorvex Trading wrote.', invented: [], collisions: [] });
  });

  timed('C41: work on labels stays linear in the number of labels and links', () => {
    const answer = (n: number): string => `${label} a.b/c `.repeat(n);
    expectLinear('unblind of an answer of labels and short links', (n) => unblind(answer(n), first.mapping), 5000);
    expectLinear('blind of a text of labels and short links', (n) => later([answer(n)], first.mapping), 1500);
  });
});

describe('mixed-case senders, round 4 (#80)', () => {
  it('C2: a sender not written entirely in capitals is read as in 0.6.0, its legal form a person word', () => {
    const r = blind(['From: "Quorvex LTD" <billing@quorvex.example>'], { replaceWith: 'fake', known: [], seed: 'r4' });
    expect(people(r.mapping)).toEqual(expect.arrayContaining(['Quorvex', 'LTD']));
    expect(r.texts[0]).not.toMatch(/Quorvex|LTD/);
  });
});


describe('round 5', () => {
  const rt = (r: ReturnType<typeof blind>, src: string[]): void => roundTrips(r, src);

  it('C1/C60: the spaced label never changes what comes back: a company fake that holds it round trips', () => {
    const src = ['Mendell Marine Trading Ltd wrote on 4 May. Contact: office@yarrowmail.example'];
    const r = blind(src, { replaceWith: 'fake', known: [], seed: 'm1987' });
    expect(r.texts[0]).toBe('Westerly Services Holdings Ltd wrote on 20 April. Contact: office@westerly-services.example');
    expect(unblind(r.texts[0]!, r.mapping)).toEqual({ text: src[0], invented: [], collisions: [] });
  });

  it('C1/C60: a person fake that is a word of the spaced label comes back as that person', () => {
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'person', real: 'Mercer', fake: 'Ashby' }, { kind: 'domain', real: 'northwind.example', fake: 'ashby-services.example' }] };
    expect(unblind('Ashby Services will call you.', mapping)).toEqual({ text: 'Mercer Services will call you.', invented: [], collisions: [] });
    const river: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'person', real: 'Dana', fake: 'River' }, { kind: 'person', real: 'Mercer', fake: 'Meadow' }, { kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
    const next = later(['Dana Mercer Consulting wrote.'], river);
    expect(next.texts[0]).toBe('River Meadow Consulting wrote.');
    expect(unblind(next.texts[0]!, next.mapping)).toEqual({ text: 'Dana Mercer Consulting wrote.', invented: [], collisions: [] });
  });

  it('C1/C60: three-word companies beside private hosts round trip, over 200 seeds', () => {
    const src = [
      'Mendell Marine Trading Ltd wrote on 4 May. Contact: office@yarrowmail.example',
      'Copies to Quillon Harbour Supply Ltd, billing@fernway-post.example and Ostrander Glass Works Ltd at ops@hollin-mail.example.',
      'Larkspur Valley Services Ltd and Pemberly Stone Partners Ltd asked help@tarnbrook.example and accounts@wickmere.example.',
    ];
    const failed: string[] = [];
    for (let i = 0; i < 200; i++) {
      const r = blind(src, { replaceWith: 'fake', known: [], seed: `round5-${i}` });
      if (r.texts.some((t, k) => unblind(t, r.mapping).text !== src[k])) failed.push(`round5-${i}`);
    }
    expect(failed).toEqual([]);
  });

  it('C2: an address in an encoded link is read on its decoded characters and written back with its escapes', () => {
    const src = 'https://app.payhost.example/r?u=mailto%3Adana%2Bteam%40quorvex.example';
    const r = blind([src], { replaceWith: 'fake', known: [{ kind: 'domain', value: 'quorvex.example' }], seed: 'links' });
    expect(r.texts[0]).toMatch(/\?u=mailto%3A[a-z]+%2Bteam%40[a-z]+-[a-z]+\.example$/);
    expect(r.texts[0]).not.toMatch(/dana|quorvex/);
    expect(r.leaks.ok).toBe(true);
    rt(r, [src]);
  });

  it.each([
    ['Baja: https://app.payhost.example/baja/quorvex%2Eexample-ana.ruiz%40harlow.example', 'From: <ops@quorvex.example>', /quorvex/, ['ana', 'ruiz', 'harlow']],
    ['Baja: https://app.payhost.example/baja/quorvex.example-ops%40harlow.example', 'From: <ops@quorvex.example>', /quorvex/, ['harlow']],
  ])('C2: a held host partly overlapping an address is replaced, and the address starts after it: %s', (src, header, original, words) => {
    const first = blind([header], { replaceWith: 'fake', known: [], seed: 'links' });
    const next = later([src], first.mapping);
    expect(next.texts[0]).not.toMatch(original);
    for (const w of words) expect(readable(next.texts[0]!)).not.toMatch(new RegExp(`(?<![a-z])${w}(?![a-z])`));
    expect(next.texts[0]).toMatch(/%40[a-z]+-[a-z]+\.example$/);
    expect(next.leaks.ok).toBe(true);
    rt(next, [src]);
  });

  it('C2: an escaped digit makes a run long enough to scramble, as the same id written plainly', () => {
    const plain = blind(['https://app.payhost.example/r?id=123435'], { replaceWith: 'fake', known: [], seed: 'links' });
    const src = 'https://app.payhost.example/r?id=1234%335';
    const r = blind([src], { replaceWith: 'fake', known: [], seed: 'links' });
    expect(plain.texts[0]).not.toContain('123435');
    const value = /id=(.*)$/.exec(r.texts[0]!)![1]!;
    expect(value).toMatch(/^\d{4}%3\d\d$/);
    expect(decodeURIComponent(value)).not.toBe('123435');
    rt(r, [src]);
  });

  it('C2: a run 0.6.0 scrambled with an escape\'s digits in it is scrambled still, the escape kept', () => {
    const src = 'https://app.payhost.example/r?account=bank%2F71234';
    const r = blind([src], { replaceWith: 'fake', known: [], seed: 'links' });
    expect(r.texts[0]).toMatch(/\?account=bank%2F\d{5}$/);
    expect(r.texts[0]).not.toContain('71234');
    rt(r, [src]);
  });

  timed('C41: a sender name with a long run of spaces is read in time linear in its length', () => {
    const name = (n: number): string => `From: NORVALE${' '.repeat(n)}KESTREL <billing@quorvex.example>`;
    expectLinear('a capitals sender name with a run of spaces', (n) => blind([name(n)], { replaceWith: 'fake', known: [], seed: 'r5' }), 100000);
  });

  it('C2/C21: spaces after the legal form inside the quotes stay outside the name, and the footer passes', () => {
    const first = blind(['From: "NORVALE LTD " <billing@quorvex.example>'], { replaceWith: 'fake', known: [], seed: 'r5' });
    expect(first.texts[0]).toMatch(/^From: "[A-Z]+ LTD " </);
    expect(people(first.mapping)).toEqual(['NORVALE', 'Norvale']);
    const next = later(['© 2026 Harlow Pte Ltd. 16 Marlow Quay, Singapore'], first.mapping, [{ kind: 'org', value: 'Harlow Pte Ltd.' }]);
    expect(next.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
  });

  it('C60: a link written with a full-width dot is a link to unblind too', () => {
    const first = blind(['From: Dana Mercer <dana@northwind.example>'], { replaceWith: 'fake', known: [], seed: 'org-domain' });
    const label = first.mapping.pairs.find((p) => p.kind === 'domain' && p.real === 'northwind.example')!.fake.split('.')[0]!;
    const answer = `See other\uff0eexample/?q=${label}&x=1`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it.each([
    ["NORVALE KESTREL CORP", "From: \"KEITH INGLEBY CORP\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT\" <info@harbour-group.example>"],
    ["NORVALE KESTREL CORP.", "From: \"KEITH INGLEBY CORP.\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT.\" <info@harbour-group.example>"],
    ["NORVALE KESTREL INC", "From: \"KEITH INGLEBY INC\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT\" <info@harbour-group.example>"],
    ["NORVALE KESTREL INC.", "From: \"KEITH INGLEBY INC.\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT.\" <info@harbour-group.example>"],
    ["NORVALE KESTREL LIMITED", "From: \"KEITH INGLEBY LIMITED\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT\" <info@harbour-group.example>"],
    ["NORVALE KESTREL LLP", "From: \"KEITH INGLEBY LLP\" <info@harbour-group.example>", "From: \"KEITH INGLEBY ESCRIV\u00c1\" <info@harbour-group.example>"],
    ["NORVALE KESTREL GMBH", "From: \"KEITH INGLEBY GMBH\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT\" <info@harbour-group.example>"],
    ["NORVALE KESTREL PTE", "From: \"KEITH INGLEBY PTE\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT\" <info@harbour-group.example>"],
    ["NORVALE KESTREL PTE.", "From: \"KEITH INGLEBY PTE.\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT.\" <info@harbour-group.example>"],
    ["NORVALE KESTREL LTD", "From: \"KEITH INGLEBY LTD\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT\" <info@harbour-group.example>"],
    ["NORVALE KESTREL LTD.", "From: \"KEITH INGLEBY LTD.\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT.\" <info@harbour-group.example>"],
    ["NORVALE KESTREL PTE LTD", "From: \"KEITH INGLEBY PTE LTD\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT EVERETT\" <info@harbour-group.example>"],
    ["NORVALE KESTREL PTE. LTD.", "From: \"KEITH INGLEBY PTE. LTD.\" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT. EVERETT.\" <info@harbour-group.example>"],
    ["NORVALE KESTREL, LTD", "From: \"KEITH INGLEBY, LTD\" <info@harbour-group.example>", "From: \"HAWTHORNE AINSWORTH, FRASER\" <info@harbour-group.example>"],
    ["NORVALE KESTREL LTD ", "From: \"KEITH INGLEBY LTD \" <info@harbour-group.example>", "From: \"KEITH INGLEBY WAINWRIGHT \" <info@harbour-group.example>"],
    ["AB LTD", "From: \"KEITH LTD\" <info@harbour-group.example>", "From: \"KEITH INGLEBY\" <info@harbour-group.example>"],
  ])('C2: %s is the person name before its legal form, as 0.6.0 read it but for the form', (name, now, was) => {
    const r = blind([`From: "${name}" <info@harbourline.example>\n\nKestrel wrote.`], { replaceWith: 'fake', known: [], seed: 'r5' });
    expect(r.texts[0]!.split('\n')[0]).toBe(now);
    // 0.6.0 (`was`) replaced the legal form as a person word.
    expect(was).not.toBe(now);
    expect(r.leaks.ok).toBe(true);
  });

  it('C21: 0.6.0\'s own mapping withholds the issue\'s footer, computed with the pairs 0.6.0 wrote', () => {
    // The mapping Blind 0.6.0 returned for `"QUORVEX LTD" <billing@quorvex.example>` with seed `r4` (from `main`).
    const was: Mapping = {
      version: 1, seed: 'r4', replaceWith: 'fake', factor: 1.124, dayShift: -49, dateOrder: 'dmy', refYear: 2026,
      pairs: [
        { kind: 'person', real: 'QUORVEX', fake: 'RODNEY' }, { kind: 'person', real: 'LTD', fake: 'ASHBY' },
        { kind: 'email', real: 'billing@quorvex.example', fake: 'billing@brindle-works.example' },
        { kind: 'person', real: 'Quorvex', fake: 'Rodney' }, { kind: 'person', real: 'Ltd', fake: 'Ashby' },
        { kind: 'domain', real: 'quorvex.example', fake: 'brindle-works.example' },
      ],
    };
    const footer = ['© 2026 Harlow Pte Ltd. 16 Marlow Quay, Singapore'];
    const known = [{ kind: 'org' as const, value: 'Harlow Pte Ltd.' }];
    const old = later(footer, was, known);
    const row = AS_IN_060.find((r) => r.known)!;
    expect(old.texts).toEqual(row.was[1]);
    expect(old.leaks.ok).toBe(false);
    expect(old.leaks.hits.map((h) => h.kind)).toEqual(['person']);
    const first = blind(['"QUORVEX LTD" <billing@quorvex.example>'], { replaceWith: 'fake', known: [], seed: 'r4' });
    expect(later(footer, first.mapping, known).leaks.ok).toBe(true);
  });
});


/**
 * Addresses and words inside links, round 6, seed `r6`: the blind text this
 * branch writes (`now`) and the one Blind 0.6.0 wrote (`was`, from `main`).
 * `words` are the private words of the input: none reaches `now` that `was`
 * kept out.
 */
const LINKS_060: Array<{ title: string; turns: string[][]; known?: KnownValue[]; allow?: string[]; words: string[]; now: string; ok: boolean; was: string }> = [
  { title: "a local part across escapes", turns: [["https://app.payhost.example/r?u=mailto%3Adana%2Bteam%40quorvex.example"]], known: [{"kind": "domain", "value": "quorvex.example"}], words: ["dana", "quorvex"], now: "https://app.south-works.example/r?u=mailto%3Arachel%2Bteam%40westerly-advisory.example", ok: true, was: "https://app.south-works.example/r?u=mailto%8Drfqq%5rachel%40westerly-advisory.example" },
  { title: "a held host starting a local part", turns: [["From: <ops@quorvex.example>"], ["Baja: https://app.payhost.example/baja/quorvex%2Eexample-ana.ruiz%40harlow.example"]], words: ["quorvex", "ana", "ruiz", "harlow"], now: "Baja: https://app.westerly-advisory.example/baja/south-works%2Eexample-rachel.sinclair%40larkmoor-services.example", ok: true, was: "Baja: https://app.westerly-advisory.example/baja/quorvex%8rachel-sinclair.sutton%40larkmoor-services.example" },
  { title: "a held host that is the whole local part", turns: [["From: Dana Mercer <dana@quorvex.example>"], ["Unsubscribe: https://mailer.payhost.example/u?addr=dana=quorvex.example@bounce.thirdhost.example"]], words: ["quorvex", "thirdhost"], now: "Unsubscribe: https://mailer.westerly-advisory.example/u?addr=brenda=rachel.sinclair@sutton.larkmoor-services.example", ok: true, was: "Unsubscribe: https://mailer.westerly-advisory.example/u?addr=brenda=rachel.sinclair@sutton.larkmoor-services.example" },
  { title: "a held host ending a local part", turns: [["From: Dana Mercer <dana@quorvex.example>"], ["See https://mailer.payhost.example/u/belen.ortega-quorvex.example@harlow.example"]], words: ["belen", "ortega", "quorvex", "harlow"], now: "See https://mailer.westerly-advisory.example/u/rachel.sinclair-sutton.tasker@larkmoor-services.example", ok: true, was: "See https://mailer.westerly-advisory.example/u/rachel.sinclair-sutton.tasker@larkmoor-services.example" },
  { title: "a held host inside a local part", turns: [["From: Dana Mercer <dana@quorvex.example>"], ["See https://mailer.payhost.example/u/belen.ortega-quorvex.example-7@harlow.example"]], words: ["belen", "ortega", "quorvex", "harlow"], now: "See https://mailer.westerly-advisory.example/u/rachel.sinclair-sutton.tasker-8@larkmoor-services.example", ok: true, was: "See https://mailer.westerly-advisory.example/u/rachel.sinclair-sutton.tasker-8@larkmoor-services.example" },
  { title: "two addresses joined by a plus", turns: [["Fwd https://mailer.payhost.example/f?to=ana.ruiz@harlow.example+belen.ortega@thirdhost.example"]], words: ["ana", "ruiz", "harlow", "belen", "ortega", "thirdhost"], now: "Fwd https://mailer.south-works.example/f?to=rachel.sinclair@westerly-advisory.example+sutton.tasker@larkmoor-services.example", ok: true, was: "Fwd https://mailer.south-works.example/f?to=rachel.sinclair@westerly-advisory.example+sutton.tasker@larkmoor-services.example" },
  { title: "two addresses joined by an underscore", turns: [["Fwd https://mailer.payhost.example/f?to=ana.ruiz@harlow.example_belen.ortega@thirdhost.example"]], words: ["ana", "ruiz", "harlow", "belen", "ortega", "thirdhost"], now: "Fwd https://mailer.south-works.example/f?to=rachel.sinclair@westerly-advisory.example_sutton.tasker@larkmoor-services.example", ok: true, was: "Fwd https://mailer.south-works.example/f?to=rachel.sinclair@westerly-advisory.example_sutton.tasker@larkmoor-services.example" },
  { title: "a known role mailbox at a public provider in an encoded link", turns: [["https://app.payhost.example/r?q=mailto%3Ateam%40mailbox.example"]], known: [{"kind": "email", "value": "team@mailbox.example"}], allow: ["mailbox.example"], words: ["team"], now: "https://app.south-works.example/r?q=mailto%3Arachel%40mailbox.example", ok: true, was: "https://app.south-works.example/r?q=mailto%8rachel%40mailbox.example" },
  { title: "an escaped dot inside a local part", turns: [["https://app.payhost.example/r?q=dana.a%2Eteam%40quorvex.example"]], known: [{"kind": "domain", "value": "quorvex.example"}], words: ["dana", "quorvex"], now: "https://app.south-works.example/r?q=rachel.a%2Eteam%40westerly-advisory.example", ok: true, was: "https://app.south-works.example/r?q=dana.a%8rachel%40westerly-advisory.example" },
  { title: "a double-encoded at sign", turns: [["https://app.payhost.example/r?q=mailto%3Adana%2540quorvex.example"]], known: [{"kind": "domain", "value": "quorvex.example"}], words: ["dana", "quorvex"], now: "https://app.south-works.example/r?q=mailto%3Awdrf%2540westerly-advisory.example", ok: true, was: "https://app.south-works.example/r?q=mailto%8Drfqq%5183srjhnpp.example" },
  { title: "a mapped name after an escaped letter", turns: [["From: Dana Mercer <dana@northwind.example>"], ["https://app.payhost.example/find?name=%41Mercer&x=1"]], words: ["Mercer"], now: "https://app.westerly-advisory.example/find?name=%41Wdrfqq&x=1", ok: true, was: "https://app.westerly-advisory.example/find?name=%81Rfqqnd&x=1" },
  { title: "digits after an escaped letter after an address", turns: [["https://app.payhost.example/f/ana@harlow.example%6571234"]], words: ["ana", "harlow", "71234"], now: "https://app.south-works.example/f/rachel@westerly-advisory.example%7151837", ok: true, was: "https://app.south-works.example/f/rachel@westerly-advisory.example%8162665" },
];

describe('round 6', () => {
  it.each(LINKS_060)('C2: $title, never worse than 0.6.0', ({ turns, known, allow, words, now, ok, was }) => {
    let mapping: Mapping | undefined;
    let last: ReturnType<typeof blind> | undefined;
    turns.forEach((texts, i) => {
      last = blind(texts, { seed: 'r6', ...(mapping ? { mapping } : { replaceWith: 'fake' as const, ...(allow ? { allowDomains: allow } : {}) }), known: i === turns.length - 1 && known ? known : [] });
      mapping = last.mapping;
    });
    expect(last!.texts[0]).toBe(now);
    expect(last!.leaks.ok).toBe(ok);
    for (const w of words) if (!readable(was).includes(w.toLowerCase())) expect(readable(now)).not.toContain(w.toLowerCase());
    roundTrips(last!, turns.at(-1)!);
  });

  it('C2: a letter written as an escape whose fake is outside ASCII is written as its UTF-8 escapes', () => {
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'person', real: 'Dana', fake: 'M\u00e1el' }] };
    const r = later(['https://app.payhost.example/r?q=d%61na'], mapping);
    expect(r.texts[0]).toMatch(/\?q=m%C3%A1el$/);
    expect(decodeURIComponent(r.texts[0]!)).toMatch(/\?q=m\u00e1el$/);
  });

  it('C60: a label beside an encoded at sign is an address: it stays and is listed', () => {
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
    for (const at of ['%40', '&#64;', '&commat;']) {
      const answer = `Mail meadow-consulting${at}mailbox.example.`;
      expect(unblind(answer, mapping)).toEqual({ text: answer, invented: [`meadow-consulting${at}mailbox.example`], collisions: [] });
    }
  });

  it('C60: a pair whose longer fake holds a label is that pair, with no collision', () => {
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'org', real: 'Norvale Trading', fake: 'River Meadow-Consulting' }, { kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
    const r = later(['Norvale Trading wrote.'], mapping);
    expect(r.texts[0]).toBe('River Meadow-Consulting wrote.');
    expect(r.collisions).toEqual([]);
    expect(unblind(r.texts[0]!, r.mapping)).toEqual({ text: 'Norvale Trading wrote.', invented: [], collisions: [] });
  });

  it('C22/C60: streamed unblind reports the same invented values as one-shot at any cut, the listed-only form included', () => {
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'person', real: 'Mercer', fake: 'Ashby' }, { kind: 'domain', real: 'northwind.example', fake: 'ashby-services.example' }, { kind: 'domain', real: 'fernway.example', fake: 'services-holdings.example' }] };
    const answer = `${'Notes follow here. '.repeat(30)}Ashby Services Holdings wrote. ${'More notes here. '.repeat(30)}`;
    const whole = unblind(answer, mapping);
    // `Ashby Services` touches the person fake and is dropped; read whole, the answer lists nothing.
    expect(whole).toEqual({ text: answer.replace('Ashby', 'Mercer'), invented: [], collisions: [] });
    // Every cut of the answer in two, so a cut that falls between `Ashby` and `Services` is among them.
    for (let i = 1; i < answer.length; i++) {
      const u = createUnblinder(mapping);
      const out = u.push(answer.slice(0, i)) + u.push(answer.slice(i));
      const end = u.end();
      expect(out + end.text).toBe(whole.text);
      expect(end.invented).toEqual(whole.invented);
    }
    // A fixed linear congruential sequence picks the cut points, so the test is the same every run.
    let seed = 20261130;
    const next = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 200; round++) {
      const u = createUnblinder(mapping);
      let out = '';
      for (let i = 0; i < answer.length;) {
        const size = 1 + next(60);
        out += u.push(answer.slice(i, i + size));
        i += size;
      }
      const end = u.end();
      expect(out + end.text).toBe(whole.text);
      expect(end.invented).toEqual(whole.invented);
    }
  });

  it('C60: a link with a hidden character in its host is a link to unblind too', () => {
    const first = blind(['From: Dana Mercer <dana@northwind.example>'], { replaceWith: 'fake', known: [], seed: 'org-domain' });
    const label = first.mapping.pairs.find((p) => p.kind === 'domain' && p.real === 'northwind.example')!.fake.split('.')[0]!;
    const answer = `See other.exa\u200bmple/?q=${label}&x=1`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it.each([['U+00A0', '\u00a0'], ['U+2007', '\u2007'], ['U+2009', '\u2009'], ['U+202F', '\u202f']])('C2/C21: a legal form after the space %s is kept out of the name, and the footer passes', (_name, space) => {
    const first = blind([`From: "NORVALE${space}LTD" <billing@quorvex.example>`], { replaceWith: 'fake', known: [], seed: 'r6' });
    expect(people(first.mapping)).toEqual(['NORVALE', 'Norvale']);
    expect(first.texts[0]).toContain(`${space}LTD"`);
    const next = later(['© 2026 Harlow Pte Ltd. 16 Marlow Quay, Singapore'], first.mapping, [{ kind: 'org', value: 'Harlow Pte Ltd.' }]);
    expect(next.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
  });
});


/** Round 7: addresses in links that 0.6.0's own pattern replaced, seed `r7`: this branch's text (`now`) and 0.6.0's (`was`, from `main`). */
const LINKS_R7: Array<{ title: string; turns: string[][]; known?: KnownValue[]; allow?: string[]; words: string[]; now: string; ok: boolean; was: string }> = [
  { title: "an escaped letter ends the local part", turns: [["https://app.payhost.example/r?q=dana%61@quorvex.example"]], known: [{"kind": "domain", "value": "quorvex.example"}], words: ["dana", "quorvex"], now: "https://app.westerly-partners.example/r?q=granger@south-partners.example", ok: true, was: "https://app.westerly-partners.example/r?q=dana%69@south-partners.example" },
  { title: "an escaped underscore ends the local part", turns: [["https://app.payhost.example/r?q=dana%5F@quorvex.example"]], known: [{"kind": "domain", "value": "quorvex.example"}], words: ["dana", "quorvex"], now: "https://app.westerly-partners.example/r?q=granger%5F@south-partners.example", ok: true, was: "https://app.westerly-partners.example/r?q=dana%6F@south-partners.example" },
  { title: "a second address after a hyphen", turns: [["Thread: https://app.payhost.example/t/ana.ruiz@harlow.example-belen@thirdhost.example"]], words: ["ana", "ruiz", "harlow", "belen", "thirdhost"], now: "Thread: https://app.westerly-partners.example/t/granger.edmund@south-partners.example-merrick@oakridge-services.example", ok: true, was: "Thread: https://app.westerly-partners.example/t/granger.edmund@south-partners.example-merrick@oakridge-services.example" },
  { title: "an escaped digit before a literal at sign", turns: [["Open https://app.payhost.example/u?e=ana.ruiz%37@harlow.example"]], words: ["ana", "ruiz", "harlow"], now: "Open https://app.westerly-partners.example/u?e=granger.edmund6@south-partners.example", ok: true, was: "Open https://app.westerly-partners.example/u?e=ana.ruiz%69@south-partners.example" },
  { title: "a known address with an escaped letter before its at sign", turns: [["Open https://app.payhost.example/u?e=bele%6E@thirdhost.example"]], known: [{"kind": "email", "value": "belen@thirdhost.example"}], words: ["belen", "thirdhost"], now: "Open https://app.westerly-partners.example/u?e=granger@south-partners.example", ok: true, was: "Open https://app.westerly-partners.example/u?e=bele%9E@south-partners.example" },
  { title: "a bare percent sign before an address", turns: [["Open https://app.payhost.example/u?e=100%ana.ruiz@harlow.example"]], words: ["ana", "ruiz", "harlow"], now: "Open https://app.westerly-partners.example/u?e=100%granger.edmund@south-partners.example", ok: true, was: "Open https://app.westerly-partners.example/u?e=100%granger.edmund@south-partners.example" },
  { title: "a bare percent sign before hex letters that start the local part", turns: [["Open https://app.payhost.example/u?e=100%dana_belen@harlow.example"]], words: ["dana", "belen", "harlow"], now: "Open https://app.westerly-partners.example/u?e=100%granger_edmund@south-partners.example", ok: true, was: "Open https://app.westerly-partners.example/u?e=100%granger_edmund@south-partners.example" },
  { title: "an escaped letter inside a mapped name in a local part", turns: [["From: Dana Mercer <dana@quorvex.example>"], ["Open https://app.payhost.example/u?e=dana.merc%65r@harlow.example"]], words: ["dana", "mercer", "harlow"], now: "Open https://app.south-partners.example/u?e=erin.quayle@oakridge-services.example", ok: true, was: "Open https://app.south-partners.example/u?e=erin.merc%69r@oakridge-services.example" },
  { title: "a local part 0.6.0 read before a host another address took", turns: [["From: <ops@quorvex.example>"], ["See https://app.payhost.example/orteg%61@sns.quorvex.example+ana@quorvex.example"]], words: ["ortega", "quorvex", "ana"], now: at("See https://app.south-partners.example/granger", "edmund.westerly-partners.example+merrick", "westerly-partners.example"), ok: true, was: "See https://app.south-partners.example/orteg%69@granger.westerly-partners.example+edmund@westerly-partners.example" },
  { title: "an escaped letter that 0.6.0 scrambled into the same letter", turns: [["See https://app.payhost.example/marlow%5Fmercer@harlow.example%3Arui%7A@harlow.example"]], words: ["marlow", "mercer", "harlow", "ruiz"], now: "See https://app.westerly-partners.example/granger%5Fedmund@south-partners.example%3Amerrick@south-partners.example", ok: true, was: "See https://app.westerly-partners.example/marlow%6granger@south-partners.example%3Arui%9A@south-partners.example" },
  { title: "two addresses, each ending in an escaped letter or digit", turns: [["See https://app.payhost.example/u?e=ana.ruiz%37@harlow.example-rui%7A@thirdhost.example"]], words: ["ana", "ruiz", "harlow", "thirdhost"], now: "See https://app.westerly-partners.example/u?e=granger.edmund6@south-partners.example-edmund@oakridge-services.example", ok: true, was: "See https://app.westerly-partners.example/u?e=ana.ruiz%69@south-partners.example-rui%9A@oakridge-services.example" },
  { title: "a role mailbox at a public provider, kept as in plain text", turns: [["https://app.payhost.example/r?q=mailto%3Ateam%40mailbox.example"]], allow: ["mailbox.example"], words: [], now: "https://app.westerly-partners.example/r?q=mailto%3Ateam%40mailbox.example", ok: true, was: "https://app.westerly-partners.example/r?q=mailto%6granger%40mailbox.example" },
  { title: "a role word in an escaped local part, kept as in plain text", turns: [["https://app.payhost.example/r?u=mailto%3Adana%2Bteam%40quorvex.example"]], words: ["dana", "quorvex"], now: "https://app.westerly-partners.example/r?u=mailto%3Agranger%2Bteam%40south-partners.example", ok: true, was: "https://app.westerly-partners.example/r?u=mailto%6Zzuhm%8granger%40south-partners.example" },
];

/**
 * The words of each generated link (by index) that 0.6.0 left in its blind
 * text, as written or as escapes, with a fingerprint of the links they were
 * read from. `pnpm kept-by-060` rebuilds it from a 0.6.0 build (TESTING.md).
 */
const KEPT_BY_060 = JSON.parse(readFileSync(new URL('./support/kept-by-060.json', import.meta.url), 'utf8')) as { fingerprint: string; links: number; kept: Record<string, string[]> };

describe('round 7', () => {
  const word = (w: string): RegExp => new RegExp(`(?<![a-z])${w}(?![a-z])`);

  it.each(LINKS_R7)('C2: $title, never worse than 0.6.0', ({ turns, known, allow, words, now, ok, was }) => {
    let mapping: Mapping | undefined;
    let last: ReturnType<typeof blind> | undefined;
    turns.forEach((texts, i) => {
      last = blind(texts, { seed: 'r7', ...(mapping ? { mapping } : { replaceWith: 'fake' as const, ...(allow ? { allowDomains: allow } : {}) }), known: i === turns.length - 1 && known ? known : [] });
      mapping = last.mapping;
    });
    expect(last!.texts[0]).toBe(now);
    expect(last!.leaks.ok).toBe(ok);
    for (const w of words) if (!word(w).test(readable(was))) expect(readable(now)).not.toMatch(word(w));
    roundTrips(last!, turns.at(-1)!);
  });

  it('C2: over 2,000 generated links no address word or host that 0.6.0 replaced survives, as written or as escapes, and every link round trips', () => {
    const links = makeLinks(2000);
    // A fixture built from other links is refused: rebuild it with `pnpm kept-by-060`.
    expect(KEPT_BY_060.fingerprint).toBe(linksFingerprint(links));
    expect(KEPT_BY_060.links).toBe(links.length);
    const worse: string[] = [];
    let total = 0;
    let left = 0;
    links.forEach(({ link, words, hosts, ids }, i) => {
      const src = `Link: ${link}`;
      const r = blind([src], LINK_OPTIONS(i));
      const kept = new Set(KEPT_BY_060.kept[i] ?? []);
      for (const w of words) {
        total++;
        if (!wordLeft(r.texts[0]!, w)) continue;
        left++;
        if (!kept.has(w)) worse.push(`${i}:${w}`);
      }
      // A held host and an identifier glued to one are read as substrings: a held host glued to another
      // (`quorvex.examplequorvex.example`) and an identifier can each be glued to a fake host on either side.
      for (const id of [...hosts, ...ids]) {
        total++;
        if (!idLeft(r.texts[0]!, id)) continue;
        left++;
        if (!kept.has(id)) worse.push(`${i}:${id}`);
      }
      if (unblind(r.texts[0]!, r.mapping).text !== src) worse.push(`${i}:round trip`);
      // A link that decodes still decodes.
      const decodes = (t: string): boolean => {
        try {
          decodeURIComponent(t);
          return true;
        } catch {
          return false;
        }
      };
      const out = r.texts[0]!.slice('Link: '.length);
      if (decodes(link) && !decodes(out)) worse.push(`${i}:no longer decodes`);
      // No link grows by more than a small factor: each held host is written once, however they are glued.
      if (out.length > 3 * link.length + 64) worse.push(`${i}:${out.length} characters from ${link.length}`);
      // The known addresses written with an escaped dot after the allowed `post.example` are gone, read decoded.
      const read = decodes(out) ? decodeURIComponent(out) : out;
      for (const known of ['team@post.example.example', 'billing@post.example.a.example', 'billing@post.examplex.example', ...KNOWN_ROLE]) {
        // `info@post.example` is also the start of the other two: it counts only where no further label follows it.
        // Every place the address is written is looked at, not only the first.
        const lower = read.toLowerCase();
        for (let at = lower.indexOf(known); at >= 0; at = lower.indexOf(known, at + 1)) {
          if (!(known === 'info@post.example' && /^\.(?:info|mx)\b/.test(lower.slice(at + known.length)))) {
            worse.push(`${i}:known address ${known}`);
            break;
          }
        }
      }
    });
    expect(worse).toEqual([]);
    // The comparison has teeth: this branch replaces nearly all of these words, and fewer stay than under 0.6.0.
    expect(left).toBeLessThan(total / 10);
    expect(left).toBeLessThanOrEqual(Object.values(KEPT_BY_060.kept).flat().length);
  });

  it('C2: the plain-text reading of role words that a link follows: a role mailbox at a public provider and a role word stay', () => {
    const allowed = blind(['Write to team@mailbox.example'], { replaceWith: 'fake', known: [], allowDomains: ['mailbox.example'], seed: 'r7' });
    expect(allowed.texts[0]).toBe('Write to team@mailbox.example');
    const role = blind(['Write to dana+team@quorvex.example'], { replaceWith: 'fake', known: [], seed: 'r7' });
    expect(role.texts[0]).toMatch(/^Write to [a-z]+\+team@[a-z]+-[a-z]+\.example$/);
  });

  timed('C41: a long local part read back over an escape takes time linear in its length', () => {
    const link = (n: number): string => `https://app.payhost.example/r?q=${'a'.repeat(n)}%2Bana%40quorvex.example`;
    expectLinear('a link with a long local part before an escaped plus', (n) => blind([link(n)], { replaceWith: 'fake', known: [{ kind: 'domain', value: 'quorvex.example' }], seed: 'r7' }), 64000);
  });

  it.each([
    'Mail meadow-consulting+audit@mailbox.example.',
    'Mail meadow-consulting_audit%40mailbox.example.',
    'Mail meadow-consulting [at] mailbox.example.',
    'Mail meadow-consulting (at) mailbox.example.',
  ])('C60: a label inside an address blind reads stays, and the address is listed as in 0.6.0: %s', (answer) => {
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
    expect(unblind(answer, mapping)).toEqual({ text: answer, invented: [answer.slice(5, -1)], collisions: [] });
  });

  it('C60: a label before a doubly encoded at sign stays, unlisted as in 0.6.0', () => {
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
    const answer = 'Mail meadow-consulting%2540mailbox.example.';
    expect(unblind(answer, mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it('C2: a mapped name written with an escape gets its fake plainly when the fake is another length', () => {
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'person', real: 'Dana', fake: 'Eleanor' }] };
    expect(later(['https://app.payhost.example/r?q=d%61na'], mapping).texts[0]).toMatch(/\?q=eleanor$/);
  });
});



/** Round 8: links this branch read worse than 0.6.0 in round 7: this branch's text (`now`) and 0.6.0's (`was`, from `main`). */
const LINKS_R8: Array<{ title: string; seed: string; turns: string[][]; known?: KnownValue[]; allow?: string[]; words: string[]; now: string; ok: boolean; was: string; wasOk: boolean }> = [
  { title: "a two-letter mapped name as a local part at a public provider", seed: "r6", turns: [["Dr. Ab Quenby wrote. https://app.payhost.example/r?q=mailto%3Aab%40mailbox.example"]], known: [{"kind": "person", "value": "Ab Quenby"}], allow: ["mailbox.example"], words: ["ab", "quenby"], now: "Dr. Rupert Atherton wrote. https://app.south-works.example/r?q=mailto%3Arupert%40mailbox.example", ok: true, was: "Dr. Rupert Atherton wrote. https://app.south-works.example/r?q=mailto%8rrupert%40mailbox.example", wasOk: true },
  { title: "a chained address after an escaped underscore", seed: "r7", turns: [[at("Thread: https://app.payhost.example/t?to=ana%5F", "cedar.example", "thirdhost.example_belen.ortega", "fourth.example")]], words: ["ana", "cedar", "thirdhost", "belen", "ortega", "fourth"], now: at("Thread: https://app.westerly-partners.example/t?to=granger%5F", "south-partners.example", "oakridge-services.example_edmund.merrick", "south-design.example"), ok: true, was: at("Thread: https://app.westerly-partners.example/t?to=ana%6F", "south-partners.example", "granger.edmund_merrick.kieran", "oakridge-services.example"), wasOk: true },
  { title: "a chained address after an escaped digit", seed: "r7", turns: [[at("Open https://app.payhost.example/u?e=ana.ruiz%37", "harlow.example.dana", "thirdhost.example_belen.ortega", "fourth.example")]], words: ["ana", "ruiz", "harlow", "dana", "thirdhost", "belen", "ortega", "fourth"], now: at("Open https://app.westerly-partners.example/u?e=granger.edmund6", "merrick.south-partners.example", "oakridge-services.example_kieran.jonathan", "south-design.example"), ok: true, was: at("Open https://app.westerly-partners.example/u?e=ana.ruiz%69", "granger.south-partners.example", "edmund.merrick_kieran.jonathan", "oakridge-services.example"), wasOk: true },
  { title: "a chain of three addresses after a hyphen", seed: "r7", turns: [[at("See https://app.payhost.example/t/x", "harlow.example-b", "cedar.example", "thirdhost.example_belen.ortega", "fourth.example")]], words: ["harlow", "cedar", "thirdhost", "belen", "ortega", "fourth"], now: at("See https://app.westerly-partners.example/t/x", "south-partners.example-b", "oakridge-services.example", "south-design.example_granger.edmund", "harbour-supply.example"), ok: true, was: at("See https://app.westerly-partners.example/t/x", "south-partners.example-b", "oakridge-services.example", "granger.edmund_merrick.kieran", "south-design.example"), wasOk: true },
  { title: "a known address at the end of a chain", seed: "r7", turns: [[at("Thread: https://app.payhost.example/t?to=ana%5F", "cedar.example", "thirdhost.example_belen.ortega", "fourth.example")]], known: [{"kind": "email", "value": at("belen.ortega", "fourth.example")}], words: ["ana", "cedar", "thirdhost", "belen", "ortega", "fourth"], now: at("Thread: https://app.westerly-partners.example/t?to=granger%5F", "south-partners.example", "oakridge-services.example_edmund.merrick", "south-design.example"), ok: true, was: at("Thread: https://app.westerly-partners.example/t?to=ana%6F", "south-partners.example", "granger.edmund_merrick.kieran", "oakridge-services.example"), wasOk: true },
  { title: "a known role mailbox after a hyphen", seed: "r7", turns: [[at("Open https://app.payhost.example/u?e=x", "harlow.example-team", "mailbox.example")]], known: [{"kind": "email", "value": at("team", "mailbox.example")}], allow: ["mailbox.example"], words: ["harlow", "team"], now: at("Open https://app.westerly-partners.example/u?e=x", "south-partners.example-granger", "mailbox.example"), ok: true, was: at("Open https://app.westerly-partners.example/u?e=x", "south-partners.example-team", "mailbox.example"), wasOk: false },
  { title: "a known role mailbox after a bare percent sign", seed: "r7", turns: [[at("Open https://app.payhost.example/u?e=100%team", "mailbox.example")]], known: [{"kind": "email", "value": at("team", "mailbox.example")}], allow: ["mailbox.example"], words: ["team"], now: at("Open https://app.westerly-partners.example/u?e=100%granger", "mailbox.example"), ok: true, was: at("Open https://app.westerly-partners.example/u?e=100%team", "mailbox.example"), wasOk: false },
  { title: "a mapped name before an escaped letter", seed: "r7", turns: [[at("From: Dana Mercer <dana", "quorvex.example>")], ["Find: https://app.payhost.example/find?name=Mercer%7A&x=1"]], words: ["mercer"], now: "Find: https://app.south-partners.example/find?name=Quayle%7A&x=1", ok: true, was: "Find: https://app.south-partners.example/find?name=Quayle%7A&x=1", wasOk: true },
  { title: "a mapped name before an escaped letter in an encoded address", seed: "r7", turns: [[at("From: Dana Mercer <dana", "quorvex.example>")], ["See https://app.payhost.example/-dana.mercer%7A%40harl%6Fw%2Eexample+/x"]], words: ["dana", "mercer", "harlow"], now: "See https://app.south-partners.example/-erin.granger%40oakridge-services%2Eexample+/x", ok: true, was: "See https://app.south-partners.example/-erin.quayle%7A%69zuhm%6Fw%8Raldwnyw+/x", wasOk: true },
  { title: "a mapped name between escapes", seed: "r7", turns: [[at("From: Dana Mercer <dana", "quorvex.example>")], ["See https://app.payhost.example/r?q=a%26Dana%61"]], words: ["dana"], now: "See https://app.south-partners.example/r?q=a%26Erin%61", ok: true, was: "See https://app.south-partners.example/r?q=a%69Zuhm%61", wasOk: true },
  { title: "escapes inside a local part read back to another address", seed: "r7", turns: [["See https://app.payhost.example/u/ops%40zenmail.test.%41%69nf%6f%2B%40harlow.example"]], words: ["zenmail", "harlow"], now: "See https://app.westerly-partners.example/u/granger%40clinica-sur.example.edmund%2B%40oakridge-services.example", ok: true, was: "See https://app.westerly-partners.example/u/granger%40clinica-sur.example.%41%69nf%6f%6B%40oakridge-services.example", wasOk: true },
];

describe('round 8', () => {
  const meadow: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };

  it.each(LINKS_R8)('C2: $title, never worse than 0.6.0', ({ seed, turns, known, allow, words, now, ok, was, wasOk }) => {
    let mapping: Mapping | undefined;
    let last: ReturnType<typeof blind> | undefined;
    turns.forEach((texts, i) => {
      last = blind(texts, { seed, ...(mapping ? { mapping } : { replaceWith: 'fake' as const, ...(allow ? { allowDomains: allow } : {}) }), known: i === turns.length - 1 && known ? known : [] });
      mapping = last.mapping;
    });
    expect(last!.texts[0]).toBe(now);
    expect(last!.leaks.ok).toBe(ok);
    // Withheld only where 0.6.0 withheld too.
    if (!ok) expect(wasOk).toBe(false);
    for (const w of words) if (!wordLeft(was, w)) expect(wordLeft(now, w)).toBe(false);
    roundTrips(last!, turns.at(-1)!);
  });

  it('C22/C60: a stream holds back a label while the spaces after it, within one holdback, may still lead to a written-out at sign', () => {
    // One holdback here is 88 characters (the longest fake, under 80, plus 8): 60 blanks are within it.
    const head = `${'Read this invented entry '.repeat(30)}meadow-consulting${' '.repeat(60)}`;
    const answer = `${head}[at] mailbox.example.`;
    const whole = unblind(answer, meadow);
    expect(whole).toEqual({ text: answer, invented: [`meadow-consulting${' '.repeat(60)}[at] mailbox.example`], collisions: [] });
    const u = createUnblinder(meadow);
    const out = u.push(head) + u.push('[at] mailbox.example.');
    const end = u.end();
    expect(out + end.text).toBe(whole.text);
    expect(end.invented).toEqual(whole.invented);
    // And at every cut inside the run of spaces and the at sign.
    for (let i = head.length - 80; i < answer.length; i++) {
      const v = createUnblinder(meadow);
      const piece = v.push(answer.slice(0, i)) + v.push(answer.slice(i));
      const e = v.end();
      expect(piece + e.text).toBe(whole.text);
      expect(e.invented).toEqual(whole.invented);
    }
  });

  it.each([
    ['a full-width at sign after a plus', 'Mail meadow-consulting+audit\uff20mailbox.example.'],
    ['a full-width at sign', 'Mail meadow-consulting\uff20mailbox.example.'],
    ['a zero-width space in the host', 'Mail meadow-consulting+audit@mail\u200bbox.example.'],
  ])('C60: a label inside an address blind reads after folding is kept, and nothing is listed, as in 0.6.0: %s', (_name, answer) => {
    // 0.6.0 kept each of these answers as written, with nothing listed: `invented` reads addresses as written.
    expect(unblind(answer, meadow)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it('C2: an address 0.6.0 read from inside an escape keeps the escape whole, so the link still decodes', () => {
    const src = 'See https://app.payhost.example/u/ops%40@harlow.example';
    const r = blind([src], { replaceWith: 'fake', known: [], seed: 'r8' });
    // 0.6.0 wrote `ops%47@kestrel-partners.example`: the escape's digits were taken as the local part and changed.
    expect(r.texts[0]).toBe('See https://app.north-consulting.example/u/ops%40@kestrel-partners.example');
    expect(() => decodeURIComponent(r.texts[0]!)).not.toThrow();
    roundTrips(r, [src]);
  });

  it('C36: a link of 125,000 short addresses is read without an engine error', () => {
    // Each address 0.6.0's pattern reads from inside an escape becomes one piece. With a host under `.example`, as the
    // fixture lint asks, 125,000 of them pass the default text limit, so this test lifts it.
    const link = `https://app.payhost.example/r?q=${'%61@b.example'.repeat(125000)}`;
    const r = blind([link], { replaceWith: 'fake', known: [], seed: 'r8', maxTextLength: Infinity });
    expect(r.leaks.ok).toBe(true);
    expect(r.texts[0]).not.toContain('@b.example');
  });

  it('C1/C60: blind draws again a host label the input writes with a non-breaking hyphen', () => {
    const src = ['From: Dana Mercer <dana@northwind.example>', 'The westerly\u2011works parts came too.'];
    const r = blind(src, { replaceWith: 'fake', known: [], seed: 'org-domain' });
    expect(r.mapping.pairs.find((p) => p.kind === 'domain' && p.real === 'northwind.example')!.fake).not.toBe('westerly-works.example');
    expect(r.texts[1]).toBe(src[1]);
    expect(r.collisions).toEqual([]);
    roundTrips(r, src);
  });
});


/** Round 9: links seed `r8`: this branch's text (`now`) and 0.6.0's (`was`, from `main`). */
const LINKS_R9: Array<{ title: string; text: string; known?: KnownValue[]; words: string[]; now: string; ok: boolean; was: string }> = [
  { title: "a chained link whose first host would read as a role word", text: at("https://app.payhost.example/r?x=dana%61", "team.example-belen", "cedar.example"), words: ["dana", "team", "belen", "cedar"], now: at("https://app.north-consulting.example/r?x=annabel", "kestrel-partners.example-hilary", "kestrel-design.example"), ok: true, was: at("https://app.north-consulting.example/r?x=dana%47", "kestrel-partners.example-annabel", "kestrel-design.example") },
  { title: "a local part read back to another piece is clipped there", text: at("Open https://app.payhost.example/u?e=%2D%40harlow.example", "cedar.example_belen.orteg%61", "fourth.example"), words: ["harlow", "cedar", "belen", "ortega", "fourth"], now: at("Open https://app.north-consulting.example/u?e=%2D%40kestrel-partners.example", "kestrel-design.example_annabel.hilary", "oakridge-accounts.example"), ok: true, was: at("Open https://app.north-consulting.example/u?e=%4D%40kestrel-partners.example", "cedar.example_belen.orteg%83", "kestrel-design.example") },
  { title: "a word glued after a held host that ends in an escape", text: at("See https://app.payhost.example/u/x", "quorvex.e%78amplebelen/y"), known: [{"kind": "domain", "value": "quorvex.example"}], words: ["quorvex", "belen"], now: at("See https://app.north-consulting.example/u/x", "kestrel-partners.example/y"), ok: true, was: at("See https://app.north-consulting.example/u/x", "quorvex.e%47ivimbglnvj/y") },
  { title: "a whole UTF-8 escape before a local part", text: at("https://app.payhost.example/?q=%E2%82%ACana", "cedar.example"), words: ["ana", "cedar"], now: at("https://app.north-consulting.example/?q=%E2%82%ACannabel", "kestrel-partners.example"), ok: true, was: at("https://app.north-consulting.example/?q=%E2%82%annabel", "kestrel-partners.example") },
];

describe('round 9', () => {
  const meadow: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
  const F = 'Read this invented entry '.repeat(30);
  /** `text` pushed in chunks of `size`: what came out before `end()`, and all of it. */
  const streamed = (text: string, size: number): { before: number; text: string; invented: string[] } => {
    const u = createUnblinder(meadow);
    let out = '';
    for (let i = 0; i < text.length; i += size) out += u.push(text.slice(i, i + size));
    const end = u.end();
    return { before: out.length, text: out + end.text, invented: end.invented };
  };

  it.each(LINKS_R9)('C2: $title, never worse than 0.6.0', ({ text, known, words, now, ok, was }) => {
    const r = blind([text], { seed: 'r8', replaceWith: 'fake', known: known ?? [] });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(ok);
    expect(() => decodeURIComponent(now)).not.toThrow();
    for (const w of words) if (!wordLeft(was, w)) expect(wordLeft(now, w)).toBe(false);
    roundTrips(r, [text]);
  });

  timed('C41/C60: a stream lets text out as it comes and takes time linear in the answer, whatever its runs of blanks', () => {
    const shapes: Array<[string, (n: number) => string]> = [
      ['a run of blanks after a label', (n) => `${F}the report${' '.repeat(n)}end.`],
      ['`@handle ` repeated', (n) => `Thanks to ${'@handle '.repeat(n / 8)}for the help.`],
      ['`(fn ` repeated', (n) => `Call ${'(fn '.repeat(n / 4)}x)))`],
    ];
    for (const [input, shape] of shapes) {
      for (const size of [1, 4, 64]) {
        expectLinear(`${input}, in chunks of ${size}`, (n) => streamed(shape(n), size), size === 1 ? 60000 : size === 4 ? 100000 : 160000);
        const r = streamed(shape(40000), size);
        expect(r.text).toBe(unblind(shape(40000), meadow).text);
        // Nearly all of it came out before `end()`.
        expect(r.before).toBeGreaterThan(shape(40000).length - 600);
      }
    }
  });

  timed('C41/C60: pushing blanks one at a time before an at sign takes time linear in their number', () => {
    const run = (n: number): void => {
      const u = createUnblinder(meadow);
      u.push(`${F}meadow-consulting`);
      for (let i = 0; i < n; i++) u.push(' ');
      u.push('[at] mailbox.example.');
      u.end();
    };
    expectLinear('blanks pushed one at a time after a label, before `[at]`', run, 120000);
  });

  it('C22: a written-out address with a space more than one holdback before its end is the documented limit: the stream still lets text out before `end()`', () => {
    const answer = `${F}meadow-consulting${' '.repeat(200)}[at] mailbox.example.`;
    const one = unblind(answer, meadow);
    const r = streamed(answer, 4);
    // Beyond the bound the stream may write the label's real value where one-shot keeps the address: text may differ.
    expect(r.before).toBeGreaterThan(0);
    expect(one.invented).toEqual([`meadow-consulting${' '.repeat(200)}[at] mailbox.example`]);
  });

  it('C22/C60: invented addresses are read one way, whatever labels stand elsewhere in the answer or the window', () => {
    const a = 'Mail ana\uff20harlow.example now. ' + F;
    const b = F + 'Use your meadow-consulting address.';
    const whole = unblind(a + b, meadow);
    const u = createUnblinder(meadow);
    const out = u.push(a) + u.push(b);
    const end = u.end();
    expect(out + end.text).toBe(whole.text);
    expect(end.invented).toEqual(whole.invented);
    expect(whole.invented).toEqual([]);
    const plain = 'Mail meadow-consulting@mail\u200bbox.example.';
    expect(unblind(plain, meadow).invented).toEqual([]);
    expect(unblind(`${plain} Put it under meadow-consulting.`, meadow).invented).toEqual([]);
  });
});

const LINKS_R10: Array<{ title: string; text: string; known?: KnownValue[]; now: string; ok: boolean; was: string }> = [
  { title: "a chained link whose first local part is only an escape", text: at("https://app.payhost.example/r?x=%E2%82%AC", "team.example-belen", "cedar.example"), now: at("https://app.north-consulting.example/r?x=%E2%82%AC", "kestrel-partners.example-annabel", "kestrel-design.example"), ok: true, was: at("https://app.north-consulting.example/r?x=%E2%82%AC", "kestrel-partners.example-annabel", "kestrel-design.example") },
  { title: "an accented name written as UTF-8 escapes in a local part", text: at("https://app.payhost.example/?q=carla.n%C3%BA%C3%B1ez", "harlow.example"), known: [{ kind: 'person', value: 'Carla Núñez' }], now: at("https://app.north-consulting.example/?q=leticia.casals", "kestrel-partners.example"), ok: true, was: at("https://app.north-consulting.example/?q=leticia.n%C3%BA%C3%B4ez", "kestrel-partners.example") },
];

describe('round 10', () => {
  const meadow: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
  const F = 'Read this invented entry '.repeat(30);
  /**
   * Streamed unblind of `answer` in two pushes at every cut from the start of `part` to one holdback and more past
   * its end, and in chunks of 1, 4, 16 and 64, all as one-shot.
   */
  const asOneShot = (answer: string, part = answer, mapping: Mapping = meadow): void => {
    const whole = unblind(answer, mapping);
    const runs: string[][] = [];
    const from = answer.indexOf(part);
    for (let i = from; i < Math.min(answer.length, from + part.length + 120); i++) runs.push([answer.slice(0, i), answer.slice(i)]);
    for (const size of [1, 4, 16, 64]) {
      const chunks: string[] = [];
      for (let i = 0; i < answer.length; i += size) chunks.push(answer.slice(i, i + size));
      runs.push(chunks);
    }
    for (const chunks of runs) {
      const u = createUnblinder(mapping);
      let out = '';
      for (const c of chunks) out += u.push(c);
      const end = u.end();
      expect(out + end.text).toBe(whole.text);
      expect(end.invented).toEqual(whole.invented);
    }
  };

  it.each(LINKS_R10)('C2: $title, never worse than 0.6.0', ({ text, known, now, ok, was }) => {
    const r = blind([text], { seed: 'r8', replaceWith: 'fake', known: known ?? [] });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(ok);
    expect(() => decodeURIComponent(now)).not.toThrow();
    // No word of the real local part or host is left, decoded, where 0.6.0 left none.
    for (const w of ['team', 'belen', 'cedar', 'carla', 'núñez', 'harlow']) {
      if (!decodeURIComponent(was).toLowerCase().includes(w)) expect(decodeURIComponent(now).toLowerCase()).not.toContain(w);
    }
    roundTrips(r, [text]);
  });

  it.each(
    [1, 40, 80].flatMap((n) => ['[at]', '(at)', 'arroba'].flatMap((join) => ['', 'Mail '].map((prefix): [string, string] => [
      `${JSON.stringify(prefix)}, ${n} blanks, ${join}`, `${prefix}meadow-consulting${' '.repeat(n)}${join} mailbox [dot] example. ${F}`,
    ]))),
  )('C22/C60: a label, blanks and a written-out address at the start of the answer give one-shot\'s text and invented at every cut: %s', (_name, answer) => {
    asOneShot(answer, answer.slice(0, answer.indexOf(F)));
  });

  it.each(
    [1, 60].flatMap((n) => ['[at]', '(at)', 'arroba'].map((join): [string, string] => [
      `${n} blanks, ${join}`, `${F}meadow-consulting${' '.repeat(n)}${join} mailbox [dot] example. ${F}`,
    ])),
  )('C22/C60: after a long text, a written-out address that ends within one holdback of the label gives one-shot\'s text and invented at every cut: %s', (_name, answer) => {
    asOneShot(answer, answer.slice(F.length, answer.indexOf(F, F.length)));
  });

  it.each([
    ['a full-width at sign before the label', 'ana \uff3bat\uff3d meadow-consulting [dot] example'],
    ['a full-width bracketed at before the label', 'ana \uff08at\uff09 meadow-consulting [dot] example'],
    ['a zero-width space inside the at', 'ana [a\u200bt] meadow-consulting [dot] example'],
    ['a Cyrillic letter in the local part', 'аna [at] meadow-consulting [dot] example'],
    ['a left-to-right mark before the at', `meadow-consulting${' '.repeat(60)}\u200e[at] mailbox.example`],
    ['zero-width spaces inside the parts', 'meadow-consulting [a\u200bt] mail\u200bbox [dot] example'],
    ['bidi embedding marks around the at', `meadow-consulting${' '.repeat(30)}\u202a[at]\u202c mailbox [dot] example`],
    ['a zero-width space inside the at, blanks around it', `meadow-consulting${' '.repeat(20)}[a\u200bt]${' '.repeat(20)}mailbox.example`],
    ['a stretch read as no address before an address', 'Meadow-consulting At harlow.org.ana [at] mailbox [dot] example'],
    ['a stretch read as no address before an address, with no label', 'Mara At harlow.org.ana [at] mailbox [dot] example'],
  ])('C22/C60: a written-out address within one holdback, read where blind reads text, gives one-shot\'s text and invented at every cut: %s', (_name, address) => {
    asOneShot(`${F}${address}. ${F}`, address);
  });

  it('C22/C60: one-shot keeps the label inside each of those addresses, and lists nothing for a stretch that is no address', () => {
    for (const address of ['ana \uff3bat\uff3d meadow-consulting [dot] example', 'meadow-consulting [a\u200bt] mail\u200bbox [dot] example']) {
      expect(unblind(`Mail ${address}.`, meadow).text).toBe(`Mail ${address}.`);
    }
    expect(unblind(`${F}Meadow-consulting At harlow.org.ana [at] mailbox [dot] example. ${F}`, meadow).invented).toEqual([]);
  });

  it('C22: an encoded paragraph that starts the answer streams as one-shot, in any chunking', () => {
    const para = `${'Dana Whitlow met the board on Monday. Dana Whitlow agreed the plan, and Dana Whitlow will send it. '.repeat(6)}Thanks, Dana Whitlow.`;
    const r = blind([para], { seed: 'c1', replaceWith: 'fake', known: [{ kind: 'person', value: 'Dana Whitlow' }] });
    const answer = `${encodeURIComponent(r.texts[0] as string)} is the encoded text.`;
    expect(answer.indexOf(' ')).toBeGreaterThan(600);
    const whole = unblind(answer, r.mapping);
    expect(whole.text.match(/Dana/g)).toHaveLength(19);
    for (const size of [1, 4, 30]) {
      const u = createUnblinder(r.mapping);
      let out = '';
      for (let i = 0; i < answer.length; i += size) out += u.push(answer.slice(i, i + size));
      const end = u.end();
      expect(out + end.text).toBe(whole.text);
      expect(end.invented).toEqual(whole.invented);
    }
  });

  it('C22: a stream never lets out text within one holdback of what it has, and an address beyond the bound is the documented limit', () => {
    const head = ['meadow-consulting', '[at]', 'mailbox', '[dot]', ''].join(' '.repeat(85));
    for (const tail of ['example.', 'document.']) {
      const u = createUnblinder(meadow);
      const first = u.push(head);
      expect(first.length).toBeLessThanOrEqual(head.length - 88);
      const out = first + u.push(tail) + u.end().text;
      // Not an address: the label comes back, in the stream and in one-shot alike.
      if (tail === 'document.') expect(out).toBe(unblind(head + tail, meadow).text);
    }
    // Within one holdback the same shape, at the start of the answer, is one-shot's at every cut.
    asOneShot(`${['meadow-consulting', '[at]', 'mailbox', '[dot]', ''].join(' '.repeat(15))}example. ${F}`);
  });

  timed('C41/C60: a long word of at and dot pushed in small chunks takes time linear in its length', () => {
    const run = (n: number): void => {
      const answer = `${F}x${'atdot'.repeat(n / 5)}! ${F}`;
      const u = createUnblinder(meadow);
      for (let i = 0; i < answer.length; i += 16) u.push(answer.slice(i, i + 16));
      u.end();
    };
    expectLinear('a word of `atdot` repeated, in chunks of 16', run, 256000);
  });

  timed('C41/C60: a host pushed one character at a time after a written-out at takes time linear in its length', () => {
    const run = (n: number): void => {
      const u = createUnblinder(meadow);
      u.push(' meadow-consulting [at] ');
      for (let i = 0; i < n; i++) u.push('m');
      u.push('.example.');
      u.end();
    };
    expectLinear('a host pushed a character at a time after `[at]`', run, 96000);
  });

  it.each([
    ['full-width dots around it', 'web\uff0emeadow-consulting\uff0enet'],
    ['a zero-width space glues a word before it', 'pre\u200bmeadow-consulting'],
    ['a zero-width space glues a word after it', 'meadow-consulting\u200bpost'],
  ])('C60: a label that is no word of its own where blind reads the text stays as written, as in 0.6.0: %s', (_name, text) => {
    expect(unblind(text, meadow)).toEqual({ text, invented: [], collisions: [] });
  });

  it.each([
    ['English', 'Mara Norvale', 'norvale', 'From: "Mara Norvale" <mara@harlow.example>', 'Write to ops@cedar.example and team@birch.example about https://files.alder.example/x today.'],
    ['Spanish', 'Luc\u00eda Sierra', 'sierra', 'De: "Luc\u00eda Sierra" <lucia@harlow.example>', 'Escribe a ops@cedar.example y equipo@birch.example sobre https://archivos.alder.example/x hoy, por favor.'],
  ])('C2/C21: no fake host or address is drawn from a word of a real person, in the same text, carried or known, over 200 seeds: %s', (_lang, person, word, first, second) => {
    // Before this round, `d7-1`, `d7-2` and `d7-8` drew a host with the surname as a label word (English): with the
    // person in `known` the leak check found it in the fake and withheld the answer.
    for (let i = 0; i < 200; i++) {
      const seed = `d7-${i}`;
      const carried = blind([first], { seed, replaceWith: 'fake', known: [] }).mapping;
      const same = blind([`${first} ${second}`], { seed, replaceWith: 'fake', known: [] });
      expect(same.texts[0]?.toLowerCase()).not.toContain(word);
      expect(same.leaks.ok).toBe(true);
      roundTrips(same, [`${first} ${second}`]);
      for (const r of [blind([second], { mapping: carried, known: [] }), blind([second], { seed, replaceWith: 'fake', known: [{ kind: 'person', value: person }] })]) {
        expect(r.texts[0]?.toLowerCase()).not.toContain(word);
        expect(r.leaks.ok).toBe(true);
        roundTrips(r, [second]);
      }
    }
  });

  it('C60: a label set off by a hidden character alone is still a word of its own, in its exact case only', () => {
    expect(unblind('Use meadow-consulting\u200b today.', meadow).text).toBe('Use northwind\u200b today.');
    expect(unblind('Use mEadow-consulting\u200b today.', meadow).text).toBe('Use mEadow-consulting\u200b today.');
  });
});

describe('round 11', () => {
  const meadow: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
  const F = 'Read this invented entry '.repeat(30);
  /** Letters and digits as base64 writes them, `n` of them. */
  const base64 = (n: number): string => {
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let out = '';
    for (let i = 0; i < n; i++) out += abc[(i * 7 + 3) % 64];
    return out;
  };

  it('C2: a name whose last letter is written as UTF-8 escapes ends a local part 0.6.0 read, and gets its fake, never worse than 0.6.0', () => {
    const texts = ['https://app.payhost.example/r?q=jos%C3%A9@harlow.example', 'José wrote.'];
    const r = blind(texts, { seed: 'r8', replaceWith: 'fake', known: [{ kind: 'person', value: 'José' }] });
    // 0.6.0 wrote `https://app.north-consulting.example/r?q=jos%C3%A4@kestrel-partners.example`.
    expect(r.texts).toEqual(['https://app.north-consulting.example/r?q=humberto@kestrel-partners.example', 'Humberto wrote.']);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, texts);
  });

  it.each([
    ['after a word', 'pre'],
    ['after a dot', 'web.'],
    ['after a full-width dot', 'web\uff0e'],
    ['after a hyphen', 'x-'],
    ['after an at sign', 'ana@'],
    ['inside a link path', 'https://files.alder.example/x/'],
  ])('C22/C60: a stream never ends a piece at U+FEFF, which detection takes out, so a label glued by it stays as in one-shot at every cut: %s', (_name, before) => {
    const answer = `${F}${before}\ufeffmeadow-consulting is the one. ${F}`;
    const whole = unblind(answer, meadow);
    expect(whole.text).toBe(answer);
    for (let i = F.length - 40; i < F.length + 120; i++) {
      const u = createUnblinder(meadow);
      const out = u.push(answer.slice(0, i)) + u.push(answer.slice(i));
      const end = u.end();
      expect(out + end.text).toBe(whole.text);
      expect(end.invented).toEqual(whole.invented);
    }
  });

  it.each([
    ['a word glued after a stretch read as no address', (n: number) => `Meadow-consulting At mailbox.example.${'m'.repeat(n)} end. ${F}`],
    ['a long word glued after a date', (n: number) => `${F}4 March 2026:${base64(n)} end. ${F}`],
    ['the same after a written-out address', (n: number) => `${F}ana [at] westerly-works [dot] example/4 March 2026:${base64(n)} end. ${F}`],
  ])('C22: a long word that keeps every held space from ending a piece, pushed a character at a time, streams as one-shot: %s', (_name, shape) => {
    const answer = shape(3000);
    const u = createUnblinder(meadow);
    let out = '';
    for (const ch of answer) out += u.push(ch);
    const end = u.end();
    const whole = unblind(answer, meadow);
    expect(out + end.text).toBe(whole.text);
    expect(end.invented).toEqual(whole.invented);
  });

  timed('C41/C60: a long word that keeps every held space from ending a piece, pushed a character at a time, takes time linear in its length', () => {
    const shapes: Array<[string, (n: number) => string]> = [
      ['a word glued after a stretch read as no address', (n) => `Meadow-consulting At mailbox.example.${'m'.repeat(n)} end.`],
      ['a long word glued after a date', (n) => `${F}4 March 2026:${base64(n)} end. `],
      ['the same after a written-out address', (n) => `${F}ana [at] westerly-works [dot] example/4 March 2026:${base64(n)} end. `],
    ];
    for (const [input, shape] of shapes) {
      expectLinear(`${input}, a character at a time`, (n) => {
        const u = createUnblinder(meadow);
        for (const ch of shape(n)) u.push(ch);
        u.end();
      }, 80000);
    }
  });

  it('C1/C60: words of many-word companies stay free for host labels, so the label still comes back, over 100 seeds', () => {
    const nouns = ['Consulting', 'Partners', 'Studio', 'Labs', 'Works', 'Design', 'Advisory', 'Supply', 'Clinic', 'Group', 'Services', 'Accounts'];
    const senders = nouns.map((n, i) => `From: "Quenby${'abcdefghijkl'[i]} ${n} Ltd" <billing@quenby${'abcdefghijkl'[i]}.example>`);
    for (let i = 0; i < 100; i++) {
      const first = blind(senders, { seed: `q-${i}`, replaceWith: 'fake', known: [] });
      const r = blind(['Write to ops@harlow.example'], { mapping: first.mapping, known: [] });
      const host = /@(\S+)$/.exec(r.texts[0] as string)?.[1] as string;
      // Round 10 drew a numbered host (`tesupo-28.example`) for every seed, so the label never came back.
      expect(host).not.toMatch(/-\d+\.example$/);
      expect(unblind(`Use your ${host.split('.')[0]} address.`, r.mapping).text).toBe('Use your harlow address.');
      expect(r.leaks.ok).toBe(true);
      roundTrips(r, ['Write to ops@harlow.example']);
    }
  });

  it('C1/C2: when every name for host labels is barred, the fake host is still a valid one that round trips and holds none of them', () => {
    const names = ['north', 'south', 'brindle', 'kestrel', 'norvale', 'fernhill', 'harbour', 'westerly', 'larkmoor', 'ashby', 'meadow', 'oakridge'];
    const known: KnownValue[] = [];
    const title = (w: string): string => w[0]?.toUpperCase() + w.slice(1);
    for (let i = 0; i < names.length; i += 2) known.push({ kind: 'person', value: `${title(names[i] as string)} ${title(names[i + 1] as string)}` });
    const text = 'Write to ops@harlow.example today.';
    const r = blind([text], { seed: 'pool', replaceWith: 'fake', known });
    const host = /@(\S+) today/.exec(r.texts[0] as string)?.[1] as string;
    expect(host).toMatch(/^[a-z]+-\d+\.example$/);
    for (const n of names) expect(host).not.toContain(n);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it('C2: a one-word value of any kind, here a company in `known`, is barred from host labels, over 200 seeds', () => {
    const text = 'Write to ops@cedar.example and team@birch.example about https://files.alder.example/x today.';
    for (let i = 0; i < 200; i++) {
      const r = blind([text], { seed: `d7-${i}`, replaceWith: 'fake', known: [{ kind: 'org', value: 'Norvale' }] });
      expect(r.texts[0]?.toLowerCase()).not.toContain('norvale');
      expect(r.leaks.ok).toBe(true);
    }
  });

  it('C2: a known person written with a hidden character inside a word bars that word from host labels too', () => {
    const text = 'Write to ops@cedar.example and team@birch.example about https://files.alder.example/x today.';
    const r = blind([text], { seed: 'd7-1', replaceWith: 'fake', known: [{ kind: 'person', value: 'Mara Nor\u200bvale' }] });
    // Round 10 drew `norvale-supply.example` here and the leak check withheld the text.
    expect(r.texts[0]?.toLowerCase()).not.toContain('norvale');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });
});

describe('round 12', () => {
  const meadow: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
  const text = 'Write to ops@cedar.example and team@birch.example about https://files.alder.example/x today.';
  /** `answer` pushed a character at a time: what came out before `end()`, and all of it. */
  const byChar = (answer: string): { before: number; text: string; invented: string[] } => {
    const u = createUnblinder(meadow);
    let out = '';
    for (const ch of answer) out += u.push(ch);
    const end = u.end();
    return { before: out.length, text: out + end.text, invented: end.invented };
  };
  const shapes: Array<[string, (n: number) => string, number]> = [
    ['a stretch read as no address, repeated with no space between', (n) => 'Mara At harlow.org;'.repeat(Math.ceil(n / 19)).slice(0, n), 38000],
    ['a date chained by hyphens', (n) => '4 March 2026-'.repeat(Math.ceil(n / 13)).slice(0, n), 24000],
    ['a written-out address chained by slashes', (n) => 'a at b dot com/'.repeat(Math.ceil(n / 15)).slice(0, n), 40000],
  ];

  it.each(shapes)('C22: text whose every space lies inside a stretch or a value, pushed a character at a time, streams as one-shot: %s', (_input, shape) => {
    const answer = shape(6000);
    const whole = unblind(answer, meadow);
    const r = byChar(answer);
    expect(r.text).toBe(whole.text);
    expect(r.invented).toEqual(whole.invented);
  });

  it('C22: a space inside a stretch read as no address ends a piece where the text after it reads no stretch before the old one ends, so the text comes out as it comes', () => {
    const answer = 'Mara At harlow.org;'.repeat(400);
    const r = byChar(answer);
    // Round 11 let nothing out before `end()`.
    expect(r.before).toBeGreaterThan(answer.length - 600);
  });

  timed('C41/C60: text whose every space lies inside a stretch or a value, pushed a character at a time, takes time linear in its length', () => {
    for (const [input, shape, n] of shapes) expectLinear(`${input}, a character at a time`, (size) => byChar(shape(size)), n);
  });

  it.each([
    ['Kestrel GmbH', 'kestrel'],
    ['Studio Ltd', 'studio'],
    ['Norvale Ltd', 'norvale'],
    ['Norvale S.L.', 'norvale'],
    ['Norvale, Inc.', 'norvale'],
    ['Norvale-Group', 'norvale-group'],
  ])('C2: a known company %s bars its name without the legal form, and its words joined, from host labels, over 300 seeds', (value, word) => {
    for (let i = 0; i < 300; i++) {
      const r = blind([text], { seed: `d7-${i}`, replaceWith: 'fake', known: [{ kind: 'org', value }] });
      expect(r.texts[0]?.toLowerCase()).not.toContain(word);
      expect(r.leaks.ok).toBe(true);
    }
  });

  it('C2: a known person written with a combining mark inside a word bars that word from host labels', () => {
    const r = blind([text], { seed: 'd7-1', replaceWith: 'fake', known: [{ kind: 'person', value: 'Mara Nor\u0338vale' }] });
    // Round 11 drew `norvale-supply.example` here and the leak check withheld the text.
    expect(r.texts[0]?.toLowerCase()).not.toContain('norvale');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it('C60: a host label a caller\'s mapping supplies that blind would never draw is not given back alone, as in 0.6.0', () => {
    const supplied: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'well-known.example' }] };
    expect(unblind('This is a well-known issue.', supplied)).toEqual({ text: 'This is a well-known issue.', invented: [], collisions: [] });
    // A label blind draws still comes back, in either language's order.
    expect(unblind('Use your meadow-consulting address.', meadow).text).toBe('Use your northwind address.');
    const spanish: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'asesoria-norte.example' }] };
    expect(unblind('Use your asesoria-norte address.', spanish).text).toBe('Use your northwind address.');
  });
});

const LINKS_R13: Array<{ title: string; text: string; now: string; ok: boolean; was: string; wasOk: boolean }> = [
  { title: "digits glued before a held host", text: "https://invoice.example/i/12345quorvex.example", now: "https://harbour-advisory.example/i/88120fernhill-consulting.example", ok: true, was: "https://harbour-advisory.example/i/88120zfjlfty.example", wasOk: true },
  { title: "letters and digits glued before a held host", text: "https://invoice.example/i/ab12cd34quorvex.example", now: "https://harbour-advisory.example/i/uv22bz23fernhill-consulting.example", ok: true, was: "https://harbour-advisory.example/i/uv22bz23lftytpd.example", wasOk: true },
  { title: "letters only glued before a held host", text: "https://invoice.example/i/abcdefquorvex.example", now: "https://harbour-advisory.example/i/abcdeffernhill-consulting.example", ok: true, was: "https://harbour-advisory.example/i/abcdefquorvex.example", wasOk: false },
];

describe('round 13', () => {
  const meadow: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'meadow-consulting.example' }] };
  const empty: Mapping = { ...OLD_CAPITALS, pairs: [] };
  const F = 'Read this invented entry '.repeat(30);
  /** `answer` pushed a character at a time: what came out before `end()`, and all of it. */
  const byChar = (answer: string, mapping: Mapping = meadow): { before: number; text: string; invented: string[] } => {
    const u = createUnblinder(mapping);
    let out = '';
    for (const ch of answer) out += u.push(ch);
    const end = u.end();
    return { before: out.length, text: out + end.text, invented: end.invented };
  };

  it.each(LINKS_R13)('C2: $title gets the scrambling 0.6.0 gave the token it made with the host, never worse than 0.6.0', ({ text, now, ok, was, wasOk }) => {
    const r = blind([text], { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: 'quorvex.example' }] });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(ok);
    // 0.6.0 wrote `was`: the identifier is left only where 0.6.0 left it.
    const id = /\/i\/([a-z0-9]+?)quorvex/.exec(text)?.[1] as string;
    if (!was.includes(id)) expect(now).not.toContain(id);
    expect(ok || !wasOk).toBe(true);
    roundTrips(r, [text]);
  });

  it('C22: one push of a long run of blanks inside a stretch read as no address streams as one-shot', () => {
    const answer = `Mara${' '.repeat(16000)}At harlow.example.ana [at] mailbox [dot] example`;
    const u = createUnblinder(empty);
    const out = u.push(answer);
    const end = u.end();
    const whole = unblind(answer, empty);
    expect(out + end.text).toBe(whole.text);
    expect(end.invented).toEqual(whole.invented);
  });

  timed('C41/C60: one push of a long run of blanks inside a stretch read as no address takes time linear in its length', () => {
    expectLinear('`Mara`, a run of blanks, then `At harlow.example.ana [at] mailbox [dot] example`, in one push', (n) => {
      const u = createUnblinder(empty);
      u.push(`Mara${' '.repeat(n)}At harlow.example.ana [at] mailbox [dot] example`);
      u.end();
    }, 128000);
    // The stretch that could start inside the old one is looked for once, however many spaces come before it.
    expectLinear('`Mara`, a run of blanks, `At`, a long host word, then `.example.ana [at] mailbox [dot] example`, in one push', (n) => {
      const u = createUnblinder(empty);
      u.push(`Mara${' '.repeat(n)}At ${'h'.repeat(n)}.example.ana [at] mailbox [dot] example`);
      u.end();
    }, 96000);
  });

  it('C22: a host label in the held text holds back every space of a stretch read as no address: the text still comes out as one-shot', () => {
    const answer = `meadow-consulting;${'Mara At harlow.org;'.repeat(400)}`;
    const r = byChar(answer);
    const whole = unblind(answer, meadow);
    expect(r.text).toBe(whole.text);
    expect(r.invented).toEqual(whole.invented);
    // The label holds every such space back: nothing comes out before `end()`.
    expect(r.before).toBe(0);
  });

  it('C22: an address that starts inside a stretch read as no address and ends more than one holdback later is the documented limit: the text is one-shot\'s, the stream can list it', () => {
    const answer = `${F}Write to Mara At harlow.org${'.x'.repeat(200)} [at] mailbox [dot] example today.`;
    const r = byChar(answer);
    const whole = unblind(answer, meadow);
    expect(r.text).toBe(whole.text);
    expect(whole.invented).toEqual([]);
    // The stream lists the address one-shot does not, as 0.6.0 does.
    expect(r.invented).toEqual([`harlow.org${'.x'.repeat(200)} [at] mailbox [dot] example`]);
  });
});

const LINKS_R14: Array<{ title: string; text: string; id: string; now: string; decodes: boolean; was: string }> = [
  { title: "an identifier between an address and a held host with an escaped letter", text: "https://invoice.example/i/ops@thirdhost.example12345quo%72vex.example", id: "12345", now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example88120oakridge-accounts.example", decodes: true, was: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example88120zfj%72vex.example" },
  { title: "an identifier between an address and a held host with an escaped dot", text: "https://invoice.example/u/ana@host.example12345quorvex%2Eexample", id: "12345", now: "https://harbour-advisory.example/u/prescott@fernhill-consulting.example88120oakridge-accounts%2Eexample", decodes: true, was: "https://harbour-advisory.example/u/prescott@fernhill-consulting.example88120zfjlfty%7Pdjnvxqi" },
  { title: "an identifier between an address and a held host with an escaped vowel", text: "https://invoice.example/u/ana@host.example12345quorv%65x.example", id: "12345", now: "https://harbour-advisory.example/u/prescott@fernhill-consulting.example88120oakridge-accounts.example", decodes: true, was: "https://harbour-advisory.example/u/prescott@fernhill-consulting.example88120zfjlf%65x.example" },
  { title: "an identifier between an encoded address and a held host with an escaped dot", text: "https://invoice.example/u/ana%40quorvex.example12345quorvex%2Eexample", id: "12345", now: "https://harbour-advisory.example/u/prescott%40fernhill-consulting.example88120fernhill-consulting%2Eexample", decodes: true, was: "https://harbour-advisory.example/u/prescott%40fernhill-consulting.example88120zfjlfty%7Pdjnvxqi" },
  { title: "letters after an escaped slash before a held host", text: "https://invoice.example/i/%2Fabcquorvex.example", id: "abc", now: "https://harbour-advisory.example/i/%2Fuvdfernhill-consulting.example", decodes: true, was: "https://harbour-advisory.example/i/%8Vdfbzfjlfty.example" },
  { title: "digits after an escape of a control character before a held host", text: "https://invoice.example/i/100%12345quorvex.example", id: "12345", now: "https://harbour-advisory.example/i/100%12881fernhill-consulting.example", decodes: true, was: "https://harbour-advisory.example/i/100%88120zfjlfty.example" },
  { title: "digits after an escaped percent sign before a held host", text: "https://invoice.example/i/x%2512345quorvex.example", id: "12345", now: "https://harbour-advisory.example/i/x%2588120fernhill-consulting.example", decodes: true, was: "https://harbour-advisory.example/i/x%8812092jlftytp.example" },
  { title: "an escaped digit and digits after more digits before a held host", text: "https://invoice.example/i/1234%356quorvex.example", id: "356", now: "https://harbour-advisory.example/i/8812%309fernhill-consulting.example", decodes: true, was: "https://harbour-advisory.example/i/1234%881fbzfjlf.example" },
  { title: "an identifier glued after the host of a second chained address", text: "https://invoice.example/i/an%61@host.example" + "ana@host.example3f9a", id: "3f9a", now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example@oakridge-accounts.example8v1f", decodes: true, was: "https://harbour-advisory.example/i/an%88@fernhill-consulting.example@host.dfbzfjl2t9t" },
];

describe('round 14', () => {
  it.each(LINKS_R14)('C2: $title, never worse than 0.6.0', ({ text, id, now, decodes, was }) => {
    const r = blind([text], { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: 'quorvex.example' }] });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(true);
    // 0.6.0 wrote `was`: the identifier is left only where 0.6.0 left it.
    if (!was.includes(id)) expect(now).not.toContain(id);
    // Each of these links decodes, as its input does.
    let ok = true;
    try {
      decodeURIComponent(now);
    } catch {
      ok = false;
    }
    expect(ok).toBe(decodes);
    roundTrips(r, [text]);
  });
});

const LINKS_R15: Array<{ title: string; text: string; known: string[]; ids: string[]; now: string; round14: string; was: string }> = [
  { title: "a whole UTF-8 character before digits glued to a held host", text: "https://invoice.example/i/%C3%A912345quorvex.example", known: ["quorvex.example"], ids: ["12345"], now: "https://harbour-advisory.example/i/%C3%A988120fernhill-consulting.example", round14: "https://harbour-advisory.example/i/%C3%U812092fernhill-consulting.example", was: "https://harbour-advisory.example/i/%C3%U812092jlftytp.example" },
  { title: "an escaped line break before a held host", text: "https://invoice.example/share?text=Invoice%0Aquorvex.example", known: ["quorvex.example"], ids: ["quorvex"], now: "https://harbour-advisory.example/share?text=Invoice%0Afernhill-consulting.example", round14: "https://harbour-advisory.example/share?text=Invoice%7Vfernhill-consulting.example", was: "https://harbour-advisory.example/share?text=Invoice%7Vdfbzfjl.example" },
  { title: "UTF-8 quotation marks around a held host", text: "https://invoice.example/share?text=See%20%E2%80%9Cquorvex.example%E2%80%9D", known: ["quorvex.example"], ids: ["quorvex"], now: "https://harbour-advisory.example/share?text=See%20%E2%80%9Cfernhill-consulting.example%E2%80%9D", round14: "https://harbour-advisory.example/share?text=See%20%E2%80%8Vfernhill-consulting.example%E2%80%9D", was: "https://harbour-advisory.example/share?text=See%20%E2%80%8Vdfbzfjl.example%E2%80%9D" },
  { title: "a UTF-8 letter glued before a held host", text: "https://invoice.example/share?text=Caf%C3%A9quorvex.example", known: ["quorvex.example"], ids: ["quorvex"], now: "https://harbour-advisory.example/share?text=Caf%C3%A9fernhill-consulting.example", round14: "https://harbour-advisory.example/share?text=Caf%C3%U8fernhill-consulting.example", was: "https://harbour-advisory.example/share?text=Caf%C3%U8dfbzfjl.example" },
  { title: "an escaped delete character before a held host", text: "https://invoice.example/share?text=Invoice%7Fquorvex.example", known: ["quorvex.example"], ids: ["quorvex"], now: "https://harbour-advisory.example/share?text=Invoice%7Ffernhill-consulting.example", round14: "https://harbour-advisory.example/share?text=Invoice%8Vfernhill-consulting.example", was: "https://harbour-advisory.example/share?text=Invoice%8Vdfbzfjl.example" },
  { title: "an escaped tab before digits glued to a held host", text: "https://invoice.example/share?text=Invoice%0912345quorvex.example", known: ["quorvex.example"], ids: ["12345"], now: "https://harbour-advisory.example/share?text=Invoice%0988120fernhill-consulting.example", round14: "https://harbour-advisory.example/share?text=Invoice%7812092fernhill-consulting.example", was: "https://harbour-advisory.example/share?text=Invoice%7812092jlftytp.example" },
  { title: "letters and digits before an escaped digit glued to a held host", text: "https://invoice.example/i/x9y8z%3573019quorvex.example", known: ["quorvex.example"], ids: ["x9y8z","73019"], now: "https://harbour-advisory.example/i/u8d2b%3923427fernhill-consulting.example", round14: "https://harbour-advisory.example/i/x9y8z%3881209fernhill-consulting.example", was: "https://harbour-advisory.example/i/x9y8z%8812092jlftytp.example" },
  { title: "an escaped digit in the run after an address host", text: "https://invoice.example/i/rosa@gmail.example55501%399k3", known: ["quorvex.example"], ids: ["55501","9k3"], now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example88120%392j4", round14: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example88120%399k3", was: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example55501%399k3" },
  { title: "a run after a chained address host that runs into a held host", text: "https://invoice.example/i/an%61@host.example" + "ana@host.example3f9ab%2Eio", known: ["ab.io"], ids: ["3f9"], now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example@oakridge-accounts.example8v1ashby-works%2Eexample", round14: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example@oakridge-accounts.example3f9ashby-works%2Eexample", was: "https://harbour-advisory.example/i/an%88@fernhill-consulting.example@host.dfbzfjl2t9tp%2Eio" },
  { title: "digits after a chained address host before a held host with an escaped letter", text: "https://invoice.example/i/an%61@host.example" + "ana@host.example1234q%75orvex.example", known: ["quorvex.example"], ids: ["1234"], now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example@oakridge-accounts.example8812ashby-works.example", round14: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example@oakridge-accounts.example1234ashby-works.example", was: "https://harbour-advisory.example/i/an%88@fernhill-consulting.example@host.dfbzfjl2797p%23nvxqi.example" },
  { title: "a run after the host of an address read by 0.6.0's own pattern", text: "https://invoice.example/i/an%61@host.example3f9a", known: ["quorvex.example"], ids: ["3f9a"], now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example8v1f", round14: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example3f9a", was: "https://harbour-advisory.example/i/an%88@fernhill-consulting.example3f9a" },
];

describe('round 15', () => {
  /** Whether `t` decodes with `decodeURIComponent`. */
  const decodes = (t: string): boolean => {
    try {
      decodeURIComponent(t);
      return true;
    } catch {
      return false;
    }
  };

  it.each(LINKS_R15)('C2: $title: the escape stays whole, the identifier is scrambled, never worse than 0.6.0', ({ text, known, ids, now, round14, was }) => {
    const r = blind([text], { seed: 'review', replaceWith: 'fake', known: known.map((value) => ({ kind: 'domain' as const, value })) });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(true);
    // A link that decodes still decodes; round 14 (`round14`) and 0.6.0 (`was`) broke some of these.
    if (decodes(text)) expect(decodes(now)).toBe(true);
    for (const id of ids) expect(now).not.toContain(id);
    // Where round 14 or 0.6.0 broke the escape, the pinned text shows it.
    if (!decodes(round14) || !decodes(was)) expect(now).not.toBe(round14);
    roundTrips(r, [text]);
  });
});

const LINKS_R16: Array<{ title: string; text: string; opts: { allowDomains?: string[]; known: KnownValue[] }; gone: string[]; now: string; was: string; wasOk: boolean }> = [
  { title: "a known address read on past an escaped dot after an allowed host", text: "https://invoice.example/i/t%65am%40post.example%2Eex%61m%70le", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example.example"}]}, gone: ["team@post.example.example"], now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample", was: "https://harbour-advisory.example/i/t%88am%40post.example%2Eex%61m%70le", wasOk: true },
  { title: "a short held host opening a local part read by 0.6.0's own pattern", text: "https://invoice.example/i/ab.io1234an%61@host.example", opts: {"known":[{"kind":"domain","value":"ab.io"},{"kind":"domain","value":"quorvex.example"}]}, gone: ["ab.io"], now: "https://harbour-advisory.example/i/fairclough.fraser8812prescott@fernhill-consulting.example", was: "https://harbour-advisory.example/i/ab.uv2209fj%42@fernhill-consulting.example", wasOk: true },
  { title: "an escaped short held host opening a local part", text: "https://invoice.example/i/%61b.io9bx%37@host.example", opts: {"known":[{"kind":"domain","value":"ab.io"},{"kind":"domain","value":"quorvex.example"}]}, gone: ["ab.io"], now: "https://harbour-advisory.example/i/prescott.fairclough8bx8@fernhill-consulting.example", was: "https://harbour-advisory.example/i/%61b.io9bx%88@fernhill-consulting.example", wasOk: true },
  { title: "a short held host with an escaped letter inside a local part", text: "https://invoice.example/i/12345ab.i%6F3f9-ana@host.example", opts: {"known":[{"kind":"domain","value":"ab.io"}]}, gone: ["ab.io"], now: "https://harbour-advisory.example/i/88120fairclough.fraser9f3-prescott@fernhill-consulting.example", was: "https://harbour-advisory.example/i/88120zf.i%4F4f2-prescott@fernhill-consulting.example", wasOk: true },
  { title: "a lone high-byte escape before digits glued to a held host", text: "https://invoice.example/i/%A912345quorvex.example", opts: {"known":[{"kind":"domain","value":"quorvex.example"}]}, gone: ["12345"], now: "https://harbour-advisory.example/i/%U812092fernhill-consulting.example", was: "https://harbour-advisory.example/i/%U812092jlftytp.example", wasOk: true },
  { title: "a lower-case escaped line break before a held host", text: "https://invoice.example/share?text=Invoice%0aquorvex.example", opts: {"known":[{"kind":"domain","value":"quorvex.example"}]}, gone: ["quorvex"], now: "https://harbour-advisory.example/share?text=Invoice%0afernhill-consulting.example", was: "https://harbour-advisory.example/share?text=Invoice%7vdfbzfjl.example", wasOk: true },
  { title: "a lower-case UTF-8 letter glued before a held host", text: "https://invoice.example/share?text=Caf%c3%a9quorvex.example", opts: {"known":[{"kind":"domain","value":"quorvex.example"}]}, gone: ["quorvex"], now: "https://harbour-advisory.example/share?text=Caf%c3%a9fernhill-consulting.example", was: "https://harbour-advisory.example/share?text=Caf%c3%u8dfbzfjl.example", wasOk: true },
];

const EXTRA_R16: Array<{ title: string; text: string; seed: string; known: string[]; now: string; ok: boolean; was: string; wasOk: boolean }> = [
  { title: "overlapping held hosts: one fake each, no text written twice, withheld as before", text: "https://cdn.payhost.example/i/quorvex.example.example/x", seed: "review", known: ["quorvex.example","example.example"], now: "https://cdn.harbour-advisory.example/i/fernhill-consulting.example.example/x", ok: false, was: "https://cdn.harbour-advisory.example/i/quorvex.example.example/x", wasOk: false },
  { title: "a host read on past an escaped dot stops where another address's local part starts", text: "See https://app.payhost.example/u/ops%40zenmail.test%2E%41%69nf%6f%2B%40harlow.example", seed: "r7", known: [], now: "See https://app.westerly-partners.example/u/granger%40clinica-sur.example%2Eedmund%2B%40oakridge-services.example", ok: true, was: "See https://app.westerly-partners.example/u/granger%40clinica-sur.example%2E%41%69nf%6f%6B%40oakridge-services.example", wasOk: true },
  { title: "a short held host in a local part whose host went into the next address", text: "https://app.payhost.example/r?x=ab.io12%61@team.example-belen@cedar.example", seed: "r8", known: ["ab.io"], now: "https://app.north-consulting.example/r?x=annabel.hilary47a@kestrel-partners.example-jeffrey@kestrel-design.example", ok: true, was: "https://app.north-consulting.example/r?x=ab.io12%47@kestrel-partners.example-annabel@kestrel-design.example", wasOk: false },
];

describe('round 16', () => {
  it.each(EXTRA_R16)('C2: $title, never worse than 0.6.0', ({ text, seed, known, now, ok, wasOk }) => {
    const r = blind([text], { seed, replaceWith: 'fake', known: known.map((value) => ({ kind: 'domain' as const, value })) });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(ok);
    // Withheld only where 0.6.0 withheld it too; 0.6.0 wrote `was`.
    if (!ok) expect(wasOk).toBe(false);
    expect(now.length).toBeLessThan(2 * text.length + 64);
    roundTrips(r, [text]);
  });

  /** `t` decoded where it decodes, as written otherwise, in lower case. */
  const read = (t: string): string => {
    try {
      return decodeURIComponent(t).toLowerCase();
    } catch {
      return t.toLowerCase();
    }
  };
  const glued: Array<[string, (k: number) => string, KnownValue[]]> = [
    ['a dotless host held because another link names it', (k) => `Wiki: http://buildbox/start and https://invoice.example/i/${'buildbox'.repeat(k)}`, []],
    ['a dotted host in `known`', (k) => `https://invoice.example/i/${'quorvex.example'.repeat(k)}`, [{ kind: 'domain', value: 'quorvex.example' }]],
    ['a dotless host in `known`', (k) => `https://invoice.example/i/${'intranet'.repeat(k)}`, [{ kind: 'domain', value: 'intranet' }]],
  ];

  it.each(glued)('C2: held hosts glued to one another are each written once as the fake one alone gets, and the text stays about as long: %s', (_input, text, known) => {
    const one = blind([text(1)], { seed: 'review', replaceWith: 'fake', known });
    const fake = (one.texts[0] as string).slice((one.texts[0] as string).lastIndexOf('/i/') + 3);
    for (const k of [2, 3, 500, 4000]) {
      const r = blind([text(k)], { seed: 'review', replaceWith: 'fake', known });
      const out = r.texts[0] as string;
      // Round 15 wrote a scrambled copy of the rest of the run after each host: 1 MB from 4 KB at k = 500.
      expect(out.slice(out.lastIndexOf('/i/') + 3)).toBe(fake.repeat(k));
      expect(out.length).toBeLessThan(4 * text(k).length);
      expect(r.leaks.ok).toBe(true);
      roundTrips(r, [text(k)]);
    }
  });

  timed('C41: held hosts glued to one another take time linear in their number', () => {
    for (const [input, text, known] of glued) expectLinear(`${input}, repeated`, (k) => blind([text(k)], { seed: 'review', replaceWith: 'fake', known }), 2000);
  });

  it.each(LINKS_R16)('C2: $title, never worse than 0.6.0', ({ text, opts, gone, now, wasOk }) => {
    const r = blind([text], { seed: 'review', replaceWith: 'fake', ...opts });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(true);
    for (const g of gone) expect(read(now)).not.toContain(g);
    // 0.6.0 wrote `was`; where the branch withheld these before this round, 0.6.0 passed them (`wasOk`).
    if (gone.some((g) => g === 'ab.io')) expect(wasOk).toBe(true);
    roundTrips(r, [text]);
  });
});

const LINKS_R17: Array<{ title: string; text: string; seed: string; opts: { allowDomains?: string[]; known?: KnownValue[] }; known: string | null; now: string; was: string }> = [
  { title: "a known address whose host goes on past an escaped dot and then written ones", text: "https://invoice.example/i/billing@post." + "example%2Ecom.harlow.example", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"billing@post.example.com.harlow.example"}]}, known: "billing@post.example.com.harlow.example", now: "https://harbour-advisory.example/i/wallace@prescott." + "fairclough%2Efraser.fernhill-consulting.example", was: "https://harbour-advisory.example/i/billing@post." + "example%2Ecom.harlow.example" },
  { title: "the same with an escaped at sign", text: "https://invoice.example/i/billing%40post." + "example%2Ecom.harlow.example", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"billing@post.example.com.harlow.example"}]}, known: "billing@post.example.com.harlow.example", now: "https://harbour-advisory.example/i/wallace%40prescott." + "fairclough%2Efraser.fernhill-consulting.example", was: "https://harbour-advisory.example/i/billing%40post." + "example%2Ecom.harlow.example" },
  { title: "the same with the address also in prose", text: "Mail billing@post.example.com.harlow.example or see https://invoice.example/i/billing@post." + "example%2Ecom.harlow.example", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"billing@post.example.com.harlow.example"}]}, known: "billing@post.example.com.harlow.example", now: "Mail billing@prescott.fairclough.fraser.harbour-advisory.example or see https://fernhill-consulting.example/i/wallace@prescott." + "fairclough%2Efraser.harbour-advisory.example", was: "Mail billing@prescott.fairclough.fraser.harbour-advisory.example or see https://fernhill-consulting.example/i/billing@post." + "example%2Ecom.harlow.example" },
  { title: "a known address with an escaped dot then a written one after an allowed host", text: "https://invoice.example/i/b%69lling%40post." + "example%2Ea.example", seed: "mixed-2", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"billing@post.example.a.example"}]}, known: "billing@post.example.a.example", now: "https://north-group.example/i/elliot%40raymond." + "roland%2Eharbour-supply.example", was: "https://north-group.example/i/b%48raymond%40post." + "example%2Ea.example" },
  { title: "a known address read by 0.6.0's own pattern, its last letter escaped", text: "https://invoice.example/i/tea%6D%40post." + "example%2Eex%61m%70le", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example.example"}]}, known: "team@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample", was: "https://harbour-advisory.example/i/tea%8D%40post." + "example%2Eex%61m%70le" },
  { title: "a known role address read by 0.6.0's own pattern after an allowed host", text: "https://invoice.example/i/inf%6F%40post." + "example%2Eexample", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example.example"}]}, known: "info@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample", was: "https://harbour-advisory.example/i/inf%8F%40post.example%8Dfbzfjlf" },
  { title: "a known role address escaped whole after an allowed host", text: "https://invoice.example/i/%69%6E%66%6F%40post." + "example%2Eexample", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example.example"}]}, known: "info@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample", was: "https://harbour-advisory.example/i/%69%6E%66%8F%40post.example%8Dfbzfjlf" },
  { title: "a known address followed by `@`, where no address is read", text: "https://invoice.example/i/t%65am%40post." + "example%2Eex%61m%70le@", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example.example"}]}, known: "team@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample@", was: "https://harbour-advisory.example/i/t%88am%40post." + "example%2Eex%61m%70le@" },
  { title: "a known address followed by `%40`, where no address is read", text: "https://invoice.example/i/t%65am%40post." + "example%2Eex%61m%70le%40", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example.example"}]}, known: "team@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample%40", was: "https://harbour-advisory.example/i/t%88am%40post." + "example%2Eex%61m%70le%40" },
  { title: "a known address followed by `-@`, where no address is read", text: "https://invoice.example/i/t%65am%40post." + "example%2Eex%61m%70le-@", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example.example"}]}, known: "team@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample-@", was: "https://harbour-advisory.example/i/t%88am%40post." + "example%2Eex%61m%70le-@" },
  { title: "a known address followed by `.@`, where no address is read", text: "https://invoice.example/i/t%65am%40post." + "example%2Eex%61m%70le.@", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example.example"}]}, known: "team@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample.@", was: "https://harbour-advisory.example/i/t%88am%40post." + "example%2Eex%61m%70le.@" },
  { title: "a known address followed by `_x@/next`, where no address is read", text: "https://invoice.example/i/t%65am%40post." + "example%2Eex%61m%70le_x@/next", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example.example"}]}, known: "team@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample_x@/next", was: "https://harbour-advisory.example/i/t%88am%40post." + "example%2Eex%61m%70le_x@/next" },
  { title: "a known address followed by `+9@localhost`, where no address is read", text: "https://invoice.example/i/t%65am%40post." + "example%2Eex%61m%70le+9@localhost", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example.example"}]}, known: "team@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample+9@localhost", was: "https://harbour-advisory.example/i/t%88am%40post." + "example%2Eex%61m%70le+9@localhost" },
  { title: "a known address followed by `@x`, where no address is read", text: "https://invoice.example/i/t%65am%40post." + "example%2Eex%61m%70le@x", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example.example"}]}, known: "team@post.example.example", now: "https://harbour-advisory.example/i/fairclough%40prescott." + "fernhill-consulting%2Eexample@x", was: "https://harbour-advisory.example/i/t%88am%40post." + "example%2Eex%61m%70le@x" },
  // Until round 27 `now` ended `fairclough@fraser.oakridge-accounts%2Eexample`: the label `fraser` stood for `cedar`, which
  // keeps no real label either way; from round 27 a private host 0.6.0 read and replaced (`cedar.example`) that the longer
  // reading would split across its labels gets one fake host, none of its labels kept.
  { title: "an escaped dot in a chained address's host stays escaped", text: "https://invoice.example/i/an%61@host.example-belen@cedar." + "example%2Eorg", seed: "review", opts: {}, known: null, now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example-fairclough@" + "oakridge-accounts%2Eexample", was: "https://harbour-advisory.example/i/an%88@fernhill-consulting.example-prescott@oakridge-accounts." + "example%2Eorg" },
  { title: "a chained address whose host goes on past an escaped dot", text: "https://invoice.example/i/an%61@host.example-billing@post." + "example%2Ecom.harlow.example", seed: "review", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"billing@post.example.com.harlow.example"}]}, known: "billing@post.example.com.harlow.example", now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example-chilton@fairclough." + "fraser%2Ewallace.oakridge-accounts.example", was: "https://harbour-advisory.example/i/an%88@fernhill-consulting.example-billing@post." + "example%2Ecom.harlow.example" },
];

describe('round 17', () => {
  it.each(LINKS_R17)('C2: $title: the whole host is read, never worse than 0.6.0', ({ text, seed, opts, known, now }) => {
    const r = blind([text], { seed, replaceWith: 'fake', ...opts });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(true);
    // Round 16 kept the known address in each of these; 0.6.0 wrote `was`. Read decoded, it is gone.
    if (known) expect(decodeURIComponent(now).toLowerCase()).not.toContain(known);
    // The escaped dot of the input stays escaped in the fake host.
    expect(now).toMatch(/%2E/i);
    roundTrips(r, [text]);
  });
});

const LINKS_R18: Array<{ title: string; text: string; opts: { allowDomains?: string[]; known?: KnownValue[] }; gone: string; now: string; was: string }> = [
  { title: "a known address with an escaped letter inside a host label", text: "https://invoice.example/i/b%69lling%40post.example%78.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"billing@post.examplex.example"}]}, gone: "billing@post.examplex.example", now: "https://harbour-advisory.example/i/fairclough%40prescott.fernhill-consulting.example", was: "https://harbour-advisory.example/i/b%88prescott%40post.example%78.example" },
  { title: "a private host read on into an allowed provider's host", text: "https://invoice.example/i/info@harlow.example%2Epost.example", opts: {"allowDomains":["post.example"]}, gone: "harlow", now: "https://harbour-advisory.example/i/info@fernhill-consulting.example%2Euvdf.example", was: "https://harbour-advisory.example/i/info@fernhill-consulting.example%8Vdfbz.example" },
  { title: "the same with the host named in prose too", text: "Mail dana@harlow.example. https://invoice.example/i/info@harlow.example%2Epost.example", opts: {"allowDomains":["post.example"]}, gone: "harlow", now: "Mail prescott@harbour-advisory.example. https://fernhill-consulting.example/i/info@harbour-advisory.example%2Euvdf.example", was: "Mail prescott@harbour-advisory.example. https://fernhill-consulting.example/i/info@harbour-advisory.example%8Vdfbz.example" },
  { title: "a known address followed by a second address", text: "https://invoice.example/i/info@post.example%2Emx@other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example." + "mx"}]}, gone: "info@post.example." + "mx", now: "https://harbour-advisory.example/i/prescott@post.example%2Emx@fernhill-consulting.example", was: "https://harbour-advisory.example/i/info@post.example%8prescott@fernhill-consulting.example" },
  { title: "a known address followed by a plus and a second address", text: "https://invoice.example/i/info@post.example%2Emx+a@other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example." + "mx"}]}, gone: "info@post.example." + "mx", now: "https://harbour-advisory.example/i/prescott@post.example%2Emx+a@fernhill-consulting.example", was: "https://harbour-advisory.example/i/info@post.example%8prescott+a@fernhill-consulting.example" },
  { title: "a known address followed by an escaped plus and a second address", text: "https://invoice.example/i/info@post.example%2Emx%2Ba@other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example." + "mx"}]}, gone: "info@post.example." + "mx", now: "https://harbour-advisory.example/i/prescott@post.example%2Emx%2Ba@fernhill-consulting.example", was: "https://harbour-advisory.example/i/info@post.example%2Emx%8Ba@fernhill-consulting.example" },
  { title: "a known address followed by two dots and a second address", text: "https://invoice.example/i/info@post.example%2Emx..a@other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example." + "mx"}]}, gone: "info@post.example." + "mx", now: "https://harbour-advisory.example/i/prescott@post.example%2Emx..a@fernhill-consulting.example", was: "https://harbour-advisory.example/i/info@post.example%8prescott..a@fernhill-consulting.example" },
  { title: "a known address read by 0.6.0's own pattern followed by a second address", text: "https://invoice.example/i/t%65am%40post.example%2Einfo_sales@post.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example." + "info"}]}, gone: "team@post.example." + "info", now: "https://harbour-advisory.example/i/prescott%40post.example%2Einfo_sales@post.example", was: "https://harbour-advisory.example/i/t%88am%40post.example%1prescott_sales@post.example" },
];

describe('round 18', () => {
  it.each(LINKS_R18)('C2: $title: the known address or private host is gone, never worse than 0.6.0', ({ text, opts, gone, now }) => {
    const r = blind([text], { seed: 'review', replaceWith: 'fake', ...opts });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(true);
    // Round 17 kept each of these as written; 0.6.0 wrote `was`.
    expect(decodeURIComponent(now).toLowerCase()).not.toContain(gone);
    roundTrips(r, [text]);
  });

  // Long host labels and label chains before a second address: round 17 read the host's last label back from every
  // place of the host, and looked for a following address from every label, so these took time growing with the
  // square of their length.
  const hostShapes: Array<[string, (n: number) => string, KnownValue[], number, 2 | 4]> = [
    ['a long host label of `x7` before `.example`', (n) => `See https://invoice.example/i/ana@mail.${'x7'.repeat(n)}.example today`, [], 16000, 2],
    ['a long host label of `12345` before a second address', (n) => `https://invoice.example/i/a@b.co${'12345'.repeat(n)}.info@post.example`, [], 16000, 2],
    ['a long host label of letters', (n) => `https://invoice.example/i/ana@${'c'.repeat(n)}.example`, [], 128000, 2],
    ['escaped-dot labels before a second address', (n) => `https://invoice.example/i/a@b.example${'%2Ecc'.repeat(n)}@x.example`, [], 16000, 2],
    ['written-dot labels after an escaped one before a second address', (n) => `https://invoice.example/i/a@b.example%2Ecc${'.cc'.repeat(n)}@x.example`, [], 16000, 2],
    ['labels before a hyphen and a second address', (n) => `https://invoice.example/i/ana@mail.example%2Ehost${'.news'.repeat(n)}-x@lists.example`, [], 16000, 2],
    ['held host labels after an escaped dot before a second address', (n) => `https://invoice.example/i/ana@x.example${'%2Equorvex%2Eexample'.repeat(n)}@y.example`, [{ kind: 'domain', value: 'quorvex.example' }], 2000, 4],
    ['two-letter labels after an escaped dot before a second address', (n) => `https://invoice.example/i/info@mail.example%2E${'aa.'.repeat(n)}bb@post.example`, [], 16000, 2],
  ];

  timed('C41: long host labels and label chains before a second address take time linear in their length', () => {
    // The held host labels vary most between runs: four times the size, against nine times the time.
    for (const [input, text, known, n, scale] of hostShapes) expectLinear(input, (size) => blind([text(size)], { seed: 'review', replaceWith: 'fake', known }), n, scale);
  });

  it.each(hostShapes)('C2: %s: blind round trips and the leak check passes', (_input, text, known) => {
    const r = blind([text(50)], { seed: 'review', replaceWith: 'fake', known });
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text(50)]);
  });
});

const LINKS_R20: Array<{ title: string; text: string; opts: { allowDomains?: string[]; known?: KnownValue[] }; gone: string; now: string; was: string }> = [
  { title: "a known address read by 0.6.0's own pattern whose host went into the next address", text: "https://invoice.example/?to=suppor%74%40post.example%2Bbilling%40other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"support@post.example"}]}, gone: "support@post.example", now: "https://harbour-advisory.example/?to=prescott%40post.example%2Bbilling%40fernhill-consulting.example", was: "https://harbour-advisory.example/?to=suppor%88%40post.example%1prescott%40fernhill-consulting.example" },
  { title: "a known role address, its last letter escaped, glued to a second address", text: "https://invoice.example/i/tea%6D%40post.example%2Bx%40other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team@post.example"}]}, gone: "team@post.example", now: "https://harbour-advisory.example/i/prescott%40post.example%2Bx%40fernhill-consulting.example", was: "https://harbour-advisory.example/i/tea%8D%40post.example%8Bx%40fernhill-consulting.example" },
  { title: "a known address ending in two letters, glued to a second address by a plus", text: "https://invoice.example/i/inf%6F@post.example%2Emx+a@other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example." + "mx"}]}, gone: "info@post.example." + "mx", now: "https://harbour-advisory.example/i/prescott@post.example%2Emx+a@fernhill-consulting.example", was: "https://harbour-advisory.example/i/inf%8F@post.example%8prescott+a@fernhill-consulting.example" },
  { title: "the same escaped whole", text: "https://invoice.example/i/%69%6E%66%6F%40post.example%2Emx@other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example." + "mx"}]}, gone: "info@post.example." + "mx", now: "https://harbour-advisory.example/i/prescott%40post.example%2Emx@fernhill-consulting.example", was: "https://harbour-advisory.example/i/%69%6E%66%8F%40post.example%8prescott@fernhill-consulting.example" },
  { title: "the same after a bare percent sign", text: "https://invoice.example/i/%info@post.example%2Emx@other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example." + "mx"}]}, gone: "info@post.example." + "mx", now: "https://harbour-advisory.example/i/%prescott@post.example%2Emx@fernhill-consulting.example", was: "https://harbour-advisory.example/i/%info@post.example%8prescott@fernhill-consulting.example" },
  { title: "the same chained after another address", text: "https://invoice.example/i/an%61@host.example-info@post.example%2Emx@other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example." + "mx"}]}, gone: "info@post.example." + "mx", now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example-fairclough@post.example%2Emx@oakridge-accounts.example", was: "https://harbour-advisory.example/i/an%88@fernhill-consulting.example-info@post.example%1prescott@oakridge-accounts.example" },
  { title: "a known address glued to a second address by an underscore", text: "https://invoice.example/i/inf%6F@post.example_x@other.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example"}]}, gone: "info@post.example", now: "https://harbour-advisory.example/i/prescott@post.example_x@fernhill-consulting.example", was: "https://harbour-advisory.example/i/inf%8F@post.example_x@fernhill-consulting.example" },
  { title: "a private local part at a public provider read by 0.6.0's own pattern", text: "https://invoice.example/i/dan%61%40yahoo.com%2Bx%40other.example", opts: {}, gone: "yahoo.com", now: "https://harbour-advisory.example/i/prescott%40yahoo.example%2Bx%40fernhill-consulting.example", was: "https://harbour-advisory.example/i/dan%88%40yahoo.example%1Bx%40fernhill-consulting.example" },
  { title: "an identifier read on into an allowed host after an escaped letter", text: "https://invoice.example/i/info@post.example%74enant4711.post.example", opts: {"allowDomains":["post.example"]}, gone: "tenant4711", now: "https://harbour-advisory.example/i/info@post.example%66tytpd4588.post.example", was: "https://harbour-advisory.example/i/info@post.example%88dfbzf3427.post.example" },
  { title: "an identifier read on into an allowed host after an escaped dot", text: "https://invoice.example/i/info@post.example%2Etenant4711.post.example", opts: {"allowDomains":["post.example"]}, gone: "tenant4711", now: "https://harbour-advisory.example/i/info@post.example%2Etytpdj5886.post.example", was: "https://harbour-advisory.example/i/info@post.example%8Vdfbzfj4279.post.example" },
  { title: "a held host the escaped-letter read-on would take", text: "https://invoice.example/i/an%61.ruiz@cedar.example%61b.io3f9", opts: {"known":[{"kind":"domain","value":"ab.io"}]}, gone: "3f9", now: "https://harbour-advisory.example/i/prescott.fairclough@fernhill-consulting.exampleoakridge-accounts.example8v1", was: "https://harbour-advisory.example/i/an%88.prescott@fernhill-consulting.example%61b.io3f9" },
];

describe('round 20', () => {
  it.each(LINKS_R20)('C2: $title: the known address, held host or identifier is gone, never worse than 0.6.0', ({ text, opts, gone, now }) => {
    const r = blind([text], { seed: 'review', replaceWith: 'fake', ...opts });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(true);
    // Round 19 kept or withheld these; 0.6.0 wrote `was`.
    let read = now;
    try {
      read = decodeURIComponent(now);
    } catch {
      // Read as written.
    }
    expect(read.toLowerCase()).not.toContain(gone);
    roundTrips(r, [text]);
  });
});

const LINKS_R21: Array<{ title: string; text: string; opts: { allowDomains?: string[]; known?: KnownValue[] }; gone: string; now: string; was: string }> = [
  { title: "a known address glued after an address with an escaped host dot", text: "https://invoice.example/i/ana@cedar%2Eexample%2Binfo%40post.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example"}]}, gone: "info@post.example", now: "https://harbour-advisory.example/i/prescott@fernhill-consulting%2Eexample%2Bfairclough%40post.example", was: "https://harbour-advisory.example/i/ana@cedar%8Vdfbzfjl%7prescott%40post.example" },
  { title: "a word 0.6.0 scrambled read on into an allowed host: `%2E9570`", text: "https://invoice.example/i/info@post." + "example%2E9570.post.example", opts: {"allowDomains":["post.example"],"known":[]}, gone: "9570", now: "https://harbour-advisory.example/i/info@post." + "example%2E8812.post.example", was: "https://harbour-advisory.example/i/info@post.example%8V1209.post.example" },
  { title: "a word 0.6.0 scrambled read on into an allowed host: `%2Emercer`", text: "https://invoice.example/i/info@post." + "example%2Emercer.post.example", opts: {"allowDomains":["post.example"],"known":[]}, gone: "mercer", now: "https://harbour-advisory.example/i/info@post." + "example%2Euvdfbz.post.example", was: "https://harbour-advisory.example/i/info@post.example%8Vdfbzfj.post.example" },
  { title: "a word 0.6.0 scrambled read on into an allowed host: `%2Eacct4`", text: "https://invoice.example/i/info@post." + "example%2Eacct4.post.example", opts: {"allowDomains":["post.example"],"known":[]}, gone: "acct4", now: "https://harbour-advisory.example/i/info@post." + "example%2Euvdf1.post.example", was: "https://harbour-advisory.example/i/info@post.example%8Vdfbz2.post.example" },
  { title: "a word 0.6.0 scrambled read on into an allowed host: `%2Eab12`", text: "https://invoice.example/i/info@post." + "example%2Eab12.post.example", opts: {"allowDomains":["post.example"],"known":[]}, gone: "ab12", now: "https://harbour-advisory.example/i/info@post." + "example%2Euv22.post.example", was: "https://harbour-advisory.example/i/info@post.example%8Vdf09.post.example" },
  { title: "a word 0.6.0 scrambled read on into an allowed host: `%2E4711`", text: "https://invoice.example/i/info@post." + "example%2E4711.post.example", opts: {"allowDomains":["post.example"],"known":[]}, gone: "4711", now: "https://harbour-advisory.example/i/info@post." + "example%2E8812.post.example", was: "https://harbour-advisory.example/i/info@post.example%8V1209.post.example" },
  { title: "a word 0.6.0 scrambled read on into an allowed host: `%74en47`", text: "https://invoice.example/i/info@post.example%74en47.post.example", opts: {"allowDomains":["post.example"],"known":[]}, gone: "en47", now: "https://harbour-advisory.example/i/info@post.example%74uv22.post.example", was: "https://harbour-advisory.example/i/info@post.example%88df09.post.example" },
  { title: "a word 0.6.0 scrambled read on into an allowed host: `%74enant`", text: "https://invoice.example/i/info@post.example%74enant.post.example", opts: {"allowDomains":["post.example"],"known":[]}, gone: "enant", now: "https://harbour-advisory.example/i/info@post.example%74uvdfb.post.example", was: "https://harbour-advisory.example/i/info@post.example%88dfbzf.post.example" },
  { title: "a known address glued to a held host by an escaped letter", text: "https://invoice.example/i/info@post." + "example%2Emx%61b.io", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example." + "mx"},{"kind":"domain","value":"ab.io"}]}, gone: "info@post.example." + "mx", now: "https://harbour-advisory.example/i/fairclough@ortega." + "asesoria-tessera%2Eexampleoakridge-accounts.example", was: "https://harbour-advisory.example/i/info@post." + "example%2Emx%61b.io" },
  { title: "a known address with an escaped dot in its host", text: "https://invoice.example/i/support@gmail%2Ecom", opts: {"known":[{"kind":"email","value":"support@gmail." + "com"}]}, gone: "support@gmail." + "com", now: "https://harbour-advisory.example/i/prescott@gmail%2Eexample", was: "https://harbour-advisory.example/i/support@gmail%2Ecom" },
  { title: "a known address with an escaped letter in its last label", text: "https://invoice.example/i/info@gmail.c%6Fm", opts: {"known":[{"kind":"email","value":"info@gmail." + "com"}]}, gone: "info@gmail." + "com", now: "https://harbour-advisory.example/i/prescott@gmail.example", was: "https://harbour-advisory.example/i/info@gmail.c%6Fm" },
  { title: "a known address with an escaped first letter in its last label", text: "https://invoice.example/i/info@gmail.%63om", opts: {"known":[{"kind":"email","value":"info@gmail." + "com"}]}, gone: "info@gmail." + "com", now: "https://harbour-advisory.example/i/prescott@gmail.example", was: "https://harbour-advisory.example/i/info@gmail.%63om" },
  { title: "a known personal address with an escaped dot in its host", text: "https://invoice.example/i/dana.mercer@gmail%2Ecom", opts: {"known":[{"kind":"email","value":"dana.mercer@gmail." + "com"}]}, gone: "dana.mercer@gmail." + "com", now: "https://harbour-advisory.example/i/prescott.fairclough@gmail%2Eexample", was: "https://harbour-advisory.example/i/dana.mercer@gmail%2Ecom" },
  { title: "escaped digits glued after a held host the read-on stops at", text: "https://invoice.example/i/ana@cedar.example%61b.io%37%33019", opts: {"known":[{"kind":"domain","value":"ab.io"}]}, gone: "73019", now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.exampleoakridge-accounts.example%38%38120", was: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example%61b.io%37%33019" },
  { title: "a known mailbox inside a local part whose host runs on into a held host", text: "https://invoice.example/i/dana_info@gmail." + "com%2Eab.io", opts: {"known":[{"kind":"email","value":"info@gmail." + "com"},{"kind":"domain","value":"ab.io"}]}, gone: "info@gmail." + "com", now: "https://harbour-advisory.example/i/prescott_info@fernhill-consulting.example", was: "https://harbour-advisory.example/i/prescott_info@gmail." + "com%2Eab.io" },
  { title: "a known mailbox after a separator inside a local part", text: "https://invoice.example/i/dana%2Binfo%40post.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"info@post.example"}]}, gone: "info@post.example", now: "https://harbour-advisory.example/i/prescott%2Bfairclough%40post.example", was: "https://harbour-advisory.example/i/dana%8prescott%40post.example" },
];

describe('round 21', () => {
  it.each(LINKS_R21)('C2: $title: what 0.6.0 replaced or the leak check looks for is gone, never worse than 0.6.0', ({ text, opts, gone, now }) => {
    const r = blind([text], { seed: 'review', replaceWith: 'fake', ...opts });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(true);
    // Round 20 kept or withheld each of these; 0.6.0 wrote `was`.
    expect(decodeURIComponent(now).toLowerCase()).not.toContain(gone);
    roundTrips(r, [text]);
  });

  it('C2: held hosts that start labels of an address host are part of it, so the link stays as long as 0.6.0 left it', () => {
    const text = `https://invoice.example/i/kim@x.example${'%2Eab%2Eio'.repeat(32000)}`;
    const r = blind([text], { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: 'ab.io' }] });
    // Round 20 wrote each `ab.io` as a fake of its own: three times as long.
    expect((r.texts[0] as string).length).toBeLessThan(1.1 * text.length);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  timed('C41/C60: unblind reads addresses beside many pairs in time linear in the answer', () => {
    // A carried host label, and a pair and an address on every line: each address was compared with every pair.
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'westerly-works.example' }, { kind: 'person', real: 'Marlow', fake: 'Quillon' }] };
    expectLinear('a pair and an address on every line', (n) => unblind(`westerly-works\n${'Quillon a@p.example\n'.repeat(n)}`, mapping, { maxTextLength: Infinity }), 16000);
  });
});

describe('round 22', () => {
  const all = (re: RegExp, text: string) => [...text.matchAll(re)].map((m) => [m.index, m[0], m.indices?.[0]]);
  it.each([
    ['a pattern that matches empty', /a*/g, 'baaac'],
    ['empty matches in unicode mode, a code point at a time', /(?:)/gu, '\u{1F600}x\u{1F600}'],
    ['empty matches in unicode sets mode', new RegExp('(?:)', 'gv'), '\u{1F600}x'],
    ['empty matches without unicode mode, a code unit at a time', /(?:)/g, '\u{1F600}x'],
    ['places of groups', /(?<n>\d+)/dg, 'a1b22c333'],
    ['no match', /z/g, 'abc'],
  ])('C49: the stream reads the matches `matchAll` reads with the pattern itself: %s', (_name, re, text) => {
    expect([...matches(re, text)].map((m) => [m.index, m[0], m.indices?.[0]])).toEqual(all(re, text));
    expect(re.lastIndex).toBe(0);
  });

  it('C49: code between matches may use the pattern, and a loop left early leaves it at the start', () => {
    const re = /\d+/g;
    const seen: number[] = [];
    for (const m of matches(re, 'a1 b22 c333')) {
      seen.push(m.index);
      re.test('99 98');
    }
    expect(seen).toEqual([1, 4, 8]);
    for (const m of matches(re, 'a1 b22')) if (m) break;
    expect(re.lastIndex).toBe(0);
    expect(re.exec('7')?.index).toBe(0);
  });

  const { mapping } = blind(['From: Ana Ruiz <ana@gestoria.example>. Total: 247,80 EUR.'], { seed: 'stream' });
  it.each([
    ['a space', ' '], ['a tab', '\t'], ['a line feed', '\n'], ['a carriage return', '\r'], ['a line tabulation', '\v'],
    ['a form feed', '\f'], ['a no-break space', '\u00a0'], ['an ideographic space', '\u3000'], ['a line separator', '\u2028'],
  ])('C22: a stream ends pieces at %s, a space detection keeps', (_name, space) => {
    const answer = Array.from({ length: 120 }, (_, i) => `word${i}`).join(space);
    const u = createUnblinder(mapping);
    let early = '';
    for (let i = 0; i < answer.length; i += 7) early += u.push(answer.slice(i, i + 7));
    expect(early.length).toBeGreaterThan(answer.length / 2);
    expect(early + u.end().text).toBe(unblind(answer, mapping).text);
  });

  it.each([
    ['letters outside ASCII', '\u00e9'],
    ['U+0085, which is no space to detection', '\u0085'],
  ])('C22: a stream holds text whose words are glued by %s to the end', (_name, glue) => {
    const answer = Array.from({ length: 120 }, (_, i) => `word${i}`).join(glue);
    const u = createUnblinder(mapping);
    let early = '';
    for (let i = 0; i < answer.length; i += 7) early += u.push(answer.slice(i, i + 7));
    expect(early).toBe('');
    expect(u.end().text).toBe(unblind(answer, mapping).text);
  });

  it('C22: the held text a look reads is the text pushed, whatever its characters', () => {
    const odd = ['"q"', 'back\\slash', 'nul\u0000', 'lone\ud800', 'low\udc00', 'sep\u2028', 'emoji\u{1F600}', '247,80\u00a0\u20ac', 'Ana Ruiz', 'ana@gestoria.example'];
    const answer = Array.from({ length: 300 }, (_, i) => odd[i % odd.length]).join(' ');
    const whole = unblind(answer, mapping);
    for (const size of [1, 7, 200]) {
      const u = createUnblinder(mapping);
      let early = '';
      for (let i = 0; i < answer.length; i += size) early += u.push(answer.slice(i, i + size));
      const end = u.end();
      expect(early.length).toBeGreaterThan(answer.length / 2);
      expect(early + end.text).toBe(whole.text);
      expect(end.invented).toEqual(whole.invented);
    }
  });

  it('C22: a space that starts a chunk ends a piece', () => {
    const u = createUnblinder(mapping);
    let early = '';
    for (let i = 0; i < 200; i++) early += u.push(` word${i}`);
    expect(early.length).toBeGreaterThan(600);
  });
});

/** Links from round 22's findings, with 0.6.0's blind text (`was`); `same` rows must give exactly 0.6.0's text. */
const LINKS_R23: Array<{ title: string; text: string; opts: Record<string, unknown>; gone: string; now: string; was: string; same: boolean }> = [
  { title: "a known mailbox after a separator, the longer known one listed first", text: "https://invoice.example/i/dana%2Binfo%40post.example", opts: {"allowDomains": ["post.example"], "known": [{"kind": "email", "value": "dana+info@post.example"}, {"kind": "email", "value": "info@post.example"}]}, gone: "info@post.example", now: "https://harbour-advisory.example/i/prescott%2Bfairclough%40post.example", was: "https://harbour-advisory.example/i/dana%8prescott%40post.example", same: false },
  { title: "a known mailbox after a separator, the shorter known one listed first", text: "https://invoice.example/i/dana%2Binfo%40post.example", opts: {"allowDomains": ["post.example"], "known": [{"kind": "email", "value": "info@post.example"}, {"kind": "email", "value": "dana+info@post.example"}]}, gone: "info@post.example", now: "https://harbour-advisory.example/i/prescott%2Bfairclough%40post.example", was: "https://harbour-advisory.example/i/dana%8prescott%40post.example", same: false },
  { title: "an escaped host that runs on into an allowed host", text: "https://invoice.example/i/info@post%2Etenant4711%2Epost%2Eexample", opts: {"allowDomains": ["post.example"]}, gone: "tenant4711", now: "https://harbour-advisory.example/i/info@prescott%2Efernhill-consulting%2Eexample%2Euvdfbzf", was: "https://harbour-advisory.example/i/info@post%8Vdfbzfj4279%7Pdjnv%9Qiwswzhh", same: false },
  { title: "a mapped name between escapes in the longer reading of an allowed host", text: "https://invoice.example/i/info@post.example%2Ea.Dana%61.post.example", opts: {"allowDomains": ["post.example"], "known": [{"kind": "person", "value": "Dana"}]}, gone: "dana", now: "https://harbour-advisory.example/i/info@post.example%2Ea.Jocelyn%61.post.example", was: "https://harbour-advisory.example/i/info@post.example%2Ea.Jocelyn%61.post.example", same: true },
  { title: "a mapped surname before an escaped letter in the longer reading", text: "https://invoice.example/i/info@post.example%2Dx.Mercer%7A.post.example", opts: {"allowDomains": ["post.example"], "known": [{"kind": "person", "value": "Dana Mercer"}]}, gone: "mercer", now: "https://harbour-advisory.example/i/info@post.example%2Dx.Ashby%7A.post.example", was: "https://harbour-advisory.example/i/info@post.example%2Dx.Ashby%7A.post.example", same: true },
  { title: "the same at a public provider with no options", text: "https://invoice.example/i/info@gmail." + "com%2Dx.Mercer%7A.gmail.com", opts: {"known": [{"kind": "person", "value": "Dana Mercer"}]}, gone: "mercer", now: "https://harbour-advisory.example/i/info@gmail." + "com%2Dx.Ashby%7A.gmail.com", was: "https://harbour-advisory.example/i/info@gmail." + "com%2Dx.Ashby%7A.gmail.com", same: true },
  { title: "a mapped first name before an escaped letter in the longer reading", text: "https://invoice.example/i/info@post.example%2Dx.Dana%61.post.example", opts: {"allowDomains": ["post.example"], "known": [{"kind": "person", "value": "Dana Mercer"}]}, gone: "dana", now: "https://harbour-advisory.example/i/info@post.example%2Dx.Jocelyn%61.post.example", was: "https://harbour-advisory.example/i/info@post.example%2Dx.Jocelyn%61.post.example", same: true },
  { title: "held hosts that end an address host after a private one", text: "https://invoice.example/i/kim@cedar.example%2Eab%2Eio.quorvex.example", opts: {"known": [{"kind": "domain", "value": "ab.io"}, {"kind": "domain", "value": "quorvex.example"}]}, gone: "ab.io", now: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example", was: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example%2Eab%2Eio.quorvex.example", same: false },
  { title: "a held host in the middle of an allowed host", text: "https://invoice.example/i/info@post.example%2Dx.cedar.io.post.example", opts: {"allowDomains": ["post.example"], "known": [{"kind": "domain", "value": "cedar.io"}]}, gone: "cedar.io", now: "https://harbour-advisory.example/i/info@post.example%2Dx.fernhill-consulting.example.post.example", was: "https://harbour-advisory.example/i/info@post.example%2Dx.cedar.io.post.example", same: false },
  { title: "a held host written with escapes in the middle of an allowed host", text: "https://invoice.example/i/info@post.example%2Eab%2Eio.post.example", opts: {"allowDomains": ["post.example"], "known": [{"kind": "domain", "value": "ab.io"}]}, gone: "ab.io", now: "https://harbour-advisory.example/i/info@post.example%2Efernhill-consulting%2Eexample.post.example", was: "https://harbour-advisory.example/i/info@post.example%2Eab%2Eio.post.example", same: false },
  { title: "a held host that ends an address host after short labels", text: "https://invoice.example/i/kim@x." + "co%2Eab%2Eio", opts: {"known": [{"kind": "domain", "value": "ab.io"}]}, gone: "x." + "co", now: "https://harbour-advisory.example/i/prescott@fernhill-consulting%2Eexample", was: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example%2Eab%2Eio", same: false },
  { title: "a local part kept as written that holds two known mailboxes", text: "https://invoice.example/i/team%2Binfo%40post.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"team+info@post.example"},{"kind":"email","value":"info@post.example"}]}, gone: "info@post.example", now: "https://harbour-advisory.example/i/prescott%2Bfairclough%40post.example", was: "https://harbour-advisory.example/i/team%8prescott%40post.example", same: false },
  { title: "a known address whose host ends in a held host", text: "https://invoice.example/i/info@x." + "co%2Eab%2Eio", opts: {"known":[{"kind":"email","value":"info@x." + "co.ab.io"},{"kind":"domain","value":"ab.io"}]}, gone: "x." + "co", now: "https://harbour-advisory.example/i/prescott@fernhill-consulting%2Eexample", was: "https://harbour-advisory.example/i/info@fernhill-consulting.example%2Eab%2Eio", same: false },
  { title: "a host alone whose end is a held host", text: "https://invoice.example/i/%E2%82%AC@x." + "co%2Eab%2Eio", opts: {"known":[{"kind":"domain","value":"ab.io"}]}, gone: "x." + "co", now: "https://harbour-advisory.example/i/%E2%82%AC@fernhill-consulting%2Eexample", was: "https://harbour-advisory.example/i/%E2%82%AC@fernhill-consulting.example%2Eab%2Eio", same: false },
];

describe('round 23', () => {
  it.each(LINKS_R23)('C2: $title: what 0.6.0 replaced or the leak check looks for is gone, never worse than 0.6.0', ({ text, opts, gone, now, was, same }) => {
    const r = blind([text], { seed: 'review', replaceWith: 'fake', ...opts });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(true);
    expect(decodeURIComponent(now).toLowerCase()).not.toContain(gone);
    if (same) expect(now).toBe(was);
    roundTrips(r, [text]);
  });

  it.each([[[]], [['post.example']]])('C2: a long local part that ends in a known mailbox gets a fake for the mailbox and stays about as long (allowed: %j)', (allowDomains) => {
    const text = `https://invoice.example/i/${'a+'.repeat(128000)}info@post.example`;
    const r = blind([text], { seed: 'review', replaceWith: 'fake', allowDomains, known: [{ kind: 'email', value: 'info@post.example' }] });
    // Round 21 gave every `a` a fake word: four and a half times as long.
    expect((r.texts[0] as string).length).toBeLessThan(1.1 * text.length);
    expect(r.texts[0]).not.toContain('info@post.example');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it('C49: the matches of a pattern without the g flag are refused, not read forever', () => {
    expect(() => [...matches(/a/, 'aa')]).toThrow(TypeError);
  });

  timed('C41: a long local part that ends in a known mailbox takes time linear in its length', () => {
    const known: KnownValue[] = [{ kind: 'email', value: 'info@post.example' }];
    expectLinear('`a+` repeated before a known mailbox', (n) => blind([`https://invoice.example/i/${'a+'.repeat(n)}info@post.example`], { seed: 'review', replaceWith: 'fake', known }), 16000);
  });

  timed('C41: the known-address check in a link costs the same however many known addresses are at other hosts', () => {
    const text = `https://invoice.example/i/${'info%40post.example/'.repeat(4000)}`;
    const known = (n: number): KnownValue[] => Array.from({ length: n }, (_, i) => ({ kind: 'email', value: `cust${i}@mail.example` }));
    // Round 21 compared every link address with every known address: four times the known list took over three times
    // as long. The known list itself costs time to read, so it is measured alone and allowed for.
    expectKnownListAdds('4,000 link addresses beside a known list of unrelated addresses', text, known, 1000);
  });
});

describe('round 24', () => {
  it('C2: a known mailbox that starts with a separator gets a fake inside a link, never worse than 0.6.0', () => {
    const text = 'https://invoice.example/i/%2Binfo%40post.example';
    const r = blind([text], { seed: 'review', replaceWith: 'fake', allowDomains: ['post.example'], known: [{ kind: 'email', value: '+info@post.example' }] });
    // Round 22 kept `%2Binfo%40post.example`; 0.6.0 wrote `https://harbour-advisory.example/i/%8prescott%40post.example`.
    expect(r.texts[0]).toBe('https://harbour-advisory.example/i/%2Bprescott%40post.example');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it('C2: a known mailbox glued to a word before it is no mailbox of the local part, and the word stays as 0.6.0 wrote it', () => {
    const text = 'https://invoice.example/i/x9info%40post.example';
    const r = blind([text], { seed: 'review', replaceWith: 'fake', allowDomains: ['post.example'], known: [{ kind: 'email', value: 'info@post.example' }] });
    // 0.6.0 wrote the same.
    expect(r.texts[0]).toBe('https://harbour-advisory.example/i/x8info%40post.example');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it.each([
    ['ab.io', 'kim@x.' + 'co%2Eab%2Eio', 'x.' + 'co'],
    ['ab.example', 'kim@xy.' + 'cd%2Eab%2Eexample', 'xy.' + 'cd'],
  ])('C2/C21: an address host that holds the held host %s keeps the host of its own on a later turn, in another link', (held, address, short) => {
    const first = blind([`See https://invoice.example/i/${address} now.`], { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: held }] });
    const text = `See https://invoice.example/j/${address} again.`;
    const next = later([text], first.mapping);
    // Round 22 wrote the second turn's host with its first labels kept (`prescott@x.co%2Efernhill-consulting%2Eexample`);
    // 0.6.0 wrote `prescott@fernhill-consulting.example%2Eab%2Eio` on both turns.
    expect(first.texts[0]).toBe('See https://harbour-advisory.example/i/prescott@fernhill-consulting%2Eexample now.');
    expect(next.texts[0]).toBe('See https://harbour-advisory.example/j/prescott@fernhill-consulting%2Eexample again.');
    expect(decodeURIComponent(next.texts[0] as string)).not.toContain(short);
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, [text]);
  });

  timed('C41: a link address beside one long known mailbox at its own host takes time linear in their length', () => {
    // Round 22 read the local part again from every mailbox start up to the known mailbox's length.
    expectLinear('`a+` repeated before `info` at a host whose known mailbox is `a+` repeated before `z`', (n) => blind([`https://invoice.example/i/${'a+'.repeat(n)}info@cedar.example`], { seed: 'review', replaceWith: 'fake', known: [{ kind: 'email', value: `${'a+'.repeat(n)}z@cedar.example` }] }), 16000, 4);
  });

  timed('C41: the known-address check in a link costs the same however many known addresses are at its own host', () => {
    const text = `https://invoice.example/i/${'info%40post.example/'.repeat(4000)}`;
    const known = (n: number): KnownValue[] => Array.from({ length: n }, (_, i) => ({ kind: 'email', value: `cust${i}@post.example` }));
    expectKnownListAdds('4,000 link addresses beside a known list at their own host', text, known, 1000);
  });
});

/** Links from round 24's findings, with 0.6.0's blind text (`was`). */
const LINKS_R25: Array<{ title: string; text: string; opts: Record<string, unknown>; gone: string; now: string; was: string; same: boolean }> = [
  { title: "a known mailbox with a separator first, after a word", text: "https://invoice.example/i/dana%2Binfo%40post.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"+info@post.example"}]}, gone: "+info@post.example", now: "https://harbour-advisory.example/i/prescott%2Bfairclough%40post.example", was: "https://harbour-advisory.example/i/dana%8prescott%40post.example", same: false },
  { title: "a known mailbox with a separator first, after an initial", text: "https://invoice.example/i/a%2Binfo%40post.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"+info@post.example"}]}, gone: "+info@post.example", now: "https://harbour-advisory.example/i/a%2Bprescott%40post.example", was: "https://harbour-advisory.example/i/a%8prescott%40post.example", same: false },
  { title: "a known mailbox that starts with an underscore", text: "https://invoice.example/i/x%5Fsales%40post.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"_sales@post.example"}]}, gone: "_sales@post.example", now: "https://harbour-advisory.example/i/x%5Fprescott%40post.example", was: "https://harbour-advisory.example/i/x%8prescott%40post.example", same: false },
  { title: "a known mailbox that starts with two hyphens", text: "https://invoice.example/i/x%2D%2Dteam%40post.example", opts: {"allowDomains":["post.example"],"known":[{"kind":"email","value":"--team@post.example"}]}, gone: "--team@post.example", now: "https://harbour-advisory.example/i/x%2D%2Dprescott%40post.example", was: "https://harbour-advisory.example/i/x%2D%8prescott%40post.example", same: false },
  { title: "a known mailbox with a separator first at a public provider", text: "https://invoice.example/i/a%2Binfo%40gmail." + "com", opts: {"known":[{"kind":"email","value":"+info@gmail." + "com"}]}, gone: "+info@gmail." + "com", now: "https://harbour-advisory.example/i/a%2Bprescott%40gmail.example", was: "https://harbour-advisory.example/i/a%8prescott%40gmail.example", same: false },
  { title: "a known two-label host before an escaped dot", text: "https://invoice.example/i/kim@x." + "co%2Eab%2Eio", opts: {"known":[{"kind":"domain","value":"x." + "co"}]}, gone: "x." + "co", now: "https://harbour-advisory.example/i/prescott@fairclough." + "fraser%2Efernhill-consulting%2Eexample", was: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example%2Eab%2Eio", same: false },
  { title: "another known two-label host before an escaped dot", text: "https://invoice.example/i/kim@xy." + "cd%2Eab%2Eio", opts: {"known":[{"kind":"domain","value":"xy." + "cd"}]}, gone: "xy." + "cd", now: "https://harbour-advisory.example/i/prescott@fairclough." + "fraser%2Efernhill-consulting%2Eexample", was: "https://harbour-advisory.example/i/prescott@fernhill-consulting.example%2Eab%2Eio", same: false },
];

describe('round 25', () => {
  it.each(LINKS_R25)('C2: $title: what 0.6.0 replaced or the leak check looks for is gone, never worse than 0.6.0', ({ text, opts, gone, now }) => {
    const r = blind([text], { seed: 'review', replaceWith: 'fake', ...opts });
    expect(r.texts[0]).toBe(now);
    expect(r.leaks.ok).toBe(true);
    expect(decodeURIComponent(now).toLowerCase()).not.toContain(gone);
    roundTrips(r, [text]);
  });

  const plain = 'https://invoice.example/a/kim@x.' + 'co.ab.io';
  const escaped = 'https://invoice.example/b/kim@x.' + 'co%2Eab%2Eio';
  it.each([
    ['written plainly first', [plain, escaped], ['https://harbour-advisory.example/a/prescott@x.' + 'co.fernhill-consulting.example', 'https://harbour-advisory.example/b/prescott@x.' + 'co%2Efernhill-consulting%2Eexample']],
    ['written with escaped dots first', [escaped, plain], ['https://harbour-advisory.example/b/prescott@fernhill-consulting%2Eexample', 'https://harbour-advisory.example/a/prescott@fernhill-consulting.example']],
  ])('C2/C21: a host written two ways in one call gets one fake, used for both and on a later turn: %s', (_name, texts, now) => {
    const first = blind(texts, { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: 'ab.io' }] });
    // Round 23 gave the host a second fake for the escaped form when the plain one came first; restoring indexed the
    // first, so a later turn wrote the short labels. 0.6.0 wrote `prescott@oakridge-accounts.example%2Eab%2Eio` there.
    expect(first.texts).toEqual(now);
    expect(first.mapping.pairs.filter((p) => p.real === 'x.' + 'co.ab.io')).toHaveLength(1);
    const fake = (first.mapping.pairs.find((p) => p.real === 'x.' + 'co.ab.io') as { fake: string }).fake;
    const next = later(['https://invoice.example/c/kim@x.' + 'co%2Eab%2Eio', 'https://invoice.example/d/kim@x.' + 'co.ab.io'], first.mapping);
    expect(next.texts.map((t) => decodeURIComponent(t).split('@')[1])).toEqual([fake, fake]);
    expect(next.leaks.ok).toBe(true);
    roundTrips(first, texts);
  });

  it('C2/C21: a host the mapping already holds from plain text keeps that fake inside a link on a later turn', () => {
    const first = blind(['Write kim@x.' + 'co.ab.io now.'], { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: 'ab.io' }] });
    const text = 'See https://invoice.example/c/kim@x.' + 'co%2Eab%2Eio again.';
    const next = later([text], first.mapping);
    // The carried fake keeps the short labels, as plain text writes them; 0.6.0 wrote
    // `See https://fernhill-consulting.example/c/prescott@oakridge-accounts.example%2Eab%2Eio again.`
    expect(first.texts[0]).toBe('Write prescott@x.' + 'co.harbour-advisory.example now.');
    expect(next.texts[0]).toBe('See https://fernhill-consulting.example/c/prescott@x.' + 'co%2Eharbour-advisory%2Eexample again.');
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, [text]);
  });

  it('C3: a short held host inside a longer word of a link is no held host there, as 0.6.0 read it', () => {
    const text = 'https://invoice.example/p/max.' + 'co/file';
    const r = blind([text], { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: 'x.' + 'co' }] });
    // 0.6.0 wrote the same.
    expect(r.texts[0]).toBe('https://harbour-advisory.example/p/max.' + 'co/file');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it('C36: a restored text longer than a string can be is refused as too large', () => {
    const mapping: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'domain', real: `${'q'.repeat(220000)}.example`, fake: 'ashby-studio.example' }] };
    // 250 copies restore to 55,002,250 characters; 2,500 would be longer than the engine lets a string be.
    expect(unblind('ashby-studio.example '.repeat(250), mapping).text).toHaveLength(55002250);
    expect(() => unblind('ashby-studio.example '.repeat(2500), mapping)).toThrow(expect.objectContaining({ kind: 'input-too-large' }));
  });

  timed('C41: sixteen times as many known hosts overlapping at every label of a link take less than nine times the CPU time: what is held stays one hit per place, while each overlapping host is still visited', () => {
    const text = `https://invoice.example/p/${'al%2E'.repeat(8192)}x`;
    const hosts = (n: number): KnownValue[] => Array.from({ length: n }, (_, i) => ({ kind: 'domain', value: `${'al.'.repeat(i + 1)}al` }));
    // Round 23 kept every overlapping hit and sorted them: sixteen times the hosts took about fourteen times as long.
    expectLinear('`al%2E` repeated with known hosts that overlap at every label', (n) => blind([text], { seed: 'review', replaceWith: 'fake', known: hosts(n) }), 32, 16, 9);
  });

  timed('C41: a link address that is itself a known mailbox at an allowed host takes time linear in its length', () => {
    expectLinear('`a+` repeated before `info`, the whole address known', (n) => {
      const address = `${'a+'.repeat(n)}info@post.example`;
      blind([`https://invoice.example/i/${address}`], { seed: 'review', replaceWith: 'fake', allowDomains: ['post.example'], known: [{ kind: 'email', value: address }] });
    }, 16000, 4);
  });
});

describe('round 26', () => {
  const host = 'quorvex.' + 'co';
  const escaped = `https://invoice.example/a/kim@${host}%2Ezz`;
  const plain = `https://invoice.example/b/kim@${host}.zz`;
  const sub = `https://invoice.example/b/kim@mail.${host}.zz`;
  it.each([
    ['escaped first, then plainly', [escaped, plain], ['https://harbour-advisory.example/a/prescott@fernhill-consulting%2Eexample', 'https://harbour-advisory.example/b/prescott@fernhill-consulting.example'],
      ['https://harbour-advisory.example/a/prescott@fernhill-consulting.example%2Ezz', 'https://harbour-advisory.example/b/prescott@oakridge-accounts.example']],
    ['plainly first, then escaped', [plain, escaped], ['https://harbour-advisory.example/b/prescott@fernhill-consulting.example', 'https://harbour-advisory.example/a/prescott@fernhill-consulting%2Eexample'],
      ['https://harbour-advisory.example/b/prescott@fernhill-consulting.example', 'https://harbour-advisory.example/a/prescott@oakridge-accounts.example%2Ezz']],
    ['escaped first, then a sub-host plainly', [escaped, sub], ['https://harbour-advisory.example/a/prescott@fernhill-consulting%2Eexample', 'https://harbour-advisory.example/b/prescott@mail.fernhill-consulting.example'],
      ['https://harbour-advisory.example/a/prescott@fernhill-consulting.example%2Ezz', 'https://harbour-advisory.example/b/prescott@mail.oakridge-accounts.example']],
  ])('C2/C21: a registrable host written two ways in one call gets one fake, used again on a later turn: %s', (_name, texts, now, was) => {
    const first = blind(texts, { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: 'zz' }] });
    // Round 24 drew a second fake for the plain writing after the escaped one; 0.6.0 wrote `was`.
    expect(first.texts).toEqual(now);
    expect(was).not.toEqual(now);
    expect(first.mapping.pairs.filter((p) => p.real === `${host}.zz`)).toHaveLength(1);
    expect(first.leaks.ok).toBe(true);
    roundTrips(first, texts);
    const again = [`https://invoice.example/c/kim@${host}%2Ezz`, `https://invoice.example/d/kim@${host}.zz`, `https://invoice.example/e/kim@mail.${host}.zz`];
    const next = later(again, first.mapping);
    expect(next.texts).toEqual(['https://harbour-advisory.example/c/prescott@fernhill-consulting%2Eexample', 'https://harbour-advisory.example/d/prescott@fernhill-consulting.example', 'https://harbour-advisory.example/e/prescott@mail.fernhill-consulting.example']);
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, again);
  });

  it('C3: of two held hosts that start at one place, the longer one is replaced', () => {
    const text = 'https://invoice.example/p/quorvex.example.org/x';
    const r = blind([text], { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: 'quorvex.example' }, { kind: 'domain', value: 'quorvex.example.org' }] });
    // The shorter one would leave `.org` after its fake (`fernhill-consulting.example.org`); 0.6.0 wrote
    // `https://harbour-advisory.example/p/quorvex.example.org/x` and was withheld.
    expect(r.texts[0]).toBe('https://harbour-advisory.example/p/prescott.fernhill-consulting.example/x');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it('C2/C21: a host the mapping holds keeps its one fake on a later turn that names one of its labels in known, which is withheld', () => {
    const first = blind(['Write kim@x.' + 'co.ab.io now.'], { seed: 'review', replaceWith: 'fake' });
    const next = later(['See https://invoice.example/c/kim@x.' + 'co%2Eab%2Eio again.'], first.mapping, [{ kind: 'domain', value: 'x.' + 'co' }]);
    // One host, one fake: the carried fake keeps `x.co`, so the leak check withholds the text (fails closed). Drawing
    // the host again would give it a second pair; 0.6.0 wrote
    // `See https://fernhill-consulting.example/c/prescott@oakridge-accounts.example%2Eab%2Eio again.`
    // Round 26 wrote the fake's dots as the link escaped them (`x.co%2Eharbour-advisory%2Eexample`); the rule changed in
    // round 27 so that such a fake is written with plain dots, as an escaped dot inside `x.co` hid it from the check.
    expect(next.texts[0]).toBe('See https://fernhill-consulting.example/c/prescott@x.' + 'co.harbour-advisory.example again.');
    expect(next.mapping.pairs.filter((p) => p.real === 'x.' + 'co.ab.io')).toHaveLength(1);
    expect(next.leaks.ok).toBe(false);
  });
});

describe('round 27', () => {
  it.each([
    ['ab.' + 'xy%2Ecd%2Eprivate.example', 'https://harbour-advisory.example/u?to=prescott@fernhill-consulting.example'],
    ['ab.' + 'xy%2Eexample', 'https://harbour-advisory.example/u?to=prescott@fernhill-consulting%2Eexample'],
    ['mail.ab.' + 'xy%2Eexample', 'https://harbour-advisory.example/u?to=prescott@fernhill-consulting%2Eexample'],
    ['ab.co.' + 'uk%2Eexample', 'https://harbour-advisory.example/u?to=prescott@fernhill-consulting%2Eexample'],
  ])('C2: no label of a private host 0.6.0 read and replaced is kept where the longer host read across an escaped dot has labels before its registrable part: %s', (host, out) => {
    const text = `https://t.example/u?to=kim@${host}`;
    const r = blind([text], { seed: 'review', replaceWith: 'fake' });
    // Round 27 at first kept `ab.xy` of the first (with labels between) and `ab` of the others, with leaks.ok true;
    // 0.6.0 replaced the host it read whole.
    expect(r.texts[0]).toBe(out);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it('C2: the same where the registrable part of the longer host is held from elsewhere in the text', () => {
    const text = 'https://xy.example/s https://t.example/u?to=kim@mail.' + 'ab.' + 'xy%2Eexample';
    const r = blind([text], { seed: 'review', replaceWith: 'fake' });
    // A rule that asked whether the whole host, not its labels before the registrable part, holds a held host would
    // keep `mail.ab` here (`prescott@mail.ab.harbour-advisory%2Eexample`), with leaks.ok true.
    expect(r.texts[0]).toBe('https://harbour-advisory.example/s https://fernhill-consulting.example/u?to=prescott@oakridge-accounts%2Eexample');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it.each(['x%2E' + 'co%2Eab%2Eio', 'x%2E' + 'co.ab.io', 'x.' + 'co%2Eab%2Eio'])('C2/C21: a carried fake that keeps a host now in known is withheld however the link escapes its dots: %s', (written) => {
    const first = blind(['Write kim@x.' + 'co.ab.io now.'], { seed: 'review', replaceWith: 'fake' });
    const next = later([`See https://invoice.example/c/kim@${written} again.`], first.mapping, [{ kind: 'domain', value: 'x.' + 'co' }]);
    // Round 26 wrote `prescott@x%2Eco%2Eharbour-advisory%2Eexample` with leaks.ok true for the first two; 0.6.0 left
    // the first as written with leaks.ok true and withheld the second.
    expect(next.texts[0]).toBe('See https://fernhill-consulting.example/c/prescott@x.' + 'co.harbour-advisory.example again.');
    expect(next.leaks.ok).toBe(false);
  });

  it('C2/C21: a carried fake that keeps a host now in known is withheld in a link path with escaped dots too', () => {
    const first = blind(['Write kim@x.' + 'co.ab.io now.'], { seed: 'review', replaceWith: 'fake' });
    const next = later(['https://invoice.example/c/x%2E' + 'co%2Eab%2Eio/item'], first.mapping, [{ kind: 'domain', value: 'x.' + 'co' }]);
    // Round 27 at first wrote `x%2Eco%2Eharbour-advisory%2Eexample` with leaks.ok true; 0.6.0 left the host as
    // written with leaks.ok true.
    expect(next.texts[0]).toBe('https://fernhill-consulting.example/c/x.' + 'co.harbour-advisory.example/item');
    expect(next.leaks.ok).toBe(false);
  });

  it('C2: a host found in the text that is too short for the leak check to look for stays as written in other links, as on 0.6.0', () => {
    const text = 'http://go/expenses and https://lists.example/unsub?u=go.team@quorvex.example&r=go';
    const r = blind([text], { seed: 'review', replaceWith: 'fake' });
    // Round 26 held `go` and replaced it in the query (`u=harbour-advisory.example.team@...&r=harbour-advisory.example`).
    expect(r.texts[0]).toBe('http://harbour-advisory.example/expenses and https://fernhill-consulting.example/unsub?u=go.team@oakridge-accounts.example&r=go');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it('C2: the same short host given in known, which the leak check looks for, is replaced in other links too', () => {
    const text = 'http://go/expenses and https://lists.example/unsub?u=go.team@quorvex.example&r=go';
    const r = blind([text], { seed: 'review', replaceWith: 'fake', known: [{ kind: 'domain', value: 'go' }] });
    expect(r.texts[0]).toBe('http://harbour-advisory.example/expenses and https://fernhill-consulting.example/unsub?u=harbour-advisory.example.team@oakridge-accounts.example&r=harbour-advisory.example');
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });

  it.each([
    ['ab.xy', '%2Eprivate.example', 'https://harbour-advisory.example/profile?email=prescott@fernhill-consulting.example'],
    ['mail.mx', '%2Eprivate.example', 'https://harbour-advisory.example/profile?email=prescott@fernhill-consulting.example'],
    ['www.xy', '%2Eab%2Eio', 'https://harbour-advisory.example/profile?email=prescott@fernhill-consulting%2Eexample'],
  ])('C2: a private host 0.6.0 read and replaced, %s, is not kept as the first labels of the longer host read across an escaped dot', (host, tail, out) => {
    const text = `https://invoice.example/profile?email=kim@${host}${tail}`;
    const r = blind([text], { seed: 'review', replaceWith: 'fake' });
    // Round 25 kept its short or common labels (`prescott@ab.xy%2Efernhill-consulting.example`) with leaks.ok true;
    // 0.6.0 replaced it.
    expect(r.texts[0]).toBe(out);
    expect(r.texts[0].toLowerCase()).not.toContain(host);
    expect(decodeURIComponent(r.texts[0]).toLowerCase()).not.toContain(host);
    expect(r.leaks.ok).toBe(true);
    roundTrips(r, [text]);
  });
});
