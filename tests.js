// Self-test suite. Runs the three known-behavior cases and asserts the
// pipeline classifies each correctly. Run with `npm test`.

'use strict';

const fs = require('fs');
const path = require('path');
const { clean, profile, classify } = require('./validate.js');

let failed = 0;
function check(label, cond, detail) {
  const tag = cond ? '  ok' : 'FAIL';
  console.log(`${tag}  ${label}` + (cond ? '' : `\n      ${detail}`));
  if (!cond) failed++;
}

console.log('\nvesuvius-validator self-tests\n');

// 1. Plato sample — should classify as Greek-like
{
  const raw = fs.readFileSync(path.join(__dirname, 'fixtures', 'plato-sample.txt'), 'utf8');
  const p = profile(clean(raw));
  const c = classify(p);
  check('Plato sample classifies as GREEK_LIKE', c.verdict === 'GREEK_LIKE',
        `got verdict=${c.verdict}, tokens=${p.nTokens}, dGreek=${c.distGreek?.toFixed(3)}, dAnom=${c.distAnomalous?.toFixed(3)}`);
}

// 2. Mode-collapse synthetic — should classify as anomalous
{
  const raw = fs.readFileSync(path.join(__dirname, 'fixtures', 'mode-collapse.txt'), 'utf8');
  const p = profile(clean(raw));
  const c = classify(p);
  check('mode-collapse classifies as ANOMALOUS or LOW_CONFIDENCE anomalous',
        c.verdict === 'ANOMALOUS' || (c.verdict === 'LOW_CONFIDENCE' && c.tentative === 'ANOMALOUS'),
        `got verdict=${c.verdict} tentative=${c.tentative} hapax=${(p.hapax*100).toFixed(1)}% top26=${(p.top26*100).toFixed(1)}%`);
}

// 3. Four-token synthetic Greek — must refuse to classify (sub-threshold)
{
  // Generic four-Greek-word sample below the 20-token minimum. Not derived
  // from Herculaneum recovered text.
  const raw = 'πρωτος δευτερος τριτος τεταρτος';
  const p = profile(clean(raw));
  const c = classify(p);
  check('4-token input classifies as INSUFFICIENT_DATA',
        c.verdict === 'INSUFFICIENT_DATA',
        `got verdict=${c.verdict}`);
}

// 4. Empty input — must classify as INSUFFICIENT_DATA, not crash
{
  const p = profile(clean(''));
  const c = classify(p);
  check('empty input does not crash, returns INSUFFICIENT_DATA',
        c.verdict === 'INSUFFICIENT_DATA',
        `got verdict=${c.verdict}`);
}

// 5. Random pure-Latin garbage — should profile but verdict varies; just check it doesn't crash
{
  const raw = 'abcdefghijk lmnopqrstu vwxyzabcde fghijklmno pqrstuvwxy zabcdefgh';
  const p = profile(clean(raw));
  const c = classify(p);
  check('random Latin input completes without crash', !!c.verdict, `got ${c.verdict}`);
}

// 6. Scriptio continua: unspaced classical Greek — should classify as CHAR_ONLY
{
  const raw = 'κατεβηνχθεσειςπειραιαμεταγλαυκωνοστουαριστωνοςπροσευξομενοςτετηθεωκαιαματηνεορτηνβουλομενοςθεασασθαιτινατροπονποιησουσιν';
  const p = profile(clean(raw));
  const c = classify(p);
  check('unspaced Greek (scriptio continua) classifies as CHAR_ONLY',
        c.verdict === 'CHAR_ONLY',
        `got verdict=${c.verdict}, tokens=${p.nTokens}, chars=${p.nChars}`);
  check('CHAR_ONLY verdict has a tentative direction',
        c.tentative === 'GREEK_LIKE' || c.tentative === 'ANOMALOUS',
        `got tentative=${c.tentative}`);
}

// 7. Distance is now in z-score units — sanity check it's a positive number
{
  const raw = require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'plato-sample.txt'), 'utf8');
  const p = profile(clean(raw));
  const c = classify(p);
  check('z-scaled distance is finite and positive',
        Number.isFinite(c.distGreek) && c.distGreek > 0,
        `got distGreek=${c.distGreek}`);
}

console.log();
if (failed) {
  console.log(`${failed} test(s) failed.`);
  process.exit(1);
}
console.log('all tests passed.');
