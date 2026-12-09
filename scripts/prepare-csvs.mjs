// Writes cleaned copies of the nine CSVs to cli-work/prepared/ for schema-mapping-cli.
// data/raw/ is never modified. Prints counts only, never values.
//   node scripts/prepare-csvs.mjs
//
// What it changes in each copy:
// 1. Email values that are not shaped like an address ("n/a" etc.) are blanked, so the row
//    becomes an unknown person instead of every such row merging into one fake person.
// 2. Adds `match_key`: the ID the CLI builds each person from (config uuidColumn). People are
//    linked across files when a row lists several addresses for one person (donors: Preferred,
//    Personal, Work, Alternate; newsletters: Email Address + Other Emails). Every address in a
//    linked group gets the same match_key (the group's alphabetically first address), so a donor
//    who subscribed under a work address matches their donor record. Blank when no usable email.
// 3. Donors only: adds `other_emails`, the row's other addresses, for person.additionalEmails.
// 4. Addresses that reach the same mailbox (Gmail dots, +tags) share a match_key too, so one
//    person written two ways counts once. One-letter typos are not merged.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const csv = createRequire(path.join(root, 'schema-mapping-cli/package.json'))('csv-parser');
const OUT_DIR = path.join(root, 'cli-work', 'prepared');
const SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const NL = { email: ['Email Address'], linked: ['Other Emails'] };
// email: columns in priority order (first usable one is the person's main address)
// linked: extra columns whose addresses belong to the same person
const FILES = {
  donors_npsp_export: { email: ['Contact1 Preferred Email', 'Contact1 Personal Email', 'Contact1 Work Email', 'Contact1 Alternate Email'], linked: [], otherEmails: true },
  eventbrite_attendee_summary: { email: ['Email'], linked: [] },
  newsletter_cleaned: NL,
  newsletter_subscribed: NL,
  newsletter_unsubscribed: NL,
  reader_pulse_nps: { email: ['email'], linked: [] },
  reader_survey_responses_shortform: { email: ['Email Address'], linked: [] },
  reader_survey_responses: { email: ["What's the best email to reach you?"], linked: [] },
  wp_comments_export: { email: ['comment_author_email'], linked: [] },
};

const norm = (v) => (v ?? '').trim().toLowerCase();
const addresses = (v) => (v ?? '').split(/[,;]/).map(norm).filter((x) => SHAPE.test(x));

function readCsv(file) {
  return new Promise((resolve, reject) => {
    let headers;
    const rows = [];
    fs.createReadStream(file).pipe(csv())
      .on('headers', (h) => { headers = h; })
      .on('data', (r) => rows.push(r))
      .on('end', () => resolve({ headers, rows }))
      .on('error', reject);
  });
}

const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

// Union-find over addresses
const parent = new Map();
const find = (x) => { if (!parent.has(x)) parent.set(x, x); let r = x; while (parent.get(r) !== r) r = parent.get(r); parent.set(x, r); return r; };
const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) (ra < rb ? parent.set(rb, ra) : parent.set(ra, rb)); };

/** All usable addresses on one row, main address first. */
function rowAddresses(row, spec) {
  const list = [];
  for (const c of [...spec.email, ...spec.linked]) for (const a of addresses(row[c])) if (!list.includes(a)) list.push(a);
  return list;
}

/**
 * The mailbox an address delivers to: +tags removed (an alias on most providers), and for
 * Gmail, dots removed (Gmail ignores them) and googlemail.com treated as gmail.com.
 * One-letter typos are not caught.
 */
function mailbox(address) {
  let [local, domain] = address.split('@');
  local = local.replace(/\+.*$/, '');
  if (domain === 'gmail.com' || domain === 'googlemail.com') { local = local.replace(/\./g, ''); domain = 'gmail.com'; }
  return `${local}@${domain}`;
}

const data = {};
const firstByMailbox = new Map();
let nearDuplicateAddresses = 0;
for (const [name, spec] of Object.entries(FILES)) {
  data[name] = await readCsv(path.join(root, 'data', 'raw', `${name}.csv`));
  for (const row of data[name].rows) {
    const list = rowAddresses(row, spec);
    list.forEach((a) => find(a));
    for (let i = 1; i < list.length; i++) union(list[0], list[i]);
    // 4. Near duplicates: addresses that reach the same mailbox are one person.
    for (const a of list) {
      const m = mailbox(a);
      const seen = firstByMailbox.get(m);
      if (seen === undefined) firstByMailbox.set(m, a);
      else if (find(seen) !== find(a)) { union(seen, a); nearDuplicateAddresses++; }
    }
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });
console.log('file\trows\twith_match_key\tblank_email\tnon_email_blanked\tlinked_via_other_address');
for (const [name, spec] of Object.entries(FILES)) {
  const { headers, rows } = data[name];
  const extra = ['match_key', ...(spec.otherEmails ? ['other_emails'] : [])];
  const lines = [[...headers, ...extra].map(quote).join(',')];
  const c = { keyed: 0, blank: 0, junk: 0, linked: 0 };
  for (const row of rows) {
    // 1. Blank values in email columns that are not addresses.
    let hadJunk = false;
    for (const col of spec.email) {
      const v = (row[col] ?? '').trim();
      if (v && !SHAPE.test(v.toLowerCase())) { row[col] = ''; hadJunk = true; }
    }
    // 2. match_key from the main address's linked group.
    const list = rowAddresses(row, spec);
    const key = list.length ? find(list[0]) : '';
    if (key) { c.keyed++; if (key !== list[0]) c.linked++; }
    else if (hadJunk) c.junk++;
    else c.blank++;
    row.match_key = key;
    // 3. Donors: the row's other addresses.
    if (spec.otherEmails) row.other_emails = list.slice(1).join(', ');
    row.__email = list[0] ?? '';
    row.__others = list.slice(1).join(', ');
    lines.push([...headers, ...extra].map((h) => quote(row[h])).join(','));
  }
  fs.writeFileSync(path.join(OUT_DIR, `${name}.csv`), lines.join('\n') + '\n');
  console.log(`${name}\t${rows.length}\t${c.keyed}\t${c.blank}\t${c.junk}\t${c.linked}`);
}

// ---------------------------------------------------------------------------
// 4. combined.csv: all nine files in one shared column layout, one row per source row,
//    for a single CLI run (config/schema-mapping/combined.config.json). Action types follow
//    the agreed definitions; rows that are not an action get a blank action_type.
const objectUrl = (slug) => `https://kestrelledger.example/${slug}`; // placeholder object IDs
const COMBINED = ['match_key', 'data_source', 'email', 'additional_emails', 'given_name', 'family_name',
  'tags', 'postal_code', 'locality', 'country', 'engagement_score', 'consent_date', 'consent_type',
  'topics', 'last_donation_date', 'object_id', 'object_title', 'object_type', 'object_subtype',
  'object_published', 'action_type', 'action_published'];
const first = (...vals) => vals.map((v) => (v ?? '').trim()).find((v) => v) ?? '';
const nonEmpty = (v) => (v ?? '').trim().length > 0;

function newsletterRow(r, kind) {
  return {
    data_source: `mailchimp_${kind}`, given_name: r['First Name'], family_name: r['Last Name'], tags: r.TAGS,
    country: (r.CC ?? '').trim().toUpperCase(), engagement_score: r.MEMBER_RATING,
    consent_date: first(r.CONFIRM_TIME, r.OPTIN_TIME), consent_type: nonEmpty(r.CONFIRM_TIME) ? 'explicit' : '',
    object_id: objectUrl('newsletter'), object_title: 'The Kestrel Ledger newsletter', object_type: 'newsletter',
    object_published: first(r.OPTIN_TIME, r.CONFIRM_TIME, r.LAST_CHANGED),
    // Agreed: subscribing is an action; unsubscribing and bounced (cleaned) addresses are not.
    action_type: kind === 'subscribed' ? 'newsletter_subscribe' : '',
    action_published: kind === 'unsubscribed' ? first(r.LAST_CHANGED, r.CONFIRM_TIME, r.OPTIN_TIME) : first(r.CONFIRM_TIME, r.OPTIN_TIME, r.LAST_CHANGED),
  };
}
function formRow(r, slug, title, ds) {
  return {
    data_source: ds, topics: r['Which topics do you want more of?'],
    object_id: objectUrl(slug), object_title: title, object_type: 'survey', object_published: r.Timestamp,
    action_type: 'survey_complete', action_published: r.Timestamp,
  };
}
const TO_COMBINED = {
  donors_npsp_export: (r) => {
    const won = (r.Stage ?? '').trim().toLowerCase() === 'closed won'; // Agreed: giving = closed-won donation
    return {
      data_source: 'salesforce_npsp', given_name: r['Contact1 First Name'], family_name: r['Contact1 Last Name'],
      tags: r['Campaign Source'], postal_code: r['Mailing Zip'], locality: r['Mailing City'], country: 'US',
      last_donation_date: won ? r['Close Date'] : '',
      object_id: objectUrl('donate'), object_title: 'Donations', object_subtype: 'donation', object_published: r['Close Date'],
      action_type: won ? 'donation_made' : '', action_published: r['Close Date'],
    };
  },
  eventbrite_attendee_summary: (r) => {
    const went = /^(attending|checked in)$/i.test((r['Attendee Status'] ?? '').trim()); // not "Not attending"
    return {
      data_source: 'eventbrite', given_name: r['First Name'], family_name: r['Last Name'], tags: r['Ticket Type'],
      object_id: objectUrl('events'), object_title: r['Event Name'], object_subtype: 'event', object_published: r['Order Date'],
      action_type: went ? 'irl_event_attend' : '', action_published: r['Order Date'],
    };
  },
  newsletter_cleaned: (r) => newsletterRow(r, 'cleaned'),
  newsletter_subscribed: (r) => newsletterRow(r, 'subscribed'),
  newsletter_unsubscribed: (r) => newsletterRow(r, 'unsubscribed'),
  reader_pulse_nps: (r) => ({
    data_source: 'reader_pulse_nps', tags: r.Tags,
    object_id: objectUrl('reader-pulse-nps'), object_title: 'Reader Pulse NPS', object_type: 'survey',
    object_published: first(r['Start Date (UTC)'], r['Submit Date (UTC)']),
    action_type: nonEmpty(r['Submit Date (UTC)']) ? 'survey_complete' : '',
    action_published: first(r['Submit Date (UTC)'], r['Start Date (UTC)']),
  }),
  reader_survey_responses_shortform: (r) => formRow(r, 'reader-survey-shortform', 'Reader survey (short form)', 'reader_survey_shortform'),
  reader_survey_responses: (r) => formRow(r, 'reader-survey', 'Reader survey', 'reader_survey'),
  wp_comments_export: (r) => ({
    data_source: 'wordpress_comments',
    object_id: objectUrl('comments'), object_title: 'Website comments', object_type: 'article',
    object_published: first(r.comment_date_gmt, r.comment_date),
    action_type: (r.comment_approved ?? '').trim() === '1' ? 'comment_post' : '',
    action_published: first(r.comment_date_gmt, r.comment_date),
  }),
};

const combinedLines = [COMBINED.map(quote).join(',')];
const actionTotals = {};
for (const [name, build] of Object.entries(TO_COMBINED)) {
  for (const r of data[name].rows) {
    const rec = { match_key: r.match_key, email: r.__email, additional_emails: r.__others, ...build(r) };
    actionTotals[rec.action_type || '(not an action)'] = (actionTotals[rec.action_type || '(not an action)'] ?? 0) + 1;
    combinedLines.push(COMBINED.map((h) => quote(rec[h])).join(','));
  }
}
fs.writeFileSync(path.join(OUT_DIR, 'combined.csv'), combinedLines.join('\n') + '\n');
console.log(`\ncombined.csv: ${combinedLines.length - 1} rows`);
for (const [k, v] of Object.entries(actionTotals).sort()) console.log(`  ${k}\t${v}`);

const groups = new Map();
for (const a of parent.keys()) { const r = find(a); groups.set(r, (groups.get(r) ?? 0) + 1); }
const multi = [...groups.values()].filter((n) => n > 1);
console.log(`\naddress groups with more than one address: ${multi.length}; largest group: ${Math.max(1, ...multi)} addresses`);
console.log(`near-duplicate addresses merged (Gmail dots, +tags): ${nearDuplicateAddresses}`);
