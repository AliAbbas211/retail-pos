// Runs a throwaway real PostgreSQL for the tests. Started by global-setup.ts as a separate process
// (PostgreSQL refuses to run as root, so the parent starts this one as an unprivileged user when needed).
import EmbeddedPostgres from 'embedded-postgres';

const [dir, port] = process.argv.slice(2);
const server = new EmbeddedPostgres({
  databaseDir: dir,
  user: 'postgres',
  password: 'pw',
  port: Number(port),
  persistent: false,
  onLog: () => {},
  onError: () => {},
});

await server.initialise();
await server.start();
console.log('READY');

const stop = async () => {
  try {
    await server.stop();
  } finally {
    process.exit(0);
  }
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
setInterval(() => {}, 1 << 30);
