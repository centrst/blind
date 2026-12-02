import { detectAmounts, formatNumber, parseNumber, type AmountOcc } from './amounts.js';
import { detectDates, renderDate, shiftOcc, type DateOcc } from './dates.js';
import { emailHost, emailSpans, lastWrittenStart, linkRanges, NO_ADDRESS, resolveSpans, urlHost, writtenStretches } from './detect.js';
import { detectionText, foldLookalikes, INVISIBLE } from './fold.js';
import { AT_SRC, FAKES, ORDINARY_LABELS } from './names.js';
import { PLACEHOLDER_RE } from './replace.js';
import { esc, fakeFinder, FLEX_MIN, flexFinder, flexKey, flexRestore, literalFinder } from './match.js';
import { PairLog } from './pairlog.js';
import { asciiLower, splitHost, Surrogates } from './surrogates.js';
import { title } from './case.js';
import type { Collision, Mapping, Pair, ReplaceWith, Span, UnblindOptions, UnblindResult } from './types.js';
import { BlindError, checkLimit, guard, InputTooLargeError, MAX_TEXT_LENGTH } from './errors.js';
import { checkMapping, collisions } from './mapping.js';

const NAME_LIKE = /\p{Lu}\p{Ll}+(?:[ \t]+\p{Lu}\p{Ll}+)+/gu;
/** A stream tries to let text out once it holds this many holdbacks, so each push reads little of the tail again. */
const CUT_AFTER = 4;
const centsKey = (minor: number, decimals: number): number => Math.round((minor / 10 ** decimals) * 100);

/** Lookups built once per mapping, shared by one-shot, reusable and streaming unblind. */
interface Prepared {
  mapping: Pick<Mapping, 'factor' | 'dayShift' | 'dateOrder' | 'refYear'>;
  fakeWords: ReadonlySet<string>;
  mode: ReplaceWith;
  /** Amounts, dates or both left as written by blind: one the mapping does not know is the answer's own and stays as written. */
  keptAmounts: boolean;
  keptDates: boolean;
  /** The text pairs, read by the same rule blind claimed its fakes by. */
  log: PairLog;
  /** Where a fake of the mapping is written in a text. */
  findPairs: (text: string) => Array<[number, number]>;
  /** Where a substitute domain's label is written alone, with what it gives back: see `domainLabels`. */
  findLabels: (text: string) => LabelHit[];
  /** Where a phone, IBAN or id fake is written in another layout, with its key in `flexReal`. */
  findFlex: (text: string) => Array<[number, number, string]>;
  /** The real value behind a phone, IBAN or id fake, by the fake's letters and digits. */
  flexReal: Map<string, string>;
  amountExact: Map<string, string>;
  amountByValue: Map<number, string>;
  dateExact: Map<string, string>;
  /** Dates by their fake in lower case, for a fake the model wrote in another case. */
  dateAnyCase: Map<string, string>;
  /** Pairs whose fake an earlier pair with another real value already holds. */
  collisions: Collision[];
  /** Longest stretch a stream holds back, so no value is cut in two. */
  holdback: number;
}

/**
 * A span unblind might rewrite: a fake of the mapping, something the model
 * invented (an address or a placeholder the mapping does not know), or an
 * amount or date to map back. `kind` and `priority` are what `resolveSpans`
 * reads; `what` is what `rewrite` switches on.
 */
type Candidate = Span & {
  /** Where the value and anything it reads around it begin and end. */
  outerStart: number;
  outerEnd: number;
} & ({ what: 'pair' } | { what: 'label'; real: string; index: number } | { what: 'flex'; real: string } | { what: 'invented' } | { what: 'amount'; occ: AmountOcc } | { what: 'date'; occ: DateOcc });

/** Checks `mapping` and builds the lookups every restore of it reads. Throws `invalid-mapping` with the field when it is not valid. */
function prepare(mapping: Mapping): Prepared {
  // A damaged or hand-edited mapping is refused by name: a factor of 0 would write `Infinity` into the answer.
  checkMapping(mapping);
  // Own the pairs so a caller editing the source mapping cannot change a prepared restore.
  const pairs = mapping.pairs.map(({ kind, real, fake }) => ({ kind, real, fake }));
  const { factor, dayShift, dateOrder, refYear } = mapping;
  const mode = mapping.replaceWith ?? 'fake';
  // Placeholders stand for amounts and dates too, and are matched like any other fake.
  const placeholders = mode === 'placeholder';
  const textPairs = placeholders ? pairs : pairs.filter((p) => p.kind !== 'amount' && p.kind !== 'date');
  // Placeholders come back exactly as written, never in the case habit of a name.
  const log = new PairLog(textPairs, !placeholders);

  const amountExact = new Map<string, string>();
  const amountByValue = new Map<number, string>();
  for (const p of pairs) {
    if (p.kind !== 'amount' || placeholders) continue;
    if (!amountExact.has(p.fake)) amountExact.set(p.fake, p.real);
    const parsed = parseNumber(foldLookalikes(p.fake));
    if (parsed && !amountByValue.has(centsKey(parsed.minor, parsed.decimals))) {
      amountByValue.set(centsKey(parsed.minor, parsed.decimals), p.real);
    }
  }
  const dateExact = new Map<string, string>();
  const dateAnyCase = new Map<string, string>();
  for (const p of pairs) {
    if (p.kind !== 'date' || placeholders) continue;
    if (!dateExact.has(p.fake)) dateExact.set(p.fake, p.real);
    if (!dateAnyCase.has(p.fake.toLowerCase())) dateAnyCase.set(p.fake.toLowerCase(), p.real);
  }

  const fakeWords = new Set(pairs.filter((p) => p.kind === 'person').map((p) => asciiLower(p.fake)));
  const keys = log.keys();
  // A placeholder carries its own brackets, so it is found even when the model glues a letter to it.
  const findPairs = placeholders ? literalFinder(keys, '', '') : fakeFinder(keys);
  // A model often writes a number its own way (`+447700900692`, a card with dashes). A phone, IBAN or id fake
  // is also found by its letters and digits in any layout, the first pair with them winning as everywhere else.
  // An IP address is left out: its dots carry the value (`192.0.2.123` is not `192.0.21.23`). So is a fake whose
  // letters and digits two different values share, which only the layout as written tells apart.
  const flexReal = new Map<string, string>();
  const shared = new Set<string>();
  for (const p of placeholders ? [] : pairs) {
    if (p.kind !== 'phone' && p.kind !== 'iban' && p.kind !== 'id') continue;
    if (p.kind === 'id' && (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(p.fake) || p.fake.includes(':'))) continue;
    const key = flexKey(p.fake);
    if (key.length < FLEX_MIN) continue;
    const held = flexReal.get(key);
    if (held === undefined) flexReal.set(key, p.real);
    else if (flexKey(held) !== flexKey(p.real)) shared.add(key);
  }
  for (const key of shared) flexReal.delete(key);
  const findFlex = flexFinder([...flexReal.keys()]);
  const findLabels = placeholders ? () => [] : domainLabels(pairs);
  const longest = pairs.reduce((n, p) => Math.max(n, p.fake.length), 0);
  // In another layout a fake takes up to two separators after each letter or digit.
  const longestFlex = 3 * [...flexReal.keys()].reduce((n, k) => Math.max(n, k.length), 0);
  const keep = new Set(mapping.keep ?? []);
  const holdback = Math.max(longest, longestFlex, 80) + 8;
  return { mapping: { factor, dayShift, dateOrder, refYear }, mode, keptAmounts: keep.has('amount'), keptDates: keep.has('date'), log, findPairs, findLabels, findFlex, flexReal, fakeWords, amountExact, amountByValue, dateExact, dateAnyCase, collisions: collisions(mapping), holdback };
}

/** A label of a substitute host blind draws: two or more words of letters joined by hyphens (`north-consulting`). */
const DRAWN_LABEL = /^\p{L}{2,}(?:-\p{L}{2,})+$/u;
/**
 * Every host label spelled as blind draws its own (see `genDomain`): a name
 * and a noun from one language's lists, in that language's order. Eligibility
 * is by spelling, wherever the mapping got the label: one spelled otherwise
 * (`well-known.example`) may be an ordinary word, so it is never given back
 * alone, and a caller's label spelled like one of blind's
 * (`meadow-consulting.example`) is.
 */
const BLIND_LABELS = new Set(
  Object.entries(FAKES).flatMap(([lang, l]) => l.domainNames.flatMap((name) => l.domainNouns.map((noun) => (lang === 'es' ? `${noun}-${name}` : `${name}-${noun}`)))),
);
const titleWords = (label: string): string => label.split('-').map(title).join('-');
const sentence = (label: string): string => title(label.slice(0, 1)) + label.slice(1);
/** The label of the registrable part of `host`: `northwind` of `mail.northwind.co.uk`. */
const labelOf = (host: string): string => splitHost(host.toLowerCase().replace(/\.$/, '')).reg.split('.')[0] ?? '';
/** The host of a pair's real value, when it has one: a domain, the host of an address or of a link. */
function hostOf(p: Pair): string | undefined {
  return p.kind === 'domain' ? p.real : p.kind === 'email' ? emailHost(p.real) : p.kind === 'url' ? urlHost(p.real) : undefined;
}

/**
 * A substitute host's label found alone in a text: where, what it gives back
 * (null: stays and is listed), the pair that holds it, and whether it is the
 * spaced form (`Meadow Consulting`), which is only listed and gives way to
 * every pair and label it touches.
 */
type LabelHit = [start: number, end: number, back: string | null, index: number, spaced: boolean];

/** The labels blind drew for hosts in `pairs`, each with its real label (null when that is ambiguous) and the first pair that holds it. */
function drawnLabels(pairs: readonly Pair[]): Map<string, { real: string | null; index: number }> {
  const reals = new Set(pairs.map((p) => p.real.toLowerCase()));
  // Every label of every real host: a drawn label that is one names that host too (`westerly-works.test`).
  const realLabels = new Set(pairs.flatMap((p) => hostOf(p)?.toLowerCase().split('.') ?? []));
  const otherFakes = new Set(pairs.filter((p) => p.kind !== 'domain').map((p) => p.fake.toLowerCase()));
  const labels = new Map<string, { real: string | null; index: number }>();
  pairs.forEach((p, index) => {
    if (p.kind !== 'domain') return;
    const fake = labelOf(p.fake);
    const real = labelOf(p.real);
    if (!DRAWN_LABEL.test(fake) || !BLIND_LABELS.has(fake) || ORDINARY_LABELS.has(fake) || otherFakes.has(fake) || !real || real === fake) return;
    const had = labels.get(fake);
    const ambiguous = reals.has(fake) || reals.has(fake.replaceAll('-', ' ')) || realLabels.has(fake);
    if (had === undefined) labels.set(fake, { real: ambiguous ? null : real, index });
    else if (had.real !== real) had.real = null;
  });
  return labels;
}

/**
 * Where a substitute domain's label is written alone, as a word of its own
 * (`your north-consulting address`), and what it gives back: the label of the
 * real domain's registrable part, or null when it stays as written and is
 * listed in `invented`.
 *
 * Only a label blind draws counts (two words or more joined by a hyphen, from
 * its own lists), never a one-word label, which may be an ordinary word
 * (#72), and only with its hyphen, which may be a non-breaking one (U+2011).
 * With each word capitalised and a space for the hyphen (`North Consulting`)
 * it reads as prose: it stays, but is listed, unless a pair's fake reads so;
 * `north consulting` stays, unlisted. It is found in exactly four forms, letter for letter, and comes
 * back in the same form of the real label: as blind wrote it
 * (`north-consulting` to `site-audit`), in sentence case (`Site-audit`), with
 * each word capitalised (`Site-Audit`) and in capitals (`SITE-AUDIT`). Any
 * other letter case stays, unlisted. Every form of a label two real domains
 * share, or one a real value of the mapping is written as or a real host has
 * as a label, stays and is listed, since the reply may mean that value. A
 * label is a word of its own between spaces, punctuation and Markdown marks
 * (`_north-consulting_`), never inside a longer word, an address, a host or
 * a link blind reads (see `linkRanges`), its surroundings read as blind reads
 * text, so a hidden character or a full-width dot does not set it apart. The first pair with a label decides it, as for every other fake.
 * Placeholders have no labels.
 */
function domainLabels(pairs: readonly Pair[]): (text: string) => LabelHit[] {
  const labels = drawnLabels(pairs);
  if (labels.size === 0) return () => [];
  const forms = new Map<string, { fake: string; form: ((l: string) => string) | null }>();
  const shapes = [(l: string) => l, sentence, titleWords, (l: string) => l.toUpperCase()];
  for (const fake of labels.keys()) {
    for (const form of shapes) if (!forms.has(form(fake))) forms.set(form(fake), { fake, form });
    // Each word capitalised with a space for the hyphen: listed, never given back (see `candidates`).
    forms.set(titleWords(fake).replaceAll('-', ' '), { fake, form: null });
  }
  const alts = [...forms.keys()].sort((a, b) => b.length - a.length).map((f) => esc(f).replaceAll('-', '[-\u2011]'));
  // Never beside an at sign, written or encoded once or more (`meadow-consulting%40mailbox.example`, `%2540`):
  // that is an address. A label inside any address `emailSpans` reads is dropped in `candidates`.
  const at = String.raw`(?:${AT_SRC}|%(?:25)+40)`;
  const before = String.raw`(?<![\p{L}\p{N}\p{M}.@/\-\u2011])(?<!${at})`;
  const after = String.raw`(?![\p{L}\p{N}\p{M}@/\-\u2011]|\.[\p{L}\p{N}]|${at})`;
  const re = new RegExp(String.raw`${before}(?:${alts.join('|')})${after}`, 'gu');
  // The same surroundings, read where blind reads text (see `inLink` below).
  const readBefore = new RegExp(before, 'uy');
  const readAfter = new RegExp(after, 'uy');
  return (text) => {
    // The text as blind reads it, with each place of `text` mapped to its place there, and how many characters links
    // cover before each place: worked out on the first match, so each match costs the same.
    let read: { text: string; place: Uint32Array; covered: Uint32Array } | undefined;
    const readOf = (): { text: string; place: Uint32Array; covered: Uint32Array } => {
      if (read) return read;
      // Look-alikes folded (a full-width dot is a dot) and hidden characters taken out, each range mapped back to `text`.
      const r = detectionText(foldLookalikes(text));
      const place = new Uint32Array(text.length + 1);
      if (r.start) {
        // The first unit read at or after each place.
        let i = 0;
        r.start.forEach((from, j) => {
          for (; i <= from; i++) place[i] = j;
        });
        for (; i <= text.length; i++) place[i] = r.text.length;
      } else for (let i = 0; i <= text.length; i++) place[i] = i;
      const covered = new Uint32Array(text.length + 1);
      for (const [a, b] of linkRanges(r.text)) covered.fill(1, (r.start?.[a] ?? a) + 1, (r.end?.[b - 1] ?? b) + 1);
      for (let i = 1; i <= text.length; i++) covered[i] = (covered[i] as number) + (covered[i - 1] as number);
      read = { text: r.text, place, covered };
      return read;
    };
    const inLink = (start: number, end: number): boolean => readOf().covered[end] !== readOf().covered[start];
    // A label is a word of its own where blind reads the text too: not after a full-width dot or glued to a word by a
    // hidden character (`web<U+FF0E>meadow-consulting`, `pre<U+200B>meadow-consulting`).
    const alone = (start: number, end: number): boolean => {
      const r = readOf();
      readBefore.lastIndex = r.place[start] as number;
      readAfter.lastIndex = r.place[end] as number;
      return readBefore.test(r.text) && readAfter.test(r.text);
    };
    const out: LabelHit[] = [];
    // `exec` on the one pattern, not `matchAll`, which copies the pattern on every call: a stream calls this on every
    // piece, and a mapping with many labels makes the copy cost more than the reading.
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const start = m.index;
      const end = start + m[0].length;
      if (inLink(start, end) || !alone(start, end)) continue;
      const { fake, form } = forms.get(m[0].replaceAll('\u2011', '-')) as { fake: string; form: ((l: string) => string) | null };
      const { real, index } = labels.get(fake) as { real: string | null; index: number };
      const hyphen = m[0].includes('\u2011') ? '\u2011' : '-';
      out.push([start, end, real === null || form === null ? null : form(real).replaceAll('-', hyphen), index, form === null]);
    }
    return out;
  };
}

/**
 * The domain pairs of `mapping` a text of this call puts at risk, by kind and
 * index. `outputs` are the blind copies: one that writes a host's label where
 * unblind would give it back would not come back as written. `hosts` are the
 * hosts blind's own detection found in this call's texts: one with a held
 * label among its labels (`https://westerly-works.test/`) makes the label name
 * that host too.
 * `blind` lists them in `collisions`.
 */
export function labelCollisions(outputs: readonly string[], hosts: Iterable<string>, mapping: Mapping): Collision[] {
  if ((mapping.replaceWith ?? 'fake') === 'placeholder' || !mapping.pairs.some((p) => p.kind === 'domain')) return [];
  const labels = drawnLabels(mapping.pairs);
  if (labels.size === 0) return [];
  const out = new Set<number>();
  for (const host of hosts) {
    for (const label of host.toLowerCase().split('.')) {
      const held = labels.get(label);
      if (held) out.add(held.index);
    }
  }
  const find = domainLabels(mapping.pairs);
  if (outputs.some((t) => find(t).some(([, , back]) => back !== null))) {
    const prep = prepare(mapping);
    for (const text of outputs) {
      for (const c of resolveSpans(candidates(text, prep))) if (c.what === 'label') out.add(c.index);
    }
  }
  return [...out].sort((a, b) => a - b).map((index) => ({ kind: 'domain', index }));
}

/**
 * The addresses blind reads in `text`, read as blind reads text (look-alikes
 * folded, so a full-width at sign is one, and hidden characters taken out),
 * each mapped back to `text`.
 */
function addressSpans(text: string, spans: (text: string) => Span[] = emailSpans): Span[] {
  const read = detectionText(foldLookalikes(text));
  if (!read.start || !read.end) return spans(read.text);
  const { start, end } = read;
  return spans(read.text).map((s) => ({ ...s, start: start[s.start] as number, end: end[s.end - 1] as number }));
}

/** Every span unblind might rewrite in `text`, before overlaps are resolved. */
function candidates(text: string, prep: Prepared, found: LabelHit[] = prep.findLabels(text), guards: Span[] = found.length ? addressSpans(text) : [], stretches?: Span[]): Candidate[] {
  const out: Candidate[] = [];
  const at = (start: number, end: number, outerStart = start, outerEnd = end): Pick<Candidate, 'start' | 'end' | 'outerStart' | 'outerEnd'> => ({ start, end, outerStart, outerEnd });
  for (const [start, end] of prep.findPairs(text)) {
    out.push({ ...at(start, end), what: 'pair', kind: 'person', priority: 100 });
  }
  for (const [start, end, key] of prep.findFlex(text)) {
    // Written as the mapping has it, a fake is a pair above.
    if (prep.log.knows(text.slice(start, end))) continue;
    out.push({ ...at(start, end), what: 'flex', real: prep.flexReal.get(key) as string, kind: 'id', priority: 98 });
  }
  // A label inside an address, in any spelling blind reads (`meadow-consulting+audit@...`, `[at]`, a full-width at
  // sign, a hidden character in the host), is part of it and stays. That guard reads the text as blind does, and
  // only where a label is found. What is listed in `invented` below is read one way everywhere: as written, as
  // 0.6.0 read it, whatever else the answer holds.
  const inAddress = guards.length ? new Uint32Array(text.length + 1) : null;
  if (inAddress) {
    for (const a of guards) inAddress.fill(1, a.start + 1, a.end + 1);
    for (let i = 1; i <= text.length; i++) inAddress[i] = (inAddress[i] as number) + (inAddress[i - 1] as number);
  }
  const labels = inAddress ? found.filter(([start, end]) => inAddress[end] === inAddress[start]) : found;
  // Pairs come in order and do not overlap: a pair whose fake holds a label and is longer (`River Meadow-Consulting`)
  // is that pair, not the label.
  const pairs = out.filter((c) => c.what === 'pair');
  let p = 0;
  for (const [start, end, real, index, spaced] of labels) {
    if (spaced) continue;
    while (p < pairs.length && (pairs[p] as Candidate).end <= start) p++;
    const holder = pairs[p];
    if (holder && holder.start <= start && end <= holder.end && holder.end - holder.start > end - start) continue;
    out.push({ ...at(start, end), ...(real === null ? { what: 'invented' as const } : { what: 'label' as const, real, index }), kind: 'domain', priority: 102 });
  }
  // The spaced form is only listed: it never changes what comes back, so it is dropped wherever it touches a pair or a
  // label (`Westerly Services` inside a company fake `Westerly Services Holdings Ltd`), and ranks below everything else.
  if (labels.some((l) => l[4])) {
    const covered = new Uint32Array(text.length + 1);
    for (const c of out) covered.fill(1, c.start + 1, c.end + 1);
    for (let i = 1; i <= text.length; i++) covered[i] = (covered[i] as number) + (covered[i - 1] as number);
    for (const [start, end, , , spaced] of labels) {
      if (spaced && covered[end] === covered[start]) out.push({ ...at(start, end), what: 'invented', kind: 'domain', priority: 1 });
    }
  }
  const pairSpans = out.filter((c) => c.what === 'pair');
  if (prep.mode === 'placeholder') {
    // A placeholder the mapping does not know was made up by the model.
    for (const m of text.matchAll(PLACEHOLDER_RE)) {
      if (prep.log.knows(m[0])) continue;
      out.push({ ...at(m.index, m.index + m[0].length), what: 'invented', kind: 'person', priority: 99 });
    }
  }
  for (const s of emailSpans(text, stretches)) {
    if (prep.log.knows(text.slice(s.start, s.end))) continue;
    // An address inside a fake URL belongs to that URL.
    // Pairs come in order and do not overlap, so their ends are in order too: the first that ends after the address
    // starts is the only one that can overlap it, found by halving, not by looking at every pair.
    let lo = 0;
    let hi = pairSpans.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((pairSpans[mid] as Candidate).end <= s.start) lo = mid + 1;
      else hi = mid;
    }
    if (lo < pairSpans.length && (pairSpans[lo] as Candidate).start < s.end) continue;
    out.push({ ...at(s.start, s.end), what: 'invented', kind: s.kind, priority: 101 });
  }
  // Amounts are read in the fold of the text, so a fake written with full-width digits is found.
  for (const a of detectAmounts(foldLookalikes(text))) {
    out.push({ ...at(a.start, a.end, Math.min(a.start, a.fullStart), Math.max(a.end, a.fullEnd)), what: 'amount', kind: 'amount', priority: 80, occ: a });
  }
  for (const d of detectDates(text, prep.mapping.dateOrder)) {
    out.push({ ...at(d.start, d.end), what: 'date', kind: 'date', priority: 78, occ: d.occ });
  }
  return out;
}

/**
 * Rewrites `text` up to `end` from `found`, the candidates of `text` that end
 * by then. Invented values are pushed onto `invented` in order.
 */
function rewrite(text: string, prep: Prepared, invented: string[], found = candidates(text, prep), end = text.length): string {
  const { mapping } = prep;
  let out = '';
  let at = 0;
  // Only `fake` scaled the amounts and shifted the dates. With placeholders or random values a new amount or date has no real one behind it.
  const scaled = prep.mode === 'fake';
  for (const s of resolveSpans(found)) {
    const lit = text.slice(s.start, s.end);
    let rep: string | null = null;
    switch (s.what) {
      case 'pair':
        rep = prep.log.restore(lit) ?? null;
        break;
      case 'label':
        rep = s.real;
        break;
      case 'flex':
        rep = flexRestore(lit, s.real);
        break;
      case 'invented':
        invented.push(lit);
        break;
      case 'amount': {
        const a = s.occ;
        const exact = prep.amountExact.get(lit) ?? prep.amountByValue.get(centsKey(a.minor, a.decimals));
        if (exact !== undefined) rep = exact;
        else if (!prep.keptAmounts) {
          if (scaled) rep = formatNumber(Math.max(0, Math.round(a.minor / mapping.factor)), a.decimals, a.dec, a.thou);
          invented.push(text.slice(a.fullStart, a.fullEnd));
        }
        break;
      }
      case 'date': {
        const exact = prep.dateExact.get(lit) ?? prep.dateAnyCase.get(lit.toLowerCase());
        if (exact !== undefined) rep = exact;
        else if (!prep.keptDates) {
          if (scaled) rep = renderDate(shiftOcc(s.occ, -mapping.dayShift, mapping.refYear));
          invented.push(lit);
        }
        break;
      }
    }
    if (rep === null) continue;
    out = longer(longer(out, text.slice(at, s.start)), rep);
    at = s.end;
  }
  return longer(out, text.slice(at, end));
}

/**
 * `out` then `more`. A restored text can be far longer than the answer, a long
 * real value given back for each copy of a short fake; one longer than the
 * engine lets a string be is refused as too large, not as an internal error.
 */
function longer(out: string, more: string): string {
  try {
    return out + more;
  } catch (e) {
    if (e instanceof RangeError) throw new BlindError('input-too-large', 'unblind: input-too-large (the restored text is longer than a string can be)');
    throw e;
  }
}

/** The `maxTextLength` of `opts`, checked. */
function limitOf(opts: UnblindOptions | undefined): number {
  const limit = opts?.maxTextLength ?? MAX_TEXT_LENGTH;
  checkLimit('unblind', limit);
  return limit;
}

/** Refuses an answer longer than `limit` before any work is done. */
function checkSize(length: number, limit: number): void {
  if (length > limit) throw new InputTooLargeError(0, length, limit, 'unblind');
}

/** Refuses an answer or chunk that is not a string, by name, before any work is done. */
function checkText(text: unknown): asserts text is string {
  if (typeof text !== 'string') throw new BlindError('invalid-option', 'unblind: the text must be a string');
}

const FIRST_NAMES = Surrogates.firstNameSet();
/** Names the model made up: a first name from our lists with no surrogate behind it. */
function inventedNames(text: string, fakeWords: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(NAME_LIKE)) {
    const words = m[0].split(/\s+/).map(asciiLower);
    if (FIRST_NAMES.has(words[0] as string) && !words.every((w) => fakeWords.has(w))) out.push(m[0]);
  }
  return out;
}

/**
 * Put real values back into text that came from a blind copy. With `fake`
 * output, amounts are divided by the factor and dates shifted back. With
 * `placeholder` and `random` output an amount or date that is not a known fake
 * stays as written, and so does one of a kind the mapping keeps (`keep`), which
 * is not listed either: nothing was scaled or shifted. `invented` lists amounts, dates, emails, names and unknown
 * placeholders in the text that no surrogate stands behind. `collisions`
 * lists mapping pairs that share a fake with an earlier pair, by kind and
 * index, since those come back as the earlier value. An answer longer than
 * `maxTextLength` (1,048,576 UTF-16 code units by default) throws an
 * `input-too-large` error before any work is done.
 */
export function unblind(text: string, mapping: Mapping, opts?: UnblindOptions): UnblindResult {
  checkText(text);
  checkSize(text.length, limitOf(opts));
  const prep = guard('unblind', 'reading the mapping', () => prepare(mapping));
  return restore(text, prep);
}

function restore(text: string, prep: Prepared): UnblindResult {
  return guard('unblind', 'rewriting the text', () => {
    const invented: string[] = [];
    const out = rewrite(text, prep, invented);
    return { text: out, invented: [...new Set([...invented, ...inventedNames(text, prep.fakeWords)])], collisions: prep.collisions.map((c) => ({ ...c })) };
  });
}

export interface PreparedUnblinder {
  /** Restore one independent text. Limits and invented values apply to this text alone. */
  unblind(text: string): UnblindResult;
}

/**
 * Snapshot a mapping and build its lookups once for many independent texts.
 * Each call has fresh result arrays and no stream state. To use an extended
 * conversation mapping, prepare it again. The text limit applies per call.
 */
export function prepareUnblinder(mapping: Mapping, opts?: UnblindOptions): PreparedUnblinder {
  const limit = limitOf(opts);
  const prep = guard('unblind', 'reading the mapping', () => prepare(mapping));
  return {
    unblind(text) {
      checkText(text);
      checkSize(text.length, limit);
      return restore(text, prep);
    },
  };
}

export interface Unblinder {
  /** Feed the next chunk. Returns the text that is now safe to show, possibly empty. */
  push(chunk: string): string;
  /** No more chunks. Returns the rest of the text and everything the whole answer invented. */
  end(): UnblindResult;
}

/** A space blind's detection keeps: any but U+FEFF, which it takes out (see `INVISIBLE`). */
const SEPARATOR = new RegExp(String.raw`(?!${INVISIBLE.source})\s`, 'uy');
/** Whether `text` has such a space at `i`, an ASCII character read by its code, which costs less than a match. */
function isSeparator(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  if (c < 0x80) return c === 32 || (c >= 9 && c <= 13);
  SEPARATOR.lastIndex = i;
  return SEPARATOR.test(text);
}

/**
 * Unblind a streamed answer chunk by chunk. A value can arrive split across
 * chunks, so the tail of the stream is held back until it can no longer be
 * part of one. The pieces joined are exactly what `unblind` returns for the
 * whole answer, and `end()` reports the same `invented` list, with two limits:
 * a written-out address with a space in it more than one holdback before its
 * end can be cut at that space before the rest has come, and then read apart;
 * and an address that starts inside a stretch read as no address and ends
 * more than one holdback after a space in it can be listed (see below).
 * A piece ends at a space blind's detection keeps (never U+FEFF), never
 * inside a value, a label, an address that keeps a label or a stretch the
 * written-out address pattern reads, unless that stretch is no address, no
 * stretch could start after the space before it ends, and no host label is
 * held (one holds every space of such a stretch). An address that starts
 * inside such a stretch and ends more than one holdback after the space can
 * then be listed where one-shot lists nothing, as in 0.6.0. The held text is
 * read again only when a space has come within reach that the last look did
 * not have, and after a look that found none free, only once it has doubled,
 * so text after it can be held until then.
 *
 * A push looks for values once the stream holds a few holdbacks of text, in
 * the held-back tail and what came after it, and the piece it lets out is
 * rewritten from what that look found. So the work grows with the answer, not
 * with the answer times the pushes, and text comes out a few holdbacks at a
 * time.
 * The whole answer is kept until `end()`, because the names it invented are
 * read over the whole answer so they match one-shot `unblind` exactly. Memory
 * grows with the answer, not with the holdback. `maxTextLength` counts every
 * chunk pushed, and the push that passes it throws `input-too-large`.
 */
export function createUnblinder(mapping: Mapping, opts?: UnblindOptions): Unblinder {
  const limit = limitOf(opts);
  const prep = guard('unblind', 'reading the mapping', () => prepare(mapping));
  let pending = '';
  const all: string[] = [];
  let total = 0;
  let done = false;
  const ignored: string[] = [];
  // Where a piece may end: a space blind's detection keeps (not U+FEFF, which it takes out, so the words around it are
  // one word to it). The places in the held text after its first character, in order; how many of them a piece may
  // end at now (at most one holdback before the end); how many it could when a look last found none free; and how
  // long the held text must be before the next look, twice what it was then, so text that keeps every space from
  // ending a piece (`4 March 2026-4 March 2026-...`) is read a bounded number of times over.
  let spaces: number[] = [];
  let reach = 0;
  let tried = 0;
  let retryAt = 0;
  return {
    push: (chunk) => guard('unblind', 'rewriting a chunk', () => {
      if (done) throw new BlindError('stream-closed', 'unblind: push after end');
      checkText(chunk);
      checkSize(total + chunk.length, limit);
      total += chunk.length;
      for (let i = pending.length ? 0 : 1; i < chunk.length; i++) if (isSeparator(chunk, i)) spaces.push(pending.length + i);
      pending += chunk;
      all.push(chunk);
      // A cut reads the held-back tail again, so it waits until the stream holds a few tails' worth.
      if (pending.length < CUT_AFTER * prep.holdback) return '';
      const last = pending.length - prep.holdback;
      // A piece ends at a space. Until a space has come within reach that the last look did not have (one long word, or
      // a word glued after a value that holds every space before it), wait without reading the held text again, so a
      // word that only grows costs time linear in its length.
      while (reach < spaces.length && (spaces[reach] as number) <= last) reach++;
      if (reach === tried || pending.length < retryAt) return '';
      // The held text as a new string of the same characters. Joined from pieces of earlier text, it stays stored two
      // bytes a character once any character needed two, and every pattern below reads it more slowly so; written
      // afresh, a look whose text needs only one byte a character is read as one-shot reads such text. The copy costs
      // one pass, as each look already reads it many times.
      pending = JSON.parse(JSON.stringify(pending)) as string;
      const found = prep.findLabels(pending);
      const guards = found.length ? addressSpans(pending) : [];
      // What the written-out address pattern reads as written comes from the same reading as the addresses.
      const stretches: Span[] = [];
      const spans = candidates(pending, prep, found, guards, stretches);
      if (found.length) for (const s of addressSpans(pending, writtenStretches)) stretches.push(s);
      // The places no piece may end at, marked once so each space is looked up: inside a value or its surroundings; inside
      // a label found there, one the candidates dropped included, so a piece reads the labels the whole answer does; and
      // inside anything the written-out address pattern reads, as written or where blind reads text, so a piece reads
      // the addresses the whole answer does and an address that keeps a label (`ana [at] meadow-consulting [dot]
      // example`) is read with it. A stretch as written that is no address (`Mara At harlow.org`) holds a space back
      // only where another stretch could start after the space before the old one ends (`Meadow-consulting At
      // harlow.org.ana [at] mailbox [dot] example`): otherwise the piece after the space is read from its end, as the
      // whole text is. Where a host label is held, the reading where blind reads text marks every such stretch inside,
      // so a label holds back every space of it. An address that starts inside the stretch and ends more than one
      // holdback after the space can still be listed by the piece after it, where one-shot lists nothing (`invented`
      // differs, as in 0.6.0).
      const inside = new Uint8Array(pending.length + 1);
      // For each place inside a stretch that is no address, that stretch (counted from 1), and for each such stretch
      // the last place inside it where another stretch could start, found once: a space at or after it may end a piece.
      const loose = new Uint32Array(pending.length + 1);
      const looseStretches: Span[] = [];
      const lastStart = new Map<number, number>();
      for (const s of spans) if (s.outerEnd > s.outerStart + 1) inside.fill(1, s.outerStart + 1, s.outerEnd);
      for (const [a, b] of found) if (b > a + 1) inside.fill(1, a + 1, b);
      for (const s of stretches) {
        if (s.end <= s.start + 1) continue;
        if (s.meta !== NO_ADDRESS) inside.fill(1, s.start + 1, s.end);
        else loose.fill(looseStretches.push(s), s.start + 1, s.end);
      }
      // The last place before the held-back tail where a piece may end.
      let k = reach - 1;
      for (; k >= 0; k--) {
        const c = spaces[k] as number;
        if (inside[c]) continue;
        const n = loose[c] as number;
        if (!n) break;
        let q = lastStart.get(n);
        if (q === undefined) {
          const s = looseStretches[n - 1] as Span;
          lastStart.set(n, (q = lastWrittenStart(pending, s.start + 1, s.end)));
        }
        if (q <= c) break;
      }
      if (k < 0) {
        tried = reach;
        retryAt = 2 * pending.length;
        return '';
      }
      const c = spaces[k] as number;
      const piece = rewrite(pending, prep, ignored, spans.filter((s) => s.outerEnd <= c), c);
      pending = pending.slice(c);
      spaces = spaces.slice(k + 1).map((i) => i - c);
      reach = 0;
      tried = 0;
      retryAt = 0;
      return piece;
    }),
    end: () => guard('unblind', 'rewriting the last chunk', () => {
      if (done) throw new BlindError('stream-closed', 'unblind: end called twice');
      done = true;
      const text = rewrite(pending, prep, ignored);
      pending = '';
      return { text, invented: [...new Set([...ignored, ...inventedNames(all.join(''), prep.fakeWords)])], collisions: prep.collisions.map((c) => ({ ...c })) };
    }),
  };
}
