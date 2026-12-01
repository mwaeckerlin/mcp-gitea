import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from "@modelcontextprotocol/sdk/types.js";
import { GiteaApiClient } from "./gitea-api-client.js";
import { getOperationFamily, getToolDefinitions, listOperationMappings } from "./tools.js";
import { isToolDisabled, loadDisabledToolsFromEnv } from "./disabled-tools.js";
import { isHttpToolName, loadGatewayConfig, validateHttpToolArguments } from "./commands.js";
import { isReadonlyRpcToolName, runReadonlyRpcToolWithArguments } from "./readonly-rpc-tools.js";

const MISSING_GITEA_TOKEN_MESSAGE =
  "Gitea token is not configured. Only read-only operations (GET/HEAD) are available. Set GITEA_TOKEN or GITEA_TOKEN_FILE on the server to enable full functionality.";

type ApiClient = Pick<GiteaApiClient, "callRestByOperationId">;

/** The version of package.json, which the server reports to every MCP client. */
export const SERVER_VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

/**
 * Compares a presented token with the configured one in constant time: a
 * comparison that stops at the first differing character tells an attacker
 * through the response time how much of a guess is right. The digests have
 * one length, so the time tells nothing about the length of the token either.
 */
export function sameToken(provided: string | undefined, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return provided !== undefined && timingSafeEqual(digest(provided), digest(expected));
}

/** The token of an `Authorization: Bearer <token>` header; the scheme in any case. */
export function bearerToken(header: string | undefined): string | undefined {
  const match = header?.match(/^bearer (.*)$/i);
  return match ? match[1] : undefined;
}

function respondJson(response: ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  response.writeHead(statusCode, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

function createApiClient(giteaUrl: string, giteaToken: string | undefined): ApiClient {
  return new GiteaApiClient(giteaUrl, giteaToken);
}

export async function runToolWithArguments(
  toolName: string,
  toolArguments: unknown,
  apiClient: ApiClient,
  disabledTools: ReadonlySet<string>,
  giteaTokenConfigured: boolean = true
): Promise<string> {
  if (isToolDisabled(toolName, disabledTools)) {
    throw new McpError(ErrorCode.InvalidParams, `Tool disabled by DISABLE_TOOLS: ${toolName}`);
  }

  if (isHttpToolName(toolName)) {
    const { family, limit, offset } = validateHttpToolArguments(toolName, toolArguments);
    let allMappings = listOperationMappings(family);

    if (!giteaTokenConfigured) {
      allMappings = allMappings.filter((op) => op.method === "GET" || op.method === "HEAD");
    }

    const mappings = allMappings.slice(offset, offset + limit);
    return JSON.stringify(
      {
        total: allMappings.length,
        count: mappings.length,
        offset,
        limit,
        operations: mappings
      },
      null,
      2
    );
  }

  if (isReadonlyRpcToolName(toolName)) {
    const responseText = await runReadonlyRpcToolWithArguments(toolName, toolArguments, apiClient);
    const parsed = JSON.parse(responseText) as { operationId: string };
    return JSON.stringify(
      {
        family: getOperationFamily(parsed.operationId),
        ...parsed
      },
      null,
      2
    );
  }

  throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${toolName}`);
}

function createMcpServer(apiClient: ApiClient, disabledTools: ReadonlySet<string>, giteaTokenConfigured: boolean): Server {
  const server = new Server(
    {
      name: "mcp-gitea",
      version: SERVER_VERSION
    },
    {
      capabilities: {
        tools: {}
      }
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: getToolDefinitions(disabledTools) }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;

    try {
      const output = await runToolWithArguments(toolName, request.params.arguments, apiClient, disabledTools, giteaTokenConfigured);
      return {
        content: [{ type: "text", text: output }]
      };
    } catch (error: unknown) {
      if (error instanceof McpError && error.code === ErrorCode.InvalidParams) {
        throw error;
      }

      const message =
        error instanceof McpError
          ? error.message
          : error instanceof Error
            ? error.message
            : String(error);

      return {
        isError: true,
        content: [{ type: "text", text: message }]
      };
    }
  });

  return server;
}

async function handleMcpHttpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  apiClient: ApiClient,
  disabledTools: ReadonlySet<string>,
  giteaTokenConfigured: boolean,
  mcpAuthToken: string | undefined
): Promise<void> {
  const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

  if (requestUrl.pathname === "/healthz" && request.method === "GET") {
    if (giteaTokenConfigured) {
      respondJson(response, 200, { ok: true, status: "ready", giteaTokenConfigured: true });
    } else {
      respondJson(response, 200, {
        ok: true,
        status: "degraded",
        giteaTokenConfigured: false,
        message: MISSING_GITEA_TOKEN_MESSAGE
      });
    }
    return;
  }

  if (mcpAuthToken !== undefined) {
    const queryToken = requestUrl.searchParams.get("token") ?? undefined;
    const providedToken = bearerToken(request.headers["authorization"]) ?? queryToken;

    if (!sameToken(providedToken, mcpAuthToken)) {
      respondJson(response, 401, { error: "unauthorized", message: "Valid MCP_AUTH_TOKEN required" });
      return;
    }
  }

  if (requestUrl.pathname !== "/") {
    respondJson(response, 404, { error: "not_found", message: "Unknown endpoint" });
    return;
  }

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });
  const server = createMcpServer(apiClient, disabledTools, giteaTokenConfigured);

  try {
    await server.connect(transport);
    await transport.handleRequest(request, response);
  } finally {
    await transport.close();
    await server.close();
  }
}

export async function main(): Promise<void> {
  const config = loadGatewayConfig();
  const disabledTools = loadDisabledToolsFromEnv();
  const apiClient = createApiClient(config.giteaUrl, config.giteaToken);
  const giteaTokenConfigured = Boolean(config.giteaToken);

  if (!giteaTokenConfigured) {
    console.warn(`Warning: ${MISSING_GITEA_TOKEN_MESSAGE}`);
  }

  if (config.mcpAuthToken) {
    console.error("MCP authentication enabled via MCP_AUTH_TOKEN");
  }

  const httpServer = createServer((request, response) => {
    void handleMcpHttpRequest(request, response, apiClient, disabledTools, giteaTokenConfigured, config.mcpAuthToken).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`HTTP request handling failed: ${message}`);

      if (!response.headersSent) {
        respondJson(response, 500, {
          error: "internal_error",
          message: "Internal server error"
        });
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(config.port, config.host, () => resolve());
  });

  console.error(`MCP Gitea listening on http://${config.host}:${config.port}`);
}

const entryPoint = process.argv[1];
const isDirectRun = typeof entryPoint === "string" && pathToFileURL(entryPoint).href === import.meta.url;

if (isDirectRun) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Failed to start server: ${message}`);
    process.exit(1);
  });
}
