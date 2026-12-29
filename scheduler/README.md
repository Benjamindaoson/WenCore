# Local scheduler
Accept tasks via a persistent SQLite queue. Drain at startup and on filesystem events.
Keep isolated worktrees and require SHA-specific approval for a clean fast-forward.
Test restart, feedback, wrong SHA rejection and integration in a disposable repo.

## Project kill switch

A repo-root `.no-codex` marker disables every Codex path (add/send/dispatch and
batch reviews) for this repository only. Other projects without the marker are
unaffected. Remove the marker only with explicit owner authorization.

## Windows usage

Run Node 24 from the trusted main checkout. The service has no network listener.
Run `node scheduler/queue.mjs serve` once per login. Restart the same command after
a crash. Jobs live in .git/wencore/queue.sqlite and job-N worktrees. No boot task
is installed. The sole writer of main during approval should be this service.

Use `node scheduler/queue.mjs` with the following arguments.

- `add check "regression"` runs committed bench/*.test.mjs in a new worktree.
  Tests run with your privileges. Review code before enqueueing. Ensure all
  dependencies are available. Generated or untracked files can block integration.
- `add codex "task"`, `add deepseek "task"` or `add workbuddy "task"` prepares a
  branch. `list` returns JSON with path and state. A ready worktree is not evidence
  of a model call. External clients may work there directly.
- `send ID` for workbuddy dispatches to the official WorkBuddy CLI (Qwen 4 Max,
  read-only Read/Glob/Grep tools) through clients/dispatch.mjs; `reply ID` stores
  the real answer and session receipt. Codex paths stay disabled by `.no-codex`.
- For DeepSeek only, `send ID` explicitly authorizes sending the queued task and
  access to the worktree via clients/dispatch.mjs. `reply ID` shows the response.
  `send ID "follow-up"` reuses its session. Do not enter secrets or private text.
  Messages persist in local SQLite. Interrupted requests are blocked to avoid
  duplicate charges. Check the provider history before creating a replacement.
- After committing, `submit ID SHA` requires a full commit hash. Review diff,
  dependencies, scripts and content before `approve ID SHA`. Alternatively use
  `feedback ID "change request"` to return to ready. Approval runs the bench and
  merges only by fast-forward on clean main at the original base. A blocked job
  retains its checkout. Inspect detail and create a new task for a revised base.
- `node --test scheduler/queue.test.mjs` uses a throwaway repository and a local
  echo adapter. It never contacts providers. No provider success is inferred.

## Codex CLI

Use add codex "review question", then send ID once ready. Inspect reply ID. Use send ID "feedback" to resume the same read-only thread. Requires a ChatGPT login. Requests run explicitly, with no automatic retry after uncertain completion. The daemon is event-driven and remains idle without authorized jobs. WorkBuddy tasks only prepare a worktree.

## Bounded Codex reviews

Start the existing daemon first. From the repository root run
`node scheduler/batch.mjs enqueue 2 reviews.json`. This explicitly authorizes
all prompts in a local UTF-8 JSON array of 1–32 distinct, nonempty strings of
at most 4096 characters. Only pass trusted review prompts with no private data.
The controller pins the current Git HEAD for all reviews, so commit the files
under review first. Use a width of 1–4. The controller counts all authorized
and sending queue jobs against the limit when releasing work. Other manual
send commands are independent, so avoid simultaneous manual sends if you
need a strict overall cap.

The foreground controller watches SQLite file changes without scheduled
polling. It creates isolated jobs through the daemon and uses the existing
Codex read-only adapter. Only one batch can be active. The controller exits
with 0 on success or 2 if any request was blocked. Inspect each answer with
`node scheduler/queue.mjs reply ID`. No answers are executed or merged.
Do not submit or alter batch jobs until the report is printed.

After interruption start the daemon if needed and run
`node scheduler/batch.mjs resume`. Previously sent jobs cannot be reissued
by the controller. The daemon marks ambiguous in-flight calls blocked on
restart. There is no automatic provider retry. If the daemon stops, the
controller waits without polling until the daemon runs again.

`node --test scheduler/batch.test.mjs` runs a local adapter fixture only.
