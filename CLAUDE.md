# CLAUDE.md - capsid-bench

The harness for the paired comparison of Claude Code with and without Capsid. `README.md` is how it works; `protocol/protocol-draft.md` is the study. Public repo, and so are its logs.

## Rules for this repo

- **Production.** Deploy, release, tag or change a live database only when Dustin tells you to; otherwise a merge deploys. Back up and restore D1 only with d1-dump.

## Commands

- `node --test test/` and `python3 -m unittest discover -s test -p 'test_*.py'`.
