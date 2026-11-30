import { describe, expect, it } from 'vitest';
import { blind, createUnblinder, unblind, type KnownValue, type Mapping } from '../src/index.js';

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

  it('the fakes are two words joined by a hyphen', () => {
    expect(north).toMatch(/^[a-z]+-[a-z]+$/);
    expect(audit).toMatch(/^[a-z]+-[a-z]+$/);
  });

  it('restores the label as written, in capitals, and capitalised with a hyphen or a space', () => {
    const answer = `Not sent to your ${north} address. ${titled(audit, ' ')} says 540 links are broken (the ${audit} email, ${audit.toUpperCase()}, ${titled(audit, '-')}). Write to ${north}.example or www.${north}.example.`;
    expect(unblind(answer, first.mapping)).toEqual({
      text: 'Not sent to your northwind address. Site Audit says 540 links are broken (the site-audit email, SITE-AUDIT, Site-Audit). Write to northwind.example or www.northwind.example.',
      invented: [],
      collisions: [],
    });
    expect(unblind(`${titled(north, ' ')} wrote.`, first.mapping).text).toBe('Northwind wrote.');
  });

  it('leaves the label in any other form as written and lists it in invented', () => {
    const answer = `the ${audit.replace('-', ' ')} team and ${titled(audit, ' ').toUpperCase()}`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [audit.replace('-', ' '), titled(audit, ' ').toUpperCase()], collisions: [] });
  });

  it('leaves a label inside a longer word or address alone', () => {
    const answer = `pre-${north} and ${north}-ish and x@${north} and ${north}.co.uk`;
    expect(unblind(answer, first.mapping)).toEqual({ text: answer, invented: [], collisions: [] });
  });

  it('never restores a one-word label, which may be an ordinary word (#72)', () => {
    const mapping: Mapping = { ...first.mapping, pairs: [{ kind: 'domain', real: 'northwind.example', fake: 'harbour.example' }] };
    expect(unblind('Meet at the harbour, not Harbour.', mapping)).toEqual({ text: 'Meet at the harbour, not Harbour.', invented: [], collisions: [] });
  });

  it('leaves a label that a real value of the mapping is written as, and one two hosts share, and lists them', () => {
    const mapping: Mapping = {
      ...first.mapping,
      pairs: [
        { kind: 'org', real: 'North Consulting', fake: 'Kestrel Partners' },
        { kind: 'domain', real: 'northwind.example', fake: 'north-consulting.example' },
        { kind: 'domain', real: 'fernway.example', fake: 'south-studio.example' },
        { kind: 'domain', real: 'sub.ashgrove.example', fake: 'mail.south-studio.example' },
      ],
    };
    const answer = 'North Consulting and south-studio wrote.';
    expect(unblind(answer, mapping)).toEqual({ text: answer, invented: ['North Consulting', 'south-studio'], collisions: [] });
  });

  it('C22: streamed unblind restores labels exactly as one-shot unblind, in any chunking', () => {
    const answer = Array.from({ length: 40 }, (_, i) => `Line ${i}: ${titled(audit, ' ')} flagged ${north}; ${audit.replace('-', ' ')} too.`).join('\n');
    const whole = unblind(answer, first.mapping);
    expect(whole.text).toContain('Site Audit flagged northwind;');
    for (const size of [1, 5, 17, 64]) {
      const u = createUnblinder(first.mapping);
      let out = '';
      for (let i = 0; i < answer.length; i += size) out += u.push(answer.slice(i, i + size));
      const end = u.end();
      expect(out + end.text).toBe(whole.text);
      expect(end.invented).toEqual(whole.invented);
    }
  });

  it('C1: a host label the input already writes is drawn again, so the text round trips', () => {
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
});
