#!/usr/bin/env pwsh
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
#Requires -Version 7.4
<#
.SYNOPSIS
    Connect to the existing portal VM without putting its password in arguments.
.DESCRIPTION
    Uses a verified host pin or existing host trust and a current-user-only pipe.
.PARAMETER Command
    Authorized remote shell command.
.PARAMETER LocalPath
    Local file to upload or destination for an authorized private-input download.
.PARAMETER RemotePath
    Private staging destination or existing portal input to download.
.PARAMETER Download
    Download an allowlisted private input instead of uploading.
.PARAMETER RepositoryRoot
    Website checkout containing the locally encrypted deployment credential.
.PARAMETER CredentialFile
    Optional existing locally encrypted deployment credential.
.EXAMPLE
    .\Invoke-DeploymentTransport.ps1 -Command 'systemctl is-active gcps-gcr-hk-partners.service'
.NOTES
    Does not accept unknown host keys, copy credentials, or change permissions.
#>
[CmdletBinding(DefaultParameterSetName = 'Command')]
param(
    [Parameter(Mandatory = $true, ParameterSetName = 'Command')]
    [string]$Command,
    [Parameter(Mandatory = $true, ParameterSetName = 'Transfer')]
    [string]$LocalPath,
    [Parameter(Mandatory = $true, ParameterSetName = 'Transfer')]
    [string]$RemotePath,
    [Parameter(Mandatory = $false, ParameterSetName = 'Transfer')]
    [switch]$Download,
    [Parameter(Mandatory = $false)]
    [string]$RepositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\..')),
    [Parameter(Mandatory = $false)]
    [string]$CredentialFile,
    [Parameter(Mandatory = $false)]
    [ValidateRange(1, 1800)]
    [int]$TimeoutSeconds = 120
)
$ErrorActionPreference = 'Stop'

#region Main Execution
if ($MyInvocation.InvocationName -ne '.') {
    $Process = $null
    $Started = $false
    $Pipe = $null
    $Cancel = $null
    $Credential = $null
    $DownloadTemporary = $null
    try {
        $Pin = $env:GCPS_SSH_HOST_KEY
        $KnownHosts = Join-Path $HOME '.ssh\known_hosts'
        if (-not $Pin -and (Test-Path -LiteralPath $KnownHosts)) {
            $Entry = Get-Content -LiteralPath $KnownHosts |
                Where-Object { $_ -match '^57\.158\.25\.229 ssh-ed25519 ' } |
                Select-Object -First 1
            if ($Entry) {
                $Key = [Convert]::FromBase64String(($Entry -split '\s+')[2])
                $Pin = 'SHA256:' + [Convert]::ToBase64String(
                    [Security.Cryptography.SHA256]::HashData($Key)).TrimEnd('=')
            }
        }
        if ($Pin -and $Pin -cnotmatch '^SHA256:[A-Za-z0-9+/]{43}$') {
            throw 'The verified SSH host fingerprint has an invalid format.'
        }
        $Arguments = @('-batch')
        if ($Pin) { $Arguments += @('-hostkey', $Pin) }
        if ($PSCmdlet.ParameterSetName -eq 'Transfer') {
            $LocalPath = [IO.Path]::GetFullPath($LocalPath)
            if ($Download) {
                if ($RemotePath -notmatch '^/var/www/gcps-gcr-hk-partners/(pmx-projects|portal-fte-snapshot|synnex-2t-(resellers|prose-snapshot|fte-snapshot))\.json$') {
                    throw 'Download only the five documented private synchronization inputs.'
                }
                if (Test-Path -LiteralPath $LocalPath) {
                    throw 'Refusing to overwrite an existing local input during recovery.'
                }
                $DownloadTemporary = Join-Path ([IO.Path]::GetTempPath()) ('gcps-input-' + [Guid]::NewGuid().ToString('N') + '.json')
            } elseif ($RemotePath -notmatch '^/home/charles/[a-zA-Z0-9/_-]+/[a-zA-Z0-9._-]+$' -or
                -not (Test-Path -LiteralPath $LocalPath -PathType Leaf)) {
                throw 'Uploads require an existing file and a private staging destination.'
            }
            $Executable = (Get-Command pscp -CommandType Application -ErrorAction Stop).Source
        } else {
            $Executable = (Get-Command plink -CommandType Application -ErrorAction Stop).Source
            $Arguments += @('-ssh', '-no-antispoof', '-T', '-l', 'charles')
        }
        if (-not $CredentialFile) { $CredentialFile = Join-Path $RepositoryRoot '.deploy-credential.xml' }
        $Credential = Import-Clixml -LiteralPath $CredentialFile
        if ($Credential -isnot [PSCredential] -and $Credential.Password -is [Security.SecureString]) {
            $Credential = [PSCredential]::new('charles', $Credential.Password)
        }
        if ($Credential -isnot [PSCredential]) { throw 'Create the deployment credential on this Windows account first.' }
        $PipeName = 'gcps-deploy-' + [Guid]::NewGuid().ToString('N')
        $Pipe = [IO.Pipes.NamedPipeServerStream]::new(
            $PipeName, [IO.Pipes.PipeDirection]::Out, 1, [IO.Pipes.PipeTransmissionMode]::Byte,
            ([IO.Pipes.PipeOptions]::Asynchronous -bor [IO.Pipes.PipeOptions]::CurrentUserOnly))
        $Cancel = [Threading.CancellationTokenSource]::new(30000)
        $Connection = $Pipe.WaitForConnectionAsync($Cancel.Token)
        $Arguments += @('-pwfile', "\\.\pipe\$PipeName")
        if ($PSCmdlet.ParameterSetName -eq 'Command') {
            $Arguments += @('57.158.25.229', $Command)
        } elseif ($Download) {
            $Arguments += @("charles@57.158.25.229:$RemotePath", $DownloadTemporary)
        } else {
            $Arguments += @($LocalPath, "charles@57.158.25.229:$RemotePath")
        }
        $Info = [Diagnostics.ProcessStartInfo]::new()
        $Info.FileName = $Executable
        $Info.UseShellExecute = $false
        $Info.CreateNoWindow = $true
        $Info.RedirectStandardOutput = $true
        $Info.RedirectStandardError = $true
        foreach ($Argument in $Arguments) { $Info.ArgumentList.Add($Argument) }
        $Process = [Diagnostics.Process]::new()
        $Process.StartInfo = $Info
        if (-not $Process.Start()) { throw 'Deployment transport did not start.' }
        $Started = $true
        $Output = $Process.StandardOutput.ReadToEndAsync()
        $Errors = $Process.StandardError.ReadToEndAsync()
        $Exited = $Process.WaitForExitAsync($Cancel.Token)
        $null = [Threading.Tasks.Task]::WhenAny([Threading.Tasks.Task[]]@($Connection, $Exited)).GetAwaiter().GetResult()
        if ($Process.HasExited -and -not $Pipe.IsConnected) {
            throw "Deployment tool exited before credential exchange ($($Process.ExitCode)): $($Errors.GetAwaiter().GetResult())"
        }
        try {
            $Connection.GetAwaiter().GetResult()
        } catch [OperationCanceledException] {
            throw 'Deployment tool did not open its private credential pipe within 30 seconds.'
        }
        $Writer = [IO.StreamWriter]::new($Pipe, [Text.UTF8Encoding]::new($false), 1024, $true)
        try {
            $Writer.WriteLine($Credential.GetNetworkCredential().Password)
            $Writer.Flush()
        } finally {
            $Writer.Dispose()
            $Pipe.Dispose()
            $Pipe = $null
            $Credential = $null
        }
        if (-not $Process.WaitForExit($TimeoutSeconds * 1000)) {
            throw 'Deployment transport timed out; inspect the operation before retrying.'
        }
        $Text = $Output.GetAwaiter().GetResult()
        $ErrorText = $Errors.GetAwaiter().GetResult()
        if ($Process.ExitCode -ne 0) { throw "Deployment transport failed ($($Process.ExitCode)): $ErrorText" }
        if ($DownloadTemporary) {
            $InputData = Get-Content -LiteralPath $DownloadTemporary -Raw | ConvertFrom-Json -AsHashtable
            if ($InputData -isnot [Collections.IDictionary] -or $InputData.Count -eq 0) {
                throw 'Recovered portal input is not a populated JSON object.'
            }
            [IO.File]::Move($DownloadTemporary, $LocalPath, $false)
        }
        Write-Output -NoEnumerate $Text
    } finally {
        if ($Started -and -not $Process.HasExited) { Stop-Process -Id $Process.Id -ErrorAction Stop }
        if ($Process) { $Process.Dispose() }
        if ($Pipe) { $Pipe.Dispose() }
        if ($Cancel) { $Cancel.Dispose() }
        if ($DownloadTemporary -and (Test-Path -LiteralPath $DownloadTemporary)) {
            Remove-Item -LiteralPath $DownloadTemporary
        }
        $Credential = $null
    }
}
#endregion
