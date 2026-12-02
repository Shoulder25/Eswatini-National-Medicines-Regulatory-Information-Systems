# GitHub and Copilot CLI Login

This page covers GitHub/Copilot CLI authentication for sending tasks to GitHub;
it is separate from eNMRIS staff sign-in. The eNMRIS app can be run locally
without internet access once its dependencies, local MySQL database, backend,
and frontend are set up and a staff account has been bootstrapped. Email-based
workflows still need a configured mail service. GitHub and Copilot CLI
operations require network access to GitHub.

Use these steps when GitHub operations or Copilot CLI requests fail with a
connection or `Unauthorized` error.

## Configure the network proxy

If GitHub is reachable only through the institution's proxy, configure Git for
this repository and the current PowerShell session:

```powershell
git config http.proxy http://proxy02.uniswa.sz:3128
$env:HTTPS_PROXY = "http://proxy02.uniswa.sz:3128"
```

The Git setting allows commands such as `git fetch --all` to use the proxy. The
environment variable allows GitHub CLI and Copilot CLI requests in that
PowerShell session to use it.

## Authenticate GitHub CLI

Remove any stale token from the current PowerShell session before signing in.
These variables take precedence over the saved GitHub CLI login in some tools.

```powershell
Remove-Item Env:COPILOT_GITHUB_TOKEN,Env:GH_TOKEN,Env:GITHUB_TOKEN -ErrorAction SilentlyContinue
gh auth login --hostname github.com --git-protocol https --web
gh auth status
```

Complete the browser/device authorization when prompted. Do not copy tokens
into project files or share them.

## Authenticate Copilot CLI

If Copilot CLI still reports `Unauthorized`, authenticate it directly from the
same PowerShell session:

```powershell
copilot login
```

Copilot CLI supports OAuth login and GitHub CLI OAuth tokens. It checks
`COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, and `GITHUB_TOKEN` in that order, so an
invalid environment token can interfere with authentication. The `Remove-Item`
command above only clears variables in the current PowerShell session; start
Copilot CLI from that session or clear stale variables in the environment from
which VS Code is launched.

## Sign in outside the proxy network

When using a network with direct internet access, no proxy is needed. In a new
PowerShell session, remove proxy environment variables and the repository's
Git proxy setting (if it was configured above), then sign in normally:

```powershell
Remove-Item Env:HTTP_PROXY,Env:HTTPS_PROXY,Env:ALL_PROXY -ErrorAction SilentlyContinue
git config --local --unset-all http.proxy
gh auth login --hostname github.com --git-protocol https --web
copilot login
```

Complete the browser authorization. These login steps do not require access to
the institution's proxy; the computer still needs a working internet
connection to GitHub. Removing the Git proxy setting affects only this
repository.
