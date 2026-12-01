# Architecture of mwaeckerlin/mcp-gitea

| Entry | Value |
| --- | --- |
| Reader | Administrators who run the server, developers who change it |
| Subject | The MCP server `mwaeckerlin/mcp-gitea`, its image and its test stack |
| Basis | [FEATURES.md](FEATURES.md), [TESTS.md](TESTS.md), [README.md](README.md), `Dockerfile`, `src/`, `test/` |
| Date | 2026-11-02 |

The structure follows [arc42](https://arc42.org/). Every external product is named by its function and mapped to its supplier in section 12.2.

## 1. Introduction and Goals

### 1.1 Requirements Overview

The server gives a sandboxed agent validated access to a [self-hosted code hosting service](#self-hosted-code-hosting-service) over [MCP](#mcp), while the token of that service stays on the server. The user story:

1. The administrator sets `GITEA_URL` and `GITEA_TOKEN`, or `GITEA_TOKEN_FILE` for a token in a Docker secret, the token of an ordinary user, and `MCP_AUTH_TOKEN` where other clients can reach the server (F1, F8, F9, F16).
2. The agent lists the operations of a tool family with `gitea_rest_list_operations` (F2, F3).
3. It calls the family tool with an `operationId` of that family; the server checks the arguments, clamps the page sizes and calls the REST API (F2, F4).
4. An error comes back as a plain message with the token removed (F5).

![mcp-gitea user story](mcp-gitea-user-story.svg)

<details>
<summary>PlantUML source</summary>

```plantuml
@startuml mcp-gitea-user-story
hide empty description
state "Server started" as started
state "Degraded" as degraded
state "Start refused" as stopped
state "Operations listed" as listed
state "Call validated" as validated
state "Answer" as answer
state "Refused" as refused
[*] --> started : GITEA_TOKEN or\nGITEA_TOKEN_FILE set
[*] --> degraded : no token
[*] --> stopped : no GITEA_URL, both set, the token\nfile missing, unreadable or empty, or a\ncontrol character inside the token
degraded --> listed : reading operations only
started --> listed : gitea_rest_list_operations
listed --> validated : family tool, operationId
validated --> answer : REST call
validated --> refused : other family, invalid argument,\ndisabled tool
answer --> [*]
refused --> [*]
stopped --> [*]
@enduml
```

</details>

### 1.2 Quality Goals

| # | Goal | Measured by |
| --- | --- | --- |
| 1 | The agent never holds the token of the [self-hosted code hosting service](#self-hosted-code-hosting-service) | the end-to-end client has no token of the server's user and no route to the service (F1) |
| 2 | Only operations of the chosen family run | a family tool refuses an `operationId` of another family (F2) |
| 3 | No token appears in an answer | a token in an error message is redacted (F5) |
| 4 | The tests measure the real service | the end-to-end stack runs the service itself, on internal networks |

### 1.3 Stakeholders

| Who | Expects |
| --- | --- |
| Administrator | one token on one server, given as a Docker secret, tools he can switch off |
| Agent in a sandbox | tools with schemas, discoverable operations, clear errors |
| Developer | a test stack with a real instance of the service, so tests need no external account |

## 2. Architecture Constraints

| Constraint | Consequence |
| --- | --- |
| Images of the family come from `mwaeckerlin/…` | build on `mwaeckerlin/nodejs-build`, runtime on the [headless](#headless) `mwaeckerlin/nodejs` |
| The runtime has no shell | the `HEALTHCHECK` runs `/usr/bin/node /app/dist/healthcheck.js` directly, which reads host and port by the rule of the server |
| The operations are listed in the code | `src/gitea-operations.ts` names every operation with its method, path and parameters |
| Images are built and published by the [shared workflow](#shared-workflow) | the caller holds no build logic |

## 3. Context and Scope

### 3.1 Business Context

![mcp-gitea context](mcp-gitea-context.svg)

<details>
<summary>PlantUML source</summary>

```plantuml
@startuml mcp-gitea-context
left to right direction
actor "Agent in a sandbox" as agent
actor "Administrator" as admin
node "mcp-gitea" as server
node "[[#self-hosted-code-hosting-service Self-hosted code hosting service]]" as hosting
agent --> server : MCP tool calls
admin --> server : GITEA_URL, GITEA_TOKEN or\nGITEA_TOKEN_FILE, MCP_AUTH_TOKEN, DISABLE_TOOLS
server --> hosting : REST with the token
@enduml
```

</details>

| Partner | Exchanged |
| --- | --- |
| Agent | MCP requests over HTTP |
| Administrator | the settings in the environment, the token there or in a file such as a Docker secret |
| [Self-hosted code hosting service](#self-hosted-code-hosting-service) | REST calls to `GITEA_URL/api/v1` with `Authorization: token <token>` |

### 3.2 Technical Context

| Interface | Protocol | Default |
| --- | --- | --- |
| MCP endpoint | HTTP, streamable transport of [MCP](#mcp) | `MCP_GITEA_HOST` `0.0.0.0`, `MCP_GITEA_PORT` 4000 |
| Health | `GET /healthz` without authentication | `ready` or `degraded` |
| Upstream | HTTP or HTTPS | `GITEA_URL`, no default |

## 4. Solution Strategy

| Goal | Answer |
| --- | --- |
| Token only on the server | the agent calls tools; the server holds the token, from `GITEA_TOKEN` or from the file `GITEA_TOKEN_FILE` names, and calls the upstream itself |
| No arbitrary request | every known operation belongs to exactly one of seven tool families; there is no free HTTP tool |
| Bounded answers | `limit`, `per_page`, `perPage`, `first`, `last` and `pageSize` are clamped to 1 to 100, nested as well |
| No token in an answer | errors are shaped and redacted before they leave the server |

## 5. Building Block View

### 5.1 Whitebox Overall System

![mcp-gitea building blocks](mcp-gitea-building-blocks.svg)

<details>
<summary>PlantUML source</summary>

```plantuml
@startuml mcp-gitea-building-blocks
package "mwaeckerlin" {
  package "mcp-gitea" {
    component "Server" as server
    component "Tool definitions" as tools
    component "Tool families" as families
    component "Validation" as validation
    component "API client" as client
  }
}
package "Self-hosted code hosting service" {
  component "[[#self-hosted-code-hosting-service REST API]]" as api
}
server --> tools
tools --> families
server --> validation
server --> client
client --> api
@enduml
```

</details>

| Block | Source | Responsibility |
| --- | --- | --- |
| Server | `server.ts` | HTTP, [MCP](#mcp) transport, `/healthz`, dispatch |
| Tool definitions | `tools.ts`, `disabled-tools.ts`, `commands.ts` | the tool list and its schemas, the tools `DISABLE_TOOLS` hides |
| Tool families | `tool-families.ts`, `gitea-operations.ts` | sorts every known operation into one family |
| Validation | `validation.ts`, `token-file.ts`, `readonly-rpc-tools.ts` | reads the settings and the token file, checks every argument, clamps page sizes |
| API client | `gitea-api-client.ts` | calls the REST API with the token, turns errors into plain messages, redacts tokens |

## 6. Runtime View

### 6.1 Start

The server reads and validates the Gitea token and the MCP authentication token, then `GITEA_URL` and the listen address. It reads the Gitea token from `GITEA_TOKEN` or the file that `GITEA_TOKEN_FILE` names and removes surrounding whitespace. Both variables set, a file that is missing, unreadable or empty, a line break or another control character inside the token, or no `GITEA_URL`, end the process with status 1 and a message that names the variable and the path; neither variable set starts the server in the degraded mode.

### 6.2 A Family Tool Call

![mcp-gitea tool call](mcp-gitea-tool-call.svg)

<details>
<summary>PlantUML source</summary>

```plantuml
@startuml mcp-gitea-tool-call
actor Agent
participant "Server" as server
participant "Validation" as validation
participant "API client" as client
participant "[[#self-hosted-code-hosting-service Self-hosted code hosting service]]" as hosting
Agent -> server : tools/call gitea_issues_rest\noperationId, parameters
server -> server : tool not disabled
server -> validation : family of the operationId, arguments
validation -> server : valid, page size clamped
server -> client : the operation
client -> hosting : REST call with the token
hosting -> client : answer or error
client -> server : answer, or plain message without token
server -> Agent : tool result
@enduml
```

</details>

### 6.3 Degraded Mode

Without `GITEA_TOKEN` and `GITEA_TOKEN_FILE` the server starts, `/healthz` reports `degraded`, and `gitea_rest_list_operations` offers the `GET` and `HEAD` operations only; calls go out without a token and get the answer of the service, 401 for the current user and 404 for a private repository.

## 7. Deployment View

### 7.1 Stacks

| File | Use |
| --- | --- |
| `docker-compose.yml` | one server, published on port 4000 of every address of the host, or of `BIND_ADDRESS` where it names one |
| `test/docker-compose.yml` | the [self-hosted code hosting service](#self-hosted-code-hosting-service), a one-time container that creates a user and its token there and a private repository of another user with that user as a collaborator, a server with the token in a file at `/run/secrets/gitea_agents_token`, a server without a token, a server with `MCP_AUTH_TOKEN`, and a test client, on internal networks |

Where the agent reaches the server over a network of the [container engine](#container-engine), no port is published at all.

### 7.2 Build and Publishing

The [shared workflow](#shared-workflow) builds the image on every push to `master`, on a schedule when a parent image changed, and once a week, runs `npm test` per architecture, and publishes it for amd64 and arm64 to the [image registry](#image-registry); it needs the repository secret `DOCKERHUB_TOKEN`.

## 8. Cross-cutting Concepts

### 8.1 Security

- The token of the [self-hosted code hosting service](#self-hosted-code-hosting-service) is configured on the server only; the client configuration contains `MCP_GITEA_URL` and, where required, `MCP_AUTH_TOKEN`.
- A token in `GITEA_TOKEN` shows in `docker inspect` and in the environment of every process of the container; `GITEA_TOKEN_FILE` reads it from a file instead, typically a Docker secret under `/run/secrets`. With both set the server refuses to start, and a missing, unreadable or empty file, or a line break or another control character inside the token, prevents the server from starting as well, so a broken secret never leaves the server running without its token, and Node never quotes the token in a refused header.
- A path value with a `.` or `..` segment would resolve the URL out of the path of the operation, `/repos/../admin/hooks` to the system webhooks, `sudo` would let an administrator's token act as any user, and `token` or `access_token` in the query would authenticate the call with another token; the server refuses all of them before any request, and its token belongs to an ordinary user.
- `MCP_AUTH_TOKEN` comes from the environment or, through `MCP_AUTH_TOKEN_FILE`, from a Docker secret; the server compares the SHA-256 digests of the presented and the configured token in constant time. If neither `MCP_AUTH_TOKEN` nor `MCP_AUTH_TOKEN_FILE` is set, the server accepts every MCP request. The sample stack publishes its port on every address of the host unless `BIND_ADDRESS` names one, so a stack without a token sets `BIND_ADDRESS=127.0.0.1` to keep the server on the local machine.
- An `http://` address in `GITEA_URL` sends the token unencrypted and belongs on a closed network only.

### 8.2 Agent Instructions

`SKILL.md` ships in the image at `/app/skills/mcp-gitea/SKILL.md`, so an agent platform can load the instructions from the image it runs.

### 8.3 Tests

`npm test` runs the docs contract, the compose contract, the unit tests, the dependency audit, the image contract and the end-to-end suite; [TESTS.md](TESTS.md) maps every test to its feature.

## 9. Architecture Decisions

| # | Decision | Reason | Cost |
| --- | --- | --- | --- |
| 9.1 | Tool families instead of one free HTTP tool | an agent can only reach operations the server knows | seven tools and a classification of every operation |
| 9.2 | The real service in the end-to-end stack | the tests measure the answers the service really gives, with and without a token | the stack pulls the image of the service and needs some seconds to start it |
| 9.3 | Health check without a shell | the image is [headless](#headless) | `src/healthcheck.ts`, which shares the rule for host and port with the server |
| 9.4 | `GITEA_TOKEN` and `GITEA_TOKEN_FILE` together prevent the server from starting | no precedence rule decides silently which of two tokens the server uses | an administrator who moves to the secret removes the variable in the same step |

## 10. Quality Requirements

### 10.1 Quality Scenarios

| # | Stimulus | Expected reaction | Test |
| --- | --- | --- | --- |
| 10.1.1 | an `operationId` of another family | refused | `REST tool rejects operation from another family` |
| 10.1.2 | an error message that contains a token | the token is redacted | `redactSecrets` |
| 10.1.3 | the image starts without a token and without a network | healthy from its own `HEALTHCHECK` | `healthy_without_token` |
| 10.1.4 | `GITEA_TOKEN_FILE` names a missing, unreadable or empty file, a directory, or a file whose token holds a line break, or `GITEA_TOKEN` is set beside it | the start is refused with the variable and the path | `token_file_missing`, `token_file_empty`, `token_file_directory`, `token_file_line_break`, `token_and_token_file`, `loadToken: an unreadable file prevents the server from starting` |
| 10.1.5 | a path value `..`, or the parameter `sudo`, `token` or `access_token` | refused before any request | `src/request-safety.test.ts`, `path value «..» → refused before it reaches /api/v1/admin/hooks`, `parameter sudo → refused` |
| 10.1.6 | a request without `MCP_AUTH_TOKEN` where one is set | 401 | `MCP_AUTH_TOKEN → no token gets 401` |

## 11. Risks and Technical Debt

### 11.1 Risks

| Risk | Effect | What reduces it |
| --- | --- | --- |
| The token allows more than the agent needs | the agent can act with all of it | a token with the scopes the agent needs only |
| Neither MCP authentication variable is configured | every client that reaches the port can use the token | `MCP_AUTH_TOKEN`, a Docker network that only the sandbox shares, or `BIND_ADDRESS=127.0.0.1` |

### 11.2 Technical Debt

- The operations are listed by hand in `src/gitea-operations.ts` instead of being read from the published API description of the service.
- Tests live in two directories, `test/` for the end-to-end stack and `tests/` for the contracts.

## 12. Glossary

### 12.1 Terms

| Term | Meaning |
| --- | --- |
| <a id="mcp"></a>MCP | the Model Context Protocol, over which an agent lists and calls tools |
| <a id="headless"></a>Headless | an image without a shell, without busybox and without perl |
| <a id="shared-workflow"></a>Shared workflow | `mwaeckerlin/scratch/.github/workflows/docker-image.yml`, called by `.github/workflows/docker.yml`, running on the [CI service](#ci-service) |

### 12.2 Logical Designations

<table>
<thead><tr><th>Logical designation</th><th>Description</th><th>Company in the UK</th><th>Company in Switzerland</th></tr></thead>
<tbody>
<tr><td><a id="self-hosted-code-hosting-service"></a>Self-hosted code hosting service</td><td>Gitea, its REST API v1 at <code>GITEA_URL</code>; in the tests the image <code>gitea/gitea:latest-rootless</code></td><td colspan="2">none: open source software that the operator runs himself</td></tr>
<tr><td><a id="container-engine"></a>Container engine</td><td>Docker Engine, which runs the image and the test stack</td><td colspan="2">Docker, Inc.</td></tr>
<tr><td><a id="image-registry"></a>Image registry</td><td>Docker Hub, where the image is published</td><td colspan="2">Docker, Inc.</td></tr>
<tr><td><a id="ci-service"></a>CI service</td><td>GitHub Actions, which runs the shared workflow</td><td colspan="2">GitHub, Inc.</td></tr>
</tbody>
</table>
