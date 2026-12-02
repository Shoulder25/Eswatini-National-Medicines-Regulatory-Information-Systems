<#
.SYNOPSIS
  Sets up the eNMRIS MySQL database from numbered SQL files.

.DESCRIPTION
  Put this file in the repository's "database" folder, next to 01_schema.sql.
  It does not modify any existing SQL file.

  -Mode fresh    New, empty database. Runs 01_schema.sql, 02_seed.sql, then
                 migrations above -BaselineThrough (default 17), in order.
                 01_schema.sql already contains migrations 03 to
                 -BaselineThrough, so those are not run again. Every migration
                 after the baseline must be present in sequence. The script
                 refuses to run if the selected database already has tables.

  -Mode upgrade  Existing database. Runs migrations from -From to -To
                 (default: highest numbered file), in order. -From must be
                 the first migration not yet applied. A backup is saved first
                 unless -NoBackup is given. Migrations 19 to 21 can be safely
                 retried after a partial run.

  -BaselineThrough  Highest migration number already represented in
                 01_schema.sql. Default 17.

  The MySQL password is entered at a hidden prompt and is not placed on the
  command line or written to a file.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\database\setup-database.ps1 -Mode fresh

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\database\setup-database.ps1 -Mode fresh -Database enmris_test

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\database\setup-database.ps1 -Mode upgrade -From 18

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\database\setup-database.ps1 -Mode upgrade -From 19

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\database\setup-database.ps1 -Mode upgrade -From 20
  Applies migration 20 when the database is already migrated through 19.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\database\setup-database.ps1 -Mode upgrade -From 21
  Applies migration 21 when the database is already migrated through 20.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('fresh', 'upgrade')]
  [string]$Mode,

  [string]$DbHost = '127.0.0.1',
  [ValidateRange(1, 65535)]
  [int]$Port = 3306,
  [string]$User = 'root',
  [ValidatePattern('^[A-Za-z0-9_]{1,64}$')]
  [string]$Database = 'enmris',

  [ValidateRange(1, 99)]
  [int]$BaselineThrough = 17,
  [int]$From = 0,
  [int]$To = 0,
  [switch]$NoBackup
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

function Find-MySqlTool([string]$Name) {
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $roots = @(
    (Join-Path $env:ProgramFiles 'MySQL'),
    (Join-Path ${env:ProgramFiles(x86)} 'MySQL')
  ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
  $hit = $roots |
    ForEach-Object {
      Get-ChildItem -LiteralPath $_ -Directory -ErrorAction SilentlyContinue |
        ForEach-Object {
          Get-ChildItem -LiteralPath (Join-Path $_.FullName 'bin') -Filter "$Name.exe" -File -ErrorAction SilentlyContinue
        }
    } |
    Select-Object -First 1
  if ($hit) { return $hit.FullName }
  throw "Could not find $Name.exe. Install the MySQL client or add MySQL's 'bin' folder to PATH, then reopen PowerShell."
}

function Get-SqlFile([int]$Number) {
  $pattern = '{0:D2}_*.sql' -f $Number
  $found = @(Get-ChildItem $here -Filter $pattern -File)
  if ($found.Count -ne 1) {
    throw "Expected exactly one file matching $pattern in $here, found $($found.Count)."
  }
  return $found[0]
}

function Get-BaseArgs {
  return @('--host', $DbHost, '--port', "$Port", '--user', $User, '--default-character-set=utf8mb4')
}

function Invoke-Sql([string]$Sql, [string]$Db) {
  $a = @(Get-BaseArgs) + @('--batch', '--skip-column-names')
  if ($Db) { $a += @('--database', $Db) }
  $a += @('--execute', $Sql)
  $out = & $mysql @a
  if ($LASTEXITCODE -ne 0) { throw 'A MySQL command failed (see the message above). Stopped.' }
  return $out
}

function Get-DatabaseSpecificSql([string]$Sql) {
  if ($Database -ceq 'enmris') { return $Sql }

  $useReplacement = '${1}`' + $Database + '`' + '${2}'
  $createReplacement = '${1}`' + $Database + '`'
  $Sql = [regex]::Replace(
    $Sql,
    '(?im)^(\s*USE\s+)enmris(\s*;)',
    $useReplacement
  )
  return [regex]::Replace(
    $Sql,
    '(?im)^(\s*CREATE\s+DATABASE\s+IF\s+NOT\s+EXISTS\s+)enmris\b',
    $createReplacement
  )
}

function Invoke-SqlFile($File, [string]$Db) {
  Write-Host "Running $($File.Name) ..."
  $sourceFile = $File.FullName
  $temporaryFile = $null
  if ($Database -cne 'enmris') {
    $content = [System.IO.File]::ReadAllText($File.FullName)
    $content = Get-DatabaseSpecificSql $content
    $temporaryFile = Join-Path ([System.IO.Path]::GetTempPath()) (
      'enmris-setup-{0}.sql' -f [guid]::NewGuid().ToString('N')
    )
    [System.IO.File]::WriteAllText(
      $temporaryFile,
      $content,
      (New-Object System.Text.UTF8Encoding($false))
    )
    $sourceFile = $temporaryFile
  }

  try {
    $path = $sourceFile -replace '\\', '/'
    $a = @(Get-BaseArgs)
    if ($Db) { $a += @('--database', $Db) }
    $a += @('--execute', ('source "' + $path + '"'))
    & $mysql @a
    if ($LASTEXITCODE -ne 0) {
      throw "Failed while running $($File.Name). Stopped; later files were NOT run."
    }
  }
  finally {
    if ($temporaryFile -and (Test-Path $temporaryFile)) {
      Remove-Item $temporaryFile -Force
    }
  }
}

function Confirm-Continue([string]$Message) {
  Write-Host $Message
  $answer = Read-Host 'Type YES to continue'
  if ($answer -cne 'YES') {
    Write-Host 'Cancelled. Nothing was changed.'
    exit 0
  }
}

$mysql = Find-MySqlTool 'mysql'
Write-Host "Using $mysql"

$previousMysqlPwd = $env:MYSQL_PWD
$secure = Read-Host "MySQL password for user '$User'" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:MYSQL_PWD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
}
finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  $secure.Dispose()
}

try {
  Invoke-Sql 'SELECT 1;' $null | Out-Null
  Write-Host 'Connected to MySQL.'

  if ($Mode -eq 'fresh') {
    $schema = Get-SqlFile 1
    $seed = Get-SqlFile 2
    $migrationNumbers = @(Get-ChildItem $here -File |
      Where-Object { $_.Name -match '^\d\d_.*\.sql$' } |
      ForEach-Object { [int]$_.Name.Substring(0, 2) } |
      Sort-Object)
    if ($migrationNumbers.Count -eq 0) {
      throw "No numbered SQL migrations were found in $here."
    }
    $latestMigration = $migrationNumbers[-1]
    if ($BaselineThrough -gt $latestMigration) {
      throw "-BaselineThrough ($BaselineThrough) cannot be higher than the latest migration ($latestMigration)."
    }
    $later = @()
    if ($BaselineThrough -lt $latestMigration) {
      $firstMigration = $BaselineThrough + 1
      $later = @(($firstMigration..$latestMigration) | ForEach-Object { Get-SqlFile $_ })
    }

    $tableCount = [int](Invoke-Sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$Database';" $null |
      Select-Object -First 1)
    if ($tableCount -gt 0) {
      throw "Database '$Database' already has $tableCount tables. 'fresh' is only for an empty database. Use -Mode upgrade for an existing one."
    }

    Write-Host 'These files will be run, in this order:'
    Write-Host "  $($schema.Name)"
    Write-Host "  $($seed.Name)"
    $later | ForEach-Object { Write-Host "  $($_.Name)" }
    Confirm-Continue "This will build the new database '$Database'."

    $selfContained = (Get-Content $schema.FullName -Raw) -match '(?im)^\s*(CREATE\s+(DATABASE|SCHEMA)|USE\s)'
    if ($selfContained) {
      Invoke-SqlFile $schema $null
    }
    else {
      Invoke-Sql ('CREATE DATABASE IF NOT EXISTS `' + $Database + '`;') $null | Out-Null
      Invoke-SqlFile $schema $Database
    }
    Invoke-SqlFile $seed $Database
    foreach ($f in $later) { Invoke-SqlFile $f $Database }

    $counts = ([string](Invoke-Sql 'SELECT (SELECT COUNT(*) FROM products), (SELECT COUNT(*) FROM product_programmes);' $Database |
      Select-Object -First 1)) -split '\s+'
    Write-Host "products: $($counts[0]) (expected 19); product_programmes: $($counts[1]) (expected 18)"
    if ($counts[0] -ne '19' -or $counts[1] -ne '18') {
      Write-Warning 'The counts differ from what the README expects. Check the import.'
    }
    Write-Host 'Fresh database setup finished.'
  }
  else {
    if ($From -lt 1) {
      throw '-From is required in upgrade mode, e.g. -From 20 when migration 19 is the last one applied.'
    }
    if ($To -eq 0) {
      $To = (Get-ChildItem $here -File | Where-Object { $_.Name -match '^\d\d_.*\.sql$' } |
        ForEach-Object { [int]$_.Name.Substring(0, 2) } | Measure-Object -Maximum).Maximum
    }
    if ($From -gt $To) { throw "-From ($From) cannot be higher than -To ($To)." }

    $files = @($From..$To | ForEach-Object { Get-SqlFile $_ })
    Write-Host 'These files will be run, in this order:'
    $files | ForEach-Object { Write-Host "  $($_.Name)" }
    Write-Warning 'Verify -From is the first unapplied migration. Only migrations 19 through 21 are safe to retry; earlier migrations must not be rerun.'
    Confirm-Continue "This will change the existing '$Database' database."

    if (-not $NoBackup) {
      $dump = Find-MySqlTool 'mysqldump'
      $dir = Join-Path $env:USERPROFILE 'enmris-backups'
      New-Item -ItemType Directory -Force -Path $dir | Out-Null
      $backup = Join-Path $dir ('{0}-{1:yyyyMMdd-HHmmss}.sql' -f $Database, (Get-Date))
      $base = @(Get-BaseArgs)
      & $dump @base --routines --triggers --events --single-transaction --no-tablespaces "--result-file=$backup" --databases $Database
      if ($LASTEXITCODE -ne 0) { throw 'Backup failed. Nothing was changed.' }
      Write-Host "Backup saved to $backup (outside the project folder; keep it private)."
    }

    foreach ($f in $files) { Invoke-SqlFile $f $Database }
    Write-Host 'Upgrade finished.'
  }
}
finally {
  if ($null -eq $previousMysqlPwd) {
    Remove-Item Env:\MYSQL_PWD -ErrorAction SilentlyContinue
  }
  else {
    $env:MYSQL_PWD = $previousMysqlPwd
  }
}
