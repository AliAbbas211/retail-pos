export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    // Only names the setting, never its value: the logs must not leak passwords or secrets.
    super(`Bad configuration: ${problems.join('; ')}`);
    this.name = 'ConfigError';
  }
}

export interface Config {
  databaseUrl: string;
  jwtSecret: string;
  port: number;
  host: string;
  /** Extra origins (besides the API's own) a browser may call this API from, e.g. a separately-hosted admin panel. */
  allowedOrigins: string[];
}

const MIN_SECRET_LENGTH = 32;

/** Reads settings from environment variables (set in Easypanel, never in the code). */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];

  const databaseUrl = env.DATABASE_URL ?? '';
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) problems.push('DATABASE_URL must be a postgresql:// address');

  const jwtSecret = env.JWT_SECRET ?? '';
  if (jwtSecret.length < MIN_SECRET_LENGTH) problems.push(`JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);

  let port = 3000;
  if (env.PORT !== undefined && env.PORT !== '') {
    port = Number(env.PORT);
    if (!/^\d+$/.test(env.PORT) || port < 1 || port > 65535) problems.push('PORT must be a whole number from 1 to 65535');
  }

  if (problems.length > 0) throw new ConfigError(problems);
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
  return { databaseUrl, jwtSecret, port, host: env.HOST || '0.0.0.0', allowedOrigins };
}
