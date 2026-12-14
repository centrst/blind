import { expect, it } from 'vitest';
import { blind, unblind } from '../src/index.js';

// Mark both edges. A surviving floor or door fails even when the street disappeared.
const documents = [
  'emitida a |Marina Beltran Duarte|.',
  'con domicilio en |Gran Via Pintores de Ejemplo, 8 B12 345, 08000 Brumavela|',
  'Re: Contrato |Gran Via Pintores de Ejemplo 8, 3º, 14ª Brumavela|',
  'el numero de confrimacion es: |482|',
  'el número de confirmación es: |482|',
  'CVV: |482|',
  'Ref: CVV2 |482|',
  'Confirmation code: |413 875|',
  'Confirmación: |7734 2291|',
  'Confirmation code: |8532  4421|.',
  'Confirmación: |478 913| 100%',
  'Confirmation code: |413 875|/2027',
  'Confirmation code: |413 875|-02',
  'Confirmation code: |482 917 553|/2027',
  'Confirmation code: |7734 2291| 100 % complete',
  'Confirmación: |478 913| 100,5%',
  'Stock: |2027/591734|.pdf',
  'Stock: |2027/59173|.pdf',
  'Stock: |2027/591734|',
  '|77 Rowanvale Road, Valdoria, 78145-9837|',
  'Dirección: |Gran Vía 14, esc. 2|',
  'Dirección: |Gran Vía 14, Urb. Pinos 3|',
  'Dirección: |Gran Vía 14, Edif. Sol 2|',
  'Dirección: |Gran Vía 14, esc. B, local 3|',
  'Dirección: |Gran Vía 14, local 3, C.P. 28471|',
  'Dirección: |Gran Vía 14, local 3, 28471 Valdoria|',
  'Dirección: |Gran Vía 14, local 3, Valdoria CP:28471|',
  'Dirección: |Carrer de les Brumes 12, Of. 12, 28471|',
  'Ref: |413 875|.12,5%',
  '|Gran Vía 14, puerta B, Valdoria CP:28471|',
  '|Calle Brumalta 5, Barrio Alto, 28471 Valdoria|',
  '|Calle Brumalta 5, 3º B, Nublaria, 28471 Valdoria|',
  'Dirección: |Gran Vía de la Niebla 14, local 3, 28471|',
  'Confirmation code: |482.917|',
  'Confirmation code: |482.9174|',
  'Confirmation code: |482.917|.pdf',
  'Confirmation code: |482 917 553|',
  'Expedidas a: |Livia Ambrales|.',
  'Emitida a nombre de |Iria de Valdoro|.',
  'Emitida a favor de |Mirella Umbrales|.',
  'Código de verificación: |572|',
  'Confirmation number: |AB12CD|',
  'Código de confirmación: |X7K9|',
  'Expiry date: |04/29|',
  'Expiration date: |04/29|',
  'Card no. 4832, expires |04/29|.',
  'Card ending 4242. Expires |04/29|.',
  'Tarjeta: ****4242\nCaduca: |04/29|',
  'Historia clínica NHC:|4512|',
  'Ref: |4 5 1 2|',
  'Ref: |4512 9981|: paid',
  'Ref: |AB12 3456|: paid',
  'Ref: |QZ-17 842|: paid',
  'Order |4512| 12:30',
  'Order:|4512|:12:30 PM',
  'Order:|4512|:30%',
  'Order:|4512|:2 copies',
  'Ref: |AC.log.842|',
  'Ref: |AC.log-842|',
  'Referencia: |EXP+2026·99102#4|',
  'Order:|4512|:125 copies',
  'Issued to |Nara Solene Brumalta Valdoria Quillon|.',
  '|Gran Vía 14, piso 3, puerta 19, CP 28471 Valdoria|',
  '|Gran Vía 14, puerta 2B, CP 28471 Valdoria|',
  '|Gran Vía 14, puerta 2-B, c.p. 28471 Valdoria|',
  '|Gran Vía 14, puerta B, cp 28471|',
  '|Gran Vía 14, piso 3, puerta 19, cp 28471|',
  'Ref: |AB7 X0| 30%',
  'Ref: |ab7 x0| 30%',
  'Mrs |Aud Valestren| called.',
  'Sra. |Nara Cad| firmó.',
  'Dr. |Nara Ars| signed.',
  'Issued to |Nara Cad|.',
  '|77 Rowanvale Road, Case Hollow, OR 97399|',
  '|77 Rowanvale Road, Cop Hollow, OR 97399|',
  'Ref: |A3-B4| 10:30',
  'Order #|A3-B4| 50%',
  'Dirección: |Gran Vía 14, Apt 3|',
  'Dirección: |Gran Vía 14, Suite 300|',
  'We met at |4417 Larkspur Hollow Rd| of a friend',
  'Ref: |Ab7 x0| 12,5%',
  'Ref: |413 875| 30 %',
  '|Gran Vía 14, puerta 2B, CP:28471 Valdoria|',
  '|Gran Vía 14, puerta B, cp:28471|',
  'Ref: |AB7 X0|',
  'Ref: |413 875| 12.5%',
  'Ref: |AB7 X0| 30.5%',
  '|Gran Vía 14, piso 3, puerta 19, cp 28471 Valdoria|',
  '|Gran Vía 14, piso 3, puerta 19, c.p. 28471 Valdoria|',
  'Policy number: |4512 7781 9921| copies',
  'Ref: |4512 3456| 2 copies',
  'Order: |4512| 30%',
  '|Gran Vía 14, puerta 19, 28471 Valdoria|',
  'Member ID: |AB12 3456|',
  'Passport No. |QZ-17 842|',
  'Policy number: |4512 AB12 9981|',
  'Policy number: |A123 4567 89|',
  'Póliza nº |77A 4512 9981|',
  'Ref: |2027/59173|_copy-2.pdf',
  '|Gran Vía 14, 3º, puerta 19, Valdoria 28471|',
  '|Gran Vía 14, 3º, puerta 19, 28471 Valdoria|',
  'Ref: |AB1234_CD5678|_copy.pdf',
  'Factura_|2027-03-19_927|.pdf',
  '|Calle Brumalta 71, 3º B| Tel.',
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
    'Gran Vía, 2027',
    'ratio 2000/50000',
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
    'Confirmación: 100 %',
    'Confirmación: 100,5%',
    'ratio 1000/20000',
    'obj_123456.name',
    'self.user_ab1234.save()',
    'IMG_20261214.jpg',
    'Location: Remote',
    'Office: Front Desk',
    'Location: Building 4',
    'Oficina de Correos',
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

it('C21: a matching mailbox allows the same person draw at seed 278', () => {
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
  const prose = 'Version 1.482.0, 482%, 482 %, 482\t%, 482\u00a0%, 482\u202f%.';
  const result = blind([prose], { mapping: first.mapping });
  expect(result.texts).toEqual([prose]);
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

it.each(['@', '%40'])('C21: the matching mailbox in a link still owns its fake with %s', (at) => {
  const link = `https://app.larkholt.example/invite?email=orvane${at}larkholt.example`;
  const first = blind([link], { seed: '278' });
  const result = blind(['Hello Orvane,', 'orvane@second.example', link], { mapping: first.mapping });
  const name = result.texts[0]!.slice(6, -1).toLowerCase();
  expect(first.texts[0]).toContain(`=${name}${at}`);
  expect(result.texts[1]!.split('@')[0]).toBe(name);
  expect(result.texts[2]).toBe(first.texts[0]);
  expect(unblind(result.texts[2]!, result.mapping).text).toBe(link);
});

it.each(['2027-03-19/927', 'AB1234_CD5678', '37/891'])('C2: copy counts and filename fragments do not split %s', (value) => {
  const texts = [`Ref: ${value} 2 copies`, `See ${value}.`, `file_${value}_copy.pdf`, `file_${value}-2.pdf`];
  for (const known of [[], [{ kind: 'id' as const, value }]]) {
    const result = blind(texts, { seed: '42', replaceWith: 'placeholder', known });
    expect(result.texts).toEqual(texts.map((t) => t.replace(value, '[REDACTED_ID_1]')));
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it('C2: patient and city labels distinguish the same word when either kind is kept', () => {
  const texts = ['Patient: Valdoria', 'City: Valdoria'];
  const opts = { seed: '42', replaceWith: 'placeholder' as const };
  expect(blind(texts, { ...opts, keep: ['person'] }).texts).toEqual([texts[0], 'City: [REDACTED_PLACE_1]']);
  expect(blind(texts, { ...opts, keep: ['place'] }).texts).toEqual(['Patient: [REDACTED_PERSON_1]', texts[1]]);
});

it('C2: a surname shared with a labelled town does not expose the rest of the town', () => {
  const texts = ['Patient: Nara Valdoria', 'Office: Valdoria Heights', 'Visit Valdoria Heights.'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(['Patient: [REDACTED_PERSON_1]', 'Office: [REDACTED_PLACE_1]', 'Visit [REDACTED_PLACE_1].']);
  expect(result.leaks.ok).toBe(true);
});

it('C2: a second field written without a space after the colon does not expose its neighbour', () => {
  const texts = ['Order: 4512 Tel:781234567', 'Order: 4512 Date:2027-03-19', 'Ref: VX_784 CVV:482', 'file_VX_784.pdf'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual([
    'Order: [REDACTED_ID_1] Tel:[REDACTED_PHONE_1]', 'Order: [REDACTED_ID_1] Date:[REDACTED_DATE_1]',
    'Ref: [REDACTED_ID_2] CVV:[REDACTED_ID_3]', 'file_[REDACTED_ID_2].pdf',
  ]);
  expect(result.leaks.ok).toBe(true);
});

it('C21: carried short numbers match exact fields, including in delimited rows', () => {
  const first = blind(['CVV: 482', 'Expiry date: 04/29', 'Ref: 4512'], { seed: '42', replaceWith: 'placeholder' });
  const prose = ['Build 4.8.2, 48.2 kg, score 4-8-2.', 'See lines 04-29. Ratio 04.29. Code 0429.', 'Payment due 48/2.'];
  const texts = [...prose, 'x,4512,7', 'el 4512/2026', 'row,482,04/29'];
  const result = blind(texts, { mapping: first.mapping });
  expect(result.texts).toEqual([...prose, 'x,[REDACTED_ID_3],7', 'el [REDACTED_ID_3]/2026', 'row,[REDACTED_ID_1],[REDACTED_ID_2]']);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it('C2: a town is found again as a capitalised word, leaving other words alone', () => {
  const sentence = 'From the clearing, past the clearings.';
  const result = blind(['Office: Clearing', sentence, 'Visit Clearing.'], { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(['Office: [REDACTED_PLACE_1]', sentence, 'Visit [REDACTED_PLACE_1].']);
  expect(result.leaks.ok).toBe(true);
});

it('C2: a neighbouring field, date or price cannot displace the order number', () => {
  const texts = ['Order:4512:Date:2027-03-19', 'Order:4512:CVV:482', 'Order 4512 19 March 2027', 'Invoice 4512 50 EUR'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual([
    'Order:[REDACTED_ID_1]:Date:[REDACTED_DATE_1]', 'Order:[REDACTED_ID_1]:CVV:[REDACTED_ID_2]',
    'Order [REDACTED_ID_1] [REDACTED_DATE_2]', 'Invoice [REDACTED_ID_1] [REDACTED_AMOUNT_1] EUR',
  ]);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it('C21: a slash reference before another number is still a reference', () => {
  const first = blind(['Ref: 37/891'], { seed: '42', replaceWith: 'placeholder' });
  const result = blind(['batch 37/891/2027'], { mapping: first.mapping });
  expect(result.texts).toEqual(['batch [REDACTED_ID_1]/2027']);
  expect(result.leaks.ok).toBe(true);
});

it('C21: a saved town still needs a capital, a listed place does not', () => {
  const first = blind(['Office: Clearing'], { seed: '42', replaceWith: 'placeholder' });
  const text = 'From the clearing, past the clearings. Visit Clearing.';
  const result = blind([text], { mapping: JSON.parse(JSON.stringify(first.mapping)) });
  expect(result.texts).toEqual(['From the clearing, past the clearings. Visit [REDACTED_PLACE_1].']);
  expect(result.leaks.ok).toBe(true);
  expect(unblind(result.texts[0]!, result.mapping).text).toBe(text);
  const known = blind(['Clearing'], { seed: '42', replaceWith: 'placeholder', known: [{ kind: 'place', value: 'Clearing' }] });
  expect(blind(['the clearing'], { mapping: known.mapping }).texts).toEqual(['the [REDACTED_PLACE_2]']);
});

it('C21: carried codes with the same digits keep both literal leak rules in either order', () => {
  const fields = ['Ref: 0429', 'Expiry date: 04/29'];
  for (const texts of [fields, [...fields].reverse()]) {
    const first = blind(texts, { seed: '42' });
    const links = ['See https://public.example/path/04/29', 'See https://public.example/path/0429'];
    const result = blind(links, { mapping: first.mapping, allowDomains: ['public.example'] });
    expect(result.leaks.hits).toEqual([{ kind: 'id', textIndex: 0, offset: 32 }, { kind: 'id', textIndex: 1, offset: 32 }]);
  }
});

it('C2: phone-shaped digits inside a labelled reference cannot take the next date', () => {
  const texts = ['Order:4512:19/03/2027', 'Ref: VT_849 8749 24 March 2028'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(['Order:[REDACTED_ID_1]:[REDACTED_DATE_1]', 'Ref: [REDACTED_ID_2] [REDACTED_DATE_2]']);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each(['EX.2027-03-19/927', '2028/781459837', '781459837/92'])('C2: a phone or date inside %s cannot split the reference', (value) => {
  const texts = [`Ref: ${value}`, `file_${value}_copy.pdf`];
  for (const known of [[], [{ kind: 'id' as const, value }]]) {
    const result = blind(texts, { known, seed: '42', replaceWith: 'placeholder' });
    expect(result.texts).toEqual(['Ref: [REDACTED_ID_1]', 'file_[REDACTED_ID_1]_copy.pdf']);
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it.each(['Clearing', 'Ｃｌｅａｒｉｎｇ'])('C21: listing an inferred place as %s extends the saved match to lower case', (value) => {
  const first = blind(['Office: Clearing'], { seed: '42' });
  const next = blind(['Clearing'], { mapping: first.mapping, known: [{ kind: 'place', value }] });
  const result = blind(['clearing.'], { mapping: next.mapping });
  expect(result.texts[0]).toBe(next.texts[0]!.toLowerCase() + '.');
  expect(result.leaks.ok).toBe(true);
});

it('C21: a punctuation variant cannot hide an overlapping carried expiry', () => {
  const first = blind(['Ref: 1212', 'Expiry date: 12/12'], { seed: '42' });
  const result = blind(['https://public.example/path/12-12/12'], { mapping: first.mapping, allowDomains: ['public.example'] });
  expect(result.leaks.hits).toEqual([{ kind: 'id', textIndex: 0, offset: 31 }]);
});

it('C21: a generated placeholder number is not a copy of a carried code', () => {
  const texts = ['Order: 101', ...Array.from({ length: 100 }, (_, i) => 'Ref: QX' + (33200 + i))];
  const first = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  const result = blind([texts.at(-1)!], { mapping: first.mapping });
  expect(result.texts).toEqual(['Ref: [REDACTED_ID_101]']);
  expect(result.leaks.ok).toBe(true);
});

it.each(['.', '-', '/'])('C2: %s before an explicit label separates two IDs while internal periods stay in the ID', (gap) => {
  const texts = ['Ref:4512' + gap + 'Order:9981', 'Ref:4512', 'Order:9981', 'Ref: AC.log.842', 'Ref: AC.CVV.842'];
  const r = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(r.texts).toEqual([
    'Ref:[REDACTED_ID_1]' + gap + 'Order:[REDACTED_ID_2]', 'Ref:[REDACTED_ID_1]', 'Order:[REDACTED_ID_2]',
    'Ref: [REDACTED_ID_3]', 'Ref: [REDACTED_ID_4]',
  ]);
  expect(r.texts.map((t) => unblind(t, r.mapping).text)).toEqual(texts);
  expect(r.leaks.ok).toBe(true);
});

it('C21: a neighbouring dotted or multi-word label must not become part of a carried id', () => {
  const texts = ['Order:4512:Ref.:9981', 'Order:4512:Member ID:9981', 'Order:4512:CVV2 482', 'Order:4512:Tel.:781234567'];
  const first = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(first.texts).toEqual([
    'Order:[REDACTED_ID_1]:Ref.:[REDACTED_ID_2]', 'Order:[REDACTED_ID_1]:Member ID:[REDACTED_ID_2]',
    'Order:[REDACTED_ID_1]:CVV2 [REDACTED_ID_3]', 'Order:[REDACTED_ID_1]:Tel.:[REDACTED_PHONE_1]',
  ]);
  expect(blind(['See 4512.'], { mapping: first.mapping }).texts).toEqual(['See [REDACTED_ID_1].']);
});

it('C21: a carried or listed surname cannot displace a longer labelled town', () => {
  const first = blind(['Patient: Nara Valdoria'], { seed: '42', replaceWith: 'placeholder' });
  const texts = ['Office: Valdoria Heights', 'Visit Valdoria Heights.'];
  for (const options of [{ mapping: first.mapping }, { seed: '42', replaceWith: 'placeholder' as const, known: [{ kind: 'person' as const, value: 'Nara Valdoria' }] }]) {
    const result = blind(texts, options);
    expect(result.texts).toEqual(['Office: [REDACTED_PLACE_1]', 'Visit [REDACTED_PLACE_1].']);
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it('C2: a phone with an international prefix wins over its local number and a reference label', () => {
  const phone = '0034 781 459 837';
  const result = blind(['Ref: ' + phone], { seed: '42' });
  expect(result.texts[0]).toMatch(/^Ref: 0034 /);
  expect(result.mapping.pairs).toContainEqual({ kind: 'phone', real: phone, fake: result.texts[0]!.slice(5) });
  expect(result.leaks.ok).toBe(true);
});

it('C2: a repeated or listed id cannot expose the rest of a longer reference', () => {
  const texts = ['Ref: AB1234', 'Use AB1234/ZQ98765.', 'file_AB1234/ZQ98765.pdf', 'file_AB1234-2.pdf', 'file-AB1234-final.pdf', 'Use AB1234/X.'];
  for (const known of [[], [{ kind: 'id' as const, value: 'AB1234' }]]) {
    const result = blind(texts, { seed: '42', replaceWith: 'placeholder', known });
    expect(result.texts).toEqual([
      'Ref: [REDACTED_ID_1]', 'Use [REDACTED_ID_2].', 'file_[REDACTED_ID_2].pdf',
      'file_[REDACTED_ID_1]-2.pdf', 'file-[REDACTED_ID_1]-final.pdf', 'Use [REDACTED_ID_3].',
    ]);
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it('C2: a full stop separates a phone and the following date even after a label', () => {
  const texts = ['Order: 781459837.19 March 2027'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder', dateOrder: 'dmy' });
  expect(result.texts).toEqual(['Order: [REDACTED_PHONE_1].[REDACTED_DATE_1]']);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it('C21: a carried town cannot displace a newly identified person or company', () => {
  const first = blind(['Office: Valdoria'], { seed: '42', replaceWith: 'placeholder' });
  const texts = ['Patient: Nara Valdoria', 'Sra. Nara Valdoria', 'Issued to Nara Valdoria.', 'Valdoria Asesores S.L.', 'Office: Valdoria'];
  const result = blind(texts, { mapping: first.mapping });
  expect(result.texts).toEqual([
    'Patient: [REDACTED_PERSON_1]', 'Sra. [REDACTED_PERSON_1]', 'Issued to [REDACTED_PERSON_1].',
    '[REDACTED_ORG_1]', 'Office: [REDACTED_PLACE_1]',
  ]);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each([
  ['77 Palefinch Road, Brookhaven, OR 97399 2027-03-19', '[REDACTED_PLACE_1] [REDACTED_DATE_1]'],
  ['Calle Brumalta 11, 3º, puerta 19 950 EUR', '[REDACTED_PLACE_1], puerta [REDACTED_AMOUNT_1] EUR'],
  ['Calle Brumalta 11, 28471 Valdoria, Presupuesto 12500 EUR', '[REDACTED_PLACE_1], Presupuesto [REDACTED_AMOUNT_1] EUR'],
  ['77 Palefinch Road, Brookhaven, OR 97399, Total 12500 USD', '[REDACTED_PLACE_1], Total [REDACTED_AMOUNT_1] USD'],
  ['Calle Brumalta 11, Presupuesto 12500 EUR', '[REDACTED_PLACE_1], Presupuesto [REDACTED_AMOUNT_1] EUR'],
  ['Calle Brumalta 11, piso 3 950 EUR', '[REDACTED_PLACE_1], piso [REDACTED_AMOUNT_1] EUR'],
  ['Calle Brumalta 11 B2 12/03/2027', '[REDACTED_PLACE_1] [REDACTED_DATE_1]'],
  ['Calle Brumalta 11 A2 781 459 837', '[REDACTED_PLACE_1] [REDACTED_PHONE_1]'],
  ['Calle Brumalta 11, 3º, Pedido 28471', '[REDACTED_PLACE_1], Pedido [REDACTED_ID_1]'],
  ['77 Palefinch Road Apt 3 950 USD', '[REDACTED_PLACE_1] Apt [REDACTED_AMOUNT_1] USD'],
])('C2: another field cannot displace the street in %s', (text, expected) => {
  const result = blind([text], { seed: '42', replaceWith: 'placeholder', dateOrder: 'dmy' });
  expect(result.texts).toEqual([expected]);
  expect(result.leaks.ok).toBe(true);
  expect(unblind(result.texts[0]!, result.mapping).text).toBe(text);
});

it.each([
  ['DNI: 12345678Z', ' 2027-03-19'],
  ['DNI: 12345678Z', '.2027-03-19'],
  ['DNI: 12345678Z', '.19/03/2027'],
  ['NIF: 12345678Z', '-2026'],
  ['NIF: 12345678Z', '/2026'],
  ['Ref: 192.0.2.1', ':8080'],
  ['Ref: 192.0.2.1', '/24'],
  ['Ref: 781459837', '.2027-03-19'],
  ['DNI:12345678Z', ':2027-03-19'],
  ['Ref: 192.0.2.1', ' 2027-03-19'],
  ['Ref: 781 459 837', ' 50 EUR'],
  ['Order: 2027-03-19', ' 50 EUR'],
])('C2: %s keeps its typed fake beside %s', (field, next) => {
  const texts = [field + next, field];
  const result = blind(texts, { seed: '42' });
  const alone = blind([field], { seed: '42' }).texts[0]!;
  expect(alone).not.toBe(field);
  expect(result.texts[0]!.startsWith(alone)).toBe(true);
  expect(result.texts[1]).toBe(alone);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it('C2: a filename extension inside a reference does not break its copies', () => {
  const texts = ['Ref: AC.log-842', 'file_AC.log-842_copy.pdf'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(['Ref: [REDACTED_ID_1]', 'file_[REDACTED_ID_1]_copy.pdf']);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each([['EMITIDA A', 'Y'], ['ISSUED TO', 'AND']])('C2: %s keeps two capitalised recipients distinct', (label, join) => {
  const texts = [`${label} MELINA VELORIA ${join} MARIA LOBERA.`];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual([`${label} [REDACTED_PERSON_1] ${join} [REDACTED_PERSON_2].`]);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each(['192.0.2.1:8080', '192.0.2.1/24', '4512'])('C2: keeping %s leaves the adjacent date protected', (value) => {
  const field = 'Ref: ' + value;
  const texts = [field + '.2027-03-19', field, '2027-03-19'];
  for (const keep of [[], ['id' as const]]) {
    const result = blind(texts, { seed: '42', keep });
    expect(result.texts[2]).not.toBe(texts[2]);
    expect(result.texts[0]).toBe(result.texts[1] + '.' + result.texts[2]);
    if (keep.length) expect(result.texts[1]).toBe(field);
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it.each([
  'Ref: 192.0.2.1:8080.2027-03-19T13:00', 'Ref: 192.0.2.1/24.2027-03-19T13:00:00Z',
  'Ref: 12345678Z/2027-03-19', 'Invoice 4512/2027-03-19 due',
  'Ref: EX.2027-03-19/927', 'Factura_2027-03-19-927.pdf',
])('C2: keeping ids cannot suppress a date in %s', (text) => {
  for (const replaceWith of ['fake', 'placeholder', 'random'] as const) {
    const result = blind([text, '2027-03-19'], { seed: '42', replaceWith, keep: ['id'] });
    expect(result.texts[1]).not.toBe('2027-03-19');
    expect(result.texts[0]).toBe(text.replace('2027-03-19', result.texts[1]!));
    expect(result.leaks.ok).toBe(true);
    expect(unblind(result.texts[0]!, result.mapping).text).toBe(text);
  }
});

it('C2: lists keep every recipient separate from conjunctions and following labels', () => {
  const texts = ['Issued to Nara Valdoria, Dovan Wick and Iona Ravel.', 'Emitida a Nara Valdoria y a Iona Ravel, CVV: 482'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual([
    'Issued to [REDACTED_PERSON_1], [REDACTED_PERSON_2] and [REDACTED_PERSON_3].',
    'Emitida a [REDACTED_PERSON_1] y a [REDACTED_PERSON_3], CVV: [REDACTED_ID_1]',
  ]);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each(['192.0.2.1/24', '192.0.2.1:8080', '12345678Z/2026', '12345678Z-2026'])('C2: a listed qualified value %s keeps one typed identity', (value) => {
  const texts = ['Ref: ' + value, value, 'Ref: ' + value + '.2027-03-19', '2027-03-19'];
  for (const replaceWith of ['fake', 'placeholder', 'random'] as const) {
    const result = blind(texts, { seed: '42', replaceWith, known: [{ kind: 'id', value }] });
    const alone = blind([value], { seed: '42', replaceWith }).texts[0]!;
    expect(result.texts[1]).toBe(alone);
    expect(result.texts[0]).toBe('Ref: ' + alone);
    expect(result.texts[2]).toBe('Ref: ' + alone + '.' + result.texts[3]);
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it.each(['Invoice: ', 'NIF: 12345678Z/', 'Ref: 192.0.2.1:8080.'])('C2: %s preserves the time and independent date shift', (prefix) => {
  const texts = [prefix + '2027-03-19T13:00:00Z', '2027-03-19', prefix.trimEnd()];
  for (const keep of [[], ['date' as const], ['id' as const]]) {
    const result = blind(texts, { seed: '42', keep });
    const label = prefix.endsWith(' ') ? prefix : result.texts[2]!;
    expect(result.texts[0]).toBe(label + result.texts[1] + 'T13:00:00Z');
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it.each([
  ...['–', '/', '+', '_', '-'].map((sep) => ['Order: 4512', sep, '120000 EUR'] as const),
  ['Invoice: 2027-03-19', '/', '120000 EUR'],
  ['Ref: QX-842', '–', '781 459 837'],
  ['Ref: QX-842', '/', '781 459 837'],
  ['Ref: QX-842', '·', '12345678Z'],
  ['Ref: 4512', '_', 'ES9297310630357129854623'],
  ['Ref: 4512', '#', 'quill@marrow.example'],
  ['Ref: 4512', '_', 'https://marrow.example/x'],
] as const)('C4: adjacent fields keep their own replacements in %s%s%s', (first, sep, second) => {
  const texts = [first + sep + second, first, second];
  for (const keep of [[], ['amount' as const], ['id' as const], ['date' as const], ['phone' as const]]) {
    const result = blind(texts, { seed: '42', keep });
    expect(result.texts[0]).toBe(result.texts[1] + sep + result.texts[2]);
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it('C2: a repeated town cannot displace a company containing it', () => {
  const texts = ['City: Valdoria', 'Company: Brumalta Valdoria Partners Ltd'];
  for (const keep of [[], ['place' as const]]) {
    const result = blind(texts, { seed: '42', replaceWith: 'placeholder', keep });
    expect(result.texts[1]).toBe('Company: [REDACTED_ORG_1]');
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it('C5: a date between a qualified IP and a price still shifts independently', () => {
  const texts = ['Ref: 192.0.2.1:8080.2027-03-19/120000 EUR', 'Ref: 192.0.2.1:8080', '2027-03-19', '120000 EUR'];
  for (const keep of [[], ['date' as const], ['id' as const], ['amount' as const]]) {
    const result = blind(texts, { seed: '42', keep });
    expect(result.texts[0]).toBe(result.texts[1] + '.' + result.texts[2] + '/' + result.texts[3]);
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it.each(['DNI: 12345678Z', 'Ref: 192.0.2.1:8080', 'Ref: 2027-03-19'])('C2: %s keeps its type before a number and a price', (label) => {
  const texts = [label + ' 4512 120000 EUR', label, '120000 EUR'];
  for (const keep of [[], ['date' as const]]) {
    const result = blind(texts, { seed: '42', keep });
    expect(result.texts[0]!.startsWith(result.texts[1]! + ' ')).toBe(true);
    expect(result.texts[0]!.endsWith(' ' + result.texts[2])).toBe(true);
    expect(result.leaks.ok).toBe(true);
    expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
  }
});

it.each(['120000 EUR', '2028-05-01', '12345678Z'])('C2: a listed reference in a longer token cannot absorb %s', (field) => {
  const value = '2027-03-19/927';
  const texts = ['Use AB-' + value + '/' + field, value, field];
  const result = blind(texts, { seed: '42', known: [{ kind: 'id', value }] });
  expect(result.texts[0]).toBe('Use AB-' + result.texts[1] + '/' + result.texts[2]);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it('C2: a compound reference before an underscore needs no file extension', () => {
  const texts = ['EXP-2026-7670_final', 'Expediente: EXP-2026-7670_v2', 'build_123456_docs'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(['[REDACTED_ID_1]_final', 'Expediente: [REDACTED_ID_1]_v2', texts[2]]);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each(['FAC/2026/00841', 'INV-2026-00845', '2027/00841'])('C2: a phone reading across %s and a DNI cannot expose its serial', (ref) => {
  const texts = ['Ref: ' + ref + ' 12345678Z', 'Ref: ' + ref, '12345678Z'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(['Ref: [REDACTED_ID_1] [REDACTED_ID_2]', 'Ref: [REDACTED_ID_1]', '[REDACTED_ID_2]']);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each(['2027-03-19', '12345678Z', '4111 1111 1111 1111', 'EXP-2026-7670'])('C2: a link found through another address cannot displace %s', (value) => {
  const texts = ['Ref: ' + value + '/365.marrow.example/login', 'quill@marrow.example', 'Ref: ' + value];
  const result = blind(texts, { seed: '42' });
  expect(result.texts[0]!.startsWith(result.texts[2]! + '/')).toBe(true);
  expect(result.texts[0]).not.toContain(value);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it('C2: a trailing identifier remains protected when the preceding token is an IBAN', () => {
  const text = 'Ref: 4512_ES9297310630357129854623-12345678Z';
  const result = blind([text], { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(['Ref: [REDACTED_ID_1]_[REDACTED_IBAN_1]-[REDACTED_ID_2]']);
  expect(result.leaks.ok).toBe(true);
  expect(unblind(result.texts[0]!, result.mapping).text).toBe(text);
});

it('C2: a price cannot merge two adjacent listed IDs', () => {
  const texts = ['Ref: 4512.12345678Z 120000 EUR', '4512', '12345678Z', '120000 EUR'];
  const known = ['4512', '12345678Z'].map((value) => ({ kind: 'id' as const, value }));
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder', known });
  expect(result.texts[0]).toBe('Ref: ' + result.texts[1] + '.' + result.texts[2] + ' ' + result.texts[3]);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it('C2: filename tags keep the same reference as the original document', () => {
  const tags = ['', '_v2', '_final', '_rev2', '_v12.pdf', '_v10', '_copia', '_v2_final'];
  const texts = tags.map((tag) => 'Expediente: EXP-2026-7670' + tag);
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual(tags.map((tag) => 'Expediente: [REDACTED_ID_1]' + tag));
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each([
  ['Dirección: Gran Vía 14, local 3\n28471 Valdoria', 'Dirección: [REDACTED_PLACE_1]\n[REDACTED_PLACE_2]'],
  ['Ref: ab7 x0 2027-03-19', 'Ref: [REDACTED_ID_1] [REDACTED_DATE_1]'],
  ['77 Rowanvale Road\nCase Hollow, OR 97399', '[REDACTED_PLACE_1]\n[REDACTED_PLACE_2]'],
  ['77 Rowanvale Road\nCop Hollow, OR 97399', '[REDACTED_PLACE_1]\n[REDACTED_PLACE_2]'],
  ['Calle Brumalta 14\nEsc. B\n28471 Valdoria', '[REDACTED_PLACE_1]\n[REDACTED_PLACE_2]\n[REDACTED_PLACE_3]'],
  ['Sra. Nara Valdoria Gran Vía nº 14', 'Sra. [REDACTED_PERSON_1] [REDACTED_PLACE_1]'],
  ['Issued to Nara Valdoria Gran Via no. 14', 'Issued to [REDACTED_PERSON_1] [REDACTED_PLACE_1]'],
  ['Issued to Nara Cad Gran Vía de la Niebla 14, 3º B, CP 28471 Valdoria', 'Issued to [REDACTED_PERSON_1] [REDACTED_PLACE_1]'],
  ['Sra. Nara Valdoria Gran Via Pintores de Ejemplo, 8', 'Sra. [REDACTED_PERSON_1] [REDACTED_PLACE_1]'],
  ['Ship to: 77 Rowanvale Road\nCase Hollow, OR 97399, Your Order 88412', 'Ship to: [REDACTED_PLACE_1]\n[REDACTED_PLACE_2], Your Order [REDACTED_ID_1]'],
  ['77 Rowanvale Road\nCase Hollow, OR 97399, Ref AB-1234', '[REDACTED_PLACE_1]\n[REDACTED_PLACE_2], Ref [REDACTED_ID_1]'],
  ['Sra. Nara Valdoria Gran Vía 14, 28471 Brumavela', 'Sra. [REDACTED_PERSON_1] [REDACTED_PLACE_1]'],
  ['Issued to Nara Valdoria Gran Vía 14, 28471 Brumavela', 'Issued to [REDACTED_PERSON_1] [REDACTED_PLACE_1]'],
  ['Calle Brumalta 12, esc. B Larkholt Freight Ltd', '[REDACTED_PLACE_1] [REDACTED_ORG_1]'],
  ['Ref: ab7 x0 50 EUR', 'Ref: [REDACTED_ID_1] [REDACTED_AMOUNT_1] EUR'],
  ['Dirección: Gran Vía 14, sin timbre.\n28471 Valdoria', 'Dirección: [REDACTED_PLACE_1], sin timbre.\n[REDACTED_PLACE_2]'],
  ['Dirección: Gran Vía 14, esc. 2\n28471 Valdoria', 'Dirección: [REDACTED_PLACE_1]\n[REDACTED_PLACE_2]'],
  ['Dirección: Gran Vía 14, local 3. Teléfono 781 452 896', 'Dirección: [REDACTED_PLACE_1]. Teléfono [REDACTED_PHONE_1]'],
  ['14/03/2027/591734', '[REDACTED_DATE_1]/[REDACTED_ID_1]'],
  ['$2027/591734', '$[REDACTED_AMOUNT_1]/[REDACTED_ID_1]'],
  ['Phone 781 45 2027/591734', 'Phone [REDACTED_PHONE_1]/[REDACTED_ID_1]'],
  ['Calle Brumalta 2027/591734', '[REDACTED_PLACE_1]/[REDACTED_ID_1]'],
  ['Dirección: Gran Vía 14, Pol. Ind. Norte 7\n28471 Valdoria', 'Dirección: [REDACTED_PLACE_1]\n[REDACTED_PLACE_2]'],
  ['Dirección: Gran Vía 14, esc. B\n28471 Valdoria', 'Dirección: [REDACTED_PLACE_1]\n[REDACTED_PLACE_2]'],
  ['Dirección: Gran Vía 14, local 3, Ref: AB-1234', 'Dirección: [REDACTED_PLACE_1], Ref: [REDACTED_ID_1]'],
  ['Ref: AB12 3456.30%', 'Ref: [REDACTED_ID_1].30%'],
  ['Ref: 00841 2027-03-19/927', 'Ref: [REDACTED_ID_1] [REDACTED_ID_2]'],
  ['Ref: ES9297310630357129854623-12345678Z', 'Ref: [REDACTED_IBAN_1]-[REDACTED_ID_1]'],
])('C2: separate document values stay protected in %s', (text, expected) => {
  const result = blind([text], { seed: '42', replaceWith: 'placeholder' });
  expect(result.texts).toEqual([expected]);
  expect(result.leaks.ok).toBe(true);
  expect(unblind(result.texts[0]!, result.mapping).text).toBe(text);
});

it.each(['Ref AB-1234', 'Order #88412', 'PO 123456', 'case AB1234', 'CVV 381'])('C2: keeping the street still protects %s', (field) => {
  const prefix = 'Ship to: 4417 Larkspur Hollow Rd, ';
  const texts = [prefix + field, field];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder', keep: ['place'] });
  expect(result.texts[1]).toContain('[REDACTED_ID_1]');
  expect(result.texts[0]).toBe(prefix + result.texts[1]);
  expect(result.leaks.ok).toBe(true);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each(['local 3, CP 28471 Valdoria Ref AB-1234', 'local 3, Ref AB-1234', 'esc. 2, Order #88412', 'confirmation code 482910', 'confirmación 719423', 'exp. 123456', 'booking KX4471Z9', 'your Order #88412', '(Ref AB-1234)', '- invoice 4471'])('C2: an address tail leaves %s independent', (field) => {
  const prefix = 'Ship to: 4417 Larkspur Hollow Rd, ';
  const result = blind([prefix + field], { seed: '42', replaceWith: 'placeholder', keep: ['place'] });
  expect(result.texts[0]).toContain('[REDACTED_ID_1]');
  expect(result.leaks.ok).toBe(true);
  expect(unblind(result.texts[0]!, result.mapping).text).toBe(prefix + field);
});

it('C2: a listed reference keeps its identity before a hyphenated version tag', () => {
  const texts = ['Ref: AB-1234', 'See invoice-AB-1234-v2.pdf', 'invoice-AB-1234-rev12.pdf'];
  const result = blind(texts, { seed: '42', replaceWith: 'placeholder', known: [{ kind: 'id', value: 'AB-1234' }] });
  expect(result.texts).toEqual(['Ref: [REDACTED_ID_1]', 'See invoice-[REDACTED_ID_1]-v2.pdf', 'invoice-[REDACTED_ID_1]-rev12.pdf']);
  expect(result.texts.map((t) => unblind(t, result.mapping).text)).toEqual(texts);
});

it.each(['14/03/2027', '14/03/27', '14.03.2027'])('C5: keeping %s still masks a following serial', (date) => {
  const result = blind([`Ref: ${date}/591734`], { seed: '42', replaceWith: 'placeholder', keep: ['date'] });
  expect(result.texts).toEqual([`Ref: ${date}/[REDACTED_ID_1]`]);
  expect(result.leaks.ok).toBe(true);
});

it.each(['Your Order 88412', 'Su Pedido 88412', 'Support Ticket 88412', 'Ref AB-1234', 'Confirmation code 482910', 'exp. 123456'])('C2: address lines stop before %s', (field) => {
  for (const prefix of ['Calle Brumalta 12, ', 'Calle Brumalta 12\n', 'Dirección: Calle Brumalta 14, local 3\n', 'Ship to: Gran Vía 14, note\n']) {
    const texts = [prefix + field, field];
    const r = blind(texts, { seed: '42', keep: ['place'], replaceWith: 'placeholder' });
    expect(r.texts[1]).toContain('[REDACTED_ID_1]');
    expect(r.texts[0]).toBe(prefix + r.texts[1]);
    expect(r.leaks.ok).toBe(true);
    expect(r.texts.map((t) => unblind(t, r.mapping).text)).toEqual(texts);
  }
});

it.each(['Issued to Nara Valdoria', 'Emitida a nombre de Nara Valdoria y Dovan Wick', 'Gran Vía 14, 3º B, 28471 Brumavela'])('C4: the currency following %s stays with its amount', (prefix) => {
  for (const amount of ['EUR 300', 'USD 541', 'MXN 1.250,00']) {
    const texts = [prefix + ' ' + amount, amount];
    const r = blind(texts, { seed: '278' });
    expect(r.texts[0]!.endsWith(' ' + r.texts[1])).toBe(true);
    expect(r.texts[0]).not.toContain('Valdoria');
    expect(r.texts[0]).not.toContain('Brumavela');
    expect(r.leaks.ok).toBe(true);
    expect(r.texts.map((t) => unblind(t, r.mapping).text)).toEqual(texts);
  }
});

it.each(['AB-1234', 'ID 884123', 'Payment 847221'])('C2: a line ending in %s can be an ID after a kept address', (field) => {
  const prefix = 'Dirección: Calle Brumalta 14, local 3\n';
  const r = blind([prefix + field], { seed: '42', keep: ['place'], replaceWith: 'placeholder' });
  expect(r.texts[0]).toContain('[REDACTED_ID_1]');
  expect(r.leaks.ok).toBe(true);
  expect(unblind(r.texts[0]!, r.mapping).text).toBe(prefix + field);
});

it.each(['A3-B4', 'A3_B4', 'A3/B4'])('C2: the short grouped ID %s stays distinct from a filename tag', (id) => {
  const texts = [`Ref: ${id}`, `Ref: ${id}_rev2.pdf`, `Ref: ${id}_final.pdf`];
  const r = blind(texts, { seed: '42', replaceWith: 'placeholder' });
  expect(r.texts).toEqual(['Ref: [REDACTED_ID_1]', 'Ref: [REDACTED_ID_1]_rev2.pdf', 'Ref: [REDACTED_ID_1]_final.pdf']);
  expect(r.leaks.ok).toBe(true);
  expect(r.texts.map((t) => unblind(t, r.mapping).text)).toEqual(texts);
});

it.each(['Issued to Aud Valestren\nTotal: AUD 300', 'Sra. Nara Cad CAD 300'])('C4: an amount restores even when its currency repeats a name in %s', (text) => {
  const r = blind([text], { seed: '278' });
  expect(r.texts[0]).toMatch(/(?:AUD|CAD) \d+$/);
  expect(r.texts[0]).not.toMatch(/Valestren|Nara/);
  expect(unblind(r.texts[0]!, r.mapping).text).toBe(text);
  // A currency spelling the original name still warrants a warning.
  expect(r.leaks.hits.some((hit) => hit.kind === 'person')).toBe(true);
});

it.each([', ', ' (', ' - ', ' – ', ' | ', ' / ', ': ', ' · ', ' [', '\t', '; ', '. '])('C59: a locality before a field separated by %j stays covered', (gap) => {
  const block = 'Ship to: 77 Rowanvale Road\n';
  for (const town of ['case hollow, OR 97399', 'Case Hollow, OR 97399', '28471 Valdoria']) {
    for (const field of ['Your Order 88412', 'Confirmation Code: 824']) {
      const suffix = gap === ' (' ? ')' : gap === ' [' ? ']' : '';
      const texts = [block + town + gap + field + suffix, field];
      const r = blind(texts, { seed: '42', replaceWith: 'placeholder' });
      expect(r.texts[1]).toContain('[REDACTED_ID_1]');
      expect(r.texts[0]).toBe('Ship to: [REDACTED_PLACE_1]\n[REDACTED_PLACE_2]' + gap + r.texts[1] + suffix);
      expect(r.leaks.ok).toBe(true);
      expect(r.texts.map((t) => unblind(t, r.mapping).text)).toEqual(texts);
    }
  }
});

it.each(['CVV is 824', 'CVV2: 824', 'Confirmación es: 824', 'Order 88412', 'Confirmation Code: 824', 'Ref AB-1234', 'Your Order 88412 (2 items)'])('C2: the document field %s stays separate from a recipient or locality', (field) => {
  const block = 'Ship to: 77 Rowanvale Road\nCase Hollow, OR 97399, ';
  const texts = [block + field, 'Issued to Nara Brumalta Valdoria ' + field, field];
  for (const replaceWith of ['placeholder', 'fake', 'random'] as const) {
    const r = blind(texts, { seed: '42', replaceWith });
    expect(r.texts[2]).not.toBe(field);
    expect(r.texts[0]).not.toMatch(/Hollow|97399/);
    expect(r.texts[1]).not.toMatch(/Nara|Brumalta|Valdoria/);
    expect(r.texts[0]!.endsWith(', ' + r.texts[2])).toBe(true);
    expect(r.texts[1]!.endsWith(' ' + r.texts[2])).toBe(true);
    expect(r.leaks.ok).toBe(true);
    expect(r.texts.map((t) => unblind(t, r.mapping).text)).toEqual(texts);
  }
});

it.each(['Gate code 4471', 'PO 11728', 'booking 88412', 'Order 47', 'Ref AB12', 'Tel 123456', 'Unit AB-1234'])('C59: a labelled block protects the locality and trailing %s', (field) => {
  for (const gap of ['\n', ', ']) {
    const t = 'Ship to: 77 Rowanvale Road\nCase Hollow, OR 97399' + gap + field;
    const r = blind([t], { seed: '42', replaceWith: 'placeholder' });
    expect(r.texts[0]).toBe('Ship to: [REDACTED_PLACE_1]\n[REDACTED_PLACE_2]' + gap + field.slice(0, field.lastIndexOf(' ') + 1) + '[REDACTED_ID_1]');
    expect(r.leaks.ok).toBe(true);
    expect(unblind(r.texts[0]!, r.mapping).text).toBe(t);
  }
});

it.each([
  ['PO 11728, Case Hollow, OR 97399', 'PO [REDACTED_ID_1], [REDACTED_PLACE_2]'],
  ['Case Hollow, Order 88412, OR 97399', '[REDACTED_PLACE_2], Order [REDACTED_ID_1], [REDACTED_PLACE_3]'],
  ['Case Hollow, OR, Order 88412, 97399', '[REDACTED_PLACE_2], Order [REDACTED_ID_1], [REDACTED_PLACE_3]'],
  ['Confirmación es: 824 case hollow, OR 97399', 'Confirmación es: [REDACTED_ID_1] [REDACTED_PLACE_2]'],
  ['Case Hollow, OR 97399 (PO 11728)', '[REDACTED_PLACE_2] (PO [REDACTED_ID_1])'],
  ['Case Hollow, OR 97399, CVV2: 824, Order #88412, qty 2, Gate code 4471!', '[REDACTED_PLACE_2], CVV2: [REDACTED_ID_1], Order #[REDACTED_ID_2], qty 2, Gate code [REDACTED_ID_3]!'],
])('C59: protect each field and the surrounding locality in %s', (line, expected) => {
  const text = 'Ship to: 77 Rowanvale Road\n' + line;
  const r = blind([text], { seed: '42', replaceWith: 'placeholder' });
  expect(r.texts[0]).toBe('Ship to: [REDACTED_PLACE_1]\n' + expected);
  expect(r.leaks.ok).toBe(true);
  expect(unblind(r.texts[0]!, r.mapping).text).toBe(text);
});

it.each(['nº', 'nº.', 'no.'])('C59: a number marker %s does not turn the street name into a street type', (marker) => {
  const text = 'Gran Vía ' + marker + ' 14';
  const r = blind([text], { seed: '42', known: [{ kind: 'place', value: 'Gran Vía' }] });
  expect(r.texts[0]).not.toContain('Gran Vía');
  expect(r.texts[0]).toContain(' ' + marker + ' ');
  expect(r.leaks.ok).toBe(true);
  expect(unblind(r.texts[0]!, r.mapping).text).toBe(text);
});

it.each(['Apt 2B', 'P.O. Box 12', 'local 3', '3º B'])('C59: the locality between %s and a separate order stays covered', (unit) => {
  const text = 'Ship to: 77 Rowanvale Road\n' + unit + ', Case Hollow, OR 97399, Your Order 88412';
  const r = blind([text], { seed: '42', replaceWith: 'placeholder' });
  expect(r.texts[0]).toBe('Ship to: [REDACTED_PLACE_1]\n[REDACTED_PLACE_2], Your Order [REDACTED_ID_1]');
  expect(r.leaks.ok).toBe(true);
  expect(unblind(r.texts[0]!, r.mapping).text).toBe(text);
});

it.each(['PO 11728', 'Order 88412', 'Gate code 4471', 'Ref: AB-1234'])('C59: an intervening %s keeps the next locality in the address block', (field) => {
  for (const gap of ['\n', ',\r\n']) {
    const text = 'Ship to: 77 Rowanvale Road\n' + field + gap + 'Case Hollow, OR 97399';
    const r = blind([text], { seed: '42', replaceWith: 'placeholder' });
    expect(r.texts[0]).toBe('Ship to: [REDACTED_PLACE_1]\n' + field.slice(0, field.lastIndexOf(' ') + 1) + '[REDACTED_ID_1]' + gap + '[REDACTED_PLACE_2]');
    expect(r.leaks.ok).toBe(true);
    expect(unblind(r.texts[0]!, r.mapping).text).toBe(text);
  }
});

it.each(['2026/54321', '451.892', 'A3-B4', 'AB+54321'])('C2: the reference %s beside a locality matches its filename copy', (id) => {
  for (const town of ['Case Hollow, OR 97399', 'Case Hollow']) {
    const field = 'Factura: ' + id;
    const texts = [town + ', ' + field, field + ', ' + town, town + '\n' + field].map((line) => 'Ship to: 77 Rowanvale Road\n' + line);
    texts.push('venta_' + id + '.pdf');
    for (const keep of [[], ['place'] as const]) {
      const r = blind(texts, { seed: '42', replaceWith: 'placeholder', keep: [...keep] });
      expect(r.texts).toEqual(texts.map((text) => {
        const protectedId = text.replace(id, '[REDACTED_ID_1]');
        return keep.length ? protectedId : protectedId.replace('77 Rowanvale Road', '[REDACTED_PLACE_1]').replace(town, '[REDACTED_PLACE_2]');
      }));
      expect(r.leaks.ok).toBe(true);
      expect(r.texts.map((t) => unblind(t, r.mapping).text)).toEqual(texts);
    }
  }
});

it.each(['PO 11728', 'Gate code 4471', 'Order 88412'])('C59: a town without a postcode remains part of a labelled address after %s', (field) => {
  for (const town of ['Case Hollow', 'Torrebruna']) {
    const input = 'Ship to: 77 Rowanvale Road\n' + field + '\n' + town + '\nThanks';
    const result = blind([input], { seed: '42', replaceWith: 'placeholder' });
    expect(result.texts[0]).toBe('Ship to: [REDACTED_PLACE_1]\n' + field.slice(0, field.lastIndexOf(' ') + 1) + '[REDACTED_ID_1]\n[REDACTED_PLACE_2]\nThanks');
    expect(result.leaks.ok).toBe(true);
    expect(unblind(result.texts[0]!, result.mapping).text).toBe(input);
  }
});
