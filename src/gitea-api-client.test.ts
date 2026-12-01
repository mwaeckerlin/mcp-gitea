import assert from "node:assert/strict";
import test from "node:test";
import { GiteaApiClient, normalizeGiteaError, redactSecrets, __testing } from "./gitea-api-client.js";
import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";

const { normalizeGiteaError: norm, redactSecrets: redact } = __testing;

// ── redactSecrets ─────────────────────────────────────────────────────────────

test("redactSecrets: redacts token in authorization messages", () => {
  const result = redact("Authorization: token abc123defghij");
  assert.ok(!result.includes("abc123defghij"), "token should be redacted");
  assert.ok(result.includes("[redacted]"), "should contain [redacted]");
});

test("redactSecrets: leaves unrelated strings alone", () => {
  const result = redact("hello world, no tokens here");
  assert.equal(result, "hello world, no tokens here");
});

test("redactSecrets: handles empty string", () => {
  assert.equal(redact(""), "");
});

// ── normalizeGiteaError ────────────────────────────────────────────────────────

test("normalizeGiteaError: returns McpError for 401", () => {
  const err = norm(401, "Unauthorized");
  assert.ok(err instanceof McpError);
  assert.ok(err.message.includes("401"));
});

test("normalizeGiteaError: returns McpError for 403", () => {
  const err = norm(403, "Forbidden");
  assert.ok(err instanceof McpError);
  assert.ok(err.message.includes("403"));
});

test("normalizeGiteaError: a 403 carries Gitea's message, such as the scope the token lacks", () => {
  // the body Gitea answers to POST /api/v1/user/repos with a token without write:user
  const err = norm(403, { message: "token does not have at least one of required scope(s), required=[write:user]", url: "http://gitea:3000/gitea/api/swagger" });
  assert.equal(
    err.message,
    "MCP error -32603: Gitea authentication or permission error (403): token does not have at least one of required scope(s), required=[write:user]"
  );
});

test("normalizeGiteaError: a 401 carries Gitea's message", () => {
  const err = norm(401, { message: "token is required" });
  assert.equal(err.message, "MCP error -32603: Gitea authentication or permission error (401): token is required");
});

test("normalizeGiteaError: a token in Gitea's 401 or 403 message is redacted", () => {
  const err = norm(403, { message: "invalid token abcdef0123456789abcdef" });
  assert.ok(err.message.includes("token [redacted]"));
  assert.ok(!err.message.includes("abcdef0123456789abcdef"));
});

test("normalizeGiteaError: a 401 or 403 without a body names the status alone", () => {
  assert.equal(norm(403, "").message, "MCP error -32603: Gitea authentication or permission error (403)");
  assert.equal(norm(401, undefined).message, "MCP error -32603: Gitea authentication or permission error (401)");
  assert.equal(norm(403, {}).message, "MCP error -32603: Gitea authentication or permission error (403)");
});

test("redactSecrets: the configured token is replaced literally, also where no word «token» stands before it", () => {
  const secret = "configured-gitea-secret-0123456789";
  new GiteaApiClient("http://127.0.0.1:9", secret);
  const err = norm(500, { message: `upstream echoed ${secret} and ${secret}` });
  assert.equal(err.message, "MCP error -32603: Gitea API error (500): upstream echoed [redacted] and [redacted]");
});

test("redactSecrets: the configured token is replaced also in its URL-encoded form", () => {
  const secret = "configured/gitea+secret=0123456789";
  new GiteaApiClient("http://127.0.0.1:9", secret);
  const err = norm(500, { message: `upstream echoed ${encodeURIComponent(secret)}` });
  assert.equal(err.message, "MCP error -32603: Gitea API error (500): upstream echoed [redacted]");
});

test("normalizeGiteaError: returns McpError for 404", () => {
  const err = norm(404, "Not found");
  assert.ok(err instanceof McpError);
  assert.ok(err.message.toLowerCase().includes("not found"));
});

test("normalizeGiteaError: returns McpError for other status codes", () => {
  const err = norm(500, "Internal server error");
  assert.ok(err instanceof McpError);
  assert.ok(err.message.includes("500"));
});

test("normalizeGiteaError: handles object data with message field", () => {
  const err = norm(422, { message: "validation failed" });
  assert.ok(err instanceof McpError);
  assert.ok(err.message.includes("validation failed"));
});

test("normalizeGiteaError: handles Error instance as data", () => {
  const err = norm(undefined, new Error("network failure"));
  assert.ok(err instanceof McpError);
  assert.ok(err.message.includes("network failure"));
});

test("normalizeGiteaError: handles unknown status (undefined)", () => {
  const err = norm(undefined, "some error");
  assert.ok(err instanceof McpError);
  assert.equal(err.code, ErrorCode.InternalError);
});

// ── module exports ─────────────────────────────────────────────────────────────

test("normalizeGiteaError exported from module", () => {
  assert.equal(typeof normalizeGiteaError, "function");
});

test("redactSecrets exported from module", () => {
  assert.equal(typeof redactSecrets, "function");
});
