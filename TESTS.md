# Tests

Register of all tests, sorted by the [FEATURES.md](FEATURES.md) number each test covers. `npm test` runs everything, locally and in the pipeline, and no test reaches a Gitea outside its own test stack. The guard `tests/docs-contract.sh` fails when a feature has no test entry here or a test carries a skip marker.

## Regression run

`npm test` runs `tests/regression.mjs`, which starts the groups below in this order, each as its own npm script; a failed group does not stop the groups after it. No group requires the success of another, because each builds what it uses itself; a second build of the same image within a run finds every layer in the cache.

| Position | ID | Script | Prerequisites | Fixture |
| --- | --- | --- | --- | --- |
| 1 | `docs` | `npm run test:docs` | none | the files of the repository |
| 2 | `compose` | `npm run test:compose` | none | `docker compose config` of `docker-compose.yml` with an empty env file |
| 3 | `unit` | `npm run test:unit` | none | temporary files and local HTTP servers on free ports, removed by each test; two test files at a time |
| 4 | `lock` | `npm run test:lock` | none | a temporary directory with a `package.json` of stand-in groups for the runner, and a fake `docker` first in `PATH` for `tests/e2e.sh`; no stack is started |
| 5 | `audit` | `npm run test:audit` | none | `package-lock.json`; every finding of `npm audit`, also a low one, fails the group |
| 6 | `image` | `npm run test:image` | none | a private build named `mwaeckerlin/mcp-gitea:check-<checkout hash>`, containers without a network; the tag is removed after checking |
| 7 | `e2e` | `npm run test:e2e` | none | a fresh stack of `test/docker-compose.yml` under the project `mcp-gitea-e2e-<hash of the checkout path>`, removed with its volumes before and after |

The runner takes an exclusive `flock` on the open file `build/regression.json.lock` and passes it to each direct npm child as descriptor 3. A second run is refused while the runner or that npm process holds the file open, including while the runner is paused or after it was killed. The kernel releases the lock when these descriptors close; neither file age nor a stored process ID decides admission.

The journal `build/regression.json` (or the file `REGRESSION_JOURNAL` names) records the running group before it starts and its result, with the identity of the files it ran on, as soon as it ends. After a crash or an interruption, `npm test` resumes with the interrupted group and keeps every group that passed. A run first takes the groups that never passed or failed last, then the catch-up: the groups that passed on other files than the current ones. A group that passed on the current files does not run again, and `APPROVED` stands once every group has passed on the current files.

- `npm run test:list` lists the groups with position, ID and prerequisites.
- `npm test -- --from <ID or position> --to <ID or position>` runs an inclusive range, such as `npm test -- --from unit --to image`; its results count for the approval as those of a complete run do.
- A single group runs alone with its script, such as `npm run test:e2e`.
- `npm run test:e2e` runs `tests/e2e.sh` in four steps that also run alone: `test:e2e:start` builds the images, starts Gitea and runs its setup, `test:e2e:servers` starts the three servers from the image `MCP_GITEA_IMAGE` names (default `mcp-gitea-e2e-server:<project>`, the image `start` built) without building, `test:e2e:client` runs the test client, and `test:e2e:stop` removes the stack; servers and client run again against the same Gitea for another tag of the image. The project name and the server image carry the hash of the checkout path, every container carries it as the label `mcp-gitea.e2e-owner` and the run of the machine queue as `claude.machine-run`, one command of a checkout runs at a time under the `flock` of `build/e2e.lock`, and a stack is changed or removed only after its containers were listed and all carry the owner of this checkout; a listing that fails keeps the stack.
- `npm run test:image:contract -- <image>` runs the image contract against an image that is already built.

The double check of a feature or a fix switches one line of it off: its tests then fail, with exactly the names listed for it, they pass with the line on, fail again with it off, and pass again on the final files. With every line on, the code is the same for every feature, so one run of each group with everything on judges all of them, and the run on the final files is the second run with each feature on. The image with one feature off is built once and serves both runs with that feature off; Gitea starts once for all of them.

## Gitea integration

`npm run test:e2e` starts `gitea/gitea:latest-rootless` with the `ROOT_URL` `http://gitea:3000/gitea/`, creates the user `agents` and an access token with the scopes of the deployment, `write:repository`, `write:issue`, `read:organization` and `read:user`, in it with the Gitea command line, creates the user `owner` with the private repository `owner/private-e2e` through the Gitea API and adds `agents` to it as a collaborator with write permission, creates a token of `owner` that the test client alone gets, prints the HTTP status Gitea answers to that token in the query, and starts three servers built from this repository with `GITEA_URL` `http://gitea:3000`: one reads the token through `GITEA_TOKEN_FILE` from `/run/secrets/gitea_agents_token`, a file that ends with the line break the Gitea command prints; one runs without a token; one runs without a token and with `MCP_AUTH_TOKEN`. `test/e2e.mjs` runs in a separate container, which carries the `package.json` of the same build. Both networks are internal, so no container reaches the internet; the stack is removed with its volumes before the start and at the end.

- **F1** `test/e2e.mjs` › the test client reaches the servers over its own network, which has no route to Gitea, and holds no token of the servers' user and no `GITEA_TOKEN*` variable (test client → no token of the servers' user and no GITEA_TOKEN* variable); the one token it holds is the one of `owner`, for the refusal of F4.
- **F2** `test/e2e.mjs` › tools/list offers every family tool; operation of another family → refused.
- **F4** `test/e2e.mjs` › path value «..» → refused before it reaches /api/v1/admin/hooks, parameter sudo → refused, parameter access_token with the token of another user → refused, parameter token with the token of another user → refused — the test client holds a real token of the user `owner`, which gitea-setup creates, and the answer does not carry it.
- **F5** `test/e2e.mjs` › error message → Gitea's 403 names the missing scope required=[write:user].
- **F3** `test/e2e.mjs` › token file → the listing offers writing operations.
- **F7** `test/e2e.mjs` › no token → /healthz reports degraded, no token → the listing offers reading operations only, no token → userGetCurrent gets Gitea's 401, no token → the private repository stays hidden behind Gitea's 404, no token → a writing call gets Gitea's 401.
- **F9** `test/e2e.mjs` › token file → /healthz reports ready, token file → userGetCurrent reaches Gitea with the token, token file → repoGet reads the private repository, token file → issueCreateIssue writes an issue into the private repository, token file → repoCreate of a repository of its own gets Gitea's 403 — the scopes of the deployment hold no `write:user`, which Gitea demands for a repository of the token's own user.
- **F8** `test/e2e.mjs` › sub path → Gitea links with /gitea, mcp-gitea calls it without — Gitea with a sub path in its `ROOT_URL` answers the API at its own root, so `GITEA_URL` names the address without the sub path.
- **F10** `test/docker-compose.yml` › every server of the stack runs the image built from `Dockerfile`.
- **F16** `test/e2e.mjs` › MCP_AUTH_TOKEN → /healthz stays open, MCP_AUTH_TOKEN → no token gets 401, MCP_AUTH_TOKEN → a wrong token gets 401, MCP_AUTH_TOKEN → a token cut short gets 401, MCP_AUTH_TOKEN → the token in the query gets 200, MCP_AUTH_TOKEN → the token in the header lets tools/list answer.
- **F17** `test/e2e.mjs` › initialize → the server reports mcp-gitea with the version of `package.json`.

## Unit

`npm run test:unit` runs `src/*.test.ts` with the Node.js test runner.

- **F2** `src/tool-families.test.ts`, `src/gitea-operations.test.ts`, `src/tools.test.ts` — every operation belongs to exactly one family, the operation list is consistent, every family tool is defined and maps its operations.
- **F2** `src/server.test.ts` › each REST family tool can execute at least one mapped operation, REST tool rejects operation from another family, REST tool rejects missing operationId, REST tool rejects unknown operationId, unknown tool returns McpError, partially-matching tool name returns McpError.
- **F3** `src/server.test.ts` › gitea_rest_list_operations: returns bounded pages with correct structure, lists all operations when no family filter, offset beyond total returns empty operations.
- **F3** `src/commands.test.ts`, `src/validation.test.ts` › validateHttpToolArguments, validateOperationListArguments — defaults, family filter, clamped limit and offset, rejected values.
- **F4** `src/validation.test.ts` › validateRestCallArguments — clamped and nested page sizes, the default `limit`, rejected arguments.
- **F4** `src/request-safety.test.ts` › path values, sudo: the real client against a server on the loopback interface; owner «..» with repo «admin», «.», an empty value, `%2e%2E`, `%2E.`, a value with a `..` segment, `..%2fadmin`, `..\admin` and `..%5cadmin` are refused and no request goes out; a file path with a slash reaches Gitea as one encoded segment; `%252e%252e` reaches Gitea encoded once more, as `%25252e%25252e`; `sudo`, `token` and `access_token` in several spellings are refused before any request; the path value `{token}` of `userDeleteAccessToken` reaches Gitea in the path; `repoGetRawFile` names no parameter `token`; an ordinary call reaches Gitea unchanged.
- **F5** `src/gitea-api-client.test.ts` › normalizeGiteaError, redactSecrets — 401, 403, 404 and other statuses, the token redacted; a 401 or 403 carries Gitea's message, such as `required=[write:user]` from the body Gitea answers to `POST /api/v1/user/repos` without that scope, with a token in it redacted, and names the status alone when Gitea sends no message; the configured token is replaced literally, also where no word «token» stands before it, and in its URL-encoded form.
- **F5** `src/server.test.ts` › REST tool propagates McpError from API client.
- **F6** `src/disabled-tools.test.ts` › parseDisabledTools, loadDisabledToolsFromEnv, isToolDisabled — parsing, exact matching.
- **F6** `src/server.test.ts` › disabled tool returns McpError, disabled family tool returns McpError.
- **F7** `src/server.test.ts` › without token, listOperationMappings filters to only GET/HEAD operations.
- **F7** `src/commands.test.ts`, `src/validation.test.ts` › accepts missing or blank GITEA_TOKEN.
- **F8** `src/commands.test.ts`, `src/validation.test.ts` › reads the port, defaults host and port, throws when GITEA_URL is missing or empty, rejects a non-numeric, zero or too large port; a GITEA_URL that does not parse, or carries credentials, a query or a fragment, or another scheme, is refused with a message that holds no part of the value, also not its user information or query data; an address with a sub path is taken.
- **F9** `src/token-file.test.ts` › loadToken, loadServerConfigFromEnv — the token from the file, the line breaks at its end and the spaces around it removed, `GITEA_TOKEN` alone read and trimmed, an empty `GITEA_TOKEN_FILE` off; both variables set, a missing file, a directory, an unreadable file, an empty file, and a line break or another control character inside the token, in the file or in `GITEA_TOKEN`, each refused with the variable in the message, for a file also the path, and without the token.
- **F16** `src/auth.test.ts` › loadServerConfigFromEnv: loads MCP_AUTH_TOKEN and trims it, takes it from the file MCP_AUTH_TOKEN_FILE names, refuses both together, a missing or blank MCP_AUTH_TOKEN is off; bearerToken: the scheme Bearer in any case, no token for another scheme or no header; sameToken: accepts the configured token, rejects a different, shorter, longer or missing one.
- **F17** `src/auth.test.ts` › SERVER_VERSION: the version of package.json.

## Compose contract

- **F14** `tests/compose-contract.sh` › docker-compose_ports_bind_address, readme_example_ports_bind_address, selftest_fixed_address_detected — every port published in `docker-compose.yml` and in the YAML examples of the README starts with `${BIND_ADDRESS:+${BIND_ADDRESS:-}:}`, and an entry without it or with a fixed default address is detected.
- **F14** `tests/compose-contract.sh` › docker-compose_rendered_every_address, docker-compose_renders_without_warning, docker-compose_rendered_bind_address — `docker compose config` renders without a warning, every port without a host address when `BIND_ADDRESS` is unset or empty, and with exactly the address that `BIND_ADDRESS` names when it is set.

## Image contract

`npm run test:image` uses `tests/with-image.sh` to build the checkout's Dockerfile under `mwaeckerlin/mcp-gitea:check-<checkout hash>`, run `tests/image-contract.sh` on that tag and remove it. The wrapper holds `build/image-check.lock` throughout. A failed build runs no check; failed removal fails a successful check and preserves an earlier failure's exit status. Every container runs without a network. `npm run build` retains its publication tag.

- **F8** `tests/image-contract.sh` › gitea_url_missing — the image refuses to start without `GITEA_URL` (gitea_url_missing), with an address that does not parse and carries user information and query data (gitea_url_malformed_with_userinfo), and with one that parses and carries credentials and a query (gitea_url_with_credentials); neither message prints any part of the user information or the query.
- **F9** `tests/image-contract.sh` › token_and_token_file, token_file_missing, token_file_empty, token_file_directory, token_file_line_break — the image refuses to start, within 30s and with a status other than 0, when `GITEA_TOKEN` and `GITEA_TOKEN_FILE` are both set, when the file does not exist, when it is empty, when it is a directory and when the token in it holds a line break, a file that `docker cp` copies into the container before the start; each message names the variable and the path, and none prints any part of the token. A server that starts instead fails its check after 30s with «the server started instead of refusing: still running after 30s», and its container is removed.
- **F16** `tests/image-contract.sh` › mcp_auth_token_and_token_file, mcp_auth_token_file_missing, mcp_auth_token_file_empty — the image refuses to start when `MCP_AUTH_TOKEN` and `MCP_AUTH_TOKEN_FILE` are both set, when the file does not exist and when it is empty, with a message that names the variable and the path and never the token.
- **F11** `tests/image-contract.sh` › skill_shipped — `/app/skills/mcp-gitea/SKILL.md` in the image equals `SKILL.md`.
- **F12** `tests/image-contract.sh` › no sh, no bash, no busybox, no perl — the image is headless.
- **F13** `tests/image-contract.sh` › healthy_without_token — the image started without a token and without a network turns healthy from its own `HEALTHCHECK`.
- **F13** `tests/image-contract.sh` › healthy_on_another_port, healthy_on_an_ipv6_host, healthy_with_a_padded_port_and_host, healthy_with_a_blank_port_and_host: with `MCP_GITEA_PORT=4100`, with `MCP_GITEA_HOST=::1` and port 4200, with ` ::1 ` and ` 4300 `, and with both blank, the `HEALTHCHECK` asks where the server listens and the container turns healthy.
- **F13** `src/health.test.ts` › healthUrl: the defaults, a padded or blank port and host, an IPv6, wildcard or named host give the address the server listens on, its loopback address for a wildcard; a port the server refuses is refused.
- **F13** `test/docker-compose.yml` — the test client waits for the HEALTHCHECK of the image; the compose file sets none of its own for the servers.

## Test runner

`npm run test:lock` checks the regression runner and the Docker test helpers themselves; they belong to no feature. The Docker helpers are exercised with a fake command that records calls and starts no stack.

- `tests/e2e-ownership.sh` › contract_create_conflict_fails_the_case_and_removes_nothing, contract_create_without_an_id_fails_the_case_and_removes_nothing, contract_run_conflict_fails_the_case_and_removes_nothing, contract_refusal_uses_and_removes_its_container_by_id and contract_health_case_inspects_and_removes_its_container_by_id — actual image-contract functions use only IDs returned by successful creation and preserve existing conflicting containers.
- `tests/e2e-ownership.sh` › contract_failed_removal_fails_beside_a_passed_refusal, contract_failed_removal_keeps_a_red_case_red and contract_failed_removal_fails_beside_a_passed_health_case — owned-container cleanup failures remain visible in contract results.
- `tests/e2e-ownership.sh` › contract_interpreter_absent_on_status_127, contract_status_126_shows_no_absence, contract_status_125_shows_no_absence and contract_interpreter_that_runs_fails — a Docker failure or an executable that cannot be invoked does not establish interpreter absence.
- `tests/e2e-ownership.sh` › failed_down_ends_…_without_a_start, failed_final_cleanup_turns_a_green_run_red and red_run_keeps_its_status_after_a_failed_final_cleanup — failed cleanup prevents startup or fails a successful run; an earlier client failure retains its exit status.
- `tests/e2e-ownership.sh` › image_check_runs_against_a_private_build_that_is_removed_afterwards, failed_image_build_runs_no_check, failed_image_removal_turns_a_passed_check_red, failed_check_keeps_its_status_after_a_failed_image_removal and image_check_builds_nothing_while_the_lock_is_held — the actual image wrapper passes its private build to the check, preserves failure status and holds its lock through build, check and removal.

- `tests/regression-lock.mjs` › one_of_five_simultaneous_invocations_runs, paused_holder_keeps_its_lock, paused_holder_finishes_after_it_continues, lock_free_after_a_normal_end, lock_stays_while_a_descendant_of_a_killed_run_runs, lock_free_after_the_descendant_of_a_killed_run_ended, leftover_lock_file_does_not_hold_the_lock: the real `tests/regression.mjs` with stand-in groups; of five runs started at once one runs and four are refused, a run stopped with `SIGSTOP` keeps the lock and finishes after `SIGCONT`, the lock is free after a normal end, a run killed while its test process works keeps the lock until that process has ended, and the lock file that stays holds no lock.
- `tests/e2e-ownership.sh` › failed_listing_keeps_the_stack_on_stop, …_on_start, …_on_run, container_of_another_owner_keeps_the_stack_on_stop, …_on_servers, own_containers_are_removed, stack_and_image_carry_the_checkout, and the missing-label and held-lock cases: the real runner uses a fake Docker command that records calls and starts no stack. A failed listing, foreign owner or missing owner label preserves the stack, including a mixed listing. An owned stack is removed under this checkout's project and image names; a held checkout lock prevents mutations.

## Workflow contract

- **F15** `tests/workflow-contract.sh` of `mwaeckerlin/scratch` — the reusable workflow selects exactly the images a repository publishes; this repository calls it from `.github/workflows/docker.yml`.
