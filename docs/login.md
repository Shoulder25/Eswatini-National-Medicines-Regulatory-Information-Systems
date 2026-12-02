# eNMRIS Staff Login

This guide covers first-time account setup and sign-in for the locally running
eNMRIS staff interface.

## Who sees what

| Person | What they see |
| --- | --- |
| First IT Administrator | The sign-in page and first-time setup page, available while the database has no users. |
| Other staff | The staff sign-in page. An IT Administrator creates their account and sends them a one-time setup link. |

Staff cannot create their own accounts from the public first-time setup page.

## First IT Administrator setup

On a new database with no users, the first-time setup page lets you create the
IT Administrator account:

1. Start the configured local MySQL server and eNMRIS backend.
2. Start the frontend development server and open `http://localhost:5173`.
3. Choose **IT Administrator** and enter the account details.
4. Choose whether to scan the authenticator QR code or enter the setup key manually.
5. Enter the current six-digit authenticator code to finish setup.
6. Save the one-time recovery codes securely. The setup page lets you download them as a CSV.

The authenticator setup key and recovery codes are secrets. Do not share them or
save them in source control.

After signing in, the IT Administrator creates later staff accounts from
**Staff accounts** in the dashboard. Each staff member receives a one-time
setup link to set their password and enroll an authenticator.

## Sign in

1. Start the configured local MySQL server and eNMRIS backend.
2. Start the frontend development server and open `http://localhost:5173`.
3. Enter your work email and password, then choose **Continue**.
4. Enter the current six-digit authenticator code. If you cannot access your
   authenticator, choose **Use a recovery code instead** and enter one unused
   recovery code.

Each recovery code works once. Keep the remaining codes in a secure place.

## How accounts are stored

The database keeps role definitions and sign-in accounts separate:

- `roles` defines role codes and labels. `role_permissions` maps roles to
  permissions. These tables describe access; their rows are not people or
  sign-in accounts.
- `app_users` stores staff accounts and their assigned functional role.
- `app_sessions` stores session-token hashes and expiry/revocation state.
  `audit_log` records account actions.

Staff account creation and administration are managed by an IT Administrator.
There is no Board approval workflow for incoming administrators.

## Staff roles

The following functional roles are defined. No assigned person is named in the
project documentation.

| Role code | Role label |
| --- | --- |
| `SENIOR_REGISTRAR` | Senior Registrar |
| `PRODUCT_REGISTRATION` | Senior Product Registration & Evaluation Officer |
| `ESTABLISHMENT_LICENSING` | Establishment Licensing & Inspection Officer |
| `IMPORT_EXPORT_CONTROLLED` | Import/Export & Controlled Substances Officer |
| `PHARMACOVIGILANCE` | Pharmacovigilance & Post-Market Surveillance Officer |
| `CLINICAL_COMPLIANCE` | Clinical Trials & Regulatory Compliance Officer |
| `IT_ADMINISTRATOR` | IT Administrator |

`SYSTEM` and `CLIENT` are service actor roles, not staff accounts for
interactive sign-in.

Do not put passwords, authenticator secrets, or recovery codes in this
document. See the [README](../README.md) for local setup and database
procedures.
