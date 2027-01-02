// Creates server/.env with a random session secret. People sign in with their own accounts (see user.ts).
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Usage: npm run setup                    (creates server/.env)
//        npm run setup -- "<file>"        (creates the settings file somewhere else)
const custom = process.argv[2];
const envPath = custom ? resolve(custom) : resolve(import.meta.dirname, '../.env');
const label = custom ? envPath : 'server/.env';

if (existsSync(envPath)) {
  console.log(`${label} already exists. Edit it to change the secret or other settings.`);
  process.exit(0);
}

const secret = randomBytes(48).toString('base64url');

writeFileSync(
  envPath,
  [
    '# SoireeHQ settings. Keep this file private.',
    'PORT=4000',
    'HOST=127.0.0.1',
    `SESSION_SECRET=${secret}`,
    'DB_PATH=./data/planner.db',
    'COOKIE_SECURE=false',
    '',
  ].join('\n'),
  { mode: 0o600 },
);

console.log(`Created ${label}`);
console.log('Next: create the first accounts. Run  npm run user:create -- <username> superuser  and again with  admin.');
console.log('Each prints a temporary password; the person chooses their own at first sign-in.');
