#!/usr/bin/env pwsh
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
#Requires -Version 7.0

<#
.SYNOPSIS
    Publish the ten mapped Scout reports to existing partner report spaces.
.DESCRIPTION
    Validate identities, back up live/local reports, publish only mapped HTML,
    and align local portal files and the existing daily job's canonical inputs.
.PARAMETER SourceDirectory
    Explicit Scout export directory. Original exports remain unchanged.
.PARAMETER RepositoryRoot
    Existing partner website repository.
.PARAMETER WorkDirectory
    New private directory for rollback copies and publication evidence.
.PARAMETER PreservePartnerOneId
    Explicit mapped partners whose existing reports must remain unchanged.
.PARAMETER CanonicalDirectory
    Machine-local daily-job input directory, replacing the legacy path when supplied.
.PARAMETER ValidateOnly
    Validate files without credentials, uploads, or local replacements.
.EXAMPLE
    .\Publish-PartnerReports.ps1 -SourceDirectory 'C:\Scout\export' -ValidateOnly
.NOTES
    Uses existing Azure VM and deployment authentication; creates no resources.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$SourceDirectory,
  [Parameter(Mandatory = $false)]
  [string]$RepositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\..')),
  [Parameter(Mandatory = $false)]
  [string]$WorkDirectory = (Join-Path ([IO.Path]::GetTempPath()) ('charles-partner-reports-' + [Guid]::NewGuid().ToString('N'))),
  [Parameter(Mandatory = $false)]
  [string[]]$PreservePartnerOneId = @(),
  [Parameter(Mandatory = $false)]
  [string]$CanonicalDirectory,
  [Parameter(Mandatory = $false)]
  [switch]$ValidateOnly
)

$ErrorActionPreference = 'Stop'

#region Functions
function Get-PartnerReportConfiguration {
  <#
  .SYNOPSIS
      Read the legacy script's literal mapping without executing that script.
  .OUTPUTS
      System.Management.Automation.PSCustomObject
  #>
  [CmdletBinding()]
  [OutputType([pscustomobject])]
  param([string]$Root)
  $Errors = $null
  $Ast = [System.Management.Automation.Language.Parser]::ParseFile(
    (Join-Path $Root 'sync-spdasp-reports.ps1'), [ref]$null, [ref]$Errors)
  if ($Errors.Count) { throw ($Errors | Out-String) }
  $Assignment = $Ast.Find({
    param($Node)
    $Node -is [System.Management.Automation.Language.AssignmentStatementAst] -and
      $Node.Left -is [System.Management.Automation.Language.VariableExpressionAst] -and
      $Node.Left.VariablePath.UserPath -eq 'ReportMap'
  }, $true)
  if (-not $Assignment) { throw 'The existing partner report mapping was not found.' }
  $Literal = $Assignment.Right.Find({
    param($Node)
    $Node -is [System.Management.Automation.Language.HashtableAst]
  }, $true)
  if (-not $Literal) { throw 'The partner report mapping must remain a literal hashtable.' }
  $Map = $Literal.SafeGetValue()
  $SourceParameter = $Ast.ParamBlock.Parameters |
    Where-Object { $_.Name.VariablePath.UserPath -eq 'SourceDirectory' }
  $Canonical = [string]$SourceParameter.DefaultValue.SafeGetValue()
  if ($CanonicalDirectory) { $Canonical = [IO.Path]::GetFullPath($CanonicalDirectory) }
  if ($Map.Count -ne 10 -or -not $Canonical) { throw 'Unexpected report mapping or canonical input configuration.' }
  return [pscustomobject]@{ Map = $Map; Canonical = $Canonical }
}

function Get-ReportInputs {
  <#
  .SYNOPSIS
      Validate all assigned reports against the non-executable configuration.
  #>
  [CmdletBinding()]
  param([string]$Root, [string]$Source, [string[]]$PreserveIds = @())
  if (-not (Test-Path -LiteralPath $Source -PathType Container)) {
    throw "Scout report directory does not exist: $Source"
  }
  $Configuration = Get-PartnerReportConfiguration -Root $Root
  $Map = $Configuration.Map
  $Canonical = $Configuration.Canonical
  if (@($PreserveIds | Select-Object -Unique).Count -ne $PreserveIds.Count -or
    @($PreserveIds | Where-Object { $_ -notmatch '^\d+$' -or $_ -notin $Map.Values.PartnerOneId }).Count) {
    throw 'Preserved partner IDs must be unique identities from the existing report map.'
  }
  if ($PreserveIds.Count -eq $Map.Count) { throw 'No reports remain to publish; leave the existing set unchanged.' }
  $Actual = @(Get-ChildItem -LiteralPath $Source -File -Filter '*.html')
  if ($Actual.Count -ne $Map.Count -or
    @(Compare-Object @($Map.Keys | Sort-Object) @($Actual.Name | Sort-Object)).Count) {
    throw 'Expected exactly the ten mapped Scout HTML files; refusing a partial or substituted report set.'
  }
  $Rows = @(
    foreach ($Name in ($Map.Keys | Sort-Object)) {
      $Entry = $Map[$Name]
      if ($Entry.Target -notmatch '^[a-z0-9-]+\.html$' -or $Entry.PartnerOneId -notmatch '^\d+$') {
        throw "Invalid target or partner identity in the existing report map: $Name"
      }
      $Preserve = [string]$Entry.PartnerOneId -in $PreserveIds
      $SourcePath = if ($Preserve) {
        Join-Path $Root ('gcps-gcr-hk-partners\spdasp-reports\' + $Entry.Target)
      } else { Join-Path $Source $Name }
      if (-not (Test-Path -LiteralPath $SourcePath -PathType Leaf)) {
        throw "The assigned report is unavailable: $SourcePath"
      }
      $Html = Get-Content -LiteralPath $SourcePath -Raw -Encoding utf8
      if ([string]::IsNullOrWhiteSpace($Html) -or $Html -notmatch '(?i)<!doctype html|<html' -or
        -not $Html.Contains("Partner One ID: $($Entry.PartnerOneId)") -or
        -not $Html.Contains("Partner: $($Entry.LegalName)")) {
        throw "Report HTML or partner identity does not match the assigned space: $Name"
      }
      [pscustomobject]@{
        SourceFile = $Name
        SourcePath = $SourcePath
        file = $Entry.Target
        partnerOneId = $Entry.PartnerOneId
        legalName = $Entry.LegalName
        sha256 = (Get-FileHash -LiteralPath $SourcePath -Algorithm SHA256).Hash.ToLowerInvariant()
        preserve = $Preserve
      }
    }
  )
  if (@($Rows.file | Select-Object -Unique).Count -ne 10) { throw 'Duplicate partner report destinations.' }
  $Validator = @'
const fs=require('node:fs'),vm=require('node:vm');
for(const file of process.argv.slice(1)){
  const html=fs.readFileSync(file,'utf8');
  for(const block of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
    if(!block[2].trim()||/type\s*=\s*["']application\/(?:ld\+)?json["']/i.test(block[1]))continue;
    new vm.Script(block[2],{filename:file});
  }
}
'@
  $Validation = & node -e $Validator @($Rows.SourcePath) 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Report script syntax validation failed: $($Validation -join "`n")" }
  return [pscustomobject]@{ Rows = $Rows; Canonical = $Canonical }
}

function Publish-PartnerReports {
  <#
  .SYNOPSIS
      Publish a validated report set with backups and exact local/live hashes.
  .OUTPUTS
      System.Management.Automation.PSCustomObject
  #>
  [CmdletBinding()]
  [OutputType([pscustomobject])]
  param([pscustomobject]$Inputs)

  if (Test-Path -LiteralPath $WorkDirectory) { throw 'Use a new work directory so rollback evidence cannot be overwritten.' }
  if (-not (Test-Path -LiteralPath $Inputs.Canonical -PathType Container)) {
    throw 'The existing daily job canonical source directory is unavailable.'
  }
  $Transport = Join-Path $PSScriptRoot 'Invoke-DeploymentTransport.ps1'
  $CredentialFile = Join-Path $RepositoryRoot '.deploy-credential.xml'
  foreach ($Required in @($Transport, $CredentialFile)) {
    if (-not (Test-Path -LiteralPath $Required -PathType Leaf)) { throw "Missing existing deployment prerequisite: $Required" }
  }
  $Incoming = Join-Path $WorkDirectory 'incoming'
  New-Item -ItemType Directory -Path $Incoming | Out-Null
  $LocalTargets = @(
    foreach ($Kind in @('canonical', 'portal')) {
      $Backup = Join-Path $WorkDirectory "previous-$Kind"
      New-Item -ItemType Directory -Path $Backup | Out-Null
      foreach ($Row in $Inputs.Rows) {
        $Name = if ($Kind -eq 'canonical') { $Row.SourceFile } else { $Row.file }
        $Parent = if ($Kind -eq 'canonical') { $Inputs.Canonical } else { Join-Path $RepositoryRoot 'gcps-gcr-hk-partners\spdasp-reports' }
        $Target = Join-Path $Parent $Name
        $Before = $null
        if (Test-Path -LiteralPath $Target -PathType Leaf) {
          $Before = (Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash
          Copy-Item -LiteralPath $Target -Destination (Join-Path $Backup $Name)
        }
        if ($Row.preserve -and (-not $Before -or $Before.ToLowerInvariant() -ne $Row.sha256)) {
          throw "Preserved local/canonical report differs from the retained report: $Target"
        }
        [pscustomobject]@{ Path = $Target; Before = $Before; Row = $Row }
      }
    }
  )
  foreach ($Row in $Inputs.Rows) {
    $Staged = Join-Path $Incoming $Row.file
    Copy-Item -LiteralPath $Row.SourcePath -Destination $Staged
    if ((Get-FileHash -LiteralPath $Staged -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Row.sha256) {
      throw "Scout source changed while staging: $($Row.SourceFile)"
    }
  }
  $ManifestPath = Join-Path $WorkDirectory 'report-manifest.json'
  @{ spdAspReports = @($Inputs.Rows | Select-Object file, partnerOneId, legalName, sha256, preserve) } |
    ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $ManifestPath -Encoding utf8
  $RemoteStage = '/home/charles/partner-report-sync/' + [Guid]::NewGuid().ToString('N')
  $Template = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'publish-partner-reports.sh') -Raw
  $PublishPath = Join-Path $WorkDirectory 'publish.sh'
  [IO.File]::WriteAllText($PublishPath, $Template.Replace('__STAGE__', $RemoteStage).Replace("`r`n", "`n"),
    [Text.UTF8Encoding]::new($false))
  $Bash = [IO.Path]::GetFullPath((Join-Path (Split-Path (Get-Command git -CommandType Application -ErrorAction Stop).Source -Parent) '..\bin\bash.exe'))
  & $Bash -n $PublishPath
  if ($LASTEXITCODE -ne 0) { throw 'Report publisher shell syntax validation failed.' }
  & $Transport -RepositoryRoot $RepositoryRoot -Command "umask 077; mkdir -p -m 700 '$RemoteStage'" | Write-Host
  foreach ($Row in $Inputs.Rows) {
    & $Transport -RepositoryRoot $RepositoryRoot -LocalPath (Join-Path $Incoming $Row.file) -RemotePath "$RemoteStage/$($Row.file)" | Write-Host
  }
  & $Transport -RepositoryRoot $RepositoryRoot -LocalPath $ManifestPath -RemotePath "$RemoteStage/manifest.json" | Write-Host
  $Messages = & az vm run-command invoke --resource-group token-pro --name token-pro `
    --command-id RunShellScript --scripts "@$PublishPath" --query 'value[].message' --output tsv 2>&1
  if ($LASTEXITCODE -ne 0 -or ($Messages -join "`n") -notmatch 'PARTNER_REPORT_PUBLICATION_OK') {
    throw "Report publication failed; retain rollback evidence: $($Messages -join "`n")"
  }
  Write-Host ($Messages -join "`n")
  foreach ($Target in $LocalTargets) {
    $Current = if (Test-Path -LiteralPath $Target.Path -PathType Leaf) {
      (Get-FileHash -LiteralPath $Target.Path -Algorithm SHA256).Hash
    } else { $null }
    if ($Current -ne $Target.Before) { throw "Local report changed during publication; refusing to overwrite: $($Target.Path)" }
  }
  foreach ($Target in $LocalTargets) {
    if (-not $Target.Row.preserve) {
      New-Item -ItemType Directory -Path (Split-Path $Target.Path -Parent) -Force | Out-Null
      Copy-Item -LiteralPath (Join-Path $Incoming $Target.Row.file) -Destination $Target.Path
    }
    if ((Get-FileHash -LiteralPath $Target.Path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Target.Row.sha256) {
      throw "Local scheduled-job or portal report hash differs: $($Target.Path)"
    }
  }
  foreach ($Row in $Inputs.Rows) { Remove-Item -LiteralPath (Join-Path $Incoming $Row.file) }
  Remove-Item -LiteralPath $Incoming
  return [pscustomobject]@{
    PublishedReports = @($Inputs.Rows | Where-Object { -not $_.preserve }).Count
    PreservedReports = @($Inputs.Rows | Where-Object { $_.preserve }).Count
    PreservedPartnerOneIds = @($Inputs.Rows | Where-Object { $_.preserve } | Select-Object -ExpandProperty partnerOneId)
    RemoteRollback = "$RemoteStage/previous"
    ManifestPath = $ManifestPath
    WorkDirectory = $WorkDirectory
    CanonicalInputsAligned = $true
    LocalPortalAligned = $true
  }
}
#endregion Functions

#region Main Execution
if ($MyInvocation.InvocationName -ne '.') {
  try {
    $Inputs = Get-ReportInputs -Root $RepositoryRoot -Source $SourceDirectory -PreserveIds $PreservePartnerOneId
    if ($ValidateOnly) {
      $Inputs.Rows | Select-Object SourceFile, file, partnerOneId, sha256, preserve
    } else {
      Publish-PartnerReports -Inputs $Inputs
    }
    exit 0
  } catch {
    Write-Error -ErrorAction Continue "Partner report synchronization failed: $($_.Exception.Message)"
    exit 1
  }
}
#endregion Main Execution
