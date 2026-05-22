#!/usr/bin/env node
// calibrate.js — compute reference mean + sigma from a local corpus.
//
// Usage:
//   node calibrate.js path/to/training.txt [--window 30] [--stride 5]
//
// Output: prints a `REF_GREEK = { ... }` block you can paste into
// validate.js. Use this if you want to retune the reference profile to a
// register that differs from classical Plato — e.g. Philodemean Epicurean
// prose from physically-unrolled Herculaneum scrolls (PHerc.1497, 1428,
// etc.) for which clean transcriptions are published.
//
// The script slides a fixed-size window over the cleaned token stream and
// computes a 6-feature profile for each window. The means and standard
// deviations across windows become the reference distribution. Larger
// training corpora and larger windows produce tighter sigmas (tighter =
// more aggressive anomaly detection).

'use strict';

const fs   = require('fs');
const path = require('path');
const v    = require('./validate.js');

function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = { window: 30, stride: 5, file: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--window') { opts.window = parseInt(args[++i], 10); }
    else if (a === '--stride') { opts.stride = parseInt(args[++i], 10); }
    else if (!a.startsWith('--')) { opts.file = a; }
  }
  return opts;
}

const opts = parseArgs(process.argv);
if (!opts.file) {
  process.stderr.write('usage: node calibrate.js <training.txt> [--window N] [--stride M]\n');
  process.exit(2);
}

const text = v.clean(fs.readFileSync(path.resolve(opts.file), 'utf8'));
const tokens = text.split(/\s+/).filter(t => /^[a-z]+$/.test(t));

if (tokens.length < opts.window * 2) {
  process.stderr.write(`training corpus too small: ${tokens.length} tokens, need ≥${opts.window * 2}\n`);
  process.exit(2);
}

const samples = [];
for (let i = 0; i + opts.window <= tokens.length; i += opts.stride) {
  const win = tokens.slice(i, i + opts.window).join(' ');
  samples.push(v.profile(win));
}

function mean(xs) { return xs.reduce((s, x) => s + x, 0) / xs.length; }
function std(xs) {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
}

const keys = v.ALL_FEATURES;
const out = { mean: {}, sigma: {} };
for (const k of keys) {
  const xs = samples.map(s => s[k]);
  out.mean[k]  = +mean(xs).toFixed(4);
  out.sigma[k] = +std(xs).toFixed(4);
}

console.log('// Calibrated from ' + path.basename(opts.file));
console.log(`// ${samples.length} windows of ${opts.window} tokens (stride ${opts.stride})`);
console.log('const REF_GREEK = {');
console.log('  mean:  { ' + keys.map(k => `${k}: ${out.mean[k].toString().padEnd(7)}`).join(', ').replace(/,\s*$/, '') + ' },');
console.log('  sigma: { ' + keys.map(k => `${k}: ${out.sigma[k].toString().padEnd(7)}`).join(', ').replace(/,\s*$/, '') + ' },');
console.log('};');
