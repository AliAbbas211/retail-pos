import { defineConfig } from 'vitest/config';

/**
 * The same HTTP tests, run against the PHP + MySQL backend (apps/api-php) over real HTTP.
 * Needs: php (8.1+, pdo_mysql) and mariadb-server on this machine.   npm run test:php -w @retail-pos/api
 */
export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup-php.ts'],
    include: ['test/*.api.test.ts', 'test/conformance/**/*.test.ts'],
    exclude: ['test/health.api.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
