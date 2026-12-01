- 2026-12-01 **1.0.4**
    - `cross-spawn` 7.1.2 replaces 7.0.6, which carries the critical advisory GHSA-ghv9-86vm-4v8m (command injection on Windows when spawning batch files); `npm audit` reports no vulnerability.

- 2026-12-01 **1.0.3**
    - Image contracts use only container IDs returned by their own successful creation and fail when cleanup fails. Docker errors and nonexecutable programs no longer count as interpreter absence.
    - Image contracts build and check a private checkout tag under a lock, then remove it. Cleanup failures fail a successful check and preserve an earlier failure's status.

- 2026-12-01 **1.0.2**
    - E2E cleanup preserves containers without an owner label, including an unlabelled container listed after this checkout's containers.
    - A failed E2E cleanup stops startup or fails an otherwise successful run. An earlier test failure keeps its exit status.
    - The guide separates agent usage, administration and development and documents the required authentication header, token-file handling and local health status.
    - Runner comments describe the lock shared by the runner and its direct npm child. A new push cancels the earlier pipeline for the same branch.

- 2026-12-01 **1.0.1**
    - `GITEA_TOKEN_FILE` reads the Gitea token from a file, such as a Docker secret, so the token no longer has to be part of the environment of the container; a missing, unreadable or empty file, a line break or another control character inside the token, or a token in both `GITEA_TOKEN` and `GITEA_TOKEN_FILE` prevents the server from starting, with a message that names what to correct and never the token
    - A tool call can no longer leave the path of its operation: a path value with a `.` or `..` segment, which turned `/repos/../admin/hooks` into the system webhooks, is refused, and so are the parameter `sudo`, with which an administrator's token would act as another user, and the parameters `token` and `access_token`, with which a call would carry another user's token in its query
    - An error message replaces the configured token wherever it stands, also in its URL-encoded form
    - A `GITEA_URL` that does not parse, is no http or https address, or carries credentials, a query or a fragment prevents the server from starting with a message that never repeats the address, where the first call quoted it, credentials included, to the agent
    - `MCP_AUTH_TOKEN` protects the MCP endpoint with a shared token in the `Authorization: Bearer` header or the `token` query parameter, from the environment or from a Docker secret that `MCP_AUTH_TOKEN_FILE` names, which the sample stack passes on; `/healthz` stays open
    - The server reports the version of its `package.json` to the MCP clients instead of a fixed `1.0.0`
    - Every `.env` file stays out of the build context of the image
    - The dependencies carry the fixes for the findings of `npm audit` that were at least two weeks old, among them `@modelcontextprotocol/sdk` 1.32.1, `tsx` 4.23.15, `body-parser` 2.4.0, `hono` 4.13.18 and `@hono/node-server` 2.1.8; `npm test` runs `npm audit`
    - The health check of the image asks the host and port the server listens on, also another port or an IPv6 address, where it asked port 4000 of the IPv4 loopback address
    - A second test run of a checkout is refused while the runner or its direct npm child is still running, including after the runner was paused or stopped. Each end-to-end stack has its checkout's project name and server image and is removed only when all its containers carry that checkout's owner label
    - `npm test` runs every test group although an earlier one failed, resumes an interrupted run, runs a range with `--from` and `--to`, runs again only the groups that have not passed on the current files, and builds the server image of the end-to-end stack once
    - The tests, the architecture document and its diagrams stay out of the build context of the image
    - A 401 or 403 from Gitea carries Gitea's own message after the status, so the error names the cause, such as `required=[write:user]` for a scope the token lacks
    - The server ships as the Docker image `mwaeckerlin/mcp-gitea`, without a shell, with the agent instructions and a health check, published for amd64 and arm64
    - `npm run build` builds the image; `npm run build:ts` compiles TypeScript
    - The tests run against a real Gitea in a test stack without internet access, with a token that carries the scopes of the deployment and writes into a private repository of another user as a collaborator

- 2026-04-28 **1.0.0**
    - MCP server for Gitea that keeps the Gitea token on the server: the Gitea REST operations in seven tool families, discovery of the operations, validated arguments with bounded pages, safe error messages, tools switched off with `DISABLE_TOOLS`, and a degraded mode without a token that offers the reading operations only
