# User guide

How to use **SoireeHQ** to plan weekly costs, keep recurring costs up to date, and report on Felice, Alur, or both together.

## Contents

1. [Signing in](#1-signing-in)
2. [Finding your way around](#2-finding-your-way-around)
3. [Weekly planner](#3-weekly-planner)
4. [Recurring costs](#4-recurring-costs)
   * [Rider prices and the rider calculator](#rider-prices-and-the-rider-calculator)
5. [Dashboard](#5-dashboard)
6. [Reports](#6-reports)
7. [Compare](#7-compare)
8. [Plan vs actual](#8-plan-vs-actual)
   * [Budget model](#budget-model)
9. [Import and export](#9-import-and-export)
10. [Master view (both companies)](#10-master-view-both-companies)
11. [Common tasks](#11-common-tasks)
12. [Good to know](#12-good-to-know)
13. [Administration: users and organisations](#13-administration-users-and-organisations)

---

## 1. Signing in

Open the app (for local use: <http://localhost:5173/> while it is running with `npm run dev`). Enter your **username** and **password** and press **Sign in**.

* The first time, you use the **temporary password** an administrator gave you. You are then asked to **choose your own**: type the temporary one as the current password, then a new one (12 characters or more, not containing your username) twice. Nothing else opens until you have done this.
* You stay signed in for 12 hours, then you are asked to sign in again.
* After 5 wrong attempts for a username, or from one device, you must wait 15 minutes.
* If the page says the account is **disabled**, an administrator has switched it off. Ask them.
* **Sign out** is at the bottom of the left menu, under your name. **Your account** there shows who you are and lets you **change your password** (type the current one first). Changing it signs you out everywhere else.
* **Forgot your password?** There is no email. Ask an administrator to **reset** it: they give you a new temporary password and you choose your own at next sign-in.

### Who can do what

| | Super user | Admin | Normal user |
|---|---|---|---|
| Sees the organisations' figures | Every organisation | No | Only the organisations they were given |
| Changes planners, recurring costs, prices, imports | Everywhere | No | Where they have **full** access; nowhere they have **view only** |
| Master dashboard and combined pages | Yes | No | No |
| Users: add, edit, assign organisations, disable, enable, reset password, delete | No | Yes | No |
| Add, change and delete organisations (name, logo, colours) | No | Yes | No |
| Backup and restore | No | Yes | No |
| Change their own password | Yes | Yes | Yes |

Each person has one role. Where you have **view-only** access, a note at the top of the page says so, and the boxes that change things are not offered: you can read everything and download exports.

## 2. Finding your way around

The left menu has two parts. What you see depends on your role (see [Who can do what](#who-can-do-what)): a super user sees everything below, a normal user sees only the organisations they were given (and no *All organisations*), and an admin sees only **Users**, **Organisations** and **Backup & restore** (section 13).

**Choose where you are working** (top of the menu):

| Choice | What it opens |
|---|---|
| **All organisations** | The master view: Felice and Alur combined, read-only. |
| **Felice** (logo) | Felice's own planner and reports. |
| **Alur** (logo) | Alur's own planner and reports. |

The choice you are in is highlighted. A logo next to each page heading tells you which company's data you are looking at.

**Pages** (below that):

| Inside Felice or Alur | Inside All organisations |
|---|---|
| Dashboard | Master dashboard |
| Weekly planner | Combined reports |
| Recurring costs | Plan vs actual |
| Rider prices | Compare |
| Reports | |
| Plan vs actual | |
| Compare | |
| Import & export | |

Each company's data is completely separate. Changing a figure in Felice never changes Alur.

**Colours.** The app shows which company you are in: inside Felice the buttons, the selected menu item and the links are turquoise (with azul blue links), and inside Alur they are deep plum. The master pages are neutral, and show Felice's bars in turquoise and Alur's in plum. Cost categories (Headline Acts, Resident DJs and so on) have their own colours that are never turquoise or plum, so a company is never mistaken for a category.

**On a computer** the menu is locked to the left of the screen: it stays in place while you scroll, and is always there.

**On a phone or small tablet** (a screen about 900 pixels wide or narrower) the menu is hidden so the page gets the whole screen. A bar at the top has a **☰** button:

* Press **☰** to slide the menu in. Press it again, press the dimmed page beside the menu, press **Esc** (with a keyboard), or choose a page to close it.
* Or **swipe**: start at the very left edge of the screen and swipe to the right to open it, and swipe to the left anywhere to close it. In some browsers (for example Safari on an iPhone) a swipe from the left edge also means "go back", so use the **☰** button there.

The menu has the same pages everywhere, and turning your device or widening the window switches between the two layouts by itself.

## 3. Weekly planner

Choose **Felice** or **Alur**, then **Weekly planner**. Use it to record what each week costs.

### Adding a week
1. In the box on the left, check the year (change it with the **Year** list).
2. Under **Add a week to 20xx**, choose the **Month** and the **Week** number (1 to 5).
3. Leave **Add the recurring costs** ticked to start the week with your standing costs (see [section 4](#4-recurring-costs)). Untick it for an empty week.
4. Press **Add week**.

If that week already exists, the button is disabled and a note says so.

### Editing a week
Pick a week from the list. You see its total at the top and a section for each cost category. **Click any name, amount or note, change it, and click away: it saves automatically.** To remove a line, press **✕** next to it.

To add a line, use the form at the bottom of the category: fill in the fields and press **Add**.

| Category | What to enter |
|---|---|
| Headline Acts | **Name, Rate and Rider cost.** All three are required. |
| Hosts & Promoters | **Name, Rate and Rider cost.** All three are required. |
| Resident DJs | **Name, Rate (for one slot) and Slots** for each DJ, one line per DJ. See [Resident DJs](#resident-djs). |
| Rider Costs, Standard Costs, Physical Marketing, Social Media, Other | Name and Amount. |

### Resident DJs

Each week lists its resident DJs one by one, each with a **Rate**. **The Resident DJs cost is the total of those rates**, so it always matches the DJs you can see. The week total, the dashboard and every report follow from it.

**Add a DJ by hand.** In the Resident DJs box, type the **Name**, the **Rate** (for one slot) and the **Slots**, and press **Add**. The **Pay** column shows what the DJ will be paid: the rate times the slots. To change a rate, the slots or a name, click it, change it and click away. Press **✕** to remove a DJ from the week. A DJ can be in a week once (names are compared without regard to capital letters); if a DJ plays two nights in one week, enter the rate for one night and put **2** in **Slots**.

**Slots.** A **slot** is one night a DJ plays. Each DJ line has a **Slots** number from 1 to 14, which starts at 1 (so every DJ you already had counts as one slot until you change it). **A DJ is paid the rate times the slots**: R 1 500 a slot for 2 slots is R 3 000. That amount is what goes into the week's Resident DJs cost, the dashboards, the reports and the payment schedule, so they always agree. Payments made before slots existed are unchanged (they have one slot). The dashboards add the slots up for any period (see [Dashboard](#5-dashboard)). Recurring DJs have slots too, and every new week starts with them. In a file import, an optional **Slots** (or **Nights**) column sets them; leave a cell empty to keep the DJ's slots as they are.

**Import many DJs at once.** Under the DJs, use **Import resident DJs from a file**, which also offers a template with examples (**Excel** or **CSV**) to start from:
1. Prepare an Excel (.xlsx) or CSV file. The top row needs a **Name** column and a **Rate** column (**Fee** or **Amount** also work). **Notes** and **Slots** are optional. The **Rate** is the rate for one slot. Rates can be written `1500`, `R1 500,50` or `1,500.50`. **A DJ who plays more than one night is listed once for each night**: a DJ on three rows has three slots, and is paid the rate three times. (Or list the DJ once and put the number in **Slots**.)
2. Choose the file and press **Preview**. You see every DJ with their slots, what they are paid and what will happen: **Added**, **Updated** (with the rate and slots they have now) or **No change**. Rows that cannot be read are listed under *things to check* and are skipped. If a DJ's rows have different rates, they are counted as that many slots at the average rate, so the total is the same as in the file, and this is listed under *things to check* too. A DJ cannot have more than 14 slots.
3. Press **Import**. New DJs are added and DJs already in the week get the new rate. **Nobody is removed.**

**If the week already has a lump-sum "Resident DJs" amount.** Older weeks have one line for all the DJs together. As soon as you add individual DJs, that line **stops counting**, so the cost is never counted twice. It stays in a box called *Lump-sum Resident DJs line*, struck through and marked *Not counted*, so you can see it. Remove it when you no longer need it. If you remove all the individual DJs, the lump sum counts again.

**Importing DJs into a week takes the lump-sum line out of that week.** The recurring Resident DJs cost is copied into each new week as a lump-sum line. When you import the week's DJs from a file, that line is **removed from that week**, so only the DJs make up the Resident DJs cost. The preview tells you the amount that will go. The recurring list itself is not changed, and neither are other weeks. DJs are listed (and paid) in the order of the file.

**Pay the DJs in batches.** Under the DJs, the **Payment schedule** lists the week's DJs in the same order as the DJ list in **batches of 5**, with a total for each batch and a grand total to pay. Press **Download .xlsx** for a file you can send on: one block per batch, with the totals and an empty **Paid** column to tick off. The schedule is built from the week as it is now, so it always matches. Each DJ is paid their rate for one slot times their slots, and the schedule shows the **Slots** and the **Rate per slot** beside each **Amount** (in the Excel file they are the last two columns, so the other columns stay where they were). It covers the DJ pay only; riders are separate lines.

**Standing DJs.** DJs you book most weeks can also go on the [Recurring costs](#4-recurring-costs) page. They are added to each new week as that week's own DJs, which you can then remove, add to or re-rate for that week without changing the standing list.

### Importing hosts and promoters, and paying them
Hosts & Promoters can be imported from a file and paid in batches, the same way as resident DJs.

* **Import many hosts at once.** Under **Hosts & Promoters** on a week, use **Import hosts & promoters from a file**. The file needs a **Name** column (or **Host** or **Promoter**) and a **Rate** column. **Rider cost** and **Notes** are optional. A **template with examples** (Excel or CSV) is linked on the card. Press **Preview** to see what will happen to each host, then **Import**.
* **What happens.** New hosts are added. Hosts already in the week get the new rate, and the new rider cost if the file gives one. A **blank rider cost keeps** the one the host has (0 for a new host). A host whose rider is **worked out in the rider calculator keeps that rider**, because it can only be changed there, and the preview says so. Nobody is removed. Repeated names and unreadable rows are skipped and listed under *things to check*.
* **Order.** The hosts are listed in the **order of the file**, ahead of any hosts already in the week that are not in it. Importing again in another order puts them in that order (the button then reads *Apply the file's order*). A host you add by hand goes to the end.
* **Recurring costs.** The same import is on **Recurring costs**, under Hosts & Promoters, so every new week starts with those hosts.
* **Pay the hosts in batches.** Under the hosts, the **Hosts & promoters payment schedule** lists them in the same order, in **batches of 5**, with a total for each batch and a grand total to pay. **Download .xlsx** gives a file with one block per batch and an empty **Paid** column to tick off. Only the **rates** are paid here: each rider cost is separate, as with the resident DJs.

### Lump sums for Resident DJs and Hosts & Promoters
You can set aside a **lump sum** for a week's Resident DJs and another for its Hosts & Promoters, and see how close the bookings are to it.

1. On the **Weekly planner**, open a week. Under the **Resident DJs** heading and under **Hosts & Promoters** there is a box, **Lump sum for … (R)**. Type the amount and leave the box (or press Enter). Empty the box to clear it.
2. As you add, import, change or remove DJs or hosts, their **rates** are taken off the lump sum. You see the **lump sum**, the **rates booked** and what is **remaining**, in words: *R 500,00 under*, *R 200,00 over* or *on the lump sum*, with a bar that fills as the rates use it up.
3. Only the **rates** count. A host's rider cost is not taken off the lump sum, and neither is a headline act. A lump-sum Resident DJs line stops counting once individual DJs exist, as it does everywhere else.
4. The lump sum belongs to that week. It is not copied to new weeks, so set it on each week you want to track. A week with no lump sum is simply left out of the totals below, so it never looks under budget.

**Dashboards.** Each company's dashboard has a **Lump sums** card for the period: for Resident DJs and for Hosts & Promoters, the lump sums set aside, the rates booked, what is left, and how many weeks went over. The master dashboard has a combined card with a row for each company.

**Reports.** *Reports* has a **Lump sums: Resident DJs and Hosts & Promoters** table by month or by week (following *Group rows*), with totals. The combined *Combined reports* page adds a table by company. **Export to Excel** has a **Lump sums** sheet with the same figures.

### Rate and rider cost
For a headline act or a host, enter their **Rate** (fee) and their **Rider cost** (drinks, food and so on). If there is no rider, type **0**. Each line shows its own total (rate plus rider). The section heading shows *Rate + Rider = total*.

Rider costs from acts and hosts are included in **Rider Costs** in every report, so you do not add them a second time. Use the **Rider Costs** section for other riders, such as the resident DJs'.

To work the rider cost out from the drinks and items actually asked for, use the **Calculate** button under the rider cost: see [Rider prices and the rider calculator](#rider-prices-and-the-rider-calculator).

### Payment schedules in Google Sheets
Schedules are made week by week. The Resident DJs and the Hosts & Promoters payment schedules each have a **Google Sheets** box. Keep one Google spreadsheet per month for each, and add each week's schedule to it as a tab:

1. **First week of the month:** press **Download Week N and open a new Google Sheet**. The file downloads (a workbook with one tab called "Week N") and a blank Google Sheet opens in a new tab. In it choose **File → Import → Upload**, pick the file and import it.
2. **Later weeks:** press **Download Week N and open my Google Sheets**, open that month's spreadsheet, choose **File → Import → Upload**, pick the file and choose **Insert new sheet(s)**. The week arrives as a new tab.

**Download all of {Month}** gives one workbook with a tab for every week of the month, if you want it all at once. Weeks with nobody to pay get no tab.

Resident DJs and hosts & promoters are always separate files, so they are never mixed. The planner never talks to Google: it only downloads the file and opens a Google page, so there is nothing to set up and no Google sign-in is stored. The last step, the import, is yours. Sign in to Google in your browser first. If the new tab does not open, your browser may have blocked the pop-up: allow it for this site (the file still downloads).

### Week notes and deleting
* **Week notes** is a free-text box for reminders about that week.
* **Delete week** removes the week and all its lines. You are asked to confirm, and it cannot be undone.

### Suggestions
Some name fields suggest common names as you type (for example MC, Graphics, Photographer, Bottle Girls, Instagram). You can type anything you like.

## 4. Recurring costs

Choose **Recurring costs** inside Felice or Alur. This is each company's list of **standing costs**, such as resident DJs, MC, photographer and social media. They are added to every new week when you leave **Add the recurring costs** ticked.

* Edit them exactly like lines in a week: click, change, click away.
* Resident DJs work the same way as in a week: add each DJ with a rate, or import a list. Each DJ is added to new weeks as that week's own DJ (see [Resident DJs](#resident-djs)).
* The page shows the total added to each new week.
* **Changes affect new weeks only.** Weeks you have already created keep their own figures, so old reports never change by accident. To change an existing week, edit it in the planner.
* Headline Acts and Other cannot be recurring, because they differ every week.

### Rider prices and the rider calculator

A headline act or host usually asks for a rider: bottles, mixers, water, food. Instead of adding it up by hand, keep a **price list** and let the calculator total the rider.

**The price list.** Choose **Rider prices** inside Felice or Alur. It lists each item with its cost **including VAT**. Add an item with **Add**, change a name or cost by clicking it and clicking away, and remove one with **✕**. Each company has its own list.

To load many items at once, use **Import price list**: choose an Excel (.xlsx) or CSV file with an **Item** column (or **Beverage**) and a **Cost** column, then **Preview** and **Import**. New items are added, items already listed get the new cost, and nobody is removed. The **Sheet1** tab of the Rider Calc workbook imports as it is. A **template** with examples is linked on the page.

**Choosing the rider while adding.** In the add row of Headline Acts or Hosts & Promoters, press **Choose rider items** under the rider cost, pick items from the price list with how many, and press **Use these items**. The rider cost fills in from the items, and they are saved with the booking when you press **Add**. If you skip this, type a rider cost as before.

**Working out a rider afterwards.** On the Weekly planner, press **Calculate** under the rider cost of an existing headline act or host:
1. Choose an item (its cost fills in), say **how many**, and press **Add item**. Adding the same item again adds to its quantity.
2. An item that is not in the list can be typed in with its own cost.
3. The **rider cost** at the bottom is the total. Press **Save rider cost**.

The booking's rider cost is now that total, and it appears under **Rider Costs** in every report, as before. The button then reads *Rider: 4 items*; press it to see or change the items. While a rider is calculated, the rider cost box cannot be typed over, so the figure always matches its items. **Clear items** then **Save** sets the rider cost to R0,00, after which it can be typed again.

**Copying a rider to another act or host.** When a headline act or host has a rider, a **Copy rider** button appears under its rider cost. Press it, tick the other headline acts and hosts in the same week that should have the same rider, and press **Copy rider**. The items and the rider cost are copied. A booking that already had a rider has it **replaced**, and the list says which ones. A typed-in rider cost is copied as typed.

A rider **keeps the prices it was worked out with**. Changing the price list never changes a week you have already done. Recurring hosts are copied into new weeks with their rider cost, not their items.

## 5. Dashboard

Choose **Dashboard** inside Felice or Alur for an at-a-glance picture.

**Choosing the period.** Use the buttons **3 months**, **6 months**, **12 months** or **Year to date**, or set **From** and **To** months yourself. The dashboard opens on the last 12 months.

**Viewing weeks.** Press **By week** beside the period to look at weeks instead of months. Choose where the period starts (a month and a **Week** from 1 to 5) and where it ends. Everything on the page then follows those weeks: the figures, the charts (which show a bar for each week), plan vs actual, the budget model, the lump sums and the DJ slots. Press **By month** to go back to whole months. A week is the week number you gave it in the weekly planner, so *Week 2 of November* is the week you called W2.

You see:
* **Key figures:** total spend, average per week, average per active month, busiest month (busiest week when viewing weeks) and largest cost.
* **Resident DJ slots:** how many slots each resident DJ played in the period, most first, with the weeks they were booked. The master dashboard adds the slots of every company together, with a column for each company and a total for all DJs. Only the top ten are shown; press **Show all** for the rest.
* **Monthly spend by category** (stacked bars), **Category split** (donut) and **Weekly totals** (line).
* **Top headline acts** and **Top hosts & promoters**, showing how often they were booked, their rate, rider cost and total.

If there is no data in the period, the page tells you and links to the planner and to import.

## 6. Reports

Choose **Reports** inside Felice or Alur.

1. Pick the period.
2. Choose **By month** or **By week**.
3. Read the chart and the **Breakdown** table: each row shows every category and the total, with a grand total and each category's share at the bottom.
4. Under the table, **Top spend by name** ranks acts, hosts, or anything in the category you pick from the list.
5. **Resident DJ bookings per month** shows each resident DJ down the page and each month of the period across it, with how many times they were booked. **One booking is one week a DJ is on**, so a DJ on four weeks of a month shows 4. The last columns give each DJ's total bookings and what their rates came to, and the bottom row totals each month. DJs are listed most booked first. Only DJs entered individually appear; an older lump-sum line has no names to count. The combined reports show the same table for both companies together.
6. **Export to Excel** downloads the same report.

In the by-week view, click a week's name to open it in the planner. Months with nothing planned appear greyed out.

## 7. Compare

Choose **Compare** inside Felice or Alur.

* **Month vs month:** pick two months.
* **Week vs week:** pick two weeks.

You get a table of every category side by side with the difference and the percentage change (▲ up, ▼ down), a chart, and the headline acts booked on each side. For months it also shows the number of weeks and the average per week.

## 8. Plan vs actual

This compares what you **planned** with what was **actually spent**. The actuals come from the weekly expense workbook, and **only section totals are compared, never the individual lines**.

### Importing a week's actuals

Do this at the end of each week.

1. Choose **Import & export** inside Felice or Alur, and find **Import actual expenditure** (or press **Import this week's actuals** on the Plan vs actual page). If you are not sure how the workbook should look, download the **expense workbook template**: two example weekly tabs and a READ ME tab.
2. Choose the expense workbook (.xlsx). Its tabs are listed. **One tab is one week.** The last tab with figures is pre-selected.
3. Check **Month**, **Year** and **Week**. The **Week** follows the tab's position: the **first weekly tab is week 1, the second is week 2**, and so on up to week 5. A tab with nothing to import (such as READ ME) is not counted. **Month** and **Year** are suggested as the first planned week after the latest week that already has actuals. Pick another tab and the week changes with it; you can still change any of them by hand.
4. Press **Preview**. You see each section's total from the sheet, a table of planned against actual for that week, and anything to check. Nothing is saved yet.
5. If the sheet's **Miscellaneous** section includes costs that belong to the other company, type the amount that belongs here in the **Amount to import** box. The comparison updates and the week is marked *adjusted*. The sheet's own figure is remembered.
6. Press **Import** (or **Replace** if that week was imported before).

Importing the same week again **replaces** it, so a mistake is easy to put right. **✕** in the *Imported actuals* list removes a week's actuals; the plan is not touched.

### What is compared

Each section total is compared with the plan in one of six cost groups:

| Cost group | Sheet section | Planned from |
|---|---|---|
| Headline Acts | HEADLINERS | Headline Acts |
| Resident DJs | LOCAL DJ's | Resident DJs |
| Hosts & Promoters | HOSTS | Hosts & Promoters |
| Rider Costs | RIDERS | Rider Costs |
| Standard Costs | RESIDENTS, BOTTLE GIRLS | Standard Costs |
| Marketing & other | Miscellenious | Physical Marketing + Social Media + Other |

The sheet reports marketing and other costs together as Miscellaneous, which is why those three planned categories are added up here.

### Reading the page

Choose **Plan vs actual** inside Felice or Alur, pick the period and **By month** or **By week**. You see the planned, actual and variance totals, a chart, and a table by month (or week) and by cost group.

* **Variance is actual minus planned.** ▲ with red text means **over plan** (overspent). ▼ with green text means **under plan**. The words *over plan* and *under plan* are always shown too, with the percentage.
* **Only weeks that have actuals are compared.** A week that has not happened yet never looks under budget. The *Weeks compared* column says how many weeks are in each row, and *Whole plan for the period* shows everything planned, for context.
* A week with actuals but **no plan** is compared against R0 and flagged.
* **Paid** shows what the sheet says has been paid. If the sheet's paid column is empty, it is R0 and the actual is shown as outstanding.

The **Dashboard** has a *Plan vs actual* card with the same three figures and a chart; **Full report** opens this page.

### Budget model
**Budget model** (in the sidebar, for each company and in the master view) answers "what would a week cost if the budget went up or down by a percentage?". It starts from what is **planned**, not from actuals.

1. Choose the months to base it on (the last 12 by default). A week counts only if something is planned in it. The **average week** is the planned spend in those months divided by the number of planned weeks, shown overall and for each category (Headline Acts, Resident DJs, Rider Costs, Standard Costs, Physical Marketing, Social Media, Hosts & Promoters, Other).
2. Enter a percentage under **Adjust the budget by (%)**: positive raises it, negative lowers it (for example `10` or `-5`), or use the quick **+5% / +10% / −5% / −10%** buttons. Every category moves by that percentage, and the figures update as you type.
3. You see the **overall cost for the week** now and adjusted, the change, and the **breakdown of the adjusted week** by category with each category's share. The same adjustment is also shown for the **whole period**. The overall figure is always the categories added up, so the breakdown adds up exactly.
4. Press **Save as the budget** to keep the percentage for that company. Until you save, nothing else changes.
5. Press **Download budget report (Excel)** for a workbook with the week and the period, now and adjusted, by category. It uses the percentage in the box, saved or not.

**Dashboards.** Each company's dashboard has a **Budget model** card with its overall cost for the week now and adjusted, and the breakdown, using the saved percentage. The master dashboard has a combined card.

**Combined view.** *Budget model* in the master view adds the companies together: each company's own average week and **its own saved percentage**, summed. It shows the combined overall cost for the week, the combined breakdown, and a table by company. To see what one percentage would do to all of them, type it under **Try one percentage for every company**. That is not saved. Its report has a *Combined* sheet and one sheet per company. Change a company's percentage on its own Budget model page.

## 9. Import and export

Choose **Import & export** inside Felice or Alur.

### Importing
Use this to bring in the original planner spreadsheet, or a file you exported earlier.

1. Choose the **Excel file (.xlsx)**.
2. If it is the original planner layout (months across the top), set **Year**, because that layout has no year.
3. Press **Preview**. You see each week found, how many lines and its total, whether it already exists and will be **replaced**, and a list of **things to check**.
4. If it looks right, press **Import**.

**Templates.** Under the file box, **planned weeks (Excel)** downloads a ready-to-fill file with example rows (shaded), drop-down lists for the month, category and Resident DJ columns, and a READ ME sheet. **The original planner layout (Excel)** is the same data laid out like the old Weekly Planner. Replace the examples with your own, **delete the example rows you do not need** (every week in the file replaces that week), then Preview.

Good to know:
* Importing a week **replaces** that week's lines.
* The preview warns when the spreadsheet's own TOTALS row disagrees with the sum of its lines, so you can see where the old sheet's totals were wrong.
* Files exported from the combined (master) view contain both companies. When you import one into Felice, only Felice's rows come in, and the preview says how many rows were skipped.

### Exporting
Choose the period and **By month** or **By week**, then **Download .xlsx**. The file has a **Summary** sheet and a **Line Items** sheet with every line, which can be imported again.

## 10. Master view (both companies)

Choose **All organisations**. The master view is for reading and reporting only; to change a figure, open that company first.

### Master dashboard
* **Combined spend** and a tile for each company with its share and its number of weeks.
* **Monthly spend by organisation**, **Monthly spend by category (combined)** and **Weekly totals** with a line for each company and a dashed combined line.
* **By organisation** table: weeks, total, average per week, share and largest cost, with a combined row.
* **Top headline acts** and **Top hosts & promoters** across both companies.

### Combined reports
* Pick the period and **By month** or **By week**.
* **Category by organisation** shows each category for Felice, Alur and combined, with each category's share.
* **Breakdown** shows each period with a column per company, per category, and the combined total. In the by-week view, the same week number from both companies is one row.
* **Export combined report to Excel** downloads the combined summary and every line, with an **Organisation** column.

### Plan vs actual
**Plan vs actual** adds both companies together, with a table by organisation, then the same month and cost-group tables as a single company (see [section 8](#8-plan-vs-actual)). Actuals are imported into one company at a time, so the master view cannot import. The master dashboard has the same summary card.

### Compare
* **Organisation vs organisation:** Felice against Alur over a period you choose, category by category.
* **Month vs month (combined):** both companies added together for one month against another.

### Backup and restore
Backup and restore belong to the **admin** (choose **Backup & restore** in the menu). It covers **every company**.

* **Download backup** saves everything in one file: weeks and cost lines, riders and rider prices, recurring costs and imported actuals. Do this before importing a spreadsheet or deleting weeks, and at the end of each week. Keep the file somewhere other than this computer too.
* **Restore from a backup**: choose a backup file. It is checked and shown next to what is there now (weeks, cost lines, recurring costs, rider prices, actual weeks and the latest week for each company). Nothing changes until you press **Restore this backup** and confirm.
* Restoring **replaces everything** for both companies with what is in the file. What was there is **saved first** as a file in the planner's `server/backups` folder, named `before-restore-…`, and the page tells you its name. To undo a restore, restore that file.
* A file that is not a planner backup, or is damaged, is refused and nothing changes.
* **Accounts are not in a backup** (so a backup file never holds passwords), and a restore never changes who can sign in.
* A company added **after** the backup was made is not in the file. The check lists it as *Not in this backup* and restoring **empties** it; the company itself stays.
* A company **deleted** after the backup was made is brought back by the restore, with its data, logo and colours. The check lists it as *Not here now*. This is how a deleted company is undone. People's access to it is not in a backup, so give it again under Users.

## 11. Common tasks

| I want to… | Do this |
|---|---|
| Start a new week | Company → Weekly planner → pick month and week → leave "Add the recurring costs" ticked → Add week. |
| Record a headline act | Open the week → Headline Acts → Name, Rate, Rider cost → Add. |
| Change what every new week starts with | Company → Recurring costs → edit the line. |
| Fix one week's recurring figure | Open that week in the planner and edit the line there. |
| See last year's spending | Reports or Dashboard → set From and To, or press **12 months**. |
| Compare this month with last month | Company → Compare → Month vs month. |
| See Felice and Alur together | All organisations → Master dashboard. |
| Compare the two companies | All organisations → Compare → Organisation vs organisation. |
| Send a report to someone | Reports (or Combined reports) → Export to Excel. |
| Load the old spreadsheet | Company → Import & export → choose file → set Year → Preview → Import. |
| Work out an act's or host's rider | Company → Weekly planner → the week → press Calculate under the rider cost → choose items → Save rider cost. |
| Load the rider price list | Company → Rider prices → Import price list (or add items one by one). |
| Add a resident DJ to a week | Company → Weekly planner → pick the week → Resident DJs → Name and Rate → Add. |
| Add many resident DJs at once | The week → Import resident DJs from a file → choose file → Preview → Import. |
| Add many hosts at once, and pay them | The week → Import hosts & promoters from a file → Preview → Import; then Download .xlsx under the Hosts & promoters payment schedule. |
| Start an import from a template | Company → Import & export (or the week's Resident DJs box) → the template link on the import card. |
| Set a lump sum for a week's DJs or hosts | Weekly planner → open the week → Lump sum for Resident DJs / Hosts & Promoters. |
| Model the budget up or down by a percentage | Sidebar → Budget model → enter a percentage → Save as the budget, or Download budget report. |
| Back up everything / restore a backup | Sidebar → Backup & restore → Download backup, or choose a file under Restore from a backup. |
| Import the week's actual spend | Company → Import & export → Import actual expenditure → choose workbook → pick the tab → Preview → Import. |
| See if I am over or under plan | Company (or All organisations) → Plan vs actual. |
| Pay the week's resident DJs | The week → Payment schedule → Download .xlsx (batches of 5). |
| See how often each DJ was booked | Company → Reports → Resident DJ bookings per month. |

## 12. Good to know

* **Everything saves as you go.** There is no Save button for existing lines: change a value, then click away or press Tab. In the "add a line" forms, press **Add** (or Enter).
* **Totals are always calculated.** You never type a total.
* **Amounts are in rand.** Use a full stop for cents (for example `1500.50`).
* **Both companies use the same cost categories.**
* **Everyone has their own account.** What a person can open and change is decided by an admin, per organisation.
* **Every import has a template with examples.** They are linked from the import cards (planned weeks, resident DJs, actual expenditure). The files contain example names, so replace them before importing.
* **Back up regularly.** See the [operations guide](operations.md#5-backups).

## 13. Administration: users and organisations

Only an **admin** sees these pages. An admin looks after the app but cannot see any company's figures.

### Users

**Users** lists everyone with their role, what they can open, whether they are active and when they last signed in.

* **Add user.** Give a username (3 to 60 letters, numbers and `. _ @ -`; people type it to sign in), a name, and a role. For a **normal user**, tick the organisations they may open and choose **View only** or **Full access** for each. Leave the password empty and a strong temporary one is made. It is shown **once**, with the username, for you to pass on. The person must choose their own password when they first sign in.
* **Edit.** Change the name, username, role or organisations. Changing the role or the organisations signs the person out so the change applies at once. You cannot change your own role.
* **Reset password.** Makes a new temporary password (shown once). The old password stops working and the person is signed out. This is also how a forgotten password is handled.
* **Disable / Enable.** A disabled person is signed out immediately and cannot sign in until enabled. Their assignments are kept.
* **Delete.** Removes the person for good.

Some things are refused so the app is never left without anyone in charge: you cannot disable, delete or demote **yourself**, and the last active super user and the last active admin cannot be disabled, deleted or given another role.

### Organisations

**Organisations** lists the companies with their logo and colours.

* **Add organisation.** A name and a **brand colour** (buttons, the menu strip and headings inside the company use a shade of it with white text on top, so a very light colour is refused). Optionally tick **Use a different colour for links** and pick one; it must be dark enough to read on white. A small preview shows the result. The company gets its own empty planner straight away, with no restart. Then give people access under **Users**.
* **Upload logo.** PNG, JPEG or WebP, up to 1 MB (SVG is not accepted). It appears on a white tile beside the company's pages and in the menu. **Change logo** replaces it, **Remove logo** takes it away. The bundled Felice and Alur logos are used until you upload one.
* **Edit.** Change the name or the colours. The company's address (its short name in links) does not change.
* **Delete.** Removes a company for good, with all its weeks, costs, riders, rider prices, recurring costs, imported actuals, budget setting and logo, and takes everyone's access to it away (they are signed out, and keep any other organisation they have). Other companies are not touched. To make sure it is meant, you must **type the company's name**. A copy of everything is saved first as `before-delete-<company>-<date and time>.db` in the server's `backups` folder, and the page tells you its name. **To undo**, restore that file under Backup & restore, then give people access again under Users. The last organisation cannot be deleted: the app always has at least one, and Felice and Alur do not come back by themselves after being deleted.

### Backup and restore

See [Backup and restore](#backup-and-restore). It is in the admin's menu.
