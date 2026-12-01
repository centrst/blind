# Changelog

All notable changes to this project are written down here. Changesets writes each version's entry from the notes in `.changeset`, grouped as major, minor and patch changes. The project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## 0.6.1

### Patch Changes

- 532b026: Restore lower-case person fakes only when the mapping contains the exact spelling.

## 0.6.0

### Minor Changes

- 7c4ad5f: Find more of the names and identifiers that appear in mail. Names are recognized in more display headers, labels, titles and signatures, including names next to a mailbox and full recipient names that overlap a surname already in the mapping. Repeated companies can be replaced without their legal suffix.

  Address recognition covers internationalized mailboxes, several explicit written-out email spellings, domains after a web cue, and more postal layouts. Blind also recognizes grouped UK landlines, nonbreaking phone separators, strong login cues, more printed ID layouts, and valid IBANs with irregular separator groups. Explicit vCard blocks give Blind context for names and postal fields. Matching reads through invisible formatting and decomposed accents while keeping the original spelling in the mapping.

  These changes can produce more substitutions for the same text and seed. Built-in detection reads composed text and ignores invisible formatting. Caller detectors still receive the same-length fold and return offsets into it.

## 0.5.0

### Minor Changes

- f8f1960: A name from an earlier turn no longer turns ordinary words into names. With a mapping passed in, blind used to look for every word of every person and company it had met, in any letter case. After a sender called `Work From Home` or `Will Harrow`, the words `work`, `from`, `home` and `will` were replaced by fake names in every later text. A person or company from an earlier turn is now found again, and leak-checked, where it is written with a capital. All in lower case it is left as written and not reported. A value in `known` is matched in any letter case as before, and so are addresses, hosts, phones, ids and places from earlier turns, names in scripts without letter case and names inside a link. A name the same call finds itself, in a sender line or a greeting, is still reported in lower case in that call.

  The leak check no longer reports a fake as a leak. A fake from an earlier turn can spell a name the conversation meets later, and that copy used to make `leaks.ok` false although the text held nothing private there. A name or company read inside a fake blind wrote over another value is now no hit. It stays a hit when the value written over holds the name, when the copy stands outside what blind wrote, and when the name is in `known`.

  Upgrading: a name blind learned in an earlier turn and a later turn writes all in lower case (`thanks, priya`) now goes out as written unless that turn finds the name itself. List the people and companies you know in `known` on every turn to keep them matched in any letter case. The mapping format is unchanged. This is a minor release because the blind text changes for the same input and mapping.

### Patch Changes

- c778315: A mapping blind wrote is always taken on the next turn. Blind could write a pair it then refused: the one letter of a name given in `known` with an initial (`J` of `Dana J. Mercer`, in `fake` and `random` mode), and one character or an id with no ASCII letter or digit that a caller's detector marked. Passing that mapping back made every later call throw `invalid-known`, which ended the conversation. Such a pair now stays in the mapping and restores as before, and blind does not look for its value bare in later turns. Give the whole name in `known` again to have the initial replaced with it. The mapping format is unchanged.
- c72be3c: The leak check no longer reports the joining word of a name. A sender called `Anna from Harborview` made every `from` in the other texts of the call a `person` hit, so `leaks.ok` was false on text that held nothing of the name. A word a person's name writes in lower case between two capitalised ones now joins the name as `de la` does and is not looked for alone. The other words of the name are checked as before, and so is every word of a name written all in lower case or with a lower-case first or last word. The blind text and the mapping are unchanged.

## 0.4.0

0.3.1 was prepared but never published, so 0.4.0 is the first version on npm after 0.3.0 and carries the 0.3.1 fix as well, listed under Patch Changes.

Upgrading from 0.3.0: the same input and seed can produce a different blind copy. Postal addresses that used to go out as written are now replaced as places, and new fake addresses and phone numbers differ. Existing mappings keep their earlier fakes in later turns, and those may still be deliverable or dialable. Start a new mapping from the original text to use the safer fakes; do not pair it with old blind text or replies. The reserved phone ranges apply to `fake` mode; `random` mode is unchanged. The mapping format is unchanged.

### Minor Changes

- e57a40c: Postal addresses are found and replaced. A street line with a house number in English and Spanish layouts, the locality after it (a town, a US state or Canadian province with its ZIP or postal code, a UK postcode, or a five-digit postal code before a town), a postal code after its label, and the lines of a labelled block such as `Shipping address`, `Ship to` or `Dirección de envío` become `place` values, and the line above the street in such a block becomes the person or company it names. A receipt no longer comes back with its shipping address as written and `leaks.ok: true` (#52). In `fake` mode an address keeps its shape with new numbers and fake names, in `random` mode it becomes a fake town, and in `placeholder` mode `[REDACTED_PLACE_1]`. An address left in the blind text with its house number or postal code outside what blind wrote is now a `place` leak hit, unless `keep` holds `place`. The mapping format is unchanged. This is a minor release because the blind text changes for the same input and seed.

### Patch Changes

- f424ab0: Fake addresses and UK and North American numbers can no longer reach anyone. A fake mailbox at a public provider now moves to the provider's name under `.example` (`claire.hayes@gmail.example` instead of a Gmail address someone may hold), unless the address is unchanged or the provider could never issue it. Every UK number blind finds or is given in `known` now becomes a number in the Ofcom drama range for its kind of line, including landlines, freephone, premium-rate and `+44 (0)` numbers (a landline written with its 0, such as `020 7946 0958`, is not found on its own, so list it in `known`), and a UK number of seven to nine national digits gets a ten-digit fake. Every ten-digit North American number now becomes NXX-555-01XX. The mapping format is unchanged, and existing conversation mappings keep their earlier fakes in later turns. New values get safer fakes, so the blind text changes for the same input and seed.

## 0.3.0

Upgrading from 0.2.0 does not repair existing mappings. Inspect the `email` entries in `mapping.pairs`, grouping them by `fake.toLowerCase()`. A group assigned to different original addresses, rather than alternate spellings of the same address, is affected. Such mappings can still restore a case-changed reply to the wrong address without reporting a collision.

For an affected mapping, start a new conversation with a fresh mapping and the original source text. Do not apply the new mapping to old substituted text or replies. Check addresses in previously restored replies against the original mail and correct any misattributions before using them.

### Minor Changes

- 37829a2: A sign-off name is found one blank line below its closing (`Kind regards,`, a blank line, `Priya Raman`) and with a job title after a comma (`Odette Ashworth, CEO`), and the company line under it is found as before. Both used to go out as written.

  Technical text is no longer replaced as an id. A lower-case git SHA, a UUID, a hex colour after `#`, a value of up to 24 characters marked as a SKU (`SKU-4417-BLK`), and a lower-case model, release or file name made of words, version pieces and dates (`gpt-4o-2024-08-06`, `claude-3-5-sonnet-20241022`, `release-2026-01-15`, `src/v2024/parser1234.ts`) now stay as written. They used to become look-alikes such as `tci-7a-2283-14-27`. Order references in capitals, a lower-case one whose number is not a date, digits after `#`, product codes without the SKU mark and every typed id (cards, SSN, IBAN, DNI, NIE, CIF, VAT) are replaced as before, a typed id inside a SKU included (`SKU-12345678Z` keeps its mark and gets the DNI's fake).

  An explicit private-id label replaces the whole value even when it looks like a long technical token, so a UUID's numeric suffix cannot escape replacement.

### Patch Changes

- c15d891: Two different addresses no longer get two letter cases of one fake. A second address at a host that already had a fake, met in a later call or drawing the same word by chance, used to get the first address's fake in capitals. A reader took the two for one mailbox, and a reply that wrote the fake in another case came back as the wrong address. Each address now gets a fake of its own, numbered when a host has more addresses than there are words to draw. One address written in two letter cases still gets two cases of one fake.

## 0.2.0

Upgrading from 0.1.0: a call blind cannot read as meant now throws `invalid-option` (texts that are not an array of strings, an unknown option, a numeric `seed`), and a damaged mapping throws `invalid-mapping`. blind also finds names and companies it used to leave as written, so the same seed gives a different blind copy than 0.1.0 did. A mapping from 0.1.0 still unblinds and continues a conversation, unless it was made with a numeric `seed`, which the types never allowed: set `mapping.seed = String(mapping.seed)` first.

### Minor Changes

- 2f448f2: `blind` refuses a call it cannot read as meant, with `invalid-option` and before any work: texts that are not an array of strings (`blind(text)` instead of `blind([text])` used to fail as an internal error), an option it does not know (a misspelt `known` used to be ignored, so its values went out with a clean leak check), a list option of the wrong type, and a `seed`, `dateOrder` or `now` that no mapping can hold. A `known` that is not an array throws `invalid-known`, as a bad `known` entry already did. A numeric `seed` now throws: pass a string.
  
  `unblind`, `createUnblinder` and `prepareUnblinder` check the mapping the way `blind` does and throw `invalid-mapping` with the field. A mapping with a factor of 0 used to write `Infinity` into the answer, and a damaged one failed as an internal error.
  
  An amount whose thousands are grouped with a space (`1 240,80 €`, also with a no-break, narrow no-break or thin space) is scaled as one number and keeps its separator. Only its last group was scaled before, so the same value written `1.240,80 €` and `1 240,80 €` got two different fakes and sums broke.
  
  A phone, IBAN or id fake that the model writes in another layout (`+447700900692`, a card number with dashes) is restored in that layout when it has eight letters and digits or more. It used to stay in the answer as a fake, unreported. An IP address is left out, since its dots carry the value, and so is a fake whose letters and digits another fake shares, since only its layout tells the two apart.
  
  One word after a title that takes a surname (`Mr Holloway`, `Sra. Ruiz`) gets a surname as its fake instead of a first name, and a titled name ends at a full stop (`Dr. Okafor. Thanks` is one name and a new sentence).
  
  An amount of fifteen digits comes back when its fake is a digit longer. `unblind` used to leave that fake in the answer. Digits an amount holds are no longer read as a phone number, so `650.000.000 €` and `850 000 000 EUR` are scaled as amounts.
- 4805405: `blind` takes a `keep` option, a list of kinds to leave as written, and the CLI takes `--keep amount,date`. With `keep: ['amount', 'date']` names, addresses and ids are still replaced but amounts and dates go out real, so the model reasons from true figures and public facts such as a tax deadline are not moved. A kept value gets no pair, is not counted in `replaced`, and is neither a leak hit nor a paranoid suspect. A `known` or `deny` entry is still reported.
  
  The mapping records the kinds in `keep`. A later turn that passes the mapping keeps them, and a different `keep` with that mapping throws `invalid-option`. `unblind`, `prepareUnblinder` and `createUnblinder` read it too: when amounts or dates are kept, one in the answer that the mapping does not know stays as written and is not listed in `invented`. Without `keep`, nothing changes.
- 567ca5b: `blind` finds more names and companies in ordinary emails with nothing in `known`. Before, a person was found only through `known`, a `Name <address>` sender line, a title such as `Dr.`, or a repeat of a name already found, so `Dear Margaret,` and a signature went out as written with a clean leak check. Now these count too:
  
  - A greeting at the start of a line (`Dear Margaret,`, `Hi Ana, Luis and Marta,`, `Hola Belén:`, `Estimado/a Cayetano,`, `Buenos días Isidro,`) names a person. `Hi all`, `Hi team`, `Dear Sir`, `Dear Customer` and `Hola a todos` name no one.
  - The line right after a closing (`Kind regards,`, `Thanks,`, `Un saludo,`, `Atentamente,`) holding only capitalised words is a person, and the first company line below it an org. `Regards,` above `Accounts` or `Sent from my iPhone` names no one.
  - A label (`Name:`, `Patient:`, `Customer:`, `Nombre:`, `Paciente:`) before a name is a person, and `Company:` or `Empresa:` before one an org.
  - Capitalised words before a legal suffix (`Ltd`, `LLC`, `Inc`, `GmbH`, `PLC`, `Corp`, `S.L.`, `S.A.`) are an org anywhere in the text, so `Moorcroft Joinery Ltd.` in prose is now replaced.
  - The words of a private address name its person and company: `margaret.holloway@finchley-dental.example` makes a later `Margaret` a person and `Finchley Dental` an org.
  
  On the test corpus with nothing in `known`, people found went from 67.1% to 85.1% and companies from 29.7% to 98.2%, and precision rose for both. Text that used to pass through unchanged can now have a fake name or company in it, so outputs for the same seed differ from earlier versions.

### Patch Changes

- 4f93cc2: `blind` is fast with a long `known` list. Each entry used to compile its own pattern and scan the text on every call, so 4,000 people took about 4 seconds on a one-line text and 22 seconds on a 200 KB one. Now an entry's pattern is built and run only when the text contains one of its words, and the language of each known person's fake is looked up once per call instead of once per name found. 10,000 people take about a tenth of a second on a short text. The output is the same for every input.

## 0.1.0

First stable release.

### Added

- `paranoid: true` (`--paranoid` on the command line) holds a text for review while blind leaves something that still looks private as written: a run of uncommon capitalised words, or a single one anywhere but the start of a sentence, a line or a subject line; a long number; a handle; an encoded run; or a spelled-out address. A single unknown name at the start of a sentence or line, or right after an opening bracket, a quotation mark, a dash or a bullet, is not flagged, so read the blind copy before sending it. Each suspect stays until it is put in `known` or cleared in `allow`. The command line writes nothing and exits 2 while a suspect remains. `blind()` still returns the blind texts and sets `leaks.ok` to false, so a library caller must check `leaks.ok` or call `assertNoLeaks` before sending them. On contract-style text it holds nearly every document, so it is a review step, not a filter.

### Changed

- The README states that an amount the model computes from fakes comes back close but not always exact. It is listed in `invented` unless it equals another fake, and then `unblind` restores that fake's real amount with `invented` empty, so an empty list does not verify a computed total. Exact restoration of derived amounts is issue #25.
- `EUR -100`, a minus between a currency code and the number, is not read as an amount, so it goes out unscaled. It is listed as known miss F17.
- `pnpm verify` is the release gate for the published core and takes about 12 minutes. The NER package and mutation testing moved to `pnpm verify --full`.
- Release notes are batched with Changesets. Publishing supports explicit `next` and stable channels through GitHub Actions and npm trusted publishing. The workflow stages each version on npm, and a maintainer approves it with 2FA before it is public.
- Installation, security support and release documentation now describe the published core prerelease and the private NER package separately.
- The README now describes only what the package ships. Names, companies and places come from `known`, context and paranoid mode, and the NER detector is mentioned once as separate work in development.

## 0.1.0-next.20261109.1 - 2026-11-09

First usable npm prerelease, published to `next` from source commit `ad1bdbe583ad65245d1077a3f8cd5dd940267564`. npm also initially pointed `latest` at this build. The earlier `0.0.0-stage` version only bootstrapped the registry package.

### Added

- `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, issue and pull request templates, and a CI workflow prepared for the first public import.

- `blind` rewrites names, companies, places, emails, domains, URLs, phones, IBANs, payment cards, SSNs, Spanish DNI, NIE and CIF, EU VAT numbers, IP addresses and other ids into consistent fakes of the same kind and shape, in the language of the value they replace.
- Amounts are scaled by one factor per conversation with derived totals recomputed, and dates are shifted by one whole number of weeks, so arithmetic and weekdays hold.
- A leak check after rewriting, `assertNoLeaks`, and leak reports that carry a kind and an index, never the value.
- `unblind` and the streaming `createUnblinder` map an answer back locally; a previous `mapping` continues a conversation with the same fakes.
- `replaceWith` modes beside `fake`: numbered placeholders and unrelated random values.
- The `Detector` interface for adding detectors, with the optional `@centrst/blind-ner` GLiNER package plugging in there.
- Ed25519 receipts for proxy mode, using Web Crypto only.
- The `blind` and `unblind` commands, which keep real values off stdout and stderr on a leak.
- No runtime dependencies, no network calls, and a core tested on Node in public Ubuntu CI. Browser and edge compatibility checks are described in `TESTING.md`.
