import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { loadToken } from "./token-file.js";
import { loadServerConfigFromEnv } from "./validation.js";

const DIR = mkdtempSync(join(tmpdir(), "mcp-gitea-token-file-"));
const GITEA_URL = "https://gitea.example.com";
after(() => rmSync(DIR, { recursive: true, force: true }));

function secret(name: string, content: string): string {
  const path = join(DIR, name);
  writeFileSync(path, content);
  return path;
}

test("loadToken: reads the token from the file GITEA_TOKEN_FILE names", () => {
  const path = secret("plain", "gitea_from_file");
  assert.equal(loadToken({ GITEA_TOKEN_FILE: path }, "GITEA_TOKEN", "GITEA_TOKEN_FILE"), "gitea_from_file");
});

test("loadToken: the line breaks at the end of the file are removed", () => {
  assert.equal(loadToken({ F: secret("lf", "tok_lf\n") }, "T", "F"), "tok_lf");
  assert.equal(loadToken({ F: secret("crlf", "tok_crlf\r\n") }, "T", "F"), "tok_crlf");
  assert.equal(loadToken({ F: secret("lflf", "tok_two\n\n") }, "T", "F"), "tok_two");
});

test("loadToken: spaces around the token in the file are removed, as in the variable", () => {
  assert.equal(loadToken({ F: secret("spaces", "  tok_spaces  \n") }, "T", "F"), "tok_spaces");
});

// a line break inside the token makes Node refuse the Authorization header
// with a message that quotes the whole value, and that message would reach
// the agent: the server refuses to start instead, without the token
test("loadToken: a line break inside the token in the file prevents the server from starting", () => {
  for (const [name, content] of [["inside-lf", "gitea_fakeA\nfakeSECONDLINE\n"], ["inside-cr", "gitea_fakeA\rfakeSECONDLINE"], ["inside-crlf", "gitea_fakeA\r\nfakeSECONDLINE\r\n"]]) {
    const path = secret(name, content);
    assert.throws(
      () => loadToken({ GITEA_TOKEN_FILE: path }, "GITEA_TOKEN", "GITEA_TOKEN_FILE"),
      (error: Error) => error.message === `GITEA_TOKEN_FILE names ${path}, which holds a line break inside the token`
    );
  }
});

test("loadToken: another control character inside the token in the file prevents the server from starting", () => {
  for (const [name, content] of [["inside-tab", "gitea_fakeA\tfakeB"], ["inside-nul", "gitea_fakeA\u0000fakeB"], ["inside-del", "gitea_fakeA\u007ffakeB"]]) {
    const path = secret(name, content);
    assert.throws(
      () => loadToken({ GITEA_TOKEN_FILE: path }, "GITEA_TOKEN", "GITEA_TOKEN_FILE"),
      (error: Error) => error.message === `GITEA_TOKEN_FILE names ${path}, which holds a control character inside the token`
    );
  }
});

test("loadToken: a line break or control character inside GITEA_TOKEN prevents the server from starting", () => {
  assert.throws(
    () => loadToken({ GITEA_TOKEN: "gitea_fakeA\nfakeSECONDLINE" }, "GITEA_TOKEN", "GITEA_TOKEN_FILE"),
    (error: Error) => error.message === "GITEA_TOKEN holds a line break inside the token"
  );
  assert.throws(
    () => loadToken({ GITEA_TOKEN: "gitea_fakeA\u0001fakeB" }, "GITEA_TOKEN", "GITEA_TOKEN_FILE"),
    (error: Error) => error.message === "GITEA_TOKEN holds a control character inside the token"
  );
});

test("loadToken: the variable alone is read and trimmed", () => {
  assert.equal(loadToken({ T: "  tok_env  " }, "T", "F"), "tok_env");
});

test("loadToken: neither set, or both blank, gives no token", () => {
  assert.equal(loadToken({}, "T", "F"), undefined);
  assert.equal(loadToken({ T: "  ", F: "" }, "T", "F"), undefined);
});

test("loadToken: both set prevents the server from starting and names both variables", () => {
  const path = secret("both", "tok_file");
  assert.throws(
    () => loadToken({ GITEA_TOKEN: "tok_env", GITEA_TOKEN_FILE: path }, "GITEA_TOKEN", "GITEA_TOKEN_FILE"),
    (error: Error) => /GITEA_TOKEN and GITEA_TOKEN_FILE are both set/.test(error.message) && !error.message.includes("tok_")
  );
});

test("loadToken: a missing file prevents the server from starting and names the variable and the path", () => {
  const path = join(DIR, "missing");
  assert.throws(
    () => loadToken({ GITEA_TOKEN_FILE: path }, "GITEA_TOKEN", "GITEA_TOKEN_FILE"),
    (error: Error) => error.message === `GITEA_TOKEN_FILE names ${path}, which cannot be read: it does not exist`
  );
});

test("loadToken: a directory prevents the server from starting", () => {
  assert.throws(() => loadToken({ F: DIR }, "T", "F"), new RegExp(`F names ${DIR}, which cannot be read: it is a directory`));
});

test("loadToken: an unreadable file prevents the server from starting", () => {
  const path = secret("unreadable", "tok_hidden");
  chmodSync(path, 0o000);
  // root reads every file whatever its mode, so the permission case is simulated there
  const read = process.getuid?.() === 0
    ? () => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); }
    : undefined;
  assert.throws(
    () => loadToken({ F: path }, "T", "F", read),
    (error: Error) => error.message === `F names ${path}, which cannot be read: the server has no permission to read it`
  );
});

test("loadToken: an empty file, or one with line breaks only, prevents the server from starting", () => {
  for (const [name, content] of [["empty", ""], ["newline", "\n"], ["blank", "  \r\n"]]) {
    const path = secret(name, content);
    assert.throws(() => loadToken({ F: path }, "T", "F"), (error: Error) => error.message === `F names ${path}, which is empty`);
  }
});

test("loadServerConfigFromEnv: takes the Gitea token from GITEA_TOKEN_FILE", () => {
  const config = loadServerConfigFromEnv({ GITEA_URL, GITEA_TOKEN_FILE: secret("config", "tok_config\n") });
  assert.equal(config.giteaToken, "tok_config");
});

test("loadServerConfigFromEnv: GITEA_TOKEN and GITEA_TOKEN_FILE together prevent the server from starting", () => {
  assert.throws(
    () => loadServerConfigFromEnv({ GITEA_URL, GITEA_TOKEN: "tok_env", GITEA_TOKEN_FILE: secret("config-both", "tok_file") }),
    /GITEA_TOKEN and GITEA_TOKEN_FILE are both set/
  );
});

test("loadServerConfigFromEnv: a line break inside the token in GITEA_TOKEN_FILE prevents the server from starting", () => {
  const path = secret("config-inside", "gitea_fakeA\nfakeSECONDLINE\n");
  assert.throws(
    () => loadServerConfigFromEnv({ GITEA_URL, GITEA_TOKEN_FILE: path }),
    (error: Error) => error.message === `GITEA_TOKEN_FILE names ${path}, which holds a line break inside the token`
  );
});

test("loadServerConfigFromEnv: an empty GITEA_TOKEN_FILE is off", () => {
  assert.equal(loadServerConfigFromEnv({ GITEA_URL, GITEA_TOKEN: "tok_env", GITEA_TOKEN_FILE: "" }).giteaToken, "tok_env");
});
