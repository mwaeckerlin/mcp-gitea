/**
 * End-to-end test for MCP Gitea against a real Gitea.
 *
 * mcp-gitea-token-file reads the access token that gitea-setup created in
 * Gitea from /run/secrets/gitea_agents_token through GITEA_TOKEN_FILE; the file ends
 * with the line break the Gitea command prints. mcp-gitea-no-token runs without
 * a token and gets Gitea's own answers. Exits with code 0 on success, 1 on
 * failure.
 *
 * mcp-gitea-auth runs with MCP_AUTH_TOKEN and without a Gitea token.
 *
 * Required environment variables:
 *   MCP_GITEA_TOKEN_FILE_URL  the server with GITEA_TOKEN_FILE
 *   MCP_GITEA_NO_TOKEN_URL    the server without a token
 *   MCP_GITEA_AUTH_URL        the server with MCP_AUTH_TOKEN
 *   MCP_AUTH_TOKEN            the token that server was started with
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { readFileSync } from "node:fs";

const WITH_FILE = process.env.MCP_GITEA_TOKEN_FILE_URL;
const WITHOUT = process.env.MCP_GITEA_NO_TOKEN_URL;
const WITH_AUTH = process.env.MCP_GITEA_AUTH_URL;
const AUTH_TOKEN = process.env.MCP_AUTH_TOKEN;
if (!WITH_FILE || !WITHOUT || !WITH_AUTH || !AUTH_TOKEN) {
  console.error("MCP_GITEA_TOKEN_FILE_URL, MCP_GITEA_NO_TOKEN_URL, MCP_GITEA_AUTH_URL and MCP_AUTH_TOKEN must be set — run via: npm run test:e2e");
  process.exit(1);
}
// the package.json the server image was built from
const VERSION = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;

// the user gitea-setup creates in Gitea for the token, and the private
// repository of another user, in which agents is a collaborator with write
// permission, as the deployment has it
const USER = "agents";
const OWNER = "owner";
const REPO = "private-e2e";
const ISSUE_TITLE = "mcp-gitea e2e: an issue written with the token from GITEA_TOKEN_FILE";

let passed = 0;
let failed = 0;

function check(ok, name, detail = "") {
  if (ok) {
    console.log(`PASS  ${name}`);
    passed++;
  } else {
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
    failed++;
  }
}

async function health(url) {
  const response = await fetch(new URL("/healthz", url));
  return response.json();
}

async function withClient(url, work) {
  const client = new Client({ name: "mcp-gitea-e2e", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  try {
    return await work(client);
  } finally {
    await client.close().catch(() => {});
  }
}

function text(result) {
  return result.content?.find((c) => c.type === "text")?.text ?? "";
}

async function call(client, name, operationId, parameters = {}) {
  try {
    return await client.callTool({ name, arguments: { operationId, parameters } });
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: error.message }] };
  }
}

function data(result) {
  return result.isError ? undefined : JSON.parse(text(result)).data;
}

async function listing(client) {
  const result = await client.callTool({ name: "gitea_rest_list_operations", arguments: { limit: 100, offset: 0 } });
  return JSON.parse(text(result));
}

async function main() {
  console.log("=== MCP Gitea — end to end against Gitea ===");

  // the client holds no token of the servers' user and has no route to Gitea:
  // only the servers do; the token of owner in /run/owner is the one it holds
  check(!Object.keys(process.env).some((name) => name.startsWith("GITEA_TOKEN")), "test client → no token of the servers' user and no GITEA_TOKEN* variable");
  const direct = await fetch("http://gitea:3000/api/healthz", { signal: AbortSignal.timeout(10_000) }).then(
    () => "reached",
    (error) => error.cause?.code ?? error.name
  );
  check(direct !== "reached", "test client → has no route to Gitea", direct);

  const ready = await health(WITH_FILE);
  check(ready.status === "ready" && ready.giteaTokenConfigured === true, "token file → /healthz reports ready", JSON.stringify(ready));

  await withClient(WITH_FILE, async (client) => {
    const server = client.getServerVersion();
    check(server?.name === "mcp-gitea" && server?.version === VERSION, `initialize → the server reports mcp-gitea ${VERSION} from package.json`, JSON.stringify(server));

    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const tool of [
      "gitea_rest_list_operations",
      "gitea_issues_rest",
      "gitea_pull_requests_rest",
      "gitea_repositories_rest",
      "gitea_users_rest",
      "gitea_organizations_rest",
      "gitea_notifications_rest",
      "gitea_rest_misc"
    ]) {
      check(names.includes(tool), `tools/list → ${tool} is present`, names.join(", "));
    }

    const operations = await listing(client);
    check(
      (operations.operations ?? []).some((o) => o.method === "POST"),
      "token file → the listing offers writing operations",
      JSON.stringify(operations).slice(0, 200)
    );

    const user = await call(client, "gitea_users_rest", "userGetCurrent");
    check(data(user)?.login === USER, "token file → userGetCurrent reaches Gitea with the token", text(user).slice(0, 200));

    const repo = await call(client, "gitea_repositories_rest", "repoGet", { owner: OWNER, repo: REPO });
    check(data(repo)?.private === true, "token file → repoGet reads the private repository", text(repo).slice(0, 200));
    // Gitea runs with ROOT_URL http://gitea:3000/gitea/ and answers at its root
    // all the same: GITEA_URL names the address without the sub path
    check(
      data(repo)?.html_url === `http://gitea:3000/gitea/${OWNER}/${REPO}`,
      "sub path → Gitea links with /gitea, mcp-gitea calls it without",
      String(data(repo)?.html_url)
    );

    const issue = await call(client, "gitea_issues_rest", "issueCreateIssue", { owner: OWNER, repo: REPO, title: ISSUE_TITLE });
    check(
      data(issue)?.title === ISSUE_TITLE && data(issue)?.user?.login === USER,
      "token file → issueCreateIssue writes an issue into the private repository",
      text(issue).slice(0, 200)
    );

    // the scopes of the deployment hold no write:user, which Gitea demands for
    // a repository of the token's own user; the 403 comes from Gitea's scope check
    const ownRepository = await call(client, "gitea_repositories_rest", "repoCreate", { name: "own-e2e", private: true });
    check(
      ownRepository.isError === true && /authentication or permission error \(403\)/.test(text(ownRepository)),
      "token file → repoCreate of a repository of its own gets Gitea's 403",
      text(ownRepository).slice(0, 300)
    );
    // the message carries Gitea's own sentence, which names the missing scope
    check(
      text(ownRepository).includes("required=[write:user]"),
      "error message → Gitea's 403 names the missing scope required=[write:user]",
      text(ownRepository).slice(0, 300)
    );

    // owner «..» and repo «admin» would resolve /repos/{owner}/{repo}/hooks to
    // /admin/hooks, the system webhooks
    const traversal = await call(client, "gitea_repositories_rest", "repoListHooks", { owner: "..", repo: "admin" });
    check(
      traversal.isError === true && /must not hold a «\.» or «\.\.» path segment/.test(text(traversal)),
      "path value «..» → refused before it reaches /api/v1/admin/hooks",
      text(traversal).slice(0, 200)
    );

    const sudo = await call(client, "gitea_repositories_rest", "repoGet", { owner: OWNER, repo: REPO, sudo: "owner" });
    check(
      sudo.isError === true && /parameters\.sudo is not accepted/.test(text(sudo)),
      "parameter sudo → refused",
      text(sudo).slice(0, 200)
    );

    // the real token of the user owner, which Gitea would take from the query
    // in place of the server's token
    const ownerToken = readFileSync("/run/owner/gitea_owner_token", "utf8").trim();
    for (const key of ["access_token", "token"]) {
      const other = await call(client, "gitea_users_rest", "userGetCurrent", { [key]: ownerToken });
      check(
        other.isError === true && new RegExp(`parameters\\.${key} is not accepted`).test(text(other)) && !text(other).includes(ownerToken),
        `parameter ${key} with the token of another user → refused`,
        text(other).slice(0, 200)
      );
    }

    const crossFamily = await call(client, "gitea_users_rest", "repoGet", { owner: OWNER, repo: REPO });
    check(crossFamily.isError === true && /not allowlisted/.test(text(crossFamily)), "operation of another family → refused", text(crossFamily).slice(0, 200));
  });

  const degraded = await health(WITHOUT);
  check(degraded.status === "degraded" && degraded.giteaTokenConfigured === false, "no token → /healthz reports degraded", JSON.stringify(degraded));

  await withClient(WITHOUT, async (client) => {
    const operations = await listing(client);
    const writing = (operations.operations ?? []).filter((o) => o.method !== "GET" && o.method !== "HEAD");
    check(operations.total > 0 && writing.length === 0, "no token → the listing offers reading operations only", `${writing.length} writing`);

    const user = await call(client, "gitea_users_rest", "userGetCurrent");
    check(
      user.isError === true && /authentication or permission error \(401\)/.test(text(user)),
      "no token → userGetCurrent gets Gitea's 401",
      text(user).slice(0, 200)
    );

    const repo = await call(client, "gitea_repositories_rest", "repoGet", { owner: OWNER, repo: REPO });
    check(
      repo.isError === true && /not found or not accessible/.test(text(repo)),
      "no token → the private repository stays hidden behind Gitea's 404",
      text(repo).slice(0, 200)
    );

    // a call on the private repository gets 404 before Gitea looks for a
    // token; repoCreate reaches Gitea's token check itself
    const created = await call(client, "gitea_repositories_rest", "repoCreate", { name: "written-without-a-token" });
    check(
      created.isError === true && /authentication or permission error \(401\)/.test(text(created)),
      "no token → a writing call gets Gitea's 401",
      text(created).slice(0, 200)
    );
  });

  // MCP_AUTH_TOKEN: the server refuses every MCP request without the token,
  // with a wrong one or one cut short; the header and the query parameter
  // `token` let it through; /healthz stays open
  const initialize = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "mcp-gitea-e2e-auth", version: "1.0.0" } }
  });
  const post = (url, headers = {}) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: initialize
    }).then((response) => response.status);

  const authHealth = await fetch(new URL("/healthz", WITH_AUTH)).then((response) => response.status);
  check(authHealth === 200, "MCP_AUTH_TOKEN → /healthz stays open", String(authHealth));
  const authNone = await post(WITH_AUTH);
  check(authNone === 401, "MCP_AUTH_TOKEN → no token gets 401", String(authNone));
  const authWrong = await post(WITH_AUTH, { Authorization: `Bearer ${AUTH_TOKEN}x` });
  check(authWrong === 401, "MCP_AUTH_TOKEN → a wrong token gets 401", String(authWrong));
  const authShort = await post(WITH_AUTH, { Authorization: `Bearer ${AUTH_TOKEN.slice(0, -1)}` });
  check(authShort === 401, "MCP_AUTH_TOKEN → a token cut short gets 401", String(authShort));
  const authQuery = await post(`${WITH_AUTH}/?token=${encodeURIComponent(AUTH_TOKEN)}`);
  check(authQuery === 200, "MCP_AUTH_TOKEN → the token in the query gets 200", String(authQuery));
  const authTransport = new StreamableHTTPClientTransport(new URL(WITH_AUTH), { requestInit: { headers: { Authorization: `Bearer ${AUTH_TOKEN}` } } });
  const authClient = new Client({ name: "mcp-gitea-e2e-auth", version: "1.0.0" });
  try {
    await authClient.connect(authTransport);
    const { tools } = await authClient.listTools();
    check(tools.some((tool) => tool.name === "gitea_rest_list_operations"), "MCP_AUTH_TOKEN → the token in the header lets tools/list answer", tools.map((tool) => tool.name).join(", "));
  } catch (error) {
    check(false, "MCP_AUTH_TOKEN → the token in the header lets tools/list answer", error.message);
  } finally {
    await authClient.close().catch(() => {});
  }

  console.log(`\n==> ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("Fatal:", e.message ?? String(e));
  process.exit(1);
});
