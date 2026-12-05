# CLAUDE.md - capsid-bench

The harness for the paired comparison of Claude Code with and without Capsid. `README.md` is how it works; `protocol/protocol-draft.md` is the study. Public repo, and so are its logs.

## Rules for this repo

- No model run (the walk's second reader) without Dustin's yes.
- Never print a claim or a hidden test result in a log.
- Never edit `frame/`, the `walk` or `sealed` branches, or a sealed run.
- A change that departs from the protocol changes the protocol first.
- **Production.** Never deploy, tag, release or run production DDL from a session, except a table drop Dustin approved on a card with row counts; a merge deploys. Back up and restore D1 only with d1-dump.

## Commands

- `node --test test/` and `python3 -m unittest discover -s test -p 'test_*.py'`.
