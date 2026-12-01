import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { loadGiteaOperations } from "./gitea-operations.js";
import { getOperationFamily } from "./tools.js";
import { REST_TOOL_FAMILY_NAMES, type RestToolFamilyName } from "./tool-families.js";
import { effectiveListenAddress } from "./listen-address.js";
import { loadToken } from "./token-file.js";

const OPERATION_REGISTRY = new Map(loadGiteaOperations().map((operation) => [operation.operationId, operation]));
const PAGE_SIZE_KEYS = new Set(["per_page", "perPage", "first", "last", "limit", "pageSize"]);
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 30;
const MAX_OFFSET = 10000;
const DEFAULT_LIMIT = 50;

export interface ServerConfig {
  giteaToken?: string;
  mcpAuthToken?: string;
  giteaUrl: string;
  host: string;
  port: number;
  disabledTools: ReadonlySet<string>;
}

function asObject(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new McpError(ErrorCode.InvalidParams, `${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function clampPageSize(value: number): number {
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(value)));
}

function clampPagination(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => clampPagination(entry));
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (PAGE_SIZE_KEYS.has(key) && typeof entry === "number" && Number.isFinite(entry)) {
      result[key] = clampPageSize(entry);
    } else {
      result[key] = clampPagination(entry);
    }
  }

  return result;
}

function parseDisabledTools(disabledToolsValue: string | undefined): ReadonlySet<string> {
  return new Set<string>(
    (disabledToolsValue ?? "")
      .split(",")
      .map((entry: string) => entry.trim())
      .filter((entry: string) => entry.length > 0)
  );
}

// The address can carry credentials, and the error of a request built from it
// would quote it to the agent; no message repeats any part of the value
function checkGiteaUrl(giteaUrl: string): void {
  let url: URL;
  try {
    url = new URL(giteaUrl);
  } catch {
    throw new Error("GITEA_URL must be an http or https address such as https://gitea.example.com, the value is not a valid URL");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
    throw new Error("GITEA_URL must be an http or https address without credentials, query or fragment, such as https://gitea.example.com");
  }
}

export function loadServerConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const giteaToken = loadToken(env, "GITEA_TOKEN", "GITEA_TOKEN_FILE");
  const mcpAuthToken = loadToken(env, "MCP_AUTH_TOKEN", "MCP_AUTH_TOKEN_FILE");

  const giteaUrl = env.GITEA_URL?.trim();
  if (!giteaUrl || giteaUrl.length === 0) {
    throw new Error("GITEA_URL is required");
  }
  checkGiteaUrl(giteaUrl);

  const { host, port } = effectiveListenAddress(env);

  const disabledTools = parseDisabledTools(env.DISABLE_TOOLS);

  return {
    giteaToken: giteaToken && giteaToken.length > 0 ? giteaToken : undefined,
    mcpAuthToken: mcpAuthToken && mcpAuthToken.length > 0 ? mcpAuthToken : undefined,
    giteaUrl,
    host,
    port,
    disabledTools
  };
}

export function validateOperationListArguments(argumentsValue: unknown): { family?: RestToolFamilyName; limit: number; offset: number } {
  const args = argumentsValue === undefined ? {} : asObject(argumentsValue, "arguments");

  const family = args.family;
  if (family !== undefined && (typeof family !== "string" || !REST_TOOL_FAMILY_NAMES.includes(family as RestToolFamilyName))) {
    throw new McpError(ErrorCode.InvalidParams, "family must be a valid REST tool family name");
  }

  const limitRaw = args.limit;
  const offsetRaw = args.offset;

  const limit = limitRaw === undefined ? DEFAULT_LIMIT : typeof limitRaw === "number" ? clampPageSize(limitRaw) : NaN;
  const offset = offsetRaw === undefined ? 0 : typeof offsetRaw === "number" && Number.isInteger(offsetRaw) && offsetRaw >= 0 ? Math.min(offsetRaw, MAX_OFFSET) : NaN;

  if (!Number.isFinite(limit)) {
    throw new McpError(ErrorCode.InvalidParams, "limit must be a positive integer");
  }
  if (!Number.isFinite(offset)) {
    throw new McpError(ErrorCode.InvalidParams, "offset must be a non-negative integer");
  }

  return {
    family: family as RestToolFamilyName | undefined,
    limit,
    offset
  };
}

// A path value is put into the path of the request, and the URL resolves the
// segments `.` and `..`: owner `..` and repo `admin` turn
// `/repos/{owner}/{repo}/hooks` into `/admin/hooks`, the system webhooks. An
// empty value, or one with a `.` or `..` segment, also percent-encoded, is
// refused; a slash between other segments stays, because file paths carry one
function refuseUnsafePathValues(path: string, values: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(values)) {
    if (!path.includes(`{${key}}`)) {
      continue;
    }
    const decoded = String(value).replace(/%2e/gi, ".").replace(/%2f/gi, "/").replace(/%5c/gi, "\\");
    if (decoded === "" || decoded.split(/[/\\]/).some((segment) => segment === "." || segment === "..")) {
      throw new McpError(ErrorCode.InvalidParams, `parameters.${key} must not be empty and must not hold a «.» or «..» path segment`);
    }
  }
}

// `sudo` makes Gitea run the call as the named user when the token belongs to
// an administrator, and `token` or `access_token` in the query authenticate
// the call with another token than the server's; a path value of that name,
// such as {token} of userDeleteAccessToken, stays
const IDENTITY_PARAMETERS = new Set(["sudo", "token", "access_token"]);

function refuseIdentityParameters(path: string, values: Record<string, unknown>): void {
  const key = Object.keys(values).find((name) => IDENTITY_PARAMETERS.has(name.toLowerCase()) && !path.includes(`{${name}}`));
  if (key !== undefined) {
    throw new McpError(ErrorCode.InvalidParams, `parameters.${key} is not accepted: the server acts only as the user of its token`);
  }
}

export function validateRestCallArguments(toolName: RestToolFamilyName, argumentsValue: unknown): { operationId: string; parameters: Record<string, unknown> } {
  const args = asObject(argumentsValue, "arguments");
  const operationId = args.operationId;

  if (typeof operationId !== "string" || operationId.trim().length < 1) {
    throw new McpError(ErrorCode.InvalidParams, "operationId must be a non-empty string");
  }

  const operation = OPERATION_REGISTRY.get(operationId);
  if (!operation) {
    throw new McpError(ErrorCode.InvalidParams, `Unknown operationId: ${operationId}`);
  }

  const family = getOperationFamily(operationId);
  if (family !== toolName) {
    throw new McpError(ErrorCode.InvalidParams, `operationId ${operationId} is not allowlisted for tool ${toolName}`);
  }

  const rawParameters = args.parameters ?? {};
  const parameters = asObject(rawParameters, "parameters");
  refuseUnsafePathValues(operation.path, parameters);
  refuseIdentityParameters(operation.path, parameters);

  const clampedParameters = clampPagination(parameters) as Record<string, unknown>;

  if (operation.parameterNames.includes("limit") && clampedParameters.limit === undefined) {
    clampedParameters.limit = DEFAULT_PAGE_SIZE;
  }

  return {
    operationId,
    parameters: clampedParameters
  };
}
