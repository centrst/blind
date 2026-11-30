import { describe, expect, it } from 'vitest';
import { detectionText } from '../src/fold.js';
import { blind, unblind } from '../src/index.js';

const cases = [
  ['surname next to an address-derived forename', 'Thank you!\n\nRosalinda Quenby\n\nPractice Manager\n\nrosalinda@harborclinic.example', /Rosalinda|Quenby/i],
  ['short company name', 'NORTHWIND TRADING GT,\nfactura emitida por NORTHWIND TRADING GT, SL', /Northwind|Trading/i],
  ['comma in a labeled name', 'Patient: Quenby, Rosalinda', /Quenby|Rosalinda/i],
  ['comma in a display name', 'De: Quenby, Rosalinda <rq@ostranda-dental.example>', /Quenby|Rosalinda/i],
  ['public mailbox display name', 'Peregrine Fairweather <pfw_88@gmail.com> will call.', /Peregrine|Fairweather/i],
  ['lower-case display name corroborated by the mailbox', 'bartolomé quenby <QUENBY.BARTOLOME@VELORIA.EXAMPLE>', /bartolomé|quenby/i],
  ['upper-case title', 'DR. Ezpeleta is away until Friday.', /Ezpeleta/i],
  ['upper-case closing name with particles', 'Regards,\nROSALINDA VAN DER KLEEFSMA', /Rosalinda|Kleefsma/i],
  ['punctuated company suffix', 'Company: Calderwen L.L.C.', /Calderwen/i],
  ['nonbreaking phone separators', 'Tel: 755\u00a0345\u00a0678', /345\u00a0678/],
  ['Spanish landline grouping', 'Teléfono: ' + ['91', '581', '45', '35'].join(' '), /581 45 35/],
  ['internationalized mailbox', 'Escribe a iñaki.núñez@larrañaga-asesores.example hoy', /iñaki|núñez|larrañaga/i],
  ['bare domain after a web cue', 'See veloria.es for details', /veloria\.es/i],
  ['letter-only URL credential', 'https://veloria.example/reset?token=qRXtqGnxiCscZkbPCDUnSBHk', /qRXtqGnxiCscZkbPCDUnSBHk/],
  ['Spanish address with a penthouse unit', 'Envíalo a C/ Robledillar, 55, ático, 26142 Olmedaria.', /Robledillar|26142|Olmedaria/i],
  ['US address spelling out the state', 'Mail it to 4417 Hollowmere Rd, Marrowdale, Oregon 97399.', /Hollowmere|Marrowdale|Oregon|97399/i],
  ['lower-case IBAN', 'IBAN: es91 2100 0418 4502 0005 1332', /2100 0418 4502 0005 1332/],
  ['dotted card number', 'Card: 4111.1111.1111.1111', /4111\.1111\.1111\.1111/],
  ['hyphen after a reference label', 'NHC - 3774', /3774/],
  ['SSN after an intervening verb', 'My SSN is 241 34 7960.', /241 34 7960/],
  ['dated reference', 'Expediente 2025-03-14/0042', /2025-03-14|0042/],
  ['name fields in a vCard', 'BEGIN:VCARD\nN:Quenby;Rosalinda;;;\nFN:Rosalinda Quenby\nEND:VCARD', /Quenby|Rosalinda/i],
  ['address fields in a vCard', 'BEGIN:VCARD\nADR;TYPE=HOME:;;Calle Robledillar 55;Olmedaria;;26142;España\nEND:VCARD', /Robledillar|Olmedaria|26142/i],
  ['bracketed email spelling', 'Contact: lenora [at] velvet-harbor [dot] example', /lenora|velvet-harbor/i],
  ['login after an explicit cue', 'Log in as jpemberton with the usual password.', /jpemberton/i],
  ['invisible character inside a name', 'Patient: Rosalinda Quen\u200bby', /Rosalinda|Quen\u200bby/i],
  ['decomposed accents after a title', 'Dr. Nu\u0301n\u0303ez', /Nu\u0301n\u0303ez/i],
] as const;

describe.each(['fake', 'placeholder'] as const)('reported redaction misses in %s mode', (replaceWith) => {
  it.each(cases)('C2: replaces %s and restores the original spelling', (_shape, text, original) => {
    const out = blind([text], { seed: 'redaction-regressions', replaceWith, keep: ['date'] });
    expect(out.texts[0]).not.toMatch(original);
    expect(out.leaks.ok).toBe(true);
    expect(unblind(out.texts[0]!, out.mapping).text).toBe(text);
  });
});

it('C21: a previously mapped surname does not prevent a fresh full recipient from being replaced', () => {
  const earlier = blind(['Eulalia Quenby <eulalia@quillonlegal.example>'], { seed: 'redaction-regressions' });
  const text = 'Dirección de envío:\nRosalinda Quenby\ncalle Cerrajosa, 1\n01953 Navalbruma';
  const result = blind([text], { mapping: earlier.mapping });
  expect(result.texts[0]).not.toMatch(/Rosalinda|Quenby/);
  expect(result.leaks.ok).toBe(true);
  expect(unblind(result.texts[0]!, result.mapping).text).toBe(text);
});

it.each(['E\u0301-7', 'E\u200bX-7', '\u1100\u1161-7'])(
  'C2: matches a known identifier with normalized spelling and restores the original',
  (value) => {
    const text = `Status ${value} is pending.`;
    const result = blind([text], { known: [{ kind: 'id', value }], replaceWith: 'placeholder' });
    expect(result.texts).toEqual(['Status [REDACTED_ID_1] is pending.']);
    expect(unblind(result.texts[0]!, result.mapping).text).toBe(text);
  },
);

it('C2: folds full-width digits in a known phone number', () => {
  const result = blind(['Dial 12345 first.'], {
    known: [{ kind: 'phone', value: '１２３４５' }],
    replaceWith: 'placeholder',
  });
  expect(result.texts).toEqual(['Dial [REDACTED_PHONE_1] first.']);
});

it('C2: NFC composes Hangul and maps each syllable back to its complete original range', () => {
  expect(detectionText('x\u1100\u200b\u1161 \u1100\u1161\u11a8 \uac00\u11a8!')).toEqual({
    text: 'x가 각 각!',
    start: [0, 1, 4, 5, 8, 9, 11],
    end: [1, 4, 5, 8, 9, 11, 12],
  });
});

it('C21: a continued IBAN keeps its fake across hyphenated and spaced layouts', () => {
  const iban = 'DE63-1111-1111-1111-1111-11';
  const earlier = blind([`Tel: +44 7700 900123. IBAN: ${iban}`], { seed: 'redaction-regressions' });
  const fake = earlier.mapping.pairs.find((pair) => pair.kind === 'iban')?.fake;
  expect(fake).toMatch(/^DE\d{2}(?:-\d{4}){4}-\d{2}$/);
  const text = `IBAN: ${iban.replace(/-/g, ' ')}`;
  const result = blind([text], { mapping: earlier.mapping });
  expect(result.texts).toEqual([`IBAN: ${fake!.replace(/-/g, ' ')}`]);
  expect(unblind(result.texts[0]!, result.mapping).text).toBe(text);
});
