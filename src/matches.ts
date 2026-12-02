/**
 * The matches of the global pattern `re` in `text`, in order, as
 * `text.matchAll(re)` gives them, found with `exec` on `re` itself.
 * `matchAll` copies the pattern on every call, which costs more than the
 * search on a short text, and a stream searches many short texts. Each search
 * starts from where the last match ended, so code between matches may use `re`
 * too, and `re` is left at the start when the loop ends.
 */
export function* matches(re: RegExp, text: string): Generator<RegExpExecArray> {
  // Without `g`, `exec` would find the first match again and again: refused, as `matchAll` refuses it.
  if (!re.global) throw new TypeError('matches: the pattern must have the g flag');
  const wide = /[uv]/.test(re.flags);
  let at = 0;
  try {
    for (;;) {
      re.lastIndex = at;
      const m = re.exec(text);
      if (!m) return;
      // After an empty match the next search starts one character on, a whole code point in unicode mode, as in `matchAll`.
      at = m[0] !== '' ? re.lastIndex : re.lastIndex + (wide && (text.codePointAt(re.lastIndex) ?? 0) > 0xffff ? 2 : 1);
      yield m;
    }
  } finally {
    re.lastIndex = 0;
  }
}
