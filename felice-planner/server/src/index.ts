import { createApp } from './app.ts';
import { backupDir, dbPath, loadServerConfig, type ServerConfig } from './config.ts';
import { openDb } from './db.ts';
import { bootstrapUsers, createUserStore } from './users.ts';

function readConfig(): ServerConfig {
  try {
    return loadServerConfig();
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}

const cfg = readConfig();
const db = openDb(dbPath());
try {
  for (const made of await bootstrapUsers(db, process.env)) console.log(`Created account ${made}. They choose their own password at first sign-in.`);
} catch (err) {
  console.error(`Could not create the first accounts: ${(err as Error).message}`);
  process.exit(1);
}
if (createUserStore(db).count() === 0) {
  console.warn('There are no accounts, so nobody can sign in. Run "npm run user:create -- <username> superuser" (see the operations guide).');
}
const server = createApp(cfg, db, undefined, backupDir()).listen(cfg.port, cfg.host, () => {
  console.log(`SoireeHQ API listening on http://${cfg.host}:${cfg.port}`);
});

const shutdown = () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
