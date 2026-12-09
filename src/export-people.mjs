// Writes cli-work/people.csv: one row per known person, for the dashboard's "Load your file"
// button. This file HAS names and emails. It stays in cli-work/ (git-ignored, and the AI
// assistant is blocked from reading it). Open it only in the dashboard, in your own browser.
//   node src/export-people.mjs
//
// Prints counts only. Unknown people (no usable email) are left out: they can't be emailed.
// Channel and newsletter rules match src/aggregate.mjs.
import fs from 'fs';
import path from 'path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const INPUT = path.join(root, 'cli-work/combined/combined.jsonld');
const OUTPUT = path.join(root, 'cli-work/people.csv');

const CHANNEL_BY_ACTION = {
  donation_made: 'donors', newsletter_subscribe: 'newsletter', irl_event_attend: 'events',
  survey_complete: 'surveys', comment_post: 'comments',
};
const COLUMNS = ['first_name', 'last_name', 'email', 'channels', 'donor', 'newsletter', 'events',
  'surveys', 'comments', 'newsletter_status'];

// Quote every field; prefix values that a spreadsheet would run as a formula.
const quote = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
const first = (v) => (Array.isArray(v) ? v.find(Boolean) : v) ?? '';

const entries = JSON.parse(fs.readFileSync(INPUT, 'utf8'));
const lines = [COLUMNS.join(',')];
let written = 0;
for (const e of entries) {
  if (!e || e['@type'] === 'Dataset' || !e.person) continue;
  const email = String(first(e.person.primaryEmail)).trim().toLowerCase();
  if (!email) continue;
  const actions = [].concat(e.action ?? []).filter(Boolean);
  const sources = new Set(actions.map((a) => a.dataSource));
  const channels = new Set(actions.map((a) => CHANNEL_BY_ACTION[a.actionType]).filter(Boolean));
  const status = channels.has('newsletter') ? 'active'
    : sources.has('mailchimp_cleaned') ? 'bounced'
    : sources.has('mailchimp_unsubscribed') ? 'unsubscribed' : 'none';
  const flag = (c) => (channels.has(c) ? 1 : 0);
  lines.push([first(e.person.givenName), first(e.person.familyName), email, channels.size,
    flag('donors'), flag('newsletter'), flag('events'), flag('surveys'), flag('comments'), status]
    .map(quote).join(','));
  written++;
}
fs.writeFileSync(OUTPUT, lines.join('\n') + '\n');
console.log(`wrote ${path.relative(root, OUTPUT)}: ${written} people (names and emails; do not share or commit)`);
