// Counts known and unknown people per source file. Prints counts only, never values.
//   node scripts/count-people.mjs
//
// known people   = distinct, email-shaped addresses (case-insensitive). Reachable by email.
// unknown people = rows with no usable email (blank, or not shaped like an address).
//                  Each row counts as one person. This is an ESTIMATE and an upper bound:
//                  one person who commented or answered a survey several times without an
//                  email is counted several times. We cannot reach any of them by email.
// cli_people     = distinct person IDs in the CLI output, as a cross-check. The CLI treats
//                  any non-empty value as an email, so it can differ from known + unknown.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const NAMES = [
  'donors_npsp_export', 'eventbrite_attendee_summary', 'newsletter_cleaned',
  'newsletter_subscribed', 'newsletter_unsubscribed', 'reader_pulse_nps',
  'reader_survey_responses_shortform', 'reader_survey_responses', 'wp_comments_export',
];
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
// Same CSV parser the CLI uses, so quoted fields with line breaks count as one row.
const csv = createRequire(path.join(root, 'schema-mapping-cli/package.json'))('csv-parser');
const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The email column(s) the rules file maps to person.primaryEmail; first non-empty wins. */
function emailColumns(name) {
  const file = path.join(root, 'config/schema-mapping/rules', `${name}.rules.json`);
  return [].concat(JSON.parse(fs.readFileSync(file, 'utf8')).fields['person.primaryEmail'].source);
}

function countCsv(file, columns) {
  return new Promise((resolve, reject) => {
    const r = { rows: 0, blank: 0, notEmail: 0, known: new Set() };
    fs.createReadStream(file).pipe(csv())
      .on('data', (row) => {
        r.rows++;
        const value = columns.map((c) => (row[c] ?? '').trim()).find((v) => v.length > 0);
        if (!value) r.blank++;
        else if (!EMAIL_SHAPE.test(value)) r.notEmail++;
        else r.known.add(value.toLowerCase());
      })
      .on('end', () => resolve({ ...r, known: r.known.size }))
      .on('error', reject);
  });
}

function countCliPeople(file) {
  const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  const ids = new Set();
  for (const e of entries) if (e && e['@type'] !== 'Dataset' && e.person?.['@id']) ids.add(e.person['@id']);
  return ids.size;
}

const cols = ['file', 'csv_rows', 'known_people', 'unknown_people_est', 'total_people_est',
  'pct_unreachable_est', 'unknown_blank', 'unknown_not_email', 'cli_people'];
console.log(cols.join('\t'));
const sum = { rows: 0, known: 0, unknown: 0 };
for (const name of NAMES) {
  const csvFile = path.join(root, 'data', 'raw', `${name}.csv`);
  const outFile = path.join(root, 'cli-work', name, `${name}.jsonld`);
  if (!fs.existsSync(csvFile)) { console.log(`${name}\tmissing`); continue; }
  let c;
  try { c = await countCsv(csvFile, emailColumns(name)); }
  catch { console.log(`${name}\tunreadable`); continue; }
  let cli = 'missing';
  if (fs.existsSync(outFile)) { try { cli = countCliPeople(outFile); } catch { cli = 'unreadable'; } }

  const unknown = c.blank + c.notEmail;
  const total = c.known + unknown;
  const pct = total ? ((100 * unknown) / total).toFixed(0) + '%' : '-';
  // "~" marks estimates: unknown people may include the same person more than once.
  const est = (n) => (unknown > 0 ? `~${n}` : `${n}`);
  console.log([name, c.rows, c.known, est(unknown), est(total), est(pct), c.blank, c.notEmail, cli].join('\t'));
  sum.rows += c.rows; sum.known += c.known; sum.unknown += unknown;
}
console.log(['ALL FILES (not deduplicated across files)', sum.rows, sum.known, `~${sum.unknown}`,
  `~${sum.known + sum.unknown}`, `~${((100 * sum.unknown) / (sum.known + sum.unknown)).toFixed(0)}%`, '', '', ''].join('\t'));
console.log('\n~ = estimate. Unknown people are counted one per row with no usable email, so a person who');
console.log('commented or answered more than once without an email is counted more than once (upper bound).');
