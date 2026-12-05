# CLAUDE.md - capsid-bench

The harness for the paired comparison of Claude Code with and without Capsid. `README.md` is how it works; `protocol/protocol-draft.md` is the study. Public repo, and so are its logs.

## Rules for this repo

- **Study.** No model run (the walk's second reader) and no registration or freeze until Capsid clearly beats the baseline on practice tasks, and only with Dustin's yes. A change that departs from the protocol changes the protocol first.
- **Integrity.** Never print a claim or a hidden test result in a log, and never edit `frame/`, the `walk` or `sealed` branches, or a sealed run.
- **Production.** Never deploy, tag, release or run production DDL from a session, except a table drop Dustin approved on a card with row counts; a merge deploys. Back up and restore D1 only with d1-dump.

## Commands

- `node --test test/` and `python3 -m unittest discover -s test -p 'test_*.py'`.
