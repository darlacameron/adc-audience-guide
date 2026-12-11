# ADC audience guide

Which readers show up in several places but have never given? This repo answers that question for
The Kestrel Ledger, a fictional newsroom, using the Audience Data Commons
[schema-mapping-cli](https://github.com/NPA-AI-Co-Lab/schema-mapping-cli) and an AI coding assistant.

> **All data here is made up.** The Kestrel Ledger is a fictional newsroom. The sample files in
> `data/raw/` were created by Matthew Stublefield of [Fieldway](https://fieldway.org/) and are
> shared with permission.

## Credits

The News Product Alliance commissioned both the
[schema-mapping-cli](https://github.com/NPA-AI-Co-Lab/schema-mapping-cli) and the Kestrel Ledger
data. The CLI was built by Nikita Roy's [Newsroom Robots](https://www.newsroomrobots.com/) team.
The Kestrel Ledger data was made by Matthew Stublefield of [Fieldway](https://fieldway.org/).

<!-- TODO: link to the user guide and the live dashboard -->

## Using your own data

Before you copy your own exports into `data/raw/`, open `.gitignore` and remove the `#` in front of
`data/raw/`. Otherwise your audience data can end up in git. Copy the files in yourself, with Finder
or File Explorer: the assistant is blocked from running commands that name `data/raw/`.

## Install the schema-mapping-cli

This repo does not include the CLI. It was tested with **version 2.3.0**.

1. Download https://github.com/NPA-AI-Co-Lab/schema-mapping-cli/archive/refs/tags/v2.3.0.zip
2. Unzip it into this folder and rename the folder from `schema-mapping-cli-2.3.0` to `schema-mapping-cli`.
3. Ask your AI coding assistant to run `npm install` and then `npm run build` inside `schema-mapping-cli`.

## What's here

| Path | What it is |
| --- | --- |
| `data/raw/` | The nine Kestrel Ledger CSV exports |
| `config/schema-mapping/` | CLI config files, one per export plus `combined` for all nine |
| `config/schema-mapping/rules/` | CLI rules files: how each export's columns map to the ADC schema |
| `scripts/prepare-csvs.mjs` | Cleans the exports and joins them into one file for the CLI. Prints counts only. |
| `scripts/run-schema-mapping.sh` | Runs the CLI. Prints only exit codes and summary counts. |
| `scripts/count-*.mjs` | Counts-only reports: people, overlaps, people who have never given |
| `src/aggregate.mjs` | Writes `output/aggregates.json` (counts only) and copies those numbers into the dashboard |
| `src/export-people.mjs` | Writes `cli-work/people.csv`, with names and emails, for the dashboard's segment downloads. Stays on your computer. |
| `dashboard/index.html` | The dashboard. One file, no outside scripts, and blocked from making any network request. |
| `.claude/settings.json` | Blocks the assistant from opening the raw data, CLI output or CLI logs, and from running commands that name those folders. See [What the safeguards do](#what-the-safeguards-do). |
| `cli-work/` | Everything the CLI writes. Not committed. |

## Run it

```bash
node scripts/prepare-csvs.mjs
scripts/run-schema-mapping.sh combined
node src/aggregate.mjs
```

`src/aggregate.mjs` writes `output/aggregates.json`, counts only, which is all the dashboard reads.

The CLI runs on rules only, with no AI model, and the run script removes `OPENAI_API_KEY`, so no
rows are sent to OpenAI.

## What the safeguards do

Your data should stay on your computer and out of the AI assistant's view. Four things work
together to keep it there, and none of them is a guarantee on its own:

1. **Blocked files.** `.claude/settings.json` stops the assistant's file reader from opening
   anything in `data/raw/`, `cli-work/` or the CLI's log folder.
2. **Blocked commands.** The same file stops the assistant from running any command that names
   those folders, such as `cat data/raw/donors.csv` or `ls cli-work`. These rules match the words of
   a command. Claude Code's own documentation calls rules like this "fragile": a command that reaches
   the files without naming them, such as a search of the whole project, can get past. Treat them as
   a guard against accidents, not a lock.
3. **Counts-only scripts.** The scripts the assistant runs open your data and print only counts and
   column names, never rows. The assistant runs the scripts; it never sees what's inside the files.
4. **Your approval.** Keep Claude Code in a mode that asks before each command, and read what it
   wants to run. `CLAUDE.md` tells the assistant the rules, but you are the final check.

A stricter setting, Claude Code's sandbox, can block every program from reading these folders. It
would also block the scripts above, so this guide doesn't use it.
