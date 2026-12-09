// From the combined CLI output: how many people took more than one action, and how many of
// them have never given. Prints counts only, never values.
//   node scripts/count-givers.mjs
//
// Agreed definitions:
//   action  = donation_made, irl_event_attend, survey_complete, comment_post, newsletter_subscribe
//             (unsubscribing, bounced addresses, unapproved comments, unclosed donations and
//             "Not attending" orders carry no action type in the combined file, so never count)
//   giving  = at least one donation_made (a closed-won NPSP donation)
//   people  = people with an email only. Unknown people (no usable email) are left out: they
//             cannot be matched to the donor file, and their repeat actions cannot be linked.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const req = createRequire(path.join(root, 'schema-mapping-cli/package.json'));
const csv = req('csv-parser');
const { v5: uuidv5 } = req('uuid');
const NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'; // same as schema-mapping-cli/src/emailUuid.ts
const ACTIONS = new Set(['donation_made', 'irl_event_attend', 'survey_complete', 'comment_post', 'newsletter_subscribe']);

const emailIds = new Set();
await new Promise((res, rej) => fs.createReadStream(path.join(root, 'cli-work/prepared/combined.csv')).pipe(csv())
  .on('data', (r) => { const k = (r.match_key ?? '').trim().toLowerCase(); if (k) emailIds.add(uuidv5(k, NAMESPACE)); })
  .on('end', res).on('error', rej));

const entries = JSON.parse(fs.readFileSync(path.join(root, 'cli-work/combined/combined.jsonld'), 'utf8'))
  .filter((e) => e && e['@type'] !== 'Dataset' && e.person?.['@id']);

const c = { people: 0, unknownSkipped: 0, zero: 0, one: 0, multi: 0, multiGave: 0, multiNever: 0,
  multiNeverNoSubscribe: 0, multiNeverOnlySubscribePlusOne: 0 };
const neverByCount = {};
const neverMix = {};
for (const e of entries) {
  if (!emailIds.has(e.person['@id'])) { c.unknownSkipped++; continue; }
  c.people++;
  const types = [].concat(e.action ?? []).filter(Boolean).map((a) => a.actionType).filter((t) => ACTIONS.has(t));
  const n = types.length;
  if (n === 0) { c.zero++; continue; }
  if (n === 1) { c.one++; continue; }
  c.multi++;
  if (types.includes('donation_made')) { c.multiGave++; continue; }
  c.multiNever++;
  const bucket = n >= 5 ? '5+' : String(n);
  neverByCount[bucket] = (neverByCount[bucket] ?? 0) + 1;
  const kinds = [...new Set(types)].sort().join(' + ');
  neverMix[kinds] = (neverMix[kinds] ?? 0) + 1;
  // Same question if a newsletter subscription did not count as an action
  if (types.filter((t) => t !== 'newsletter_subscribe').length > 1) c.multiNeverNoSubscribe++;
}

console.log(`people with an email\t${c.people}\t(unknown people left out: ~${c.unknownSkipped})`);
console.log(`  no counted action\t${c.zero}`);
console.log(`  exactly 1 action\t${c.one}`);
console.log(`  more than 1 action\t${c.multi}`);
console.log(`    have given\t${c.multiGave}`);
console.log(`    NEVER GIVEN\t${c.multiNever}\t(${((100 * c.multiNever) / c.multi).toFixed(0)}% of people with more than 1 action)`);
console.log(`    never given, more than 1 action not counting newsletter subscribe\t${c.multiNeverNoSubscribe}`);
console.log('\nNEVER GIVEN, BY NUMBER OF ACTIONS');
for (const k of Object.keys(neverByCount).sort()) console.log(`${k} actions\t${neverByCount[k]}`);
console.log('\nNEVER GIVEN, BY MIX OF ACTION TYPES');
for (const [k, v] of Object.entries(neverMix).sort((a, b) => b[1] - a[1])) console.log(`${k}\t${v}`);
