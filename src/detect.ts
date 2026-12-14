import { detectAddresses, ES_STREET_HEAD } from './address.js';
import { type AmountOcc, CURRENCY_CODES, detectAmounts, MAX_AMOUNT_DIGITS } from './amounts.js';
import { detectDates, EN_MONTHS, ES_MONTHS, WEEKDAYS } from './dates.js';
import { foldLookalikes, skeleton, stripInvisible } from './fold.js';
import { detectIds } from './ids.js';
import { alternativesMatcher, esc, flexAtoms, literalAtoms, matchAlternatives, spacedAtoms } from './match.js';
import { AFTER, BEFORE, edged, hangulAtWordStartOnly, unspaced } from './script.js';
import { literalLongest, literalPresence } from './literal-index.js';
import { TextLanguage } from './language.js';
import { AT_SRC, CLOSINGS, COMMON_LABELS, COUNTRY_CODES, FUNCTION_WORDS, IBAN_LENGTHS, ID_LABEL, NEXT_FIELD, ORG_SUFFIX, PARTICLES, ROLE_WORDS, type Lang } from './names.js';
import type { DetectContext, Detector, KnownKind, KnownValue, Span, UnenforcedKnown } from './types.js';
import { BlindError, isBlindErrorKind, type BlindErrorKind } from './errors.js';
import { matches } from './matches.js';

export const PRIORITY = {
  url: 100,
  email: 95,
  iban: 90,
  labelledReference: 89,
  typedId: 88,
  phone: 85,
  amount: 80,
  date: 78,
  /** Above `known`, so a known town inside an address does not leave the rest of it behind. */
  address: 72,
  known: 70,
  displayName: 65,
  honorific: 63,
  cue: 62,
  labelledId: 61,
  id: 60,
  mention: 40,
} as const;


const EMAIL_SRC = String.raw`[\p{L}\p{M}\p{N}._%+\-]+${AT_SRC}(?:[\p{L}\p{M}\p{N}\-]+\.)+[\p{L}\p{M}]{2,}`;
const EMAIL_RE = new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}._%+\-])${EMAIL_SRC}(?![\p{L}\p{M}\p{N}_-])`, 'gu');
// Written-out addresses require both pieces of syntax, or a bracketed at
// sign followed by a dotted host. A bare “at” in prose is insufficient.
const WRITTEN_AT = String.raw`(?:[ \t]+(?:at|arroba|@)[ \t]+|[ \t]*[\[(]at[\])][ \t]*|@)`;
const WRITTEN_DOT = String.raw`(?:[ \t]+(?:dot|punto|\.)[ \t]+|[ \t]*\[(?:dot|\.)\][ \t]*)`;
const WRITTEN_EMAIL = new RegExp(String.raw`(?<![\p{L}\p{N}._%+@-])(?<local>[A-Za-z0-9._%+-]+)(?<join>${WRITTEN_AT})(?<site>[A-Za-z0-9-]+)(?<dot>${WRITTEN_DOT}|\.)(?<tld>com|org|net|edu|gov|io|info|biz|es|uk|de|fr|ca|au|mx|example)(?![\p{L}\p{N}_-])`, 'giud');
function writtenMailbox(match: RegExpMatchArray): string | undefined {
  const { local, join, site, dot, tld } = match.groups!;
  if (join === '@' && dot === '.') return undefined;
  if (dot === '.' && !/[\[(]/.test(join!)) return undefined;
  return `${local}@${site}.${tld}`;
}

export function canonicalEmail(value: string): string {
  if (!/[ \t[(]/.test(value)) return value;
  for (const match of value.matchAll(WRITTEN_EMAIL)) {
    if (match[0].length === value.length) return writtenMailbox(match) ?? value;
  }
  return value;
}

const THROUGH_AT = new RegExp(String.raw`^.*?${AT_SRC}`, 'i');

/** The host after an email's literal or escaped at sign. */
export const emailHost = (value: string): string => canonicalEmail(value).replace(THROUGH_AT, '');
export const urlHost = (value: string): string | undefined => /^(?:https?:\/\/)?([^/?#:]+)/i.exec(value)?.[1];

const NAME_WORD = String.raw`\p{Lu}[\p{L}'’.\-]*`;
const NAME_PARTICLE = 'de|del|la|las|los|van|von|da|di|der|den';
const NAME_PART = String.raw`(?:(?:${NAME_PARTICLE}|y)[ \t]+)*${NAME_WORD}`;
// `(?<=[:;,\s])` and not `(?<=[:;,]\s*)`: the same places, without rereading a long
// run of whitespace at every position of it.
const DISPLAY_RE = new RegExp(
  String.raw`(?<=^|[:;,\s])(?<name>${NAME_WORD}(?:,?[ \t]+${NAME_PART}){0,4})[ \t]*<[ \t]*(?<email>${EMAIL_SRC})[ \t]*>`,
  'gmud',
);
// An unquoted lower-case display name needs corroboration from the mailbox.
const LOWER_DISPLAY_RE = new RegExp(
  String.raw`(?<=^|[:;,\s])(?<name>\p{Ll}[\p{Ll}\p{M}'’-]*(?:[ \t]+\p{Ll}[\p{Ll}\p{M}'’-]*){1,3})[ \t]*<[ \t]*(?<email>${EMAIL_SRC})[ \t]*>`,
  'gmud',
);
const UNCASED_DISPLAY_RE = new RegExp(
  String.raw`^[ \t]*(?:[Ff]rom|[Tt]o|[Cc][Cc])[ \t]*:[ \t]*(?<name>(?:[\p{sc=Hebrew}\p{sc=Arabic}\p{M}]+[ \t]+){1,3}[\p{sc=Hebrew}\p{sc=Arabic}\p{M}]+)[ \t]*<[ \t]*(?<email>${EMAIL_SRC})[ \t]*>`,
  'gmud',
);
const UNCASED_ORG = /^(?:מרפאת|מרפאה|חברת|חברה|شركة|مؤسسة|دار)[ \t]/u;
const QUOTED_DISPLAY_RE = new RegExp(
  String.raw`"(?<name>[^"\n<>@]{2,60})"[ \t]*<[ \t]*(?<email>${EMAIL_SRC})[ \t]*>`,
  'gud',
);

const NOT_NAME = new Set([
  'hola', 'hello', 'hi', 'hey', 'dear', 'estimado', 'estimada', 'gracias', 'thanks', 'thank', 'from', 'to',
  'cc', 'bcc', 'de', 'para', 're', 'fwd', 'saludos', 'regards', 'cordially', 'atte',
]);

/** Words that make a sender name a company or team rather than a person. */
const ORG_WORD = new RegExp(
  String.raw`(?<![\p{L}])(?:` +
    [
      String.raw`S\.?L\.?U?\.?|S\.?A\.?|S\.?L\.?P\.?|Inc\.?|L\.?L\.?C\.?|Ltd\.?|Limited|GmbH|Corp\.?|B\.?V\.?|PLC|AG`,
      'Asesor[ií]a|Asesores|Gestor[ií]a|Consultor[ií]a|Consultores|Consulting|Advisory|Abogados|Bufete|Notar[ií]a',
      'Cl[ií]nica|Clinic|Hospital|Farmacia|Pharmacy|Dental|Veterinaria',
      'Labs?|Partners|Holdings?|Group|Grupo|Studio|Estudio|Solutions|Soluciones|Services|Servicios|Works',
      'Log[ií]stica|Logistics|Supply|Ingenier[ií]a|Engineering|Reformas|Construcciones|Inmobiliaria|Seguros|Insurance',
      'Gesti[oó]n|Management|Agencia|Agency|Academia|Academy|Escuela|School|Hotel|Restaurante|Restaurant|Tienda|Shop|Store',
      'Banco|Bank|Ayuntamiento|Equipo|Team|Soporte|Support|Atenci[oó]n|Newsletter|Noticias|News|Notifications?|Billing|Facturaci[oó]n',
    ].join('|') +
    String.raw`)(?![\p{L}])`,
  'u',
);

/**
 * A legal form ending a sender name written entirely in capitals: `LTD`,
 * `PTE. LTD.` (#80), after a space, a tab, or a no-break, figure, thin or
 * narrow no-break space. `LLC` and `PLC` are not here: `ORG_WORD` makes such a
 * sender a company first. It starts only where a run of spaces or a comma starts,
 * as `ORG_SUFFIX` does, so a name with a long run of spaces is read once.
 */
const NAME_SPACE = String.raw`[ \t\u00a0\u2007\u2009\u202f]`;
const CAPITALS_LEGAL_END = new RegExp(String.raw`(?<![\s,])(?:,${NAME_SPACE}*|${NAME_SPACE}+)(?:PTE\.?${NAME_SPACE}+LTD\.?|LTD\.?|LLP|INC\.?|GMBH|CORP\.?|PTE\.?|LIMITED)$`, 'u');

/**
 * Where a person span over a sender name ends: before a legal form it ends in
 * when the name is written entirely in capitals (`"NORVALE KESTREL LTD"` is the
 * person `NORVALE KESTREL`), so the legal form never becomes a person word,
 * and before the spaces after it (`"NORVALE LTD "`). When the rest would be
 * one letter or nothing (`"Q LTD"`) the name is kept whole.
 */
function personEnd(display: string, end: number): number {
  if (display !== display.toUpperCase()) return end;
  const name = display.trimEnd();
  const m = CAPITALS_LEGAL_END.exec(name);
  if (!m) return end;
  const rest = name.slice(0, m.index).trim();
  return [...rest.replace(/[^\p{L}]/gu, '')].length < 2 ? end : end - (display.length - m.index);
}

/** Reads address spans without looking for the display names beside them. */
export function emailSpans(text: string, stretches?: Span[]): Span[] {
  const out: Span[] = [];
  for (const m of matches(EMAIL_RE, text)) {
    out.push({ start: m.index!, end: m.index! + m[0].length, kind: 'email', priority: PRIORITY.email });
  }
  for (const m of matches(WRITTEN_EMAIL, text)) {
    const span: Span = { start: m.index!, end: m.index! + m[0].length, kind: 'email', priority: PRIORITY.email };
    // Every stretch the written-out pattern reads, an address or not, when asked for (see `writtenStretches`).
    if (writtenMailbox(m)) {
      out.push(span);
      stretches?.push(span);
    } else stretches?.push({ ...span, meta: NO_ADDRESS });
  }
  return out;
}

/** The written-out address pattern without match indices, for `writtenStretches`. */
const WRITTEN_STRETCH = new RegExp(WRITTEN_EMAIL.source, 'giu');
/** The `meta` of a stretch `emailSpans` hands back that is no address (`Mara At harlow.org`). */
export const NO_ADDRESS = 'no-address';

const WRITTEN_STICKY = new RegExp(WRITTEN_EMAIL.source, 'iuy');

/**
 * The last place from `from` to before `to` where the written-out address
 * pattern reads a stretch in `text`, or -1. A stream may end a piece at a
 * space inside a stretch that is no address when the text after that space
 * starts no stretch before the old one ends: then it is read from there as
 * the whole text is. Each place is tried once, from the end back, so the
 * search costs one pass over the stretch however many spaces it holds.
 */
export function lastWrittenStart(text: string, from: number, to: number): number {
  for (let q = to - 1; q >= from; q--) {
    WRITTEN_STICKY.lastIndex = q;
    if (WRITTEN_STICKY.test(text)) return q;
  }
  return -1;
}

/**
 * Every stretch the written-out address pattern reads in `text`, an address
 * or not (`Meadow-consulting At harlow.org`, which is none). Each is read as
 * one, so what comes after it is read from its end: a stream cuts no piece
 * inside one, so each piece is read as the whole text is.
 */
export function writtenStretches(text: string): Span[] {
  // `exec` on one copy without match indices: a stream calls this on every piece.
  const out: Span[] = [];
  WRITTEN_STRETCH.lastIndex = 0;
  for (let m = WRITTEN_STRETCH.exec(text); m; m = WRITTEN_STRETCH.exec(text)) out.push({ start: m.index, end: m.index + m[0].length, kind: 'email', priority: PRIORITY.email });
  return out;
}

export const emailDetector: Detector = {
  name: 'email',
  detect(text, ctx) {
    const out = emailSpans(text);
    for (const re of [DISPLAY_RE, QUOTED_DISPLAY_RE, LOWER_DISPLAY_RE, UNCASED_DISPLAY_RE]) {
      for (const m of text.matchAll(re)) {
        const email = m.groups!.email as string;
        const host = emailHost(email).toLowerCase();
        const name = m.groups!.name as string;
        if (/\d/.test(name)) continue;
        const [ns, e] = m.indices!.groups!.name as [number, number];
        let s = ns;
        // "Hola Ana Ruiz <...>" at the start of a line: the greeting is not part of the name.
        let rel = 0;
        for (const w of name.match(/\S+/g) ?? []) {
          if (!NOT_NAME.has(w.toLowerCase().replace(/[.,:]$/, ''))) break;
          rel = name.indexOf(w, rel) + w.length;
          while (/\s/.test(name[rel] ?? '')) rel++;
          s = ns + rel;
        }
        if (e - s < 2) continue;
        // "Clínica Foxglove <info@...>" is a sender name, but not a person.
        const display = text.slice(s, e);
        if (re === LOWER_DISPLAY_RE) {
          const mailbox = skeleton(email.slice(0, email.length - host.length)).text.split(/[^\p{L}]+/u);
          const words = personTokens(display).filter((word) => !PARTICLES.has(word));
          if (words.length < 2 || !words.every((word) => mailbox.includes(skeleton(word).text)) || !personRun(display)) continue;
        }
        const kind = ORG_WORD.test(display) || UNCASED_ORG.test(display) ? 'org' : 'person';
        if (ctx.isAllowedHost(host) && (kind === 'org' || personTokens(display).length < 2 || !personRun(display))) continue;
        out.push({ start: s, end: kind === 'person' ? personEnd(display, e) : e, kind, priority: PRIORITY.displayName });
      }
    }
    return out;
  },
};

const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'\])}]+/gi;
const URL_TRAILING = /[.,;:!?)\]]+$/;
const BARE_HOST_RE = /(?<![\p{L}\p{N}\p{M}_.@%+\-])([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)(?![\p{L}\p{N}\p{M}_-]|\.[\p{L}\p{N}_-])(?::\d+)?(?:[/?#][^\s<>"'\])}]*)?/gu;

/**
 * Where a text writes a link blind can read: with a scheme or `www.`, or a host
 * with a path, query or fragment after it (`other.example/?q=1`), as the
 * cue and private-host readings of `urlDetector` and `privateHosts` take one.
 * In order of their start, none inside another.
 */
export function linkRanges(text: string): Array<[number, number]> {
  const all: Array<[number, number]> = [];
  for (const m of text.matchAll(URL_RE)) all.push([m.index, m.index + m[0].length]);
  for (const m of text.matchAll(BARE_HOST_RE)) if (m[0].length > (m[1] as string).length) all.push([m.index, m.index + m[0].length]);
  all.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out: Array<[number, number]> = [];
  for (const r of all) if (!out.length || r[0] >= (out[out.length - 1] as [number, number])[1]) out.push(r);
  return out;
}

const DOMAIN_CUE = /(?<![\p{L}\p{N}])(?:see|visit|website|web|visita|visite|sitio(?: web)?|here is the link|el enlace es)[ \t]*:?[ \t]+[("«“]?/giu;
const DOMAIN_AFTER_CUE = new RegExp(BARE_HOST_RE.source, 'uy');
const COMMON_TLD = /\.(?:com|org|net|edu|gov|io|info|biz|es|uk|de|fr|ca|au|mx|example)$/iu;

export const urlDetector: Detector = {
  name: 'url',
  detect(text) {
    const out: Span[] = [];
    for (const m of text.matchAll(URL_RE)) {
      const trimmed = m[0].replace(URL_TRAILING, '');
      if (trimmed.length < 8) continue;
      out.push({ start: m.index!, end: m.index! + trimmed.length, kind: 'url', priority: PRIORITY.url });
    }
    for (const cue of text.matchAll(DOMAIN_CUE)) {
      const start = cue.index + cue[0].length;
      DOMAIN_AFTER_CUE.lastIndex = start;
      const value = DOMAIN_AFTER_CUE.exec(text);
      if (!value || !COMMON_TLD.test(value[1]!)) continue;
      const written = value[0].replace(URL_TRAILING, '');
      out.push({ start, end: start + written.length, kind: written === value[1] ? 'domain' : 'url', priority: PRIORITY.url });
    }
    return out;
  },
};

/** The hosts of the emails, URLs and domains found anywhere in the call that are not public. */
function hostsOf(texts: string[], found: Span[][], ctx: DetectContext): Set<string> {
  const hosts = new Set<string>();
  found.forEach((spans, ti) => {
    for (const s of spans) {
      if (s.kind !== 'email' && s.kind !== 'url' && s.kind !== 'domain') continue;
      const value = texts[ti]!.slice(s.start, s.end);
      const host = s.kind === 'email' ? emailHost(value) : s.kind === 'url' ? urlHost(value) : value;
      if (host && !ctx.isAllowedHost(host)) hosts.add(host.toLowerCase());
    }
  });
  return hosts;
}

/** Bare URLs under hosts already identified as private anywhere in the call. */
function privateHosts(texts: string[], found: Span[][], ctx: DetectContext): Span[][] {
  const hosts = hostsOf(texts, found, ctx);
  if (hosts.size === 0) return found;
  return found.map((spans, ti) => {
    const text = texts[ti]!;
    const held = coverage(spans.filter((s) => s.kind === 'email' || s.kind === 'url'), text.length);
    const more: Span[] = [];
    for (const m of text.matchAll(BARE_HOST_RE)) {
      const host = m[1]!.toLowerCase();
      const end = m.index + m[0].replace(URL_TRAILING, '').length;
      // A host inside an address belongs to that address. An address inside this
      // URL's path or query belongs to the URL, just as with an explicit scheme.
      if (held[m.index] || ctx.isAllowedHost(host)) continue;
      // Compare complete labels, so neither a longer label nor a longer suffix matches.
      for (let suffix = host; suffix.includes('.'); suffix = suffix.slice(suffix.indexOf('.') + 1)) {
        if (!hosts.has(suffix)) continue;
        more.push({ start: m.index, end, kind: 'url', priority: PRIORITY.url });
        break;
      }
    }
    return [...spans, ...more];
  });
}

const IBAN_RE = /(?<![\p{L}\p{N}])[A-Za-z]{2}\d{2}(?: ?[A-Za-z0-9]{4}){2,7}(?: ?[A-Za-z0-9]{1,3})?(?![\p{L}\p{N}])/gu;

// Irregular groups are accepted when the country length and check digits agree.
const IBAN_HEAD = /(?<![\p{L}\p{N}])[A-Za-z]{2}\d{2}(?=[ \t\u00a0\u202f-])/gu;
const IBAN_ALNUM = /^[A-Za-z0-9]$/;
const IBAN_GAP = /^[ \t\r\n\u00a0\u202f-]$/;
function validIban(value: string): boolean {
  const rearranged = value.slice(4) + value.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const cp = ch.charCodeAt(0);
    remainder = cp >= 65 ? (remainder * 100 + cp - 55) % 97 : (remainder * 10 + cp - 48) % 97;
  }
  return remainder === 1;
}

export const ibanDetector: Detector = {
  name: 'iban',
  detect(text) {
    const out: Span[] = [];
    for (const m of text.matchAll(IBAN_RE)) {
      const want = IBAN_LENGTHS[m[0].slice(0, 2).toUpperCase()];
      if (!want) continue;
      let count = 0;
      let end = -1;
      for (let i = 0; i < m[0].length; i++) {
        if (m[0][i] !== ' ') count++;
        if (count === want) {
          end = i + 1;
          break;
        }
      }
      if (end < 0) continue;
      const next = m[0][end];
      if (next !== undefined && next !== ' ') continue;
      out.push({ start: m.index!, end: m.index! + end, kind: 'iban', priority: PRIORITY.iban });
    }
    for (const head of text.matchAll(IBAN_HEAD)) {
      const start = head.index;
      let value = head[0].toUpperCase();
      const want = IBAN_LENGTHS[value.slice(0, 2)];
      if (!want) continue;
      const label = /(?:IBAN|cuenta|account)[ \t]*:?[ \t]*$/i.test(text.slice(Math.max(0, start - 20), start));
      let end = start + value.length;
      for (; end < Math.min(text.length, start + 2 * want) && value.length < want; end++) {
        const ch = text[end]!;
        if (IBAN_ALNUM.test(ch)) value += ch.toUpperCase();
        else if (!IBAN_GAP.test(ch) || (!label && /[\r\n]/u.test(ch))) break;
      }
      if (value.length !== want || /[\p{L}\p{N}]/u.test(text[end] ?? '') || !validIban(value)) continue;
      out.push({ start, end, kind: 'iban', priority: PRIORITY.iban });
    }
    return resolveSpans(out);
  },
};

const PHONE_RES: RegExp[] = [
  /(?<![\p{L}\p{N}])(?:\+|00)\d{1,3}(?:[ \u00a0\u202f.\-]?\(?\d{1,4}\)?){2,6}(?!\d)/gu,
  /(?<![\p{L}\p{N}+])(?<![\d][.,])[6-9]\d{2}[ \u00a0\u202f.\-]?\d{3}[ \u00a0\u202f.\-]?\d{3}(?!\d)/gu,
  /(?<![\p{L}\p{N}+])(?<![\d][.,])[6-9]\d{2}[ \u00a0\u202f.\-]?\d{2}[ \u00a0\u202f.\-]?\d{2}[ \u00a0\u202f.\-]?\d{2}(?!\d)/gu,
  /(?<![\p{L}\p{N}])(?:\+1[ \u00a0\u202f.\-]?)?(?:\(\d{3}\)[ \t\u00a0\u202f]?|\d{3}[ \u00a0\u202f.\-])\d{3}[ \u00a0\u202f.\-]\d{4}(?!\d)/gu,
  // Spanish landline with a two-digit area code and explicitly separated groups.
  /(?<![\p{L}\p{N}+])(?<![\d][.,])[89][1-8][ \u00a0\u202f.\-]\d{3}[ \u00a0\u202f.\-]\d{2}[ \u00a0\u202f.\-]\d{2}(?!\d)/gu,
  // UK landlines in the national layout, with the leading zero and distinct groups.
  /(?<![\p{L}\p{N}+])(?<![\d][.,])(?:02[03489][ \u00a0\u202f.\-]\d{4}[ \u00a0\u202f.\-]\d{4}|01\d{2}[ \u00a0\u202f.\-]\d{3}[ \u00a0\u202f.\-]\d{4}|01\d{3}[ \u00a0\u202f.\-]\d{6})(?![\p{L}\p{N}])/gu,
  // A UK mobile written nationally: 07700 900123, 07700 900 123, 07700900123.
  /(?<![\p{L}\p{N}+])(?<![\d][.,])07\d{3}[ \u00a0\u202f.\-]?\d{3}[ \u00a0\u202f.\-]?\d{3}(?!\d)/gu,
];

const ZIP4 = /^\d{5}-\d{4}$/u;

export const phoneDetector: Detector = {
  name: 'phone',
  detect(text) {
    const out: Span[] = [];
    for (const re of PHONE_RES) {
      for (const m of text.matchAll(re)) {
        const digits = m[0].replace(/\D/g, '').length;
        if (digits < 8 || digits > 15) continue;
        out.push({ start: m.index!, end: m.index! + m[0].length, kind: 'phone', priority: PRIORITY.phone });
      }
    }
    if (out.length === 0) return out;
    // Digits an amount holds are that amount: `650.000.000 €` and `850 000 000 EUR` are not phone numbers.
    const amounts = coverage(detectAmounts(text), text.length);
    // A ZIP+4 or a postcode beside the year of an ISO date can look
    // like a nine-digit phone. Require an address covering the postcode.
    const zips = new Map<Span, number>();
    for (const span of out) {
      const value = text.slice(span.start, span.end);
      if (ZIP4.test(value)) zips.set(span, span.end);
      else if (/^\d{5} \d{4}$/.test(value) && detectDates(text.slice(span.end - 4, span.end + 7), 'dmy').some((d) => d.start === 0)) {
        zips.set(span, span.start + 5);
      }
    }
    const places = zips.size ? coverage(detectAddresses(text).places.map(([start, end]) => ({ start, end })), text.length) : undefined;
    return out.filter((s) => !covered(amounts, s.start, s.end) && !(places && zips.has(s) && everyCovered(places, s.start, zips.get(s)!)));
  },
};

// A year and serial, including in filenames. Four digits after the slash could be another year.
const ID_DIGITS_RE = /(?<![\p{L}\p{N}])(?:(?:19|20)\d{2}\/\d{5,}|(?<!_)\d{6,}(?!_))(?![\p{L}\p{N}])/gu;
// At an underscore, simple tokens need an extension to distinguish them from variable names.
const ID_ALNUM_RE = /(?<![\p{L}\p{N}])[A-Za-z0-9]+(?:[-/][A-Za-z0-9]+)*(?![\p{L}\p{N}])/gu;
const FILE_EXTENSION = /\.(?:pdf|csv|docx?|xlsx?|txt|xml|zip|jpe?g|png|log|json|tiff?|webp|html?|rtf|od[ts])\b(?![-.+#·–/:](?![a-z]+:)[a-z0-9])/i;
const FILE_SUFFIX = new RegExp(String.raw`^(?:[_-][a-z0-9]+)*${FILE_EXTENSION.source}(?!\()`, 'i');
const DATED_REFERENCE = /^\d{4}-\d{2}-\d{2}[/_-]\d{3,}(?![a-z0-9])/i;

/** A git object name: lower-case hex of an abbreviated or full SHA-1 or SHA-256, with a letter that has digits on both sides. */
const GIT_SHA_RE = /^(?=[0-9a-f]*[0-9][a-f]+[0-9])(?:[0-9a-f]{7,40}|[0-9a-f]{64})$/u;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** A hex colour after its `#`, with a hex letter, so `#123456` stays an order number. */
const HEX_COLOUR_RE = /^(?=[0-9]*[a-f])(?:[0-9a-f]{6}|[0-9a-f]{8})$/iu;
const SKU_BEFORE_RE = /(?<![\p{L}\p{N}])SKU[ 	]*[:#]?[ 	]*$/iu;
const SKU_PREFIX_RE = /^SKU[-/]/iu;
const WORD_SEG = /^[a-z]+$/u;
/** A version piece (`4o`, `70b`, `v3`, `rc1`, `x86`) or a word with a short number (`parser1234`, `v2024`). */
const SMALL_SEG = /^(?:[a-z]*\d{1,3}[a-z]*|[a-z]+\d{1,4})$/u;
const validDay = (y: string, mo: string, d: string): boolean => {
  const month = Number(mo), day = Number(d);
  return Number(y) >= 1900 && Number(y) <= 2199 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
};
/** A time after a date in an identifier: `T0315`, `T031500Z`. */
const TIME_TAIL = /^(\d{2})(?:T\d{4}(?:\d{2})?Z?)?$/u;

/**
 * Whether a lower-case name made of pieces joined by `-` or `/` is technical:
 * a word of three letters or more, and every other piece a word, a version
 * piece or part of a date (`gpt-4o-2024-08-06`, `claude-3-5-sonnet-20241022`,
 * `release-2026-01-15`, `src/v2024/parser1234`). A piece of four digits or
 * more that is not a date keeps it an id (`ord-2026-88412`).
 */
function technicalName(token: string): boolean {
  if (/[A-SU-Y]/u.test(token)) return false;
  const segs = token.split(/[-/]/u);
  if (segs.length < 2 || !segs.some((g) => g.length >= 3 && WORD_SEG.test(g))) return false;
  for (let k = 0; k < segs.length; k++) {
    const g = segs[k] as string;
    if (WORD_SEG.test(g) || SMALL_SEG.test(g)) continue;
    const ymd = /^(\d{4})(\d{2})(\d{2})$/u.exec(g);
    if (ymd && validDay(ymd[1]!, ymd[2]!, ymd[3]!)) continue;
    const day = TIME_TAIL.exec(segs[k + 2] ?? '');
    if (/^\d{4}$/u.test(g) && day && validDay(g, segs[k + 1] ?? '', day[1]!)) {
      k += 2;
      continue;
    }
    return false;
  }
  return true;
}

/** The longest value taken as a SKU. Longer, it is read as an id, and the typed ids inside are looked for in a short value only. */
const SKU_MAX = 24;

/** Whether the token at `start` to `end` is marked as a SKU (`SKU-4417-BLK`, `SKU: 100234`) and short enough to be one. */
const skuAt = (text: string, start: number, end: number): boolean =>
  end - start <= SKU_MAX && (SKU_PREFIX_RE.test(text.slice(start, end)) || SKU_BEFORE_RE.test(text.slice(Math.max(0, start - 8), start)));

/**
 * Whether the letters and digits at `start` to `end` are technical text rather
 * than a private id: a git SHA, a UUID, a hex colour, a lower-case model,
 * release or file name, or a value marked as a SKU. A label such as `DNI` or
 * `account no.` still makes it an id through the context detector. Only a SKU
 * can hold a typed id: the other shapes are hex of a fixed length or hold no
 * piece of four digits or more that is not a date.
 */
function technical(text: string, start: number, end: number): boolean {
  const t = text.slice(start, end);
  return GIT_SHA_RE.test(t) || UUID_RE.test(t) || technicalName(t) || (text[start - 1] === '#' && HEX_COLOUR_RE.test(t)) || skuAt(text, start, end);
}

/**
 * The typed ids inside a SKU, which their own patterns do not read after a
 * hyphen or slash (`SKU-12345678Z`, `SKU-552-83-7741`): each part from a
 * separator on is read with its own separators, so the id keeps a fake that
 * passes its check and matches the fake of the same id elsewhere.
 */
function typedInSku(text: string, start: number, end: number): Span[] {
  const t = text.slice(start, end);
  const out: Span[] = [];
  let covered = 0;
  const from = [0, ...[...t.matchAll(/[-/]/gu)].map((m) => m.index + 1)];
  for (const i of from) {
    for (const m of detectIds(t.slice(i))) {
      if (i + m.start < covered) continue;
      out.push({ start: start + i + m.start, end: start + i + m.end, kind: 'id', priority: PRIORITY.typedId, meta: { scheme: m.scheme } });
      covered = i + m.end;
    }
  }
  return out;
}

/** Whether each span, asked in order of start, lies inside one of `ranges`, which are in order and do not overlap. */
function insideOf(ranges: Array<[number, number]>): (s: number, e: number) => boolean {
  let k = 0;
  return (s, e) => {
    while (k < ranges.length && (ranges[k] as [number, number])[1] <= s) k++;
    const r = ranges[k];
    return r !== undefined && r[0] <= s && e <= r[1];
  };
}

export const idDetector: Detector = {
  name: 'id',
  detect(text) {
    const out: Span[] = [];
    // A run of digits inside technical text is part of it: the date of `claude-3-5-sonnet-20241022`.
    const tech: Array<[number, number]> = [];
    const alphanumeric: Span[] = [];
    for (const m of text.matchAll(ID_ALNUM_RE)) {
      const t = m[0];
      const start = m.index;
      const end = start + t.length;
      if (!/\d/.test(t)) continue;
      const filename = text[start - 1] === '_' || text[end] === '_';
      // An underscore can separate the date from the serial as well as
      // the file name from the reference. Stop before copy numbers.
      if (/^\d{4}-\d{2}-\d{2}/.test(t)) {
        const dated = DATED_REFERENCE.exec(text.slice(start, end + 80))?.[0];
        if (dated && FILE_SUFFIX.test(text.slice(start + dated.length, start + dated.length + 80))) {
          out.push({ start, end: start + dated.length, kind: 'id', priority: PRIORITY.labelledReference });
          continue;
        }
      }
      if (filename && !/[-/]/.test(t) && !FILE_SUFFIX.test(text.slice(end, end + 80))) continue;
      if (filename && /^(?:19|20)\d{6}$/.test(t) && validDay(t.slice(0, 4), t.slice(4, 6), t.slice(6))) continue;
      if (technical(text, start, end)) {
        tech.push([start, end]);
        if (skuAt(text, start, end)) for (const span of typedInSku(text, start, end)) out.push(span);
        continue;
      }
      if (t.length < 6 || (t.match(/\d/g) ?? []).length < 4) continue;
      if (!/[A-Za-z]/.test(t) && !(filename && /^\d+$/.test(t))) continue;
      if (/^[A-Za-z]\d-\d{4}$/.test(t)) continue; // Q4-2026
      alphanumeric.push({ start, end, kind: 'id', priority: PRIORITY.id });
      // If a stronger field (e.g. IBAN) takes the leading segment,
      // keep an independent ID after the separator as a fallback.
      const split = text[start - 1] === '_' ? t.search(/[-/]/) : Math.max(t.lastIndexOf('-'), t.lastIndexOf('/'));
      const tail = t.slice(split + 1);
      if (split >= 0 && tail.length >= 6 && /[a-z]/i.test(tail) && (tail.match(/\d/g) ?? []).length >= 4) {
        alphanumeric.push({ start: end - tail.length, end, kind: 'id', priority: PRIORITY.id });
      }
    }
    const digitsInTech = insideOf(tech);
    for (const m of text.matchAll(ID_DIGITS_RE)) {
      const start = m.index;
      const end = start + m[0].length;
      if (digitsInTech(start, end)) continue;
      const slash = m[0].indexOf('/');
      if (slash >= 0) {
        // A date, amount or phone can claim the year. Keep the serial
        // independently eligible, just as a standalone long number is.
        const serial = start + slash + 1;
        if (end - serial < 6 && /\b(?:ratio|score|stock)[: \t]+$/i.test(text.slice(Math.max(0, start - 16), start))
          && !FILE_SUFFIX.test(text.slice(end, end + 80))) continue;
        out.push({ start: serial, end, kind: 'id', priority: PRIORITY.id });
      }
      out.push({ start, end, kind: 'id', priority: PRIORITY.id });
    }
    return out.concat(alphanumeric);
  },
};

/** Cards, SSNs, DNI, NIE, CIF, EU VAT numbers and IP addresses, each checked against its own rules. */
export const typedIdDetector: Detector = {
  name: 'typed-id',
  detect(text) {
    return detectIds(text).map((m) => ({
      start: m.start, end: m.end, kind: 'id' as const, priority: PRIORITY.typedId, meta: { scheme: m.scheme },
    }));
  },
};

// Context words. A title before a capitalised name marks a person, and a label
// such as "DNI" or "policy number" marks the value after it as an id even when
// its shape alone is too weak to count.
const TITLE_WORDS = String.raw`(?:Sr|Sra|Srta|Dña|Dra|Dr|Mr|Mrs|Ms|Mx|Prof|Profa|Lic|Ing)\.?|D\.|Dª|Don|Doña|Miss|Mister|Señor|Señora|Señorita|Doctor|Doctora`;
const HONORIFIC = `${TITLE_WORDS}|${TITLE_WORDS.toUpperCase()}|doctor|doctora`;
/** `phrase` matched in either case, letter by letter: these patterns cannot take the `i` flag, under which `\p{Lu}` matches lower case too. */
const anyCase = (phrase: string): string =>
  phrase
    .split(' ')
    .map((w) => [...w].map((c) => (c.toLowerCase() === c.toUpperCase() ? esc(c) : `[${c.toUpperCase()}${c.toLowerCase()}]`)).join(''))
    .join('[ \\t]+');

// A document can put a currency or street directly after a recipient.
// The currency must survive for unblind to recognise the scaled amount.
const NAME_BOUNDARY = String.raw`(?:${ES_STREET_HEAD}|(?:${CURRENCY_CODES.map(anyCase).join('|')}|DNI|NIF|NIE|IBAN|CV[VC]2?|VAT|IVA)(?=[ \t\u00a0\u202f:]{0,3}\d))`;
// A name after a title: no "y" between words, and a second title starts a new name.
const TITLED_WORD = String.raw`(?!(?:${HONORIFIC})(?!\p{L})|${NAME_BOUNDARY})${NAME_WORD}`;
const TITLED_PART = String.raw`(?:(?:${NAME_PARTICLE})[ \t]+)*${TITLED_WORD}`;
/** Titles a given name follows (`Don Luis`). After any other title one word is a surname (`Mr Holloway`, `Sra. Ruiz`). */
const GIVEN_NAME_TITLE = /^(?:Dña|D\.|Dª|Don|Doña)(?!\p{L})/iu;
const TITLE_BEFORE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?<title>${HONORIFIC})[ \t]+$`, 'u');

/**
 * Whether the word at `start` stands right after a title that takes a surname
 * (`Mr Holloway`, `Sra. Ruiz`), whichever detector found the word: a known
 * value and a name found again bare count too.
 */
export function afterSurnameTitle(text: string, start: number): boolean {
  const title = TITLE_BEFORE.exec(text.slice(Math.max(0, start - 16), start))?.groups?.title;
  return title !== undefined && !GIVEN_NAME_TITLE.test(title);
}
const HONORIFIC_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${HONORIFIC})[ \t]+(?<name>${TITLED_WORD}(?:[ \t]+${TITLED_PART}){0,2})`,
  'gud',
);
// Card codes are numeric. Confirmation codes can also mix letters and digits.
const CARD_CODE = /(?<![\p{L}\p{N}])cv[vc]2?\b(?:[ \t]+(?:es|is))?(?:[ \t]*[:#=-])?[ \t]*(?<value>\d{3,4})(?![\p{L}\p{N}])/giud;
const CONFIRMATION_CODE = /(?<![\p{L}\p{N}])(?:(?:confirmation|verification)[ \t]+(?:number|code)|(?:conf(?:ir|ri)ma|verifica)ci[oó]n)\b(?:[ \t]+(?:es|is|n[º°o]\.?|n[uú]mero))?(?:[ \t]*[:#=-])?[ \t]*(?<value>\d{3,4}(?:[ \t]+\d{3,4}(?!(?:[.,]\d+)?[ \t]*%)){1,3}|[a-z0-9]+(?:(?:[-_/]|\.(?=\d))[a-z0-9]+)*)(?![\p{L}\p{N}])/giud;
const EXPIRY_RE = /(?<![\p{L}\p{N}])(?:expires|expir(?:y|ation)(?: date)?|exp\.?|valid thr(?:u|ough)|vencimiento|caduca|caducidad)(?:[ \t]*:)?[ \t]*(?<value>(?:0[1-9]|1[0-2])\/(?:\d{4}|\d{2}))(?![\p{L}\p{N}/])/giud;
const LABELLED_ID_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${ID_LABEL})(?:[ \t]*(?:n[uú]mero|n[º°o]\.?|#))?(?:[ \t]*(?:[:.#=]|-(?=[ \t])))?[ \t]*(?=[a-z0-9])`,
  'giu',
);
// Stop at the extension during the scan. Reading past it and then restarting at
// each attachment makes a chain of filenames cost its length squared.
const FIELD_START = new RegExp(String.raw`(?:(?:${ID_LABEL})[ \t]*[:#=]|cv[vc]2?(?=[ \t:#=]))`, 'iuy');
const ID_WINDOW = 24;
const AFTER_COUNT = /[ \t]+(?:copies|copias|times|veces)\b/iy;
const ID_TOKEN = new RegExp(String.raw`[a-z0-9]+(?:(?!${FILE_EXTENSION.source})(?:[_+#·–\-./]|:(?=\d{3})(?!\d+(?:%|${AFTER_COUNT.source})))(?!${FIELD_START.source})[a-z0-9]+)*`, 'iuy');
const ID_GROUP = new RegExp(String.raw`(?!cv[vc]2\b|\d{1,2}:\d{2}\b)[a-z0-9]+(?:(?!${FILE_EXTENSION.source})[-./](?!${FIELD_START.source})[a-z0-9]+)*(?![\p{L}\p{N}])`, 'iuy');

const LOGIN_CUE = /(?<![\p{L}\p{N}])(?:(?:username|usuario|login|skype|telegram)[ \t]*:[ \t]*|log[ \t]+in[ \t]+as[ \t]+)(?<value>@?(?:live:\.cid\.)?[A-Za-z0-9_][A-Za-z0-9_]*(?:[.-][A-Za-z0-9_]+)*)(?![\p{L}\p{N}@])/giud;

function securityCodes(text: string, out: Span[]): void {
  for (const m of text.matchAll(CARD_CODE)) {
    const [start, end] = m.indices!.groups!.value!;
    out.push({ start, end, kind: 'id', priority: PRIORITY.labelledId });
  }
  for (const m of text.matchAll(CONFIRMATION_CODE)) {
    const [start, end] = m.indices!.groups!.value!;
    const value = m.groups!.value!;
    const digits = value.match(/\d/g)?.length ?? 0;
    if (digits < 2 || value.length < 3 || (digits === 2 && value.length < 4)) continue;
    if (/^(?:(?:,\d+)?[ \t]*%|[ \t]+(?:minutes|minutos|hours|horas|palabras)\b)/i.test(text.slice(end, end + 16))) continue;
    if (/^(?:19|20)\d{2}$/.test(value) && /^[a-zó]+[ \t]+\d/i.test(m[0])) continue;
    out.push({ start, end, kind: 'id', priority: PRIORITY.labelledId });
  }
  for (const m of text.matchAll(EXPIRY_RE)) {
    // A standalone "expires" can introduce a month/day, as in an offer.
    if (/^(?:expires|caduca|exp\.?\b)/i.test(m[0]) && !/\b(?:card|tarjeta|cv[vc]2?|visa|mastercard)\b(?:[ \t]+no\.)?[^.!?\n]*(?:[.!?\n]\s*)?$/i.test(text.slice(Math.max(0, m.index - 80), m.index))) continue;
    const [start, end] = m.indices!.groups!.value!;
    out.push({ start, end, kind: 'id', priority: PRIORITY.labelledId });
  }
}

// Walk back over filename suffixes only while a complete id remains.
function fileReference(raw: string, digits: number, file: boolean): string {
  const dated = file && DATED_REFERENCE.exec(raw);
  if (dated) return dated[0];
  let cut = raw.length;
  for (const part of raw.split('_').reverse()) {
    // Without an extension only strip recognisable file tags.
    if (!/^(?:(?:v|rev)\d+|final|copy|copia|signed)$/i.test(part)
      && !(file && /^[a-z]+\d?(?:-[a-z0-9]+)*$/i.test(part))) break;
    digits -= part.match(/\d/g)?.length ?? 0;
    const before = cut - part.length - 1;
    if (digits < 3) {
      if (digits === 2 && before > 0 && shortGroupedId(raw.slice(0, before))) cut = before;
      break;
    }
    cut = before;
  }
  return raw.slice(0, cut);
}

// Two groups containing both a letter and a digit can be a short reference.
function shortGroupedId(raw: string): boolean {
  const groups = raw.split(/[ _+#·–./-]/);
  return groups.length === 2 && groups.every((g) => /[a-z]/i.test(g) && /\d/.test(g));
}

function labelledIds(text: string, out: Span[]): void {
  // Don't rescan a token at each label inside it (a long run of "DNI.").
  let readUntil = 0;
  for (const label of text.matchAll(LABELLED_ID_RE)) {
    const start = label.index + label[0].length;
    if (start < readUntil) continue;
    FIELD_START.lastIndex = start;
    if (FIELD_START.test(text)) continue;
    ID_TOKEN.lastIndex = start;
    const token = ID_TOKEN.exec(text)?.[0];
    if (!token) continue;
    readUntil = start + token.length;
    let end = readUntil;
    let digits = token.match(/\d/g)?.length ?? 0;
    if (!digits) continue;
    // Allow spaced groups ("AB12 3456", "123 45 6789") without absorbing
    // adjacent labels, dates or a copy count after a structured reference.
    while (text[end] === ' ' && end + 1 < start + ID_WINDOW && !DATED_REFERENCE.test(token)) {
      ID_GROUP.lastIndex = end + 1;
      const group = ID_GROUP.exec(text)?.[0];
      if (!group || !/\d/.test(group)) break;
      if (DATED_REFERENCE.test(group)) {
        out.push({ start: end + 1, end: ID_GROUP.lastIndex, kind: 'id', priority: PRIORITY.labelledReference });
        break;
      }
      if (/^(?:,\d+)?[ \t]*%/.test(text.slice(ID_GROUP.lastIndex, ID_GROUP.lastIndex + ID_WINDOW))) {
        if (text[ID_GROUP.lastIndex] !== ',' && /^\d{1,3}\.\d+$/.test(group)) break;
        const part = group.replace(/[./-]\d+(?:\.\d+)?$/, '');
        if (part !== group && /\d/.test(part)) {
          end += 1 + part.length;
          digits += part.match(/\d/g)!.length;
        }
        break;
      }
      AFTER_COUNT.lastIndex = ID_GROUP.lastIndex;
      if (digits >= 3 && /^\d{1,2}$/.test(group) && AFTER_COUNT.test(text)) break;
      end = ID_GROUP.lastIndex;
      digits += group.match(/\d/g)!.length;
    }
    const raw = text.slice(start, end);
    const file = FILE_EXTENSION.exec(text.slice(end, end + 7))?.index === 0;
    const value = file || raw.includes('_') ? fileReference(raw, digits, file) : raw;
    if (digits < 3 && !shortGroupedId(value)) continue;
    if (/^\d{1,2}:\d{2}$/.test(value)) continue;
    const priority = DATED_REFERENCE.test(value) ? PRIORITY.labelledReference : PRIORITY.labelledId;
    out.push({ start, end: start + value.length, kind: 'id', priority });
  }
}

export const contextDetector: Detector = {
  name: 'context',
  detect(text) {
    const out: Span[] = [];
    for (const m of text.matchAll(HONORIFIC_RE)) {
      const [s, e] = m.indices!.groups!.name as [number, number];
      // "Sr. García:" or "Dr. Mena." ends the name at punctuation the pattern may have taken.
      // So does a full stop after a word of three letters or more: "Dr. Okafor. Holloway agreed" is one name and a new sentence, "Dr. J. Orvane" one name.
      const name = text.slice(s, e).replace(/(?<=\p{L}{3})\.\s.*$/su, '').replace(/[.'’\-]+$/, '');
      if (name.split(/\s+/).every((w) => PARTICLES.has(w.toLowerCase()))) continue;
      out.push({ start: s, end: s + name.length, kind: 'person', priority: PRIORITY.honorific });
    }
    securityCodes(text, out);
    for (const m of text.matchAll(LOGIN_CUE)) {
      const [start, end] = m.indices!.groups!.value!;
      const value = text.slice(start, end);
      if (value.length >= 3 && !notName(value)) out.push({ start, end, kind: 'id', priority: PRIORITY.labelledId });
    }
    labelledIds(text, out);
    return out;
  },
};

export const amountDetector: Detector = {
  name: 'amount',
  detect(text) {
    return detectAmounts(text).filter((o) => o.minor < 10 ** MAX_AMOUNT_DIGITS).map((o) => ({
      start: o.start, end: o.end, kind: 'amount' as const, priority: PRIORITY.amount, meta: o,
    }));
  },
};

export const dateDetector: Detector = {
  name: 'date',
  detect(text, ctx) {
    return detectDates(text, ctx.dateOrder).map((d) => ({
      start: d.start, end: d.end, kind: 'date' as const, priority: PRIORITY.date, meta: d.occ,
    }));
  },
};

// ------------------------------------------------------------------ mail cues
// Where ordinary mail puts a name: after a greeting, on the line after a
// closing, after a label such as "Patient:", and before a legal suffix.

const phrases = (list: string): string => list.trim().split(/\s*\n\s*/).map(anyCase).join('|');

/** A capitalised word of a name, or an initial (`J.`). */
const CUE_WORD = String.raw`(?:\p{Lu}[\p{Ll}\p{Lu}\p{M}'’\-]*\p{L}|\p{Lu}\.)`;
const CUE_PARTICLE = String.raw`(?:(?:${NAME_PARTICLE})[ \t]+)`;
const cueRun = (most: number, word = CUE_WORD): string => String.raw`${word}(?:[ \t]+${CUE_PARTICLE}*${word}){0,${most - 1}}`;
const CUE_RUN_RE = new RegExp(cueRun(4), 'gu');
const TITLE_FIRST = new RegExp(String.raw`^(?:${HONORIFIC})(?![\p{L}])`, 'u');
/** Quote markers and indentation before the text of a line. */
const LINE_LEAD = /^[ \t]*(?:>[ \t]*)*/;

// Location labels stand on their own. A preposition also needs a date after the town.
export const LOCALITY = Object.freeze({ locality: true });
const CALENDAR_WORDS = new Set([...EN_MONTHS, ...ES_MONTHS, ...WEEKDAYS]);
const LOCATION_FIELDS = phrases('City\nTown\nOffice\nLocation\nCiudad\nLocalidad\nUbicación\nUbicacion');
const LOCATION_CUES = phrases('Oficina de\nOficina tributaria de\nRevenue office of\nTax office of\nAyuntamiento de\nLocated in\nEstamos en\nShips to\nClinic in\nObra en\nObra de');
const LOCALITY_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:(?<label>${LOCATION_FIELDS})[ \t]*:|${LOCATION_CUES}|(?<weak>${phrases('In\nFrom\nEn\nDesde')}))[ \t]+(?<town>${cueRun(4)})(?![\p{L}\p{N}])`,
  'gdu',
);

function localities(text: string, spans: Span[]): string[] {
  const out: string[] = [];
  let taken: Uint8Array | undefined;
  const dated = /[ \t]+(?:on|el)[ \t]+/iy;
  let dates: Set<number> | undefined;
  for (const m of text.matchAll(LOCALITY_RE)) {
    const [start, end] = m.indices!.groups!.town!;
    taken ??= coverage(spans, text.length);
    const town = m.groups!.town!;
    // A city label can distinguish a town from a person with the same name.
    // Weaker cues like "ships to" defer to an existing recipient.
    if (!m.groups!.label && covered(taken, start, end) && (m.groups!.weak || runWords(town).every(({ at }) => taken![start + at]))) continue;
    if (CALENDAR_WORDS.has(foldWord(town)) || !personRun(town)) continue;
    if (m.groups!.weak) {
      if (/^(?:Person|English|Spanish|Español|Inglés|Python|Windows|Chrome|Safari|Firefox|Edge)$/i.test(town)) continue;
      const context = text.slice(Math.max(0, m.index - 120), m.index);
      if (!/\b(?:meeting|conference|event|workshop|course|seminar|open day|sign-in|login|request|reunión|jornada|congreso|taller|evento|curso|sesión|solicitud)\b/iu.test(context)) continue;
      dated.lastIndex = end;
      if (!dated.test(text)) continue;
      dates ??= new Set(spans.filter((s) => s.kind === 'date').map((s) => s.start));
      if (!dates.has(dated.lastIndex)) continue;
    }
    if (!/\b(?:remote|remotely|online|virtual|main|closed|open|headquarters|legal|finance|marketing|room|suite|required|office|recursos|resources|hybrid|zoom|building|engineering|correos|empleo)\b/iu.test(town)) {
      out.push(town);
    }
  }
  return out;
}

// Look after the other mentions so "ships to" cannot take a recipient's name.
// Scan once per text for all the towns, including unlabelled copies.
function repeatLocalities(texts: string[], found: Span[][]): void {
  const values = texts.flatMap((text, i) => localities(text, found[i]!));
  if (!values.length) return;
  const towns = [...new Set(values.map((v) => skeleton(v).text))];
  const find = alternativesMatcher(towns.sort((a, b) => b.length - a.length).map(literalAtoms), BEFORE, AFTER, 'u');
  texts.forEach((text, i) => {
    const sk = skeleton(text);
    const copies: Span[] = [];
    const spans = found[i]!;
    let next = 0;
    for (const [a, b] of find(sk.text)) {
      const start = sk.from[a]!;
      const end = pastMarks(text, sk.from[b - 1]! + 1);
      if (lowerCased(text.slice(start, end))) continue;
      // Keep explicitly cued names. A bare mention or a known surname
      // inside a longer town can yield to the place.
      while (next < spans.length && spans[next]!.end <= start) next++;
      let j = next;
      while (j < spans.length && spans[j]!.start < end) j++;
      if (spans.slice(next, j).some((hit) => hit.kind !== 'person' || hit.start < start || hit.end > end
        || (hit.priority !== PRIORITY.mention && hit.priority !== PRIORITY.known))) continue;
      copies.push({ start, end, kind: 'place', priority: PRIORITY.known, meta: LOCALITY });
    }
    if (copies.length) found[i] = resolveSpans([...found[i]!, ...copies]);
  });
}

// AND in an upper-case document separates recipients.
const RECIPIENT_NAME = new RegExp(cueRun(6, String.raw`(?<![\p{L}\p{M}])(?!${anyCase('and')}\b|${NAME_BOUNDARY})${CUE_WORD}`), 'gu');
const RECIPIENT_JOIN = String.raw`(?:,?[ \t]+(?:[yYeE](?:[ \t]+(?:[aA]|[dD][eE]))?|${anyCase('and')})[ \t]+|,[ \t]*)`;
const RECIPIENT_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:(?:${anyCase('emitid')}|${anyCase('expedid')})[aoAO][sS]?[ \t]+[aA](?:[ \t]+(?:${anyCase('favor de')}|${anyCase('nombre de')}))?|${anyCase('issued to')})(?:[ \t]*:[ \t]*|[ \t]+)(?<name>${RECIPIENT_NAME.source}(?:${RECIPIENT_JOIN}${RECIPIENT_NAME.source}){0,5})(?![\p{L}\p{N}])`,
  'gdu',
);

const GREETING_RE = new RegExp(
  String.raw`^(?:${phrases(`
    Dear
    Hi
    Hello
    Hey
    Hiya
    Good morning
    Good afternoon
    Good evening
    Hola
    Buenos días
    Buenos dias
    Buenas tardes
    Buenas noches
    Buenas
  `)}|[Ee]stimad[oa](?:\/[oa])?|[Qq]uerid[oa](?:\/[oa])?)(?:[ \t]*,)?[ \t]+(?<name>${cueRun(3)}(?:(?:[ \t]*,[ \t]*|[ \t]+(?:and|y|&)[ \t]+)${cueRun(3)}){0,3})(?=[ \t]*(?:[,:;!.]|$))`,
  'du',
);

const CLOSING = phrases(CLOSINGS);
// Lines are trimmed at the end, and no two space runs sit side by side: `[ \t]*[,.]?[ \t]*` rereads a long run from each of its positions.
const CLOSING_LINE_RE = new RegExp(String.raw`^(?:${CLOSING})(?:[ \t]*[,.!])?$`, 'u');
/** A closing and the name on one line: `Un saludo, Wenceslao Tamames, Ayuntamiento`. */
const CLOSING_NAME_RE = new RegExp(String.raw`^(?:${CLOSING})[ \t]*,[ \t]*(?<name>${cueRun(4)})(?=[ \t]*(?:[,.]|$))`, 'du');
/** A job title after a sign-off name and a comma: `CEO`, `Head of Sales`, `Directora Financiera`, `Responsable de Administración`. */
const SIGN_TITLE = String.raw`\p{Lu}[\p{L}\p{M}&/.'’\-]*(?:[ \t]+[\p{L}][\p{L}\p{M}&/.'’\-]*){0,5}`;
/** A line that is only a name, as a sign-off writes it, maybe with a job title after a comma (`Odette Ashworth, CEO`). */
const NAME_LINE_RE = new RegExp(String.raw`^(?<name>${cueRun(4)})(?:[ \t]*[.,]|[ \t]*,[ \t]*${SIGN_TITLE})?$`, 'du');

const PERSON_LABEL_RE = new RegExp(
  String.raw`^(?:${phrases(`
    Name
    Full name
    Patient
    Patient name
    Account holder
    Customer
    Client
    Contact
    Contact person
    Attn
    Attention
    Nombre
    Nombre completo
    Nombre y apellidos
    Titular
    A/A
    Paciente
    Cliente
    Contacto
    Persona de contacto
  `)})[ \t]*[:.][ \t]*(?<name>${cueRun(4)}(?:,[ \t]+${cueRun(3)})?)(?=[ \t]*(?:[,;|(]|$))`,
  'du',
);
const MAIL_NAME_RE = new RegExp(
  String.raw`^(?:[Ff]rom|[Tt]o|[Cc][Cc]|[Dd]e|[Pp]ara):[ \t]*(?<name>${cueRun(4)}(?:,[ \t]+${cueRun(3)})?)(?=[ \t]*(?:\[mailto:|$))`,
  'du',
);
const ORG_LABEL_RE = new RegExp(String.raw`^(?:${phrases(`
  Company
  Company name
  Organisation
  Organization
  Employer
  Empresa
  Razón social
  Razon social
`)})[ \t]*:[ \t]*`, 'u');

/** A legal suffix as a company writes it, in its own case. */
const LEGAL = String.raw`(?:Ltd\.?|LTD\.?|Limited|LIMITED|L\.?L\.?C\.?|LLP|Inc\.?|INC\.?|GmbH|GMBH|PLC|Plc|Corp\.?|CORP\.?|Co\.|S\.L\.U\.?|S\.L\.?|S\.A\.U\.?|S\.A\.?|SLU|SL|SAU|SA|B\.V\.?|BV)`;
/** A word of a company name: capitalised, all capitals, or written with digits or an ampersand (`H&M`). */
const ORG_TOKEN = String.raw`\p{Lu}[\p{L}\p{M}\p{N}'’&\-]*`;
const ORG_JOIN = String.raw`(?:&|and|y|e|de|del|la|las|los|of|the|for|el)`;
const orgRun = (most: number): string => String.raw`${ORG_TOKEN}(?:[ \t]+(?:${ORG_JOIN}[ \t]+){0,2}${ORG_TOKEN}){0,${most - 1}}`;
/** The gap before a legal suffix: spaces, a comma, or both (`Acme, Inc.`), read one way only. */
const LEGAL_GAP = String.raw`(?:[ \t]+(?:,[ \t]*)?|,[ \t]*)`;
/** A capitalised run that ends in a legal suffix, anywhere in the text. */
const LEGAL_RUN_RE = new RegExp(String.raw`(?<![\p{L}\p{N}\p{M}_&'’\-])(?<run>${orgRun(6)})${LEGAL_GAP}${LEGAL}(?![\p{L}\p{N}\p{M}_])`, 'gdu');
/** A line that is only a company name: capitalised words, joining words, maybe a legal suffix. */
const ORG_LINE_RE = new RegExp(String.raw`^(?<run>${orgRun(6)}(?:${LEGAL_GAP}${LEGAL})?)$`, 'du');
const LEGAL_END_RE = new RegExp(String.raw`(?:^|[ \t,])${LEGAL}$`, 'u');

/**
 * Words that are not a name where a name is expected: role and group words
 * (`Hi team`, `Dear Customer`, a sign-off of `Accounts`), function words,
 * greetings and sentence openers. Folded, lower case. Built on first use: the
 * stop lists it reads are defined further down.
 */
let notNameWords: Set<string> | undefined;
const foldWord = (w: string): string => skeleton(foldLookalikes(w)).text.replace(/[.'’]+$/u, '');
function notName(word: string): boolean {
  notNameWords ??= new Set([
    ...ROLE_WORDS, ...FUNCTION_WORDS.en, ...FUNCTION_WORDS.es, ...NAME_STOP, ...PARTICLES,
    ...`
      all everyone everybody team teams there folks guys sir sirs madam madame mam customer customers client clients
      colleague colleagues friend friends member members user users partner partners valued subscriber subscribers
      reader readers patient patients parent parents resident residents neighbour neighbours neighbor neighbors
      student students applicant applicants candidate hiring manager managers department committee board staff world
      both you again people ladies gentlemen gents mum mom dad
      todos todas equipo cliente clientes amigo amigos amiga amigas companero companeros companera companeras socio
      socios senores senoras usuario usuarios vecino vecinos familia
      sent enviado iphone android mobile movil
      accounts reception recepcion front desk administracion comercial operations director directora purchasing
      compras ventas service services care departamento atencion
      unknown none pending same yes tbd
      regarding attached attaching invoice invoices quote quotes contact call email pay paid send
      payment payments supplier company account order ref reference total amount due also
      sobre segun adjunto adjuntamos factura facturas presupuesto proveedor empresa pago llama contacta importe
      via per
    `.trim().split(/\s+/),
  ].map(foldWord));
  return notNameWords.has(foldWord(word));
}

/** The words of a run, with their offsets in the run. */
const runWords = (run: string): Array<{ word: string; at: number }> => [...run.matchAll(/\S+/gu)].map((m) => ({ word: m[0], at: m.index }));
const JOIN_WORD = new RegExp(String.raw`^${ORG_JOIN}$`, 'u');
const LEGAL_WORD = new RegExp(String.raw`^${LEGAL}$`, 'u');
const isJoin = (w: string): boolean => JOIN_WORD.test(w) || PARTICLES.has(w);
const isLegal = (w: string): boolean => LEGAL_WORD.test(w);

/** Whether `run`, a capitalised run where a name is expected, reads as a person: no role, group or common word in it. */
function personRun(run: string): boolean {
  return runWords(run).every(({ word }) => CUE_PARTICLE_WORD.test(word) || !notName(word));
}
const CUE_PARTICLE_WORD = new RegExp(`^(?:${NAME_PARTICLE})$`, 'iu');

/**
 * Whether `run` reads as a company: a company word or a legal suffix, and at
 * least one word that is neither, so `Support Team` and `Dental Clinic` are not one.
 */
function orgRunOk(run: string): boolean {
  if (!ORG_WORD.test(run) && !LEGAL_END_RE.test(run)) return false;
  return runWords(run).some(({ word }) => !isJoin(word) && !isLegal(word) && !ORG_WORD.test(word) && !notName(word));
}

const lineSpans = (text: string): Array<{ start: number; content: string; at: number }> => {
  const out: Array<{ start: number; content: string; at: number }> = [];
  let start = 0;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const lead = LINE_LEAD.exec(line)?.[0].length ?? 0;
    // `trimEnd` and not a pattern: `/[ \t]+$/` rereads a long run of spaces from each of its positions.
    out.push({ start, content: line.slice(lead).trimEnd(), at: start + lead });
    start += raw.length + 1;
  }
  return out;
};

/**
 * Names where ordinary mail puts them. At the start of a line, a greeting
 * before one to three capitalised words (`Dear Margaret,`, `Hola Belén:`) and
 * a label before a name (`Patient: Priya Raman`) or a company
 * (`Company: Finchley Dental Ltd`). The line after a closing (`Kind regards,`),
 * or the line after that when the first is blank, holding only one to four
 * capitalised words, maybe with a job title after a comma (`Odette Ashworth, CEO`), is a person, or a company when
 * they carry a company word, and the first of the next three lines holding
 * only a company name is a company, unless a blank line comes first. Anywhere in the text, a capitalised run
 * before a legal suffix (`Moorcroft Joinery Ltd.`) is a company, without the
 * common words that open its sentence (`Regarding`). Group, role and common
 * words keep a greeting, sign-off or label from counting (`Hi team`,
 * `Dear Customer`, `Regards,` then `Accounts`).
 */
/** What a capitalised run where a name is expected is: a person, a company, or nothing. */
function namedKind(run: string): 'person' | 'org' | null {
  if (ORG_WORD.test(run) || LEGAL_END_RE.test(run)) return orgRunOk(run) ? 'org' : null;
  return personRun(run) ? 'person' : null;
}

export const cueDetector: Detector = {
  name: 'cues',
  detect(text) {
    const out: Span[] = [];
    const add = (start: number, run: string, kind: 'person' | 'org'): void => {
      if (run.length < 2) return;
      out.push({ start, end: start + run.length, kind, priority: PRIORITY.cue });
    };
    const named = (start: number, run: string): void => {
      const kind = namedKind(run);
      if (kind) add(start, run, kind);
    };
    for (const m of text.matchAll(RECIPIENT_RE)) {
      const names = [...m.groups!.name!.matchAll(RECIPIENT_NAME)];
      for (const name of names) {
        const start = m.indices!.groups!.name![0] + name.index;
        // A field label can be part of the capitalised run, with its value just beyond it.
        const field = NEXT_FIELD.exec(text.slice(start, start + name[0].length + 32));
        const run = name[0].slice(0, field?.index).trimEnd();
        if (!/\s/.test(run) && (names.length === 1 || /,[ \t]*$/.test(m.groups!.name!.slice(0, name.index)))) continue;
        if (TITLE_FIRST.test(run) || /\b(?:resources|citizens|departments?|recursos|ciudadanos|hacienda|dirección|petición)\b/i.test(run)) continue;
        named(start, run);
      }
    }
    const lines = lineSpans(text);
    lines.forEach((line, i) => {
      const c = line.content;
      if (c === '') return;
      for (const re of [GREETING_RE, PERSON_LABEL_RE, CLOSING_NAME_RE, MAIL_NAME_RE]) {
        const m = re.exec(c);
        if (!m) continue;
        const [s] = m.indices!.groups!.name as [number, number];
        if (re === MAIL_NAME_RE && personTokens(m.groups!.name as string).length < 2) continue;
        // A greeting may name several people: `Hi Ana, Luis and Marta,`.
        for (const r of (m.groups!.name as string).matchAll(CUE_RUN_RE)) {
          // A title opens a name the context detector already reads (`Dear Dr. Tate`).
          if (TITLE_FIRST.test(r[0])) continue;
          named(line.at + s + r.index, r[0]);
        }
      }
      const org = ORG_LABEL_RE.exec(c);
      if (org) {
        const rest = c.slice(org[0].length);
        const m = ORG_LINE_RE.exec(rest.replace(/[.,;]$/, (p) => (LEGAL_END_RE.test(rest) ? p : '')));
        if (m && runWords(m.groups!.run as string).some(({ word }) => !isJoin(word) && !isLegal(word) && !notName(word))) {
          add(line.at + org[0].length, m.groups!.run as string, 'org');
        }
      }
      if (!CLOSING_LINE_RE.test(c)) return;
      // The name sits on the next line, or after one blank line (`Kind regards,`, a blank line, `Priya Raman`).
      const n = lines[i + 1]?.content === '' ? i + 2 : i + 1;
      const next = lines[n];
      if (!next) return;
      const signature = next.content.replace(/^--[ \t]+/, '');
      const prefix = next.content.length - signature.length;
      const [person, company] = signature.split(/[ \t]+\|[ \t]+/u, 2);
      const who = NAME_LINE_RE.exec(person!);
      if (!who) return;
      named(next.at + prefix, who.groups!.name as string);
      if (company && ORG_LINE_RE.test(company) && orgRunOk(company)) add(next.at + prefix + signature.lastIndexOf(company), company, 'org');
      for (const after of lines.slice(n + 1, n + 4)) {
        if (after.content === '') break;
        const m = ORG_LINE_RE.exec(after.content);
        if (m && orgRunOk(m.groups!.run as string)) {
          add(after.at, m.groups!.run as string, 'org');
          break;
        }
      }
    });
    // The words the text writes in lower case, addresses aside, so `finchley` in a host does not make `Finchley` an ordinary word.
    let lower: Set<string> | undefined;
    for (const m of text.matchAll(LEGAL_RUN_RE)) {
      const [s] = m.indices!.groups!.run as [number, number];
      const words = runWords(m.groups!.run as string).map((w) => ({ ...w, at: w.at + s }));
      // "Microsoft Corp and Google LLC": a suffix inside the run ends one company and starts the next.
      let from = 0;
      words.forEach((w, k) => {
        if (k === words.length - 1 || !isLegal(w.word)) return;
        legalRun(words.slice(from, k + 1), w.at + w.word.length);
        from = k + 1;
      });
      legalRun(words.slice(from), m.index + m[0].length);
    }
    /** One company before a legal suffix: `words` the run before `end`, the suffix included or not. */
    function legalRun(words: Array<{ word: string; at: number }>, end: number): void {
      // "Priya Raman of Finchley Dental Ltd": a joining word with two words or more after it starts the company.
      for (let k = words.length - 3; k > 0; k--) {
        if (/^(?:of|de|del|for)$/u.test((words[k] as { word: string }).word)) {
          words = words.slice(k + 1);
          break;
        }
      }
      // The words that open the sentence, not the name: "Regarding", "Thanks", "Our", or a word that starts
      // the sentence and that the text also writes in lower case.
      while (words.length > 1) {
        const w = words[0] as { word: string; at: number };
        if (!isJoin(w.word) && !notName(w.word) && !(opensSentence(text, w.at) && (lower ??= lowerWords(text)).has(w.word.toLowerCase()))) break;
        words = words.slice(1);
      }
      while (words.length && isJoin((words[0] as { word: string }).word)) words = words.slice(1);
      if (words.length === 0) return;
      const start = (words[0] as { at: number }).at;
      const run = text.slice(start, end);
      if (!runWords(run).some(({ word }) => !isJoin(word) && !isLegal(word) && !notName(word))) return;
      add(start, run, 'org');
      // An earlier unit can claim a leading letter ("esc. B"). Keep the
      // company after it eligible if that longer reading loses.
      if (words.length > 1 && words[0]!.word.length === 1) {
        const rest = words[1]!.at;
        add(rest, text.slice(rest, end), 'org');
      }
    }
    return out;
  },
};

/** The words `text` writes all in lower case, outside its emails and URLs. */
function lowerWords(text: string): Set<string> {
  const prose = text.replace(EMAIL_RE, ' ').replace(URL_RE, ' ');
  return new Set((prose.match(/[\p{L}\p{M}\p{N}_]+/gu) ?? []).filter((w) => w === w.toLowerCase()));
}

/** Whether the word at `at` starts the text, a line or a sentence: only spaces, quote markers or opening marks before it. */
function opensSentence(text: string, at: number): boolean {
  let i = at - 1;
  while (i >= 0 && /[ \t>"“«(¿¡*•\-]/u.test(text[i] as string)) i--;
  return i < 0 || /[\n.!?:]/u.test(text[i] as string);
}

/**
 * Postal addresses as `place` spans (see `detectAddresses`), and the line above
 * the street of a labelled block (`Ship to`) as the person or company it names.
 */
export const addressDetector: Detector = {
  name: 'address',
  detect(text) {
    const { places, streets, recipients, inferred, fields } = detectAddresses(text);
    // A number alone under a street is weaker evidence than an ID match.
    const out: Span[] = [...places, ...streets].map(([start, end]) => ({
      start, end, kind: 'place', priority: inferred.has(start) ? PRIORITY.id - 1 : PRIORITY.address,
    }));
    for (const [start, end] of fields) out.push({ start, end, kind: 'id', priority: PRIORITY.id - 1 });
    for (const [start, end] of recipients) {
      const kind = namedKind(text.slice(start, end));
      if (kind && end - start >= 2) out.push({ start, end, kind, priority: PRIORITY.cue });
    }
    return out;
  },
};

/** Explicit vCard blocks disambiguate N, FN and ADR from prose labels. */
const vcardDetector: Detector = {
  name: 'vcard',
  detect(text) {
    if (!/BEGIN:VCARD/i.test(text)) return [];
    const out: Span[] = [];
    let inCard = false;
    for (const { content, at } of lineSpans(text)) {
      if (/^BEGIN:VCARD$/i.test(content)) { inCard = true; continue; }
      if (/^END:VCARD$/i.test(content)) { inCard = false; continue; }
      if (!inCard) continue;
      const field = /^(N|FN|ADR)(?:;[^:\r\n]+)?:(.*)$/id.exec(content);
      if (!field) continue;
      const [start, end] = field.indices![2]!;
      if (field[1]!.toUpperCase() === 'ADR') {
        // The seventh field is the country. The first six are private.
        let offset = at + start;
        for (const piece of field[2]!.split(/(?<!\\);/).slice(0, 6)) {
          if (piece.length > 1) out.push({ start: offset, end: offset + piece.length, kind: 'place', priority: PRIORITY.address });
          offset += piece.length + 1;
        }
      } else if (end - start > 1 && /\p{L}/u.test(field[2]!)) {
        out.push({ start: at + start, end: at + end, kind: 'person', priority: PRIORITY.displayName });
      }
    }
    return out;
  },
};

export const builtinDetectors: Detector[] = [
  urlDetector, emailDetector, ibanDetector, typedIdDetector, phoneDetector, amountDetector, dateDetector,
  contextDetector, idDetector, cueDetector, addressDetector, vcardDetector,
];

// ---------------------------------------------------------------- known values



export function personTokens(value: string): string[] {
  return value.split(/[\s,]+/).filter(Boolean);
}

/**
 * The words of a person's name that the leak check looks for alone. A particle
 * is not one, and neither is a word the name writes in lower case between two
 * capitalised ones: the `from` of `Anna from Notion` joins the name as `de`
 * joins `Ana de la Cruz`, and every text writes it. A lower-case word that
 * starts or ends the name (`Dana mercer`, `dana mercer`) stays one.
 */
export function nameWords(value: string): string[] {
  const toks = personTokens(value);
  const capital = toks.map((t) => /^\p{Lu}/u.test(t));
  const firstCapital = capital.indexOf(true);
  const lastCapital = capital.lastIndexOf(true);
  return toks.filter((t, i) => !PARTICLES.has(t.toLowerCase()) && !(firstCapital < i && i < lastCapital && lowerCased(t)));
}

export function personForms(value: string): string[] {
  const toks = personTokens(value).slice(0, 6);
  // The value as given is always a form: a known "Al" or "De" is a name, whatever the stop lists say.
  const forms = new Set<string>(toks.length ? [toks.join(' ')] : []);
  for (let i = 0; i < toks.length; i++) {
    for (let j = i; j < toks.length; j++) {
      const parts = toks.slice(i, j + 1);
      if (parts.every((p) => PARTICLES.has(p.toLowerCase()))) continue;
      if (PARTICLES.has((parts[0] as string).toLowerCase())) continue;
      if (PARTICLES.has((parts[parts.length - 1] as string).toLowerCase())) continue;
      const form = parts.join(' ');
      // A part alone needs three letters, or two in a script without word spaces.
      if (parts.length === 1 && form.length < 3 && !(form.length === 2 && unspaced(form[0]))) continue;
      // A stop word alone ("Hola" of "Hola Smith") is found as written or in capitals: see `knownParts`.
      if (parts.length === 1 && toks.length > 1 && NAME_STOP.has(form.toLowerCase())) continue;
      forms.add(form);
    }
  }
  return [...forms];
}

/** Whether every word of `value` is a particle or stop word ("Al", "De La"): such a known value matches only as written or in capitals. */
export function stopWordValue(value: string): boolean {
  const toks = personTokens(value);
  return toks.length > 0 && toks.every((t) => PARTICLES.has(t.toLowerCase()) || NAME_STOP.has(t.toLowerCase()));
}

const asWritten = (s: string): string =>
  foldLookalikes(s).normalize('NFD').replace(/[\p{M}\u200b-\u200d\u2060\ufeff]/gu, '').replace(/\s+/gu, ' ').trim();

/** Whether `slice` writes the stop-word value `value` as given or in capitals ("Al" or "AL", never "al"), ignoring marks and hidden characters. */
export function writtenAs(slice: string, value: string): boolean {
  const s = asWritten(slice);
  // Capitals are taken before the fold: a Cyrillic `\u0432` stays as it is and its capital folds to `B`.
  return s === asWritten(value) || s === asWritten(value.toUpperCase());
}

const flexDigits = (digits: string): string[] => flexAtoms([...digits], String.raw`[\s.\-()]*`);

function knownForms(k: KnownValue): { forms: string[]; digits?: boolean } {
  const v = k.value.trim();
  switch (k.kind) {
    case 'person':
      return { forms: personForms(v) };
    case 'org': {
      const core = v.replace(ORG_SUFFIX, '').trim();
      return { forms: core.length >= 3 && core !== v ? [v, core] : [v] };
    }
    default:
      return { forms: [v] };
  }
}

const HANGUL_ANY = /\p{scx=Hangul}/u;

/** Kinds with a fake for a value of one letter of a script without word spaces. */
const ONE_LETTER_KINDS: ReadonlySet<string> = new Set<KnownKind>(['person', 'org', 'place', 'domain']);

const KNOWN_KINDS: ReadonlySet<string> = new Set<KnownKind>(['person', 'org', 'email', 'domain', 'phone', 'place', 'id']);

/**
 * Why `k` cannot be a known value, as the words that follow `known entry N`
 * in the error, or undefined when it can. A pair from an earlier turn that
 * has a fault is not looked for again: see `blindTexts`.
 */
export function knownFault(k: KnownValue): string | undefined {
  const raw: unknown = (k as { kind?: unknown } | null)?.kind;
  if (typeof raw !== 'string' || !KNOWN_KINDS.has(raw)) return `has a kind blind does not know; use one of ${[...KNOWN_KINDS].join(', ')}`;
  const kind = raw;
  if (typeof k.value !== 'string') return `(${kind}) has a value that is not a string`;
  // What the matcher sees: no accents, marks or zero-width characters.
  const v = skeleton(foldLookalikes(k.value)).text.trim();
  if (v === '') return `(${kind}) is empty or only spaces; give the value to find`;
  const chars = [...v];
  const short = chars.length === 1 && !unspaced(chars[0] as string);
  const noDigits = kind === 'phone' && v.replace(/\D/g, '').length < 2;
  if (short || noDigits) return `(${kind}) is too short to find or check; give at least two characters`;
  if (chars.length === 1 && !ONE_LETTER_KINDS.has(kind)) return `(${kind}) is one character, which has no ${kind} fake; give at least two characters`;
  // The id fake rewrites the ASCII letters and digits of the value as written; the email fake rewrites both sides of its @.
  if (kind === 'id' && !/[A-Za-z0-9]/.test(k.value)) return '(id) has no ASCII letter or digit, which an id fake needs; give it as another kind';
  if (kind === 'email' && !/[^@\s]@[^@\s]/.test(k.value)) return '(email) has no @ with text on both sides, which an email fake needs; give the whole address';
  return undefined;
}

/**
 * Throws when a known entry is one the matcher cannot find and the leak check
 * cannot enforce, or one no fake can stand for: a kind outside `KnownKind`, a
 * value that is not a string, an empty or whitespace-only value, a single
 * character, a phone with fewer than two digits, an id with no ASCII letter
 * or digit (`日本`), or an email without an `@` that has text on both sides.
 * One letter of a script without word spaces (`华`) is a `person`, `org`,
 * `place` or `domain` like any other and is matched as a substring; as an
 * `email` or `id` it is refused,
 * since neither has a fake for one letter. The error names the entry's index
 * and, when it is one of the library's kinds, its kind, never its value or a
 * kind the caller made up.
 *
 * Returns the entries the matcher enforces only in part (see `UnenforcedKnown`):
 * a value made only of stop words, a full name with a one-letter Latin part
 * (`O` of `O Li`), and a full name with a part on the stop list that it writes
 * capitalised, and a value starting in Hangul with fewer than three syllables
 * (`지원`), found only where a word starts. A part the name writes in lower case
 * (`de` of `Ana de la Cruz`) is not looked for bare at all and is not listed.
 */
export function checkKnown(known: KnownValue[]): UnenforcedKnown[] {
  const unenforced: UnenforcedKnown[] = [];
  known.forEach((k, i) => {
    const fault = knownFault(k);
    if (fault) throw new BlindError('invalid-known', `blind: known entry ${i} ${fault}`);
    const toks = personTokens(k.value);
    if (stopWordValue(k.value)) unenforced.push({ kind: k.kind, index: i, reason: 'stop-word' });
    else if (k.kind === 'person' && toks.length > 1 && toks.some(oneLetterPart)) unenforced.push({ kind: k.kind, index: i, reason: 'one-letter-part' });
    else if (k.kind === 'person' && toks.length > 1 && toks.some((t) => knownPart(t) && stopWordValue(t))) unenforced.push({ kind: k.kind, index: i, reason: 'stop-word-part' });
    // Only a value with a Hangul letter can have a form whose skeleton starts in Hangul.
    else if (HANGUL_ANY.test(k.value) && knownForms(k).forms.some((f) => hangulAtWordStartOnly(skeleton(foldLookalikes(f)).text.trim()))) unenforced.push({ kind: k.kind, index: i, reason: 'hangul-inside-word' });
  });
  return unenforced;
}

/** Marks, hidden characters, and the vowel and final jamo of a Hangul syllable written as separate jamo. */
const TRAILING_MARK = /[\p{M}\u200b-\u200d\u2060\ufeff\u1161-\u1175\u11a8-\u11c2]/u;

/** `end`, a span end in `text` mapped back from a skeleton, moved past the marks the skeleton dropped. */
function pastMarks(text: string, end: number): number {
  while (end < text.length && TRAILING_MARK.test(text[end] as string)) end++;
  return end;
}

/**
 * Matches the owner's known values: case-insensitive, whole word, except a
 * value made only of stop words or particles ("Al", "De"), which matches as
 * written or in capitals, so "Al" is found in "Al" and "AL" and the Spanish
 * word in "fue al banco" stays. Names, orgs
 * and places are matched on a skeleton of the text (no accents, no combining
 * marks, no zero-width characters), so spelling variants find the same name.
 * Next to a letter of a script without word spaces (Chinese, Japanese) a
 * value is matched as a plain substring, a Korean value as `wordEdges`
 * says, and a Hebrew or Arabic value also behind a glued prefix (see `edged`),
 * which stays outside the span. Throws on a value it cannot match:
 * see `checkKnown`.
 */
export function knownDetector(known: KnownValue[]): Detector {
  return knownMatcher(known, true);
}

/** The `meta` of a name or company only `carriedDetector` found, so the leak check counts it as that detector does. */
export const CARRIED_NAME = Object.freeze({ carried: true });

/** All in lower case, in a script that has letter case. */
export const lowerCased = (text: string): boolean => text === text.toLowerCase() && text !== text.toUpperCase();

/**
 * Matches the values an earlier turn found, the way `knownDetector` matches
 * the owner's, with one difference: a name or a company is found again only
 * where it is written with a capital. A value in `known` is one the owner
 * named, and counts in any letter case. A value blind found by itself is a
 * word in some text, and the same word in lower case later on is as likely an
 * ordinary word: `work`, `home` and `will`, once a sender was called `Work
 * From Home` or `Will Harrow`. Addresses, hosts and ids are found in any case.
 */
export function carriedDetector(carried: KnownValue[]): Detector {
  return knownMatcher(carried, true, true);
}

/**
 * `knownDetector` that compiles and runs every entry's pattern on every text,
 * as it did before the prefilter. Kept so a test can show the two find the
 * same spans; blind never uses it.
 */
export function everyKnownDetector(known: KnownValue[]): Detector {
  return knownMatcher(known, false);
}

/**
 * Where a known entry's prefilter keys are looked for: the skeleton of the text
 * (names, orgs, places, matched there with the `u` flag), the text with ASCII
 * letters in lower case (`asciiKeyText`, for values matched with `iu`), or the
 * digits of the text with phone separators taken out.
 */
type KeySpace = 'skel' | 'ascii' | 'digits';

interface KnownEntry {
  kind: KnownKind;
  skel: boolean;
  exact: string | undefined;
  /** A carried name or company: a match all in lower case is skipped, and a span says where it came from. */
  cased: boolean;
  /** The entry's matcher, compiled on first use. */
  find: () => (text: string) => Array<[number, number]>;
  space: KeySpace;
  /** Strings one of which every match contains, in `space`; null when the entry has none and is tried on every text. */
  keys: string[] | null;
}

const PHONE_SEP = /[\s.\-()]/g;

/**
 * `text` with each ASCII letter in lower case, the two other letters a pattern
 * with the `iu` flags matches to an ASCII letter (long s, Kelvin sign) as that
 * letter, and every other non-ASCII code unit as U+FFFF, which no key holds.
 * Same length as `text`. Where an ASCII run of a value matches with `iu`, its
 * lower case is written here.
 */
export function asciiKeyText(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) out += c >= 0x41 && c <= 0x5a ? String.fromCharCode(c + 32) : text[i];
    else out += c === 0x17f ? 's' : c === 0x212a ? 'k' : '\uffff';
  }
  return out;
}

/** The longest of `pieces`, or null when they are all empty. */
const longest = (pieces: string[]): string | null => pieces.reduce<string | null>((a, p) => (p && (!a || p.length > a.length) ? p : a), null);

/**
 * One `known` value ready to match: its pattern, compiled on first use, and the
 * keys that tell the prefilter whether a text can hold it. A phone's keys are its
 * digits, with and without a country code; a name, company or place's are the
 * longest run of each form without whitespace, on the skeleton; any other kind's
 * are the longest ASCII run of each form, in lower case. A form with no key leaves
 * the entry without keys, so it is tried on every text.
 */
function knownEntry(k: KnownValue, carried: boolean): KnownEntry {
  const textual = k.kind === 'person' || k.kind === 'org' || k.kind === 'place';
  const cased = carried && (k.kind === 'person' || k.kind === 'org' || (k.kind === 'place' && 'locality' in k && k.locality === true));
  const lazy = (make: () => (text: string) => Array<[number, number]>): (() => (text: string) => Array<[number, number]>) => {
    let m: ((text: string) => Array<[number, number]>) | undefined;
    return () => (m ??= make());
  };
  if (k.kind === 'phone') {
    const digits = foldLookalikes(k.value).replace(/\D/g, '');
    const keys = [digits];
    for (let n = 3; n >= 1; n--) {
      if (COUNTRY_CODES.has(digits.slice(0, n)) && digits.length - n >= 7) {
        keys.push(digits.slice(n));
        break;
      }
    }
    const find = lazy(() => {
      const alts = keys.map(flexDigits);
      // `(?:(?:\+|00)[ ]?)?(?:a1|a2)`, written out in the order the engine tries it.
      const lead = String.raw`(?:\+|00)`;
      const withLead = (prefix: string): string[][] => alts.map((a) => [prefix, ...a]);
      return alternativesMatcher([...withLead(`${lead}[ ]`), ...withLead(lead), ...alts], String.raw`(?<![\d])`, String.raw`(?![\d])`, 'iu');
    });
    // Every match writes the digits of one alternative with only separators between them.
    return { kind: k.kind, skel: false, exact: undefined, cased, find, space: 'digits', keys };
  }
  // Build patterns and prefilter keys in the same form as detection input.
  const values = knownForms(k)
    .forms.slice()
    .sort((a, b) => b.length - a.length)
    .map((f) => {
      const folded = foldLookalikes(f);
      return textual ? skeleton(folded).text : stripInvisible(folded).normalize('NFC');
    });
  const find = lazy(() => alternativesMatcher(values.map((v) => (v ? edged(v, spacedAtoms(v), k.kind === 'id') : [])), '', '', textual ? 'u' : 'iu'));
  const exact = stopWordValue(k.value) ? k.value : undefined;
  // `spacedAtoms` matches every character but whitespace as written, so each match holds every
  // run of the value without whitespace. With `iu`, only its runs of ASCII are compared, in lower case.
  const keys: string[] = [];
  for (const v of values.filter(Boolean)) {
    const runs = v.split(/\s+/);
    const key = textual ? longest(runs) : longest(runs.flatMap((r) => r.split(/[^\0-\x7f]+/)).map((r) => r.toLowerCase()));
    if (key === null) return { kind: k.kind, skel: textual, exact, cased, find, space: textual ? 'skel' : 'ascii', keys: null };
    keys.push(key);
  }
  return { kind: k.kind, skel: textual, exact, cased, find, space: textual ? 'skel' : 'ascii', keys };
}

/**
 * The detector over `known`. With `filtered`, an entry's pattern runs only on a
 * text that holds one of its keys; without it, every entry runs on every text.
 * Both push the spans in the order of `known`.
 */
function knownMatcher(known: KnownValue[], filtered: boolean, carried = false): Detector {
  checkKnown(known);
  const entries = known.map((k) => knownEntry(k, carried));
  const span = (c: KnownEntry, start: number, end: number): Span => {
    // An inferred town carried into a new turn is a bare mention. A fresh
    // person or company cue can supply a longer name containing that town.
    if (c.cased && c.kind === 'place') return { start, end, kind: c.kind, priority: PRIORITY.mention, meta: LOCALITY };
    return { start, end, kind: c.kind, priority: PRIORITY.known, ...(c.cased ? { meta: CARRIED_NAME } : {}) };
  };
  /** Per key space, each distinct key's entries and a finder over the distinct keys. */
  let index: Map<KeySpace, { owners: number[][]; find: (text: string) => Set<number> }> | undefined;
  const always = entries.flatMap((e, i) => (e.keys ? [] : [i]));
  const candidates = (text: string, sk: string | undefined): number[] => {
    if (!filtered) return entries.map((_, i) => i);
    if (!index) {
      index = new Map();
      for (const space of ['skel', 'ascii', 'digits'] as const) {
        // One key shared by many entries is searched once, so a text that repeats it costs no more.
        const byKey = new Map<string, number[]>();
        entries.forEach((e, i) => {
          if (e.space !== space || !e.keys) return;
          for (const key of e.keys) {
            const list = byKey.get(key);
            if (!list) byKey.set(key, [i]);
            else if (list[list.length - 1] !== i) list.push(i);
          }
        });
        if (byKey.size) index.set(space, { owners: [...byKey.values()], find: literalPresence([...byKey.keys()]) });
      }
    }
    const hit = new Set(always);
    for (const [space, { owners, find }] of index) {
      const t = space === 'skel' ? (sk as string) : space === 'ascii' ? asciiKeyText(text) : text.replace(PHONE_SEP, '');
      for (const key of find(t)) for (const i of owners[key] as number[]) hit.add(i);
    }
    // In the order of `known`, as the spans were pushed when every entry was tried.
    return [...hit].sort((a, b) => a - b);
  };
  return {
    name: 'known',
    detect(text) {
      const out: Span[] = [];
      const sk = entries.some((c) => c.skel) ? skeleton(text) : null;
      for (const i of candidates(text, sk?.text)) {
        const c = entries[i] as KnownEntry;
        if (c.skel && sk) {
          for (const [s, e] of c.find()(sk.text)) {
            const start = sk.from[s] as number;
            const end = pastMarks(text, (sk.from[e - 1] as number) + 1);
            if (c.exact !== undefined && !writtenAs(text.slice(start, end), c.exact)) continue;
            if (c.cased && lowerCased(text.slice(start, end))) continue;
            out.push(span(c, start, end));
          }
        } else {
          for (const [start, end] of c.find()(text)) {
            if (c.exact !== undefined && !writtenAs(text.slice(start, end), c.exact)) continue;
            if (carried && c.kind === 'id' && SHORT_NUMBER.test(text.slice(start, end)) && numberPart(text, start, end)) continue;
            const hit = span(c, start, end);
            if (c.kind === 'id' && DATED_REFERENCE.test(text.slice(start, end))) hit.priority = PRIORITY.labelledReference;
            out.push(hit);
          }
        }
      }
      return out;
    },
  };
}

// ----------------------------------------------------------------- propagation

/**
 * The offsets `spans` cover, one byte each, so checking a span against all of
 * them costs the span's length instead of the number of spans. Without this a
 * long text took time that grew with the square of its length.
 */
function coverage(spans: ReadonlyArray<{ start: number; end: number }>, length: number): Uint8Array {
  const c = new Uint8Array(length);
  for (const s of spans) c.fill(1, Math.max(0, s.start), Math.min(length, s.end));
  return c;
}

/** Whether every offset in `[start, end)` is covered. */
function everyCovered(c: Uint8Array, start: number, end: number): boolean {
  for (let i = Math.max(0, start), e = Math.min(c.length, end); i < e; i++) if (!c[i]) return false;
  return end > start;
}

/** Whether any offset in `[start, end)` is covered. */
function covered(c: Uint8Array, start: number, end: number): boolean {
  for (let i = Math.max(0, start), e = Math.min(c.length, end); i < e; i++) if (c[i]) return true;
  return false;
}

const NAME_STOP = new Set([
  'de', 'del', 'la', 'las', 'los', 'van', 'von', 'da', 'di', 'y', 'e', 'el', 'the', 'and',
  'hola', 'hello', 'dear', 'estimado', 'estimada', 'gracias', 'thanks', 'saludos', 'regards', 'cheers', 'from', 'subject', 'date',
  // Two-letter words and titles, never taken bare as a name part.
  'al', 'am', 'an', 'as', 'at', 'be', 'by', 'cc', 'do', 'dr', 'en', 'es', 'go', 'ha', 'he', 'hi', 'if', 'in', 'is', 'it', 'jr',
  'le', 'lo', 'me', 'mi', 'mr', 'ms', 'mx', 'my', 'ni', 'no', 'of', 'oh', 'ok', 'on', 'or', 'os', 'pm', 'ps', 're', 'se', 'si',
  'so', 'sr', 'st', 'su', 'te', 'to', 'tu', 'un', 'up', 'us', 'ya', 'yo', 'we',
]);
const NAME_TOKEN = /^\p{Lu}[\p{L}'’\-]{2,}$/u;
/** A two-letter name part, as in "Li Na". */
const SHORT_NAME_TOKEN = /^\p{Lu}\p{L}$/u;

/**
 * The two-letter entries of the stop lists, split by the language that writes
 * them as words. Name particles and abbreviations count in every language.
 */
const TWO_LETTER_STOP: Record<Lang | 'any', Set<string>> = {
  any: new Set(['da', 'de', 'di', 'do', 'cc', 'dr', 'jr', 'mr', 'ms', 'mx', 'ok', 'pm', 'ps', 're', 'sr', 'st']),
  en: new Set([
    'am', 'an', 'as', 'at', 'be', 'by', 'go', 'ha', 'he', 'hi', 'if', 'in', 'is', 'it', 'me', 'my', 'no', 'of', 'oh', 'on', 'or',
    'so', 'to', 'up', 'us', 'we',
  ]),
  es: new Set([
    'al', 'el', 'en', 'es', 'ha', 'la', 'le', 'lo', 'me', 'mi', 'ni', 'no', 'os', 'se', 'si', 'su', 'te', 'tu', 'un', 'ya', 'yo',
  ]),
};

/** Whether the lower-case two-letter `word` is a particle or stop word in `lang` ("al" in Spanish, "an" in English). */
export function twoLetterStop(word: string, lang: Lang): boolean {
  return TWO_LETTER_STOP.any.has(word) || TWO_LETTER_STOP[lang].has(word);
}

/** Whether `tok` is a two-letter part the leak check and bare mentions take as a name. */
export function shortNamePart(tok: string): boolean {
  return SHORT_NAME_TOKEN.test(tok) && !NAME_STOP.has(tok.toLowerCase()) && !PARTICLES.has(tok.toLowerCase());
}
const EDGE_PUNCT = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

/** Capitalised name tokens of three letters or more, without particles and greetings. */
export function nameTokens(names: string[]): string[] {
  const out = new Set<string>();
  for (const name of names) {
    for (const raw of name.split(/\s+/u)) {
      const tok = raw.replace(EDGE_PUNCT, '');
      if (NAME_TOKEN.test(tok) && !NAME_STOP.has(tok.toLowerCase())) out.add(tok);
    }
  }
  return [...out];
}

/**
 * The parts of the known people with a full name that are found again bare,
 * as written or in capitals: a two-letter part ("Li" and "Na" of "Li Na"), a
 * one-letter part ("O" of "O Li") and a stop word or particle the name writes capitalised ("Al" of "Al Brenner").
 * A part the name writes in lower case ("de" of "Ana de la Cruz") is not one.
 */
export function knownParts(known: KnownValue[]): string[] {
  const out = new Set<string>();
  for (const k of known) {
    if (k.kind !== 'person' || typeof k.value !== 'string') continue;
    const toks = personTokens(k.value).map((t) => t.replace(EDGE_PUNCT, ''));
    if (toks.length < 2) continue;
    for (const t of toks) if (knownPart(t)) out.add(t);
  }
  return [...out];
}

/** Whether `tok`, a word of a known full name, is one `knownParts` finds bare. */
export function knownPart(tok: string): boolean {
  if (!/^\p{Lu}/u.test(tok)) return false;
  return SHORT_NAME_TOKEN.test(tok) || stopWordValue(tok) || oneLetterPart(tok);
}

/**
 * Whether `tok`, a word of a known full name, is one capital letter of a script
 * with letter case (`O` of `O Li`, `J.` of `J. Orvane`). It gets a fake inside the
 * name and is found bare as written or in capitals, never in lower case, where
 * `o`, `y`, `a` and `e` are ordinary words. One letter without case (`华`) is not one.
 */
export function oneLetterPart(tok: string): boolean {
  return /^\p{Lu}$/u.test(tok.replace(EDGE_PUNCT, ''));
}

/**
 * Whether `tok`, a word of a known full name, is also found bare in lower case:
 * a two-letter part ("li" of "Li Na"), wherever the lower-case word is not a
 * particle or stop word in the language of the text there (see `twoLetterStop`).
 */
export function lowerCasePart(tok: string): boolean {
  return SHORT_NAME_TOKEN.test(tok);
}

/**
 * Bare mentions of names already found: "Pilar Gómez" in a header covers
 * "Pilar" in the greeting, and so do "Pilár" and "PILAR": tokens are matched
 * on the accent-free, lower-cased skeleton of the text. A token counts only
 * when `text` never writes it all in lower case outside an address or URL,
 * which would make it an ordinary word ("Rosa" the name against "rosa" the
 * colour). With `asWritten`, a token counts wherever it is written as given or
 * in capitals, whatever else the text writes in lower case, and with `lower`
 * also a copy written all in lower case where `lower` says yes to its accent-free
 * form and offset. Spans overlapping `taken` are skipped, so this never fights a
 * span another detector already holds.
 */
export function bareMentions(
  text: string,
  tokens: string[],
  taken: Span[],
  priority: number,
  asWritten = false,
  lower?: (form: string, start: number) => boolean,
): Span[] {
  if (tokens.length === 0) return [];
  const sk = skeleton(text);
  const forms = [...new Set(tokens.map((t) => skeleton(foldLookalikes(t)).text).filter(Boolean))].sort((a, b) => b.length - a.length);
  const addresses = coverage(taken.filter((s) => s.kind === 'email' || s.kind === 'url'), text.length);
  const found = matchAlternatives(sk.text, forms.map(literalAtoms), BEFORE, AFTER, 'u').map(([s, e]) => {
    const end = pastMarks(text, (sk.from[e - 1] as number) + 1);
    return { form: sk.text.slice(s, e), start: sk.from[s] as number, end };
  });
  // A form written all in lower case anywhere outside an address is an ordinary word,
  // unless the tokens are taken as written, where only that one copy is skipped.
  const words = new Set(
    asWritten ? [] : found.filter((f) => !addresses[f.start] && !/\p{Lu}/u.test(text.slice(f.start, f.end))).map((f) => f.form),
  );
  const held = coverage(taken, text.length);
  // A currency code that also names someone must still identify the amount.
  for (const span of taken) {
    if (span.kind !== 'amount' || !span.meta) continue;
    const { fullStart, fullEnd } = span.meta as AmountOcc;
    held.fill(1, fullStart, fullEnd);
  }
  const out: Span[] = [];
  for (const f of found) {
    if (words.has(f.form) || covered(held, f.start, f.end)) continue;
    if (asWritten && !tokens.some((t) => writtenAs(text.slice(f.start, f.end), t))) {
      const slice = text.slice(f.start, f.end);
      if (!lower || /\p{Lu}/u.test(slice) || !lower(f.form, f.start)) continue;
    }
    out.push({ start: f.start, end: f.end, kind: 'person', priority });
  }
  return out;
}

// --------------------------------------------------------------------- resolve

/** Greedy by priority, then length, then position. No two accepted spans overlap. */
export function resolveSpans<S extends Span>(spans: S[]): S[] {
  const sorted = spans
    .slice()
    .sort((a, b) => (b.priority ?? 70) - (a.priority ?? 70) || b.end - b.start - (a.end - a.start) || a.start - b.start);
  const held = new Uint8Array(sorted.reduce((n, s) => Math.max(n, s.end), 0));
  const accepted: S[] = [];
  for (const s of sorted) {
    if (s.end <= s.start) continue;
    if (covered(held, s.start, s.end)) continue;
    held.fill(1, Math.max(0, s.start), s.end);
    accepted.push(s);
  }
  return accepted.sort((a, b) => a.start - b.start);
}

export function detectSpans(text: string, ctx: DetectContext, detectors: Detector[]): Span[] {
  return resolveSpans(detectors.flatMap((d) => d.detect(text, ctx)));
}

/**
 * A caller's detector behind a boundary. Nothing it throws reaches the caller
 * as thrown, a `BlindError` included: the error becomes one that names the
 * stage and, for a `BlindError`, its kind (`internal` when the kind is not one
 * of blind's). Its spans are copied field by field inside the same boundary.
 */
export function callerDetector(d: Detector): Detector {
  return {
    name: 'caller',
    detect(text, ctx) {
      try {
        return Array.from(d.detect(text, ctx), (s) => ({ start: s.start, end: s.end, kind: s.kind, priority: s.priority, meta: s.meta }));
      } catch (e) {
        let kind: BlindErrorKind | undefined;
        try {
          if (e instanceof BlindError) kind = isBlindErrorKind(e.kind) ? e.kind : 'internal';
        } catch {
          kind = 'internal';
        }
        throw kind ? new BlindError(kind, `blind: detector error while detecting values (${kind})`) : new BlindError('internal', 'blind: internal error while detecting values');
      }
    },
  };
}

/**
 * `spans` with the carried names and companies that another detector reads at
 * the same place taken as that detector's. A name this call writes with its
 * own header, title or greeting, or that the owner listed, is a name of this
 * call: its copies in lower case are reported as they are for any name the
 * call finds. Only a name found by nothing but the mapping counts with a
 * capital alone.
 */
function foundHere(spans: Span[], length: number): Span[] {
  if (!spans.some((s) => s.meta === CARRIED_NAME)) return spans;
  const read = (kind: Span['kind']): Uint8Array => coverage(spans.filter((s) => s.kind === kind && s.meta !== CARRIED_NAME), length);
  const people = read('person');
  const orgs = read('org');
  return spans.flatMap((span) => {
    if (span.meta !== CARRIED_NAME) return [span];
    const sameKind = span.kind === 'person' ? people : orgs;
    // A fresh full name can cover a carried surname with higher priority.
    if (everyCovered(sameKind, span.start, span.end)) return [];
    return covered(sameKind, span.start, span.end)
      ? [{ start: span.start, end: span.end, kind: span.kind, priority: span.priority }]
      : [span];
  });
}

// A neighbour can start like another id group. Keep the complete groups
// before it, but never split a phone, date or typed id that fits as a whole.
function separateFields(text: string, span: Span, fields: Map<number, Span>, listed: Set<number>): void {
  const first = fields.get(span.start);
  // A time after a calendar date is not an id suffix.
  if (first?.kind === 'date' && /^[Tt]\d/.test(text.slice(first.end, first.end + 2))) {
    span.end = first.end;
    return;
  }
  let digits = 0;
  for (let i = span.start; i < span.end; i++) {
    if (/\d/.test(text[i]!)) digits++;
    if (!/[ :._+#·–/-]/.test(text[i]!)) continue;
    if (digits < 3 && !(text[i] === ' ' && shortGroupedId(text.slice(span.start, i)))) continue;
    const field = fields.get(i + 1);
    if (!field) {
      if (!listed.has(i + 1)) continue;
      span.end = i;
      span.priority = PRIORITY.labelledId;
      return;
    }
    // A date joined to a serial can be inside a longer reference.
    if (field.kind === 'date' && field.end < span.end && /[/_-]/.test(text[field.end]!) && !fields.has(field.end + 1)) continue;
    // Compact phone-shaped digits can be an invoice serial. A spaced
    // phone or a field running beyond the token is a separate value.
    if (field.kind === 'phone' && /[/_-]/.test(text[i]!)
      && field.end <= span.end && !/\s/.test(text.slice(span.start, field.end))) continue;
    span.end = i;
    const standalone = first && (first.end >= i || /\s/.test(text.slice(first.end, i)));
    span.priority = standalone ? PRIORITY.labelledId : PRIORITY.labelledReference;
    return;
  }
}

// Ports and prefix lengths belong to an IP address layout. They are
// not a reason to give up the validated fake, nor is a trailing year.
function typedQualifier(text: string, value: Span, outer: Span): boolean {
  if (value.start !== outer.start || value.priority !== PRIORITY.typedId) return false;
  const suffix = text.slice(value.end, outer.end);
  if (/^[-\/](?:19|20)\d{2}$/.test(suffix)) return true;
  const scheme = (value.meta as { scheme?: string } | undefined)?.scheme;
  return (scheme === 'ipv4' || scheme === 'ipv6') && /^(?::\d{1,5}|\/\d{1,3})$/.test(suffix);
}

// A phone or date strictly inside one reference token is part of the id.
// Walk longer spans first at a shared start, keeping the furthest id end.
function wholeReferences(text: string, spans: Span[], keepIds: boolean): Span[] {
  // A kept reference must not hide a date, amount or phone that still
  // needs replacing. In that case use ordinary id precedence.
  if (keepIds) return spans.map((s) => s.kind === 'id' && s.priority === PRIORITY.labelledReference
    ? { ...s, priority: PRIORITY.known } : s);
  if (!spans.some((s) => s.kind === 'id' && s.priority !== PRIORITY.id && s.priority !== PRIORITY.typedId)) return spans;
  // A phone reading that cuts across a typed ID will lose. It must not
  // split a reference at the apparent country code before that ID.
  const strong = spans.filter((s) => (s.priority ?? 0) > PRIORITY.phone);
  const held = strong.length ? coverage(strong, text.length) : undefined;
  const listed = new Set(spans.filter((s) => s.kind === 'id' && s.priority === PRIORITY.known).map((s) => s.start));
  const fields = new Map<number, Span>();
  for (const s of spans) {
    if (held && s.kind === 'phone' && covered(held, s.start, s.end)) continue;
    if (s.kind !== 'id' || s.priority === PRIORITY.typedId) {
      if (s.end > (fields.get(s.start)?.end ?? 0)) fields.set(s.start, s);
    }
  }
  let outer: Span | undefined;
  let generic: Span | undefined;
  for (const s of spans.slice().sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (s.kind === 'id' && s.priority === PRIORITY.id && (!generic || s.end > generic.end)) generic = s;
    if (outer && s.end <= outer.end && (s.start > outer.start || s.end < outer.end)
      && (fields.get(s.start)?.end === s.end || s.priority === PRIORITY.labelledReference)) {
      // In a slash date followed by a long serial, both parts have
      // independent spans. Keep the date shift and serial replacement.
      const separateDate = s.kind === 'date' && s.start === outer.start && /^\d{1,2}[./-]\d{1,2}[./-](?:\d{2}\/\d{6,}|(?:19|20)\d{2}\/\d{5,})$/.test(text.slice(s.start, outer.end));
      if (separateDate || typedQualifier(text, s, outer)) {
        outer.priority = PRIORITY.labelledId;
        outer = undefined;
      } else outer.priority = PRIORITY.labelledReference;
    }
    if (s.kind !== 'id' || (s.priority !== PRIORITY.known && s.priority !== PRIORITY.labelledId && s.priority !== PRIORITY.labelledReference)) continue;
    // A repeated or listed id can be just part of a longer id. Keep
    // the whole token, except for filename tags such as "file-" and "-2".
    if (generic && s.end <= generic.end && generic.priority! < s.priority!) {
      const file = FILE_SUFFIX.test(text.slice(generic.end, generic.end + 80))
        && /^(?:[a-z]+-)*$/i.test(text.slice(generic.start, s.start))
        && /^(?:-(?:[a-z]{2,}|(?:v|rev)\d+|\d{1,2}))*$/i.test(text.slice(s.end, generic.end));
      // A generic token can contain more fields than the listed reference.
      const twoListed = listed.has(generic.start) && (s.start > generic.start || (s.end < generic.end && listed.has(s.end + 1)));
      // The generic scan also reads across "-" and "/" into a following label.
      FIELD_START.lastIndex = s.end + 1;
      const nextLabel = s.end < generic.end && FIELD_START.test(text);
      if (!file && !twoListed && !nextLabel) generic.priority = Math.min(PRIORITY.known, s.priority!);
    }
    if ((fields.get(s.start)?.end ?? 0) >= s.end) continue;
    if (s.priority !== PRIORITY.known && (fields.size || listed.size)) separateFields(text, s, fields, listed);
    if ((!outer || s.end > outer.end) && !/\s/.test(text.slice(s.start, s.end))) outer = s;
  }
  return spans;
}

export const SHORT_NUMBER = /^(?:\d{1,4}|(?:0[1-9]|1[0-2])\/(?:\d{2}|\d{4}))$/;

/** A repeated number must not be a piece of a decimal, percentage, version or longer number. */
export function numberPart(text: string, start: number, end: number): boolean {
  // Commas and slashes delimit fields and references. An expiry within
  // a longer slash date is the exception.
  const around = text.slice(Math.max(0, start - 2), start);
  const next = text.slice(end, end + 2);
  return /\d\.$/.test(around) || /^\.\d/.test(next) || /^[ \t\u00a0\u202f]*%/.test(text.slice(end))
    || (text[start + 2] === '/' && end - start >= 5 && (/\d\/$/.test(around) || /^\/\d/.test(next)));
}

// Search all labelled references once per text, including copies in filenames.
// Repeating a year or part of a decimal would redact unrelated numbers.
function repeatedIds(texts: string[], spans: Span[][]): (text: string) => Span[] {
  const values = new Set<string>();
  spans.forEach((list, i) => {
    for (const span of list) {
      if (span.kind !== 'id' || (span.priority !== PRIORITY.labelledId && span.priority !== PRIORITY.labelledReference)) continue;
      const value = texts[i]!.slice(span.start, span.end);
      if (/\d/.test(value) && !SHORT_NUMBER.test(value)) values.add(value.toLowerCase());
    }
  });
  if (!values.size) return () => [];
  const ids = [...values];
  const numeric = ids.map((id) => /^\d+$/.test(id));
  const find = literalLongest(ids, (i, start, text) => {
    const end = start + ids[i]!.length;
    return !/[\p{L}\p{N}]$/u.test(text.slice(Math.max(0, start - 2), start))
      && !/^[\p{L}\p{N}]/u.test(text.slice(end, end + 2)) && !(numeric[i] && numberPart(text, start, end));
  });
  return (text) => {
    const ends = find(text.replace(/[A-Z]/g, (c) => c.toLowerCase()));
    const copies: Span[] = [];
    for (let start = 0; start < ends.length; start++) {
      const end = ends[start]!;
      if (end <= start) continue;
      const priority = DATED_REFERENCE.test(text.slice(start, end)) ? PRIORITY.labelledReference : PRIORITY.labelledId;
      copies.push({ start, end, kind: 'id', priority });
    }
    return copies;
  };
}

/**
 * The spans `blind` replaces in each text of one call: every detector, overlaps
 * resolved, then bare hosts, the names private addresses give away (see
 * `addressNames`), and mentions of any person found anywhere in the call.
 * `listed` are the known values the caller gave, where `ctx.known` also holds
 * the ones carried from earlier turns: only a listed full name has its
 * two-letter parts found in lower case.
 */
export function findSpans(texts: string[], ctx: DetectContext, detectors: Detector[], listed: KnownValue[] = ctx.known ?? [], callerSpans?: (index: number) => Span[], keepIds = false): Span[][] {
  const candidates = texts.map((t, index) =>
    [...detectors.flatMap((d) => d.detect(t, ctx)), ...(callerSpans?.(index) ?? [])].filter((s) => {
      if ((s.kind === 'amount' || s.kind === 'date') && !s.meta) return false;
      return s.start >= 0 && s.end <= t.length;
    }));
  // Resolve only after all links are known, or a late link can displace
  // a reference whose other fields have already been discarded.
  const detected = privateHosts(texts, candidates, ctx).map((raw, i) =>
    resolveSpans(foundHere(wholeReferences(texts[i]!, raw, keepIds), texts[i]!.length)));
  const addressed = addressNames(texts, detected, ctx);
  const firstPass = detected.map((spans, ti) => {
    const text = texts[ti] as string;
    // A name or company an address of this call gives away is one this call found, also where a carried
    // one holds the place: the mention is read under it, so `foundHere` sees both.
    const own = spans.filter((s) => s.meta !== CARRIED_NAME);
    const signatures: Span[] = [];
    if (addressed.people.length) {
      for (const line of lineSpans(text)) {
        const name = NAME_LINE_RE.exec(line.content)?.groups?.name;
        if (!name || personTokens(name).length < 2 || namedKind(name) !== 'person') continue;
        const words = personTokens(name);
        if (!addressed.people.some((person) => skeleton(person).text === skeleton(words[0]!).text)) continue;
        signatures.push({ start: line.at, end: line.at + name.length, kind: 'person', priority: PRIORITY.cue });
      }
    }
    const given = [...(addressed.orgs[ti] ?? []), ...signatures, ...(own.length < spans.length ? bareMentions(text, addressed.people, own, PRIORITY.mention) : [])];
    return given.length ? resolveSpans(foundHere([...spans, ...given], text.length)) : spans;
  });
  // "Pilar Gómez <pilar@...>" in one text covers a later "Hola Pilar" in any text of the call,
  // and so does "margaret.holloway@finchley-dental.example" a later "Margaret".
  const tokens = [
    ...nameTokens(firstPass.flatMap((spans, ti) => spans.filter((s) => s.kind === 'person').map((s) => (texts[ti] as string).slice(s.start, s.end)))),
    ...addressed.people,
  ];
  // So is a short or stop-word part of a known full name ("Li" of "Li Na", "O" of "O Li", "Al" of "Al Brenner"),
  // as written or in capitals, even where the text also writes it in lower case.
  const parts = knownParts(ctx.known ?? []);
  // A company found once is found again by its full name, written the same way.
  const orgs = [...new Set(firstPass.flatMap((spans, ti) => spans.filter((s) => s.kind === 'org').flatMap((s) => {
    const name = (texts[ti] as string).slice(s.start, s.end).trim();
    return [name, name.replace(ORG_SUFFIX, '').trim()];
  })))]
    .filter((o) => o.length >= 4 && (/\p{Lu}/u.test(o) || UNCASED_ORG.test(o)));
  const uncasedOrgs = knownDetector(orgs.filter((value) => UNCASED_ORG.test(value)).map((value) => ({ kind: 'org', value })));
  const references = repeatedIds(texts, firstPass);
  const found = firstPass.map((spans, ti) => {
    const text = texts[ti] as string;
    const named = bareMentions(text, tokens, spans, PRIORITY.mention);
    const people = [...named, ...bareMentions(text, parts, [...spans, ...named], PRIORITY.mention, true)];
    const echoed = uncasedOrgs.detect(text, ctx).map((span) => ({ ...span, priority: PRIORITY.mention }));
    const copies = references(text);
    return resolveSpans([...wholeReferences(text, [...spans, ...copies], keepIds), ...people, ...repeatedNames(text, orgs, [...spans, ...people], PRIORITY.mention), ...echoed]);
  });
  repeatLocalities(texts, found);
  // A two-letter part in lower case ("li" of "Li Na") is the name too, unless the
  // language of the text there writes it as a word ("al" in "Fue al banco").
  const lower = knownParts(listed).filter(lowerCasePart);
  if (lower.length === 0) return found;
  const lang = new TextLanguage(texts, found);
  return found.map((spans, ti) => {
    const more = bareMentions(texts[ti] as string, lower, spans, PRIORITY.mention, true, (form, start) => !twoLetterStop(form, lang.at(ti, start)));
    return more.length ? resolveSpans([...spans, ...more]) : spans;
  });
}

const LOCAL_PART = new RegExp(String.raw`^(.*?)${AT_SRC}`, 'i');
const LEGAL_AFTER = new RegExp(String.raw`^${LEGAL_GAP}${LEGAL}(?![\p{L}\p{N}\p{M}_])`, 'u');

/**
 * What the private addresses of the call say about names. The words of a
 * private host (`finchley-dental`), written as capitalised words in a text
 * (`Finchley Dental`, `Finchley Dental Ltd`), are a company there. The words of
 * the local part of a private address (`margaret` and `holloway` of
 * `margaret.holloway@...`), three letters or more and not role or host words,
 * are name tokens, found again the way a name found once is.
 */
function addressNames(texts: string[], found: Span[][], ctx: DetectContext): { orgs: Span[][]; people: string[] } {
  const hostWords: string[][] = [];
  const labelWords = new Set<string>();
  for (const host of hostsOf(texts, found, ctx)) {
    for (const label of host.split('.').slice(0, -1)) {
      if (COMMON_LABELS.has(label)) continue;
      const parts = label.split('-');
      for (const p of parts) labelWords.add(p);
      // A company name in a host is a few words: `finchley-dental`, not a label of hundreds. A label is at most
      // 63 characters in DNS, which also keeps each pattern short enough to match all hosts in one pass.
      if (label.length <= 63 && parts.length >= 2 && parts.length <= 6 && parts.every((p) => /^\p{L}{2,}$/u.test(p))) hostWords.push(parts);
    }
  }
  const people = new Set<string>();
  found.forEach((spans, ti) => {
    for (const s of spans) {
      if (s.kind !== 'email') continue;
      const value = (texts[ti] as string).slice(s.start, s.end);
      // Only a whole address with a dotted host: a part of one a caller's detector marked (`ana%40zqh`) would
      // make its local part a name, and a later copy of that part would be replaced inside the address.
      const host = emailHost(value).toLowerCase();
      if (!host.includes('.') || ctx.isAllowedHost(host)) continue;
      for (const w of (LOCAL_PART.exec(value)?.[1] ?? '').toLowerCase().split(/[._+\-]+/)) {
        if (/^\p{L}{3,}$/u.test(w) && !labelWords.has(w) && !notName(w)) people.add(w);
      }
    }
  });
  // Each host's words with a space run or a hyphen between them, longest first, once each.
  const alts = [...new Map(hostWords.map((parts) => [parts.join('-'), parts])).values()]
    .sort((x, y) => y.join('-').length - x.join('-').length)
    .map((parts) => parts.flatMap((p, i) => [...(i ? [String.raw`(?:[ \t]+|-)`] : []), ...literalAtoms(p)]));
  const orgs = texts.map((text, ti) => {
    if (alts.length === 0) return [];
    const sk = skeleton(text);
    const held = coverage((found[ti] as Span[]).filter((s) => s.kind === 'email' || s.kind === 'url'), text.length);
    const out: Span[] = [];
    for (const [ms, me] of matchAlternatives(sk.text, alts, BEFORE, AFTER, 'u')) {
      const start = sk.from[ms] as number;
      let end = pastMarks(text, (sk.from[me - 1] as number) + 1);
      if (covered(held, start, end)) continue;
      if (!text.slice(start, end).split(/[ \t-]+/).every((w) => /^\p{Lu}/u.test(w))) continue;
      end += LEGAL_AFTER.exec(text.slice(end))?.[0].length ?? 0;
      out.push({ start, end, kind: 'org', priority: PRIORITY.cue });
    }
    return out;
  });
  return { orgs, people: [...people] };
}

/** Other places where one of `names` is written exactly, whole word, outside `taken`. */
export function repeatedNames(text: string, names: string[], taken: Span[], priority: number): Span[] {
  if (names.length === 0) return [];
  const held = coverage(taken, text.length);
  const out: Span[] = [];
  const alts = names.slice().sort((a, b) => b.length - a.length).map(literalAtoms);
  for (const [start, end] of matchAlternatives(text, alts, BEFORE, AFTER, 'u')) {
    if (!covered(held, start, end)) out.push({ start, end, kind: 'org', priority });
  }
  return out;
}
