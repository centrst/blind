import { describe, expect, it } from 'vitest';
import { blind, createUnblinder, unblind, type KnownValue, type Mapping } from '../src/index.js';
import { nameWords, withoutLegalForms } from '../src/detect.js';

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
    '"Quorvex LTD" <billing@quorvex.example>',
    'QUORVEX LTD <billing@quorvex.example>',
    '"NORVALE TRADING GMBH" <rechnung@norvale.example>',
    '"HARLOW PTE" <accounts@harlow.example>',
  ])('C2: %s is an org, as in Title case, and no word of it is a person', (header) => {
    const r = blind([header], { replaceWith: 'fake', known: [], seed: 'capitals' });
    expect(people(r.mapping)).toEqual([]);
    expect(r.mapping.pairs.some((p) => p.kind === 'org' && header.includes(p.real))).toBe(true);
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
    expect(people(next.mapping)).toEqual([]);
    roundTrips(next, src);
  });

  it('C21: a mapping from an earlier version that holds a legal form as a person word is taken, and the legal form is not looked for', () => {
    const src = ['© 2026 Harlow Pte Ltd. 16 Marlow Quay, Singapore', 'Thanks, Quorvex. LTD stays.'];
    const next = later(src, OLD_CAPITALS, [{ kind: 'org', value: 'Harlow Pte Ltd.' }]);
    expect(next.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    expect(next.texts[1]).toBe('Thanks, Holloway. LTD stays.');
    // Every earlier pair stays, so an answer that writes an earlier fake still comes back.
    expect(next.mapping.pairs.slice(0, OLD_CAPITALS.pairs.length)).toEqual(OLD_CAPITALS.pairs);
    roundTrips(next, src);
  });

  it('C3: a legal form in a known person is not a person word: it stays as written there and elsewhere, with no pair and no hit', () => {
    const src = ['Thanks from Quorvex Ltd.', 'Registered as a private Ltd. in 2019, LTD for short.'];
    const r = blind(src, { replaceWith: 'fake', known: [{ kind: 'person', value: 'quorvex ltd' }], seed: 'capitals' });
    expect(people(r.mapping)).toEqual(['Quorvex']);
    expect(r.texts[0]).toMatch(/^Thanks from \p{Lu}\p{Ll}+ Ltd\.$/u);
    expect(r.texts[0]).not.toMatch(/Quorvex/i);
    expect(r.texts[1]).toBe(src[1]);
    expect(r.leaks).toEqual({ ok: true, hits: [], unenforced: [] });
    roundTrips(r, src);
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
    expect(out).toMatch(/%2Funsubscribe\.html%3Fid%3D42$/);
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
    expect(r.texts[0]).toMatch(/\/docs%2Funsubscribe\.html%3Fid%3D\d+%26ref%3D[A-Za-z0-9]{8} now$/);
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

  it('C60: the label written with a space is ordinary prose: it stays and is not listed', () => {
    const answer = `${titled(audit, ' ')} says so; the ${audit.replace('-', ' ')} team, ${titled(audit, ' ').toUpperCase()}, ${titled(audit, '  ')} and ${titled(audit, '\n')}.`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it('C60: the label with its hyphen in another letter case stays and is listed in invented', () => {
    const odd = audit.replace(/-(\w)/, (_m, c: string) => `-${c.toUpperCase()}`);
    const answer = `the ${odd} team`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [odd], collisions: [] });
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
    expect(unblind(answer, mapping)).toEqual({ text: answer, invented: ['North-Consulting', 'south-studio'], collisions: [] });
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
  ])('C2: %s, a company only by its legal ending, is replaced at a public provider', (header) => {
    const r = blind([header], { replaceWith: 'fake', known: [], seed: 'names' });
    expect(r.texts[0]).not.toMatch(/QUORVEX|HARLOW/);
    expect(people(r.mapping)).toEqual([]);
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

  it('C21: an earlier version\'s INC and Inc person pairs are not looked for', () => {
    const old: Mapping = { ...OLD_CAPITALS, pairs: [{ kind: 'person', real: 'INC', fake: 'WHEELER' }, { kind: 'person', real: 'Inc', fake: 'Wheeler' }] };
    const src = ['Quorvex Holdings Inc. sent it. Harlow Inc. too.'];
    const next = later(src, old);
    expect(next.texts[0]).toMatch(/ Inc\. sent it\./);
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, src);
  });

  it('C3: a known person made only of a legal form is looked for by the leak check, and its words are kept', () => {
    expect(withoutLegalForms(['LTD'])).toEqual(['LTD']);
    expect(withoutLegalForms(['Quorvex', 'Ltd.'])).toEqual(['Quorvex']);
    expect(nameWords('LTD')).toEqual(['LTD']);
    expect(nameWords('Marta Sau')).toEqual(['Marta', 'Sau']);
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

  it('runs of many labels and links with very long hyphenated words take time linear in their length', () => {
    const time = (text: string): number => {
      const t = performance.now();
      blind([text], { replaceWith: 'fake', known, seed: 'links' });
      return performance.now() - t;
    };
    expect(time(`https://cdn.payhost.example/${'a.'.repeat(16000)}other.example`)).toBeLessThan(3000);
    const word = Array.from({ length: 4000 }, () => 'abcd').join('-');
    expect(time(Array.from({ length: 20 }, (_, i) => `https://h${i}.payhost.example/${word}`).join('\n'))).toBeLessThan(3000);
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

  it('C1: words after an escape are read as path words: a mapped name gets its fake, any other word stays', () => {
    const first = blind(['Dana Mercer <dana@northwind.example>'], { replaceWith: 'fake', known: [], seed: 'links' });
    const src = ['Form: https://forms.payhost.example/f?n=Dana%20Mercer&q=Quillon%20Lane'];
    const next = later(src, first.mapping);
    const fake = (real: string): string => first.mapping.pairs.find((p) => p.kind === 'person' && p.real === real)!.fake;
    expect(next.texts[0]).toContain(`n=${fake('Dana')}%20${fake('Mercer')}&q=Quillon%20Lane`);
    expect(next.leaks.ok).toBe(true);
    roundTrips(next, src);
  });
});
