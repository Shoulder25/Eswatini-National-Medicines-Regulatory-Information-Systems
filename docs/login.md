# eNMRIS Staff Login

This guide covers sign-in to the locally running eNMRIS staff interface. It
does not create accounts or send invitations.

## Sign in locally

1. Start the configured local MySQL server and eNMRIS backend.
2. Start the frontend development server.
3. Open `http://localhost:5173`.
4. Sign in with the existing account's email, password, and authenticator code.

The project owner reports that the only account currently present in the local
database is an `ADMIN_TESTER`. Its name and login credentials are not recorded
here. No replacement-Admin invitation has been sent, so there is no invited
Admin account or setup link to use.

## How accounts and invitations are stored

The database keeps role definitions, sign-in accounts, and invitation
workflows separate:

- `roles` defines role codes and labels. `role_permissions` maps roles to
  permissions. These tables describe access; their rows are not people or
  sign-in accounts.
- `app_users` stores actual accounts. The existing tester account is reported
  to have the `ADMIN_TESTER` role, which is distinct from `ADMIN`.
- `admin_invitations` stores a proposed replacement Admin, its approval state,
  and setup-link information. A pending invitation is not an account and
  cannot sign in. No replacement invitation has been sent in the current
  project state reported by the owner.
- After approval, the invitee sets a password and enrolls MFA through the
  setup link. The resulting account is stored in `app_users` and linked from
  the invitation. A successful first sign-in records the test but does not
  itself deactivate the current Admin.
- `app_sessions` stores session-token hashes and expiry/revocation state.
  `audit_log` records account and approval actions.

This describes the schema and reported project state; this guide does not
inspect or change the live database.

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

`SYSTEM` and `CLIENT` are service actor roles, not staff accounts for interactive
sign-in. An invitation is not an account; an invited replacement Admin can
sign in only after completing the setup process.

Do not put passwords, authenticator secrets, or recovery codes in this
document. See the [README](../README.md) for local setup and test-account
bootstrap procedures.
