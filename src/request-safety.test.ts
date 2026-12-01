import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, before } from "node:test";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { GiteaApiClient } from "./gitea-api-client.js";
import { loadGiteaOperations } from "./gitea-operations.js";
import { runToolWithArguments } from "./server.js";

// The real client runs against a server on the loopback interface that
// records every request, so a test sees exactly which path and which query
// would have reached Gitea.

const TOKEN = "gitea_test_token_for_the_request_safety_tests";

const requests: Array<{ method?: string; url?: string }> = [];
let server: Server;
let client: GiteaApiClient;

before(async () => {
  server = createServer((request: IncomingMessage, response) => {
    requests.push({ method: request.method, url: request.url });
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end("[]");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  client = new GiteaApiClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, TOKEN);
});

after(() => server.close());

function call(toolName: string, operationId: string, parameters: Record<string, unknown>): Promise<string> {
  return runToolWithArguments(toolName, { operationId, parameters }, client, new Set(), true);
}

test("path values: owner «..» and repo «admin» never reach /api/v1/admin/hooks", async () => {
  const before = requests.length;
  for (const [owner, repo] of [["..", "admin"], [".", "repo"], ["", "repo"], ["%2e%2E", "admin"], ["%2E.", "admin"], ["owner", "a/../b"], ["owner", "..%2fadmin"], ["owner", "..\\admin"], ["owner", "..%5cadmin"]]) {
    await assert.rejects(
      () => call("gitea_repositories_rest", "repoListHooks", { owner, repo }),
      (error: unknown) =>
        error instanceof McpError &&
        error.code === ErrorCode.InvalidParams &&
        /must not be empty and must not hold a «\.» or «\.\.» path segment/.test(error.message),
      `owner «${owner}», repo «${repo}»`
    );
  }
  assert.deepEqual(requests.slice(before), [], "a request with a dot segment reached Gitea");
});

test("path values: a file path with a slash stays one encoded path segment", async () => {
  const before = requests.length;
  await call("gitea_repositories_rest", "repoGetContents", { owner: "owner", repo: "repo", filepath: "docs/readme.md" });
  assert.deepEqual(requests.slice(before), [{ method: "GET", url: "/api/v1/repos/owner/repo/contents/docs%2Freadme.md" }]);
});

test("path values: a double-encoded dot reaches Gitea encoded once more, so Gitea reads no dot", async () => {
  const before = requests.length;
  await call("gitea_repositories_rest", "repoListHooks", { owner: "%252e%252e", repo: "admin" });
  assert.deepEqual(requests.slice(before), [{ method: "GET", url: "/api/v1/repos/%25252e%25252e/admin/hooks?limit=30" }]);
});

test("identity: sudo, token and access_token are refused before any request, in every spelling", async () => {
  const before = requests.length;
  for (const key of ["sudo", "Sudo", "SUDO", "token", "Token", "access_token", "ACCESS_TOKEN"]) {
    await assert.rejects(
      () => call("gitea_repositories_rest", "repoGet", { owner: "owner", repo: "repo", [key]: "admin" }),
      (error: unknown) =>
        error instanceof McpError &&
        error.code === ErrorCode.InvalidParams &&
        error.message.includes(`parameters.${key} is not accepted: the server acts only as the user of its token`)
    );
  }
  assert.deepEqual(requests.slice(before), [], "a request with another identity reached Gitea");
});

test("identity: the path value {token} of userDeleteAccessToken stays a path value", async () => {
  const before = requests.length;
  await call("gitea_users_rest", "userDeleteAccessToken", { username: "agents", token: "old-token-name" });
  assert.deepEqual(requests.slice(before), [{ method: "DELETE", url: "/api/v1/users/agents/tokens/old-token-name" }]);
});

test("identity: repoGetRawFile names no parameter token", () => {
  const operation = loadGiteaOperations().find((entry) => entry.operationId === "repoGetRawFile");
  assert.ok(operation, "repoGetRawFile is listed");
  assert.equal(operation.parameterNames.includes("token"), false);
});

test("path values and sudo: an ordinary call reaches Gitea unchanged", async () => {
  const before = requests.length;
  await call("gitea_repositories_rest", "repoListHooks", { owner: "owner", repo: "repo" });
  assert.deepEqual(requests.slice(before), [{ method: "GET", url: "/api/v1/repos/owner/repo/hooks?limit=30" }]);
});
