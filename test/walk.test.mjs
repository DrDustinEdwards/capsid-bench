import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  auditBody,
  fenced,
  parseDecision,
  parseModelDecision,
  secondPrompt,
  secondReaderConfig,
} from "../scripts/audit.mjs";
import {
  assertPinned,
  FRAME_SHA256,
  loadRepos,
  nextAction,
  permutation,
  replay,
} from "../scripts/walk.mjs";

// The walk (protocol section 4, "Audit" and "Draw") replayed from hand-made logs over a
// fake frame: repositories in the "sample" namespace.

const frame = ["a", "a", "a", "b", "b", "c", "d", "e"].map((repo, i) => ({
  task_id: `sample__${repo}-${i}`,
  repo: `sample/${repo}`,
}));
const start = (n) => ({ event: "start", seed: "seed-1", n, cap: 2 });
const order = permutation(
  frame.map((c) => c.task_id),
  "seed-1",
);
const at = (i) => ({
  position: i + 1,
  task_id: order[i],
  repo: frame.find((c) => c.task_id === order[i]).repo,
});
const pass = (i) => ({ ...at(i), event: "gates passed" });
const audit = (i, reader, decision) => ({
  ...at(i),
  event: "audit",
  reader,
  decision,
  ...(decision === "out" ? { reason: "ambiguous", quote: "x" } : {}),
});
// Both readers' decisions on one candidate that passed the gates.
const both = (i, author, second = "in") => [
  pass(i),
  audit(i, "author", author),
  audit(i, "second", second),
];

test("the permutation is fixed by the seed and keeps every candidate", () => {
  assert.deepEqual(permutation(["x", "y", "z", "w"], "s"), permutation(["x", "y", "z", "w"], "s"));
  assert.notDeepEqual(
    order,
    frame.map((c) => c.task_id),
  );
  assert.deepEqual([...order].sort(), frame.map((c) => c.task_id).sort());
});

test("the walk starts at the first position, and each pass waits for the author before the second reader", () => {
  assert.deepEqual(nextAction(replay(frame, [start(3)])), {
    action: "validate",
    position: 1,
    task_id: order[0],
    repo: at(0).repo,
  });
  assert.deepEqual(nextAction(replay(frame, [start(3), pass(0)])), {
    action: "wait",
    reader: "author",
    tasks: [order[0]],
  });
  assert.deepEqual(nextAction(replay(frame, [start(3), pass(0), audit(0, "author", "in")])), {
    action: "second-read",
    task_id: order[0],
    position: 1,
  });
  // An excluded candidate needs no audit: the walk goes on.
  assert.equal(
    nextAction(replay(frame, [start(3), { ...at(0), event: "excluded", reason: "build failed" }]))
      .position,
    2,
  );
  assert.equal(nextAction(replay(frame, [start(3), ...both(0, "out")])).position, 2);
});

test("a candidate is skipped once its repository has 2 accepted tasks", () => {
  // Accept every candidate in order until one would be a third from its repository.
  const log = [start(8)];
  const seen = new Map();
  for (let i = 0; i < order.length; i++) {
    const next = nextAction(replay(frame, log));
    const repo = at(i).repo;
    if ((seen.get(repo) ?? 0) >= 2) {
      assert.equal(next.action, "skip");
      log.push({ ...at(i), event: "skipped" });
      continue;
    }
    assert.equal(next.action, "validate");
    seen.set(repo, (seen.get(repo) ?? 0) + 1);
    log.push(...both(i, "in"));
  }
  assert.ok(log.some((r) => r.event === "skipped"));
  assert.equal(replay(frame, log).accepted.length, 7);
});

test("either reader's out keeps a task out of the accepted set, and a response that marks nothing leaves the author's accept standing", () => {
  const log = [start(2), ...both(0, "in", "out"), ...both(1, "out", "in"), ...both(2, "in")];
  assert.deepEqual(replay(frame, log).accepted, [order[2]]);
  assert.equal(nextAction(replay(frame, log)).position, 4);
  // A non-marking response leaves the author's accept standing.
  log.push(...both(3, "in", "none"));
  assert.deepEqual(replay(frame, log).accepted, [order[2], order[3]]);
  assert.deepEqual(nextAction(replay(frame, log)), {
    action: "done",
    accepted: 2,
    n: 2,
    unmet: false,
  });
});

test("an exhausted permutation ends the walk with N unmet", () => {
  const log = [
    start(20),
    ...order.map((_, i) => ({ ...at(i), event: "excluded", reason: "did not fail before" })),
  ];
  assert.deepEqual(nextAction(replay(frame, log)), {
    action: "done",
    accepted: 0,
    n: 20,
    unmet: true,
  });
});

test("a reader's comment is in, or out with a listed code and a quote", () => {
  assert.deepEqual(parseDecision("in"), { decision: "in" });
  assert.deepEqual(parseDecision(" IN \n"), { decision: "in" });
  assert.deepEqual(parseDecision('out ambiguous "either return None or raise"'), {
    decision: "out",
    reason: "ambiguous",
    quote: '"either return None or raise"',
  });
  assert.deepEqual(parseDecision("out network-or-time\n> calls example.com"), {
    decision: "out",
    reason: "network-or-time",
    quote: "> calls example.com",
  });
  assert.equal(parseDecision("out ambiguous"), null);
  assert.equal(parseDecision("out bad-code because"), null);
  assert.equal(parseDecision("in, looks fine"), null);
  assert.equal(parseDecision("looks fine"), null);
});

test("audit text is fenced so nothing in it renders or links", () => {
  assert.equal(fenced("a ``` b"), "````\na ``` b\n````");
  assert.equal(fenced("@someone #12"), "```\n@someone #12\n```");
});

test("the seed's round is the quicknet round produced at T, or the last one before it", async () => {
  const { roundAt, roundTime, roundMessage } = await import("../scripts/seed.mjs");
  assert.equal(roundAt("2023-08-23T15:09:27Z"), 1);
  assert.equal(roundAt("2023-08-23T15:09:29Z"), 1);
  assert.equal(roundAt("2023-08-23T15:09:30Z"), 2);
  assert.equal(
    roundTime(roundAt("2026-11-01T00:00:00Z")) <= Date.parse("2026-11-01T00:00:00Z") / 1000,
    true,
  );
  assert.throws(() => roundAt("2026-11-01 00:00"));
  assert.equal(
    roundMessage(1).toString("hex"),
    "cd2662154e6d76b2b2b92e70c0cac3ccf534f9b74eb5b89819ec509083d00a50",
  );
});

test("the second reader marks out only with out and exactly one listed code", () => {
  assert.deepEqual(parseModelDecision("in"), { decision: "in" });
  assert.deepEqual(parseModelDecision("`out ambiguous`"), { decision: "out", reason: "ambiguous" });
  assert.deepEqual(parseModelDecision("out network-or-time"), {
    decision: "out",
    reason: "network-or-time",
  });
  for (const text of [
    "out",
    "out unclear",
    "out ambiguous network-or-time",
    "I can't help with that.",
    "",
    null,
    "in, but ambiguous",
    "Out of scope, but the tests are ambiguous.",
    "out ambiguous because the issue is ambiguous",
    "out ambiguous\nin",
    "out `ambiguous",
  ]) {
    assert.deepEqual(parseModelDecision(text), { decision: "none" }, String(text));
  }
});

test("a dollar sign pattern in the issue or the test patch reaches the second reader as written", () => {
  const prompt = secondPrompt("{{REASONS}}\n{{TASK}}", {
    repo: "sample/a",
    problem_statement: "Run it with $& and $' and $$ and $` in the shell.",
    FAIL_TO_PASS: ["t1"],
    test_patch: "+echo $$",
  });
  assert.ok(prompt.includes("Run it with $& and $' and $$ and $` in the shell."));
  assert.ok(prompt.includes("+echo $$\nTASK>>>"));
  assert.equal(prompt.includes("{{TASK}}"), false);
});

test("the second reader's prompt holds the list and the packet but never the gold patch, and its vendor is not Anthropic", () => {
  const prompt = secondPrompt("{{REASONS}}\n{{TASK}}", {
    repo: "sample/a",
    problem_statement: "It breaks.",
    FAIL_TO_PASS: ["t1"],
    test_patch: "+t",
    patch: "+gold",
  });
  assert.match(prompt, /ambiguous: the issue is ambiguous/);
  assert.match(prompt, /It breaks\.[\s\S]*t1[\s\S]*\+t\nTASK>>>$/);
  assert.doesNotMatch(prompt, /gold|fixing change/);
  assert.throws(() =>
    secondReaderConfig(
      { SECOND_READER_URL: "https://api.anthropic.com/v1/messages", SECOND_READER_MODEL: "m" },
      "p",
    ),
  );
  assert.throws(() =>
    secondReaderConfig(
      { SECOND_READER_URL: "https://example.com/v1", SECOND_READER_MODEL: "claude-x" },
      "p",
    ),
  );
  assert.throws(() => secondReaderConfig({}, "p"));
  assert.equal(
    secondReaderConfig(
      { SECOND_READER_URL: "https://example.com/v1", SECOND_READER_MODEL: "m" },
      "p",
    ).prompt_sha256.length,
    64,
  );
});

test("the author's packet is the second reader's: the issue and the tests, never the gold patch", () => {
  const body = auditBody(
    {
      repo: "sample/a",
      problem_statement: "It breaks.",
      FAIL_TO_PASS: ["t1"],
      test_patch: "+t",
      patch: "+gold",
    },
    "https://example.com/i.json",
  );
  assert.match(body, /It breaks\./);
  assert.match(body, /t1/);
  assert.doesNotMatch(body, /gold/i);
});

// The walk refuses any frame whose bytes are not this hash, so a mistyped constant stops
// every step (it once dropped a digit).
test("the frozen frame's hash is the committed file's", () => {
  const bytes = readFileSync(new URL("../frame/candidates.json", import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), FRAME_SHA256);
});

test("record with no commenter records nothing and says so, instead of throwing", () => {
  const dir = mkdtempSync(join(tmpdir(), "walk-record-"));
  try {
    const opened = {
      event: "audit opened",
      reader: "author",
      task_id: "sample__a-0",
      position: 1,
      issue: 7,
    };
    writeFileSync(join(dir, "log.jsonl"), `${JSON.stringify(opened)}\n`);
    const run = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../scripts/walk.mjs", import.meta.url)),
        "record",
        "--dir",
        dir,
        "--issue",
        "7",
        "--author",
        "someone",
      ],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), { recorded: false, why: "not this audit's reader" });
    assert.equal(readFileSync(join(dir, "log.jsonl"), "utf8").trim().split("\n").length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the walk refuses a repository list that is not the one the frame was built from", () => {
  const dir = mkdtempSync(join(tmpdir(), "walk-repos-"));
  try {
    const text = `${JSON.stringify({ repos: [{ repo: "a/b", recipe: { install: "pip install ." } }] })}\n`;
    writeFileSync(join(dir, "repos.json"), text);
    const frameOf = (sha) => ({ repo_list_sha256: sha });
    const sha = createHash("sha256").update(text).digest("hex");
    assert.equal(loadRepos(join(dir, "repos.json"), frameOf(sha)).repos[0].repo, "a/b");
    // One recipe edited: the same shape, other bytes.
    writeFileSync(join(dir, "repos.json"), text.replace("pip install .", "pip install -e ."));
    assert.throws(
      () => loadRepos(join(dir, "repos.json"), frameOf(sha)),
      /not the repository list/,
    );
    // The committed frame and list agree.
    const frame = JSON.parse(readFileSync(new URL("../frame/candidates.json", import.meta.url)));
    assert.equal(
      loadRepos(fileURLToPath(new URL("../frame/repos.json", import.meta.url)), frame).dataset,
      frame.dataset,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a step runs only at the code commit the start record pinned", () => {
  const pinned = "a".repeat(40);
  assertPinned({ code_commit: pinned }, pinned);
  assert.throws(() => assertPinned({ code_commit: pinned }, "b".repeat(40)), /not b{40}/);
  assert.throws(() => assertPinned({ code_commit: pinned }, undefined), /not undefined/);
  assert.throws(() => assertPinned({}, pinned), /pins no code commit/);
  assert.throws(() => assertPinned(undefined, pinned), /pins no code commit/);
});

test("start refuses to begin without the code commit to pin", () => {
  const dir = mkdtempSync(join(tmpdir(), "walk-start-"));
  try {
    writeFileSync(
      join(dir, "beacon.json"),
      JSON.stringify({ randomness: "c".repeat(64), t: "2026-12-01T00:00:00Z", round: 1 }),
    );
    const run = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../scripts/walk.mjs", import.meta.url)),
        "start",
        "--dir",
        join(dir, "walk"),
        "--beacon",
        join(dir, "beacon.json"),
        "--registration",
        "d".repeat(64),
      ],
      { encoding: "utf8" },
    );
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /--code-commit/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
