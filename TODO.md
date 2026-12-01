# Open Tasks

One line per task, newest on top: date, status, who asked. An entry is removed when the task is implemented, entered in [FEATURES.md](FEATURES.md), tested green and entered in [TESTS.md](TESTS.md).

## Maintainer orders

- 2026-11-30 · implemented; docs, compose, unit, lock and audit green 2026-12-01, image and e2e queued; the pipeline of the commit runs the full regression · Marc (`/commit` of 2026-11-30) through the session mwaeckerlin: the findings of development/coder's review of 1.0.1 and of its re-review resolved, `GITEA_URL` checked at start, the health check on the configured address, the lock of the test runner and the end-to-end stacks per checkout, the fixed versions of `body-parser`, `hono` and `@hono/node-server` in `package-lock.json`, the first tag `v1.0.1`
- 2026-11-04 · double check green 2026-11-04 · Marc through the session mwaeckerlin: `npm test` as a regression run that keeps going after a failure, resumes and runs a range (`--from`, `--to`); the server image of the end-to-end stack built once, Gitea started once per end-to-end run, unit tests with two workers
- 2026-11-03 · double check green 2026-11-04 · development/coder (review of 1.0.1): path values with a `.` or `..` segment and `sudo` refused (F4); a line break or control character inside the token prevents the server from starting (F9); the configured token redacted literally (F5); `MCP_AUTH_TOKEN` (F16); the version of `package.json` reported to the clients (F17); tests and `.env` files out of the image
- 2026-11-03 · tested green 2026-11-03 · the session mwaeckerlin: a 401 or 403 from Gitea carries Gitea's message, which names the missing scope (F5); the end-to-end token carries the scopes of the deployment and writes into a repository where its user is a collaborator (F9)
- 2026-11-02 · tested green 2026-11-03 · Marc through development/coder: the Gitea token from a file, `GITEA_TOKEN_FILE`, beside `GITEA_TOKEN` (F9), with the image `mwaeckerlin/mcp-gitea` that a Docker secret needs (F10 to F15)
