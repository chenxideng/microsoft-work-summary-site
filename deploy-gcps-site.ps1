param(
  [string]$VmAddress = "57.158.25.229",
  [string]$User = "charles",
  [Parameter(Mandatory = $true)]
  [securestring]$Password,
  [string]$RemotePath = "/var/www/gcps-gcr-hk-partners"
)

$ErrorActionPreference = "Stop"
$plink = "C:\Program Files\PuTTY\plink.exe"
$pscp = "C:\Program Files\PuTTY\pscp.exe"
$passwordBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Password)
$passwordPlain = [Runtime.InteropServices.Marshal]::PtrToStringAuto($passwordBstr)

$localSitePath = "gcps-gcr-hk-partners"
if (-not (Test-Path $localSitePath)) {
  throw "Folder not found: $localSitePath"
}

try {
  & $plink -ssh -batch -l $User -pw $passwordPlain $VmAddress "echo '$passwordPlain' | sudo -S mkdir -p $RemotePath"

  $remoteTarget = "{0}@{1}:{2}/" -f $User, $VmAddress, $RemotePath
  & $pscp -batch -pw $passwordPlain -r "$localSitePath\*" $remoteTarget

  $serviceTarget = "{0}@{1}:/tmp/gcps-gcr-hk-partners.service" -f $User, $VmAddress
  & $pscp -batch -pw $passwordPlain "gcps-gcr-hk-partners.service" $serviceTarget

  & $plink -ssh -batch -l $User -pw $passwordPlain $VmAddress @"
set -e
cd $RemotePath
npm install --omit=dev
echo '$passwordPlain' | sudo -S cp /tmp/gcps-gcr-hk-partners.service /etc/systemd/system/gcps-gcr-hk-partners.service
echo '$passwordPlain' | sudo -S systemctl daemon-reload
echo '$passwordPlain' | sudo -S systemctl enable --now gcps-gcr-hk-partners.service
echo '$passwordPlain' | sudo -S systemctl restart gcps-gcr-hk-partners.service
systemctl is-active gcps-gcr-hk-partners.service
"@
}
finally {
  if ($passwordBstr -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordBstr)
  }
}

Write-Host "Deployment completed for GCPS GCR HK Partners site."
