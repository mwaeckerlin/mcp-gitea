import assert from "node:assert/strict";
import test from "node:test";
import { healthUrl } from "./listen-address.js";

test("healthUrl: the defaults ask the loopback address on port 4000", () => {
  assert.equal(healthUrl({}), "http://127.0.0.1:4000/healthz");
  assert.equal(healthUrl({ MCP_GITEA_HOST: "0.0.0.0", MCP_GITEA_PORT: "4000" }), "http://127.0.0.1:4000/healthz");
});

test("healthUrl: a port with spaces, or only spaces, is read as the server reads it", () => {
  assert.equal(healthUrl({ MCP_GITEA_PORT: " 4100 " }), "http://127.0.0.1:4100/healthz");
  assert.equal(healthUrl({ MCP_GITEA_PORT: "   " }), "http://127.0.0.1:4000/healthz");
  assert.equal(healthUrl({ MCP_GITEA_PORT: "" }), "http://127.0.0.1:4000/healthz");
});

test("healthUrl: a blank, padded, IPv6 or named host is read as the server reads it", () => {
  assert.equal(healthUrl({ MCP_GITEA_HOST: "   " }), "http://127.0.0.1:4000/healthz");
  assert.equal(healthUrl({ MCP_GITEA_HOST: " ::1 ", MCP_GITEA_PORT: " 4200" }), "http://[::1]:4200/healthz");
  assert.equal(healthUrl({ MCP_GITEA_HOST: "::" }), "http://[::1]:4000/healthz");
  assert.equal(healthUrl({ MCP_GITEA_HOST: "mcp-gitea.example.org" }), "http://mcp-gitea.example.org:4000/healthz");
});

test("healthUrl: a port the server refuses is refused", () => {
  assert.throws(() => healthUrl({ MCP_GITEA_PORT: "70000" }), /MCP_GITEA_PORT must be an integer between 1 and 65535/);
});
