#!/usr/bin/env node
// vesuvius-validator — statistical fingerprint check for candidate Greek text.
//
// Reads candidate text (file path argument or stdin), computes a six-feature
// profile, and returns a verdict against calibrated references.
//
// Verdicts:
//   INSUFFICIENT_DATA  — fewer than 20 tokens (and not unspaced). No claim.
//   CHAR_ONLY          — unspaced input (scriptio continua). Verdict uses
//                        only character-level metrics (IC, H1, gzip).
//   LOW_CONFIDENCE     — 20–50 tokens. Suggestive only.
//   GREEK_LIKE         — profile sits closer to the Greek reference than to
//                        a known anomalous corpus.
//   ANOMALOUS          — profile diverges from natural-language Greek.
//
// This tool is a pre-filter, not a translator. It cannot tell you what the
// text says. It can tell you whether the text behaves like natural-language
// Greek at the population-statistics level.

'use strict';

const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');

// ----- limits --------------------------------------------------------------

const MAX_INPUT_BYTES     = 10 * 1024 * 1024;
const MIN_USABLE_TOKENS   = 20;
const MIN_RELIABLE_TOKENS = 50;
const MIN_CHARONLY_CHARS  = 50;   // need at least this many alpha chars for char-only mode

// ----- references ----------------------------------------------------------
// Reference profile means + standard deviations.
// Means: full-corpus profile from transliterated Plato (Republic I + Apology)
//        cross-checked against the published Vesuvius PHerc.Paris.4 cols
//        -8/-7/-1 from the 2023 Grand Prize transcription (Janko/Nicolardi/
//        Fowler).
// Sigmas: empirical, from 30-token sliding windows over the Plato sample
//         (15 windows; see fixtures/plato-sample.txt). These give per-feature
//         standard deviation, used to standardize the distance metric
//         (diagonal-covariance Mahalanobis distance — z-score-scaled).
//
// To recalibrate against a different reference corpus (e.g. Philodemus's
// previously-unrolled works), run `node calibrate.js path/to/corpus.txt`.

const REF_GREEK = {
  mean:  { ic: 0.0750, H1: 3.91,  gzip: 0.45,  meanLen: 5.04, hapax: 0.69,  top26: 0.44  },
  sigma: { ic: 0.0046, H1: 0.050, gzip: 0.018, meanLen: 0.34, hapax: 0.051, top26: 0.049 },
};

const REF_ANOMALOUS = {
  mean:  { ic: 0.0771, H1: 3.86,  gzip: 0.335, meanLen: 4.96, hapax: 0.685, top26: 0.236 },
  // anomalous reference uses the same sigma scale — distance is measured in
  // units of the natural Greek distribution's standard deviation, so a point
  // far from BOTH references gets correctly identified as far from each.
  sigma: { ic: 0.0046, H1: 0.050, gzip: 0.018, meanLen: 0.34, hapax: 0.051, top26: 0.049 },
};

// Char-only feature subset (used when input is scriptio continua)
const CHAR_FEATURES = ['ic', 'H1', 'gzip'];
const ALL_FEATURES  = ['ic', 'H1', 'gzip', 'meanLen', 'hapax', 'top26'];

// ----- transliteration -----------------------------------------------------

const GREEK_TO_LATIN = Object.freeze({
  'α':'a','β':'b','γ':'g','δ':'d','ε':'e','ζ':'z','η':'e','θ':'th',
  'ι':'i','κ':'k','λ':'l','μ':'m','ν':'n','ξ':'x','ο':'o','π':'p',
  'ρ':'r','σ':'s','ς':'s','ϲ':'s','τ':'t','υ':'u','φ':'ph','χ':'ch',
  'ψ':'ps','ω':'o',
});

function clean(raw) {
  let s = raw.normalize('NFD').replace(/[̀-ͯ]/g, '');
  s = s.replace(/[\[\]\{\}·.,;:'"‘’“”()]/g, ' ');
  s = s.toLowerCase();
  let out = '';
  for (const c of s) {
    if (GREEK_TO_LATIN[c]) out += GREEK_TO_LATIN[c];
    else if (/\s/.test(c)) out += ' ';
    else if (/[a-z]/.test(c)) out += c;
  }
  return out.replace(/\s+/g, ' ').trim();
}

// ----- metrics -------------------------------------------------------------
// All token-frequency tables use Map() to eliminate prototype-pollution risk.

function indexOfCoincidence(s) {
  const f = new Map();
  for (const c of s) f.set(c, (f.get(c) || 0) + 1);
  const n = s.length;
  if (n < 2) return 0;
  let sum = 0;
  for (const v of f.values()) sum += v * (v - 1);
  return sum / (n * (n - 1));
}

function charEntropy(s) {
  const f = new Map();
  for (const c of s) f.set(c, (f.get(c) || 0) + 1);
  const n = s.length;
  if (n === 0) return 0;
  let H = 0;
  for (const v of f.values()) {
    const p = v / n;
    H -= p * Math.log2(p);
  }
  return H;
}

function profile(text) {
  const chars  = text.replace(/[^a-z]/g, '');
  const tokens = text.split(/\s+/).filter(t => /^[a-z]+$/.test(t));

  const wf = new Map();
  for (const t of tokens) wf.set(t, (wf.get(t) || 0) + 1);

  const ranked   = [...wf.entries()].sort((a, b) => b[1] - a[1]);
  const hapax    = ranked.length ? ranked.filter(([, n]) => n === 1).length / ranked.length : 0;
  const meanLen  = tokens.length ? tokens.reduce((s, t) => s + t.length, 0) / tokens.length : 0;
  const top26    = tokens.length ? ranked.slice(0, 26).reduce((s, [, n]) => s + n, 0) / tokens.length : 0;
  const gzip     = text.length ? zlib.gzipSync(Buffer.from(text)).length / text.length : 0;

  return {
    nChars:  chars.length,
    nTokens: tokens.length,
    nTypes:  ranked.length,
    ic:      indexOfCoincidence(chars),
    H1:      charEntropy(chars),
    gzip,
    meanLen,
    hapax,
    top26,
  };
}

// ----- verdict -------------------------------------------------------------
// Diagonal-covariance Mahalanobis distance: each feature scaled by its
// natural-Greek standard deviation. Equivalent to summing squared z-scores
// then taking the square root.

function distance(p, ref, features) {
  let s = 0;
  for (const k of features) {
    const z = (p[k] - ref.mean[k]) / ref.sigma[k];
    s += z * z;
  }
  return Math.sqrt(s);
}

function classify(p) {
  // Scriptio continua detection: lots of characters, but only one or zero
  // tokens means the input had no word boundaries.
  const isUnspaced = p.nTokens <= 1 && p.nChars >= MIN_CHARONLY_CHARS;

  if (isUnspaced) {
    const dG = distance(p, REF_GREEK,     CHAR_FEATURES);
    const dA = distance(p, REF_ANOMALOUS, CHAR_FEATURES);
    const closer = dG < dA ? 'GREEK_LIKE' : 'ANOMALOUS';
    const margin = Math.abs(dG - dA) / Math.max(dG, dA, 1e-9);
    return {
      verdict: 'CHAR_ONLY',
      tentative: closer,
      confidence: Math.min(0.6, margin),
      distGreek: dG,
      distAnomalous: dA,
      features: CHAR_FEATURES.slice(),
      message: `Input has ${p.nChars} characters but no detectable word boundaries (scriptio continua). Verdict computed from character-level metrics only (IC, entropy, gzip). Profile leans ${closer}. Add spaces between words for a full six-feature classification.`,
    };
  }

  if (p.nTokens < MIN_USABLE_TOKENS) {
    return {
      verdict: 'INSUFFICIENT_DATA',
      confidence: 0,
      message: `Only ${p.nTokens} tokens recovered. Need at least ${MIN_USABLE_TOKENS} for any meaningful signal; ${MIN_RELIABLE_TOKENS} for a confident verdict.`,
    };
  }

  const dG = distance(p, REF_GREEK,     ALL_FEATURES);
  const dA = distance(p, REF_ANOMALOUS, ALL_FEATURES);
  const closer = dG < dA ? 'GREEK_LIKE' : 'ANOMALOUS';
  const margin = Math.abs(dG - dA) / Math.max(dG, dA, 1e-9);

  if (p.nTokens < MIN_RELIABLE_TOKENS) {
    return {
      verdict: 'LOW_CONFIDENCE',
      tentative: closer,
      confidence: Math.min(0.4, margin),
      distGreek: dG,
      distAnomalous: dA,
      features: ALL_FEATURES.slice(),
      message: `Sample is ${p.nTokens} tokens — below the ${MIN_RELIABLE_TOKENS}-token reliability threshold. Profile leans toward ${closer} but treat as suggestive only.`,
    };
  }

  return {
    verdict: closer,
    confidence: Math.min(1, margin),
    distGreek: dG,
    distAnomalous: dA,
    features: ALL_FEATURES.slice(),
    message: closer === 'GREEK_LIKE'
      ? 'Profile sits closer to the natural-language Greek reference than to the anomalous baseline. Suitable for papyrological review.'
      : 'Profile diverges from natural-language Greek. Common cause is ML mode-collapse (a few high-probability tokens repeated). Recommend manual inspection before treating as recovered text.',
  };
}

// ----- runner --------------------------------------------------------------

function readInput() {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter(a => a.startsWith('--')));
  const positional = args.filter(a => !a.startsWith('--'));

  let raw;
  if (positional.length === 0) {
    // Read stdin in chunks so we can abort if the stream exceeds the cap
    // before V8 exhausts heap. Allocates MAX_INPUT_BYTES + 1 to detect
    // overrun by reading one extra byte.
    const buf = Buffer.allocUnsafe(MAX_INPUT_BYTES + 1);
    let bytesRead = 0;
    let n;
    try {
      while ((n = fs.readSync(0, buf, bytesRead, buf.length - bytesRead, null)) !== 0) {
        bytesRead += n;
        if (bytesRead > MAX_INPUT_BYTES) {
          throw new Error(`Input exceeds ${MAX_INPUT_BYTES / 1024 / 1024} MB limit.`);
        }
      }
    } catch (e) {
      // EAGAIN on TTY-less platforms or empty stdin: treat as empty input.
      if (e.code !== 'EAGAIN' && e.code !== 'EOF') throw e;
    }
    raw = buf.toString('utf8', 0, bytesRead);
  } else {
    const p = path.resolve(positional[0]);
    // lstat (not stat) so we see the link itself, not its target.
    const stat = fs.lstatSync(p);
    if (!stat.isFile()) {
      throw new Error(`Refusing to read non-regular file: ${positional[0]}. Pass a plain text file or pipe content via stdin.`);
    }
    if (stat.size > MAX_INPUT_BYTES) {
      throw new Error(`Input file exceeds ${MAX_INPUT_BYTES / 1024 / 1024} MB limit.`);
    }
    raw = fs.readFileSync(p, 'utf8');
  }
  return { raw, flags };
}

function formatHuman(p, c) {
  const lines = [];
  lines.push('');
  lines.push(`  ${p.nTokens} tokens · ${p.nTypes} types · ${p.nChars} alpha chars`);
  lines.push('');
  lines.push(`  Verdict:    ${c.verdict}` + (c.tentative ? `  (tentative: ${c.tentative})` : ''));
  if (c.confidence !== undefined) {
    lines.push(`  Confidence: ${(c.confidence * 100).toFixed(0)}%`);
  }
  if (c.distGreek !== undefined) {
    lines.push(`  Distance to Greek reference     (z-scaled): ${c.distGreek.toFixed(3)}`);
    lines.push(`  Distance to anomalous reference (z-scaled): ${c.distAnomalous.toFixed(3)}`);
  }
  lines.push('');
  lines.push(`  Index of coincidence  ${p.ic.toFixed(4)}     (Greek ≈ 0.072)`);
  lines.push(`  Character entropy     ${p.H1.toFixed(3)} b   (natural language ≈ 4.0)`);
  lines.push(`  gzip ratio            ${p.gzip.toFixed(3)}    (Greek ≈ 0.45)`);
  if (c.verdict !== 'CHAR_ONLY') {
    lines.push(`  Mean word length      ${p.meanLen.toFixed(2)}     (Greek ≈ 5.04)`);
    lines.push(`  Hapax legomena rate   ${(p.hapax * 100).toFixed(1)}%   (Greek ≈ 69%)`);
    lines.push(`  Top-26 word coverage  ${(p.top26 * 100).toFixed(1)}%   (Greek ≈ 44%)`);
  } else {
    lines.push(`  (token-level metrics suppressed: scriptio continua)`);
  }
  lines.push('');
  lines.push(`  ${c.message}`);
  lines.push('');
  return lines.join('\n');
}

function main() {
  let inp;
  try {
    inp = readInput();
  } catch (e) {
    process.stderr.write(`error: ${e.message}\n`);
    process.exit(2);
  }

  const text = clean(inp.raw);
  const p = profile(text);
  const c = classify(p);

  const result = {
    verdict: c.verdict,
    tentative: c.tentative,
    confidence: c.confidence,
    message: c.message,
    metrics: {
      tokens: p.nTokens,
      types:  p.nTypes,
      chars:  p.nChars,
      ic:     p.ic,
      H1:     p.H1,
      gzip:   p.gzip,
      meanWordLength: p.meanLen,
      hapaxRate: p.hapax,
      top26Coverage: p.top26,
    },
    references: { greek: REF_GREEK.mean, anomalous: REF_ANOMALOUS.mean, sigma: REF_GREEK.sigma },
    featuresUsed: c.features || null,
    distances: c.distGreek !== undefined
      ? { greek: c.distGreek, anomalous: c.distAnomalous, units: 'z-scaled Mahalanobis (diagonal covariance)' }
      : null,
  };

  if (inp.flags.has('--json')) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else {
    process.stdout.write(formatHuman(p, c));
  }

  if (c.verdict === 'ANOMALOUS') process.exit(1);
  if (c.verdict === 'INSUFFICIENT_DATA') process.exit(3);
  if (c.verdict === 'CHAR_ONLY') process.exit(4);
  process.exit(0);
}

if (require.main === module) main();

module.exports = {
  clean, profile, classify, distance,
  REF_GREEK, REF_ANOMALOUS, ALL_FEATURES, CHAR_FEATURES,
};
