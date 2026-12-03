#!/usr/bin/env pwsh
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
#Requires -Version 7.0
<#
.SYNOPSIS
    Tests or explicitly activates the VM's approved Fabric SQL workload identity.
.DESCRIPTION
    Sends only non-secret target identifiers and a VM-local certificate path.
    The VM tests the actual systemd service user before changing configuration.
    Never creates identities, grants permissions, copies keys or installs CLI tokens.
.PARAMETER DeploymentFile
    Verified deployment.json produced by Deploy-Fabric.ps1.
.PARAMETER AuthenticationTenantId
    Fabric SQL authentication tenant, independent of application data ownership.
.PARAMETER ApplicationTenantId
    Tenant owning the application's alert records.
.PARAMETER Authentication
    Approved certificate or matching-tenant managed-identity authentication.
.PARAMETER RuntimeClientId
    Approved application/client ID, or empty for a system-assigned VM identity.
.PARAMETER CertificatePath
    Protected combined PEM already installed on the VM. Never a workstation path.
.PARAMETER EnableUsage
    Also validates/configures the existing real dbo.ai_usage_daily view.
.PARAMETER EnableBusinessConfiguration
    Requires the two configuration tables and five additional object permissions,
    and enables direct versioned Fabric business configuration.
.PARAMETER Apply
    Explicitly backs up and activates only verified runtime environment keys.
.EXAMPLE
    .\Connect-FabricRuntime.ps1 -DeploymentFile .\.state\deployment.json -Authentication certificate -Apply
.NOTES
    Default is check-only. Fabric item Read and scoped SQL grants are prerequisites.
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string]$DeploymentFile,
    [Parameter(Mandatory)][guid]$AuthenticationTenantId,
    [Parameter(Mandatory)][guid]$ApplicationTenantId,
    [Parameter(Mandatory)][ValidateSet('certificate', 'managed-identity')][string]$Authentication,
    [guid]$RuntimeClientId = [guid]::Empty,
    [string]$CertificatePath,
    [switch]$EnableUsage,
    [switch]$EnableBusinessConfiguration,
    [switch]$Apply,
    [Parameter(Mandatory)][string]$SshHost,
    [int]$SshPort = 22,
    [string]$SshUser = 'azureuser',
    [Parameter(Mandatory)][string]$SshKeyPath,
    [Parameter(Mandatory)][string]$SshKnownHostsPath,
    [string]$SshHostKeyAlias
)
$ErrorActionPreference = 'Stop'

if ($MyInvocation.InvocationName -ne '.') {
    Get-Command ssh -ErrorAction Stop | Out-Null
    if ($SshHost -notmatch '^[A-Za-z0-9.-]+$' -or $SshUser -notmatch '^[A-Za-z0-9_-]+$' -or
        $SshPort -lt 1 -or $SshPort -gt 65535 -or
        ($SshHostKeyAlias -and $SshHostKeyAlias -notmatch '^[A-Za-z0-9.-]+$') -or
        -not (Test-Path -LiteralPath $SshKeyPath -PathType Leaf) -or
        -not (Test-Path -LiteralPath $SshKnownHostsPath -PathType Leaf)) {
        throw 'Supply the verified SSH target, key and pinned known-hosts file.'
    }
    if (($Authentication -eq 'certificate' -and
        ($RuntimeClientId -eq [guid]::Empty -or $CertificatePath -notmatch '^/')) -or
        ($Authentication -eq 'managed-identity' -and $CertificatePath)) {
        throw 'Certificate mode requires its approved client ID and VM-local PEM path; managed identity must not specify a certificate.'
    }
    $Deployment = Get-Content -LiteralPath $DeploymentFile -Raw | ConvertFrom-Json
    if ($Deployment.tenant_id -ne $AuthenticationTenantId.ToString() -or
        $Deployment.sql_port -ne 1433 -or -not $Deployment.sql_database -or
        $Deployment.sql_server -notmatch '^[A-Za-z0-9.-]+\.(msit-database|database)\.fabric\.microsoft\.com$') {
        throw 'The verified deployment file does not match the explicit Fabric authentication tenant and SQL target.'
    }
    $Arguments = @('-i', $SshKeyPath, '-p', $SshPort.ToString(),
        '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
        '-o', "UserKnownHostsFile=$SshKnownHostsPath", '-o', 'ConnectTimeout=15',
        '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2')
    if ($SshHostKeyAlias) { $Arguments += @('-o', "HostKeyAlias=$SshHostKeyAlias") }
    $Arguments += "$SshUser@$SshHost"
    $Context = @{
        schemaVersion = $(if ($EnableBusinessConfiguration) { 2 } else { 1 })
        authenticationTenantId = $AuthenticationTenantId.ToString()
        applicationTenantId = $ApplicationTenantId.ToString()
        sqlServer = $Deployment.sql_server
        sqlDatabase = $Deployment.sql_database
        authentication = $Authentication
        clientId = $(if ($RuntimeClientId -ne [guid]::Empty) { $RuntimeClientId.ToString() } else { $null })
        certificatePath = $(if ($CertificatePath) { $CertificatePath } else { $null })
        enableUsage = [bool]$EnableUsage
    }
    if ($EnableBusinessConfiguration) { $Context.enableConfiguration = $true }
    $Mode = '--check'
    if ($Apply) {
        if (-not $PSCmdlet.ShouldProcess($SshHost, 'Verify, back up and activate the VM service Fabric runtime configuration')) { return }
        $Mode = '--apply'
    }
    elseif ($WhatIfPreference) {
        Write-Output 'Check-only would verify the VM service identity. No credentials or configuration were sent.'
        return
    }
    $Result = $Context | ConvertTo-Json -Compress |
        & ssh @Arguments "sudo -n bash /var/www/ai-token-health-portal/current/deployment/fabric/Connect-FabricRuntime.sh $Mode"
    if ($LASTEXITCODE -ne 0) {
        throw 'VM runtime verification/activation failed. Read the explicit error and retained rollback path; no administrator token fallback is permitted.'
    }
    $Verified = ($Result -join "`n") | ConvertFrom-Json
    if ($Verified.database -ne 'connected' -or $Verified.permissionsVerified -ne $(if ($EnableBusinessConfiguration) { 18 } else { 13 }) -or
        $Verified.authentication -ne $Authentication -or $Verified.automaticCredentialFallback -ne $false -or
        $Verified.authenticationTenantId -ne $AuthenticationTenantId.ToString() -or
        $Verified.applicationTenantId -ne $ApplicationTenantId.ToString() -or
        $Verified.usageView -ne $(if ($EnableUsage) { 'ready' } else { 'not_requested' }) -or
        ($EnableBusinessConfiguration -and $Verified.businessConfiguration -ne 'ready') -or
        $Verified.configurationActivated -ne [bool]$Apply -or
        ($Apply -and -not $Verified.serviceStartupVerified)) {
        throw 'The VM did not return the required runtime/service verification result.'
    }
    $Verified
}
