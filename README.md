# Avitech Inventory System

Server-rendered internal inventory and asset management system built with Node.js, Express, EJS and MySQL.

## Access model

The system has two application roles. Inventory access is company-wide; there
is no department tracking or department-based scoping.

### Administrator
- Manage users and review the Activity & History page for inventory, administrative, and system events.
- View inventory, edit and retire items, and return assigned equipment.
- Create, edit and permanently delete user accounts. Assignment, transaction and audit history is retained when a user is deleted.

### Inventory User
- Can view, add, edit and retire inventory, issue stock to employees, record consumable consumption, and return assigned equipment according to assigned permissions.
- New accounts are always created as Inventory Users; only an existing administrator account can retain the Administrator role.

Employee recipients are separate non-login records, not application accounts. There is no Employee, Inventory Manager or Department Head application role.

## Security model

Authentication and authorization remain enforced on protected routes. User roles and
permissions continue to control access; removing departments does not remove login,
administrator checks, or security middleware.

The application also uses:
- MySQL parameterized queries.
- MySQL transactions for assignment, consumption, returns, adjustments, and disposal.
- HTTP-only, SameSite session cookies.
- CSRF protection.
- Helmet security headers.
- Login rate limiting.
- Password hashing with bcrypt.
- Retire/deactivate semantics instead of destructive deletion where history matters.
- Audit logs and inventory transaction history.

## Inventory model

`ASSET` is intended for returnable equipment such as test tubes, thermometers,
monitors and other reusable items. Full or partial returns increase available
central stock and reduce the employee's outstanding balance.

`CONSUMABLE` is intended for quantity-based stock such as chemicals, gloves,
masks and stationery. Assignment deducts central stock. Recording consumption
reduces only the employee's current balance; it never deducts central stock a
second time. Units include Piece, Bottle, Box, Pair, Pack, Kg, Gram, Liter, ml,
Kit and Set.
Countable units such as pieces, bottles, boxes, pairs, kits and sets must use
whole quantities; measured units can use fractional quantities.

Products can have multiple batch/stock records and a configurable minimum stock
threshold. Stock totals are displayed separately by unit.

### Chemical receiving and issuing register fields

The lab workflow follows a vendor receiving register and a stock issue register. For chemical stock, the application now captures the receiving details that were previously written manually in the register:

- Sr. no. / internal record ID (generated automatically; no manual stock-code entry)
- Date of receiving
- Vendor name
- Bill no.
- Make / grade
- Batch no.
- Quantity received from vendor
- Received by
- Mfg.

The issue tracking keeps the operational information from the issue register:

- Chemical code
- Expiry date on issuing
- Quantity issued
- Issued by
- Issued to
- Batch no.
- Issued date
- Expiry date after receiving
- Balance left after issuing

### Laboratory chemicals

- Record chemicals as **Liquid** or **Powder** and track each batch and container size as its own stock line.
- Liquid containers use ml or L; powder containers use g or kg. Stock and issue quantities are whole bottles/containers, with the equivalent volume or weight shown alongside.
- Bill number, batch number, expiry date, manufacturer and storage location are recorded. One bill number can cover multiple chemicals, each with its own batch number. When adding another stock line, select a saved batch to reuse its name, batch number, manufacturer and expiry date without retyping them.
- Add the received quantity in one entry or add more to the same batch/container line at the same location later. A different container size or location uses another line with the same batch.
- After any stock from a chemical line is issued, its batch, expiry and package-size details are locked to preserve traceability.
- Issuing containers automatically deducts them from the balance. Each issue records who issued it, who received it, when, its batch/expiry/package details and the balance afterwards.
- Chemicals are consumables: consumption can be recorded against each employee issue, but chemical returns are not permitted.
- Expiry dates and batches are visible in inventory and issue records for traceability.
- Inventory provides one printable bill record per bill number, branded for AVITECH NUTRITION PVT. LTD. and listing every chemical receipt on that bill, including each chemical's batch number. It includes company and vendor acknowledgment signature fields; use the browser's print dialog to print or save it as a PDF.

## Setup

1. Install Node.js 20+ and MySQL 8+.
2. Configure `.env` with MySQL credentials and a strong `SESSION_SECRET`.
3. For a fresh database, run:
   ```bash
   mysql -u root -p < database/schema.sql
   ```
4. Install dependencies:
   ```bash
   npm install
   ```
5. Create/reset the administrator:
   ```bash
   node database/seed-admin.js
   ```
6. Start:
   ```bash
   npm run dev
   ```
7. Open `http://localhost:3000/login`.

Default development administrator values are taken from `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`, falling back to `admin@company.local` / `ChangeMe123!` if they are not set. Change them before real use.

## Important database note

`database/schema.sql` is the single canonical database script for fresh
installations. It creates the current schema, including the latest inventory,
chemical, master, permission, and history structures. Historical migration
scripts have been removed.

This script drops and recreates the application tables. Do not run it against
an existing database containing data you need to preserve. Back up or export
that data before rebuilding; this project no longer includes upgrade scripts
for older database versions.
