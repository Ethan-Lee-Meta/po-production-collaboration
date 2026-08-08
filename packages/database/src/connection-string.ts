export interface PostgresConnectionParts {
  database: string;
  host: string;
  password: string;
  port: number;
  username: string;
}

/**
 * Builds a PostgreSQL URI from raw credentials without requiring operators to
 * manually percent-encode reserved URI characters in a database password.
 */
export function createPostgresConnectionString(
  parts: PostgresConnectionParts,
): string {
  const url = new URL("postgresql://localhost");
  url.hostname = parts.host;
  url.port = parts.port.toString();
  url.pathname = `/${encodeURIComponent(parts.database)}`;
  url.username = encodeURIComponent(parts.username);
  url.password = encodeURIComponent(parts.password);
  return url.toString();
}
