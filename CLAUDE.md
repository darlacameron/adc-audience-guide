# Project rules

- Never open, print or search files in `data/raw/` or `cli-work/`. This covers reading them, listing their contents, grepping them, and cat/head/tail or similar commands.
- Scripts that touch this data may print counts and column names only. Don't print rows, sample values or previews.
- Ask before installing anything (pip, npm, brew, etc.).
