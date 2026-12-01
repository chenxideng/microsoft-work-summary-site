import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const deploymentScript = fileURLToPath(new URL('../deployment/fabric/Deploy-Fabric.ps1', import.meta.url));
const powerShellMissing = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0'], { timeout: 10000 }).error?.code === 'ENOENT';
const powerShellOptions = { skip: powerShellMissing ? 'PowerShell 7 is required to exercise the workstation deployment script' : false };
const literal = value => `'${value.replaceAll("'", "''")}'`;
const setup = String.raw`
$ErrorActionPreference = 'Stop'
. ${literal(deploymentScript)} -AzureCliAccountId fixture `
  + String.raw`-TenantId '10000000-0000-4000-8000-000000000001' -CapacityId '10000000-0000-4000-8000-000000000003'
$Context = @{
 schemaVersion=1; workspaceId='10000000-0000-4000-8000-000000000004'
 capacityId='10000000-0000-4000-8000-000000000003'
 sqlDatabaseId='10000000-0000-4000-8000-000000000005'
 lakehouseId='10000000-0000-4000-8000-000000000006'
 notebookId='10000000-0000-4000-8000-000000000007'
}
$JobId = '10000000-0000-4000-8000-000000000008'
function New-Job([string]$Status) {
 $Value=@{}+$Context; $Value.jobId=$JobId; $Value.status=$Status
 [pscustomobject]$Value
}
function Start-Sleep { param([double]$Seconds) }
$script:Clock=[DateTime]::SpecifyKind([DateTime]'2026-12-01', [DateTimeKind]::Utc)
$script:ClockStep=1
function Get-Date {
 $Result=$script:Clock; $script:Clock=$script:Clock.AddSeconds($script:ClockStep)
 return $Result
}
$script:Runs=0
$script:Reads=0
$script:Statuses=[Collections.Generic.Queue[string]]::new()
`;
const fakeCommands = String.raw`
function Invoke-InstalledFabricCommand {
 param([string]$Command,[hashtable]$Context,[string[]]$SshArguments)
 if($Command -eq '--fabric-run-analysis') { $script:Runs++; return New-Job 'Accepted' }
 if($Command -ne '--fabric-analysis-status') { throw 'Unexpected fixture command' }
 $script:Reads++
 return New-Job ($script:Statuses.Dequeue())
}
`;

function runPowerShell(body, { commands = true } = {}) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aict-fabric-deploy-'));
  try {
    const receipt = literal(path.join(directory, 'analysis.json'));
    const result = spawnSync('pwsh', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      `${setup}\n$ReceiptPath=${receipt}\n${commands ? fakeCommands : ''}\n${body}`],
    { encoding: 'utf8', timeout: 20000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    return JSON.parse(result.stdout.trim().split('\n').at(-1));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('explicit analysis runs once, waits past pending states and saves only the verified completed job', powerShellOptions, () => {
  const result = runPowerShell(String.raw`
@('NotStarted','InProgress','Completed') | ForEach-Object {$script:Statuses.Enqueue($_)}
$Job=Wait-FabricAnalysis -Context $Context -SshArguments @('fixture-host') -ReceiptPath $ReceiptPath -TimeoutSeconds 60
$Saved=Get-Content -LiteralPath $ReceiptPath -Raw | ConvertFrom-Json
@{status=$Job.status;savedStatus=$Saved.status;runs=$script:Runs;reads=$script:Reads;
 originalContextMutated=$Context.ContainsKey('jobId');savedJobId=$Saved.jobId} | ConvertTo-Json -Compress
`);
  assert.equal(result.status, 'Completed');
  assert.equal(result.savedStatus, 'Completed');
  assert.equal(result.runs, 1);
  assert.equal(result.reads, 3);
  assert.equal(result.originalContextMutated, false);
  assert.equal(result.savedJobId, '10000000-0000-4000-8000-000000000008');
});

test('a saved job is verified again without resubmission, including a formerly completed receipt', powerShellOptions, () => {
  const result = runPowerShell(String.raw`
New-Job 'Completed' | ConvertTo-Json | Set-Content -LiteralPath $ReceiptPath
$script:Statuses.Enqueue('Completed')
$Job=Wait-FabricAnalysis -Context $Context -SshArguments @('fixture-host') -ReceiptPath $ReceiptPath -TimeoutSeconds 60
@{status=$Job.status;runs=$script:Runs;reads=$script:Reads} | ConvertTo-Json -Compress
`);
  assert.deepEqual(result, { status: 'Completed', runs: 0, reads: 1 });
});

test('foreign saved-job targets and Deduped/Failed jobs cannot be reported as completed', powerShellOptions, () => {
  const result = runPowerShell(String.raw`
$Foreign=New-Job 'Completed';$Foreign.workspaceId='20000000-0000-4000-8000-000000000004'
$Foreign | ConvertTo-Json | Set-Content -LiteralPath $ReceiptPath
$ForeignRejected=$false
try { Wait-FabricAnalysis -Context $Context -ReceiptPath $ReceiptPath -TimeoutSeconds 60 | Out-Null }
catch { $ForeignRejected=$_.Exception.Message.Contains('different target') }
if($script:Runs -ne 0 -or $script:Reads -ne 0){throw 'Foreign job made a remote call'}
Remove-Item -LiteralPath $ReceiptPath
$Rejected=@()
foreach($Status in @('Deduped','Failed','Cancelled')) {
 $script:Statuses.Enqueue($Status)
 try { Wait-FabricAnalysis -Context $Context -ReceiptPath $ReceiptPath -TimeoutSeconds 60 | Out-Null }
 catch { if($_.Exception.Message.Contains('did not complete successfully')) {$Rejected+=$Status} else {throw} }
}
@{foreignRejected=$ForeignRejected;rejected=$Rejected;runs=$script:Runs} | ConvertTo-Json -Compress
`);
  assert.equal(result.foreignRejected, true);
  assert.deepEqual(result.rejected, ['Deduped', 'Failed', 'Cancelled']);
  assert.equal(result.runs, 1);
});

test('timeout preserves the accepted receipt and rerun resumes the same job rather than making a duplicate', powerShellOptions, () => {
  const result = runPowerShell(String.raw`
$script:ClockStep=60
$TimedOut=$false
try { Wait-FabricAnalysis -Context $Context -ReceiptPath $ReceiptPath -TimeoutSeconds 60 | Out-Null }
catch { $TimedOut=$_.Exception.Message.Contains('resume this job') }
$Saved=Get-Content -LiteralPath $ReceiptPath -Raw | ConvertFrom-Json
$script:ClockStep=1;$script:Statuses.Enqueue('Completed')
$Job=Wait-FabricAnalysis -Context $Context -ReceiptPath $ReceiptPath -TimeoutSeconds 60
@{timedOut=$TimedOut;savedStatus=$Saved.status;status=$Job.status;runs=$script:Runs} | ConvertTo-Json -Compress
`);
  assert.deepEqual(result, { timedOut: true, savedStatus: 'Accepted', status: 'Completed', runs: 1 });
});

test('installed-command transport sends fresh tokens only on stdin and rejects foreign response identities or a failed SSH exit', powerShellOptions, () => {
  const result = runPowerShell(String.raw`
$script:Resources=[Collections.Generic.List[string]]::new()
function Get-DeploymentToken {
 param([string]$Resource)
 $script:Resources.Add($Resource)
 @{accessToken='synthetic-deployment-token';expires_on='4102444800'}
}
$script:BadIdentity=$false;$script:SshExit=0
function ssh {
 $script:NativeArguments=@($args)
 $script:Stdin=($input -join "")
 $Reply=New-Job 'Completed'
 if($script:BadIdentity){$Reply.capacityId='20000000-0000-4000-8000-000000000003'}
 $global:LASTEXITCODE=$script:SshExit
 $Reply | ConvertTo-Json -Compress
}
$Job=Invoke-InstalledFabricCommand -Command '--fabric-analysis-status' `
  + String.raw`-Context $Context -SshArguments @('fixture-host')
$InputDocument=$script:Stdin | ConvertFrom-Json
if(($script:NativeArguments -join ' ').Contains('synthetic-deployment-token')){throw 'Token leaked into argv'}
$script:BadIdentity=$true;$ForeignRejected=$false
try {Invoke-InstalledFabricCommand -Command '--fabric-analysis-status' -Context $Context | Out-Null}
catch {$ForeignRejected=$_.Exception.Message.Contains('different capacityId')}
$script:BadIdentity=$false;$script:SshExit=255;$ExitRejected=$false
try {Invoke-InstalledFabricCommand -Command '--fabric-analysis-status' -Context $Context | Out-Null}
catch {$ExitRejected=$_.Exception.Message.Contains('failed')}
@{status=$Job.status;tokensOnlyOnStdin=($InputDocument.fabricAccessToken -eq 'synthetic-deployment-token' `
  + String.raw`-and $InputDocument.sqlAccessToken -eq 'synthetic-deployment-token');
 foreignRejected=$ForeignRejected;exitRejected=$ExitRejected;tokenResourceRequests=$script:Resources.Count;
 originalContextContainsToken=$Context.ContainsKey('fabricAccessToken')} | ConvertTo-Json -Compress
`, { commands: false });
  assert.equal(result.status, 'Completed');
  assert.equal(result.tokensOnlyOnStdin, true);
  assert.equal(result.foreignRejected, true);
  assert.equal(result.exitRejected, true);
  assert.equal(result.tokenResourceRequests, 6);
  assert.equal(result.originalContextContainsToken, false);
});
