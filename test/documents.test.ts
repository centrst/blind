import { expect, it } from 'vitest';
import { blind, unblind } from '../src/index.js';

// Mark both edges. A surviving floor or door fails even when the street disappeared.
const documents = [
  'emitida a |Marina Beltran Duarte|.',
  'con domicilio en |Gran Via Pintores de Ejemplo, 8 B12 345, 08000 Barcelona|',
  'Re: Contrato |Gran Via Pintores de Ejemplo 8, 3º, 14ª Barcelona|',
  'el numero de confrimacion es: |482|',
  'el número de confirmación es: |482|',
  'CVV: |482|',
  'Confirmation code: |413 875|',
  'Expedidas a: |Livia Ambrales|.',
  'Emitida a nombre de |Iria de Valdoro|.',
  'Emitida a favor de |Mirella Umbrales|.',
  'Código de verificación: |572|',
  'Confirmation number: |AB12CD|',
  'Código de confirmación: |X7K9|',
  'Expiry date: |04/29|',
  'Card expires |04/29|. The offer expires 12/31.',
  'Ref: |2027-03-19/927|_final_copy.png',
  'Ref: |2027-03-19/927|_final2.png',
  'Ref: |2027-03-19_927|.pdf',
  'Factura_|2027-03-19-927|.pdf',
  'file_|2027-03-19/927|_final_copy.png',
  'Ref: |VX_784|_final_copy.png',
  '|Gran Vía de les Muntanyes 585, 08007 Clariana|',
  '|Calle Brumalta 71, 2º B| Atentamente',
  'Valid thru |08/32|',
  'Caducidad: |11/2031|',
  '|Gran Vía 28, Valdoria|',
  '|Calle Brumalta 71, 2º B Valdoria|',
  '|Calle Brumalta 71, 2º1ª, 52013 Nublaria|',
  '|Avenida del Mirador 17, 6.º, puerta 19 Albaria|',
  'recibo_|AB-28534|_final.pdf',
  'Contrato_|87654321|_final.pdf',
  'Office: |Northwick Dale|',
  'Ciudad: |Lomas del Viento|',
  'Oficina de |Ventabruma|',
  'Estamos en |Vallebrisa|.',
  'Located in |Oldmere Bay|.',
  'Emitido a |Lirena Solvardo|.',
  'Nota emitida a |Iria de Valdoro| ayer.',
  'EMITIDA A |MELINA VELORIA NARVAL|.',
  'Expedida a |Livia Ambrales|.',
  'Issued to |Aveline Dovewick|.',
  'Enviar a |Gran Vía Jardines del Viento 17, 4º, 12ª Brisaverde|.',
  'Anexo: |Gran Via de los Lirios 19 B14 728, 52731 Altavilla|',
  '|Calle Brumalta 71, 2º, 5ª Valdoria|',
  '|Paseo Luna 11 C23 941, 52381 Villanube|',
  '|Gran Vía Arboleda 15, 5º B, Nublaria|',
  '|Calle Halcón 23, 3º 2ª, Ventoluz|',
  '|Avenida del Mirador 17, 6º, puerta 19, Albaria|',
  'CVC: |725|',
  'CVV2 |938|',
  'CVC2: |7819|',
  'CVV es |529|',
  'Número de confirmacion: |519|',
  'Código de confirmación |628|',
  'Confirmation number is |394|',
  'Confirmation code: |861|',
  'Nº de confirmación: |854|',
  'Confirmación: |348|',
  'Factura: |2027/59173|.',
  'recibo_|2027/28534|_final.pdf',
  'Invoice_|2028/41398|.PDF',
  'Ref: |2028/64712|.pdf',
  'anexo_|QH-14712|.pdf',
  '(|2029/84125|)',
  'archivo_|2027/98125|.csv',
  'Contrato_|87654321|.pdf',
];

const filenames = [
  'nota_|QX/842|.pdf',
  'file_|AB_471|_copy.pdf',
  '(|XR:526|).',
  '[|AB-512|]',
  's_|AB.742|.txt',
  '_|37/891|_',
];

it.each([...documents, ...filenames])('C2: replaces exactly the marked field in %s', (marked) => {
  const [before, value, after] = marked.split('|') as [string, string, string];
  const text = before + value + after;
  const known = filenames.includes(marked) ? [{ kind: 'id' as const, value }] : [];
  for (const replaceWith of ['placeholder', 'fake', 'random'] as const) {
    const { texts, leaks, mapping } = blind([text], { known, seed: '42', replaceWith });
    const output = texts[0]!;
    expect(output.startsWith(before) && output.endsWith(after)).toBe(true);
    expect(output).not.toContain(value);
    if (replaceWith === 'placeholder') {
      expect(output.slice(before.length, output.length - after.length)).toMatch(/^\[REDACTED_(PERSON|PLACE|ID)_1\]$/);
    }
    expect(leaks.ok).toBe(true);
    expect(unblind(output, mapping).text).toBe(text);
  }
});

it('C2: leaves unrelated numbers, technical names and incomplete cues intact', () => {
  const texts = [
    'emitida a tiempo.',
    'Emitido a Todos los usuarios',
    'Emitida a las diez',
    'Issued to the group',
    'Issued to Support Team',
    'Gran Vía sin número',
    'La Gran Via tiene 13 carriles',
    'Gran Via 2027',
    'Calle abierta 13 días',
    'CVV required',
    'CVV: 12',
    'CVC version 345',
    'CVVish 432',
    'Confirmation pending for 319 items',
    'Confirmación en 382 minutos',
    'Código de producto: 727',
    'número de páginas: 528',
    'El numero de sillas es: 315',
    'Factura de venta_final.pdf',
    'serial_2027/2028.pdf',
    'Notes_2027.pdf',
    'file_Q4-2027.txt',
    'MAX_COUNT_400',
    'release_4.2.1',
    'build_123456_docs',
    'abcQX/842xyz',
    'xAB_471x',
    'v1.23.456',
    'room 521',
    'Callejón sin número',
    'The offer expires 12/31',
    'Issued to Human Resources',
    'Confirmación 382 minutos',
    'Confirmación 2027',
    'Confirmación: 100%',
    'ratio 1000/20000',
    'obj_123456.name',
    'self.user_ab1234.save()',
    'IMG_20261214.jpg',
    'Location: Remote',
    'Office: Front Desk',
    'Office: Human Resources',
    'Office: Monday to Friday',
    'Location: Hybrid',
    'Location: Zoom',
    'Verificación 2026',
    'Account number: 12:30',
    'Office of Legal Affairs',
    'Location: Room 12',
    'Location: Meeting Room',
    'Office: Working Remotely',
    'City: Required',
    'Oficina de Ventas',
    'Oficina de Recursos Humanos',
    'B12 345',
    '3º, 14ª',
  ];
  const known = ['QX/842', 'AB_471'].map((value) => ({ kind: 'id' as const, value }));
  expect(blind(texts, { seed: '42', replaceWith: 'placeholder', known }).texts).toEqual(texts);
});

it.each([true, false])('C2: the reference in an attachment gets the same replacement with known=%s', (listed) => {
  const value = '2026/54321';
  const text = `Factura: ${value}\nFactura de venta_${value}.pdf`;
  const known = listed ? [{ kind: 'id' as const, value }] : [];
  const result = blind([text], { known, seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(['Factura: [REDACTED_ID_1]\nFactura de venta_[REDACTED_ID_1].pdf']);
  expect(result.leaks.ok).toBe(true);
  expect(unblind(result.texts[0]!, result.mapping).text).toBe(text);
});

it('C2: repeats labelled codes across texts without swallowing adjacent labels', () => {
  const result = blind(['Ref: VX_784 CVV2: 482', 'file_VX_784_copy.pdf (482%)'], { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(['Ref: [REDACTED_ID_1] CVV2: [REDACTED_ID_2]', 'file_[REDACTED_ID_1]_copy.pdf (482%)']);
});

it('C21: only the matching mailbox shares a person fake, in either turn order', () => {
  const greeting = 'Hello Orvane,';
  const unrelated = 'quillbox@larkholt.example';
  const shared = 'orvane@larkholt.example';
  const together = blind([greeting, unrelated, shared], { seed: '278' });
  const first = blind([unrelated], { seed: '278' });
  const later = blind([greeting, unrelated, shared], { mapping: first.mapping });
  for (const { texts, mapping } of [together, later]) {
    const local = texts[1]!.split('@')[0]!;
    const speaker = local[0]!.toUpperCase() + local.slice(1) + ' says';
    expect(unblind(speaker, mapping).text).toBe(speaker);
    const person = texts[0]!.slice('Hello '.length, -1);
    expect(texts[2]!.split('@')[0]).toBe(person.toLowerCase());
    expect(unblind(person + ' says', mapping).text).toBe('Orvane says');
    expect(texts.map((text) => unblind(text, mapping).text)).toEqual([greeting, unrelated, shared]);
  }
});

it.each(['2027-03-19/927', '2027-03-19-927', 'VX_784', '2027/59173'])('C2: keeps the suffix of a file separate from %s', (value) => {
  const texts = [`Ref: ${value}_copy.png`, `file_${value}.json`, `(${value})`];
  for (const known of [[], [{ kind: 'id' as const, value }]]) {
    const result = blind(texts, { seed: '42', replaceWith: 'placeholder', known });
    expect(result.texts).toEqual(texts.map((t) => t.replace(value, '[REDACTED_ID_1]')));
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it('C2: protects both recipients and adjacent codes without spreading short numbers', () => {
  const note = 'Página 482 de 900. Versión 1.482.0. Peso 482,500 kg. 100%';
  const texts = ['Issued to Aveline Dovewick and Iria Solvardo.', 'CVV2: 482 CVC2: 100', note];
  expect(blind(texts, { seed: '42', replaceWith: 'placeholder' }).texts).toEqual([
    'Issued to [REDACTED_PERSON_1] and [REDACTED_PERSON_2].', 'CVV2: [REDACTED_ID_1] CVC2: [REDACTED_ID_2]', note,
  ]);
});

it('C2: a location between an event and a date needs both cues', () => {
  const texts = ['Meeting in Nublaria on 2028-07-14.', 'Taller en Altocielo el 2028-07-14.', 'In Progress on 2028-07-14.', 'Meeting in Progress.'];
  expect(blind(texts, { seed: '42', replaceWith: 'placeholder' }).texts).toEqual([
    'Meeting in [REDACTED_PLACE_1] on [REDACTED_DATE_1].', 'Taller en [REDACTED_PLACE_2] el [REDACTED_DATE_1].',
    'In Progress on [REDACTED_DATE_1].', 'Meeting in Progress.',
  ]);
});

it('C2: keeps the street type, door label and a valid expiry month in fakes', () => {
  const texts = ['Gran Vía de la Niebla 14, 3º, puerta 19 Valdoria', 'CVV: 482, expires 04/29'];
  const result = blind(texts, { seed: '42' });
  expect(result.texts[0]).toMatch(/^Gran Vía .*puerta /);
  expect(result.texts[0]).not.toMatch(/Niebla|Valdoria/);
  expect(result.texts[1]).toMatch(/^CVV: \d{3}, expires (?:0[1-9]|1[0-2])\/\d{2}$/);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it('C21: a matching mailbox can still share its word when the greeting arrives later', () => {
  const address = 'orvane@larkholt.example';
  const first = blind([address], { seed: '278' });
  const result = blind(['Hello Orvane,', address], { mapping: first.mapping });
  expect(result.texts[0]!.slice(6, -1).toLowerCase()).toBe(first.texts[0]!.split('@')[0]);
  expect(result.texts[1]).toBe(first.texts[0]);
});

it('C21: a mailbox in a link cannot name an unrelated person on the next turn', () => {
  for (const at of ['@', '%40']) {
    const first = blind([`https://app.larkholt.example/invite?email=quillbox${at}larkholt.example`], { seed: '278' });
    const result = blind(['Hello Orvane,'], { mapping: first.mapping });
    expect(first.texts[0]).not.toContain(result.texts[0]!.slice(6, -1).toLowerCase());
  }
});

it('C21: an unrelated mailbox cannot draw the unaccented spelling of a person fake', () => {
  const result = blind(['Hola María Valdivia, gracias por tu correo.', 'quillbox@casa-verde.example'], { seed: '142' });
  const local = result.texts[1]!.split('@')[0]!;
  expect(result.texts[0]!.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()).not.toContain(local);
});

it('C21: a carried card code does not split a version or a percentage', () => {
  const first = blind(['CVV: 482'], { seed: '42', replaceWith: 'placeholder' });
  const result = blind(['Version 1.482.0, 482%.'], { mapping: first.mapping });
  expect(result.texts).toEqual(['Version 1.482.0, 482%.']);
  expect(result.leaks.ok).toBe(true);
  expect(blind(['Repeat 482.'], { mapping: first.mapping }).texts).toEqual(['Repeat [REDACTED_ID_1].']);
});

it.each(['VX_784', '2027-03-19/927', '2027/1234', '413 875'])('C2: digits near a repeated reference do not hide %s', (value) => {
  const texts = [`Ref: ${value}`, `Use ${value} 2 times`, `${value}-2.pdf`];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(texts.map((t) => t.replace(value, '[REDACTED_ID_1]')));
  expect(result.leaks.ok).toBe(true);
});

it('C2: repeated towns keep one identity and location cues respect earlier recipients', () => {
  const texts = [
    'Ciudad: Valdoria', 'Nos vemos en Valdoria el lunes.',
    'Issued to Aveline and Dovan Wick.', 'Request from Dovan Wick on 2028-07-14.', 'Ships to Dovan Wick.',
  ];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual([
    'Ciudad: [REDACTED_PLACE_1]', 'Nos vemos en [REDACTED_PLACE_1] el lunes.',
    'Issued to [REDACTED_PERSON_1] and [REDACTED_PERSON_2].', 'Request from [REDACTED_PERSON_2] on [REDACTED_DATE_1].', 'Ships to [REDACTED_PERSON_2].',
  ]);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it('C2: a calendar word, browser or meeting format beside a date is not a town', () => {
  const texts = ['Workshop in March', 'Login from Chrome', 'Conference In Person'].map((s) => s + ' on 2028-07-14.');
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(texts.map((t) => t.replace('2028-07-14', '[REDACTED_DATE_1]')));
  expect(result.leaks.ok).toBe(true);
});

it('C2: dotted ordinal markers survive in the fake address', () => {
  const result = blind(['Avenida del Mirador 17, 6.º, 14.ª Albaria'], { seed: '42' });
  expect(result.texts[0]).toMatch(/\d\.º, \d{2}\.ª /);
});
