param(
  [string]$LogFile = (Join-Path $PSScriptRoot "pmx-status-sync.log")
)

$ErrorActionPreference = "Stop"
$app = Join-Path $PSScriptRoot "gcps-gcr-hk-partners"
$stage = Join-Path ([IO.Path]::GetTempPath()) ("gcps-pmx-" + [Guid]::NewGuid().ToString("N"))
$lock = $null
$previousToken = $env:PMX_ACCESS_TOKEN

function Write-Log([string]$Message) {
  "{0} {1}" -f ([DateTimeOffset]::Now.ToString("yyyy-MM-dd HH:mm:ss zzz")), $Message |
    Tee-Object -FilePath $LogFile -Append | Write-Host
}

function Invoke-Guest([string]$Script, [string]$Sentinel) {
  $scriptPath = Join-Path $stage "command.sh"
  [IO.File]::WriteAllText($scriptPath, $Script.Replace("`r`n", "`n"), [Text.UTF8Encoding]::new($false))
  $messages = & az vm run-command invoke --resource-group token-pro --name token-pro `
    --command-id RunShellScript --scripts "@$scriptPath" --query "value[].message" --output tsv 2>&1
  if ($LASTEXITCODE -ne 0 -or ($messages -join "`n") -notmatch [regex]::Escape($Sentinel)) {
    throw "Azure PMX publication failed: $($messages -join "`n")"
  }
  Write-Log ($messages -join "`n")
}

try {
  $lock = [IO.File]::Open((Join-Path $PSScriptRoot ".pmx-status-sync.lock"),
    [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  New-Item -ItemType Directory -Path $stage | Out-Null
  Write-Log "PMX daily refresh started (GET-only source access)."
  $accountsJson = & az account list --all --query "[].{id:id,tenant:tenantId,user:user.name}" -o json
  if ($LASTEXITCODE -ne 0) { throw "Cannot read existing Azure CLI accounts." }
  $work = $accountsJson | ConvertFrom-Json | Where-Object {
    $_.tenant -eq "72f988bf-86f1-41af-91ab-2d7cd011db47" -and $_.user -ieq "chenxideng@microsoft.com"
  } | Select-Object -First 1
  if (-not $work) { throw "PMX company account is unavailable. Sign in to Azure CLI with the existing company account." }
  $tokenJson = & az account get-access-token --subscription $work.id `
    --resource "https://microsoftsales.crm.dynamics.com" -o json
  if ($LASTEXITCODE -ne 0) { throw "PMX authentication expired. Renew the company Azure CLI sign-in; the live snapshot was not changed." }
  try {
    $env:PMX_ACCESS_TOKEN = ($tokenJson | ConvertFrom-Json).accessToken
    $candidate = Join-Path $stage "pmx-projects.json"
    $startedAt = [DateTimeOffset]::UtcNow
    $output = & node (Join-Path $app "refresh-pmx-projects.js") $candidate 2>&1
    if ($LASTEXITCODE -ne 0) { throw "PMX extraction failed: $($output -join "`n")" }
    Write-Log ($output -join "`n")
  } finally {
    $env:PMX_ACCESS_TOKEN = $previousToken
    $tokenJson = $null
  }
  $snapshot = Get-Content -LiteralPath $candidate -Raw | ConvertFrom-Json
  if ($snapshot.readOnly -ne $true -or $snapshot.coverage.complete -ne $true `
      -or [DateTimeOffset]$snapshot.generatedAt -lt $startedAt) {
    throw "Refusing an incomplete or stale PMX candidate."
  }
  $snapshotHash = (Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash.ToLowerInvariant()
  $compressed = Join-Path $stage "snapshot.br"
  & node -e "const fs=require('fs'),z=require('zlib');fs.writeFileSync(process.argv[2],z.brotliCompressSync(fs.readFileSync(process.argv[1])));" $candidate $compressed
  if ($LASTEXITCODE -ne 0) { throw "PMX snapshot compression failed." }
  $compressedHash = (Get-FileHash -LiteralPath $compressed -Algorithm SHA256).Hash.ToLowerInvariant()
  $encoded = [Convert]::ToBase64String([IO.File]::ReadAllBytes($compressed))
  $runId = [Guid]::NewGuid().ToString("N")
  $remoteStage = "/home/charles/pmx-daily-sync/$runId"
  $chunks = [Math]::Ceiling($encoded.Length / 28000)
  for ($index = 0; $index -lt $chunks; $index++) {
    $chunk = $encoded.Substring($index * 28000, [Math]::Min(28000, $encoded.Length - $index * 28000))
    $sentinel = "PMX_CHUNK_${index}_OK"
    $upload = @"
#!/usr/bin/env bash
if [ -z "`${BASH_VERSION:-}" ]; then exec /bin/bash "`$0" "`$@"; fi
set -euo pipefail
umask 077
mkdir -p '$remoteStage'
printf '%s' '$chunk' > '$remoteStage/chunk-$($index.ToString("D4"))'
printf '\n$sentinel\n'
"@
    Invoke-Guest $upload $sentinel
  }
  $publisher = Get-Content -LiteralPath (Join-Path $app "publish-pmx-snapshot.sh") -Raw
  $publisher = $publisher.Replace("__STAGE__", $remoteStage).Replace("__COMPRESSED_HASH__", $compressedHash).Replace("__SNAPSHOT_HASH__", $snapshotHash).Replace("__CHUNKS__", [string]$chunks)
  Invoke-Guest $publisher "PMX_DAILY_PUBLICATION_OK $snapshotHash"
  Write-Log "PMX daily refresh completed; published $($snapshot.generatedAt), SHA256 $snapshotHash."
} catch {
  Write-Log "ERROR: $($_.Exception.Message)"
  exit 1
} finally {
  $env:PMX_ACCESS_TOKEN = $previousToken
  if ($lock) { $lock.Dispose() }
  if (Test-Path -LiteralPath $stage) {
    foreach ($name in @("command.sh", "pmx-projects.json", "snapshot.br")) {
      $file = Join-Path $stage $name
      if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    Remove-Item -LiteralPath $stage
  }
}
