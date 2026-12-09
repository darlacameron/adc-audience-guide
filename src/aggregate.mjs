// Turns the CLI's combined output into output/aggregates.json: counts only, no names or emails.
// The dashboard reads this file and nothing else.
//   node src/aggregate.mjs
//
// Input: cli-work/combined/combined.jsonld (from scripts/run-schema-mapping.sh combined).
// Prints only counts. Never prints or writes a name, email or ID.
//
// Definitions (agreed for the case study):
//   known person    a person with an email address after cleaning and linking
//   unknown person  a row with no usable email. One per row, so an estimate: someone who answered
//                   or commented more than once without an email is counted more than once.
//   channel         donors (a closed-won gift), newsletter (active subscriber), events (attended),
//                   surveys (reader pulse or either reader survey), comments (approved). A person
//                   who filled out two surveys is still one channel.
//   given           at least one closed-won donation
//   can't reach     unknown people, plus known people whose address bounced or who unsubscribed
//                   and are not active subscribers
import fs from 'fs';
import path from 'path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const INPUT = path.join(root, 'cli-work/combined/combined.jsonld');
const OUTPUT = path.join(root, 'output/aggregates.json');

// Counts between 1 and MIN_CELL - 1 are replaced with null, so a small group can't point to a
// person. Kestrel Ledger is synthetic, but keep this on when you swap in real data.
const MIN_CELL = 5;

const CHANNEL_BY_ACTION = {
  donation_made: 'donors',
  newsletter_subscribe: 'newsletter',
  irl_event_attend: 'events',
  survey_complete: 'surveys',
  comment_post: 'comments',
};
const CHANNELS = ['donors', 'newsletter', 'events', 'surveys', 'comments'];

const entries = JSON.parse(fs.readFileSync(INPUT, 'utf8'));
const provenance = entries.find((e) => e && e['@type'] === 'Dataset');
const people = entries.filter((e) => e && e['@type'] !== 'Dataset' && e.person?.['@id']);

const n = {
  known: 0, unknown: 0,
  reachable: 0, bounced: 0, unsubscribed: 0,
  byChannelCount: { 0: 0, 1: 0, 2: 0, '3+': 0 },
  channelSize: Object.fromEntries(CHANNELS.map((c) => [c, 0])),
  givers: 0,
  neverGiven2plus: 0, neverGiven3plus: 0,
  inviteAttendees: 0, attendeesUnsubOrBounced: 0, attendeesSubscribed: 0,
};
const normalized = new Map(); // near-duplicate check: normalized address -> number of people

for (const e of people) {
  const email = (e.person.primaryEmail ?? '').trim().toLowerCase();
  if (!email) { n.unknown++; continue; }
  n.known++;

  const actions = [].concat(e.action ?? []).filter(Boolean);
  const sources = new Set(actions.map((a) => a.dataSource));
  const channels = new Set(actions.map((a) => CHANNEL_BY_ACTION[a.actionType]).filter(Boolean));

  const active = channels.has('newsletter');
  const bounced = !active && sources.has('mailchimp_cleaned');
  const unsubscribed = !active && !bounced && sources.has('mailchimp_unsubscribed');
  if (bounced) n.bounced++;
  else if (unsubscribed) n.unsubscribed++;
  else n.reachable++;

  for (const c of channels) n.channelSize[c]++;
  const k = channels.size >= 3 ? '3+' : String(channels.size);
  n.byChannelCount[k]++;

  const gave = channels.has('donors');
  if (gave) n.givers++;
  if (!gave && channels.size >= 2) n.neverGiven2plus++;
  if (!gave && channels.size >= 3) n.neverGiven3plus++;

  // Event attendees who are not active subscribers: an invitation to subscribe, never an add.
  // Anyone who unsubscribed or whose address bounced is left out.
  if (channels.has('events')) {
    if (active) n.attendeesSubscribed++;
    else if (bounced || unsubscribed) n.attendeesUnsubOrBounced++;
    else n.inviteAttendees++;
  }

  // Near duplicates: the same mailbox written differently (Gmail ignores dots; +tags are aliases).
  let [local, domain] = email.split('@');
  local = local.replace(/\+.*$/, '');
  if (domain === 'gmail.com' || domain === 'googlemail.com') { local = local.replace(/\./g, ''); domain = 'gmail.com'; }
  const key = `${local}@${domain}`;
  normalized.set(key, (normalized.get(key) ?? 0) + 1);
}

const possibleDuplicatePeople = [...normalized.values()].filter((v) => v > 1).reduce((s, v) => s + v - 1, 0);

// Small-cell rule
const suppressed = [];
function cell(name, value) {
  if (value > 0 && value < MIN_CELL) { suppressed.push(name); return null; }
  return value;
}

const aggregates = {
  title: 'The Kestrel Ledger: who shows up but has never given',
  synthetic_data: true,
  note: 'Sample data for a fictional newsroom.',
  generated_at: new Date().toISOString(),
  source: {
    cli_output: 'cli-work/combined/combined.jsonld',
    cli: provenance?.toolName ?? 'npa-ingest-insight-cli',
    cli_version: provenance?.softwareVersion ?? null,
    cli_run_at: provenance?.dateCreated ?? null,
  },
  min_cell_size: MIN_CELL,
  audience_range: {
    at_least: cell('audience_range.at_least', n.known),
    as_many_as: cell('audience_range.as_many_as', n.known + n.unknown),
    unknown_estimate: cell('audience_range.unknown_estimate', n.unknown),
    note: 'The high end assumes every record without a usable email is a different person.',
  },
  reach: {
    reachable_by_email: cell('reach.reachable_by_email', n.reachable),
    address_bounced: cell('reach.address_bounced', n.bounced),
    unsubscribed: cell('reach.unsubscribed', n.unsubscribed),
    no_usable_email_estimate: cell('reach.no_usable_email_estimate', n.unknown),
    cannot_reach_estimate: cell('reach.cannot_reach_estimate', n.unknown + n.bounced + n.unsubscribed),
    note: 'Reachable means a known address that has not bounced or unsubscribed. It is not consent to email.',
  },
  channels: {
    definitions: {
      donors: 'At least one closed-won gift',
      newsletter: 'Active newsletter subscriber',
      events: 'Attended an event ("Attending" or "Checked in")',
      surveys: 'Answered reader pulse or a reader survey',
      comments: 'Posted an approved comment',
    },
    people_per_channel: Object.fromEntries(CHANNELS.map((c) => [c, cell(`channels.people_per_channel.${c}`, n.channelSize[c])])),
    known_people_by_channel_count: [
      { channels: '0', people: cell('channels.by_count.0', n.byChannelCount[0]), note: 'Only unsubscribed, bounced or an unclosed gift' },
      { channels: '1', people: cell('channels.by_count.1', n.byChannelCount[1]) },
      { channels: '2', people: cell('channels.by_count.2', n.byChannelCount[2]) },
      { channels: '3+', people: cell('channels.by_count.3+', n.byChannelCount['3+']) },
    ],
  },
  never_given: {
    givers: cell('never_given.givers', n.givers),
    two_or_more_channels: cell('never_given.two_or_more_channels', n.neverGiven2plus),
    three_or_more_channels: cell('never_given.three_or_more_channels', n.neverGiven3plus),
    note: 'Known people only. People without an email cannot be matched to the donor file.',
  },
  welcome_invitation: {
    attendees_not_subscribed: cell('welcome_invitation.attendees_not_subscribed', n.inviteAttendees),
    attendees_left_out_unsubscribed_or_bounced: cell('welcome_invitation.attendees_left_out_unsubscribed_or_bounced', n.attendeesUnsubOrBounced),
    attendees_already_subscribed: cell('welcome_invitation.attendees_already_subscribed', n.attendeesSubscribed),
    note: 'An invitation to subscribe. Registering for an event is not consent to a newsletter.',
  },
  matching_checks: {
    possible_duplicate_people: cell('matching_checks.possible_duplicate_people', possibleDuplicatePeople),
    note: 'Known people whose address matches another after removing Gmail dots and +tags. Not merged; one-letter typos are not checked. The low end of the range may be high by up to this many.',
  },
  suppressed,
};

fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
fs.writeFileSync(OUTPUT, JSON.stringify(aggregates, null, 2) + '\n');

console.log(`known people\t${n.known}`);
console.log(`unknown people (estimate)\t~${n.unknown}`);
console.log(`by channel count 0/1/2/3+\t${n.byChannelCount[0]} / ${n.byChannelCount[1]} / ${n.byChannelCount[2]} / ${n.byChannelCount['3+']}`);
console.log(`people per channel\t${CHANNELS.map((c) => `${c} ${n.channelSize[c]}`).join(', ')}`);
console.log(`givers\t${n.givers}`);
console.log(`never given, 2+ channels\t${n.neverGiven2plus}`);
console.log(`never given, 3+ channels\t${n.neverGiven3plus}`);
console.log(`attendees to invite / left out (unsub or bounced) / already subscribed\t${n.inviteAttendees} / ${n.attendeesUnsubOrBounced} / ${n.attendeesSubscribed}`);
console.log(`reachable / bounced / unsubscribed\t${n.reachable} / ${n.bounced} / ${n.unsubscribed}`);
console.log(`possible duplicate people (dots, +tags)\t${possibleDuplicatePeople}`);
console.log(`suppressed cells (<${MIN_CELL})\t${suppressed.length ? suppressed.join(', ') : 'none'}`);
console.log(`wrote ${path.relative(root, OUTPUT)}`);
