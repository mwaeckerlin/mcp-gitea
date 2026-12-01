import { readFileSync } from "node:fs";

export type ReadTextFile = (path: string) => string;

const readUtf8: ReadTextFile = (path) => readFileSync(path, "utf8");

function unreadableReason(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT") return "it does not exist";
  if (code === "EACCES" || code === "EPERM") return "the server has no permission to read it";
  if (code === "EISDIR") return "it is a directory";
  return error instanceof Error ? error.message : String(error);
}

/**
 * Returns the token unchanged, or refuses it when a line break or another
 * control character stands inside it. Node refuses such a value in the
 * Authorization header with a message that quotes the whole value, and that
 * message would reach the agent; `subject` names where the token came from,
 * never the token itself.
 */
function withoutControlCharacters(token: string, subject: string): string {
  const inside = token.match(/[\u0000-\u001f\u007f]/)?.[0];
  if (inside !== undefined) {
    throw new Error(`${subject} holds ${inside === "\n" || inside === "\r" ? "a line break" : "a control character"} inside the token`);
  }
  return token;
}

/**
 * Returns the token from `variable`, or from the file that `fileVariable`
 * names, typically a Docker secret under /run/secrets; undefined when neither
 * is set. Spaces and line breaks around the token are removed. Both set, a file
 * that is missing, unreadable or empty, or a line break or another control
 * character inside the token prevents the server from starting.
 */
export function loadToken(
  env: NodeJS.ProcessEnv,
  variable: string,
  fileVariable: string,
  readFile: ReadTextFile = readUtf8
): string | undefined {
  const direct = env[variable]?.trim() || undefined;
  const path = env[fileVariable]?.trim() || undefined;

  if (direct !== undefined && path !== undefined) {
    throw new Error(`${variable} and ${fileVariable} are both set; set only one of them`);
  }
  if (path === undefined) {
    return direct === undefined ? undefined : withoutControlCharacters(direct, variable);
  }

  let content: string;
  try {
    content = readFile(path);
  } catch (error: unknown) {
    throw new Error(`${fileVariable} names ${path}, which cannot be read: ${unreadableReason(error)}`);
  }

  const token = content.trim();
  if (token.length === 0) {
    throw new Error(`${fileVariable} names ${path}, which is empty`);
  }
  return withoutControlCharacters(token, `${fileVariable} names ${path}, which`);
}
