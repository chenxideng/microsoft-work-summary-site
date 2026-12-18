#!/usr/bin/env pwsh
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
#Requires -Version 7.0

<#
.SYNOPSIS
    Refresh and publish partner and reseller FTE data.
.DESCRIPTION
    Validate current Power BI snapshots, retain private rollback backups, and
    synchronize only FTE fields in the existing reseller status database.
.PARAMETER CredentialFile
    Existing encrypted deployment credential.
.PARAMETER LogFile
    Synchronization log path.
.EXAMPLE
    .\sync-fte-reports.ps1
.NOTES
    Used by GCPS-Partner-FTE-Daily-Sync.
#>
[CmdletBinding()]
param(
  [string]$CredentialFile = (Join-Path $PSScriptRoot ".deploy-credential.xml"),
  [string]$LogFile = (Join-Path $PSScriptRoot "fte-sync.log")
)

$ErrorActionPreference = "Stop"
$AppDirectory = Join-Path $PSScriptRoot "gcps-gcr-hk-partners"
$Transport = Join-Path $PSScriptRoot ".github\skills\charles-sync-pmx-fte\scripts\Invoke-DeploymentTransport.ps1"
$VmUser = "charles"
$PortalDirectory = "/var/www/gcps-gcr-hk-partners"
$ReportFiles = @("portal-fte-snapshot.json", "synnex-2t-fte-snapshot.json")
$ImportScript = "import-synnex-2t-statuses.js"
$UploadFiles = @($ReportFiles) + @($ImportScript)

function Write-Log {
  param([string]$Message, [string]$Level = "INFO")
  "{0} [{1}] {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Level, $Message |
    Tee-Object -FilePath $LogFile -Append | Write-Host
}

Write-Log "=== FTE daily sync started ==="
try {
  foreach ($file in @($CredentialFile, $Transport)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Required file not found: $file" }
  }
  $node = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  $startedAt = [DateTimeOffset]::UtcNow
  foreach ($script in @("sync-portal-fte.js", "sync-synnex-2t-fte.js")) {
    & $node (Join-Path $AppDirectory $script) 2>&1 |
      Tee-Object -FilePath $LogFile -Append | Write-Host
    if ($LASTEXITCODE -ne 0) { throw "FTE refresh failed: $script. Check the authenticated Power BI browser session." }
  }

  $resellers = Get-Content -LiteralPath (Join-Path $AppDirectory "synnex-2t-resellers.json") -Raw | ConvertFrom-Json
  $expectedCounts = @(10, @($resellers.partners).Count)
  $hashChecks = @()
  for ($index = 0; $index -lt $ReportFiles.Count; $index++) {
    $file = $ReportFiles[$index]
    $localPath = Join-Path $AppDirectory $file
    $snapshot = Get-Content -LiteralPath $localPath -Raw | ConvertFrom-Json
    if ([DateTimeOffset]$snapshot.syncedAt -lt $startedAt) { throw "FTE snapshot is stale: $file" }
    if (@($snapshot.partners).Count -ne $expectedCounts[$index]) { throw "Unexpected partner count in $file" }
    $matched = @($snapshot.partners | Where-Object { $_.status -eq "Matched" -or $_.fteStatus -eq "Matched" })
    if ($matched.Count -eq 0) { throw "No matched FTE records in $file. Keeping the previous online snapshot." }
    if ($index -eq 0 -and @($snapshot.partners | Where-Object { $_.status -notin @("Matched", "Not found") }).Count) {
      throw "The portal FTE snapshot contains an ambiguous or invalid partner status."
    }
    $hash = (Get-FileHash -LiteralPath $localPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $hashChecks += "'$hash  $file'"
    Write-Log "Validated $file ($($snapshot.partners.Count) partners, $($matched.Count) matched)."
  }
  $importerPath = Join-Path $AppDirectory $ImportScript
  & $node --check $importerPath
  if ($LASTEXITCODE -ne 0) { throw "FTE database importer syntax validation failed." }
  $importerHash = (Get-FileHash -LiteralPath $importerPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $hashChecks += "'$importerHash  $ImportScript'"

  $stamp = [Guid]::NewGuid().ToString("N")
  $remoteStage = "/home/$VmUser/fte-daily-sync/$stamp"
  & $Transport -RepositoryRoot $PSScriptRoot -CredentialFile $CredentialFile -Command "umask 077; mkdir -p -m 700 '$remoteStage'"
  foreach ($file in $UploadFiles) {
    & $Transport -RepositoryRoot $PSScriptRoot -CredentialFile $CredentialFile -LocalPath (Join-Path $AppDirectory $file) -RemotePath "$remoteStage/$file"
  }
  $remoteScript = @"
set -euo pipefail
cd '$remoteStage'
printf '%s\n' $($hashChecks -join ' ') | sha256sum -c -
node --check '$ImportScript'
mkdir -m 700 previous
for file in portal-fte-snapshot.json synnex-2t-fte-snapshot.json '$ImportScript'; do
  cp -p '$PortalDirectory'/"`$file" previous/"`$file"
  chmod --reference='$PortalDirectory'/"`$file" "`$file"
done
mv -f portal-fte-snapshot.json '$PortalDirectory/portal-fte-snapshot.json'
mv -f synnex-2t-fte-snapshot.json '$PortalDirectory/synnex-2t-fte-snapshot.json'
mv -f '$ImportScript' '$PortalDirectory/$ImportScript'
cd '$PortalDirectory'
printf '%s\n' $($hashChecks -join ' ') | sha256sum -c -
node './$ImportScript' --fte-only '$remoteStage/fte-before.json'
curl --silent --show-error --fail http://127.0.0.1:8093/healthz | grep -q '"database":"connected"'
printf '\nFTE_DATABASE_PUBLICATION_OK\n'
"@
  $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($remoteScript.Replace("`r`n", "`n")))
  & $Transport -RepositoryRoot $PSScriptRoot -CredentialFile $CredentialFile -Command "set -eu; printf '%s' '$encoded' | base64 -d > '$remoteStage/publish.sh'; bash -n '$remoteStage/publish.sh'; bash '$remoteStage/publish.sh'"
  Write-Log "=== FTE daily sync completed; online checksums and reseller database FTE verified ==="
} catch {
  Write-Log $_.Exception.Message "ERROR"
  Write-Log "=== FTE daily sync failed ===" "ERROR"
  exit 1
}
