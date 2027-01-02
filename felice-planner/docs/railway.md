# Running the planner on Railway

One Railway service runs the Docker image built from this folder. The container serves the API and the web app on one port. The database is a SQLite file on a Railway volume mounted at `/data`.

```
Browser --HTTPS--> Railway edge --HTTP--> container (Node 24, Express)
                                               |
                                      volume at /data
                                      planner.db, backups/
```

Diagrams: [architecture-diagrams.html](architecture-diagrams.html) (open it in a browser).

## What is already in the repository

| File | Purpose |
|------|---------|
| `Dockerfile`, `.dockerignore` | Builds the web app, installs production dependencies only, starts `node src/index.ts` as the main process so it receives the stop signal and closes the database cleanly. |
| `.nvmrc` | Node 24, the version the image uses. |
| `GET /api/health` | The health check. No sign-in; answers `{"ok":true}` or `503`. |
| `TRUST_PROXY`, `BACKUP_DIR` | New settings, described in the [operations guide](operations.md#4-configuration). |
| Sign-in brake | After 50 wrong passwords from any addresses within 5 minutes, every sign-in attempt is refused until the 5 minutes pass. The existing limit of 5 wrong passwords per address (15 minutes) still applies. |
| `../.github/workflows/felice-planner-ci.yml` | Typecheck, tests with the 100% coverage gate on Node 24 and 26, and a Docker build. |
| `../.github/dependabot.yml` | Weekly update pull requests for npm, the Docker base image and GitHub Actions. |

There is **no `railway.json`**. Railway has deprecated config files for new services (see [Railway's notice](https://docs.railway.com/config-as-code)), so the deploy settings below are set in the Railway dashboard.

## Set it up (about an hour)

Do this on a **staging** environment first, with fake data.

1. **Create the project.** Railway needs a paid plan for volumes (Hobby, about $5 a month). Create a project with two environments: `staging` and `production`.
2. **Add the service from GitHub.** Pick the repository, then in the service **Settings**:
   * **Root Directory:** `felice-planner`. Railway finds the `Dockerfile` there by itself.
   * **Branch:** `staging` for the staging environment, `main` for production.
   * **Wait for CI:** on, so a push only deploys after the checks pass.
3. **Add a volume** mounted at `/data`. SQLite is a file: without a volume it is deleted on every deploy.
4. **Set the variables** (generate the two secrets with the commands below; use different values in each environment):

   | Variable | Value |
   |----------|-------|
   | `HOST` | `0.0.0.0` |
   | `DB_PATH` | `/data/planner.db` |
   | `BACKUP_DIR` | `/data/backups` |
   | `COOKIE_SECURE` | `true` |
   | `TRUST_PROXY` | `1` |
   | `BOOTSTRAP_SUPERUSER_USERNAME`, `BOOTSTRAP_SUPERUSER_PASSWORD` | The first super user and a temporary password (20 or more random characters). Used only while there are no users. |
   | `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_PASSWORD` | The first admin, the same way. |
   | `SESSION_SECRET` | 64 random characters |

   Do not set `PORT`: Railway supplies it and the app reads it.

   ```sh
   openssl rand -base64 24   # each BOOTSTRAP_*_PASSWORD
   openssl rand -hex 32      # SESSION_SECRET
   ```
5. **Deploy settings:** health check path `/api/health`; restart policy "on failure"; **one replica** (a volume cannot be shared and SQLite allows one writer).
6. **Generate a domain** under Networking. Railway adds HTTPS.
7. **Set a usage limit and an alert** in the billing settings.

The container runs as root. Railway mounts volumes as root, so a non-root user could not write to `/data` unless `RAILWAY_RUN_UID=0` is set, which makes the process root anyway.

## Check staging before real data moves

* The sign-in page loads over HTTPS and `https://<domain>/api/health` shows `{"ok":true}`.
* Sign in, add a week, a DJ and a host, import a sample file, download a payment schedule and a Google Sheets file.
* **Redeploy and restart:** the data is still there.
* **Throttle:** five wrong passwords from one network are refused on the sixth, and a second network is not affected. This proves `TRUST_PROXY=1` works.
* **Backup and restore:** download a backup, restore it, then check the `before-restore-…` file is still in `/data/backups` after a redeploy.
* **Large files:** upload a 10 MB expense workbook and restore a backup of about 50 MB. Railway's request limits are not confirmed, so test this.
* The logs contain no passwords or personal data.

## Move the real data

1. Stop editing in the local app. On its **Backup & restore** page, download a backup and keep a second copy elsewhere.
2. Open production, sign in and use **Restore from a backup** with that file.
3. Compare the counts the restore screen shows with the local app, and spot-check three weeks, a payment schedule and a report.
4. Keep the local app stopped but intact for two weeks.

## Running it

| Task | How often |
|------|-----------|
| Uptime monitor on `/api/health` with email or phone alerts (UptimeRobot, Better Stack or similar) | Set up once |
| **Download a backup and store it outside Railway.** The volume is one disk. | Weekly |
| Restore a backup into staging to prove it works | Monthly |
| Merge Dependabot pull requests after CI passes | As they arrive |
| Change `SESSION_SECRET` (this signs everyone out) | Every few months, and when someone who knew it leaves |
| Review the list of users: disable or delete people who have left, check who is a super user or admin | Monthly |
| Look at Railway logs and usage | Monthly |

## If something goes wrong

| Situation | What to do |
|-----------|-----------|
| Bad deploy | Redeploy the previous deployment in Railway. The data is on the volume and is not affected. |
| Wrong restore or bad data change | Restore the `before-restore-…` file from `/data/backups`, or the latest backup kept elsewhere. |
| Volume lost | Create a new volume, mount it at `/data`, and restore the latest backup kept elsewhere. |
| Locked out after attacks | The brake lifts by itself after 5 minutes. |
| Railway outage | Run the local copy for the day after restoring the latest backup into it. |

## Know these limits

* **Accounts protect the data on the public internet.** Passwords need 12 characters or more, are stored as salted scrypt hashes and are never in a backup file. There is no email, no forgotten-password link and no two-step sign-in: an admin resets passwords, and anyone who learns a password can sign in as that person. Keep super users and admins few.
* **The global brake can be used against you.** Someone who sends 50 wrong passwords blocks every sign-in, including yours, for 5 minutes, and can repeat it. Five wrong passwords for one username also lock that username for 15 minutes. This protects the passwords at the cost of availability.
* **Remove the `BOOTSTRAP_*` passwords from the variables once the first people have signed in and chosen their own.** They do nothing once users exist, but they should not sit there.
* **Backups hold no accounts.** If the volume is lost, restore the data from a backup, then create the first accounts again (`BOOTSTRAP_*`) and have the admin re-add everyone and their access.
* **`TRUST_PROXY` must match reality.** Set to `1` with no proxy in front, a visitor can pick their own address and avoid the per-address limit. Set to `0` behind Railway, everyone looks like one address.
* **A redeploy restarts the only instance**, so the app is unavailable for a short time. Deploy outside working hours.
* The image was built and run locally on Node 24 with a volume. A real Railway deployment has not been done yet.
