import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config';

const good = {
  DATABASE_URL: 'postgresql://pos:secret@db:5432/pos',
  JWT_SECRET: 'x'.repeat(32),
};

describe('loadConfig', () => {
  it('reads the settings and uses safe defaults', () => {
    expect(loadConfig(good)).toEqual({
      databaseUrl: good.DATABASE_URL,
      jwtSecret: good.JWT_SECRET,
      port: 3000,
      host: '0.0.0.0',
      allowedOrigins: [],
    });
  });

  it('reads ALLOWED_ORIGINS as a comma-separated, trimmed list', () => {
    expect(loadConfig({ ...good, ALLOWED_ORIGINS: ' https://admin.shop.pk, https://shop.pk ' }).allowedOrigins).toEqual([
      'https://admin.shop.pk',
      'https://shop.pk',
    ]);
  });

  it('takes PORT and HOST when given', () => {
    const c = loadConfig({ ...good, PORT: '8080', HOST: '127.0.0.1' });
    expect(c.port).toBe(8080);
    expect(c.host).toBe('127.0.0.1');
  });

  it('accepts postgres:// as well as postgresql://', () => {
    expect(loadConfig({ ...good, DATABASE_URL: 'postgres://u:p@h/db' }).databaseUrl).toBe('postgres://u:p@h/db');
  });

  it('refuses to start without a database', () => {
    expect(() => loadConfig({ JWT_SECRET: good.JWT_SECRET })).toThrow(ConfigError);
    expect(() => loadConfig({ ...good, DATABASE_URL: 'mysql://u:p@h/db' })).toThrow(/DATABASE_URL/);
  });

  it('refuses a short or missing JWT_SECRET (tokens could be forged)', () => {
    expect(() => loadConfig({ DATABASE_URL: good.DATABASE_URL })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ ...good, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('refuses a bad PORT', () => {
    for (const PORT of ['abc', '0', '70000', '80.5']) {
      expect(() => loadConfig({ ...good, PORT })).toThrow(/PORT/);
    }
  });

  it('lists every problem at once, and never prints the secret values', () => {
    try {
      loadConfig({ DATABASE_URL: 'bad', JWT_SECRET: 'short-secret-value', PORT: 'x' });
      expect.unreachable();
    } catch (err) {
      const e = err as ConfigError;
      expect(e.problems).toHaveLength(3);
      expect(e.message).not.toContain('short-secret-value');
      expect(e.message).not.toContain('bad');
    }
  });
});
