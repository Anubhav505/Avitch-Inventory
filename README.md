# Avitech Inventory System

Server-rendered internal inventory and asset management system built with Node.js, Express, EJS and MySQL.

## Access model

The system has two application roles. Inventory access is company-wide; there
is no department tracking or department-based scoping.

### Administrator
- Manage users and review the Activity & History page for inventory, administrative, and system events.
- View inventory, edit and retire items.
- Create, edit and permanently delete user accounts. Assignment, transaction and audit history is retained when a user is deleted.

### Inventory User
- Can view, add, edit and retire inventory and assign stock to employees according to assigned permissions.
- New accounts are always created as Inventory Users; only an existing administrator account can retain the Administrator role.

Employee recipients are separate non-login records, not application accounts. There is no Employee, Inventory Manager or Department Head application role.

## Security model

Authentication and authorization remain enforced on protected routes. User roles and
permissions continue to control access; removing departments does not remove login,
administrator checks, or security middleware.

The application also uses:
- MySQL parameterized queries.
- MySQL transactions for assignments, stock adjustments, and disposal.
- HTTP-only, SameSite session cookies.
- CSRF protection.
- Helmet security headers.
- Login rate limiting.
- Password hashing with bcrypt.
- Retire/deactivate semantics instead of destructive deletion where history matters.
- Audit logs and inventory transaction history.

## Inventory model

Assignments record the employee, item, issue quantity, issuer and date as
history. The system deducts the issue quantity from available stock but does
not track an employee's remaining quantity or record later consumption or
returns.

`ASSET` is intended for equipment such as test tubes, thermometers, monitors
and other reusable items. `CONSUMABLE` is intended for quantity-based stock
such as chemicals, gloves, masks and stationery. Units include Piece, Bottle,
Box, Pair, Pack, Kg, Gram, Liter, ml, Kit and Set.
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

The assignment history keeps the issue information:

- Chemical code
- Expiry date on issuing
- Quantity issued
- Issued by
- Issued to
- Batch no.
- Issued date
- Expiry date after receiving

### Laboratory chemicals

- Record chemicals as **Liquid** or **Powder** and track each batch and container size as its own stock line.
- Liquid containers use ml or L; powder containers use g or kg. Stock and issue quantities are whole bottles/containers, with the equivalent volume or weight shown alongside.
- Bill number, batch number, expiry date, manufacturer and storage location are recorded. One bill number can cover multiple chemicals, each with its own batch number. When adding another stock line, select a saved batch to reuse its name, batch number, manufacturer and expiry date without retyping them.
- Add the received quantity in one entry or add more to the same batch/container line at the same location later. A different container size or location uses another line with the same batch.
- After any stock from a chemical line is issued, its batch, expiry and package-size details are locked to preserve traceability.
- Issuing containers automatically deducts them from available stock. Each assignment records who issued it, who received it, when, and its batch/expiry/package details. Employee quantities are not tracked after assignment.
- Expiry dates and batches are visible in inventory and issue records for traceability.
- Inventory provides one printable bill record per bill number, branded for AVITECH NUTRITION PVT. LTD. and listing every chemical receipt on that bill, including each chemical's batch number, package price, GST, and total amount. Chemical receipts capture the price per package and calculate GST-inclusive totals from the number received.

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
for older database versions. To add chemical receipt pricing to an existing
database without rebuilding it, back up the database and run this one-time
change:

```sql
ALTER TABLE inventory_stock_receipts
  ADD COLUMN unit_price DECIMAL(12,2) NULL,
  ADD COLUMN discount_percentage DECIMAL(5,2) NULL,
  ADD COLUMN gst_percentage DECIMAL(5,2) NULL,
  ADD COLUMN total_amount DECIMAL(14,2) NULL;
```
