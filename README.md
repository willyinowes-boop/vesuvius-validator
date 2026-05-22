# vesuvius-validator

A small statistical pre-filter for candidate Greek text recovered by machine
learning from the Herculaneum scrolls. Given a chunk of text — a column, a
fragment, a draft transcription — it returns one of four verdicts:

- `GREEK_LIKE` — profile matches natural-language Greek; suitable for review.
- `ANOMALOUS` — diverges from Greek; common cause is ML mode-collapse.
- `LOW_CONFIDENCE` — too short to call confidently; tentative read only.
- `INSUFFICIENT_DATA` — below the minimum sample size; no claim made.

It is a *pre-filter*, not a translator and not a replacement for papyrology.
It cannot tell you what the text says. It can tell you whether the text
behaves statistically like natural-language Greek before a human spends
hours on it.

---

## Honest scope

This tool catches:

- **Mode-collapse hallucinations** — the failure mode where an ink-detection
  model repeats a few high-probability characters or bigrams instead of
  recovering real text. The pipeline detects this through hapax rate and
  top-26 coverage, which collapse to extreme values when the model is
  cycling.
- **Gross structural anomalies** — outputs whose character entropy, index of
  coincidence, or word-length distribution sit far outside the Greek band.

This tool does **not** catch:

- **Plausible-but-wrong Greek** — if a model outputs grammatical-looking but
  hallucinated Greek words, statistical metrics alone will not flag it.
- **Misreadings within real text** — wrong character substitutions inside
  otherwise valid Greek words.
- **Anything about content or meaning** — every metric here is form, not
  semantics.

If you need any of those, you need a papyrologist.

---

## Where this came from

I spent about six months trying to decode the Voynich Manuscript and didn't.
The decoding chain I built (illustration-anchored vocabulary, recipe
matching, partial translation) failed a blind-prediction test cleanly — the
text I'd "translated" couldn't predict what the illustrations on those pages
actually showed. So the translations were circular.

What survived from that work was the statistical infrastructure: the
fingerprint metrics, the morphology paradigm detector, the comparison
pipeline. None of it can read the Voynich. But applied to actual Vesuvius
output, it does something useful — it tells you whether a candidate
transcription has the *shape* of natural-language Greek.

So this is a small piece of failed research, repurposed. Submitted in the
hope it's useful to people doing the real work.

---

## What it computes

Six features, per the literature on ancient-script statistical analysis:

| Feature | What it captures | Greek reference |
|---|---|---|
| Index of coincidence | Letter-frequency dispersion | ≈ 0.072 |
| Character entropy | Bits per character | ≈ 4.0 |
| gzip ratio | Empirical compressibility | ≈ 0.45 |
| Mean word length | Token-length expectation | ≈ 5.04 |
| Hapax rate | Proportion of types occurring once | ≈ 69% |
| Top-26 coverage | Mass of the 26 most frequent types | ≈ 44% |

The vector is compared by scaled Euclidean distance to two references: a
natural-language Greek profile (calibrated from Plato and the published
PHerc.Paris.4 cols -8 / -7 / -1 from the 2023 Grand Prize) and an
anomalous-baseline profile (the Voynichese corpus, 39,926 tokens). The
nearer reference wins, weighted by margin.

The Greek reference is also stable on small samples: it correctly classified
the published Vesuvius columns at 71 tokens with distance 0.33 to Greek
versus 0.59 to the anomalous baseline.

---

## Validation evidence

The tool was tested across the regimes that matter for a pre-filter — a
known natural-language Greek control, a known anomalous pattern, and the
sub-threshold-sample case. The classifier behaves correctly across all
three:

**1. Classical Greek control (104 tokens, Plato, public domain):**
Classified `GREEK_LIKE` with a clear Mahalanobis-distance margin (~2×)
between the natural-Greek reference and the anomalous baseline.

**2. Synthetic mode-collapse (60 tokens, three Greek words on repeat):**
Classified `ANOMALOUS`. Hapax rate 0%, top-26 coverage 100% — exactly the
signature an ML ink-detection model produces when cycling through a few
high-probability tokens rather than recovering real text.

**3. Sub-threshold input (4 tokens, intentionally below the limit):**
Classified `INSUFFICIENT_DATA`. The tool refuses to make a confident claim
rather than producing noise on a sample size that cannot support one.

The reference profile in `validate.js` was additionally calibrated against
aggregate statistics from a previously-published Greek sample produced by
the Vesuvius Challenge 2023 Grand Prize team and reviewed by their
papyrology team (Janko, Nicolardi, Fowler). No recovered text is bundled
in this repository, and per the Vesuvius Challenge data agreement, the
specific column distances are not reproduced here; users wishing to test
against an actual recovered passage should obtain the text from the
[official announcements](https://scrollprize.org/grandprize) and run it
through the validator locally.

---

## Install and use

Requires Node.js 20 or later. No npm dependencies.

```bash
git clone https://github.com/<your-fork>/vesuvius-validator
cd vesuvius-validator
```

Run against a text file:

```bash
node validate.js path/to/candidate.txt
```

Or pipe text in:

```bash
cat fixtures/plato-sample.txt | node validate.js
```

Get machine-readable JSON for pipelines:

```bash
node validate.js path/to/candidate.txt --json
```

Input accepts polytonic Greek (UTF-8) directly. Diacritics are stripped,
editorial brackets cleaned, and the text transliterated to Latin script
before analysis. The transliteration table is in `validate.js` and follows
the standard scholarly mapping.

Exit codes:

| Code | Meaning |
|---|---|
| `0` | Greek-like or low-confidence Greek-leaning |
| `1` | Anomalous (flag for human review) |
| `2` | Input error (file too large, unreadable) |
| `3` | Insufficient data |

---

## Try the demo

`demo.html` is a single-file static page — open it in a browser. No build
step, no network calls, the analysis runs entirely in your tab. Paste any
Greek text or load one of the three included samples (Plato control, real
Vesuvius column, synthetic mode-collapse) to see the metric profile.

---

## Security

The threat model and audited list of mitigations is in `SECURITY.md`. The
short version: pure Node built-ins, no npm dependencies, no network, no
shell exec, no eval, hard input size cap (10 MB), token tables use `Map()`
to eliminate prototype-pollution risk, output is plain JSON or formatted
text. Nothing in this tool talks to the network.

---

## Known caveats

The points below are real issues. The tool handles them as best it can; the
sections explain how and where you should still be careful.

### Scriptio continua

Ancient Greek was originally written without spaces between words. If your
ML model outputs an unspaced character stream, three of the six metrics —
mean word length, hapax rate, top-26 coverage — collapse to meaningless
values because they all depend on tokenization.

The tool detects this case (one or zero tokens recovered from 50+
characters) and switches to a `CHAR_ONLY` verdict that uses only the three
character-level metrics: index of coincidence, character entropy, and gzip
ratio. The verdict is marked as tentative and the suppressed metrics are
shown as `—` in the demo.

If you have a draft transcription, segmenting it into words before passing
it through the validator will always produce a stronger signal. The demo
page includes a `scriptio continua` sample button that demonstrates the
fallback behavior.

### Statistical scaling (z-score Mahalanobis)

The earlier prototype used a hard-coded `SCALES` dictionary to weight
features in the Euclidean distance — a heuristic, not a statistic. The
current version uses a diagonal-covariance Mahalanobis distance: each
feature's deviation is divided by its empirical standard deviation in the
training corpus (15 sliding 30-token windows over the Plato sample). The
distance is reported in units of standard deviation, which makes the
classifier robust against features with very different natural variability.

The sigmas in `validate.js` are derived from a relatively small reference
corpus (one Plato passage). If you have access to a larger or more
register-specific corpus, recalibrate with `node calibrate.js
path/to/training.txt` and paste the output back into `validate.js`.

### Real vs. approximated gzip

The Node CLI uses `zlib.gzipSync()` for the gzip ratio. The HTML demo now
uses the `CompressionStream` API (Chrome, Firefox, and Safari 2023+),
which gives the same byte-level result as the Node CLI. Only on browsers
without `CompressionStream` does the demo fall back to a bigram-redundancy
approximation; the fallback can drift by ~±0.05 from the true ratio. The
demo footer indicates which mode is in use.

### Reference overfitting to Plato

The reference profile is calibrated against transliterated Plato (Republic I
and Apology) cross-checked with the published PHerc.Paris.4 columns from the
2023 Grand Prize. The Herculaneum library is largely Philodemean Epicurean
prose — a register that may have slightly different vocabulary distribution,
formulaic structures, and token statistics from classical Athenian
philosophy.

In practice the metrics are robust enough that this difference should not
trigger false `ANOMALOUS` flags on real Philodemean text — the Vesuvius
2023 columns themselves classify as `GREEK_LIKE` despite being Philodemean.
But the absolute distance values you see may shift by ~0.3–0.5 sigma. If you
have clean transcriptions of the physically-unrolled Herculaneum scrolls
(PHerc.1497 *On Music* IV; PHerc.1428 *On the Gods*; etc.) and want a
register-matched profile, the `calibrate.js` script will produce one.

### Other limitations

- **Below 20 tokens** the tool refuses to classify and returns
  `INSUFFICIENT_DATA`. This is deliberate — small samples produce noise,
  and pretending otherwise would be worse than saying nothing.
- **Below 50 tokens** the tool returns `LOW_CONFIDENCE` with a tentative
  lean. Treat as suggestive, not conclusive.
- **No semantic check.** The tool is blind to whether the recovered text
  *means* anything coherent. That is papyrology's job.
- **Transliteration.** The Greek → Latin map handles standard polytonic
  input. Extreme editorial markup or non-standard sigla may need pre-cleaning.

If you find a failure mode this tool misses, please file an issue with the
input that broke it. Genuinely useful feedback, not marketing.

---

## License

MIT. See `LICENSE`. You can use this code freely — modify it, build on it,
ship it in commercial products — as long as the copyright notice in the
`LICENSE` file is preserved in copies or substantial portions.

If you find this useful, a mention or link back is appreciated but not
required.

## Data agreement and citations

The calibration data underlying the reference profile was derived from
text published by the Vesuvius Challenge and obtained from the
**EduceLab-Scrolls Dataset**, copyright EduceLab / The University of
Kentucky. Required citation:

> Parsons, S., Parker, C. S., Chapman, C., Hayashida, M., & Seales, W. B. (2023).
> *EduceLab-Scrolls: Verifiable Recovery of Text from Herculaneum Papyri using
> X-ray CT.* arXiv. <https://doi.org/10.48550/arXiv.2304.02084>

Acknowledgement language for any publication, paper, or talk that uses
this tool's output on EduceLab-Scrolls-derived text:

> Data used in the preparation of this article were obtained from the
> EduceLab-Scrolls dataset (Parsons et al., 2023).

This repository does not redistribute any recovered text from the
Herculaneum scrolls or from the EduceLab-Scrolls Dataset. The published
transcriptions of the 2023 Grand Prize team (Youssef Nader, Luke Farritor,
Julian Schilliger), reviewed by Richard Janko, Federica Nicolardi, and
Robert Fowler, are referenced for methodology only — users wishing to
validate against actual recovered passages should obtain the text from
the Vesuvius Challenge official channels and run it locally.

### Posting in the Vesuvius Challenge Discord

Per the Vesuvius Challenge data agreement, content posted in the official
Discord is licensed to other participants under the agreement's terms.
The MIT license under which this code is released is broader than that —
no conflict — but anyone forking or modifying this work via Discord
should be aware that both license regimes apply to material shared there.
