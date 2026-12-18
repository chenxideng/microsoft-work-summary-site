#!/usr/bin/env pwsh
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
#Requires -Version 7.4
<#
.SYNOPSIS
    Install, configure, inspect, or run the partner synchronization connectors.
.DESCRIPTION
    Default Check is read-only. Environment changes require an explicit action.
    New computers require their own sign-ins, host verification and DPAPI file.
.PARAMETER Action
    Check, Install, ConfigureDeployment, OpenSources, RestorePrivateInputs,
    RegisterTasks, Pmx, Fte, Scout, or Reports.
.PARAMETER RepositoryRoot
    Complete website checkout; copying only SKILL.md is insufficient.
.PARAMETER StatePath
    Machine-local non-secret connector configuration.
.PARAMETER ReportDirectory
    Canonical daily report inputs on this computer.
.PARAMETER SourceDirectory
    Explicit validated Scout report folder for publication-only Reports.
.EXAMPLE
    .\Initialize-SyncEnvironment.ps1 -Action Check
.NOTES
    Does not provision Azure resources, bypass MFA, or deploy application code.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [ValidateSet('Check', 'Install', 'ConfigureDeployment', 'OpenSources', 'RestorePrivateInputs', 'RegisterTasks', 'Pmx', 'Fte', 'Scout', 'Reports')]
    [string]$Action = 'Check',
    [Parameter(Mandatory = $false)]
    [string]$RepositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\..')),
    [Parameter(Mandatory = $false)]
    [string]$StatePath = (Join-Path $env:LOCALAPPDATA 'CharlesPartnerSync\environment.json'),
    [Parameter(Mandatory = $false)]
    [string]$ReportDirectory,
    [Parameter(Mandatory = $false)]
    [string]$SourceDirectory
)
$ErrorActionPreference = 'Stop'

#region Functions
function Get-SyncTools {
    [CmdletBinding()]
    param()
    $Paths = @{}
    foreach ($Name in @('git', 'node', 'az', 'plink', 'pscp', 'msedge')) {
        $Found = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue |
            Select-Object -First 1
        $Paths[$Name] = if ($Found) { $Found.Source } else { $null }
    }
    $Candidates = @{
        git = @("$env:ProgramFiles\Git\cmd\git.exe", "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe")
        node = @("$env:ProgramFiles\nodejs\node.exe")
        az = @("$env:ProgramFiles\Microsoft SDKs\Azure\CLI2\wbin\az.cmd",
            "${env:ProgramFiles(x86)}\Microsoft SDKs\Azure\CLI2\wbin\az.cmd")
        plink = @("$env:ProgramFiles\PuTTY\plink.exe")
        pscp = @("$env:ProgramFiles\PuTTY\pscp.exe")
        msedge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
            "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")
    }
    $Programs = Join-Path $env:LOCALAPPDATA 'Programs'
    if (Test-Path -LiteralPath $Programs) {
        $Candidates.node += @(Get-ChildItem -LiteralPath $Programs -Directory -Filter 'node-v*-win-x64' |
            Sort-Object LastWriteTime -Descending | ForEach-Object { Join-Path $_.FullName 'node.exe' })
        $Candidates.az += @(Get-ChildItem -LiteralPath $Programs -Directory -Filter 'AzureCLI-*' |
            Sort-Object LastWriteTime -Descending | ForEach-Object { Join-Path $_.FullName 'bin\az.cmd' })
    }
    foreach ($Name in $Candidates.Keys) {
        if (-not $Paths[$Name]) {
            $Paths[$Name] = $Candidates[$Name] |
                Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
        }
    }
    return $Paths
}

function Get-MissingSyncFiles {
    [CmdletBinding()]
    param([string]$Root, [object]$Manifest)
    foreach ($File in $Manifest.requiredRepositoryFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $Root $File) -PathType Leaf)) { $File }
    }
}

function Get-SyncTaskDefinitions {
    [CmdletBinding()]
    param([object]$Manifest, [string]$CanonicalReports)
    $Manifest.tasks | Where-Object { $_.action -ne 'Reports' -or $CanonicalReports }
}

function Get-MissingSyncInputs {
    [CmdletBinding()]
    param([string]$Root, [object]$Manifest)
    foreach ($File in $Manifest.privateInputs) {
        if (-not (Test-Path -LiteralPath (Join-Path $Root "gcps-gcr-hk-partners\$File") -PathType Leaf)) { $File }
    }
}

function Set-SyncPrivateExclusions {
    [CmdletBinding()]
    param([string]$Root, [object]$Manifest, [string]$Git)
    $Exclude = & $Git -C $Root rev-parse --path-format=absolute --git-path info/exclude
    if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve this checkout Git exclusions.' }
    $Entries = @('/.deploy-credential.xml', '/gcps-gcr-hk-partners/spdasp-reports/',
        '/gcps-gcr-hk-partners/.env') + @($Manifest.privateInputs | ForEach-Object {
            '/gcps-gcr-hk-partners/' + $_
        })
    $Existing = if (Test-Path -LiteralPath $Exclude) { [IO.File]::ReadAllText($Exclude) } else { '' }
    $Missing = @($Entries | Where-Object { $_ -notin ($Existing -split '\r?\n') })
    if ($Missing.Count) {
        [IO.File]::AppendAllText($Exclude, "`n" + ($Missing -join "`n") + "`n")
    }
}
#endregion

#region Main Execution
if ($MyInvocation.InvocationName -ne '.') {
    try {
        if (-not $IsWindows) { throw 'These owner-computer connectors require Windows.' }
        $RepositoryRoot = [IO.Path]::GetFullPath($RepositoryRoot)
        $Manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\connectors.json') -Raw | ConvertFrom-Json
        $MissingFiles = @(Get-MissingSyncFiles -Root $RepositoryRoot -Manifest $Manifest)
        if ($MissingFiles.Count) { throw "Incomplete checkout; missing connector files: $($MissingFiles -join ', ')" }
        $Tools = Get-SyncTools
        if ($Action -eq 'Install') {
            $Winget = (Get-Command winget -CommandType Application -ErrorAction Stop).Source
            $Packages = @($Tools.Keys | Where-Object { -not $Tools[$_] } |
                ForEach-Object { $Manifest.tools.$_ } | Select-Object -Unique)
            foreach ($Package in $Packages) {
                & $Winget install --id $Package --exact --source winget --silent --disable-interactivity `
                    --accept-package-agreements --accept-source-agreements
                if ($LASTEXITCODE -notin @(0, -1978335189)) {
                    throw "Official package installation failed for $Package (exit $LASTEXITCODE)."
                }
            }
            $env:PATH = [Environment]::GetEnvironmentVariable('PATH', 'Machine') + ';' +
                [Environment]::GetEnvironmentVariable('PATH', 'User')
            $Tools = Get-SyncTools
        }
        $MissingTools = @($Tools.Keys | Where-Object { -not $Tools[$_] })
        if ($MissingTools.Count) { throw "Missing tools: $($MissingTools -join ', '). Run -Action Install; use only official alternatives in the connector guide." }
        $NodeCheck = & $Tools.node -p 'Number(process.versions.node.split(".")[0]) >= 22 && typeof fetch === "function" && typeof WebSocket === "function"'
        if ($LASTEXITCODE -ne 0 -or $NodeCheck -cne 'true') { throw 'Install Node.js 22 or later with global fetch and WebSocket.' }
        $env:PATH = (@($Tools.Values | ForEach-Object { Split-Path $_ -Parent } | Select-Object -Unique) -join ';') + ';' + $env:PATH
        $StatePath = [IO.Path]::GetFullPath($StatePath)
        if ($StatePath.StartsWith($RepositoryRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Keep machine state and browser profiles outside the checkout.'
        }
        $State = if (Test-Path -LiteralPath $StatePath) {
            Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json -AsHashtable
        } else {
            @{ repositoryRoot = $RepositoryRoot; sshHostKey = $null; reportDirectory = $null }
        }
        if ($State.repositoryRoot -ine $RepositoryRoot) {
            throw 'This state belongs to another checkout. Supply a separate StatePath.'
        }
        if ($ReportDirectory) { $State.reportDirectory = [IO.Path]::GetFullPath($ReportDirectory) }
        $Transport = Join-Path $PSScriptRoot 'Invoke-DeploymentTransport.ps1'
        if ($State.sshHostKey) { $env:GCPS_SSH_HOST_KEY = $State.sshHostKey }
        if ($Action -eq 'ConfigureDeployment') {
            $Messages = & $Tools.az vm run-command invoke --resource-group token-pro --name token-pro `
                --command-id RunShellScript --scripts 'ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256' `
                --query 'value[].message' --output tsv
            if ($LASTEXITCODE -ne 0) { throw 'Existing Azure deployment sign-in/VM access is required; no account was switched.' }
            $Match = [regex]::Match(($Messages -join "`n"), 'SHA256:[A-Za-z0-9+/]{43}(?![A-Za-z0-9+/])')
            if (-not $Match.Success) { throw 'The authenticated VM did not return its SSH host fingerprint.' }
            if ($State.sshHostKey -and $State.sshHostKey -cne $Match.Value) {
                throw 'The trusted SSH host key changed. Investigate before replacing its pin.'
            }
            $State.sshHostKey = $Match.Value
            Set-SyncPrivateExclusions -Root $RepositoryRoot -Manifest $Manifest -Git $Tools.git
            $CredentialPath = Join-Path $RepositoryRoot '.deploy-credential.xml'
            if (-not (Test-Path -LiteralPath $CredentialPath)) {
                $Credential = Get-Credential -UserName charles -Message 'Existing portal SSH password; encrypted only for this Windows user/computer'
                if (-not $Credential) { throw 'Deployment credential setup was cancelled.' }
                $Credential | Export-Clixml -LiteralPath $CredentialPath -NoClobber
                $Credential = $null
            }
        } elseif ($Action -eq 'OpenSources') {
            $Profile = Join-Path (Split-Path $StatePath -Parent) 'EdgeProfile'
            $Browser = $Manifest.sources.fte.browserEndpoint
            $Available = $false
            try {
                $null = Invoke-RestMethod "$Browser/json/version" -TimeoutSec 3
                $Available = $true
            } catch [System.Net.Http.HttpRequestException] {
                Write-Verbose 'The dedicated source browser is not running.'
            } catch [System.Threading.Tasks.TaskCanceledException] {
                Write-Verbose 'The dedicated source browser did not respond before the timeout.'
            }
            if ($Available) {
                $Pages = @(Invoke-RestMethod "$Browser/json/list" -TimeoutSec 5)
                foreach ($Url in @($Manifest.sources.fte.url, $Manifest.sources.scout.url)) {
                    if (-not @($Pages | Where-Object { $_.url.StartsWith($Url) }).Count) {
                        $null = Invoke-RestMethod -Method Put -Uri "$Browser/json/new?$([uri]::EscapeDataString($Url))" -TimeoutSec 10
                    }
                }
            } else {
                $null = Start-Process -FilePath $Tools.msedge -PassThru -ArgumentList @(
                    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9333',
                    "--user-data-dir=`"$Profile`"", $Manifest.sources.fte.url, $Manifest.sources.scout.url)
                $Ready = $false
                for ($Attempt = 0; $Attempt -lt 15; $Attempt++) {
                    Start-Sleep -Seconds 1
                    try {
                        $null = Invoke-RestMethod "$Browser/json/version" -TimeoutSec 2
                        $Ready = $true
                        break
                    } catch [System.Net.Http.HttpRequestException] {
                        Write-Verbose 'Waiting for the dedicated browser endpoint.'
                    } catch [System.Threading.Tasks.TaskCanceledException] {
                        Write-Verbose 'Waiting for the dedicated browser endpoint response.'
                    }
                }
                if (-not $Ready) { throw 'Edge started but port 9333 is not responsive; inspect the browser before retrying.' }
            }
            Write-Host 'Complete normal company sign-in/MFA in the dedicated source tabs. Opening tabs is not source-data verification.'
        } elseif ($Action -eq 'RestorePrivateInputs') {
            if (-not $State.sshHostKey) { throw 'Run ConfigureDeployment to verify the existing VM host first.' }
            Set-SyncPrivateExclusions -Root $RepositoryRoot -Manifest $Manifest -Git $Tools.git
            foreach ($File in $Manifest.privateInputs) {
                $Local = Join-Path $RepositoryRoot "gcps-gcr-hk-partners\$File"
                if (-not (Test-Path -LiteralPath $Local)) {
                    & $Transport -RepositoryRoot $RepositoryRoot -Download -LocalPath $Local `
                        -RemotePath "/var/www/gcps-gcr-hk-partners/$File"
                }
            }
            Write-Host 'Recovered private baseline inputs. Original source timestamps are unchanged; this is not a fresh source sync.'
        } elseif ($Action -eq 'RegisterTasks') {
            if ((Get-TimeZone).Id -ne 'China Standard Time') {
                throw 'Existing daily times require China Standard Time; this script does not change the OS time zone.'
            }
            $PowerShell = (Get-Process -Id $PID).Path
            $Principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) `
                -LogonType Interactive -RunLevel Limited
            $Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
                -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
            foreach ($Definition in (Get-SyncTaskDefinitions -Manifest $Manifest -CanonicalReports $State.reportDirectory)) {
                $Existing = Get-ScheduledTask -TaskName $Definition.name -ErrorAction SilentlyContinue
                if ($Existing -and $Existing.State -eq 'Running') { throw "Do not replace an active task: $($Definition.name)" }
                if ($Existing -and @($Existing.Actions | Where-Object { $_.Arguments -notlike "*$RepositoryRoot*" }).Count) {
                    throw "Existing task belongs to another checkout: $($Definition.name)"
                }
                $TaskAction = New-ScheduledTaskAction -Execute $PowerShell -WorkingDirectory $RepositoryRoot `
                    -Argument "-NoProfile -NonInteractive -File `"$PSCommandPath`" -Action $($Definition.action) -RepositoryRoot `"$RepositoryRoot`" -StatePath `"$StatePath`""
                $Trigger = New-ScheduledTaskTrigger -Daily -At $Definition.time
                Register-ScheduledTask -TaskName $Definition.name -Action $TaskAction -Trigger $Trigger `
                    -Settings $Settings -Principal $Principal -Force | Out-Null
            }
        } elseif ($Action -eq 'Pmx') {
            & (Join-Path $RepositoryRoot 'sync-pmx-status.ps1')
        } elseif ($Action -eq 'Fte') {
            & (Join-Path $RepositoryRoot 'sync-fte-reports.ps1')
        } elseif ($Action -eq 'Scout') {
            if (-not $SourceDirectory) { throw 'Scout requires a new private SourceDirectory outside the checkout.' }
            $Evidence = [IO.Path]::GetFullPath($SourceDirectory)
            if ($Evidence.StartsWith($RepositoryRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) -or
                $Evidence -ieq $RepositoryRoot) {
                throw 'Keep Scout evidence outside the checkout.'
            }
            . (Join-Path $PSScriptRoot 'Publish-PartnerReports.ps1') -SourceDirectory $Evidence -RepositoryRoot $RepositoryRoot
            $Configuration = Get-PartnerReportConfiguration -Root $RepositoryRoot
            $Configuration.Map.Values | Select-Object PartnerOneId, LegalName |
                ConvertTo-Json | & $Tools.node (Join-Path $PSScriptRoot 'Read-ScoutSource.cjs') $Evidence
            if ($LASTEXITCODE -ne 0) { throw 'Fresh Scout retrieval failed; reports were not published.' }
        } elseif ($Action -eq 'Reports') {
            if (-not $State.reportDirectory) { throw 'Configure the canonical ReportDirectory before publishing reports.' }
            if (-not $SourceDirectory) { $SourceDirectory = $State.reportDirectory }
            & (Join-Path $PSScriptRoot 'Publish-PartnerReports.ps1') -SourceDirectory $SourceDirectory `
                -CanonicalDirectory $State.reportDirectory -RepositoryRoot $RepositoryRoot
        }
        if ($Action -in @('Install', 'ConfigureDeployment', 'OpenSources', 'RegisterTasks')) {
            $State.tools = $Tools
            $null = New-Item -ItemType Directory -Force -Path (Split-Path $StatePath -Parent)
            $State | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $StatePath -Encoding utf8
        }
        if ($Action -eq 'Check') {
            $MissingInputs = @(Get-MissingSyncInputs -Root $RepositoryRoot -Manifest $Manifest)
            $CredentialPresent = Test-Path -LiteralPath (Join-Path $RepositoryRoot '.deploy-credential.xml')
            $BrowserReady = $false
            try {
                $Pages = @(Invoke-RestMethod "$($Manifest.sources.fte.browserEndpoint)/json/list" -TimeoutSec 5)
                $BrowserReady = @($Pages | Where-Object {
                    $_.type -eq 'page' -and $_.url.StartsWith($Manifest.sources.fte.url) -and
                    $_.title -like '*Frontier Transformation Engineer Dashboard*'
                }).Count -gt 0
            } catch [System.Net.Http.HttpRequestException] {
                Write-Verbose 'Managed browser port 9333 is not available.'
            } catch [System.Threading.Tasks.TaskCanceledException] {
                Write-Verbose 'Managed browser port 9333 timed out.'
            }
            $Ready = $MissingInputs.Count -eq 0 -and $CredentialPresent -and $BrowserReady
            @{ ready = $Ready; tools = $Tools; missingPrivateInputs = $MissingInputs;
                deploymentCredentialPresent = $CredentialPresent; managedFteTabPresent = $BrowserReady;
                sourceQueriesAndPublicationVerified = $false } | ConvertTo-Json -Depth 5
            if (-not $Ready) { exit 1 }
        }
    } catch {
        Write-Error -ErrorAction Continue "Partner sync environment action '$Action' failed: $($_.Exception.Message)"
        exit 1
    }
}
#endregion
