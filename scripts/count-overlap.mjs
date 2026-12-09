// Counts people across all nine CLI outputs, how many appear in more than one file, and how
// many the newsroom cannot reach by email. Prints counts only, never values.
//   node scripts/prepare-csvs.mjs && scripts/run-schema-mapping.sh all   # first
//   node scripts/count-overlap.mjs
//
// The CLI builds each person's ID from `match_key` (set by prepare-csvs.mjs), so the same
// person gets the same ID in every file. Each output ID is either:
//   email   - built from a match_key: a person with a known address
//   unknown - built from a hash of the row (no usable email). One per row, so an ESTIMATE:
//             someone who answered or commented several times without an email counts again.
// People with an address are unreachable when it bounced (newsletter_cleaned) or they
// unsubscribed (newsletter_unsubscribed), unless they are also in newsletter_subscribed.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const req = createRequire(path.join(root, 'schema-mapping-cli/package.json'));
const csv = req('csv-parser');
const { v5: uuidv5 } = req('uuid');
const NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'; // same as schema-mapping-cli/src/emailUuid.ts
const SHORT = {
  donors_npsp_export: 'donors', eventbrite_attendee_summary: 'events', newsletter_cleaned: 'nl_cleaned',
  newsletter_subscribed: 'nl_subscribed', newsletter_unsubscribed: 'nl_unsub', reader_pulse_nps: 'pulse',
  reader_survey_responses_shortform: 'survey_short', reader_survey_responses: 'survey_long', wp_comments_export: 'comments',
};
const NAMES = Object.keys(SHORT);

const readRows = (file, onRow) => new Promise((res, rej) =>
  fs.createReadStream(file).pipe(csv()).on('data', onRow).on('end', res).on('error', rej));

const emailIds = new Set();
const filesById = new Map();
const perFile = {};
for (const name of NAMES) {
  await readRows(path.join(root, 'cli-work/prepared', `${name}.csv`), (row) => {
    const k = (row.match_key ?? '').trim().toLowerCase();
    if (k) emailIds.add(uuidv5(k, NAMESPACE));
  });
  const entries = JSON.parse(fs.readFileSync(path.join(root, 'cli-work', name, `${name}.jsonld`), 'utf8'));
  const c = { email: 0, unknown: 0 };
  for (const e of entries) {
    const id = e?.['@type'] !== 'Dataset' && e?.person?.['@id'];
    if (!id) continue;
    c[emailIds.has(id) ? 'email' : 'unknown']++;
    if (!filesById.has(id)) filesById.set(id, new Set());
    filesById.get(id).add(name);
  }
  perFile[name] = c;
}

const all = { email: 0, unknown: 0, bounced: 0, unsubscribed: 0, reachable: 0 };
const byFileCount = {};
const pair = {};
for (const [id, files] of filesById) {
  if (!emailIds.has(id)) { all.unknown++; continue; }
  all.email++;
  const subscribed = files.has('newsletter_subscribed');
  if (!subscribed && files.has('newsletter_cleaned')) all.bounced++;
  else if (!subscribed && files.has('newsletter_unsubscribed')) all.unsubscribed++;
  else all.reachable++;
  byFileCount[files.size] = (byFileCount[files.size] ?? 0) + 1;
  const list = [...files];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const k = [SHORT[list[i]], SHORT[list[j]]].sort().join(' + ');
    pair[k] = (pair[k] ?? 0) + 1;
  }
}
const cannotReach = all.unknown + all.bounced + all.unsubscribed;
const total = all.email + all.unknown;

console.log('PER FILE (people in the CLI output)');
console.log('file\twith_email\tunknown_est');
for (const n of NAMES) console.log(`${SHORT[n]}\t${perFile[n].email}\t~${perFile[n].unknown}`);

console.log('\nACROSS ALL FILES');
console.log(`total people (estimate)\t~${total}`);
console.log(`  with an email address\t${all.email}`);
console.log(`    reachable by email\t${all.reachable}`);
console.log(`    address bounced (cleaned)\t${all.bounced}`);
console.log(`    unsubscribed\t${all.unsubscribed}`);
console.log(`  unknown, no email (estimate)\t~${all.unknown}`);
console.log(`cannot reach by email (estimate)\t~${cannotReach}\t(~${((100 * cannotReach) / total).toFixed(0)}% of people)`);

console.log('\nPEOPLE WITH AN EMAIL, BY NUMBER OF FILES THEY APPEAR IN');
for (const k of Object.keys(byFileCount).sort((a, b) => a - b)) console.log(`${k} file(s)\t${byFileCount[k]}`);
console.log(`in more than one file\t${Object.entries(byFileCount).filter(([k]) => k > 1).reduce((s, [, v]) => s + v, 0)}`);
console.log('\nOVERLAP BETWEEN PAIRS OF FILES (people with an email)');
for (const [k, v] of Object.entries(pair).sort((a, b) => b[1] - a[1])) console.log(`${k}\t${v}`);
console.log('\n~ = estimate. Unknown people are counted one per row with no usable email (upper bound).');
