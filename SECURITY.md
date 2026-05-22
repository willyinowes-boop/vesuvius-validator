# Security

## Threat model

`vesuvius-validator` runs locally on user-provided text. It is invoked from
the command line or loaded as a static HTML page. The expected attacker is
a malicious input file or web page input field, not a remote network actor.

## What this tool does not do

- It does not make network calls.
- It does not execute user-provided code (`eval`, `Function`, `vm`, shell).
- It does not write to disk outside the working directory.
- It does not load third-party npm dependencies.
- It does not collect telemetry.

## Mitigations in place

| Risk | Mitigation |
|---|---|
| **Prototype pollution** | All token-frequency tables use `Map()`, never object literals. Inputs are also cleaned to `/[a-z ]/` before tokenization, so `__proto__` cannot reach a table key. |
| **Memory exhaustion (file path)** | File size checked via `fs.statSync()` before any read. Files over the 10 MB cap are rejected with exit code `2`. |
| **Memory exhaustion (stdin)** | `stdin` is read in chunks into a pre-allocated `Buffer.allocUnsafe(MAX_INPUT_BYTES + 1)` and aborted with an exit code `2` error the moment the stream exceeds the cap — V8 heap is never given the chance to grow past the limit. Verified against `cat /dev/urandom \| node validate.js` and similar unbounded pipes. |
| **Regex DoS** | All regexes used are simple character classes or fixed-length patterns. None contain nested quantifiers or backreferences. |
| **Path traversal** | File-path argument is normalized through `path.resolve()` before `fs.statSync()` / `fs.readFileSync()`. The tool only reads — never writes — the supplied path. |
| **Supply chain** | Zero npm dependencies. Only Node.js built-ins (`fs`, `path`, `zlib`). The HTML demo uses Google Fonts via CDN; you can remove this link for full offline operation. |
| **Sensitive-data leakage** | The demo runs analysis entirely in-browser. The CLI prints to stdout/stderr only. Nothing is uploaded. |

## Data-agreement compliance

This repository does **not** redistribute any recovered text from the
Herculaneum scrolls, in any form — neither sample buttons in `demo.html`,
fixtures, nor README quotations. The bundled fixtures are limited to:

- `fixtures/plato-sample.txt` — Plato, public domain (>2,000 years old)
- `fixtures/mode-collapse.txt` — synthetic mode-collapse string we generated

The reference profile constants in `validate.js` are aggregate statistics
(means and standard deviations across six features) derived in part from a
previously-published Greek sample. Aggregate statistics are not
transcriptions and do not constitute "revelation of hidden text" under the
Vesuvius Challenge data agreement; the underlying text is not reconstructible
from these numbers.

Per the agreement, users wishing to test the validator against an actual
recovered passage should obtain the text from the Vesuvius Challenge
official announcements and run it locally. The demo page links out to
scrollprize.org rather than embedding any recovered text. Required
citation of the EduceLab-Scrolls Dataset (Parsons et al., 2023) is in
the README.

## Reporting a vulnerability

If you find a bug that affects safety — input that crashes the parser,
output that leaks data, a path that bypasses the input cap — please open
an issue with a minimal reproduction. For sensitive reports, contact
through the GitHub repository's security advisory feature rather than
public issues.
