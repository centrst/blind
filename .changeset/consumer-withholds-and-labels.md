---
"@centrst/blind": minor
---

A company sender written in capitals is a company. `"QUORVEX LTD" <billing@quorvex.example>` used to be learned as a person, one word at a time, legal suffix included, so every later `Ltd.` in the conversation was a name and the leak check failed on a footer such as `© 2026 Harlow Pte Ltd.`. A display name whose last word is a legal form in any letter case is now an org, as it is in Title case. A legal form alone (`Ltd`, `LLC`, `GmbH`, `Pte`) is never a word of a person's name: not in a sender, not in a `known` person (`Quorvex Ltd` given as a person replaces `Quorvex` and leaves `Ltd`), and not when a mapping from an earlier version holds one. Such a pair stays in the mapping and still restores, but it is no longer looked for or leak-checked.

A host the mapping holds is replaced inside another link too: as a path segment (`https://invoice.payhost.example/i/quorvex.example/inv`) and inside a percent-encoded link in the query. The leak check found it there before, so the whole text had to be withheld. Percent escapes in a link's path and query now stay as written, so an encoded link still decodes; `%2F` before a long word used to be scrambled with it.

`unblind` gives back a substitute host's label written alone. A model often writes `your north-consulting address` or `North Consulting says`. A label blind drew, two words or more joined by a hyphen, now comes back as the label of the real host when it is written as blind wrote it, in capitals, or with each word capitalised, with the hyphen or a space. Any other form, and a label two real hosts or a real value of the mapping share, stays as written and is listed in `invented`. A one-word label is left alone, since it may be an ordinary word. Blind no longer draws a host label the input already writes, with a hyphen or a space, so that text still round trips.

Upgrading: the mapping format is unchanged. The blind text changes for the same input and mapping where a capitals sender, a known person with a legal form, a held host inside a link or a percent escape is involved.
