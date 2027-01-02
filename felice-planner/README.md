# SoireeHQ

A web app for planning and reporting the weekly event costs of two sister companies, **Felice** and **Alur**.

* Each company has its **own** weekly planner, recurring costs, dashboard, reports, comparisons and Excel import/export.
* An admin can **add and delete organisations** in the app, with a logo and colours; a deletion needs the name typed and saves a copy first, so it can be undone from Backup & restore.
* A **master view** combines all companies for a single dashboard, combined reports and an organisation-vs-organisation comparison. It is read-only.
* Every headline act and host is captured with a **rate and a rider cost**; the totals always add up.
* It started as an Excel workbook (the "weekly planner"). The app reproduces that workbook's figures to the cent, and explains where the old sheet's own totals were wrong.

![Architecture overview](docs/architecture.svg)

## What you can do

| | |
|---|---|
| **Plan** | Add weeks and record each cost line by category: headline acts, resident DJs, rider costs, standard costs, physical marketing, social media, hosts and promoters, other. |
| **Recur** | Keep a list of standing costs per company that is added to every new week, and edit it at any time. |
| **See** | A dashboard per company with key figures, monthly and weekly charts, the category split, and top acts and hosts. Default view: the last 12 months. |
| **Report** | Month-by-month or week-by-week breakdowns, top spend by name, export to Excel. |
| **Compare** | Month vs month, week vs week, and (master view) Felice vs Alur. |
| **Plan vs actual** | Import each week's actual spend from the expense workbook (one tab is one week, section totals only) and see planned against actual, per company and combined, on a report and on the dashboards. |
| **Budget model** | The average planned week and the same week moved up or down by a percentage: overall cost for the week and its breakdown by category. Saved per company, shown on the dashboards, combined in the master view, and downloadable as an Excel report. |
| **Lump sums** | Set aside a lump sum for a week's Resident DJs and Hosts & Promoters; the rates booked are taken off it so you can see how far under or over you are. Shown on the weekly planner, the dashboards and the reports, per company and combined, and in the Excel export. |
| **Hosts & promoters import and payments** | Import hosts and promoters (rate, rider cost, notes) from Excel or CSV into a week or the recurring list, in the order of the file, and generate a batched payment schedule with an Excel download, like the resident DJs. Each week's schedule can be downloaded as a tab for that month's Google Sheet (resident DJs and hosts kept in separate files), with a button that also opens Google Sheets. The app never connects to Google, so there are no credentials. |
| **Combine** | A master dashboard and combined reports across both companies, with each company's share. |
| **Import / export** | Load the original planner workbook or an earlier export, with a preview and warnings; download reports as Excel. **Every import has a downloadable template with examples** (planned weeks, original planner layout, resident DJs as Excel or CSV, rider prices, actual expenditure). |
| **Rider calculator** | Keep a rider price list (cost incl VAT, import it from the Rider Calc workbook), then work out the total rider cost of each headline act and host from the items asked for. The total becomes that booking's rider cost. |
| **Resident DJs** | Add each DJ to a week with their rate, or import a list (Excel or CSV). The Resident DJs cost comes from the DJs. A payment schedule groups the week's DJs in batches of 5, and a report shows how often each DJ was booked per month. |

## Quick start

You need **Node.js 24 or newer**.

**Where it runs.** The server runs on Windows, macOS and Linux. The web app runs in any current browser, including Safari on iPhone and iPad, and Chrome or Edge on Windows, Linux and Android. The commands below are the same in every shell. For phones and tablets see [Using it on a phone or tablet](docs/operations.md#using-it-on-a-phone-or-tablet-iphone-ipad-android).

```bash
cd felice-planner
npm install
npm run setup     # creates server/.env with a random session secret
npm run user:create -w server -- owner superuser   # the first accounts: prints a temporary password
npm run user:create -w server -- keeper admin
npm run dev       # then open http://localhost:5173
```

Sign in with the username and the temporary password the command printed. You are asked to choose your own password straight away. There are three kinds of account: a **super user** (sees and changes everything in every organisation), an **admin** (looks after users, organisations and backups, and sees no figures) and **normal users** (only the organisations they are given, with view-only or full access). See the [user guide](docs/user-guide.md#1-signing-in).

For a single-process run: `npm run build`, then `npm start`, and open <http://127.0.0.1:4000>.

To load the original planner workbook into Felice:

```bash
npm run seed -- --file "../../calc/Weekly Planner - April - Dec.xlsx" --year 2026 --org felice
```

## Documentation

| Document | For | Contents |
|---|---|---|
| [User guide](docs/user-guide.md) | People using the app | Every screen, step by step, and common tasks. |
| [Architecture](docs/architecture.md) | Developers and reviewers | Building blocks, data model, key flows, security model, design decisions, limitations. Diagram: [architecture.svg](docs/architecture.svg). |
| [API reference](docs/api.md) | Developers | Every endpoint with request and response examples. |
| [Operations guide](docs/operations.md) | Whoever runs it | Setup, configuration, backups and restore, upgrades, sharing safely, **moving to another machine (Windows)**, troubleshooting, project layout. |
| [Railway guide](docs/railway.md) | Whoever deploys it | Running it on the internet from one Railway service with a volume: settings, staging checks, moving the data, backups, rollback, limits. |

## Technology

| Layer | Choice |
|---|---|
| Web app | React 19, TypeScript, Vite, React Router, Recharts |
| API | Node.js 24+, Express 5, TypeScript run natively (no server build step) |
| Database | SQLite through Node's built-in `node:sqlite` (one file) |
| Excel | ExcelJS |
| Security | helmet, signed session cookie, CSRF header, rate-limited sign-in |
| Tests | Node's built-in test runner for the server (276 tests) and Vitest with Testing Library for the web app (441 tests), at 100% coverage |

All dependency versions are pinned exactly, and `npm audit` reports no vulnerabilities.

## Project layout

```
felice-planner/
├── docs/       documentation and the architecture diagram
├── shared/     cost categories and the API contract, used by both sides
├── server/     API, database, reports, Excel, tests
└── web/        the React app
```

See the [operations guide](docs/operations.md#13-project-layout) for the full file list.

## Checks

```bash
npm run typecheck      # server, web and shared code
npm test               # server (486 tests) and web (679 tests)
npm run test:coverage  # the same, failing unless statements, branches, functions and lines are all 100%
npm run build          # production build of the web app
```

## Security at a glance

* Everyone signs in with their own username and password (stored as a salted hash, at least 12 characters). A normal user sees only the organisations an admin gave them, and view-only users cannot change anything: the server refuses it, not just the screen. Admins manage accounts but see no figures; only a super user sees the combined pages.
* The app listens on `127.0.0.1` only by default. Put HTTPS in front of it before sharing it, and set `COOKIE_SECURE=true`.
* Keep `server/.env` and `server/data/` private; both are excluded from version control.

Details are in the [architecture](docs/architecture.md#6-security-model) and [operations](docs/operations.md#9-sharing-the-app-on-a-network) documents.
