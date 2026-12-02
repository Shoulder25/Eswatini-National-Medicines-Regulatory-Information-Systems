# eNMRIS

**Eswatini National Medicines Regulatory Information System**: a prototype national medicines register for the Medicines Regulatory Authority (MRA).

**Status:** The database schema and API contract are established. Staff authentication, IT Administrator-managed staff accounts, and medicine-register search are implemented. Use synthetic data for development until MRA data is approved for use.

## Contents

- [Stack](#stack)
- [Repository layout](#repository-layout)
- [Set up the backend](#set-up-the-backend)
- [Run the staff interface locally](#run-the-staff-interface-locally)
- [IT Administrator-managed staff accounts](#it-administrator-managed-staff-accounts)
- [Troubleshooting MySQL access errors](#troubleshooting-mysql-er_access_denied_error)

## Stack

| Layer    | Technology                                                              |
| -------- | ----------------------------------------------------------------------- |
| Frontend | React, Vite, Tailwind CSS                                               |
| Backend  | Node.js and Express, with versioned `/api/v1` and read-only `/fhir` APIs |
| Database | MySQL 8 (InnoDB)                                                        |

## Repository layout

```text
backend/     Express application (routes, controllers, services, repositories)
frontend/    React web application
database/    MySQL schema, migrations, and setup script
docs/        Requirements, design, interface, testing, and user documentation
```

## Set up the backend

### 1. Set up the database


Run the setup script from the database folder, `C:\Users\HIFI\Eswatini-National-Medicines-Regulatory-Information-Systems\database`, in PowerShell. Install the MySQL command-line client (`mysql`); upgrade mode also requires `mysqldump` to create a backup. The script prompts for the MySQL password without displaying it.

**Fresh database**

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-database.ps1 -Mode fresh
```

Fresh mode only runs against an empty database. It creates the schema, loads the seed data, and applies migrations newer than the schema baseline.

**Existing database**

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-database.ps1 -Mode upgrade -From 21
```

Set `-From` to the first migration not yet applied; `-To` defaults to the latest numbered migration. Upgrade mode creates a backup under `%USERPROFILE%\enmris-backups` before applying migrations. For a database already migrated through 17, use `-From 18`; through 18, use `-From 19`; through 19, use `-From 20`; and through 20, use `-From 21` to enable secure staff-account deletion. Migrations 19 through 21 are safe to retry after a partial run; do not rerun earlier migrations, and never use fresh mode on an existing database.

The connection defaults are host `127.0.0.1`, port `3306`, user `root`, and database `enmris`. Override them with `-DbHost`, `-Port`, `-User`, or `-Database` as needed.

### 2. Create the application database account

Create a restricted MySQL account for the application. The full, ready-to-run script is in [Troubleshooting](#troubleshooting-mysql-er_access_denied_error). In summary, it needs:

| Table(s)                                                                                         | Privileges                                    |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `app_users`                                                                                      | `SELECT`, `INSERT`, plus column-scoped `UPDATE` (see below) |
| `app_sessions`, `staff_account_setup_tokens`                                                     | `SELECT`, `INSERT`, `UPDATE`, `DELETE`        |
| `auth_login_attempts`                                                                            | `SELECT`, `INSERT`, `UPDATE`                  |
| `user_recovery_codes`                                                                            | `SELECT`, `INSERT`, `UPDATE`, `DELETE`        |
| `admin_bootstrap_challenges`                                                                     | `SELECT`, `INSERT`, `DELETE`                  |
| `roles`, `role_permissions`                                                                      | `SELECT`                                      |
| `app_user_permissions`                                                                           | `SELECT`, `DELETE`                           |
| `audit_log`                                                                                      | `SELECT`, `INSERT` only                       |
| `purge_staff_account_audit_history`                                                              | `EXECUTE`                                     |

Column-scoped `UPDATE` on `app_users` is limited to: `name`, `email`, `password_hash`, `password_change_required`, `role_code`, `totp_secret_encrypted`, `totp_last_used_step`, `mfa_enrollment_token_hash`, `mfa_enrollment_expires_at`, `mfa_enrollment_secret_encrypted`, `mfa_enabled`, and `active`.

Do not grant table-wide `UPDATE` on `app_users` or direct `UPDATE`/`DELETE` on `audit_log`. The API can execute the narrowly scoped audit-purge procedure only during an authenticated staff-account deletion.

Notes:

- IT Administrators manage staff accounts through the authenticated application.
- Stable role codes and action grants live in `roles` and `role_permissions`. Edit `display_label` for presentation only.
- The API authorizes by role code and snapshots each actor's role code and current label into `audit_log`.

### 3. Configure the environment

From `backend`, copy `.env.example` to `.env` and set:

| Setting                                                              | Purpose                                                            |
| -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Database values                                                      | Connection to the `enmris` database                                |
| `ALLOWED_EMAIL_DOMAINS`                                              | Exact approved email domains, comma separated, no wildcards        |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `APP_BASE_URL` | Email delivery                                      |
| `AUTH_ENCRYPTION_KEY`, `AUTH_RATE_LIMIT_KEY`                         | Two separate random keys (generate as shown below)                 |
| `APP_ORIGIN` (optional)                                              | Set to `http://localhost:5173` for local frontend development      |

Generate each key with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Keep both keys persistent and private. Changing them makes stored authenticator secrets unreadable and resets the login-rate-limit hashes.

**Temporary test email (Ethereal)**

```text
ALLOWED_EMAIL_DOMAINS=ethereal.email
SMTP_HOST=smtp.ethereal.email
SMTP_PORT=587
MAIL_FROM=no-reply@ethereal.email
```

Keep the Ethereal account's `SMTP_USER` and `SMTP_PASS` only in the ignored `backend/.env`; never commit or print them. Nodemailer sends to the intended staff member's address, and you read the message on that Ethereal account's Messages page. Replace the test domain and credentials with MRA-approved values before production.

For other development SMTP hosts, set an allowlisted `DEV_TEST_INBOX` so mail is routed there. `DEV_TEST_EMAIL_DOMAINS` is for local testing only and is rejected in production. Do not configure `DEV_TEST_INBOX` in production.

> **Never commit `.env`.**

### 4. Install and test

From the `backend` folder, run:

```bash
npm install
npm test
```

### 5. Create the first IT Administrator

On a new database with no users, start the backend and open `/bootstrap-admin` in the frontend. Enter the first IT Administrator's details, add the displayed QR code or setup key to an authenticator app, and confirm the current six-digit code.

- The setup page is available only while the database has no users.
- The setup URI contains a secret. Do not share it or save it in source control.
- The equivalent trusted local command is `npm run admin:create` (from `backend`); it also creates an `IT_ADMINISTRATOR`.

### 6. Start the server

From the `backend` folder, run:

```bash
npm start
```

In PowerShell, check readiness:

```powershell
Invoke-RestMethod http://localhost:3000/health
```

A ready response reports both the API and database as `ok`. A database connection failure returns HTTP 503.

Staff sign-in, session inspection, and sign-out are available under `/api/v1/auth`.

**Production:** terminate HTTPS at the server or a trusted reverse proxy, and set `TRUST_PROXY_HOPS` to the exact proxy-hop count. The API requires HTTPS for authentication and returns an HSTS header on secure production requests.

## Run the staff interface locally

1. Start the backend from `backend` with `npm start` and leave it running.
2. In a second terminal, from `frontend`, run `npm install` and `npm run dev`.
3. Open `http://localhost:5173`.

The Vite development server proxies `/api` requests to the backend. The browser session stays in an HttpOnly cookie and is not stored in local storage. If `APP_ORIGIN` is set in `backend/.env`, set it to `http://localhost:5173` so cookie-authenticated mutations pass the same-origin check.

The interface supports staff sign-in, authenticator enrollment, session restoration, sign-out, and IT Administrator-managed staff accounts.

## IT Administrator-managed staff accounts

The first account created through `/bootstrap-admin` receives the `IT_ADMINISTRATOR` role. IT Administrators manage all later staff accounts from **Staff accounts** in the dashboard and assign one of the seven functional roles. Each non-IT staff role can be assigned to only one account at a time; setup-pending accounts reserve their role. Multiple IT Administrator accounts are allowed.

Creating an account emails the staff member a single-use setup link that expires after 24 hours. The staff member sets their own password and enrolls an authenticator. IT Administrators can deactivate accounts or reset credentials; a reset revokes active sessions and emails a new setup link.

Migration `database/18_it_administrator_staff_accounts.sql` converts legacy accounts to direct role codes, disables accounts without a recognized functional role, and removes the retired approval workflow tables.

## Troubleshooting MySQL `ER_ACCESS_DENIED_ERROR`

In MySQL Workbench, check whether the application login exists:

```sql
SELECT user, host FROM mysql.user WHERE user = 'eNMRIS';
```

If this returns **0 rows**, the `eNMRIS` login does not exist, which explains the error. Create the host-specific accounts, replacing the password placeholder with the same strong, unique password for both hosts and in `backend/.env`:

```sql
CREATE USER 'eNMRIS'@'localhost'
  IDENTIFIED BY 'REPLACE_WITH_A_STRONG_UNIQUE_PASSWORD';
CREATE USER 'eNMRIS'@'127.0.0.1'
  IDENTIFIED BY 'REPLACE_WITH_A_STRONG_UNIQUE_PASSWORD';

GRANT SELECT, INSERT ON enmris.app_users
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT UPDATE (
  name, email, password_hash, password_change_required, role_code, totp_secret_encrypted, totp_last_used_step,
  mfa_enrollment_token_hash, mfa_enrollment_expires_at,
  mfa_enrollment_secret_encrypted, mfa_enabled, active
) ON enmris.app_users
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON enmris.app_sessions
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT DELETE ON enmris.app_sessions
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON enmris.auth_login_attempts
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON enmris.staff_account_setup_tokens
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON enmris.user_recovery_codes
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT, INSERT, DELETE ON enmris.admin_bootstrap_challenges
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT, DELETE ON enmris.app_user_permissions
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT ON enmris.roles
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT ON enmris.role_permissions
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT, INSERT ON enmris.audit_log
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT EXECUTE ON PROCEDURE enmris.purge_staff_account_audit_history
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
FLUSH PRIVILEGES;
```

Then:

1. Run the whole script with the execute-script (lightning-bolt) button and confirm each statement succeeds in the Output panel.
2. Rerun the `SELECT`; it should return two rows, one per host.
3. Restart the backend with `npm start`.
4. Verify with `Invoke-RestMethod http://localhost:3000/health`. The database check should pass.

For an existing application database account, apply the following additional grants after migration 21 has created the audit-purge procedure:

```sql
GRANT UPDATE (name) ON enmris.app_users
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT DELETE ON enmris.app_sessions
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT DELETE ON enmris.staff_account_setup_tokens
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT SELECT, DELETE ON enmris.app_user_permissions
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
GRANT EXECUTE ON PROCEDURE enmris.purge_staff_account_audit_history
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';
```

The staff-account deletion action requires the acting administrator's current password and authenticator code. It removes login and account audit history, keeps linked regulatory records with the actor shown as `Deleted staff account`, and prevents self-deletion or deletion of the last active IT Administrator.

### Staff deletion returns `ER_PROCACCESS_DENIED_ERROR`

After applying migration 21, the backend's MySQL account needs `EXECUTE` permission on the narrowly scoped audit-purge procedure. As a MySQL administrator, grant it to the account used by the backend:

```sql
GRANT EXECUTE ON PROCEDURE enmris.purge_staff_account_audit_history
  TO 'eNMRIS'@'localhost', 'eNMRIS'@'127.0.0.1';

SHOW GRANTS FOR 'eNMRIS'@'localhost';
SHOW GRANTS FOR 'eNMRIS'@'127.0.0.1';
```

Confirm the output includes `EXECUTE ON PROCEDURE enmris.purge_staff_account_audit_history`. If `DB_USER` or `DB_HOST` in `backend/.env` uses a different MySQL account or host, grant `EXECUTE` to that exact account. Do not grant direct `DELETE` permission on `audit_log`.

Before production, rotate any temporary or shared database password and update both the MySQL accounts and `backend/.env`.
