#!/usr/bin/env pwsh
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
#Requires -Version 7.0

<#
.SYNOPSIS
    Deploys the Control Tower Fabric platform on an existing capacity.
.DESCRIPTION
    Plans declarative resources, applies only approved non-destructive changes,
    and optionally initializes the installed executable using stdin-only tokens.
    Does not purchase capacity or copy deployment credentials to the VM.
.PARAMETER AzureCliAccountId
    Existing Azure CLI account/profile in the Fabric tenant.
.PARAMETER TenantId
    Tenant of the licensed Fabric account, not necessarily the application tenant.
.PARAMETER CapacityId
    Explicit existing active capacity ID.
.PARAMETER WorkspaceName
    Unique dedicated workspace name.
.PARAMETER StateDirectory
    Private local Terraform state and plan directory.
.PARAMETER InfrastructureOnly
    Creates the platform without claiming schema or runtime readiness.
.PARAMETER RunAnalysis
    Explicitly starts the analysis notebook and waits for Completed. Resumes a
    saved job instead of submitting another run.
.PARAMETER AnalysisTimeoutSeconds
    Maximum wait for notebook completion, excluding an in-flight status request.
.EXAMPLE
    ./Deploy-Fabric.ps1 -AzureCliAccountId <profile> -TenantId <tenant> -CapacityId <capacity> -InfrastructureOnly
.NOTES
    Requires Azure CLI, Terraform, and OpenSSH for post-provision initialization.
#>

[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [string]$AzureCliAccountId,
    [Parameter(Mandatory)]
    [guid]$TenantId,
    [Parameter(Mandatory)]
    [guid]$CapacityId,
    [string]$WorkspaceName = 'AI-Consumption-Control-Tower',
    [string]$StateDirectory = (Join-Path $PSScriptRoot '.state'),
    [switch]$InfrastructureOnly,
    [switch]$RunAnalysis,
    [ValidateRange(60, 7200)]
    [int]$AnalysisTimeoutSeconds = 1800,
    [guid]$ApplicationTenantId,
    [string]$SshHost,
    [int]$SshPort = 22,
    [string]$SshUser = 'azureuser',
    [string]$SshKeyPath,
    [string]$SshKnownHostsPath = (Join-Path $HOME '.ssh\known_hosts'),
    [string]$SshHostKeyAlias
)

$ErrorActionPreference = 'Stop'

#region Functions
function Invoke-Terraform {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string[]]$Arguments)
    & $script:TerraformPath "-chdir=$PSScriptRoot" @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Terraform failed with exit code $LASTEXITCODE."
    }
}

function Get-DeploymentToken {
    param([string]$Resource)
    $Json = & az account get-access-token --subscription $AzureCliAccountId --resource $Resource -o json --only-show-errors
    if ($LASTEXITCODE -ne 0) {
        throw "Cannot obtain the authorized deployment token for $Resource."
    }
    $Token = $Json | ConvertFrom-Json
    $Expires = 0L
    if (-not $Token.accessToken -or $Token.tenant -ne $TenantId.ToString() -or
        -not [long]::TryParse([string]$Token.expires_on, [ref]$Expires) -or
        $Expires -le [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + 30) {
        throw 'Azure CLI returned an incomplete, expired or wrong-tenant deployment token. Sign in to the intended Fabric tenant.'
    }
    return $Token
}

function Invoke-InstalledFabricCommand {
    param(
        [ValidateSet('--fabric-postprovision', '--fabric-run-analysis', '--fabric-analysis-status')]
        [string]$Command,
        [hashtable]$Context,
        [string[]]$SshArguments
    )
    $Request = @{} + $Context
    $FabricToken = $null
    $SqlToken = $null
    try {
        $FabricToken = Get-DeploymentToken -Resource 'https://api.fabric.microsoft.com'
        $SqlToken = Get-DeploymentToken -Resource 'https://database.windows.net/'
        $Request.fabricAccessToken = $FabricToken.accessToken
        $Request.fabricExpiresOnTimestamp = ([long]$FabricToken.expires_on * 1000)
        $Request.sqlAccessToken = $SqlToken.accessToken
        $Request.sqlExpiresOnTimestamp = ([long]$SqlToken.expires_on * 1000)
        $ResultJson = $Request | ConvertTo-Json -Compress |
            & ssh @SshArguments "sudo -n /var/www/ai-token-health-portal/current/control-tower $Command"
        if ($LASTEXITCODE -ne 0) {
            throw "Installed $Command failed. Preserve the deployment/job receipts and inspect the explicit error; runtime readiness was not established."
        }
        $Result = ($ResultJson -join "`n") | ConvertFrom-Json
        foreach ($Name in @('workspaceId', 'capacityId', 'sqlDatabaseId', 'lakehouseId')) {
            if ($Result.$Name -ne $Context[$Name]) {
                throw "Installed $Command returned a different $Name."
            }
        }
        if ($Result.schemaVersion -ne 1 -or
            ($Context.notebookId -and $Result.notebookId -ne $Context.notebookId) -or
            ($Context.jobId -and $Result.jobId -ne $Context.jobId)) {
            throw "Installed $Command returned an unexpected schema, notebook or job."
        }
        return $Result
    }
    finally {
        $Request.Clear()
        $FabricToken = $null
        $SqlToken = $null
    }
}

function Wait-FabricAnalysis {
    param(
        [hashtable]$Context,
        [string[]]$SshArguments,
        [string]$ReceiptPath,
        [int]$TimeoutSeconds
    )
    if (Test-Path -LiteralPath $ReceiptPath) {
        $Job = Get-Content -LiteralPath $ReceiptPath -Raw | ConvertFrom-Json
        foreach ($Name in @('workspaceId', 'capacityId', 'sqlDatabaseId', 'lakehouseId', 'notebookId')) {
            if ($Job.$Name -ne $Context[$Name]) {
                throw 'The saved analysis job belongs to a different target. No job was started; restore the correct private state directory.'
            }
        }
    }
    else {
        $Job = Invoke-InstalledFabricCommand -Command '--fabric-run-analysis' `
            -Context $Context -SshArguments $SshArguments
        if ($Job.status -ne 'Accepted') {
            throw 'Fabric did not accept the requested notebook run.'
        }
    }
    $JobId = [guid]::Empty
    if (-not [guid]::TryParse([string]$Job.jobId, [ref]$JobId) -or $JobId -eq [guid]::Empty) {
        throw 'The analysis job receipt has no valid job ID. Inspect the notebook run history before submitting again.'
    }
    [IO.File]::WriteAllText($ReceiptPath, ($Job | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))
    $StatusContext = @{} + $Context
    $StatusContext.jobId = $JobId.ToString()
    $Deadline = (Get-Date).ToUniversalTime().AddSeconds($TimeoutSeconds)
    while ($true) {
        if ((Get-Date).ToUniversalTime() -ge $Deadline) {
            throw "Analysis completion timed out. Job $JobId is retained in $ReceiptPath. Rerun the same command with -RunAnalysis to resume this job, not submit a duplicate."
        }
        $Job = Invoke-InstalledFabricCommand -Command '--fabric-analysis-status' `
            -Context $StatusContext -SshArguments $SshArguments
        if ($Job.status -notin @('NotStarted', 'InProgress', 'Completed')) {
            throw "Analysis did not complete successfully (status: $($Job.status)). Inspect job $JobId before retrying; no duplicate was submitted."
        }
        [IO.File]::WriteAllText($ReceiptPath, ($Job | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))
        if ($Job.status -eq 'Completed') {
            return $Job
        }
        Write-Host "Analysis $JobId is $($Job.status); waiting for Completed."
        $Remaining = ($Deadline - (Get-Date).ToUniversalTime()).TotalSeconds
        if ($Remaining -gt 0) {
            Start-Sleep -Seconds ([Math]::Min(15, $Remaining))
        }
    }
}
#endregion

#region Main Execution
if ($MyInvocation.InvocationName -ne '.') {
    if ($InfrastructureOnly -and $RunAnalysis) {
        throw '-RunAnalysis requires schema/notebook initialization and cannot be combined with -InfrastructureOnly.'
    }
    $script:TerraformPath = (Get-Command terraform -ErrorAction Stop).Source
    Get-Command az -ErrorAction Stop | Out-Null
    if ($WorkspaceName -notmatch '^[A-Za-z0-9-]{1,80}$') {
        throw 'Use a unique workspace name with 1-80 letters, numbers or hyphens.'
    }
    if (-not $InfrastructureOnly) {
        Get-Command ssh -ErrorAction Stop | Out-Null
        if ($ApplicationTenantId -eq [guid]::Empty -or
            $SshHost -notmatch '^[A-Za-z0-9.-]+$' -or
            $SshUser -notmatch '^[A-Za-z0-9_-]+$' -or
            $SshPort -lt 1 -or $SshPort -gt 65535 -or
            -not (Test-Path -LiteralPath $SshKeyPath -PathType Leaf) -or
            -not (Test-Path -LiteralPath $SshKnownHostsPath -PathType Leaf)) {
            throw 'Supply the application tenant and a verified SSH host, username, key and known-hosts file.'
        }
        if ($SshHostKeyAlias -and $SshHostKeyAlias -notmatch '^[A-Za-z0-9.-]+$') {
            throw 'The SSH host-key alias must be a verified hostname.'
        }
        $SshArguments = @(
            '-i', $SshKeyPath, '-p', $SshPort.ToString(),
            '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
            '-o', "UserKnownHostsFile=$SshKnownHostsPath",
            '-o', 'ConnectTimeout=15',
            '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2'
        )
        if ($SshHostKeyAlias) {
            $SshArguments += @('-o', "HostKeyAlias=$SshHostKeyAlias")
        }
        $SshArguments += "$SshUser@$SshHost"
        $VersionJson = & ssh @SshArguments 'sudo -n /var/www/ai-token-health-portal/current/control-tower --version'
        if ($LASTEXITCODE -ne 0) {
            throw 'Cannot verify the installed executable before provisioning.'
        }
        $InstalledVersion = [regex]::Match(
            ($VersionJson -join "`n").Trim(),
            '^AI Consumption Control Tower v(?<version>\d+\.\d+\.\d+) \(Node v\d+\.\d+\.\d+\)$'
        )
        if (-not $InstalledVersion.Success -or
            [version]$InstalledVersion.Groups['version'].Value -lt [version]'1.5.3') {
            throw 'Install the verified v1.5.3-or-newer package before using its compiled Fabric setup commands.'
        }
    }
    $ProfileJson = & az account show --subscription $AzureCliAccountId --query '{id:id,tenant:tenantId}' -o json --only-show-errors
    if ($LASTEXITCODE -ne 0) {
        throw 'The explicitly selected Azure CLI account is unavailable.'
    }
    $Profile = $ProfileJson | ConvertFrom-Json
    if ($Profile.tenant -ne $TenantId.ToString()) {
        throw 'The selected CLI account does not belong to the supplied Fabric tenant.'
    }
    $PreviousAccount = & az account show --query id -o tsv --only-show-errors
    if ($LASTEXITCODE -ne 0) {
        throw 'Cannot preserve the current Azure CLI selection.'
    }
    $PreviousAccount = $PreviousAccount.Trim()
    $Variables = @{
        TF_DATA_DIR = (Join-Path $StateDirectory 'provider-data')
        TF_IN_AUTOMATION = '1'
        TF_VAR_tenant_id = $TenantId.ToString()
        TF_VAR_capacity_id = $CapacityId.ToString()
        TF_VAR_workspace_name = $WorkspaceName
    }
    $PreviousEnvironment = @{}
    foreach ($Name in $Variables.Keys) {
        $PreviousEnvironment[$Name] = [Environment]::GetEnvironmentVariable($Name)
    }
    $Request = $null
    $FabricToken = $null
    $SqlToken = $null
    try {
        New-Item -ItemType Directory -Path $StateDirectory -Force -WhatIf:$false | Out-Null
        $StateDirectory = (Get-Item -LiteralPath $StateDirectory).FullName
        $Variables.TF_DATA_DIR = Join-Path $StateDirectory 'provider-data'
        foreach ($Name in $Variables.Keys) {
            [Environment]::SetEnvironmentVariable($Name, $Variables[$Name])
        }
        & az account set --subscription $AzureCliAccountId --only-show-errors
        if ($LASTEXITCODE -ne 0) {
            throw 'Cannot select the existing authorized Fabric account.'
        }
        $StatePath = Join-Path $StateDirectory 'terraform.tfstate'
        Invoke-Terraform -Arguments @('init', '-input=false', "-backend-config=path=$StatePath")
        Invoke-Terraform -Arguments @('validate')
        if (-not (Test-Path -LiteralPath $StatePath)) {
            $FabricToken = Get-DeploymentToken -Resource 'https://api.fabric.microsoft.com'
            $Headers = @{ Authorization = "Bearer $($FabricToken.accessToken)" }
            try {
                $Next = 'https://api.fabric.microsoft.com/v1/workspaces'
                $Visited = @{}
                while ($Next) {
                    $Url = [uri]$Next
                    if ($Url.Scheme -ne 'https' -or $Url.Host -ne 'api.fabric.microsoft.com' -or
                        $Visited.ContainsKey($Next) -or $Visited.Count -ge 100) {
                        throw 'Unsafe or cyclic Fabric workspace inventory.'
                    }
                    $Visited[$Next] = $true
                    $Inventory = Invoke-RestMethod -Uri $Next -Headers $Headers -TimeoutSec 30
                    if (@($Inventory.value | Where-Object displayName -EQ $WorkspaceName).Count -gt 0) {
                        throw 'This workspace name already exists outside the selected state. Use its original state or explicitly import the approved dedicated workspace.'
                    }
                    $Next = $Inventory.continuationUri
                }
            }
            finally {
                $Headers = $null
                $FabricToken = $null
            }
        }
        $PlanPath = Join-Path $StateDirectory 'deployment.tfplan'
        Invoke-Terraform -Arguments @('plan', '-input=false', "-out=$PlanPath")
        $PlanJson = & $script:TerraformPath "-chdir=$PSScriptRoot" show -json $PlanPath
        if ($LASTEXITCODE -ne 0) {
            throw 'Cannot inspect the saved deployment plan.'
        }
        $Plan = $PlanJson | ConvertFrom-Json -Depth 100
        $Changes = @($Plan.resource_changes | Where-Object {
            $_.change.actions -contains 'create' -or
            $_.change.actions -contains 'update' -or
            $_.change.actions -contains 'delete'
        })
        if (@($Changes | Where-Object {
            $_.type -notin @('fabric_workspace', 'fabric_sql_database', 'fabric_lakehouse') -or
            $_.change.actions -contains 'delete'
        }).Count -gt 0) {
            throw 'The plan includes a destructive or unexpected resource change. Review it explicitly; it was not applied.'
        }
        if (-not $PSCmdlet.ShouldProcess($WorkspaceName, 'Apply the inspected Fabric platform plan')) {
            return
        }
        Invoke-Terraform -Arguments @('apply', '-input=false', $PlanPath)
        $OutputJson = & $script:TerraformPath "-chdir=$PSScriptRoot" output -json deployment
        if ($LASTEXITCODE -ne 0) {
            throw 'Cannot read the verified Fabric deployment outputs.'
        }
        $Deployment = $OutputJson | ConvertFrom-Json
        if ($Deployment.tenant_id -ne $TenantId.ToString() -or
            $Deployment.capacity_id -ne $CapacityId.ToString() -or
            $Deployment.workspace_name -ne $WorkspaceName -or
            $Deployment.sql_server -notmatch '^[A-Za-z0-9.-]+$' -or
            $Deployment.sql_port -ne 1433) {
            throw 'The actual deployment output does not match the requested context.'
        }
        [IO.File]::WriteAllText(
            (Join-Path $StateDirectory 'deployment.json'),
            $OutputJson,
            [Text.UTF8Encoding]::new($false)
        )
        if ($InfrastructureOnly) {
            [pscustomobject]@{
                platformReady = $true
                schemaInitialized = $false
                runtimeConfigured = $false
                deploymentFile = (Join-Path $StateDirectory 'deployment.json')
            }
            return
        }
        $Request = @{
            schemaVersion = 1
            authenticationTenantId = $TenantId.ToString()
            applicationTenantId = $ApplicationTenantId.ToString()
            capacityId = $Deployment.capacity_id
            workspaceId = $Deployment.workspace_id
            workspaceName = $Deployment.workspace_name
            sqlDatabaseId = $Deployment.sql_database_id
            lakehouseId = $Deployment.lakehouse_id
            sqlServer = $Deployment.sql_server
            sqlPort = $Deployment.sql_port
            sqlDatabase = $Deployment.sql_database
        }
        $Result = Invoke-InstalledFabricCommand -Command '--fabric-postprovision' `
            -Context $Request -SshArguments $SshArguments
        if ($Result.initialized -ne $true -or $Result.database -ne 'connected' -or
            -not $Result.notebookId) {
            throw 'Installed post-provisioning did not return the expected verified result.'
        }
        [IO.File]::WriteAllText(
            (Join-Path $StateDirectory 'postprovision.json'),
            ($Result | ConvertTo-Json -Depth 10),
            [Text.UTF8Encoding]::new($false)
        )
        $Result
        if ($RunAnalysis) {
            $Request.notebookId = $Result.notebookId
            Wait-FabricAnalysis -Context $Request -SshArguments $SshArguments `
                -ReceiptPath (Join-Path $StateDirectory 'analysis.json') `
                -TimeoutSeconds $AnalysisTimeoutSeconds
        }
        Write-Output 'Schema and notebook creation verified. Configure and test the separate runtime identity before claiming service database readiness.'
    }
    finally {
        foreach ($Name in $PreviousEnvironment.Keys) {
            [Environment]::SetEnvironmentVariable($Name, $PreviousEnvironment[$Name])
        }
        $CurrentAccount = & az account show --query id -o tsv --only-show-errors
        if ($LASTEXITCODE -ne 0) {
            throw 'Cannot inspect the CLI selection for guarded restoration.'
        }
        if ($CurrentAccount.Trim() -eq $Profile.id -and $PreviousAccount -ne $Profile.id) {
            & az account set --subscription $PreviousAccount --only-show-errors
            if ($LASTEXITCODE -ne 0) {
                throw 'Restoring the previous CLI account failed.'
            }
        }
        elseif ($CurrentAccount.Trim() -ne $Profile.id -and $CurrentAccount.Trim() -ne $PreviousAccount) {
            Write-Warning 'CLI selection changed externally; the newer selection was preserved.'
        }
        $Request = $null
        $FabricToken = $null
        $SqlToken = $null
    }
}
#endregion
