/**
 * The host and port the server listens on. The server and the health check of
 * the image read them through this one rule, so the check asks where the
 * server listens.
 */
export function effectiveListenAddress(env: NodeJS.ProcessEnv = process.env): { host: string; port: number } {
  const host = env.MCP_GITEA_HOST?.trim() || "0.0.0.0";
  const port = Number.parseInt(env.MCP_GITEA_PORT?.trim() || "4000", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("MCP_GITEA_PORT must be an integer between 1 and 65535");
  }
  return { host, port };
}

/** the address the health check asks: where the server listens, a wildcard host as its loopback address */
export function healthUrl(env: NodeJS.ProcessEnv = process.env): string {
  const { host, port } = effectiveListenAddress(env);
  const target = host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "[::1]" : host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${target}:${port}/healthz`;
}
