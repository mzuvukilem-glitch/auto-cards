// Creates an account, or gives one a new temporary password, from the command line. This is how the first accounts are made
// when they are not set with BOOTSTRAP_* settings, and how access is recovered if the only administrator is locked out.
// Usage: npm run user:create -- <username> <superuser|admin|user> ["Display name"]
//        npm run user:reset  -- <username>
// Each prints a temporary password once. The person chooses their own at first sign-in.
import type { DatabaseSync } from 'node:sqlite';
import type { Role } from '../../shared/types.ts';
import { dbPath } from './config.ts';
import { openDb } from './db.ts';
import { createUserStore, generatePassword, hashPassword, ROLES, validUsername } from './users.ts';

const USAGE = 'Usage: user.ts create <username> <superuser|admin|user> ["Display name"]\n       user.ts reset <username>';

/** Runs one command against the database and returns what to print. Throws an Error with a message for the person on a mistake. */
async function runUserCommand(db: DatabaseSync, args: string[]): Promise<string> {
  const [command, username, role, ...name] = args;
  const users = createUserStore(db);
  const temporary = generatePassword();
  if (command === 'create' && username && ROLES.includes(role as Role)) {
    const made = users.create({
      username: validUsername(username),
      displayName: name.join(' ').trim() || username,
      role: role as Role,
      passwordHash: await hashPassword(temporary),
      mustChangePassword: true,
      assignments: [],
    });
    return `Created ${made.username} (${made.role}).\nTemporary password: ${temporary}\nThey choose their own password at first sign-in.`;
  }
  if (command === 'reset' && username) {
    const found = users.findByUsername(username);
    if (!found) throw new Error(`There is no user "${username}".`);
    users.setPassword(found.id, await hashPassword(temporary), true);
    return `New temporary password for ${found.username}: ${temporary}\nThey choose their own password at next sign-in.`;
  }
  throw new Error(USAGE);
}

const db = openDb(dbPath());
try {
  console.log(await runUserCommand(db, process.argv.slice(2)));
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  db.close();
}
