/**
 * Postal addresses: street lines, the locality and postal code after them,
 * a postal code after its label, and the labelled blocks receipts and
 * invoices write (`Shipping address`, `Ship to`, `Dirección de envío`).
 * English street lines (number, name, suffix, unit), Spanish ones (street
 * type, name, number, floor and door), US and Canadian localities, UK
 * postcodes and five-digit postal codes beside a town. Not a geocoder: a
 * street without a number, a town alone in prose and other layouts are not
 * read. Every pattern is bounded, so a long run of spaces costs no more than
 * a short one.
 */
import { CURRENCY_CODES } from './amounts.js';
import { CLOSINGS, NEXT_FIELD } from './names.js';
import { esc } from './match.js';

/** `word` in either letter case, letter by letter, so the patterns keep `\p{Lu}` meaning upper case. */
const ci = (word: string): string => [...word].map((c) => (c.toLowerCase() === c.toUpperCase() ? esc(c) : `[${c.toUpperCase()}${c.toLowerCase()}]`)).join('');
const anyOf = (words: readonly string[]): string => `(?:${[...words].sort((a, b) => b.length - a.length).map(ci).join('|')})`;

const SP = '[ \\t]{1,3}';
const OPT_SP = '[ \\t]{0,3}';
/** A capitalised word, or one in capitals. */
const WORD = String.raw`\p{Lu}[\p{L}\p{M}'’\-]*`;

export const EN_SUFFIXES = [
  'Street', 'St', 'Road', 'Rd', 'Avenue', 'Ave', 'Av', 'Boulevard', 'Blvd', 'Lane', 'Ln', 'Drive', 'Dr', 'Court', 'Ct', 'Way',
  'Place', 'Pl', 'Terrace', 'Ter', 'Parkway', 'Pkwy', 'Circle', 'Cir', 'Highway', 'Hwy', 'Square', 'Sq', 'Close', 'Crescent',
  'Cres', 'Grove', 'Gardens', 'Gdns', 'Row', 'Mews', 'Trail', 'Trl', 'Loop', 'Pike', 'Plaza', 'Walk', 'Alley', 'Path',
] as const;
const DIRECTIONS = ['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW', 'North', 'South', 'East', 'West'] as const;
const UNIT_WORDS = ['Apt', 'Apartment', 'Unit', 'Suite', 'Ste', 'Flat', 'Floor', 'Fl', 'Room', 'Rm', 'Bldg', 'Building'] as const;
export const ES_TYPES = [
  'Calle', 'Avenida', 'Avda', 'Paseo', 'Plaza', 'Pza', 'Ronda', 'Camino', 'Carretera', 'Ctra', 'Travesía', 'Travesia', 'Glorieta',
  'Rambla', 'Carrer', 'Passeig', 'Plaça', 'Callejón', 'Callejon', 'Pasaje', 'Urbanización', 'Urbanizacion', 'Urb',
] as const;
const ES_PARTS = ['de', 'del', 'la', 'las', 'les', 'los', 'el', 'y', 'i'] as const;
/**
 * The particles in lower case only. A capitalised `De` is a name word, so no word
 * matches both and a run of them (`Calle De De De ...`) cannot backtrack.
 */
const PART = `(?:${ES_PARTS.join('|')})`;

/** US states and territories, and Canadian provinces and territories. */
export const REGION_CODES: ReadonlySet<string> = new Set(
  `AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX
   UT VT VA WA WV WI WY DC PR GU VI AS MP AB BC MB NB NL NS NT NU ON PE QC SK YT`.trim().split(/\s+/),
);
const REGION = `(?:${[...REGION_CODES].join('|')})`;
const US_STATES = 'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|District of Columbia';
const US_REGION = `(?:${REGION}|${US_STATES})`;

const COUNTRIES = [
  'United States of America', 'United States', 'USA', 'U.S.A.', 'US', 'U.S.', 'United Kingdom', 'UK', 'U.K.', 'Great Britain',
  'England', 'Scotland', 'Wales', 'Northern Ireland', 'Ireland', 'Canada', 'Australia', 'New Zealand', 'Spain', 'España', 'Espana',
  'Mexico', 'México', 'France', 'Germany', 'Deutschland', 'Italy', 'Italia', 'Portugal', 'Netherlands', 'Argentina', 'Chile',
  'Colombia', 'Peru', 'Perú', 'Uruguay', 'Venezuela', 'Ecuador', 'Bolivia', 'Paraguay',
] as const;
/** A line or comma piece that is only a country, which stays as written. */
const COUNTRY_RE = new RegExp(`^${anyOf(COUNTRIES)}$`, 'u');

const US_ZIP = String.raw`\d{5}(?:-\d{4})?`;
const CA_POST = String.raw`[A-Z]\d[A-Z][ \t]?\d[A-Z]\d`;
const UK_POST = String.raw`(?:[A-Z]{1,2}\d[A-Z\d]?[ \t]?\d[A-Z]{2})`;
const POSTAL = `(?:${CA_POST}|${UK_POST}|${US_ZIP})`;

/** A town: one to four capitalised words, Spanish particles between them. */
const TOWN_WORD = String.raw`(?!${anyOf(CURRENCY_CODES)}[ \t\u00a0\u202f]?\d)${WORD}`;
const TOWN = `${TOWN_WORD}(?:${SP}(?:${PART}${SP})?${TOWN_WORD}){0,3}(?![\\p{L}\\p{M}\\p{N}'’\\-])`;

const UNIT = `(?:${anyOf(UNIT_WORDS)}\\.?${OPT_SP}#?${OPT_SP}|#${OPT_SP})[A-Za-z0-9][A-Za-z0-9\\-]{0,5}(?![\\p{L}\\p{N}])`;
/** `Hard Drive`, `Google Drive`: a drive that is not a street. */
const NOT_A_DRIVE = String.raw`(?<!(?:Hard|Google|Flash|Thumb|USB|Test|Disk|External|Shared|Team)[ \t]{1,3})`;
const EN_SUFFIX = `(?:${EN_SUFFIXES.filter((s) => s !== 'Drive').map(ci).sort((a, b) => b.length - a.length).join('|')}|${NOT_A_DRIVE}${ci('Drive')})`;
const DIRECTION = `(?:${[...DIRECTIONS].sort((a, b) => b.length - a.length).join('|')})\\.?`;
const STREET_WORD = String.raw`(?:${WORD}|\d{1,3}(?:st|nd|rd|th))`;

/**
 * An English street line: a house number, one to four words and a suffix, maybe
 * a direction and a unit (`4417 Larkspur Hollow Rd Apt 2B`, `Flat 3, 12 Quillon Road`).
 * The number is not part of an amount, a decimal or a version (`$47.88`, `2.3`).
 */
const EN_STREET = String.raw`(?<![\p{L}\p{N}.,$€£¥%/])(?:${UNIT},?${SP})?\d{1,6}[A-Za-z]?(?:[-/]\d{1,4}[A-Za-z]?)?${SP}(?:${DIRECTION}${SP})?(?:${STREET_WORD}${SP}){1,4}${EN_SUFFIX}\.?(?:${SP}${DIRECTION})?(?![\p{L}\p{N}])(?<apt>,?${SP}${UNIT})?`;

const ES_FLOOR = String.raw`(?:\d{1,2}\.?[º°ªo]|${anyOf(['planta', 'piso'])}${SP}\d{1,2}|${ci('bajo')}|${ci('entlo')}\.?|${ci('ático')}|${ci('atico')})(?:${OPT_SP}-?${OPT_SP}[A-Za-z](?![\p{L}\p{N}])|${SP}(?:${ci('izqda')}|${ci('izq')}|${ci('dcha')}|${ci('dch')})\.?)?`;
const ES_GAP = `(?:${OPT_SP},${OPT_SP}|${SP})`;
const ES_DOOR = String.raw`(?:\d{1,3}\.?[ªº°]|${ci('puerta')}${SP}(?:\d{1,3}(?:-?[A-Za-z])?|[A-Za-z]))(?![\p{L}\p{N}])`;
const ES_UNIT = String.raw`(?:${ES_FLOOR}(?<door>${ES_GAP}?${ES_DOOR})?|${ES_DOOR}|\d{1,2}-[A-Za-z]|[A-Za-z]\d{1,3}(?<room>${SP}\d{1,3}))(?![\p{L}\p{N}])`;
const GRAN_VIA = `${ci('gran')}${SP}${anyOf(['vía', 'via'])}`;
const ES_NAME = String.raw`(?:${PART}${SP}|d['’])*${WORD}(?:${SP}(?:${PART}${SP})*${WORD}){0,4}`;
const ES_ROAD = String.raw`(?:(?:${anyOf(ES_TYPES)}\.?${SP}|C\/${OPT_SP})${ES_NAME}|${GRAN_VIA}(?:${SP}${ES_NAME}|(?!,?${SP}(?:19|20)\d{2}\b)))`;
/**
 * A Spanish street line: a street type, its name, maybe `nº`, the number, and maybe a
 * floor and door (`Calle de los Tilos Altos 14, 3º B`, `C/ Mayor 3`, `calle del Olmo, 14`).
 */
export const ES_STREET_HEAD = String.raw`(?<![\p{L}\p{N}])${ES_ROAD}(?:${OPT_SP},)?${OPT_SP}(?:${ci('nº')}\.?${OPT_SP}|${ci('no')}\.${OPT_SP})?\d{1,4}[A-Za-z]?(?![\p{L}\p{N}])`;
const ES_STREET = `${ES_STREET_HEAD}(?<unit>${ES_GAP}${ES_UNIT})?`;

/** A box number in place of a street. */
const BOX = String.raw`(?:P\.?[ \t]?O\.?${SP}${ci('Box')}|${ci('Apartado')}(?:${SP}${ci('de')}${SP}${ci('correos')})?)${SP}\d{1,6}(?![\p{L}\p{N}])`;

const STREET_RE = new RegExp(`${EN_STREET}|${ES_STREET}|(?<![\\p{L}\\p{N}])${BOX}`, 'gu');

/** What may follow a street on its line, one piece at a time, each from where the last ended. */
const CP = String.raw`[Cc]\.?[Pp]\.?(?::${OPT_SP}|${SP})`;
// Read each part of a building or unit separately. A number at the
// end of a labelled line can belong to an unrelated reference.
const UNIT_LABELS = ['local', 'esc', 'escalera', 'bloque', 'portal', 'puerta', 'dpto', 'depto', 'oficina', 'nave', 'unidad', 'sección', 'seccion', 'interior', 'despacho', 'ala', 'principal', 'planta', 'piso', 'bajo', 'torre', 'edif', 'edificio'];
const BUILDING = String.raw`(?:(?:${anyOf(UNIT_LABELS)}\.?|[Oo][Ff]\.)${SP}(?:[A-Za-z]|\d{1,4}(?:-?[A-Za-zºª°])?)|${anyOf(['urb', 'avda', 'edif', 'pol', 'ctra', 'esc', 'bldg'])}\.(?:${SP}\p{L}+\.?){1,3}${SP}\d{1,4})(?![\p{L}\p{N}])`;
const LOCALITY_PIECES: RegExp[] = [
  new RegExp(BUILDING, 'uy'),
  new RegExp(`(?!#)${UNIT}`, 'uy'),
  // Brookhaven, OR 97399 / Ottawa, ON K1A 0B9
  new RegExp(`${TOWN},?${SP}(?:${US_REGION}${SP}${US_ZIP}|${REGION}${SP}${CA_POST})(?![\\p{L}\\p{N}])`, 'uy'),
  // Ashcombe Vale ZZ1 4QX
  new RegExp(`${TOWN},?${SP}${UK_POST}(?![\\p{L}\\p{N}])`, 'uy'),
  // The town and five-digit postcode can appear in either order.
  new RegExp(`(?:${TOWN},${SP})?(?:${CP})?\\d{5}${SP}${TOWN}`, 'uy'),
  new RegExp(`${TOWN},?${SP}(?:${CP})?\\d{5}(?![\\p{L}\\p{N}])`, 'uy'),
  // OR 97399, ZZ1 4QX, 97399 on their own
  new RegExp(`(?:${US_REGION}${SP}|${CP})?${POSTAL}(?![\\p{L}\\p{N}])`, 'uy'),
];
/** A town alone, as a comma piece. */
const SIGN_OFF = new Set(CLOSINGS.trim().toLowerCase().split(/\s*\n\s*/).concat('please', 'okay', 'tel', 'hola'));
const TOWN_PIECE = new RegExp(`${TOWN}(?=${OPT_SP}(?:[,;.!?)]|\r?$))`, 'muy');
const PIECE_GAP = /,[ \t]{0,3}|[ \t]{1,3}/y;

/** The end of the locality pieces after `at`, the end of a street, on the same line. A town alone follows a comma or a Spanish unit. */
function localityEnd(text: string, street: RegExpMatchArray, alternatives?: Array<[number, number]>): number {
  let end = street.index! + street[0].length;
  for (let pieces = 0; pieces < 4; pieces++) {
    PIECE_GAP.lastIndex = end;
    const gap = PIECE_GAP.exec(text);
    if (!gap) break;
    const from = end + gap[0].length;
    let next = -1;
    for (const re of LOCALITY_PIECES) {
      re.lastIndex = from;
      const m = re.exec(text);
      if (m) {
        next = from + m[0].length;
        break;
      }
    }
    if (next < 0 && (gap[0].startsWith(',') || (pieces === 0 && street.groups?.unit))) {
      TOWN_PIECE.lastIndex = from;
      const m = TOWN_PIECE.exec(text);
      if (m && m[0].length > 1 && !COUNTRY_RE.test(m[0]) && !SIGN_OFF.has(m[0].toLowerCase())) next = from + m[0].length;
    }
    if (next < 0) break;
    // A qualified field such as "Your Order 88412" looks like a town and ZIP.
    // When the field follows a postcode, retain what preceded the label.
    const field = NEXT_FIELD.exec(text.slice(from, next + 32));
    if (field && from + field.index < next) {
      const before = text.slice(from, from + field.index).trimEnd();
      if (!/\d/.test(before)) break;
      next = from + before.length;
    }
    // If the next piece is a neighbouring amount, retain all earlier pieces.
    alternatives?.push([street.index!, end]);
    end = next;
  }
  return end;
}

const LOCALITY = LOCALITY_PIECES.map((r) => r.source).join('|');
const LOCALITY_LINE = new RegExp(`^(?:${LOCALITY})$`, 'u');
// A labelled block also accepts a lowercase locality. Allow another
// field after the locality, even with words before its ID label.
const BEFORE_FIELD = new RegExp(`^(?:${LOCALITY}|${UNIT}|${BOX}|${ES_UNIT})(?![\\p{L}\\p{N}])`, 'u');
const BLOCK_LINE = new RegExp(LOCALITY_LINE.source, 'iu');
const BLOCK_TOWN = new RegExp(`^(${TOWN}(?:,${SP}${US_REGION})?)[ \\t,;:|/·–(\\[-]*$`, 'iu');
const BLOCK_FIELDS = new RegExp(NEXT_FIELD.source, 'gdiu');
const BLOCK_LOCALITY = new RegExp(BEFORE_FIELD.source, 'iu');
const UNIT_LINE = new RegExp(`^(?:${UNIT}|${BOX})$`, 'u');
const TOWN_LINE = new RegExp(`^${TOWN}$`, 'u');
const NAME_THEN_COMMA = new RegExp(`^(${TOWN}),${OPT_SP}`, 'u');

/** The label of an address block, with the rest of its line after it. */
const LABEL_RE = new RegExp(
  String.raw`^(?:${anyOf(['shipping', 'billing', 'delivery', 'mailing', 'postal', 'home', 'business', 'return', 'pickup', 'service', 'invoice'])}${SP}${ci('address')}|` +
    `${anyOf(['ship', 'bill', 'deliver', 'sold', 'send', 'mail', 'invoice'])}${SP}${ci('to')}|${ci('address')}|` +
    `${ci('dirección')}(?:${SP}${ci('de')}${SP}${anyOf(['envío', 'envio', 'entrega', 'facturación', 'facturacion', 'correo'])})?|${ci('direccion')}|` +
    `${ci('domicilio')}(?:${SP}${anyOf(['fiscal', 'social'])})?|${anyOf(['enviar', 'entregar'])}${SP}${ci('a')})${OPT_SP}:?${OPT_SP}`,
  'u',
);
/** A line in a block that says who it goes to: `c/o Jordan Pemberton`, `Attn: Odalys Brenwick`, `A/A Odalys Brenwick`. */
const CARE_OF = new RegExp(`^(?:${ci('c/o')}|${ci('attn')}\\.?|${ci('attention')}|${ci('a/a')})${OPT_SP}:?${OPT_SP}`, 'u');
/** How many short lines above the street a block passes over, and how many words such a line has at most. */
const NOTES_ABOVE = 2;
/**
 * Whether the first or last word of `line` holds a digit. Each word is tested once:
 * a pattern anchored at the end (`\\d\\S*$`) restarts at every digit of a long run.
 */
function digitEdge(line: string): boolean {
  const words = line.split(/\s/u);
  return /\d/u.test(words[0] as string) || /\d/u.test(words[words.length - 1] as string);
}
const NOTE_WORDS = 6;
/** A line that starts another field (`Transaction ID:`, `Phone:`), which ends a block. */
const FIELD_LINE = /^[\p{L}][\p{L}\p{M} .'’#]{0,30}:/u;
const POSTAL_LABEL_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${ci('post')}${OPT_SP}${ci('code')}|${ci('postal')}${SP}${ci('code')}|${ci('zip')}(?:${OPT_SP}${ci('code')})?|${ci('código')}${SP}${ci('postal')}|${ci('codigo')}${SP}${ci('postal')}|C\.P\.)${OPT_SP}[:.]?${OPT_SP}(?<v>${POSTAL})(?![\p{L}\p{N}])`,
  'gdu',
);

export interface AddressSpans {
  /** Street lines, localities and postal codes, end exclusive. */
  places: Array<[number, number]>;
  /** Starts of continuation lines inferred only from a number at either edge. */
  inferred: Set<number>;
  /** Values terminating a labelled address block, even when shorter than a standalone ID. */
  fields: Array<[number, number]>;
  /** Shorter alternatives if a date, amount or phone starts in the optional tail. */
  streets: Array<[number, number]>;
  /** The line of a labelled block above its street: a person or company the caller's detector context decides. */
  recipients: Array<[number, number]>;
}

interface Line {
  start: number;
  content: string;
  at: number;
}

function lines(text: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const lead = /^[ \t>]*/.exec(line)?.[0].length ?? 0;
    out.push({ start, content: line.slice(lead).trimEnd(), at: start + lead });
    start += raw.length + 1;
  }
  return out;
}

/**
 * A line's content without the punctuation that ends it. A backward scan, not
 * `/[.,;]+$/`, which rereads a long run of commas from each of its positions.
 */
const bare = (c: string): string => {
  let end = c.length;
  while (end > 0 && '.,;'.includes(c.charAt(end - 1))) end--;
  return c.slice(0, end);
};

/** Where in `content`, a whole line, a street with its locality runs to the end, else -1. */
function streetLine(content: string): number {
  STREET_RE.lastIndex = 0;
  const m = STREET_RE.exec(content);
  if (!m || m.index !== 0) return -1;
  const end = localityEnd(content, m);
  return bare(content).length <= end ? bare(content).length : -1;
}

/** The addresses in `text`. Places never overlap one another. */
export function detectAddresses(text: string): AddressSpans {
  const places: Array<[number, number]> = [];
  const inferred = new Set<number>();
  const fields: Array<[number, number]> = [];
  const recipients: Array<[number, number]> = [];
  const streets: Array<[number, number]> = [];
  const held = new Uint8Array(text.length);
  const add = (s: number, e: number): void => {
    // One character (a lone `3` under a label) is no address, and a later turn could not carry it: `known` refuses it.
    if (e - s < 2) return;
    for (let i = s; i < e; i++) if (held[i]) return;
    held.fill(1, s, e);
    places.push([s, e]);
  };
  // Check both sides of each field on a continuation line. Match only
  // locality pieces, so a kept address cannot swallow a neighbouring ID.
  const endsAtField = (line: string, at: number, labelled = false): boolean => {
    let cursor = 0;
    const locality = (end: number): void => {
      const segment = line.slice(cursor, end);
      const gap = /^[ \t,;:|/·–()-]*/u.exec(segment)![0].length;
      const rest = bare(segment.slice(gap).trimEnd());
      const start = at + cursor + gap;
      const pattern = labelled ? BLOCK_LOCALITY : BEFORE_FIELD;
      let length = 0;
      // As on a street line, a building or unit can precede the postcode.
      for (let pieces = 0; pieces < 4; pieces++) {
        PIECE_GAP.lastIndex = length;
        if (length && !PIECE_GAP.test(rest)) break;
        const from = PIECE_GAP.lastIndex;
        const part = pattern.exec(rest.slice(from));
        if (!part) break;
        length = from + part[0].length;
      }
      // As on a line of its own, a town in a labelled block can omit the postcode.
      if (!length && labelled) {
        const town = BLOCK_TOWN.exec(rest)?.[1];
        if (town && (end < line.length || TOWN_LINE.test(town)) && !SIGN_OFF.has(town.toLowerCase()) && !COUNTRY_RE.test(town)) length = town.length;
      }
      if (length) add(start, start + length);
    };
    for (const field of line.matchAll(BLOCK_FIELDS)) {
      if (field.index < cursor) continue;
      locality(field.index);
      const value = field.indices?.groups?.value;
      cursor = value?.[1] ?? field.index + field[0].length;
      if (labelled && value && value[1] - value[0] >= 2 && !/[\p{L}\p{N}]/u.test(line[cursor] ?? '')) {
        fields.push([at + value[0], at + value[1]]);
      }
    }
    if (!cursor) return false;
    locality(line.length);
    return true;
  };
  const all = lines(text);

  // Labelled blocks: the label, then its lines up to a blank line or another field.
  all.forEach((line, i) => {
    const label = LABEL_RE.exec(line.content);
    if (!label) return;
    const block: Line[] = [];
    const rest = line.content.slice(label[0].length);
    // Text after the label needs a colon between them (`Ship to: ...`), or `Address Book` would be a block.
    if (rest !== '' && !label[0].includes(':')) return;
    if (rest !== '') block.push({ start: line.start, content: rest, at: line.at + label[0].length });
    // No line limit: the block ends at a blank line, another field or label, or below at the first line that is not
    // part of an address. Each line is read by the block of the label above it only, so the work stays linear.
    for (let j = i + 1; j < all.length; j++) {
      const next = all[j] as Line;
      if (next.content === '' || LABEL_RE.test(next.content)) break;
      if (FIELD_LINE.test(next.content) && !CARE_OF.test(next.content)) {
        if (NEXT_FIELD.exec(next.content)?.index !== 0) break;
      }
      block.push(next);
    }
    let street = false;
    let afterField = false;
    let notes = 0;
    for (const l of block) {
      const c = bare(l.content);
      if (COUNTRY_RE.test(c)) continue;
      // A care-of line names who the block goes to, and the block goes on below it.
      const care = CARE_OF.exec(c);
      if (care) {
        const name = c.slice(care[0].length);
        if (TOWN_LINE.test(name)) recipients.push([l.at + care[0].length, l.at + c.length]);
        continue;
      }
      const end = streetLine(l.content);
      if (street && end < 0 && endsAtField(c, l.at, true)) {
        afterField = true;
        continue;
      }
      // A reference can sit between the street and the postcode. Resume
      // only at a recognised locality, never at an arbitrary numeric line.
      if (afterField) {
        if (!BLOCK_LINE.test(c) && (!TOWN_LINE.test(c) || SIGN_OFF.has(c.toLowerCase()))) break;
        add(l.at, l.at + c.length);
        continue;
      }
      if (end > 0 || LOCALITY_LINE.test(c) || UNIT_LINE.test(c) || (street && TOWN_LINE.test(c))) {
        add(l.at, l.at + (end > 0 ? end : c.length));
        street = true;
        continue;
      }
      // A label line with the address after it, maybe after the name and a comma
      // (`Ship to: Jordan Pemberton, 4417 ...`): the street and its locality, nothing after them.
      const named = street ? null : NAME_THEN_COMMA.exec(l.content);
      const from = named ? named[0].length : 0;
      STREET_RE.lastIndex = from;
      const inline = STREET_RE.exec(l.content);
      if (inline && inline.index === from) {
        if (named) recipients.push([l.at, l.at + (named[1] as string).length]);
        const end = localityEnd(l.content, inline);
        add(l.at + from, l.at + end);
        street = true;
        // A short comma note can precede a locality on its own line.
        if (end >= c.length || /^,[^.:;!?]*$/u.test(c.slice(end))) continue;
        break;
      }
      if (!street && !/\d/u.test(c) && TOWN_LINE.test(c)) {
        recipients.push([l.at, l.at + c.length]);
        continue;
      }
      // Any other line that starts or ends with a number is the address in a layout or case the patterns do not
      // read (`4417 larkspur hollow rd`, `brookhaven, OR 97399`), not a sentence with a number inside it.
      const field = NEXT_FIELD.exec(c);
      const candidate = field ? bare(c.slice(0, field.index).trimEnd()) : c;
      if (digitEdge(candidate)) {
        if (street) {
          inferred.add(l.at);
          // Keep the locality if a stronger detector takes the rest of the line.
          const place = BLOCK_LOCALITY.exec(candidate)?.[0];
          if (place && candidate[place.length] === ',') streets.push([l.at, l.at + place.length]);
        }
        add(l.at, l.at + candidate.length);
        if (field) break;
        street = true;
        continue;
      }
      // A short note above the street (`delivery instructions`, `Leave at the door`) is passed over. A longer one, a
      // third, or any line this does not read below the street ends the block, so a sentence after the address
      // with a number in it (`Your order ships in 3 days`) is not taken as part of it.
      if (!street && notes < NOTES_ABOVE && c.split(/\s+/u).length <= NOTE_WORDS) {
        notes++;
        continue;
      }
      break;
    }
  });

  // Street lines anywhere, with the locality after them on their line and the lines below.
  STREET_RE.lastIndex = 0;
  // Matches come in text order, so the line after each one is found by moving forward, and where each
  // line's text ends is worked out once: a long line of streets costs its length, not its length squared.
  const ends = all.map((l) => l.at + bare(l.content).length);
  let k = 0;
  for (const m of text.matchAll(STREET_RE)) {
    const end = localityEnd(text, m, streets);
    add(m.index, end);
    // Equal priority lets the longest surviving address win.
    const street = m.index + m[0].length;
    const unit = m.groups?.unit ?? m.groups?.apt;
    if (unit) {
      streets.push([m.index, street - unit.length]);
      const tail = m.groups?.door ?? m.groups?.room;
      if (tail) streets.push([m.index, street - tail.length]);
    }
    while (k < all.length && (all[k] as Line).start <= end) k++;
    // Only a street that ends its line has a locality on the lines below.
    if (k === 0 || k >= all.length || end < (ends[k - 1] as number)) continue;
    for (let j = k; j < Math.min(all.length, k + 3); j++) {
      const c = bare((all[j] as Line).content);
      if (COUNTRY_RE.test(c) || endsAtField(c, all[j]!.at)) break;
      const town = TOWN_LINE.test(c) && LOCALITY_LINE.test(bare((all[j + 1] as Line | undefined)?.content ?? ''));
      if (!LOCALITY_LINE.test(c) && !UNIT_LINE.test(c) && !town) break;
      add((all[j] as Line).at, (all[j] as Line).at + c.length);
    }
  }

  // A postal code after its label: `Postcode: ZZ1 4QX`.
  for (const m of text.matchAll(POSTAL_LABEL_RE)) {
    const [s, e] = m.indices!.groups!.v as [number, number];
    add(s, e);
  }
  places.sort((a, b) => a[0] - b[0]);
  return { places, streets, recipients, inferred, fields };
}

const KEEP_WORDS: ReadonlySet<string> = new Set(
  [...EN_SUFFIXES, ...DIRECTIONS, ...UNIT_WORDS, ...ES_TYPES, ...ES_PARTS, ...UNIT_LABELS, 'of', 'box', 'po', 'p', 'o', 'c', 'apartado', 'correos', 'nº', 'no', 'cp', 'º', 'ª', 'ático', 'atico', 'entlo', 'izq', 'izqda', 'dcha', 'dch']
    .map((w) => w.toLowerCase()),
);

/** One piece of an address value, for its fake: kept as written, a run of name words, or letters and digits drawn again. */
export type AddressPiece = { kind: 'keep' | 'name' | 'code'; text: string };

/**
 * `value` split for a fake of the same shape. Separators, street suffixes,
 * unit words, street types, particles and region codes are kept. A run of any
 * other words (`Larkspur Hollow`, `Brookhaven`, `larkspur hollow`) is one name.
 * A token with a digit, or a single capital letter (a door), is a code.
 */
export function addressPieces(value: string): AddressPiece[] {
  const out: AddressPiece[] = [];
  const push = (kind: AddressPiece['kind'], text: string): void => {
    const last = out[out.length - 1];
    if (last && last.kind === kind && kind !== 'code') last.text += text;
    else out.push({ kind, text });
  };
  const avenue = /^Gran[ \t]+V[ií]a(?=[ \t]+(?!n(?:º\.?|o\.)[ \t]*\d)\p{L})/iu.exec(value);
  if (avenue) {
    push('keep', avenue[0]);
    value = value.slice(avenue[0].length);
  }
  const tokens = value.match(/[\p{L}\p{M}\p{N}'’º°ª]+|[^\p{L}\p{M}\p{N}'’º°ª]+/gu) ?? [];
  tokens.forEach((t, i) => {
    if (!/[\p{L}\p{N}]/u.test(t)) {
      // A space between two name words stays inside the name.
      const prev = out[out.length - 1];
      const next = tokens[i + 1] ?? '';
      if (prev?.kind === 'name' && /^[ \t]+$/u.test(t) && pieceKind(next) === 'name') prev.text += t;
      else push('keep', t);
      return;
    }
    const kind = pieceKind(t);
    if (kind === 'code') out.push({ kind, text: t });
    else push(kind, t);
  });
  return out;
}

function pieceKind(t: string): AddressPiece['kind'] {
  if (/\d/u.test(t) || /^\p{Lu}$/u.test(t)) return /^\p{L}$/u.test(t) && KEEP_WORDS.has(t.toLowerCase()) ? 'keep' : 'code';
  if (KEEP_WORDS.has(t.toLowerCase()) || REGION_CODES.has(t)) return 'keep';
  return 'name';
}
