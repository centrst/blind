import { addressPieces } from './address.js';
import { adaptCase, caseLike, caseVariants, habit, title, uniformToTitle } from './case.js';
import { foldLookalikes, skeleton, stripInvisible, visibleOffsets } from './fold.js';
import { compact, detectIds, fakeId, parseIpv6, renderLike as renderLikeId, type IdScheme } from './ids.js';
import { addressLanguage, hostLanguage, nameLanguages, orgLanguage, placeLanguage, type Lang } from './language.js';
import { hostFinder } from './leaks.js';
import { fakeFinder } from './match.js';
import * as N from './names.js';
import { PairLog } from './pairlog.js';
import { Rng } from './prng.js';
import { unspaced } from './script.js';
import type { Kind, Pair } from './types.js';
import { BlindError } from './errors.js';

/** The longest word of a local part `decompose` reads as one or two mapped names. */
const DECOMPOSE_MAX = 64;
/** Draws of an id fake whose letters spell a value the leak check would report, before the last one is kept anyway. */
const ID_ATTEMPTS = 32;

const TOKEN_RE = /\p{L}[\p{L}\p{M}'’]*/gu;
const AT_RE = new RegExp(N.AT_SRC, 'i');
const EMAIL_IN_URL = /([A-Za-z0-9._+-]+)(@|%40)((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/;
/**
 * An address inside a link, starting where a run of its local part's
 * characters starts, so a long run is read once, or right after an escape
 * (`mailto%3Aops%40...`), whose digits are never part of the address.
 */
const EMAIL_IN_LINK = new RegExp(`(?:(?<=%[0-9A-Fa-f]{2})|(?<![A-Za-z0-9._+%-]))${EMAIL_IN_URL.source}`, 'g');
/** An escape of a character a local part holds: `+`, `.`, `-`, `_`, or a letter or digit (`merc%65r`). */
const LOCAL_ESCAPE = /^%(?:2[BbEeDd]|5[Ff]|3[0-9]|[46][1-9A-Fa-f]|[57][0-9Aa])$/;
/** The at sign of 0.6.0's address pattern in a link, and the host after it. */
const LINK_AT = /@|%40/g;
const HOST_AFTER = /(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/y;
const ANY_ESCAPE = /^%[0-9A-Fa-f]{2}$/;
/**
 * Where the escapes of a whole UTF-8 character that end at `i` in `s` start
 * (`%E2%82%AC`), and that character, or null when none ends there: then the
 * last of them is a real escape, not a bare `%` before two hex letters
 * (`100%dana`).
 */
function utf8EndingAt(s: string, i: number): { from: number; ch: string } | null {
  let from = i;
  for (let n = 0; n < 4 && from >= 3 && ANY_ESCAPE.test(s.slice(from - 3, from)); n++) {
    from -= 3;
    try {
      return { from, ch: decodeURIComponent(s.slice(from, i)) };
    } catch {
      // Not a whole character yet: try one escape more.
    }
  }
  return null;
}

/** A letter outside ASCII written as its UTF-8 escapes (`%C3%B1`, an n with a tilde). */
const UTF8_ESCAPED = /%[C-Fc-f][0-9A-Fa-f](?:%[89ABab][0-9A-Fa-f]){1,3}/g;
const LETTER = /^[\p{L}\p{M}]+$/u;

/** A local part written in a link, decoded: escapes of ASCII characters and letters written as UTF-8 escapes (`n%C3%BA%C3%B1ez`). */
const decodeLocal = (written: string): string =>
  decodeLink(
    written.replace(UTF8_ESCAPED, (run) => {
      try {
        const ch = decodeURIComponent(run);
        return LETTER.test(ch) ? ch : run;
      } catch {
        return run;
      }
    }),
  ).text;

/** Letters and digits glued after a held host in a link. */
const GLUED = /[A-Za-z0-9]+/y;
/** A label of a host in a link, escapes of letters, digits and hyphens in it too (`ex%61mple`). */
const HOST_LABEL = /(?:[A-Za-z0-9-]|%(?:3[0-9]|[46][1-9A-Fa-f]|[57][0-9Aa]|2[Dd]))+/y;
/** The dot between two labels of a host in a link, written or escaped. */
const HOST_DOT = /\.|%2[Ee]/y;
/** What starts the local part of another address: local-part characters or escapes of them, then an at sign. */
const LOCAL_THEN_AT = /(?:[A-Za-z0-9._+-]|%(?:2[BbEeDd]|5[Ff]|3[0-9]|[46][1-9A-Fa-f]|[57][0-9Aa]))*(?:@|%40)/y;
const LOCAL_CHAR = /^[A-Za-z0-9._+-]$/;
/** A query or fragment field whose value is a secret as a whole: `token=`, `key=`, `secret=`, `code=`, `auth=`. */
const SECRET_FIELD = /([?&#](?:token|key|secret|code|auth)=)([^&#]*)/giu;
/**
 * A run of a link's letters and digits, written ones and escaped ones
 * (`712%334567` is `71234567`), read on its decoded characters, or any other
 * escape, which stays as written (`%2F`), its digits never part of a run.
 */
const LINK_RUN = /(?:[\p{L}0-9]|%(?:3[0-9]|[46][1-9A-Fa-f]|[57][0-9Aa]))+|%[0-9A-Fa-f]{2}/gu;
/** The words of a decoded run: six letters and digits or more, or a word. */
const LINK_WORD = /[A-Za-z0-9]{6,}|\p{L}+/gu;
const ESCAPE = /%[0-9A-Fa-f]{2}/y;

/**
 * `s` with each percent escape of an ASCII character decoded (`%2E` to `.`,
 * `%61` to `a`), and for each character of the result where it starts and
 * ends in `s`. Other escapes stay as written.
 */
function decodeLink(s: string): { text: string; start: number[]; end: number[] } {
  let text = '';
  const start: number[] = [];
  const end: number[] = [];
  for (let i = 0; i < s.length;) {
    ESCAPE.lastIndex = i;
    const code = ESCAPE.test(s) ? parseInt(s.slice(i + 1, i + 3), 16) : -1;
    const width = code >= 0 && code < 0x80 ? 3 : 1;
    text += width === 3 ? String.fromCharCode(code) : (s[i] as string);
    start.push(i);
    end.push(i + width);
    i += width;
  }
  return { text, start, end };
}

/** A host as the labels before its registrable domain and that domain: `sns.tealcloud.example`, `northwind.co.uk`. */
export function splitHost(h: string): { prefix: string; reg: string } {
  const labels = h.split('.');
  if (labels.length <= 2) return { prefix: '', reg: h };
  const second = labels[labels.length - 2] as string;
  const last = labels[labels.length - 1] as string;
  const n = last.length === 2 && ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'].includes(second) ? 3 : 2;
  return { prefix: labels.slice(0, labels.length - n).join('.'), reg: labels.slice(labels.length - n).join('.') };
}

export const asciiLower = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * The key a name word's fake, role and language are kept under: its folded
 * skeleton, the form the known matcher compares. A Cyrillic or Greek word, the
 * same word in capitals and its folded form share one key, so they share one
 * fake. For ASCII it is `asciiLower`.
 */
const nameKey = (s: string): string => skeleton(foldLookalikes(s)).text;

/** Raised when a value cannot get a fake of its own. It names the kind, never the value. */
const noFreeFake = (kind: Kind): never => {
  throw new BlindError('no-free-fake', `blind: no free fake left for a ${kind}`);
};

/**
 * Whether a word of a person span gets a fake: two letters or more, or one
 * letter of a script without word spaces (a known `华`). A lone Latin letter
 * is an initial (`J.`) and stays, unless a known full name has it as a part
 * (see `Surrogates.nameWord`).
 */
const nameWord = (tok: string): boolean => tok.length >= 2 || unspaced(tok);

/** An org or place fake back in the case it was made in: each word capitalised, particles lower. */
const canonicalName = (fake: string): string => fake.split(' ').map((w) => (N.PARTICLES.has(w.toLowerCase()) ? w.toLowerCase() : title(w))).join(' ');

const keys = (xs: readonly string[]): Set<string> => new Set(xs.map(asciiLower));
const FEMALE = keys([...N.GIVEN.en.female, ...N.GIVEN.es.female, ...N.FEMALE_FIRST]);
const MALE = keys([...N.GIVEN.en.male, ...N.GIVEN.es.male, ...N.MALE_FIRST]);

/**
 * True for a first name read as a woman's: one the lists give only to women,
 * or, for a name they do not know or give to both, one ending in "a".
 */
export function looksFemale(key: string): boolean {
  const f = FEMALE.has(key);
  if (f !== MALE.has(key)) return f;
  return key.endsWith('a');
}

/** The language a fake name, company or place was taken from, if it is one of the lists'. */
function fakeLanguage(fake: string): Lang | undefined {
  const k = asciiLower(fake);
  const has = (l: N.FakeLists): boolean => [...l.female, ...l.male, ...l.last, ...l.orgBases, ...l.places].some((x) => asciiLower(x) === k);
  return has(N.FAKES.es) ? 'es' : has(N.FAKES.en) ? 'en' : undefined;
}

export interface SurrogateOptions {
  /** Lowercase words seen in the input or known values. Fakes avoid them. */
  avoid: Set<string>;
  /**
   * Lowercase words the leak check would find inside a fake host: every word
   * of a person, a one-word value of any kind (a company's name without its
   * legal form too), and the words of any value joined by hyphens, of this
   * call or `known`, the carried mapping's among them. No word of a host label
   * drawn is one, nor the label itself.
   * (Names and local-part words already avoid every input and `known` word:
   * see `avoid`.)
   */
  realWords?: Set<string>;
  isAllowedHost(host: string): boolean;
  /** Where every fake is claimed and paired with the value as written. */
  log: PairLog;
  /** The input texts. A fake made of digits must not be written in them already, or unblind would rewrite that text too. */
  texts?: readonly string[];
  /** The language of a value that says nothing about its own, when the caller does not give the text's. English if unset. */
  lang?: Lang;
  /**
   * Hosts the leak check looks for, in lower case: the ones this call and the
   * earlier turns replace. One written inside a link's path or query is
   * replaced there too, or the leak check would find it.
   */
  heldHosts?: ReadonlySet<string>;
  /** Addresses the leak check looks for, in lower case: one written inside a link always gets a fake. */
  heldEmails?: ReadonlySet<string>;
}

/** A step of the known mailboxes at a host, read back from their last character (see `boxesByHost`). */
interface BoxNode {
  next: Map<string, BoxNode>;
  box?: string;
}

export class Surrogates {
  // Which real name, if any, can share a mailbox word from an earlier turn.
  private mailboxOwner = new Map<string, string | null>();
  private used = new Set<string>();
  private tokenRole = new Map<string, 'first' | 'last'>();
  private tokenFake = new Map<string, string>();
  /** Name words a person span of this call wrote. */
  private written = new Set<string>();
  private tokenLang = new Map<string, Lang>();
  /** Particles a known name writes capitalised ("Al" of "Al Brenner"), lower-cased: written capitalised, they are name words. */
  private nameParticles = new Set<string>();
  /** Capital letters a known full name has as a part (`O` of `O Li`): they get a fake like any other name word. */
  private nameLetters = new Set<string>();
  private memo = new Map<string, string>();
  private pools = new Map<string, { list: string[]; at: number }>();
  /** One independent stream per kind of draw, so adding one kind of fake never shifts another. */
  private readonly rng: { pool: Rng; misc: Rng; digits: Rng; local: Rng; typed: Rng; address: Rng };
  private readonly log: PairLog;
  private lowerTexts: string[] | undefined;
  private heldFinder: ((text: string) => Array<[number, number]>) | undefined;
  /** The mailboxes of `heldEmails` by host, each host's read from its last character back, made on first use. */
  private heldBoxes: Map<string, BoxNode> | undefined;
  private inputLabels: Set<string> | undefined;

  constructor(
    root: Rng,
    private readonly opts: SurrogateOptions,
  ) {
    this.rng = { pool: root.fork('pool'), misc: root.fork('misc'), digits: root.fork('digits'), local: root.fork('local'), typed: root.fork('typed'), address: root.fork('address') };
    this.log = opts.log;
  }

  // ------------------------------------------------------------------ helpers

  private free(c: string, person?: string): boolean {
    const l = asciiLower(c);
    const owner = this.mailboxOwner.get(l);
    return (owner === undefined || owner === person) && !this.used.has(l) && !this.opts.avoid.has(l);
  }

  /** Whether `word`, in any letter case, is a word of a real value (see `realWords`). */
  private realWord(word: string): boolean {
    return this.opts.realWords?.has(asciiLower(word)) ?? false;
  }

  private take(c: string): string {
    this.used.add(asciiLower(c));
    return c;
  }

  /**
   * Whether an input text writes the host label `label` (two words and a
   * hyphen) as two words of its own joined by a hyphen, a non-breaking one
   * (U+2011) too, in any letter case, alone or inside a longer chain
   * (`north-consulting-group`). The pairs are gathered once per call, so a
   * long text is read once however many labels are drawn.
   */
  private labelInInput(label: string): boolean {
    if (!this.inputLabels) {
      this.inputLabels = new Set();
      const letter = /\p{L}/u;
      for (const t of this.opts.texts ?? []) {
        // From each hyphen, the letters on both sides: each character is read a bounded number of times.
        const hyphens = /[-\u2011]/g;
        for (let m = hyphens.exec(t); m; m = hyphens.exec(t)) {
          const i = m.index;
          let a = i;
          while (a > 0 && letter.test(t[a - 1] as string)) a--;
          let z = i + 1;
          while (z < t.length && letter.test(t[z] as string)) z++;
          if (a < i && z > i + 1) this.inputLabels.add(`${t.slice(a, i)}-${t.slice(i + 1, z)}`.toLowerCase());
        }
      }
    }
    return this.inputLabels.has(label.toLowerCase());
  }

  /** True when unblind would find `fake` in an input text as it stands. */
  private inInput(fake: string): boolean {
    const f = fake.toLowerCase();
    this.lowerTexts ??= (this.opts.texts ?? []).map((t) => t.toLowerCase());
    if (!f || !this.lowerTexts.some((t) => t.includes(f))) return false;
    const find = fakeFinder([fake]);
    return (this.opts.texts ?? []).some((t) => find(t).length > 0);
  }

  /**
   * The fake for a name written `orig`. `render` puts a base fake in the
   * letter case of the text. A spelling that differs only in letter case from
   * the one holding that fake gets another case of the same fake. Any other
   * spelling ("María" beside "Maria") gets a base of its own from `fresh`.
   */
  private claimName(kind: Kind, orig: string, base: string, render: (base: string) => string, fresh: () => string): string {
    const had = this.log.fakeOf(kind, orig);
    if (had !== undefined) return had;
    const spell = `spell|${kind}|${orig.toLowerCase()}`;
    let b = this.memo.get(spell) ?? base;
    for (let round = 0; round < 20; round++) {
      // A base belongs to the first spelling that wrote it, in any of its letter cases.
      const first = this.log.firstOwnerOf(render(b));
      if (first !== undefined && first.toLowerCase() !== orig.toLowerCase()) {
        b = fresh();
        this.memo.set(spell, b);
        continue;
      }
      for (const f of caseVariants(render(b))) {
        const owner = this.log.ownerOf(f);
        if (owner === undefined || owner === orig) {
          this.log.claim(kind, orig, f);
          return f;
        }
        if (owner.toLowerCase() !== orig.toLowerCase()) break;
      }
      b = fresh();
      this.memo.set(spell, b);
    }
    return noFreeFake(kind);
  }

  /**
   * The fake for an address or link written `orig`: `fake`, or another letter
   * case of it when `orig` is another letter case of the value that holds it.
   * Unblind reads every letter case of a fake as its first pair, so a fake
   * another value holds is not shared in any case: `fresh` makes a new one.
   * `same` tells a spelling of this value from another value.
   */
  private claimPlain(
    kind: Kind,
    orig: string,
    fake: string,
    fresh?: (round: number) => string,
    same: (first: string) => boolean = (first) => first.toLowerCase() === orig.toLowerCase(),
  ): string {
    const had = this.log.fakeOf(kind, orig);
    if (had !== undefined) return had;
    let own = fake;
    if (fresh) {
      const held = (f: string): boolean => {
        const first = this.log.firstOwnerOf(f);
        return first !== undefined && !same(first);
      };
      for (let round = 0; round < 20 && held(own); round++) own = fresh(round);
      if (held(own)) return noFreeFake(kind);
    }
    for (const f of caseVariants(own)) if (this.log.claim(kind, orig, f)) return f;
    return noFreeFake(kind);
  }

  /** The fake for a number written `orig`: the first of `make(0)`, `make(1)`, ... that is free and not in the input. */
  private claimDigits(kind: Kind, orig: string, make: (attempt: number) => string): string {
    const had = this.log.fakeOf(kind, orig);
    if (had !== undefined) return had;
    for (let n = 0; n < 1000; n++) {
      const f = make(n);
      if (!this.inInput(f) && this.log.claim(kind, orig, f)) return f;
    }
    return noFreeFake(kind);
  }

  private syllables(): string {
    const r = this.rng.misc;
    const cons = 'bcdfglmnprstvz';
    const vow = 'aeiou';
    let s = '';
    for (let i = 0; i < 3; i++) s += cons[r.int(cons.length)]! + vow[r.int(vow.length)]!;
    return title(s);
  }

  private around(lang: Lang | undefined): Lang {
    return lang ?? this.opts.lang ?? 'en';
  }

  private pickFrom(poolName: string, list: readonly string[], person?: string): string {
    let p = this.pools.get(poolName);
    if (!p) {
      p = { list: this.rng.pool.shuffled(list), at: 0 };
      this.pools.set(poolName, p);
    }
    while (p.at < p.list.length) {
      const c = p.list[p.at++] as string;
      if (this.free(c, person)) return this.take(c);
    }
    // The list ran out: join two of its entries, the way double-barrelled names
    // are ("Hayes-Brooks"), leaving out any the input writes.
    const parts = p.list.filter((c) => !this.opts.avoid.has(asciiLower(c)));
    for (const a of parts) {
      for (const b of parts) {
        const c = `${a}-${b}`;
        if (a !== b && this.free(c)) return this.take(c);
      }
    }
    return this.freshWord();
  }

  private freshWord(): string {
    for (let i = 0; i < 500; i++) {
      const c = this.syllables();
      if (this.free(c)) return this.take(c);
    }
    return this.take(`${this.syllables()}${this.used.size}`);
  }

  private digitsLike(shape: string, keepFirst: boolean, r: Rng = this.rng.digits): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let out = '';
      let firstDigit = true;
      for (const ch of shape) {
        if (/\d/.test(ch)) {
          const lead = firstDigit && ch !== '0';
          out += keepFirst && firstDigit ? ch : String(r.digit(lead ? 1 : 0));
          firstDigit = false;
        } else if (/[A-Z]/.test(ch)) out += String.fromCharCode(65 + r.int(26));
        else if (/[a-z]/.test(ch)) out += String.fromCharCode(97 + r.int(26));
        else out += ch;
      }
      if (out !== shape || attempt === 49) return out;
    }
    return shape;
  }

  /** `memo` under `key`, or under `key#n` for the n-th alternative, made once by `make`. */
  private memoized(key: string, n: number, make: () => string): string {
    const k = n ? `${key}#${n}` : key;
    let v = this.memo.get(k);
    if (v === undefined) {
      v = make();
      this.memo.set(k, v);
    }
    return v;
  }

  // ------------------------------------------------------------------- people

  /**
   * Notes each word of a name as a first name or a surname, and the language
   * of its fake: the word's own, else that of the rest of the name, else
   * `around`. The first time a word is seen decides both. With `surname`, a
   * name of one word is a surname (`Holloway` of `Mr Holloway`), unless it is
   * on the first-name lists (`Sra. Lucía`).
   */
  registerPerson(text: string, around?: Lang, surname = false): void {
    const toks = [...text.matchAll(TOKEN_RE)].map((m) => m[0]).filter((t) => this.nameWord(t) && !this.particle(t));
    const comma = text.indexOf(',');
    const langs = nameLanguages(toks);
    toks.forEach((t, i) => {
      const key = nameKey(t);
      if (!this.tokenLang.has(key)) this.tokenLang.set(key, langs[i] ?? this.around(around));
      if (this.tokenRole.has(key)) return;
      let role: 'first' | 'last' = i === 0 ? 'first' : 'last';
      if (comma >= 0) role = text.indexOf(t) > comma ? 'first' : 'last';
      if (surname && toks.length === 1 && !FIRST_NAMES.has(asciiLower(t))) role = 'last';
      this.tokenRole.set(key, role);
    });
  }

  private newPersonFake(key: string): string {
    const role = this.tokenRole.get(key) ?? 'last';
    const lang = this.tokenLang.get(key) ?? this.around(undefined);
    const lists = N.FAKES[lang];
    if (role === 'first') {
      const gender = looksFemale(key) ? 'female' : 'male';
      return this.pickFrom(`${gender}|${lang}`, lists[gender], key);
    }
    return this.pickFrom(`last|${lang}`, lists.last, key);
  }

  /** The base fake of a name word, made with its pair the first time the word is seen. */
  private tokenBase(tok: string, origTok: string, primed = false): string {
    const key = nameKey(tok);
    let fake = this.tokenFake.get(key);
    if (!fake) {
      fake = this.newPersonFake(key);
      this.tokenFake.set(key, fake);
      this.log.reserve('person', uniformToTitle(origTok), fake, primed);
    }
    return fake;
  }

  /** Whether a name a text writes used the word `tok`. */
  wrote(tok: string): boolean {
    return this.written.has(nameKey(tok));
  }

  private personToken(tok: string, origTok: string = tok): string {
    this.written.add(nameKey(tok));
    const base = this.tokenBase(tok, origTok);
    return this.claimName('person', origTok, base, (b) => adaptCase(tok, b), () => this.newPersonFake(nameKey(tok)));
  }

  /** Whether `tok` of a person span gets a fake: see `nameWord`, and a capital letter a known full name has as a part. */
  private nameWord(tok: string): boolean {
    return nameWord(tok) || this.nameLetters.has(tok);
  }

  /** Whether `tok` is a particle a fake keeps: one on the list, unless a known name writes it capitalised and so does `tok`. */
  private particle(tok: string): boolean {
    const key = tok.toLowerCase();
    return N.PARTICLES.has(key) && !(/^\p{Lu}/u.test(tok) && this.nameParticles.has(key));
  }

  /** Gives a known name its fakes up front, so email locals and slugs can use them. */
  prime(text: string, around?: Lang): void {
    const words = [...text.matchAll(TOKEN_RE)].map((m) => m[0]);
    for (const w of words) if (/^\p{Lu}/u.test(w) && N.PARTICLES.has(w.toLowerCase())) this.nameParticles.add(w.toLowerCase());
    if (words.length > 1) for (const w of words) if (/^\p{Lu}$/u.test(w)) this.nameLetters.add(w);
    this.registerPerson(text, around);
    for (const w of words) {
      if (this.nameWord(w) && !this.particle(w)) this.tokenBase(w, w, true);
    }
  }

  /**
   * `text` is what detection saw (folded, invisibles stripped). `orig` is the
   * same span as written, so the pair log can restore it exactly. `around` is
   * the language of the text around it.
   */
  person(text: string, orig: string = text, around?: Lang): string {
    this.registerPerson(text, around);
    const from = orig === text ? null : visibleOffsets(orig);
    const asWritten = from && from.length === text.length ? from : null;
    // A name made only of particles ("Al", "De") was given in `known`: its words are replaced too.
    const words = text.match(TOKEN_RE) ?? [];
    const named = words.some((t) => this.nameWord(t) && !N.PARTICLES.has(t.toLowerCase()));
    // A one-letter word has no case habit of its own: in a name written in capitals ("O LI") its fake is written in capitals too.
    const shouted = habit(text) === 'upper';
    const out = text.replace(TOKEN_RE, (tok, offset: number) => {
      if (!this.nameWord(tok) || (named && this.particle(tok))) return tok;
      const origTok = asWritten ? orig.slice(asWritten[offset] as number, (asWritten[offset + tok.length - 1] as number) + 1) : tok;
      const fake = this.personToken(tok, origTok);
      return shouted && tok.length === 1 ? fake.toUpperCase() : fake;
    });
    // Look-alike letters or hidden characters outside the name words come back through a pair for the whole span.
    if (orig !== text) this.log.claim('person', orig, out);
    return out;
  }

  // ------------------------------------------------------------------ org/place

  /** An invented company of as many words as `core`: "Kestrel Partners" in English, "Asesores Lumera" in Spanish. */
  private newOrgFake(core: string, lang: Lang): string {
    const words = core.trim().split(/\s+/).length;
    const lists = N.FAKES[lang];
    const base = this.pickFrom(`orgBase|${lang}`, lists.orgBases);
    // A noun the text writes would leave a real word in the fake ("Talleres Norte" to "Talleres Lumera").
    const fresh = lists.orgNouns.filter((n) => !this.opts.avoid.has(asciiLower(n)));
    const nouns: string[] = [];
    for (let i = 1; i < words; i++) nouns.push(this.rng.misc.pick(fresh.length ? fresh : lists.orgNouns));
    return (lang === 'es' && nouns.length ? [nouns[0], base, ...nouns.slice(1)] : [base, ...nouns]).join(' ');
  }

  org(text: string, orig: string = text, around?: Lang): string {
    const m = N.ORG_SUFFIX.exec(text);
    const core = m ? text.slice(0, m.index) : text;
    const tail = m ? text.slice(m.index) : '';
    const lang = orgLanguage(text) ?? this.around(around);
    const key = `org|${asciiLower(core)}`;
    let fake = this.memo.get(key);
    if (!fake) {
      fake = this.newOrgFake(core, lang);
      this.memo.set(key, fake);
    }
    const out = this.claimName('org', orig, fake, (b) => caseLike(core, b) + tail, () => this.newOrgFake(core, lang));
    // The name without its suffix, for a reply that leaves the suffix out.
    if (m) this.log.reserve('org', core.trim(), out.slice(0, out.length - tail.length));
    return out;
  }

  /**
   * A place's fake: an address (a value with a digit) gets one of its shape,
   * unless `plain`, as in `random` mode, and anything else a town from the lists.
   */
  place(text: string, orig: string = text, around?: Lang, plain = false): string {
    const lang = placeLanguage(text) ?? this.around(around);
    if (!plain && /\d/u.test(text)) return this.claimDigits('place', orig, () => this.addressFake(text, lang));
    const pick = (): string => this.pickFrom(`place|${lang}`, N.FAKES[lang].places);
    const key = `place|${asciiLower(text)}`;
    let fake = this.memo.get(key);
    if (!fake) {
      fake = pick();
      this.memo.set(key, fake);
    }
    return this.claimName('place', orig, fake, (b) => caseLike(text, b), pick);
  }

  /**
   * An address of the same shape (see `addressPieces`): each run of name words
   * becomes a fake town from the lists, the same one wherever this call writes
   * that run, and each code gets new digits and letters in its layout, an
   * ordinal its own suffix (`42nd` to `17th`). Suffixes, unit words, street
   * types, particles and region codes stay as written.
   */
  private addressFake(text: string, lang: Lang): string {
    const r = this.rng.address;
    const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
    const code = (t: string): string => {
      const ord = /^(\d+)(st|nd|rd|th)$/iu.exec(t);
      if (ord) {
        const n = r.range(2, 99);
        const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
        return `${n}${(ord[2] as string) === (ord[2] as string).toUpperCase() ? s.toUpperCase() : s}`;
      }
      return [...t].map((c, i) => {
        if (/\d/u.test(c)) return String(i === 0 && c !== '0' ? r.range(1, 9) : r.digit());
        if (/\p{Lu}/u.test(c)) return letters[r.int(letters.length)] as string;
        if (/\p{Ll}/u.test(c)) return (letters[r.int(letters.length)] as string).toLowerCase();
        return c;
      }).join('');
    };
    return addressPieces(text).map((p) => {
      if (p.kind === 'keep') return p.text;
      if (p.kind === 'code') return code(p.text);
      const key = `addressName|${lang}|${asciiLower(p.text)}`;
      let fake = this.memo.get(key);
      if (!fake) {
        // One word, so a street keeps the length of a street name (`Calle Robledo 23`, not `Calle San Ginés del Monte 23`).
        fake = this.pickFrom(`addressName|${lang}`, N.FAKES[lang].places.filter((x) => !x.includes(' ')));
        this.memo.set(key, fake);
      }
      return caseLike(p.text, fake);
    }).join('');
  }

  // ------------------------------------------------------------ domain / email

  /**
   * "kestrel-consulting.example" in English, "asesoria-norte.example" in
   * Spanish. Unblind gives the label back where a reply writes it alone
   * (`north-consulting`, `North-Consulting`), so a label the input already
   * writes with its hyphen, in any letter case, is drawn again: that text
   * would not come back as written. A later turn that writes it is reported
   * in `collisions` instead.
   */
  private genDomain(lang: Lang): string {
    const r = this.rng.misc;
    const { domainNouns, domainNames } = N.FAKES[lang];
    for (let i = 0; i < 300; i++) {
      const noun = r.pick(domainNouns);
      const name = r.pick(domainNames);
      const label = lang === 'es' ? `${noun}-${name}` : `${name}-${noun}`;
      const d = `${label}.example`;
      // With a non-breaking hyphen (U+2011) the label is the same word to unblind.
      // No word of the label is a word of a real value: the leak check would find that value inside the fake.
      if (this.free(d) && !N.ORDINARY_LABELS.has(label) && !this.labelInInput(label) && !this.realWord(noun) && !this.realWord(name) && !this.realWord(label)) return this.take(d);
    }
    return this.take(`${this.syllables().toLowerCase()}-${this.used.size}.example`);
  }

  private rememberMailbox(real: string, fake: string): void {
    const words = (s: string): string[] => s.split(AT_RE, 1)[0]!.match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];
    const originals = words(real);
    words(fake).forEach((word, i) => {
      const key = asciiLower(word);
      const owner = originals[i] ? nameKey(originals[i]!) : null;
      const previous = this.mailboxOwner.get(key);
      this.mailboxOwner.set(key, previous === undefined || previous === owner ? owner : null);
    });
  }

  /**
   * The fake for one word of a local part or host label. With `again`, a word
   * that is drawn is drawn anew from that stream, for this one address: the
   * word keeps its fake everywhere else.
   */
  private localWord(run: string, lang: Lang, again?: Rng): string {
    const key = `lw|${run}`;
    const previous = !again && this.memo.get(key);
    if (previous) return previous;
    const person = this.tokenFake.get(nameKey(run));
    const fake = person ? asciiLower(person) : this.decompose(run) ?? this.drawLocal(run, lang, again);
    if (!again) this.memo.set(key, fake);
    return fake;
  }

  /** Only independent draws avoid person names. Mailboxes at different hosts can share a word. */
  private drawLocal(run: string, lang: Lang, rng = this.rng.local): string {
    const lists = N.FAKES[lang];
    const pool = [...lists.female, ...lists.male, ...lists.last];
    for (let i = 0; i < 200; i++) {
      const c = asciiLower(rng.pick(pool));
      if (c !== run && !this.opts.avoid.has(c) && !this.used.has(c) && !this.log.knows(c)) return c;
    }
    return asciiLower(this.freshWord());
  }

  /** "aruiz" or "anaruiz" built from names we already mapped. */
  private decompose(run: string): string | null {
    // No name or pair of names is this long, and probing every suffix of a long run would cost its length squared.
    if (run.length > DECOMPOSE_MAX) return null;
    for (let i = 1; i < run.length; i++) {
      const right = this.tokenFake.get(run.slice(i));
      if (!right) continue;
      const left = run.slice(0, i);
      const leftFake = this.tokenFake.get(left);
      if (leftFake && left.length > 1) return asciiLower(leftFake) + asciiLower(right);
      if (left.length === 1) {
        const hit = [...this.tokenFake.entries()].find(([k]) => k.startsWith(left) && this.tokenRole.get(k) === 'first');
        return (hit ? asciiLower(hit[1])[0]! : left) + asciiLower(right);
      }
    }
    return null;
  }

  private localFake(local: string, lang: Lang, again?: Rng): string {
    return local.replace(/\p{L}[\p{L}\p{M}]*|\d+/gu, (run) => {
      if (/\d/.test(run)) {
        const key = `dg|${run}`;
        let f = again ? undefined : this.memo.get(key);
        if (!f) {
          f = this.digitsLike(run, false, again);
          if (!again) this.memo.set(key, f);
        }
        return f;
      }
      const l = run.toLowerCase();
      if (N.ROLE_WORDS.has(l)) return run;
      // One or two letters are an initial, kept, unless they are a name the mapping holds (`Ab` of `Ab Quenby`).
      if (/^[a-z]{1,2}$/.test(l) && !this.tokenFake.has(nameKey(l))) return run;
      return this.localWord(l, lang, again);
    });
  }

  /**
   * The fake host for `host`, in the language of its own words or else
   * `around`. Its pair lets a reply that names the fake host alone come back.
   */
  domain(host: string, around?: Lang): string {
    const h = host.toLowerCase().replace(/\.$/, '');
    if (this.opts.isAllowedHost(h)) return host;
    const { prefix, reg } = splitHost(h);
    // A host the mapping already holds, from this call or an earlier turn, keeps that fake however it is written, and
    // so does a registrable part it holds: one host, one fake, whichever of `domain` and `wholeHost` drew it.
    const own = this.ownHost(h);
    if (own) return own;
    const lang = hostLanguage(h) ?? this.around(around);
    let fakeReg = this.ownHost(reg);
    if (!fakeReg) {
      fakeReg = this.genDomain(lang);
      this.memo.set(`domain|${reg}`, fakeReg);
      this.log.reserve('domain', reg, fakeReg);
    }
    if (!prefix) return fakeReg;
    // Short and common labels stay, unless the labels before the registrable part write a held host (`x.co` of
    // `x.co.ab.io` with `x.co` known): then each of them gets a fake word.
    const held = this.opts.heldHosts?.size ? (this.heldFinder ??= hostFinder(this.opts.heldHosts))(prefix).length > 0 : false;
    const fp = prefix
      .split('.')
      .map((l) => (!held && (N.COMMON_LABELS.has(l) || l.length <= 2) ? l : this.localWord(l, lang)))
      .join('.');
    const out = `${fp}.${fakeReg}`;
    this.memo.set(`host|${h}`, out);
    this.log.reserve('domain', h, out);
    return out;
  }

  /**
   * A fake for the whole of `host`, one it alone has, none of its labels kept:
   * for an address host that holds a held host (`x.co.ab.io`), where `domain`
   * would keep the short labels before its registrable part. A host the
   * mapping already holds keeps that fake (see `ownHost`), so one host never
   * gets two.
   */
  private wholeHost(host: string, around?: Lang): string {
    const h = host.toLowerCase().replace(/\.$/, '');
    if (this.opts.isAllowedHost(h)) return host;
    let out = this.ownHost(h);
    if (!out) {
      out = this.genDomain(hostLanguage(h) ?? this.around(around));
      this.memo.set(`host|${h}`, out);
      this.log.reserve('domain', h, out);
    }
    return out;
  }

  /**
   * The fake the mapping already holds for the whole of the host `h`, its
   * first labels included: one drawn on this call, by `domain` or
   * `wholeHost`, or a pair carried from an earlier turn.
   */
  private ownHost(h: string): string | undefined {
    return this.memo.get(`host|${h}`) ?? this.memo.get(`domain|${h}`);
  }

  /**
   * The fake of the address `local` `at` `host`. A private host gets its fake
   * host. A public provider's host stays when the address does (`info@gmail.com`)
   * or when the provider can never issue the fake mailbox (`ana_ruiz` at
   * Gmail). Any other fake mailbox at the provider could belong to someone,
   * so it goes to the provider's name under `.example` (`gmail.example`),
   * which RFC 2606 reserves and no mail server answers for.
   */
  private address(local: string, at: string, host: string, lang: Lang, again?: Rng, tail = ''): string {
    const fakeLocal = this.localFake(local, lang, again) + tail;
    if (!this.opts.isAllowedHost(host.toLowerCase())) return `${fakeLocal}${at}${this.domain(host, lang)}`;
    const keep = fakeLocal === local || N.unownableMailbox(fakeLocal, host.replace(/\.$/, ''));
    return `${fakeLocal}${at}${keep ? host : this.providerHost(host)}`;
  }

  /** `mail.gmail.com` as `mail.gmail.example`, numbered when another value holds that host already. */
  private providerHost(host: string): string {
    const h = host.toLowerCase().replace(/\.$/, '');
    const key = `pub|${h}`;
    let out = this.memo.get(key);
    if (!out) {
      const { prefix, reg } = splitHost(h);
      const name = `${prefix ? `${prefix}.` : ''}${reg.split('.')[0] as string}`;
      out = `${name}.example`;
      for (let i = 2; !this.free(out); i++) out = `${name}${i}.example`;
      this.take(out);
      this.memo.set(key, out);
    }
    return out;
  }

  /** A host written on its own in the text. */
  domainSpan(host: string, orig: string = host, around?: Lang): string {
    return this.claimPlain('domain', orig, this.domain(host, around));
  }

  email(text: string, orig: string = text, around?: Lang): string {
    const key = `email|${text.toLowerCase()}`;
    const at = AT_RE.exec(text);
    const had = this.memo.get(key);
    if (!at) return had ? this.claimPlain('email', orig, had) : text;
    const local = text.slice(0, at.index);
    const host = text.slice(at.index + at[0].length);
    const lang = addressLanguage(text, this.opts.isAllowedHost(host.toLowerCase())) ?? this.around(around);
    const build = (again?: Rng, tail = ''): string => this.address(local, at[0], host, lang, again, tail);
    const fake = had ?? build();
    this.memo.set(key, fake);
    // Two addresses can draw one fake: draws repeat by chance, and a continued mapping starts them over.
    // The second draws again from a stream of its own, so it never walks the draws of the addresses before it.
    let again: Rng | undefined;
    let numbered = false;
    // `orig` is the address as written, look-alike letters and all, and `text` is the one value those spellings fold to.
    const same = (first: string): boolean => stripInvisible(foldLookalikes(first)).toLowerCase() === text.toLowerCase();
    const fresh = (round: number): string => {
      again ??= this.rng.local.fork(`again|${text.toLowerCase()}`);
      let next = numbered ? '' : build(again);
      // A local part with nothing drawn in it, names and role words alone, comes out the same: it is numbered.
      // So is one still taken after a dozen draws, at a host with more addresses than there are words, with a
      // number from a range that grows each round.
      if (numbered || round >= 12 || next.toLowerCase() === fake.toLowerCase()) {
        numbered = true;
        next = build(undefined, String(round < 12 ? round + 2 : 100 + again.int(10 ** (round - 10))));
      }
      this.memo.set(key, next);
      return next;
    };
    return this.claimPlain('email', orig, fake, fresh, same);
  }

  // ----------------------------------------------------------------------- url

  url(raw: string, orig: string = raw, around?: Lang): string {
    const key = `url|${raw}`;
    let out = this.memo.get(key);
    if (!out) {
      const m = /^(https?:\/\/)?([^/?#:]+)(:\d+)?([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(raw);
      if (!m) return raw;
      const [, scheme = '', host = '', port = '', path = '', query = '', frag = ''] = m;
      const lang = hostLanguage(host) ?? this.around(around);
      const fakeHost = /^\d+\.\d+\.\d+\.\d+$/.test(host) ? this.typedId(host, 'ipv4') : this.domain(host, lang);
      out = `${scheme}${fakeHost}${port}${this.urlTokens(path, lang)}${this.urlTokens(query, lang)}${this.urlTokens(frag, lang)}`;
      this.memo.set(key, out);
    }
    return this.claimPlain('url', orig, out);
  }

  /**
   * A link's path, query or fragment with its private parts replaced. A
   * percent escape stays as written, so a link that decodes still decodes,
   * except an escape of a letter or digit inside a scrambled word or
   * identifier, written as the escape of its new character, and the two
   * characters after a `%` that starts no escape of a whole character, which
   * are scrambled with an identifier as 0.6.0 scrambled them. A secret
   * field's value is scrambled as a whole. Addresses get their fakes, and a
   * host the leak check looks for gets its fake host exactly where the leak
   * check would find it in the decoded link (see `heldHosts`).
   */
  private urlTokens(s: string, lang: Lang): string {
    if (!s) return s;
    let out = '';
    let at = 0;
    for (const m of s.matchAll(SECRET_FIELD)) {
      const [whole, field, value] = m as unknown as [string, string, string];
      if (decodeLink(value).text.replace(/[^A-Za-z0-9]/g, '').length < 12) continue;
      const start = m.index + field.length;
      out += this.linkStretch(s.slice(at, start), lang) + this.secretValue(value);
      at = m.index + whole.length;
    }
    return out + this.linkStretch(s.slice(at), lang);
  }

  /**
   * A secret field's value, every letter and digit scrambled, written ones and
   * escaped ones alike (`%4A` becomes the escape of another capital), and
   * every other escape kept as written.
   */
  private secretValue(value: string): string {
    return value.replace(/%[0-9A-Fa-f]{2}|[A-Za-z0-9]+/g, (w) => {
      if (!w.startsWith('%')) return this.digitsLike(w, false);
      const ch = String.fromCharCode(parseInt(w.slice(1), 16));
      return /[A-Za-z0-9]/.test(ch) ? `%${this.digitsLike(ch, false).charCodeAt(0).toString(16).toUpperCase()}` : w;
    });
  }

  /**
   * A stretch of a link with no secret field: addresses, held hosts, then its
   * words. An address is read on the text as written. Its local part takes in
   * the escapes of local-part characters before it and what lies between
   * them (`dana%2Bteam%40...`), never an escape of `:`, `/`, `=`, `&`, `?` or
   * `#`. A held host that starts the local part is replaced on its own, and
   * the address starts after it, when some of the local part is left
   * (`quorvex%2Ees-ana.ruiz%40...`); a held host inside or ending the local
   * part (`dana=quorvex.example@bounce...`, `belen.ortega-quorvex.example-7@`)
   * is the address's, replaced whole as 0.6.0 did.
   */
  private linkStretch(s: string, lang: Lang): string {
    if (!s) return s;
    /** A stretch to replace; an address read below also keeps where its at sign is, its at sign and its host. */
    /** A piece of the stretch; an address also keeps where its at sign is, its at sign, its host and how that is written. */
    type Piece = { start: number; end: number; rep: () => string; at?: number; sign?: string; dom?: string; wh?: string; full?: string; whole?: boolean };
    /**
     * The host of an address that starts at `from`, where 0.6.0's own pattern read it up to `end060`: read on from
     * there over dots and labels, written or escaped alike (`mail.gmail%2Ecom.harlow.example`,
     * `post.example%2Eex%61mple`), as far as it is a host (the last label of letters), and decoded, so the known-address check, the
     * allow-list and the role-word rule see the whole mailbox. It stops short where an address is read right after it
     * whose local part it would take (`zenmail.test%2E%41nfo%2B%40harlow.example`). `wh` is the host as written when
     * it reaches past 0.6.0's reading; `whole` says it holds a held host, so its fake is a host of its own.
     */
    const readHost = (from: number, end060: number): { end: number; dom: string; wh?: string; full?: string; whole?: boolean } => {
      // The labels after 0.6.0's reading, as `[start, end]`: its last label read on over escapes of letters, digits and
      // hyphens (`post.example%78`, which 0.6.0 stopped at), then each label after a dot written or escaped.
      const labels: Array<[number, number]> = [];
      const label = (a: number, from060: number): number => {
        HOST_LABEL.lastIndex = a;
        if (!HOST_LABEL.test(s)) return a;
        // A label never ends in a hyphen (`ex%61mple-@`): one there is the text's, after the host.
        let e = HOST_LABEL.lastIndex;
        while (e > a && (s[e - 1] === '-' || (e - 3 >= a && /^%2[Dd]$/.test(s.slice(e - 3, e))))) e -= s[e - 1] === '-' ? 1 : 3;
        if (e > a) labels.push([from060, e]);
        return e < HOST_LABEL.lastIndex ? -1 : e;
      };
      let pos = end060;
      // A held host that starts inside a label the host would read (`cedar.example%61b.io3f9`, `yahoo.com%2Emx%61b.io`
      // with `ab.io` held) stays a held host: that label is read up to where it starts, and the host no further. So
      // does one that starts a label of its own with more of the host after it that is no held host
      // (`post.example%2Eab%2Eio.post.example`). One that starts a label and ends the host, alone or with held hosts
      // right after it (`x.co%2Eab%2Eio`, `x.example%2Eab%2Eio%2Eab%2Eio`), is part of the host, which gets a fake
      // host of its own, none of its labels kept.
      let lo = 0;
      let hi = held.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((held[mid] as [number, number, string])[0] < end060) lo = mid + 1;
        else hi = mid;
      }
      let stop = s.length;
      if (s[end060] === '%') pos = label(end060, from + s.slice(from, end060).lastIndexOf('.') + 1);
      while (pos > 0) {
        HOST_DOT.lastIndex = pos;
        if (!HOST_DOT.test(s)) break;
        const a = HOST_DOT.lastIndex;
        const e = label(a, a);
        if (e === a) break;
        pos = e;
      }
      // Whether the held host `k`, and the ones right after it, each starting the label after the last one's, reach the
      // end of the labels: worked out once for each held host, so a chain of them is read once.
      const lastEnd = labels.length ? (labels[labels.length - 1] as [number, number])[1] : 0;
      const labelAfter = new Map<number, number>();
      for (let i = 0; i + 1 < labels.length; i++) labelAfter.set((labels[i] as [number, number])[1], (labels[i + 1] as [number, number])[0]);
      const toEnd = new Map<number, boolean>();
      const endsHost = (k: number): boolean => {
        const path: number[] = [];
        let ends = false;
        for (let j = k; ; j++) {
          const known = toEnd.get(j);
          if (known !== undefined) {
            ends = known;
            break;
          }
          path.push(j);
          const he = (held[j] as [number, number, string])[1];
          if (he === lastEnd) {
            ends = true;
            break;
          }
          if (labelAfter.get(he) === undefined || (held[j + 1] as [number, number, string] | undefined)?.[0] !== labelAfter.get(he)) break;
        }
        for (const j of path) toEnd.set(j, ends);
        return ends;
      };
      let inHost = s.length;
      for (const [a, e] of labels) {
        for (; lo < held.length && (held[lo] as [number, number, string])[0] < e; lo++) {
          const h = (held[lo] as [number, number, string])[0];
          // Inside the label: where it starts, or within the read-on of 0.6.0's last label; or starting it with more
          // of the host after it.
          if ((h > a && (h > end060 || a < end060)) || (h === a && !endsHost(lo))) {
            stop = h;
            break;
          }
          if (h === a) inHost = Math.min(inHost, h);
        }
        if (stop < s.length) break;
      }
      // 0.6.0's reading, decoded where it is written with escapes (`gmail%2Ecom`), with how it is written.
      const as060 = (full?: string): { end: number; dom: string; wh?: string; full?: string } => {
        const w060 = s.slice(from, end060);
        return w060.includes('%') ? { end: end060, dom: decodeLink(w060).text, wh: w060, full } : { end: end060, dom: w060, full };
      };
      if (!labels.length) return as060();
      // Whether an address is read right after the labels, whose local part they would start
      // (`zenmail.test%2E%41nfo%2B%40harlow.example`): one scan from the last label decides it for every label, since
      // the labels and dots between are all local-part characters.
      LOCAL_THEN_AT.lastIndex = (labels[labels.length - 1] as [number, number])[1];
      let next = LOCAL_THEN_AT.test(s);
      if (next) {
        HOST_AFTER.lastIndex = LOCAL_THEN_AT.lastIndex;
        next = HOST_AFTER.test(s);
      }
      for (let i = labels.length - 1; i >= 0; i--) {
        const [a, whole] = labels[i] as [number, number];
        if (a >= stop) continue;
        const e = Math.min(whole, stop);
        if (!/^[A-Za-z]{2,}$/.test(decodeLink(s.slice(a, e)).text)) continue;
        const wh = s.slice(from, e);
        const dom = decodeLink(wh).text;
        // Read shorter where another address follows, where the longer reading would end in an allowed host that
        // 0.6.0's own reading is not (`harlow.example%2Egmail.com`), so a private host is never kept as an allowed one,
        // and where both are allowed but the longer one would keep what the link's words would change, as 0.6.0 changed
        // it (`post.example%74enant4711.post.example`, `post.example%2Emercer.post.example`): the rest is read as the
        // link's words then. The known-address check still sees the whole host (`full`).
        const allowed060 = this.opts.isAllowedHost(decodeLink(s.slice(from, end060)).text.toLowerCase());
        const allowed = this.opts.isAllowedHost(dom.toLowerCase());
        const scrambles = allowed && this.wouldChange(s.slice(end060, e));
        if (next || (!allowed060 && allowed) || scrambles) return as060(dom);
        // A private host 0.6.0 read and replaced, some of whose labels the longer reading's fake could keep (`ab.xy` of
        // `ab.xy%2Eprivate.example`, `ab` of `ab.xy%2Eexample`), makes the host one of its own too, none of its labels kept,
        // unless a held host comes before its registrable part, which has `domain` replace each label.
        // A mapping that already holds a fake for the host keeps it (see `ownHost`): drawn from the host written plainly
        // (`kim@ab.xy.private.example`), that fake keeps the labels the plain form keeps, as 0.6.0 keeps them there.
        const keeps060 = !allowed060 && !this.holdsHeld(splitHost(dom.toLowerCase()).prefix);
        return inHost < e || keeps060 ? { end: e, dom, wh, whole: true } : { end: e, dom, wh };
      }
      return as060();
    };
    /** The fake of the host `dom` written `wh`: each dot as the separator written in its place, or as written where kept. */
    const hostFake = (dom: string, wh?: string, whole?: boolean): string => {
      const fake = whole ? this.wholeHost(dom, lang) : this.domain(dom, lang);
      return wh === undefined ? fake : fake.toLowerCase() === dom.toLowerCase() ? wh : this.writtenDots(wh, fake);
    };
    const pieces: Piece[] = [];
    const dec = decodeLink(s);
    const held = this.opts.heldHosts?.size
      ? (this.heldFinder ??= hostFinder(this.opts.heldHosts))(dec.text).map(([ds, de]): [number, number, string] => [dec.start[ds] as number, dec.end[de - 1] as number, dec.text.slice(ds, de)])
      : [];
    const dropped = new Set<number>();
    let h = 0;
    let floor = 0;
    const address = (start: number, local: string, sign: string, written060: string): number => {
      const at = start + local.length;
      const { end, dom, wh, full, whole } = readHost(at + sign.length, at + sign.length + written060.length);
      // The escapes of local-part characters right before it, and what lies between them, are its own.
      let first = start >= 3 && ANY_ESCAPE.test(s.slice(start - 3, start)) ? Surrogates.localStart(s, start, floor) : start;
      // Hits come in order, as do addresses: skip the hits that end before this address.
      while (h < held.length && (held[h] as [number, number, string])[1] <= first) h++;
      let from = first;
      const inLocal: number[] = [];
      for (let k = h; k < held.length && (held[k] as [number, number, string])[0] < end; k++) {
        if ((held[k] as [number, number, string])[0] < at) {
          inLocal.push(k);
          from = Math.max(from, (held[k] as [number, number, string])[1]);
        } else dropped.add(k);
      }
      // A held host that starts the local part stands alone when some of the local part is left after it; one
      // inside the local part or ending it (`belen.ortega-quorvex.example@`, `dana=quorvex.example@`) is the address's.
      const opens = inLocal.length > 0 && (held[inLocal[0] as number] as [number, number, string])[0] <= first;
      if (opens && /[A-Za-z0-9]/.test(s.slice(from, at))) first = from;
      else for (const k of inLocal) dropped.add(k);
      const written = s.slice(first, at);
      pieces.push({ start: first, end, rep: () => this.linkAddress(written, sign, dom, lang, wh, full, whole), at, sign, dom, wh, full, whole });
      floor = end;
      return end;
    };
    EMAIL_IN_LINK.lastIndex = 0;
    for (let m = EMAIL_IN_LINK.exec(s); m; m = EMAIL_IN_LINK.exec(s)) {
      const end = address(m.index, m[1] as string, m[2] as string, m[3] as string);
      EMAIL_IN_LINK.lastIndex = end;
    }
    // Every address 0.6.0's own pattern reads in the stretch is replaced as 0.6.0 replaced it, where the reading
    // above left it (`dana%61@...`, `ana.ruiz%37@...`, `100%ana.ruiz@...`, a second one after a `-`), its host with
    // it. Where that reading took the host into another address (`orteg%61@sns.quorvex.example+ana@...`), the local
    // part 0.6.0 read before it still gets 0.6.0's fake.
    const read = new Uint32Array(s.length + 1);
    for (const p of pieces) read.fill(1, p.start + 1, p.end + 1);
    for (let i = 1; i <= s.length; i++) read[i] = (read[i] as number) + (read[i - 1] as number);
    const free = (a: number, b: number): boolean => read[b] === read[a];
    const fallback: Piece[] = [];
    let after = 0;
    let next = 0;
    /**
     * The host 0.6.0 read from `at` to `end`, replaced as a host. Where it went into the local part of an address read
     * above (`dana%61@team.example-belen@...`), it is still 0.6.0's, and that address starts after it, so no word of
     * the host is kept as a role word, whatever is left of the local part before it.
     */
    const hostOf060 = (at: number, end: number, sign: string, host: string, hostWh?: string, local?: { first: number; written: string; full?: string }, whole?: boolean): boolean => {
      // With the local part before it (`local`), the address is written whole, so the known-address check, the
      // allow-list and the role-word rule see local part and host together, as for any other address.
      const piece = (): Piece => (local
        ? { start: local.first, end, rep: () => this.linkAddress(local.written, sign, host, lang, hostWh, local.full, whole), dom: host, wh: hostWh }
        : { start: at, end, rep: () => sign + hostFake(host, hostWh, whole), dom: host, wh: hostWh });
      if (free(at, end)) {
        fallback.push(piece());
        return true;
      }
      let k = next;
      while (k < pieces.length && (pieces[k] as Piece).start <= at) k++;
      const p = pieces[k];
      if (p?.at === undefined || !(p.start < end && end <= p.at && free(at, p.start))) return false;
      fallback.push(piece());
      // The address read above keeps its host as written (`cedar.example%2Eorg` keeps its `%2E`).
      const { at: pAt, sign: pSign = '@', dom: pDom = '', wh: pWh, full: pFull, whole: pWhole } = p;
      const rest = s.slice(end, pAt);
      if (/[A-Za-z0-9]/.test(rest)) {
        p.start = end;
        p.rep = () => this.linkAddress(rest, pSign, pDom, lang, pWh, pFull, pWhole);
      } else {
        p.start = pAt;
        p.rep = () => pSign + hostFake(pDom, pWh, pWhole);
      }
      return true;
    };
    for (const [start, local, sign, host060] of this.oldAddresses(s, 0, s.length)) {
      const at = start + local.length;
      // The host is read whole across escaped dots, as for an address found above.
      const { end, dom: host, wh, full, whole } = readHost(at + sign.length, at + sign.length + host060.length);
      // A piece that covers the start of the local part (`cedar.example@thirdhost.example_belen.ortega@...`, read as
      // one address above) leaves the rest of it: the address starts after that piece. Pieces come in order.
      while (next < pieces.length && (pieces[next] as Piece).end <= start) next++;
      let first = start;
      for (let k = next; k < pieces.length && (pieces[k] as Piece).start < at; k++) first = Math.max(first, (pieces[k] as Piece).end);
      if (first >= at) {
        // The whole local part is another piece's (`harlow.example@sns...` read as one address above): the host
        // 0.6.0 read after it still gets its fake.
        hostOf060(at, end, sign, host, wh, undefined, whole);
        after = end;
        continue;
      }
      if (first === start && s[start - 1] === '%' && ANY_ESCAPE.test(s.slice(start - 1, start + 2))) {
        // A local part that starts inside an escape of a letter or digit (`dana%61@`, `rui%7A@`), or inside the UTF-8
        // escapes of a letter (`jos%C3%A9@`), is read with them and the local-part characters before them, decoded, as
        // the rest of the link reads words, clipped where another piece ends (`...@cedar.example_belen.orteg%61@`).
        // Inside any other escape (`%2B`, `%40`, `%E2%82%AC`) it starts after it, so the escape is never split and
        // still decodes.
        let wide = Surrogates.localStart(s, start + 2, after);
        for (let k = next - 1; k >= 0 && (pieces[k] as Piece).end > wide; k--) wide = Math.max(wide, (pieces[k] as Piece).end);
        first = wide < start ? wide : start + 2;
      }
      const written = s.slice(first, at);
      if (!/[A-Za-z0-9]/.test(written)) {
        // Nothing of the local part is left to replace (`%E2%82%AC@team.example-belen@...`): the host still gets its fake.
        hostOf060(at, end, sign, host, wh, undefined, whole);
      } else if (free(first, end)) {
        // The same reading as an address found above, the known-address check included.
        fallback.push({ start: first, end, rep: () => this.linkAddress(written, sign, host, lang, wh, full, whole), dom: host, wh, whole });
      } else if (free(first, at)) {
        // Its host went into the local part of an address read above (`dana%61@team.example-belen@...`,
        // `suppor%74%40gmail.com%2Bbilling%40...`): the address is written whole where its host can be taken back,
        // and the local part alone otherwise.
        if (!hostOf060(at, end, sign, host, wh, { first, written, full }, whole)) {
          fallback.push({ start: first, end: at, rep: () => this.writtenLocal(written, this.noHeldHost(this.localFake(decodeLocal(written), lang), lang)) });
        }
      }
      after = end;
    }
    let f = 0;
    let before = 0;
    // The addresses read above, in order, and how far the last one before a hit reaches: no glued run reaches back past it.
    const addresses = pieces.slice();
    let ahead = 0;
    let reached = 0;
    // Where the next hit kept starts: the run glued after a hit stops there, so no two pieces overlap.
    const nextHit: number[] = [];
    for (let k = held.length - 1, at = s.length; k >= 0; k--) {
      nextHit[k] = at;
      if (!dropped.has(k)) at = (held[k] as [number, number, string])[0];
    }
    held.forEach(([start, end, host], k) => {
      if (dropped.has(k)) return;
      // Hits and fallback addresses come in order: skip the addresses that end before this hit.
      while (f < fallback.length && (fallback[f] as Piece).end <= start) f++;
      if (f < fallback.length && (fallback[f] as Piece).start < end) return;
      for (; ahead < addresses.length && (addresses[ahead] as Piece).start < start; ahead++) reached = Math.max(reached, Math.min((addresses[ahead] as Piece).end, start));
      const floor = Math.max(before, reached, f > 0 ? (fallback[f - 1] as Piece).end : 0);
      // Letters or digits glued before the host (`12345quorvex.example`, `ana@host.example12345quorvex.example`) are
      // scrambled where 0.6.0 scrambled the token they made with the host's first label (six letters or digits or
      // more, a digit among them, the two characters after a `%` included), read back no further than the piece before,
      // so a long run of glued hosts is read once. Where that piece is an address, the run after its host is decided
      // with the host's last label below (`ana@host.example1234q%75orvex` reads `example1234q`). What is scrambled
      // reads back no further than the piece before too, over letters, digits and escapes of them
      // (`x9y8z%3573019quorvex`), an escaped one written as the escape of its new character. Any other escape before
      // them stays as written (`%2Fabc`, `Invoice%0A`, `Caf%C3%A9`, the double-encoded `%2540`), so a link that decoded
      // still decodes; after a `%` that starts no escape of a whole character (`%A912345`, no UTF-8 before it), the
      // two characters are the identifier's, as 0.6.0 read them.
      let raw = start;
      while (raw > floor && /[A-Za-z0-9]/.test(s[raw - 1] as string)) raw--;
      const token = s.slice(raw, start) + (/^[A-Za-z0-9]*/.exec(s.slice(start, end))?.[0] ?? '');
      let first = start;
      for (;;) {
        if (first - 3 >= floor && ANY_ESCAPE.test(s.slice(first - 3, first))) {
          const code = parseInt(s.slice(first - 2, first), 16);
          if (code < 0x80 && /[A-Za-z0-9]/.test(String.fromCharCode(code))) {
            first -= 3;
            continue;
          }
          if (code >= 0x80 && !utf8EndingAt(s, first)) first -= 2;
          else if (code === 0x25 && /^[0-9A-Fa-f]{2}/.test(s.slice(first, start))) {
            // `%25` and two hex digits: a double-encoded escape, kept whole where it encodes a separator (`%2540`).
            const next = parseInt(s.slice(first, first + 2), 16);
            if (next >= 0x20 && next < 0x7f && !/[A-Za-z0-9]/.test(String.fromCharCode(next))) first += 2;
          }
          break;
        }
        if (first > floor && /[A-Za-z0-9]/.test(s[first - 1] as string)) {
          first--;
          continue;
        }
        break;
      }
      const lead = s.slice(first, start);
      const scramble = lead !== '' && token.length >= 6 && this.scrambled(token) && free(first, start);
      if (!scramble) first = start;
      const head = (): string => (scramble ? this.scrambleWritten(lead) : '');
      // Letters or digits glued after the host (`quorvex.e%78amplebelen`) are scrambled with it, as 0.6.0 scrambled
      // the token they made, up to where the next held host starts (`quorvex.examplequorvex.example`, `buildboxbuildbox`).
      // Escapes of letters and digits are part of the run (`ab.io%37%33019`), each written as the escape of its new character.
      let stop = end;
      const limit = nextHit[k] as number;
      for (;;) {
        if (stop + 3 <= limit && ANY_ESCAPE.test(s.slice(stop, stop + 3)) && /[A-Za-z0-9]/.test(String.fromCharCode(parseInt(s.slice(stop + 1, stop + 3), 16)))) stop += 3;
        else if (stop < limit && /[A-Za-z0-9]/.test(s[stop] as string)) stop++;
        else break;
      }
      const glued = s.slice(end, stop);
      if (glued && free(end, stop) && !(f < fallback.length && (fallback[f] as Piece).start < stop)) {
        pieces.push({ start: first, end: stop, rep: () => head() + this.heldHost(s.slice(start, end), host, lang) + this.scrambleWritten(glued) });
        before = stop;
      } else {
        pieces.push({ start: first, end, rep: () => head() + this.heldHost(s.slice(start, end), host, lang) });
        before = end;
      }
    });
    for (const p of fallback) pieces.push(p);
    pieces.sort((a, b) => a.start - b.start);
    // Letters or digits glued after an address's host (`ana@host.example3f9a`), with escapes of them
    // (`55501%399k3`), are scrambled where they make a token of six or more with a digit with the host's last label,
    // as 0.6.0 read it: that is more than 0.6.0 scrambled, since 0.6.0 often read the address apart from what follows.
    // The decision reads the whole run, into the next piece if it runs on (`example3f9ab%2Eio` with `ab.io` held);
    // what is scrambled stops where the next piece starts.
    pieces.forEach((p, i) => {
      if (p.dom === undefined) return;
      GLUED.lastIndex = p.end;
      // The host's last letters and digits, read back from its end: a pattern anchored at the end would try every place.
      let last = p.dom.length;
      while (last > 0 && /[A-Za-z0-9]/.test(p.dom[last - 1] as string)) last--;
      const token = p.dom.slice(last) + (GLUED.exec(s)?.[0] ?? '');
      if (token.length < 6 || !this.scrambled(token)) return;
      const limit = (pieces[i + 1] as Piece | undefined)?.start ?? s.length;
      let stop = p.end;
      for (;;) {
        if (stop + 3 <= limit && ANY_ESCAPE.test(s.slice(stop, stop + 3)) && /[A-Za-z0-9]/.test(String.fromCharCode(parseInt(s.slice(stop + 1, stop + 3), 16)))) stop += 3;
        else if (stop < limit && /[A-Za-z0-9]/.test(s[stop] as string)) stop++;
        else break;
      }
      if (stop === p.end) return;
      const run = s.slice(p.end, stop);
      const rep = p.rep;
      p.end = stop;
      p.rep = () => rep() + this.scrambleWritten(run);
    });
    let out = '';
    let at = 0;
    for (const p of pieces) {
      out += this.linkWords(s.slice(at, p.start)) + p.rep();
      at = p.end;
    }
    return out + this.linkWords(s.slice(at));
  }

  /**
   * The addresses 0.6.0's own pattern reads in `s` from `from` to `to`, as
   * start, local part, at sign (`@` or `%40`) and host: the local-part
   * characters right before an at sign, then a host, as its leftmost matches
   * found them. Each at sign looks back no further than the last address, so
   * the stretch is read once.
   */
  private oldAddresses(s: string, from: number, to: number): Array<[number, string, string, string]> {
    const out: Array<[number, string, string, string]> = [];
    const part = s.slice(from, to);
    if (!part.includes('@') && !part.includes('%40')) return out;
    let at = 0;
    LINK_AT.lastIndex = 0;
    for (let m = LINK_AT.exec(part); m; m = LINK_AT.exec(part)) {
      let start = m.index;
      while (start > at && LOCAL_CHAR.test(part[start - 1] as string)) start--;
      if (start === m.index) continue;
      HOST_AFTER.lastIndex = m.index + m[0].length;
      const host = HOST_AFTER.exec(part)?.[0] ?? Surrogates.escapedHost(part, m.index + m[0].length);
      if (!host) continue;
      out.push([from + start, part.slice(start, m.index), m[0], host]);
      at = m.index + m[0].length + host.length;
      LINK_AT.lastIndex = at;
    }
    return out;
  }

  /**
   * A host written with escapes that 0.6.0's pattern does not read, at `from`
   * in `s`: labels of letters, digits, hyphens and escapes of them, joined by
   * dots written or escaped (`gmail%2Ecom`, `gmail.c%6Fm`), up to the first
   * label after the first of two letters or more once decoded. The labels
   * after it are left for `readHost`, which reads them on as it does after a
   * host 0.6.0 read (`post%2Etenant4711%2Epost` then `%2Eexample`). Null when
   * there is none, or when it has no escape (0.6.0's pattern reads that one).
   */
  private static escapedHost(s: string, from: number): string | null {
    let end = -1;
    let pos = from;
    for (let n = 0; end < 0; n++) {
      HOST_LABEL.lastIndex = pos;
      if (!HOST_LABEL.test(s)) break;
      const e = HOST_LABEL.lastIndex;
      if (n > 0 && /^[A-Za-z]{2,}$/.test(decodeLink(s.slice(pos, e)).text)) end = e;
      HOST_DOT.lastIndex = e;
      if (!HOST_DOT.test(s)) break;
      pos = HOST_DOT.lastIndex;
    }
    const host = end > from ? s.slice(from, end) : '';
    return host.includes('%') ? host : null;
  }

  /**
   * The fake of an address in a link whose local part is written `written`,
   * escapes and all: the local part decoded gets its fake, written back with
   * each separator as `written` writes the one in its place (`+` as `%2B`).
   * An address the leak check looks for (`heldEmails`) is never kept as it
   * stands, a role mailbox at a public provider included.
   */
  private linkAddress(written: string, sign: string, dom: string, lang: Lang, writtenHost?: string, fullHost?: string, whole?: boolean): string {
    const local = decodeLocal(written);
    // A host that holds a held host gets a host of its own, none of its labels kept (`x.co%2Eab%2Eio`), and no other
    // fake is drawn for it, so a later turn finds only that one in the mapping.
    let fake = whole && !this.opts.isAllowedHost(dom.toLowerCase()) ? `${this.localFake(local, lang)}${sign}${this.wholeHost(dom, lang)}` : this.address(local, sign, dom, lang);
    let fakeLocal = fake.slice(0, fake.lastIndexOf(sign));
    // No known mailbox is kept in the fake. The leak check reads an address without the separators before its first
    // letter or digit (`-team@`), and every mailbox a local part holds: the whole of it and what follows each separator
    // in it (`cedar.example+info` holds `info`, `dana+info` holds `+info` and `info`), as an address glued after another
    // one reads. Where the host was read shorter than it might go (`yahoo.com%2Emx@other.example`), the longer reading
    // counts too. Where the fake keeps the local part, or the end of it, as written (`dana+info` gives `prescott+info`,
    // `info` a role word), the longest known mailbox it ends in gets a fake word for each word of it, and the words
    // before it stay as the fake has them, so a long local part does not grow. The known mailboxes at the host are read
    // from the fake's last character back, one character at a time, and the reading stops at the first one no known
    // mailbox there has, so neither a long local part, a long known mailbox nor a long known list costs more than
    // reading the fake once.
    let tail = 0;
    const lowerFake = fakeLocal.toLowerCase();
    /**
     * The known mailboxes at `host` that the fake ends in, each starting it, after a separator in it, or with a
     * separator of its own (`+info` in `dana+info`).
     */
    const endings = (host: string | undefined): void => {
      if (host === undefined) return;
      let node = (this.heldBoxes ??= Surrogates.boxesByHost(this.opts.heldEmails)).get(host.toLowerCase());
      for (let i = lowerFake.length - 1; node && i >= 0; i--) {
        node = node.next.get(lowerFake[i] as string);
        if (node?.box !== undefined && (i === 0 || !/[a-z0-9]/.test(lowerFake[i - 1] as string) || !/[a-z0-9]/.test(lowerFake[i] as string))) tail = Math.max(tail, node.box.length);
      }
    };
    endings(dom);
    endings(fullHost);
    if (tail) {
      fakeLocal = fakeLocal.slice(0, fakeLocal.length - tail) + fakeLocal.slice(fakeLocal.length - tail).replace(/\p{L}[\p{L}\p{M}]*|\d+/gu, (run) => (/\d/.test(run) ? this.digitsLike(run, false) : this.localWord(run.toLowerCase(), lang)));
      const host = this.opts.isAllowedHost(dom.toLowerCase()) ? (N.unownableMailbox(fakeLocal, dom) ? dom : this.providerHost(dom)) : whole ? this.wholeHost(dom, lang) : this.domain(dom, lang);
      fake = `${fakeLocal}${sign}${host}`;
    }
    const hostOut = fake.slice(fakeLocal.length + sign.length);
    fakeLocal = this.noHeldHost(fakeLocal, lang);
    // A host read across escaped dots keeps each separator as written (`%2E` stays `%2E`), or stays whole where kept.
    const host = writtenHost === undefined ? hostOut : hostOut.toLowerCase() === dom.toLowerCase() ? writtenHost : this.writtenDots(writtenHost, hostOut);
    return this.writtenLocal(written, fakeLocal) + sign + host;
  }

  /**
   * The mailboxes of `emails` (`box@host`, lower case) by host, each host's
   * as a tree read from a mailbox's last character back: a node holds the
   * mailbox that ends there, if any.
   */
  private static boxesByHost(emails: ReadonlySet<string> | undefined): Map<string, BoxNode> {
    const out = new Map<string, BoxNode>();
    for (const address of emails ?? []) {
      const at = address.lastIndexOf('@');
      if (at <= 0) continue;
      const host = address.slice(at + 1);
      let node: BoxNode | undefined = out.get(host);
      if (!node) out.set(host, (node = { next: new Map() }));
      for (let i = at - 1; i >= 0; i--) {
        const ch = address[i] as string;
        let child: BoxNode | undefined = node.next.get(ch);
        if (!child) node.next.set(ch, (child = { next: new Map() }));
        node = child;
      }
      node.box = address.slice(0, at);
    }
    return out;
  }

  /**
   * `local`, a local part's fake decoded, with no held host left in it: the
   * rewrite keeps one- and two-letter words as initials, which can leave a
   * short held host as it stands (`ab.io1234ana@` with `ab.io` held). Each
   * word of such a host is given a fake word, as a known address's is.
   */
  private noHeldHost(local: string, lang: Lang): string {
    if (!this.opts.heldHosts?.size) return local;
    const hits = (this.heldFinder ??= hostFinder(this.opts.heldHosts))(local);
    if (!hits.length) return local;
    let out = '';
    let at = 0;
    for (const [a, b] of hits) {
      if (a < at) continue;
      out += local.slice(at, a) + local.slice(a, b).replace(/\p{L}[\p{L}\p{M}]*|\d+/gu, (run) => (/\d/.test(run) ? this.digitsLike(run, false) : this.localWord(run.toLowerCase(), lang)));
      at = b;
    }
    return out + local.slice(at);
  }

  /**
   * `host` with each dot written as the separator in the same place from the
   * right in `written` (`.` or `%2E`). A fake that keeps a held host (a carried
   * one that kept `x.co`, now known) is written with plain dots, so the leak
   * check finds it and withholds the text, however the link escaped them.
   */
  private writtenDots(written: string, host: string): string {
    if (this.holdsHeld(host)) return host;
    const seps = written.match(/\.|%2[Ee]/g) ?? [];
    const labels = host.split('.');
    return labels.map((l, i) => (i === 0 ? '' : (seps[seps.length - (labels.length - i)] ?? '.')) + l).join('');
  }

  /** Whether the fake host `host` keeps a held host as it stands (a carried fake that kept `x.co`, now known). */
  private holdsHeld(host: string): boolean {
    return !!this.opts.heldHosts?.size && (this.heldFinder ??= hostFinder(this.opts.heldHosts))(host).length > 0;
  }

  /** `fakeLocal` with each separator written as the local part `written` writes the one in its place (`+` as `%2B`). */
  private writtenLocal(written: string, fakeLocal: string): string {
    const seps = written.match(/%[0-9A-Fa-f]{2}|[^A-Za-z0-9]/g) ?? [];
    let next = 0;
    return [...fakeLocal].map((c) => {
      if (/[A-Za-z0-9]/.test(c)) return c;
      // The separators of a fake local part are its real one's, in order.
      while (next < seps.length && decodeLink(seps[next] as string).text !== c) next++;
      return next < seps.length ? (seps[next++] as string) : c;
    }).join('');
  }

  /**
   * Where a local part in a link starts that ends at `start`, reading back no
   * further than `floor`: over local-part characters and escapes of them
   * (`dana%2Bteam`, `merc%65r`), never over an escape of `:`, `/`, `=`, `&`,
   * `?` or `#`. A `%` before two hex letters that make no ASCII character
   * (`100%dana`) is a bare `%`: as 0.6.0 read it, the letters after it belong
   * to the local part and the `%` ends it.
   */
  private static localStart(s: string, start: number, floor: number): number {
    let first = start;
    for (let i = start; i > floor;) {
      if (i >= 3 && ANY_ESCAPE.test(s.slice(i - 3, i))) {
        if (parseInt(s.slice(i - 2, i), 16) >= 0x80) {
          // A letter written as its UTF-8 escapes (`n%C3%BA%C3%B1ez`) is the local part's; any other character, or
          // part of one, ends it, never split.
          const whole = utf8EndingAt(s, i);
          if (!whole) return i - 2;
          if (!LETTER.test(whole.ch)) return first;
          i = whole.from;
          first = i;
          continue;
        }
        if (!LOCAL_ESCAPE.test(s.slice(i - 3, i))) break;
        i -= 3;
        first = i;
      } else if (LOCAL_CHAR.test(s[i - 1] ?? '')) first = --i;
      else break;
    }
    return first;
  }

  /**
   * The fake of a held host written `written` in a link, `host` decoded: each
   * dot of the fake written as the separator in the same place from the right
   * (`.` stays `.`, `%2E` stays `%2E`), and its hyphens as `written` writes one.
   * A fake that keeps a held host is written as it stands, plain dots and all,
   * so the leak check finds that host and withholds the text.
   */
  private heldHost(written: string, host: string, lang: Lang): string {
    const fake = this.domain(host, lang);
    if (this.holdsHeld(fake)) return fake;
    const seps = written.match(/\.|%2[Ee]/g) ?? [];
    const hyphen = /%2[Dd]/.exec(written)?.[0] ?? '-';
    const labels = fake.split('.');
    // The dot before label `i` is the `labels.length - i`-th from the right.
    return labels.map((l, i) => (i === 0 ? '' : (seps[seps.length - (labels.length - i)] ?? '.')) + l.replaceAll('-', hyphen)).join('');
  }

  /**
   * The words of a stretch of a link, read on decoded characters as `linkWord`
   * says, so an escape inside an id (`712%334567`) does not keep it whole. A
   * changed character is written back as it was written: an escaped one as
   * the escape of its new character.
   */
  private linkWords(s: string): string {
    // A run 0.6.0 scrambled with an escape's digits in it (`bank%2F71234` read `2F71234`) is scrambled still,
    // the escape kept: what reaches the blind text is never more than 0.6.0 let through.
    s = s.replace(/[A-Za-z0-9]{6,}/g, (tok, at: number) => {
      if (s[at - 1] !== '%' || !this.scrambled(tok)) return tok;
      // A mapped name right after an escape of a character that is no letter or digit (`%20Mercer`) is left for the
      // run reading below, which gives it its fake; after an escaped letter or digit (`%41Mercer`) the six or more
      // characters are scrambled, as 0.6.0 scrambled them.
      const escaped = String.fromCharCode(parseInt(s.slice(at, at + 2), 16));
      if (!/[A-Za-z0-9]/.test(escaped) && this.tokenFake.has(nameKey(tok.slice(2)))) return tok;
      return tok.slice(0, 2) + this.digitsLike(tok.slice(2), false);
    });
    return s.replace(LINK_RUN, (run) => {
      if (!run.includes('%')) return run.replace(LINK_WORD, (w) => this.linkWord(w));
      // Read as written, between its escapes, as 0.6.0 read it: a mapped name beside an escaped letter
      // (`Mercer%7A`, `Dana%61`) gets its fake, which the decoded word (`Mercerz`) would not give it.
      const raw = run.replace(/%[0-9A-Fa-f]{2}|[^%]+/g, (part) => (part.startsWith('%') ? part : part.replace(LINK_WORD, (w) => (this.tokenFake.has(nameKey(w)) ? this.linkWord(w) : w))));
      if (raw !== run) return raw;
      const dec = decodeLink(run);
      const out = dec.text.replace(LINK_WORD, (w) => this.linkWord(w));
      if (out === dec.text) return run;
      if (out.length !== dec.text.length) return out;
      let back = '';
      for (let i = 0; i < out.length; i++) {
        const written = run.slice(dec.start[i], dec.end[i]);
        const code = out.charCodeAt(i);
        // Half of a pair of UTF-16 units has no escape of its own: the run is written plainly.
        if (code >= 0xd800 && code <= 0xdfff) return out;
        // A character outside ASCII is written as its UTF-8 escapes, so the link still decodes.
        back += out[i] === dec.text[i] ? written : written.length === 3 ? (code < 0x80 ? `%${code.toString(16).toUpperCase()}` : encodeURIComponent(out[i] as string)) : (out[i] as string);
      }
      return back;
    });
  }

  /** Whether a word of a link is scrambled: it holds a digit or looks like an opaque token. */
  private scrambled(tok: string): boolean {
    const opaque = tok.length >= 20 && /[A-Z]/.test(tok) && /[a-z]/.test(tok) && (tok.match(/[a-z][A-Z]/g) ?? []).length >= 3;
    return (/\d/.test(tok) || opaque) && /^[A-Za-z0-9]+$/.test(tok);
  }

  /**
   * `run`, letters, digits and escapes of them (`x9y8z%35`), scrambled as one:
   * each escape written as the escape of its new character.
   */
  private scrambleWritten(run: string): string {
    const dec = decodeLink(run);
    const fake = this.digitsLike(dec.text, false);
    let out = '';
    for (let i = 0; i < fake.length; i++) out += (dec.end[i] as number) - (dec.start[i] as number) === 3 ? `%${fake.charCodeAt(i).toString(16).toUpperCase()}` : (fake[i] as string);
    return out;
  }

  /**
   * Whether `stretch` of a link would change when read as its words (see
   * `linkWords`): a run of six letters or digits or more that `scrambled`
   * takes, the two characters after a `%` counted as 0.6.0 counted them
   * (`%2Emercer`), a word of it decoded that is scrambled or a mapped name, or
   * a mapped name written between escapes, which `linkWords` reads as written
   * (`Dana%61`, `Mercer%7A`).
   */
  private wouldChange(stretch: string): boolean {
    if ((stretch.match(/[A-Za-z0-9]{6,}/g) ?? []).some((tok) => this.scrambled(tok))) return true;
    if ((stretch.replace(/%[0-9A-Fa-f]{2}/g, ' ').match(LINK_WORD) ?? []).some((w) => this.tokenFake.has(nameKey(w)))) return true;
    return (decodeLink(stretch).text.match(LINK_WORD) ?? []).some((w) => this.scrambled(w) || this.tokenFake.has(nameKey(w)));
  }

  /** One word of a link: scrambled (see `scrambled`), or its fake when it is a mapped name. */
  private linkWord(tok: string): string {
    if (this.scrambled(tok)) return this.digitsLike(tok, false);
    const mapped = this.tokenFake.get(nameKey(tok));
    return mapped ? adaptCase(tok, mapped) : tok;
  }

  // ----------------------------------------------------- phone / iban / id

  /** The international prefix and the national number of a written phone number. */
  private static phoneParts(raw: string): { lead: number; cc: string; national: string } {
    const digits = raw.replace(/\D/g, '');
    let cc = '';
    if (/^\s*(\+|00)/.test(raw)) {
      const rest = raw.replace(/^\s*(\+|00)/, '').replace(/\D/g, '');
      for (let n = 3; n >= 1; n--) {
        if (N.COUNTRY_CODES.has(rest.slice(0, n))) {
          cc = rest.slice(0, n);
          break;
        }
      }
      if (!cc) cc = rest.slice(0, 2);
    }
    const lead = /^\s*00/.test(raw) ? 2 : 0;
    return { lead, cc, national: digits.slice(lead + cc.length) };
  }

  /**
   * The key a national number's fake is kept under. The same digits with and
   * without the country code share one (`+34 612 ...` and `612 ...`), but
   * not across countries, whose rules differ: a UK fake can be a digit
   * longer, which a Spanish number of the same digits must not take.
   */
  private static natKey(cc: string, national: string): string {
    const plan = cc === '' && /^[6-9]\d{8}$/.test(national) ? '34' : cc === '' && /^[1-9]\d{9}$/.test(national) ? '1' : cc;
    return `nat|${plan}|${national}`;
  }

  /**
   * A fake national number that keeps what kind of line it is, in a range no
   * subscriber holds where the country has one. A Spanish mobile (6, or 7 and
   * a digit other than 0) becomes 75 to 79, which the plan keeps in reserve for
   * mobiles and has not attributed. Every UK number becomes one of the ranges
   * Ofcom keeps for drama and never allocates ("Telephone numbers for use in TV
   * and radio drama programmes", ofcom.org.uk/phones-and-broadband/phone-numbers/numbers-for-drama),
   * chosen by its leading digits (see `ukDrama`). A North American number,
   * any ten digits after +1 or written as a ten-digit number without a country
   * code, becomes NXX-555-0100 to 0199, the range NANPA keeps for fiction in
   * every area code. These have no such range and keep live digits: a Spanish
   * landline (81 to 88 or 91 to 98), a Spanish special-rate number (70x, 800,
   * 900, 902, which keeps its three digits), a ten-digit national number
   * with a leading 0 that is not 01 or 080 (its first three digits stay), and
   * any other country (a leading 0 and the digit after it, and with a country
   * code its first digit).
   */
  private phoneNational(cc: string, national: string): string {
    const r = this.rng.digits;
    const any = (): string => String(r.digit());
    const from = (digits: string): string => digits[r.int(digits.length)] as string;
    const rest = (out: string, length = national.length): string => {
      while (out.length < length) out += any();
      return out;
    };
    for (let attempt = 0; attempt < 50; attempt++) {
      let out: string;
      if ((cc === '34' || cc === '') && /^[6-9]\d{8}$/.test(national)) {
        const first = national[0] as string;
        if (first !== '6' && national[1] === '0') out = rest(national.slice(0, 3));
        else out = rest(first === '6' || first === '7' ? `7${from('56789')}` : first + from('12345678'));
      } else if (cc === '44' && /^[1-9]\d{6,9}$/.test(national)) {
        // A UK number of seven to nine digits (some 0800 and small-town lines) has no drama range of its length, so its fake has ten.
        out = rest(Surrogates.ukDrama(national), 10);
      } else if (cc === '44' && /^0[1-9]\d{6,9}$/.test(national)) {
        // `+44 (0) 20 ...`: the 0 a reader drops when dialling from abroad stays where it is written.
        out = rest(`0${Surrogates.ukDrama(national.slice(1))}`, 11);
      } else if (cc === '' && (/^0[1-9]\d{9}$/.test(national) || /^0(?:1\d{8}|80[08]\d{4,6})$/.test(national))) {
        // A shorter UK number written with its 0 (`0800 157000`, `0800 1570`) gets a fake of eleven digits, like the one above.
        // Without a country code only the shapes that are British count: 01 and nine digits (Dublin is 01 and seven) and
        // freephone 0800 or 0808 (other countries use 080 too).
        out = rest(`0${Surrogates.ukDrama(national.slice(1))}`, 11);
      } else if (cc === '' && /^0\d{9}$/.test(national)) {
        out = rest(national.slice(0, 3));
      } else if ((cc === '1' && national.length === 10) || (cc === '' && /^[1-9]\d{9}$/.test(national))) {
        // An NXX area code, never N11 and never a 9 in the middle, then 555-01XX.
        let area: string;
        do area = from('23456789') + from('012345678') + any();
        while (area.slice(1) === '11');
        out = rest(`${area}55501`);
      } else {
        out = cc ? rest(national.slice(0, 1)) : this.digitsLike(national, false);
        if (!cc && /^0\d/.test(national)) out = national.slice(0, 2) + out.slice(2);
      }
      if (out !== national) return out;
    }
    return this.digitsLike(national, false);
  }

  /**
   * The first seven digits of the Ofcom drama range for a UK national number
   * written without its 0, leaving three digits to draw: the area's own range
   * for London (020 7946 0xxx), Leeds to Reading (0113 to 0118 496 0xxx),
   * Birmingham, Edinburgh, Glasgow, Liverpool and Manchester (0121 to 0161 496
   * 0xxx), Tyneside (0191 498 0xxx) and Cardiff (029 2018 0xxx), mobiles 07700
   * 900xxx, UK-wide 0306 999 0xxx, freephone 0808 157 0xxx, premium rate 0909
   * 879 0xxx, and for any other number the range with no area, 01632 960xxx.
   * Northern Ireland goes to 01632 too, because sources disagree on its range.
   */
  private static ukDrama(national: string): string {
    if (/^7/.test(national)) return '7700900';
    if (/^20/.test(national)) return '2079460';
    if (/^(?:11[3-8]|1[2-6]1)/.test(national)) return `${national.slice(0, 3)}4960`;
    if (/^191/.test(national)) return '1914980';
    if (/^29/.test(national)) return '2920180';
    if (/^3/.test(national)) return '3069990';
    if (/^80/.test(national)) return '8081570';
    if (/^9/.test(national)) return '9098790';
    return '1632960';
  }

  phone(raw: string, orig: string = raw): string {
    const { lead, cc, national } = Surrogates.phoneParts(raw);
    return this.claimDigits('phone', orig, (n) => {
      const fakeNat = this.memoized(Surrogates.natKey(cc, national), n, () => this.phoneNational(cc, national));
      let seen = 0;
      let used = 0;
      let out = '';
      for (const ch of raw) {
        if (!/\d/.test(ch)) {
          out += ch;
          continue;
        }
        if (seen < lead + cc.length) {
          out += ch;
          seen++;
        } else {
          out += fakeNat[used++] ?? ch;
        }
      }
      // A fake longer than the number it stands for (a nine-digit UK number) writes its last digits after the rest.
      return out + fakeNat.slice(used);
    });
  }

  private ibanCheck(country: string, bban: string): string {
    const num = (bban + country + '00').replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
    const mod = Number(BigInt(num) % 97n);
    return String(98 - mod).padStart(2, '0');
  }

  iban(raw: string, orig: string = raw): string {
    const value = compact(raw);
    return this.claimDigits('iban', orig, (n) => {
      const fake = this.memoized(`iban|${value}`, n, () => {
        const country = value.slice(0, 2);
        const bban = this.digitsLike(value.slice(4), false);
        return country + this.ibanCheck(country, bban) + bban;
      });
      let i = 0;
      let out = '';
      for (const ch of raw) {
        if (!/[A-Za-z0-9]/.test(ch)) out += ch;
        else {
          const substitute = fake[i++] ?? ch;
          out += /[a-z]/.test(ch) ? substitute.toLowerCase() : substitute;
        }
      }
      return out;
    });
  }

  /**
   * A fake with the layout of `raw`. `reject` says a draw spells a value the
   * leak check would report (`RIO` beside a known `Río`); such a draw is taken
   * again, up to ID_ATTEMPTS times, and the last one stays.
   */
  id(raw: string, orig: string = raw, reject: (fake: string) => boolean = () => false): string {
    return this.claimDigits('id', orig, (n) => this.memoized(`id|${raw.toLowerCase()}`, n, () => {
      const expiry = /^(?:0[1-9]|1[0-2])\/(?:\d{2}|\d{4})$/.test(raw);
      const draw = (): string => expiry
        ? String(this.rng.digits.range(1, 12)).padStart(2, '0') + '/' + this.digitsLike(raw.slice(3), false)
        : this.digitsLike(raw, false);
      let fake = draw();
      for (let i = 1; i < ID_ATTEMPTS && reject(fake); i++) fake = draw();
      return fake;
    }));
  }

  /**
   * A fake that passes the same check as `raw` and keeps what kind of value it
   * is (card network, NIE letter, CIF type, VAT country). The same value in
   * another layout ("4111 1111 ..." and "4111-1111-...") gets the same fake.
   */
  typedId(raw: string, scheme: IdScheme, orig: string = raw): string {
    const ip = scheme === 'ipv4' || scheme === 'ipv6';
    const canon = scheme === 'ipv6' ? (parseIpv6(raw) ?? []).join(':') : scheme === 'ipv4' ? raw : compact(raw);
    const fakeOf = (n: number): string => {
      const fake = this.memoized(`tid|${scheme}|${canon}`, n, () => {
        let f = '';
        for (let i = 0; i < 1000; i++) {
          f = fakeId(ip ? raw : compact(raw), scheme, this.rng.typed);
          if (this.free(f)) break;
        }
        return this.take(f);
      });
      return ip ? fake : renderLikeId(raw, fake);
    };
    // An IPv6 address written in another layout is the same address in another letter case of its hex digits.
    if (scheme === 'ipv6') return this.claimPlain('id', orig, fakeOf(0));
    return this.claimDigits('id', orig, fakeOf);
  }

  // ------------------------------------------------------------- continuing

  /**
   * Load the pairs of an earlier call, so a value seen before gets the same
   * fake again and a new value never gets a fake that is already taken. The
   * first pair of a value holds its base fake. A later pair of the same value
   * with another fake is a spelling that got a base of its own.
   */
  restore(pairs: readonly Pair[]): void {
    const keep = (key: string, fake: string, kind: Kind, real: string): void => {
      const had = this.memo.get(key);
      if (had === undefined) this.memo.set(key, fake);
      else if (had.toLowerCase() !== fake.toLowerCase()) this.memo.set(`spell|${kind}|${real.toLowerCase()}`, fake);
    };
    for (const p of pairs) {
      const real = p.real;
      const fake = p.fake;
      switch (p.kind) {
        case 'person': {
          const key = nameKey(real);
          const base = uniformToTitle(fake);
          const had = this.tokenFake.get(key);
          // A new spelling of this word later gets a fake in the same language.
          const lang = fakeLanguage(base);
          if (lang && !this.tokenLang.has(key)) this.tokenLang.set(key, lang);
          if (had === undefined) this.tokenFake.set(key, base);
          else if (had.toLowerCase() !== base.toLowerCase()) this.memo.set(`spell|person|${real.toLowerCase()}`, base);
          this.take(fake);
          break;
        }
        case 'org':
          if (!N.ORG_SUFFIX.test(real)) keep(`org|${asciiLower(real)}`, canonicalName(fake), 'org', real);
          // A Spanish fake leads with its noun ("Asesores Lumera"), so every word is taken.
          for (const w of fake.split(/\s+/)) this.take(w);
          break;
        case 'place':
          keep(`place|${asciiLower(real)}`, canonicalName(fake), 'place', real);
          this.take(fake);
          break;
        case 'domain':
          if (!this.memo.has(`domain|${real.toLowerCase()}`)) this.memo.set(`domain|${real.toLowerCase()}`, fake.toLowerCase());
          this.take(fake);
          break;
        case 'email':
          this.rememberMailbox(real, fake);
          if (!this.memo.has(`email|${real.toLowerCase()}`)) this.memo.set(`email|${real.toLowerCase()}`, fake);
          break;
        case 'url': {
          // A mailbox can share its word only when the link preserves the mailbox slots.
          const locals = (url: string): string[] => Array.from(decodeLink(url).text.matchAll(EMAIL_IN_LINK), (m) => m[1]!);
          const before = locals(real);
          const after = locals(fake);
          after.forEach((word, i) => this.rememberMailbox(before.length === after.length ? before[i]! : '', word));
          if (!this.memo.has(`url|${real}`)) this.memo.set(`url|${real}`, fake);
          break;
        }
        case 'phone': {
          const r = Surrogates.phoneParts(real);
          const f = Surrogates.phoneParts(fake);
          const key = Surrogates.natKey(r.cc, r.national);
          if (f.national.length >= r.national.length && !this.memo.has(key)) this.memo.set(key, f.national);
          break;
        }
        case 'iban': {
          const key = `iban|${compact(foldLookalikes(real))}`;
          if (!this.memo.has(key)) this.memo.set(key, compact(fake));
          break;
        }
        case 'id': {
          const typed = detectIds(real);
          const t = typed.length === 1 && typed[0]!.start === 0 && typed[0]!.end === real.length ? typed[0]!.scheme : null;
          const key = t === 'ipv4' || t === 'ipv6'
            ? `tid|${t}|${t === 'ipv6' ? (parseIpv6(real) ?? []).join(':') : real}`
            : t ? `tid|${t}|${compact(real)}` : `id|${real.toLowerCase()}`;
          if (!this.memo.has(key)) this.memo.set(key, t && t !== 'ipv4' && t !== 'ipv6' ? compact(fake) : fake);
          this.take(fake);
          break;
        }
        default:
          break;
      }
    }
  }

  // ------------------------------------------------------------- for unblind

  /** Letters seen as first names, used to spot invented names in a reply. */
  static firstNameSet(): Set<string> {
    return FIRST_NAMES;
  }
}

const FIRST_NAMES = new Set([...N.FEMALE_FIRST, ...N.MALE_FIRST].map(asciiLower));
