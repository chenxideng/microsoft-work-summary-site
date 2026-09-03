param(
  [string]$SourceDirectory = "C:\Users\chenxideng\Documents\Scout\00 - Partner Web SPDASP Status",
  [string]$CredentialFile = (Join-Path $PSScriptRoot ".deploy-credential.xml"),
  [string]$LogFile = (Join-Path $PSScriptRoot "spdasp-sync.log")
)

$ErrorActionPreference = "Stop"
$VmHost = "57.158.25.229"
$VmUser = "charles"
$PortalDirectory = "/var/www/gcps-gcr-hk-partners"
$Plink = "C:\Program Files\PuTTY\plink.exe"
$Pscp = "C:\Program Files\PuTTY\pscp.exe"

$ReportMap = [ordered]@{
  "1016029_ACW Solutions Limited.html" = @{ Target = "acw.html"; PartnerOneId = "1016029"; LegalName = "ACW Solutions Limited" }
  "1069110_Eastech Systems Limited.html" = @{ Target = "eastech.html"; PartnerOneId = "1069110"; LegalName = "Eastech Systems Limited" }
  "1202533_Tech Data Corporation.html" = @{ Target = "td-synnex.html"; PartnerOneId = "1202533"; LegalName = "Tech Data Corporation" }
  "1372443_Superhub Limited.html" = @{ Target = "superhub.html"; PartnerOneId = "1372443"; LegalName = "Superhub Limited" }
  "1817499_聯強國際.html" = @{ Target = "synnex-hk.html"; PartnerOneId = "1817499"; LegalName = "聯強國際" }
  "3076274_Multisoft Limited.html" = @{ Target = "multisoft.html"; PartnerOneId = "3076274"; LegalName = "Multisoft Limited" }
  "4371718_Hong Kong Telecommunications (HKT) Limited.html" = @{ Target = "hkt.html"; PartnerOneId = "4371718"; LegalName = "Hong Kong Telecommunications (HKT) Limited" }
  "4856674_Xenus Technology Limited.html" = @{ Target = "xenus.html"; PartnerOneId = "4856674"; LegalName = "Xenus Technology Limited" }
  "4955932_Leading Edge Group Limited.html" = @{ Target = "leading-edge.html"; PartnerOneId = "4955932"; LegalName = "Leading Edge Group Limited" }
  "5307909_Lenovo Software.html" = @{ Target = "lenovo.html"; PartnerOneId = "5307909"; LegalName = "Lenovo Software" }
}

function Write-Log {
  param([string]$Message, [string]$Level = "INFO")
  $line = "{0} [{1}] {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Level, $Message
  $line | Tee-Object -FilePath $LogFile -Append | Write-Host
}

function Assert-Inputs {
  if (-not (Test-Path -LiteralPath $SourceDirectory -PathType Container)) {
    throw "SPD/ASP source directory not found: $SourceDirectory"
  }
  if (-not (Test-Path -LiteralPath $CredentialFile -PathType Leaf)) {
    throw "Deployment credential not found: $CredentialFile"
  }
  foreach ($tool in @($Plink, $Pscp)) {
    if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw "PuTTY tool not found: $tool" }
  }
  $actualFiles = @(Get-ChildItem -LiteralPath $SourceDirectory -File -Filter "*.html")
  if ($actualFiles.Count -ne $ReportMap.Count) {
    throw "Expected exactly $($ReportMap.Count) HTML reports, but found $($actualFiles.Count). Sync aborted."
  }
  $expectedNames = @($ReportMap.Keys)
  $unexpected = @($actualFiles.Name | Where-Object { $_ -notin $expectedNames })
  $missing = @($expectedNames | Where-Object { -not (Test-Path -LiteralPath (Join-Path $SourceDirectory $_) -PathType Leaf) })
  if ($unexpected.Count -or $missing.Count) {
    throw "Report set mismatch. Missing: $($missing -join ', '); unexpected: $($unexpected -join ', ')."
  }
  if (@($ReportMap.Values.Target | Select-Object -Unique).Count -ne $ReportMap.Count) {
    throw "Duplicate deployment filenames exist in the Partner mapping."
  }
  foreach ($sourceName in $ReportMap.Keys) {
    $mapping = $ReportMap[$sourceName]
    $sourcePath = Join-Path $SourceDirectory $sourceName
    $html = Get-Content -LiteralPath $sourcePath -Raw
    if ($html -notmatch '(?i)<!doctype html|<html') { throw "Report is not valid HTML: $sourceName" }
    if ($html -notmatch [regex]::Escape("Partner One ID: $($mapping.PartnerOneId)")) {
      throw "Partner One ID mismatch in $sourceName. Expected $($mapping.PartnerOneId). Sync aborted."
    }
    if ($html -notmatch [regex]::Escape("Partner: $($mapping.LegalName)")) {
      throw "Partner name mismatch in $sourceName. Expected '$($mapping.LegalName)'. Sync aborted."
    }
  }
}

Write-Log "=== SPD/ASP weekly sync started ==="
try {
  Assert-Inputs
  $credential = Import-Clixml -LiteralPath $CredentialFile
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential.Password)
  $password = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $remoteStage = "/home/$VmUser/spdasp-sync-$stamp"
  $localStage = Join-Path $env:TEMP "spdasp-sync-$stamp"
  try {
    New-Item -ItemType Directory -Path $localStage | Out-Null
    foreach ($entry in $ReportMap.GetEnumerator()) {
      Copy-Item -LiteralPath (Join-Path $SourceDirectory $entry.Key) -Destination (Join-Path $localStage $entry.Value.Target)
    }
    & $Plink -ssh -batch -l $VmUser -pw $password $VmHost "mkdir -p $remoteStage"
    if ($LASTEXITCODE) { throw "Could not create remote staging directory." }

    foreach ($entry in $ReportMap.GetEnumerator()) {
      $stagedPath = Join-Path $localStage $entry.Value.Target
      & $Pscp -batch -pw $password $stagedPath "${VmUser}@${VmHost}:$remoteStage/$($entry.Value.Target)"
      if ($LASTEXITCODE) { throw "Upload failed for $($entry.Key)." }
      Write-Log "Uploaded $($entry.Key) [$($entry.Value.PartnerOneId) · $($entry.Value.LegalName)] -> $($entry.Value.Target)"
    }

    $remoteScript = @"
set -euo pipefail
portal='$PortalDirectory'
stage='$remoteStage'
incoming="`$portal/.spdasp-reports-$stamp"
target="`$portal/spdasp-reports"
backup="`$portal/spdasp-reports.backup-$stamp"
echo '$password' | sudo -S mkdir -p "`$incoming"
echo '$password' | sudo -S cp "`$stage"/*.html "`$incoming"/
count=`$(find "`$incoming" -maxdepth 1 -type f -name '*.html' | wc -l)
[ "`$count" -eq 10 ]
echo '$password' | sudo -S chown -R charles:charles "`$incoming"
echo '$password' | sudo -S chmod 750 "`$incoming"
echo '$password' | sudo -S chmod 640 "`$incoming"/*.html
if [ -d "`$target" ]; then echo '$password' | sudo -S mv "`$target" "`$backup"; fi
echo '$password' | sudo -S mv "`$incoming" "`$target"
echo '$password' | sudo -S find "`$portal" -maxdepth 1 -type d -name 'spdasp-reports.backup-*' -mtime +35 -exec rm -rf {} +
rm -rf "`$stage"
sha256sum "`$target"/*.html
"@
    $remoteScript = $remoteScript.Replace("`r`n", "`n")
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($remoteScript))
    & $Plink -ssh -batch -l $VmUser -pw $password $VmHost "echo $encoded | base64 -d | bash"
    if ($LASTEXITCODE) { throw "Remote report activation failed; the previous report set remains available." }
    Write-Log "All ten Partner reports activated atomically."
  } finally {
    if (Test-Path -LiteralPath $localStage) { Remove-Item -LiteralPath $localStage -Recurse -Force }
    if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  }
  Write-Log "=== SPD/ASP weekly sync completed ==="
} catch {
  Write-Log $_.Exception.Message "ERROR"
  Write-Log "=== SPD/ASP weekly sync failed ===" "ERROR"
  exit 1
}
