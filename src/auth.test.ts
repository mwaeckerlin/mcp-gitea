import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { SERVER_VERSION, bearerToken, sameToken } from "./server.js";
import { loadServerConfigFromEnv } from "./validation.js";

const GITEA_URL = "https://gitea.example.com";
const DIR = mkdtempSync(join(tmpdir(), "mcp-gitea-auth-"));
after(() => rmSync(DIR, { recursive: true, force: true }));

test("loadServerConfigFromEnv: loads MCP_AUTH_TOKEN and trims it", () => {
  assert.equal(loadServerConfigFromEnv({ GITEA_URL, MCP_AUTH_TOKEN: "  mcp-secret  " }).mcpAuthToken, "mcp-secret");
});

test("loadServerConfigFromEnv: takes MCP_AUTH_TOKEN from the file MCP_AUTH_TOKEN_FILE names", () => {
  const path = join(DIR, "mcp_auth_token");
  writeFileSync(path, "mcp-secret-from-file\n");
  assert.equal(loadServerConfigFromEnv({ GITEA_URL, MCP_AUTH_TOKEN_FILE: path }).mcpAuthToken, "mcp-secret-from-file");
});

test("loadServerConfigFromEnv: MCP_AUTH_TOKEN and MCP_AUTH_TOKEN_FILE together prevent the server from starting", () => {
  const path = join(DIR, "mcp_auth_token_both");
  writeFileSync(path, "mcp-secret-from-file\n");
  assert.throws(
    () => loadServerConfigFromEnv({ GITEA_URL, MCP_AUTH_TOKEN: "mcp-secret", MCP_AUTH_TOKEN_FILE: path }),
    (error: Error) => /MCP_AUTH_TOKEN and MCP_AUTH_TOKEN_FILE are both set/.test(error.message) && !error.message.includes("mcp-secret")
  );
});

test("bearerToken: takes the token after the scheme Bearer in any case", () => {
  assert.equal(bearerToken("Bearer abc"), "abc");
  assert.equal(bearerToken("bearer abc"), "abc");
  assert.equal(bearerToken("BEARER abc"), "abc");
  assert.equal(bearerToken("Basic abc"), undefined);
  assert.equal(bearerToken(undefined), undefined);
});

test("loadServerConfigFromEnv: a missing or blank MCP_AUTH_TOKEN is off", () => {
  assert.equal(loadServerConfigFromEnv({ GITEA_URL }).mcpAuthToken, undefined);
  assert.equal(loadServerConfigFromEnv({ GITEA_URL, MCP_AUTH_TOKEN: "   " }).mcpAuthToken, undefined);
});

test("sameToken: accepts the configured token", () => {
  assert.equal(sameToken("s3cret-token", "s3cret-token"), true);
});

test("sameToken: rejects a different token of the same length", () => {
  assert.equal(sameToken("s3cret-tokex", "s3cret-token"), false);
});

test("sameToken: rejects a shorter or longer token", () => {
  assert.equal(sameToken("s3cret", "s3cret-token"), false);
  assert.equal(sameToken("s3cret-token-and-more", "s3cret-token"), false);
});

test("sameToken: rejects a missing token", () => {
  assert.equal(sameToken(undefined, "s3cret-token"), false);
});

test("SERVER_VERSION: the version of package.json", () => {
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  assert.equal(SERVER_VERSION, version);
});
