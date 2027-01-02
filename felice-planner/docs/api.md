# API reference

The web app is the main client, but the API is plain JSON over HTTP and can be used from scripts.

* **Base path:** `/api`
* **Format:** JSON requests and responses, except the Excel upload (raw bytes) and Excel downloads.
* **Money:** amounts are in **rand** as numbers with up to two decimals (`1500.5`). They are stored internally as whole cents.
* **Periods:** months are written `YYYY-MM`. Periods are limited to 60 months, and `from` must not be after `to`. On the report endpoints (`/reports/…`, `/master/…`, `/budget`) and on `GET /weeks` and `GET /actuals`, either end may instead be a **week**, written `YYYY-MM-W2` (week 1 to 5): a `from` of `2026-03-W2` starts at the beginning of week 2 of March, and a `to` of `2026-04-W3` ends at the end of week 3 of April, so a period can be a run of weeks. `from` of `2026-03-W3` with `to` of `2026-03-W3` is a single week. A week outside 1 to 5 is a `400`. Reports echo `from` and `to` as months.
* **Types:** the exact shapes are in [`shared/types.ts`](../shared/types.ts).

## Contents

1. [Requirements for every request](#1-requirements-for-every-request)
2. [Errors](#2-errors)
3. [Authentication](#3-authentication)
4. [Organisations](#4-organisations)
5. [Weeks](#5-weeks)
6. [Line items](#6-line-items) (including the [rider calculator](#rider-calculator) and [rider prices](#rider-prices))
7. [Recurring costs](#7-recurring-costs)
8. [Reports for one organisation](#8-reports-for-one-organisation)
   * [Backup and restore](#9a-backup-and-restore) (the whole database, not one organisation)
   * [Budget model](#9b-budget-model)
   * [Administration: users and organisations](#9c-administration-admins-only) (admins only)
9. [Import](#9-import)
   * [Import templates](#import-templates)
10. [Actual expenditure and planned vs actual](#10-actual-expenditure-and-planned-vs-actual)
11. [Master (combined) endpoints](#11-master-combined-endpoints)
12. [Cost categories](#12-cost-categories)
13. [Example session](#13-example-session)

---

## 1. Requirements for every request

| Requirement | Detail |
|---|---|
| Header `X-Requested-With: felice` | Needed on **every non-GET** request, including sign-in. Without it the answer is `403`. |
| Session cookie `fp_session` | Needed on everything except `/auth/login`, `/auth/logout` and `/auth/me`. Without a valid cookie the answer is `401`. |
| `Content-Type: application/json` | For requests with a JSON body. |

## 2. Errors

Errors are returned as `{ "error": "message" }` with a status code:

| Status | Meaning |
|---|---|
| 400 | The input is invalid (message says which field), or the action is not allowed in this scope. |
| 401 | Not signed in, or the session expired. |
| 403 | The `X-Requested-With` header is missing; **or** the account may not do this (a view-only user changing data, a non-admin on `/admin` or `/backup`, a non-super user on `/master`); **or** the person is using a temporary password (`{ "code": "password_change_required" }`); **or** sign-in to a disabled account. |
| 404 | Organisation, week, line or recurring cost not found, **or it belongs to a different organisation**, **or the person has no access to that organisation** (the answer is the same as for one that does not exist). |
| 409 | The week already exists for that organisation; a username is taken; the change would leave the app without an active super user or admin, or would disable, delete or demote yourself; or it would delete the last organisation. |
| 413 | The JSON body (over 100 kB) or upload (over 10 MB) is too large. |
| 429 | Too many failed sign-in attempts (per address, per username, or across all addresses). Try again later. |
| 500 | Unexpected server error (details are in the server log, not in the response). |

## 3. Authentication

### `POST /api/auth/login`
Body: `{ "username": "…", "password": "…" }` (the username is not case sensitive). On success returns `{ "ok": true, "user": { "id", "username", "displayName", "role", "mustChangePassword", "assignments" } }` and sets the `fp_session` cookie (HttpOnly, SameSite=Strict, 12 hours).

`401 { "error": "Incorrect username or password" }` for a wrong username or password (the same answer for both). `403` for a disabled account, said only to someone who gave the right password. `429` after 5 failures within 15 minutes for the same address or the same username, or 50 across all addresses within 5 minutes.

### `POST /api/auth/logout`
Clears the cookie. Returns `{ "ok": true }`.

### `GET /api/auth/me`
Returns `{ "authenticated": false }`, or `{ "authenticated": true, "user": { … } }` with the same `user` as sign-in. Never returns 401. It works while the person still has to choose a password, so the screen knows what to show.

### `POST /api/auth/password`

Body: `{ "currentPassword": "…", "newPassword": "…" }`. The signed-in person chooses a new password (12 to 200 characters, not containing their username, different from the current one). Returns `{ "ok": true, "user": { … } }` and a fresh cookie; every other session of theirs ends. `400` if the current password is wrong or the new one is refused (wrong guesses count towards the limit for that username, then `429`). This is the **only** call that works while `mustChangePassword` is true.

## 4. Organisations

### `GET /api/orgs`

Only the organisations the signed-in person may open, each with their `permission` (`"full"` or `"view"`). A super user gets all of them with `full`; an admin gets an empty list.

```json
[
  { "id": 1, "slug": "felice", "name": "Felice", "color": "#0b8a8f", "linkColor": "#1d4ed8", "hasLogo": false, "logoVersion": 0, "permission": "full" },
  { "id": 2, "slug": "alur",   "name": "Alur",   "color": "#5b1f52", "linkColor": null,      "hasLogo": true,  "logoVersion": 3, "permission": "view" }
]
```

Everything in sections 5 to 9 lives under **`/api/orgs/:org`**, where `:org` is the slug. An unknown slug, or one the person has no access to, answers `404 { "error": "Organisation not found" }`. With `view` permission every request other than GET answers `403 { "error": "You have view-only access to Alur" }` and changes nothing. Each organisation sees only its own data.

### `GET /api/orgs/:org/logo`

The uploaded logo (`image/png`, `image/jpeg` or `image/webp`), for anyone who may open the organisation and for admins. `404` when there is none. Add `?v=<logoVersion>` so browsers fetch a new picture after it changes.

## 5. Weeks

### `GET /api/orgs/:org/weeks`
Optional query: `from`, `to` (months). Returns weeks with their totals, oldest first.

```json
[
  {
    "id": 1, "orgId": 1, "year": 2026, "month": 11, "weekNo": 1, "notes": "",
    "byCategory": { "headline": 0, "resident": 25000, "rider": 6250, "standard": 22000,
                    "physical": 0, "social": 5000, "hosts": 0, "other": 0 },
    "total": 58250, "itemCount": 7
  }
]
```

### `POST /api/orgs/:org/weeks`
Body:
```json
{ "year": 2026, "month": 11, "weekNo": 2, "notes": "", "copyRecurring": true }
```
`weekNo` is 1 to 5. With `copyRecurring: true` the organisation's recurring costs are added as lines. Returns `201` and the week with its `items`. `409` if the week already exists.

### `GET /api/orgs/:org/weeks/:id`
Returns the week with `items` (see [line item](#line-item-shape)).

### `PATCH /api/orgs/:org/weeks/:id`
Body: `{ "notes": "…" }` (up to 1000 characters). Returns the week.

### `DELETE /api/orgs/:org/weeks/:id`
Deletes the week and all its lines. Returns `204`.

## 6. Line items

### Line item shape
```json
{ "id": 12, "weekId": 1, "category": "headline", "name": "Maphorisa",
  "amount": 40000, "riderCost": 4000, "notes": "", "isDj": false, "riderItems": 0 }
```
For `headline` and `hosts`, `amount` is the **rate** and `riderCost` is required. For every other category `riderCost` is always 0 (any value sent is ignored).

`riderItems` is how many items the [rider calculator](#rider-calculator) holds for the line. `0` means the rider cost was typed in. While it is above 0, `PUT /items/:id` must send the same `riderCost` (`400` otherwise): the cost can only change in the calculator.

`slots` (1 to 14) is the number of slots (nights) of a resident DJ line, and is `1` on every other line. `isDj` is `true` for an individual [resident DJ](#resident-djs) (`category` is `resident`). For a DJ, `rate` is the rate for **one slot** and `amount` is what the DJ is paid for the week: `rate` times `slots`. In a request that creates or changes a DJ line, `amount` (or `rate` on the DJ endpoints) is the rate for one slot, and the pay is worked out from it, and `false` for every other line, including an older lump-sum Resident DJs line. Lines created here are never DJs: use the resident DJ endpoints for those.

### `POST /api/orgs/:org/weeks/:id/items`
Body:
```json
{ "category": "headline", "name": "Maphorisa", "amount": 40000, "riderCost": 4000, "notes": "" }
```
Returns `201` and the line. Validation:

| Field | Rule |
|---|---|
| `category` | One of the [eight categories](#12-cost-categories). |
| `name` | Required, up to 200 characters. |
| `amount` | A number from 0 to 1,000,000,000. Required for headline acts and hosts. |
| `riderCost` | **Required for headline acts and hosts** (send `0` for none). A blank value answers 400. |
| `notes` | Optional, up to 1000 characters. |

### `PUT /api/orgs/:org/items/:id`
Same body as above. Replaces the line and returns it.

### `DELETE /api/orgs/:org/items/:id`
Returns `204`.

### Rider calculator

The rider cost of a **headline act or host**, worked out from the items asked for. Saving it sets that line's `riderCost` to the total, so reports and totals need no change. The prices are stored with the rider, so later changes to the price list never alter it. Other categories answer `400 "Only headline acts and hosts have a rider"`.

#### `GET /api/orgs/:org/items/:id/rider`
```json
{ "itemId": 12, "name": "Sam Deep", "total": 2034.07,
  "lines": [ { "name": "Hennessey VSOP", "unitCost": 897, "quantity": 1, "total": 897 } ] }
```
With no items saved, `lines` is empty and `total` is the line's typed-in rider cost.

#### `PUT /api/orgs/:org/items/:id/rider`
Body: `{ "lines": [ { "name": "Hennessey VSOP", "unitCost": 897, "quantity": 1 } ] }`. Replaces the whole rider and returns `{ "item": <the line>, "rider": <as above> }`.

| Field | Rule |
|---|---|
| `lines` | A list of at most 100 items. An empty list clears the rider and sets the rider cost to 0. |
| `name` | Required, up to 200 characters. |
| `unitCost` | Required, rand including VAT, 0 to 1,000,000. |
| `quantity` | A whole number from 1 to 9999. |


#### `POST /api/orgs/:org/items/:id/rider/copy`
Body: `{ "toItemIds": [12, 13] }`. Copies the rider of line `:id` onto each of those lines, replacing the rider they had, and returns the updated lines in the order given. The items are copied with the prices they have, and a typed-in rider cost is copied as typed. The lines can be in any week of the organisation. All or nothing.

| Field | Rules |
|---|---|
| `toItemIds` | A list of 1 to 100 line ids. Each must be a headline act or host of this organisation and not the source itself. |

The source must be a headline act or host that has a rider (`400` otherwise). Unknown lines, or lines of another organisation, answer `404`.

### Rider prices

Each organisation's price list of the items a rider is made of. Names are unique per organisation, ignoring capitals (`409` otherwise).

| Request | |
|---|---|
| `GET /api/orgs/:org/rider-prices` | `[ { "id": 1, "name": "Hubbly", "cost": 25 } ]`, by name. |
| `POST /api/orgs/:org/rider-prices` | Body `{ "name", "cost" }`. Returns `201` and the item. |
| `PUT /api/orgs/:org/rider-prices/:id` | Same body. Changes the item. Riders already saved are not changed. |
| `DELETE /api/orgs/:org/rider-prices/:id` | Returns `204`. |
| `POST /api/orgs/:org/rider-prices/import?dryRun=1` | The `.xlsx` or `.csv` as the **raw body**. See below. |

The import file has an **Item** column (or Beverage, Product, Name) and a **Cost** column (or Price, optionally "incl VAT"). Every sheet is searched until one has both, so the **Sheet1** tab of the Rider Calc workbook imports as it is. New items are added, listed items get the new cost, nothing is removed, a repeated item is skipped with a warning, and an item called `0` (the workbook's blank placeholder) is ignored. Returns `{ applied, rows: [{ name, cost, status: "new"|"update"|"unchanged", currentCost }], added, updated, unchanged, warnings }`.

### Lump sums
A lump sum set aside for a week's Resident DJs or Hosts & Promoters. The rates booked in the week for that category are taken off it. Rider costs are not counted, and a lump-sum Resident DJs line is ignored once individual DJs exist.

#### `PUT /api/orgs/:org/weeks/:id/allocations`
Body `{ "resident": 5000, "hosts": null }`, amounts in rand. A key that is left out is not changed; `null` clears that lump sum; `0` is a lump sum of nothing. Answers the week's lump sums: `{ "resident": 5000, "hosts": null }`. An amount that is not a number from 0 to 1,000,000,000 answers `400`. The week's lump sums are also in `GET /api/orgs/:org/weeks/:id` as `allocations`. They are deleted with the week and included in backups. There is no combined (master) version: lump sums are set one week of one organisation at a time.

#### `GET /api/orgs/:org/reports/allocations?from=2026-01&to=2026-06&groupBy=month|week` · `GET /api/master/allocations?…`
```json
{ "from": "2026-01", "to": "2026-06", "groupBy": "month",
  "rows": [ { "key": "2026-05", "label": "May 2026", "year": 2026, "month": 5, "weekNo": null,
    "resident": { "allocated": 7000, "spent": 7000, "remaining": 0, "weeks": 2, "weeksOver": 1 },
    "hosts": { "allocated": 1000, "spent": 1200, "remaining": -200, "weeks": 1, "weeksOver": 1 },
    "byOrg": { "felice": { "resident": {}, "hosts": {} } } } ],
  "totals": { "resident": {}, "hosts": {}, "byOrg": { "felice": { "resident": {}, "hosts": {} } } } }
```
`allocated` is the lump sums, `spent` the rates booked in the same weeks, `remaining` is `allocated - spent` (negative is over), `weeks` the weeks that have a lump sum, and `weeksOver` those where the rates came to more. **Only weeks that have a lump sum for that category are counted.** `groupBy=month` has a row for every month in the period; `week` has a row for each week that has a lump sum (the same week of both organisations is one row in the master report). The Excel exports (`reports/export.xlsx`, `master/export.xlsx`) carry the same figures on a **Lump sums** sheet.

### Resident DJs

Individual DJs, each with a rate, linked to one week. **The week's Resident DJs cost is the sum of its DJs.** While a week has at least one DJ, its older lump-sum `resident` lines (`isDj: false`) are not counted in any total, report, top list or export. They are not deleted: if the DJs are removed they count again.

A DJ can be in a week once, whatever the capitalisation of the name (`409 "DJ A is already booked in this week"`). A DJ line stays under `resident` (`400` if `PUT /items/:id` tries to move it). Change a DJ's rate, name or notes, or remove one, with `PUT` and `DELETE /api/orgs/:org/items/:id`.

#### `POST /api/orgs/:org/weeks/:id/resident-djs`
```json
{ "name": "DJ Alpha", "rate": 3000, "notes": "", "slots": 2 }
```
`name` is required (up to 200 characters). `rate` is required, 0 to 1,000,000,000 (`0` is allowed). `slots` is optional, a whole number from 1 to 14 (the nights the DJ plays in the week; default 1); the DJ is paid `rate` times `slots`. Returns `201` and the line (`isDj: true`, `rate`, `slots`, and `amount` = `rate` x `slots`). `PUT /items/:id` and `PUT /recurring/:id` accept `slots` too, and change it only on a DJ line (a request without `slots` leaves them alone).

#### `POST /api/orgs/:org/weeks/:id/resident-djs/import?dryRun=1`
Bulk import. Send an **`.xlsx` or `.csv`** file as the raw request body (`Content-Type: application/octet-stream`, up to 2 MB, up to 200 DJs). The file needs a header row with a **Name** (or **DJ**) column and a **Rate** (or **Fee**, **Amount**) column; **Notes** and **Slots** (or **Nights**, a whole number from 1 to 14) are optional. A title above the header is fine. CSV can use commas, semicolons or tabs. Rates can be written `1500`, `R1 500,50` or `1,500.50`.

New DJs are added, DJs already in the week get the new rate (and notes and slots, if given), and no DJ is removed. An empty or missing Slots keeps a listed DJ's slots (1 for a new DJ); a number outside 1 to 14 skips the row. Each row of the preview has `slots` and, for a DJ already listed, `currentSlots`. The DJs are put in the order of the file, ahead of any DJs that were already there but are not in it. **Importing into a week also deletes that week's lump-sum Resident DJs lines** (`category` `resident`, `isDj` false, such as the recurring Resident DJs cost copied into the week), so only the DJs make up the cost. Importing into the recurring list does not touch the recurring cost. Unreadable rows are skipped and reported in `warnings`. **A DJ listed more than once is one DJ with that many slots** (one per row, or the rows' Slots added up, up to 14; extra rows are skipped and reported): the rate is the rows' rate, or their average when they differ (reported, so the total stays the file's). All or nothing: a database error saves none.

With `dryRun=1` nothing is saved. The response is the same either way:
```json
{
  "applied": false,
  "added": 5, "updated": 1, "unchanged": 0,
  "total": 8650.5,
  "lumpSum": { "count": 1, "total": 12000 },
  "reordered": false,
  "rows": [
    { "name": "DJ Alpha", "rate": 3200, "notes": "", "status": "new", "currentRate": null },
    { "name": "Standing DJ", "rate": 950, "notes": "", "status": "update", "currentRate": 900 }
  ],
  "warnings": ["Row 8 skipped: check the rate"]
}
```
`status` is `new`, `update` or `unchanged`. `lumpSum` is what the import takes out of the week (in a preview, what it would): the number of lump-sum Resident DJs lines and what they added up to. It is always `0` for the recurring list. `reordered` is `true` when the file puts DJs that are already listed in a different order, even if no rate changes. `400` for a file with no header, no DJs, or that cannot be read.

### Hosts & promoters: import and payment schedule
#### `POST /api/orgs/:org/weeks/:id/hosts/import` · `POST /api/orgs/:org/recurring/hosts/import`
Bulk import into a week, or into the recurring list. Send an **`.xlsx` or `.csv`** file as the raw request body (up to 2 MB, up to 200 hosts). The header row needs a **Name** (or **Host**, **Promoter**) column and a **Rate** (or **Fee**, **Amount**) column; **Rider cost** (or **Rider**) and **Notes** are optional. Rates and rider costs can be written `1500`, `R1 500,50` or `1,500.50`. `?dryRun=1` previews without saving.

New hosts are added and hosts already there (matched by name, ignoring capitals) get the new rate, notes (if given) and rider cost (if given). A blank rider cost keeps the current one (0 for a new host). **A host whose rider is worked out in the rider calculator keeps that rider** (`riderKept: true`), because it can only be changed there. No host is removed. The hosts are put in the order of the file, ahead of any hosts that were already there but are not in it. Repeated names and unreadable rows are skipped and reported in `warnings`. All or nothing.

```json
{
  "applied": false,
  "added": 1, "updated": 1, "unchanged": 0,
  "total": 2700, "riderTotal": 600, "reordered": true,
  "rows": [
    { "name": "Host A", "rate": 1500, "riderCost": 600, "notes": "", "status": "new", "currentRate": null, "currentRider": null, "riderKept": false },
    { "name": "Host B", "rate": 1200, "riderCost": 0, "notes": "", "status": "update", "currentRate": 1000, "currentRider": 0, "riderKept": false }
  ],
  "warnings": []
}
```
`total` is the rates in the file and `riderTotal` the rider costs the bookings have after the import. `reordered` is `true` when the file puts hosts that are already listed in a different order, even if no rate changes. `400` for a file with no header, no hosts, or that cannot be read; `404` for an unknown week.

#### `GET /api/orgs/:org/weeks/:id/host-payment-schedule` · `GET /api/orgs/:org/weeks/:id/host-payment-schedule.xlsx`
The week's hosts and promoters in the order they were added or imported, in **batches of 5** for a bulk payment, in the same shape as the [resident DJ payment schedule](#get-apiorgsorgweeksidpayment-schedule). **Only the rates** are included; each booking's rider cost is separate. The `.xlsx` download has an empty **Paid** column, and answers `400` when the week has no hosts or promoters.

#### `GET /api/orgs/:org/months/:month/payment-schedules.xlsx` · `GET /api/orgs/:org/months/:month/host-payment-schedules.xlsx`
Payment schedules as a workbook with **a tab per week** of the month (`:month` is `YYYY-MM`), for importing into Google Sheets (**File → Import → Upload**). The first is resident DJs only and the second hosts & promoters only, so the two are never mixed. Without `?week` every week of the month that has someone to pay gets a tab; with `?week=2` (1 to 5) only that week's tab, to add to the month's spreadsheet as the weeks go by. Each tab is the same batched schedule as the week's `.xlsx` download, with an empty **Paid** column. A month or week with nobody to pay answers a workbook with a note instead of an error. The app does not connect to Google.

#### `GET /api/orgs/:org/weeks/:id/payment-schedule`
The week's DJs in the order they were added or imported (the order of the import file), in **batches of 5** for a bulk payment. Each DJ is paid their rate for one slot times their slots; rider costs are separate lines. Every row carries the `slots` and the `rate` (for one slot) that make up its `amount`.
```json
{
  "weekId": 1, "label": "November 2026 W1", "batchSize": 5, "count": 6, "total": 9700.5,
  "batches": [
    { "batchNo": 1, "total": 8700.5, "payments": [{ "no": 1, "name": "DJ Alpha", "amount": 3200, "notes": "", "slots": 2, "rate": 1600 }] },
    { "batchNo": 2, "total": 1000, "payments": [{ "no": 6, "name": "DJ Foxtrot", "amount": 1000, "notes": "", "slots": 1, "rate": 1000 }] }
  ]
}
```
A week with no DJs returns `count: 0` and no batches. `no` runs across the whole schedule.

#### `GET /api/orgs/:org/weeks/:id/payment-schedule.xlsx`
The same schedule as an Excel file: one block per batch with a batch total, a grand total, and an empty **Paid** column. `400` if the week has no resident DJs.

## 7. Recurring costs

The standing costs added to every new week when `copyRecurring` is true. Editing them changes **new weeks only**.

### `GET /api/orgs/:org/recurring`
Returns lines in the same shape as a line item (without `weekId`).

### `POST /api/orgs/:org/recurring` · `PUT /api/orgs/:org/recurring/:id` · `DELETE /api/orgs/:org/recurring/:id`
Same body and validation as line items. Only categories that can recur are accepted; `headline` and `other` answer `400 "That category cannot be a recurring cost"`.

### `POST /api/orgs/:org/recurring/resident-djs` · `POST /api/orgs/:org/recurring/resident-djs/import?dryRun=1`
Standing resident DJs, with the same bodies, file format and responses as the [week endpoints](#resident-djs). They are copied into every new week as that week's own DJs (`isDj: true`), which can then be changed, removed or added to without touching the list. A DJ can be in the list once (`409`).

## 8. Reports for one organisation

All take `from` and `to` (`YYYY-MM`, required).

### `GET /api/orgs/:org/reports/summary?from=…&to=…&groupBy=month|week`
`groupBy` defaults to `month`. Months with no data are included as empty rows.

```json
{
  "from": "2026-01", "to": "2026-12", "groupBy": "month",
  "rows": [
    { "key": "2026-11", "label": "Nov 2026", "year": 2026, "month": 11, "weekNo": null, "weekId": null,
      "weeks": 2, "total": 117000,
      "byCategory": { "headline": 0, "…": 0 },
      "byOrg": { "felice": 117000 } }
  ],
  "totals": {
    "byCategory": { "…": 0 }, "total": 117000, "weeks": 2,
    "byOrg": { "felice": { "byCategory": { "…": 0 }, "total": 117000, "weeks": 2 } }
  }
}
```

### `GET /api/orgs/:org/reports/top?from=…&to=…&category=headline&limit=10`
Spend by name (case-insensitive), highest first. `limit` is 1 to 100.
```json
[ { "name": "Maphorisa", "total": 80000, "riderTotal": 4000, "count": 2 } ]
```
`total` is the sum of rates (or costs); `riderTotal` is the sum of rider costs.

### `GET /api/orgs/:org/reports/dj-slots?from=…&to=…`
How many slots each resident DJ played in the period, and in how many weeks. A slot is one night, as entered on the DJ's line (`slots`, default 1). Names are matched without regard to capitalisation. Most slots first, then most weeks, then by name. `from` and `to` may be months or weeks (see the Periods note at the top of this page).
```json
{
  "from": "2026-11", "to": "2026-12",
  "rows": [
    { "name": "DJ Alpha", "slots": 7, "weeks": 4, "byOrg": { "felice": { "slots": 7, "weeks": 4 } } }
  ],
  "totals": { "slots": 7, "weeks": 4, "djs": 1, "byOrg": { "felice": { "slots": 7, "weeks": 4, "djs": 1 } } }
}
```
`weeks` is the weeks a DJ was booked in. `totals.djs` is the number of DJs with at least one slot. `byOrg` always has an entry for every organisation in the report, with zeros when it has none.

### `GET /api/orgs/:org/reports/resident-bookings?from=…&to=…`
How many times each resident DJ was booked in each month. **One booking is one week a DJ is on.** Names are matched without regard to capitalisation. Lump-sum Resident DJs lines have no names and are not counted. Most booked first, then by name.
```json
{
  "from": "2026-11", "to": "2026-12",
  "months": [{ "key": "2026-11", "label": "Nov 2026" }, { "key": "2026-12", "label": "Dec 2026" }],
  "rows": [
    { "name": "Zed", "bookings": 4, "paid": 5006,
      "byMonth": { "2026-11": { "bookings": 3, "paid": 3006 }, "2026-12": { "bookings": 1, "paid": 2000 } } }
  ],
  "totals": { "bookings": 4, "paid": 5006, "byMonth": { "2026-11": { "bookings": 3, "paid": 3006 } } }
}
```
`paid` is the DJ's rates added up. Months with no booking are left out of `byMonth`.

### `GET /api/orgs/:org/reports/compare?mode=month&a=2026-05&b=2026-06`
### `GET /api/orgs/:org/reports/compare?mode=week&a=<weekId>&b=<weekId>`
Returns two sides to compare:
```json
{
  "mode": "month",
  "a": { "key": "2026-05", "label": "May 2026", "weeks": 5, "total": 916623.88,
         "byCategory": { "…": 0 },
         "headliners": [ { "name": "Act", "amount": 20000, "riderCost": 1000, "week": "May 2026 W1" } ] },
  "b": { "…": "same shape" }
}
```

### `GET /api/orgs/:org/reports/export.xlsx?from=…&to=…&groupBy=month|week`
Downloads an Excel file: a **Summary** sheet (period rows, categories, totals) and a **Line Items** sheet (one row per line, importable again). A **Resident DJ** column holds `Yes` for individual resident DJs, so importing the file again keeps them as DJs. A lump-sum Resident DJs line that is not being counted (because the week has DJs) is left out, so the file adds up to the report.

## 9a. Backup and restore

These cover the **whole database** (every organisation), so they are not under `/api/orgs/:org`. They are for **admins only** (`403` for anyone else). A backup file leaves out the users and their passwords, and a restore never changes who can sign in.

### `GET /api/backup`
Returns a consistent copy of the database as one SQLite file (`application/octet-stream`, `Content-Disposition: attachment; filename=planner-backup-<date>.db`, `Cache-Control: no-store`). Safe while the app is in use.

### `POST /api/backup/restore?dryRun=1`
The backup file as the **raw request body**. With `dryRun=1` it only checks the file and changes nothing. Without it, the current data is saved to `server/backups/before-restore-<date and time>.db` and then replaced with the file's, all or nothing. Both answer:

```json
{ "applied": false,
  "current": { "orgs": [ { "slug": "felice", "name": "Felice", "weeks": 9, "lines": 80, "recurring": 3, "riderPrices": 12, "actualWeeks": 4, "latestWeek": "July 2026 W1" } ] },
  "backup":  { "orgs": [ { "slug": "felice", "name": "Felice", "weeks": 7, "lines": 60, "recurring": 3, "riderPrices": 12, "actualWeeks": 4, "latestWeek": "May 2026 W2" } ] },
  "safetyCopy": null }
```

`applied` is `true` and `safetyCopy` is the saved file's name once restored. `current` is always the data as it was before. A company in the file is either already here (same id and address) or not here at all, in which case the restore recreates it (this is how a deleted company is undone); a company that shares only its id or only its address with one here is a different company and the file is refused. A company added since the backup was made is not in the file, so `backup.orgs` lacks it and restoring empties it. A file that is empty, not a SQLite file, not the planner's, damaged (failed integrity or foreign-key check), made for a different company (an id or address that clashes), too old to be brought up to date, or that cannot be loaded answers `400` and leaves the data as it was. The upload can be up to 200 MB.

## 9. Import

### `POST /api/orgs/:org/import?year=2026&dryRun=1`
Send the `.xlsx` file as the **raw request body** (`Content-Type: application/octet-stream`). Maximum 10 MB.

| Query | Meaning |
|---|---|
| `year` | Used for the original planner layout only (it has no year). Defaults to the current year. |
| `dryRun` | `1` previews without saving. Anything else imports. |

Returns:
```json
{
  "format": "planner",
  "applied": false,
  "weeks": [ { "year": 2026, "month": 4, "weekNo": 1, "label": "Apr 2026 W1",
               "itemCount": 7, "total": 58250, "exists": false } ],
  "warnings": [ "Apr 2026 W1: planner TOTALS says R 52 000,00, the lines add up to R 58 250,00 …" ]
}
```
`format` is `"planner"` (original layout) or `"flat"` (the app's export). Importing a week **replaces** that week's lines. The whole import succeeds or fails together.

A combined export contains an `Organisation` column. When importing into one organisation, rows for other organisations are skipped and a warning gives the count.

### Import templates

Example files for every import. Each is generated on request, needs a signed-in session, and is read by the matching importer without warnings.

#### `GET /api/templates`
```json
[ { "id": "planned-weeks", "file": "planned-weeks-template.xlsx", "title": "Planned weeks (Excel)", "description": "…" } ]
```

#### `GET /api/templates/:id`
Downloads the file (`Content-Disposition: attachment`). `404` for an unknown id.

| `id` | File | Use it with |
|---|---|---|
| `planned-weeks` | `planned-weeks-template.xlsx` | [`POST /orgs/:org/import`](#post-apiorgsorgimportyear2026dryrun1): one row per cost line, the same format the app exports |
| `planner-layout` | `planner-layout-template.xlsx` | The same endpoint: the layout of the original Weekly Planner (months and WEEK columns across the top) |
| `resident-djs` | `resident-djs-template.xlsx` | `POST /orgs/:org/weeks/:id/resident-djs/import` and `POST /orgs/:org/recurring/resident-djs/import` |
| `resident-djs-csv` | `resident-djs-template.csv` | The same two endpoints, as CSV |
| `hosts` | `hosts-template.xlsx` | `POST /orgs/:org/weeks/:id/hosts/import` and `POST /orgs/:org/recurring/hosts/import` |
| `hosts-csv` | `hosts-template.csv` | The same two endpoints, as CSV |
| `rider-prices` | `rider-prices-template.xlsx` | `POST /orgs/:org/rider-prices/import` |
| `actual-expenditure` | `actual-expenditure-template.xlsx` | [`POST /orgs/:org/actuals/sheets`](#post-apiorgsorgactualssheets) and `…/actuals/import`: two example weekly tabs |

Every workbook template has a **READ ME** sheet that explains its columns.

## 9c. Administration (admins only)

Everything under `/api/admin` answers `403` to anyone who is not an admin. A password is never returned, except the temporary one, once, when it is made.

### `GET /api/admin/users`

Every user: `{ id, username, displayName, role, mustChangePassword, active, lastSignIn, created, organisations: [{ slug, permission }] }`. `role` is `superuser`, `admin` or `user`; only a `user` has `organisations`.

### `POST /api/admin/users`

Body: `{ username, displayName?, role, organisations?: [{ slug, permission: "view" | "full" }], password? }`. Without `password` the server makes one. Returns `201 { user, temporaryPassword }`; the person must choose their own at first sign-in. `400` for a bad username (3 to 60 of letters, digits and `. _ @ -`), role, permission or unknown organisation, or a weak password; `409` if the username (not case sensitive) is taken.

### `PUT /api/admin/users/:id`

Body: `{ username, displayName?, role, organisations? }`. Returns the user. A change of role or organisations ends the person's sessions; a change of name does not. `409` when it would change your own role, or demote the last active super user or admin.

### `POST /api/admin/users/:id/disable` · `POST /api/admin/users/:id/enable`

Disabling ends the person's sessions. `409` for yourself and for the last active super user or admin.

### `POST /api/admin/users/:id/reset-password`

Body (optional): `{ password }`. Returns `{ user, temporaryPassword }` and sets `mustChangePassword`; their sessions end. `409` for yourself (use `/auth/password`).

### `DELETE /api/admin/users/:id`

`204`. `409` for yourself and for the last active super user or admin.

### `GET /api/admin/organisations` · `POST /api/admin/organisations` · `PUT /api/admin/organisations/:id`

Body for the last two: `{ name, color, linkColor? }`. `name` is 2 to 60 characters; its address (`slug`) is made from it (lower case, digits and hyphens, with `-2`, `-3` added if taken) and never changes. `color` is `#rrggbb` and must be dark enough for white text on 80% of it (contrast 4.5:1); `linkColor` is optional and needs 4.5:1 on white. A new organisation works at once.

### `DELETE /api/admin/organisations/:id`

Body: `{ "confirmName": "Exact Name" }` (must equal the organisation's name; surrounding spaces are ignored). Deletes the organisation and everything in it: weeks with their lines, riders and lump sums, imported actuals, recurring costs, rider prices, the budget setting and the logo, and every person's access to it. The people who had access are signed out and can sign in again with the access they still have. First saves a copy of the whole database (without users) as `before-delete-<slug>-<date and time>.db` in the backup folder. Returns `{ "safetyCopy": "<file name>" }`. `400` when `confirmName` does not match, `404` for an unknown id, `409` for the last remaining organisation. Other organisations are not changed. To undo it, restore the saved file with `POST /api/backup/restore`: the organisation comes back with its id, data, logo and colours (but not anyone's access).

### `PUT /api/admin/organisations/:id/logo` · `DELETE /api/admin/organisations/:id/logo`

The image as the **raw request body**: PNG, JPEG or WebP, up to 1 MB, recognised by its first bytes (not by what the browser claims). `400` otherwise. Each change raises `logoVersion`.

## 9b. Budget model

The average planned week of an organisation and the same week moved by a percentage. A week counts only if something is planned in it (its total is above zero). Period figures are the planned spend itself; weekly figures are that divided by the planned weeks. Every overall figure is the categories added up.

### `GET /api/orgs/:org/budget?from=2026-01&to=2026-06[&percent=10]`
`from` and `to` are months (`YYYY-MM`). `percent` (-100 to 1000, two decimals kept) tries another percentage without saving it; without it the organisation's saved percentage is used (0 when none is saved).

```json
{ "from": "2026-01", "to": "2026-06",
  "orgs": [ { "slug": "felice", "name": "Felice", "weeks": 2, "percent": 10,
    "weekly": { "baseline": { "byCategory": { "headline": 8000, "rider": 1000, "...": 0 }, "total": 11000 },
                "adjusted": { "byCategory": { "headline": 8800, "rider": 1100, "...": 0 }, "total": 12100 } },
    "period": { "baseline": { "byCategory": { "...": 0 }, "total": 22000 }, "adjusted": { "byCategory": { "...": 0 }, "total": 24200 } } } ],
  "combined": { "weeks": 2, "percent": 10, "weekly": { "baseline": {}, "adjusted": {} }, "period": { "baseline": {}, "adjusted": {} } } }
```

With one organisation, `combined` is that organisation's own figures.

### `PUT /api/orgs/:org/budget`
Body `{ "percent": 10 }`. Saves the organisation's budget adjustment (positive raises, negative lowers; -100 lowers it to nothing) and answers `{ "percent": 10 }`. This is what the dashboards and the combined view use. A value that is not a number from -100 to 1000 answers `400`.

### `GET /api/orgs/:org/budget/export.xlsx?from=…&to=…[&percent=…]`
The report as a workbook with one sheet for the organisation: the average week and the whole period, now and adjusted, by category, with the change.

### `GET /api/master/budget?from=…&to=…[&percent=…]` · `GET /api/master/budget/export.xlsx?…`
The same for every organisation: `orgs` has one entry each, with its own saved percentage, and `combined` adds them (each organisation's own average week and own percentage, summed; `percent` is what that comes to overall). `percent` here tries one percentage for **all** organisations without saving it. The report has a `Combined` sheet (with a by-organisation table) and a sheet per organisation. Read-only: there is no `PUT` here.

## 10. Actual expenditure and planned vs actual

Actuals come from the weekly expense workbook. **One tab is one week**, and **only each section's subtotal is read**: the individual lines are never stored or compared. Actuals live in their own tables, so the plan can never change because of an import.

The sections of the sheet are compared with the plan in six **cost groups**:

| Group key | Label | Sheet section | Planned categories |
|---|---|---|---|
| `headline` | Headline Acts | HEADLINERS | `headline` |
| `resident` | Resident DJs | LOCAL DJ's | `resident` |
| `hosts` | Hosts & Promoters | HOSTS | `hosts` |
| `rider` | Rider Costs | RIDERS | `rider` |
| `standard` | Standard Costs | RESIDENTS, BOTTLE GIRLS | `standard` |
| `marketing` | Marketing & other | Miscellenious | `social` + `physical` + `other` |

A section with a heading that is not recognised is compared as `marketing`, with a warning.

### `POST /api/orgs/:org/actuals/sheets`
Send the `.xlsx` as the **raw request body** (maximum 10 MB). Lists the tabs so one can be chosen.
```json
{ "sheets": [ { "name": "29-05", "total": 217962.96, "sections": 7 } ], "suggested": "27-02" }
```
A tab with `total` 0 (for example `SUMMARY`) is empty or is not a weekly tab. `suggested` is the last tab that has data.

### `POST /api/orgs/:org/actuals/import?sheet=27-02&year=2026&month=7&weekNo=5`
Send the `.xlsx` as the raw body.

| Query | Meaning |
|---|---|
| `sheet` | The tab to read. `400` if the workbook has no such tab. |
| `year`, `month`, `weekNo` | The planned week the tab belongs to (`weekNo` 1 to 5). |
| `adjust` | Optional JSON object of section heading → amount in rand, replacing the sheet's figure. Used to take another company's costs out of the shared Miscellaneous section. The sheet's own figure is kept and the week is marked `adjusted`. |
| `dryRun` | `1` previews without saving. |

Returns:
```json
{
  "applied": true, "tab": "27-02", "year": 2026, "month": 7, "weekNo": 5,
  "total": 204418.16, "paid": 0,
  "byGroup": { "headline": 78000, "resident": 26000, "hosts": 29700, "rider": 44618.16, "standard": 23600, "marketing": 2500 },
  "sections": [ { "heading": "Miscellenious", "group": "marketing", "sheetAmount": 5000, "amount": 2500 } ],
  "planned": { "total": 194307.5, "byGroup": { "…": 0 } },
  "replaces": true, "adjusted": true,
  "warnings": []
}
```
`planned` is `null` when the week has no plan (a warning says so and the plan counts as 0). `replaces` is `true` when actuals for that week were imported before: importing again **replaces** them. Warnings also cover a section with no usable subtotal (its amounts are added up instead) and a tab total (cell D3) that disagrees with the section subtotals. A workbook that cannot be read, or a tab with no section totals, gives `400` with a clear message.

### `GET /api/orgs/:org/actuals?from=…&to=…`
The imported weeks, oldest first. Each has `id`, `year`, `month`, `weekNo`, `label` (the tab), `byGroup`, `total`, `paid` and `adjusted`. Without `from` and `to`, every imported week.

### `GET /api/orgs/:org/actuals/:id`
One imported week with its `sections` (`heading`, `group`, `amount`, `sheetAmount`, `paid`).

### `DELETE /api/orgs/:org/actuals/:id`
Removes the imported actuals of that week. The plan is untouched. Returns `204`.

### `GET /api/orgs/:org/reports/variance?from=…&to=…&groupBy=month|week`
Planned against actual. The response holds `planned` and `actual` and leaves the subtraction to you: **variance is actual minus planned**, so a positive figure is an overspend.
```json
{
  "from": "2026-07", "to": "2026-07", "groupBy": "month",
  "rows": [ { "key": "2026-07", "label": "Jul 2026", "year": 2026, "month": 7, "weekNo": null,
              "weeksPlanned": 5, "weeksCompared": 4, "weeksUnplanned": 0,
              "plannedAll": 944157.92, "planned": 745016.11, "actual": 816153.03, "paid": 0,
              "byGroup": { "headline": { "planned": 319500, "actual": 314500 } },
              "byOrg": { "felice": { "planned": 745016.11, "actual": 816153.03 } } } ],
  "totals": { "…": "the same fields as a row, without key, label, year, month and weekNo" }
}
```
**Only weeks that have actuals are compared**, so a week that has not happened yet never looks under budget. `planned` is the plan for those same weeks; `plannedAll` is the whole plan for the period, for context. A week with actuals but no plan counts against a plan of 0 and is counted in `weeksUnplanned`.

## 11. Master (combined) endpoints

These read across **all organisations** and are read-only. They are for **super users** only (`403` for everyone else). Every response includes the per-organisation breakdown, keyed by slug.

### `GET /api/master/summary?from=…&to=…&groupBy=month|week`
Same shape as the single-organisation summary, with `byOrg` filled in for every organisation. In the `week` view, the same week number in both companies is one row.

### `GET /api/master/top?from=…&to=…&category=…&limit=…`
Top spend by name across both companies.

### `GET /api/master/dj-slots?from=…&to=…`
Slots played by each resident DJ across both companies, in the [same shape](#get-apiorgsorgreportsdj-slotsfromto) as a single company's. A DJ who plays for both is one row, with the split in `byOrg`, and `totals.byOrg` has each company's slots, weeks and DJs.

### `GET /api/master/resident-bookings?from=…&to=…`
Resident DJ bookings per month across both companies, in the [same shape](#get-apiorgsorgreportsresident-bookingsfromto) as a single company's. A DJ booked by both companies in the same week counts as two bookings.

### `GET /api/master/compare?mode=org&a=felice&b=alur&from=…&to=…`
Compares two organisations over a period. `a` and `b` are slugs. `404` for an unknown slug.

### `GET /api/master/compare?mode=month&a=2026-05&b=2026-06`
Compares two combined months.

### `GET /api/master/export.xlsx?from=…&to=…&groupBy=month|week`
Combined Excel report. The Summary sheet has a total column per organisation, and the Line Items sheet has an Organisation column.

### `GET /api/master/variance?from=…&to=…&groupBy=month|week`
Planned against actual for both companies, in the [same shape](#get-apiorgsorgreportsvariancefromtogroupbymonthweek) as a single company's, with `byOrg` filled in for every organisation. Only organisations with actuals in a week are compared for that week. There is no import route here: actuals are imported into one company at a time.

## 12. Cost categories

| Key | Label | Can recur | Needs rider cost |
|---|---|:-:|:-:|
| `headline` | Headline Acts | no | **yes** |
| `resident` | Resident DJs | yes | no |
| `rider` | Rider Costs | yes | no |
| `standard` | Standard Costs | yes | no |
| `physical` | Physical Marketing | yes | no |
| `social` | Social Media | yes | no |
| `hosts` | Hosts & Promoters | yes | **yes** |
| `other` | Other | no | no |

In reports, rider costs entered on headline acts and hosts are added to the **`rider`** category, and every line's total is rate plus rider cost.

## 13. Example session

```bash
BASE=http://127.0.0.1:4000/api
H='X-Requested-With: felice'

# sign in and keep the cookie
curl -s -c jar -X POST -H "$H" -H 'Content-Type: application/json' \
     -d '{"username":"owner","password":"YOUR_PASSWORD"}' $BASE/auth/login

# add an Alur week with its recurring costs
curl -s -b jar -X POST -H "$H" -H 'Content-Type: application/json' \
     -d '{"year":2026,"month":12,"weekNo":1,"copyRecurring":true}' $BASE/orgs/alur/weeks

# add a headline act (rate and rider cost are both required)
curl -s -b jar -X POST -H "$H" -H 'Content-Type: application/json' \
     -d '{"category":"headline","name":"Maphorisa","amount":40000,"riderCost":4000}' \
     $BASE/orgs/alur/weeks/1/items

# combined monthly report for 2026 (a super user)
curl -s -b jar "$BASE/master/summary?from=2026-01&to=2026-12&groupBy=month"
```
