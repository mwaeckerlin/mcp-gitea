# MCP Gitea

Read and update Gitea repositories from a sandbox while its access token stays on the server.

MCP Gitea gives agents tools for repositories, issues, pull requests, users and organizations. Discover the available operations, pass their arguments to the matching family and receive the API result. The administrator keeps the token outside the sandbox, chooses the Gitea instance and controls which tools are exposed.

[Usage](#usage) · [Administration](#administration) · [Development](#development) · [Architecture](ARCHITECTURE.md) · [Features](FEATURES.md) · [Tests](TESTS.md)

## Usage

### Connection

| Variable | Required | Description |
|---|---|---|
| `MCP_GITEA_URL` | yes | URL where the sandbox MCP client reaches this server (e.g., `http://mcp-gitea:4000`) |
| `MCP_AUTH_TOKEN` | no | Shared MCP token, required when authentication is configured on the server |

`MCP_GITEA_URL` and, where required, `MCP_AUTH_TOKEN` must be available in the sandbox user's environment. Send the shared MCP token in `Authorization: Bearer <token>` when the server requires it. MCP HTTP requests need an `Accept` header that allows both `application/json` and `text/event-stream`.

[SKILL.md](SKILL.md) provides agent instructions and local OpenClaw installation steps. The image carries the same file at `/app/skills/mcp-gitea/SKILL.md`.

### Tools

#### Discovery

- `gitea_rest_list_operations`: lists allowlisted Gitea API operation IDs and their mapped family.

#### REST tool families

Gitea REST operations are mapped into one of these families:

- `gitea_issues_rest`
- `gitea_pull_requests_rest`
- `gitea_repositories_rest`
- `gitea_users_rest`
- `gitea_organizations_rest`
- `gitea_notifications_rest`
- `gitea_rest_misc`

Each REST family tool takes:

- `operationId` (required, must belong to that family)
- `parameters` (validated object; pagination bounded)

### Arguments

#### `gitea_rest_list_operations`

```json
{ "family": "gitea_issues_rest", "limit": 50, "offset": 0 }
```

#### Any `*_rest` family tool

```json
{
  "operationId": "issueListIssues",
  "parameters": {
    "owner": "myorg",
    "repo": "myrepo",
    "state": "open",
    "limit": 30
  }
}
```

### Readiness

Call `GET /healthz`.

- `ready` means that the server has a Gitea token configured. The API call itself checks whether Gitea accepts it.
- `degraded` means that no Gitea token is configured. Discovery lists GET/HEAD operations; Gitea decides which unauthenticated requests it accepts.

### Operation discovery

Call tool `gitea_rest_list_operations` with:

```json
{
  "family": "gitea_issues_rest",
  "limit": 50,
  "offset": 0
}
```

Each operation item includes `operationId`, `method`, `path`, and `parameterNames`.

### Issue operations

To list issues in `myorg/myrepo`, call tool `gitea_issues_rest`:

```json
{
  "operationId": "issueListIssues",
  "parameters": {
    "owner": "myorg",
    "repo": "myrepo",
    "state": "open",
    "limit": 30
  }
}
```

To create an issue:

```json
{
  "operationId": "issueCreateIssue",
  "parameters": {
    "owner": "myorg",
    "repo": "myrepo",
    "title": "Example issue via MCP",
    "body": "Created through mcp-gitea."
  }
}
```

### Recipes

#### Account

Tool: `gitea_users_rest`

```json
{
  "operationId": "userGetCurrent",
  "parameters": {}
}
```

#### Pull request

Tool: `gitea_pull_requests_rest`

```json
{
  "operationId": "repoCreatePullRequest",
  "parameters": {
    "owner": "myorg",
    "repo": "myrepo",
    "title": "My PR via MCP",
    "head": "feature-branch",
    "base": "main",
    "body": "Created through mcp-gitea"
  }
}
```

#### Repository search

Tool: `gitea_repositories_rest`

```json
{
  "operationId": "repoSearch",
  "parameters": {
    "q": "mcp",
    "limit": 20
  }
}
```

#### Organization members

Tool: `gitea_organizations_rest`

```json
{
  "operationId": "orgListMembers",
  "parameters": {
    "org": "myorg",
    "limit": 30
  }
}
```

### Tool selection

| Goal | Tool |
|---|---|
| Discover valid operation IDs | `gitea_rest_list_operations` |
| Issues, comments, labels, milestones | `gitea_issues_rest` |
| Pull requests, reviews, merges | `gitea_pull_requests_rest` |
| Repositories, branches, tags, releases, files | `gitea_repositories_rest` |
| Users, followers, SSH keys, tokens | `gitea_users_rest` |
| Organizations, teams, memberships | `gitea_organizations_rest` |
| Notifications | `gitea_notifications_rest` |
| Remaining endpoints | `gitea_rest_misc` |

## Administration

### Access model

The Gitea token stays on the server:

1. The sandboxed client calls this MCP server.
2. This MCP server (running outside the sandbox) uses the server-side token from `GITEA_TOKEN` or from the file `GITEA_TOKEN_FILE` names.
3. Calls are limited to validated MCP tools and validated arguments.

- no Gitea token in sandbox/client
- no arbitrary Gitea URL passthrough
- no freeform HTTP proxy tool
- schema-validated tool arguments
- bounded pagination (`limit`, `per_page`, `first`, `last`, `pageSize` are clamped to `1..100`)
- safe error shaping with token redaction

#### Dependency audit

`npm run test:audit` fails on every finding of `npm audit`. A fixed version enters `package-lock.json` once it is two weeks old.

### Configuration

Keep `GITEA_TOKEN`, or the file that `GITEA_TOKEN_FILE` names, on the server. Use an ordinary user's token. An administrator's token grants access to instance-wide settings and can let calls act as other users.

The server refuses `sudo`, `token` and `access_token` arguments that could change the caller's identity. It also refuses path values with `.` or `..` segments.

Gitea accepts a token in a query string unless `[security] DISABLE_QUERY_AUTH_TOKEN=true` is configured on Gitea itself. For a Gitea container, set `GITEA__security__DISABLE_QUERY_AUTH_TOKEN=true` to disable query authentication for every API client; see [Gitea security configuration](https://docs.gitea.com/administration/config-cheat-sheet/#security-security).

#### Server configuration

| Variable | Required | Description |
|---|---|---|
| `GITEA_TOKEN` | no | Gitea API token (never passed to sandbox); if neither it nor `GITEA_TOKEN_FILE` is set, server starts in degraded mode |
| `GITEA_TOKEN_FILE` | no | Path of a file that holds the Gitea token, typically a Docker secret such as `/run/secrets/gitea_token` (default empty: off); the server removes the spaces and line breaks around the token; a missing, unreadable or empty file, or a line break or another control character inside the token, prevents the server from starting, with a message that names the variable and the path; `GITEA_TOKEN` and `GITEA_TOKEN_FILE` together prevent the server from starting |
| `GITEA_URL` | **yes** | Gitea instance base URL (e.g., `https://gitea.example.com`); an address that is not http or https, does not parse, or carries credentials, a query or a fragment prevents the server from starting, with a message that never repeats the value |
| `MCP_GITEA_HOST` | no | Bind host (default `0.0.0.0`) |
| `MCP_GITEA_PORT` | no | Bind port (default `4000`) |
| `DISABLE_TOOLS` | no | Comma-separated MCP tool names to disable |
| `MCP_AUTH_TOKEN` | no | Shared secret token for MCP endpoint authentication (default empty: off); if set, all MCP requests must supply this token via `Authorization: Bearer <token>` header or `?token=<token>` query parameter; `/healthz` is exempt |
| `MCP_AUTH_TOKEN_FILE` | no | Path of a file that holds `MCP_AUTH_TOKEN`, typically a Docker secret such as `/run/secrets/mcp_auth_token` (default empty: off); the same rules as `GITEA_TOKEN_FILE`; `MCP_AUTH_TOKEN` and `MCP_AUTH_TOKEN_FILE` together prevent the server from starting |

These are server-container variables. The sample Compose file forwards the Gitea URL and token variables from its environment. To customize the listen host, port or disabled tools, add the corresponding variable to the service's `environment` section; adjust the published container port if its listen port changes.

#### Subpath deployment

A Gitea whose `ROOT_URL` carries a sub path, such as `https://example.com/gitea/` with `APP_SUB_URL` `/gitea`, expects the proxy in front of it to remove the prefix, and its container answers the API at its own root. A server that reaches the container directly names it without the sub path, `GITEA_URL=http://gitea:3000`, and the links in Gitea's answers carry the sub path all the same; a server that goes through the proxy names the public address with the sub path, `GITEA_URL=https://example.com/gitea`. The end-to-end suite runs Gitea with the `ROOT_URL` `http://gitea:3000/gitea/` and the server with `GITEA_URL=http://gitea:3000`.

#### Docker secrets

A token in the environment shows in `docker inspect` and in the environment of every process of the container. A Docker secret keeps it in a file under `/run/secrets`, which `GITEA_TOKEN_FILE` names:

```yaml
services:
  mcp-gitea:
    image: mwaeckerlin/mcp-gitea
    secrets:
      - gitea_token
    environment:
      GITEA_URL: https://gitea.example.com
      GITEA_TOKEN_FILE: /run/secrets/gitea_token

secrets:
  gitea_token:
    external: true
```

`docker secret create gitea_token -` reads the token from standard input in a Swarm, so it never stands on a command line; a compose file outside a Swarm names the file instead of `external: true`. Set either `GITEA_TOKEN` or `GITEA_TOKEN_FILE`: with both the server refuses to start, because nothing tells which of the two tokens is meant.

#### Ports

The image `mwaeckerlin/mcp-gitea` listens on port `4000`. [docker-compose.yml](docker-compose.yml) publishes it on every address of the host, IPv4 and IPv6, as long as `BIND_ADDRESS` is unset or empty. `BIND_ADDRESS` limits it to one address of the host: `127.0.0.1` serves the local machine alone, an IPv6 address stands in brackets, such as `[::1]`. `0.0.0.0` publishes on every IPv4 address and on no IPv6 address. Where the sandbox reaches the server over a Docker network, publish no port at all.

#### MCP authentication

When `MCP_AUTH_TOKEN` is set on the server, or `MCP_AUTH_TOKEN_FILE` names a Docker secret that holds it, the sandbox must present the same token in every MCP request. The `/healthz` endpoint is not protected and can always be polled for readiness. If neither `MCP_AUTH_TOKEN` nor `MCP_AUTH_TOKEN_FILE` is set, the server accepts every MCP request; use `BIND_ADDRESS=127.0.0.1` to restrict the sample stack to the local host in that case.

On the server, set the shared secret:

```bash
export MCP_AUTH_TOKEN=$(openssl rand -hex 32)
```

On the client, pass the token in the HTTP header (recommended):

```http
Authorization: Bearer <token>
```

Or via query parameter (alternative):

```text
http://mcp-gitea:4000/?token=<token>
```

Handle the token like a password: generate it with a cryptographically secure random source (e.g., `openssl rand -hex 32`), at least 32 characters long, rotate it whenever it may have been exposed, and never commit it to source control.

#### Health

- `GET /healthz` always returns HTTP `200` while the process is running.
- With token configured: `{ "ok": true, "status": "ready", "giteaTokenConfigured": true }`
- Without token: `{ "ok": true, "status": "degraded", "giteaTokenConfigured": false, "message": "..." }`
- In degraded mode, `gitea_rest_list_operations` is filtered to read-only (`GET`/`HEAD`) operations.
- The image carries a `HEALTHCHECK` that asks `/healthz` and prints its answer; it runs `/usr/bin/node` directly, because the image has no shell, and asks the host and port the server listens on, `MCP_GITEA_HOST` and `MCP_GITEA_PORT` read as the server reads them, the loopback address for `0.0.0.0` or `::`. The container is healthy in both modes, so a compose file or a Swarm stack needs no healthcheck of its own.

### Gitea authentication

The Gitea API is accessed using `Authorization: token <GITEA_TOKEN>` in the HTTP headers. This follows the Gitea API v1 authentication standard.

### Deployment

From a checkout with Docker Compose and npm, configure `GITEA_URL` and the token settings, then start the sample stack:

```bash
npm start
```

`npm start` builds the image and runs it in the foreground. `npm run start:daemon` starts it in the background; `npm stop` stops the stack. Configure `MCP_AUTH_TOKEN` or its file setting when other clients can reach the port.

### Troubleshooting

| Symptom | Cause | Action |
|---|---|---|
| `Gitea token is not configured...` | Server started without token | Set server-side `GITEA_TOKEN` or `GITEA_TOKEN_FILE` |
| `GITEA_TOKEN and GITEA_TOKEN_FILE are both set` | Both ways of giving the token are configured | Remove one of them |
| `GITEA_TOKEN_FILE names <path>, which cannot be read: …` | The file does not exist, is a directory, or the server's user may not read it | Mount the secret at that path, or correct `GITEA_TOKEN_FILE` |
| `GITEA_TOKEN_FILE names <path>, which is empty` | The secret holds no token | Recreate the secret with the token |
| `GITEA_TOKEN_FILE names <path>, which holds a line break inside the token`, `GITEA_TOKEN holds a control character inside the token` | The token has a line break or another control character inside, often two tokens or a text pasted into the secret | Recreate the secret, or set the variable, with the token alone |
| `parameters.owner must not be empty and must not hold a «.» or «..» path segment` | A path value is empty or holds `.` or `..`, which would lead the call out of the path of its operation | Give the real name of the owner, repository or file |
| `parameters.sudo is not accepted: the server acts only as the user of its token`, the same for `token` and `access_token` | The call names `sudo`, `token` or `access_token`, which would make Gitea act as another user | Leave it out; the server acts as the user of its token alone |
| `MCP_AUTH_TOKEN and MCP_AUTH_TOKEN_FILE are both set` | Both ways of giving the MCP token are configured | Remove one of them |
| `Valid MCP_AUTH_TOKEN required` (401) | The server runs with `MCP_AUTH_TOKEN`, and the request carries no token or another one | Send the token as `Authorization: Bearer <token>` or `?token=<token>` |
| `operationId ... is not allowlisted for tool ...` | Wrong tool family | Query `gitea_rest_list_operations` and use matching family |
| `Gitea authentication or permission error (401/403): <Gitea's message>` | Invalid token or insufficient permissions; Gitea's message names the cause, such as `token does not have at least one of required scope(s), required=[write:user]` | Rotate token or add the scope or permission the message names. Creating a repository of the token's own user (`repoCreate`) needs the scope `write:user` beside `write:repository`; a token that works only in repositories where its user is a collaborator leaves `write:user` out on purpose |
| `Gitea resource not found or not accessible` | Missing permission or wrong resource | Validate owner/repo/resource access |
| `Tool disabled by DISABLE_TOOLS` | Tool explicitly disabled | Remove from `DISABLE_TOOLS` or call different tool |
| `GITEA_URL is required` | Server started without URL | Set `GITEA_URL` to your Gitea instance URL |
| `GITEA_URL must be an http or https address …` | `GITEA_URL` does not parse, is no http or https address, or carries a user name, a password, a query or a fragment | Set the plain address, such as `https://gitea.example.com`, and give the token through `GITEA_TOKEN` or `GITEA_TOKEN_FILE` |

## Development

```bash
npm install
npm run build:ts   # compiles TypeScript to dist/
npm run build      # builds the Docker image mwaeckerlin/mcp-gitea
npm start
```

### Local server

Set `GITEA_URL` and, for authenticated calls, `GITEA_TOKEN` or `GITEA_TOKEN_FILE` before starting the development server:

```bash
export GITEA_URL=https://gitea.example.com
export GITEA_TOKEN_FILE=/path/to/gitea_token
npm run dev
```

### Tests

```bash
npm test
```

`npm test` runs the groups of [TESTS.md](TESTS.md) in one regression run: the feature register check, the compose contract, the unit tests, the dependency audit, the image contract and the end-to-end suite; a failed group does not stop the others, an interrupted run resumes where it was cut off, and `npm test -- --from <ID> --to <ID>` runs a range. [FEATURES.md](FEATURES.md) lists every feature, [TESTS.md](TESTS.md) the tests that cover it, and [ARCHITECTURE.md](ARCHITECTURE.md) describes how the server and its stacks are built. The end-to-end suite (`test/docker-compose.yml`) starts a real Gitea (`gitea/gitea:latest-rootless`), creates a user and an access token in it with the scopes `write:repository`, `write:issue`, `read:organization` and `read:user`, adds that user as a collaborator to a private repository of another user, gives the token to one server through `GITEA_TOKEN_FILE`, runs a second server without a token, which gets Gitea's own answers, and a third one with `MCP_AUTH_TOKEN`; the test client holds the token of a second Gitea user and checks that the server refuses it as `access_token` and as `token`; its networks are internal, so no container reaches the internet. The image contract checks that a missing or empty token file, a directory, a token file whose token holds a line break, a token in both variables, the same for `MCP_AUTH_TOKEN_FILE`, and a missing `GITEA_URL` prevent the server from starting; an unreadable file is checked by the unit tests. `npm run deploy` pushes the image; the image is built, tested and published for `linux/amd64` and `linux/arm64` by the reusable workflow of [mwaeckerlin/scratch](https://github.com/mwaeckerlin/scratch#publishing-on-docker-hub), which needs the repository secret `DOCKERHUB_TOKEN`.

## Internals

The server follows the standalone gateway and validation model of `mwaeckerlin/mcp-github`. Server configuration, client configuration and tool-call arguments have separate responsibilities. [ARCHITECTURE.md](ARCHITECTURE.md) describes its components, runtime flows and design decisions.

### API reference

- Gitea API v1 docs: [https://try.gitea.io/api/swagger](https://try.gitea.io/api/swagger)
- Gitea API v1 base path: `/api/v1`
