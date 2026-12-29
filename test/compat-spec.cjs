/**
 * Guard the `engines.dsh` range against the DSH runtime lines this plugin has
 * been verified against.
 *
 * DSH evaluates `engines.dsh` with
 *   semver.satisfies(runtimeVersion, range, { includePrerelease: true })
 * (see dsh-app-boot/src/plugin-compatibility.ts, extracted from app.asar), so
 * a range that stops at 0.2.x blocks the plugin on 0.3.0-rc.2 even when the
 * code is compatible. This test is the loud version of that check: it pins
 * every verified DSH line as accepted, and the next minor as refused.
 *
 * The comparator below implements only the `||`-joined caret ranges this
 * manifest uses, for 0.x carets: ^0.a.b-c means >=0.a.b-c < 0.(a+1).0-0.
 */
const fs = require('node:fs');
const path = require('node:path');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
const range = manifest.engines && manifest.engines.dsh;

/** Parse a semantic version into comparable parts; prerelease is an id list. */
function parseVersion(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(text).trim());
  if (match === null) throw new Error('not a semantic version: ' + text);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] === undefined ? [] : match[4].split('.'),
  };
}

/** Compare two prerelease identifier lists; an empty list outranks any prerelease. */
function comparePre(a, b) {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (a[index] === undefined) return -1;
    if (b[index] === undefined) return 1;
    const aNumeric = /^\d+$/.test(a[index]);
    const bNumeric = /^\d+$/.test(b[index]);
    if (aNumeric && bNumeric) {
      const diff = Number(a[index]) - Number(b[index]);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (aNumeric !== bNumeric) {
      return aNumeric ? -1 : 1;
    } else if (a[index] !== b[index]) {
      return a[index] < b[index] ? -1 : 1;
    }
  }
  return 0;
}

function compare(a, b) {
  for (const field of ['major', 'minor', 'patch']) {
    if (a[field] !== b[field]) return a[field] < b[field] ? -1 : 1;
  }
  return comparePre(a.pre, b.pre);
}

/** Does one caret range accept the version? */
function inCaret(version, spec) {
  const body = spec.replace(/^\^/, '');
  if (!spec.startsWith('^')) throw new Error('only caret ranges are supported: ' + spec);
  const lower = parseVersion(body);
  const upper = parseVersion(lower.major + '.' + (lower.minor + 1) + '.0-0');
  return compare(version, lower) >= 0 && compare(version, upper) < 0;
}

function satisfies(versionText, rangeText) {
  const version = parseVersion(versionText);
  return rangeText.split('||').some((part) => inCaret(version, part.trim()));
}

const cases = [
  ['0.2.2-rc.1', true, 'the range this plugin shipped with'],
  ['0.2.2', true, 'the 0.2 line release'],
  ['0.2.1', false, 'below the declared minimum'],
  ['0.3.0-rc.1', false, 'below the declared 0.3 floor'],
  ['0.3.0-rc.2', true, 'the DSH build that reported the incompatibility'],
  ['0.3.0', true, 'the 0.3 line release'],
  ['0.3.9', true, 'later 0.3 patches'],
  ['0.4.0-rc.0', false, 'below the declared 0.4 floor'],
  ['0.4.0-rc.1', true, 'the DSH build that reported the incompatibility'],
  ['0.4.0', true, 'the 0.4 line release'],
  ['0.4.9', true, 'later 0.4 patches'],
  ['0.5.0-rc.1', false, 'next minor is not claimed until verified'],
];

let failed = 0;
if (typeof range !== 'string' || range.trim() === '') {
  console.log('FAIL  engines.dsh missing from package.json');
  failed += 1;
} else {
  for (const [version, expected, why] of cases) {
    const actual = satisfies(version, range);
    const ok = actual === expected;
    if (!ok) failed += 1;
    console.log((ok ? 'PASS  ' : 'FAIL  ') + version.padEnd(11) + ' -> ' + String(actual).padEnd(5) + '  ' + why);
  }
}

console.log(failed === 0
  ? '\nengines.dsh "' + range + '" accepts 0.2.x, 0.3.x and 0.4.x, refuses 0.5.x.'
  : '\n' + failed + ' case(s) diverged.');
process.exit(failed === 0 ? 0 : 1);
