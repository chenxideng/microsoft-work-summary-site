param(
  [string]$VmAddress = "57.158.25.229",
  [string]$User = "charles",
  [Parameter(Mandatory = $true)]
  [securestring]$Password,
  [string]$RemotePath = "/var/www/gcps-gcr-hk-partners",
  [string]$Domain = "gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com",
  [int]$Port = 8093
)

$ErrorActionPreference = "Stop"
$plink = "C:\Program Files\PuTTY\plink.exe"
$pscp = "C:\Program Files\PuTTY\pscp.exe"
$passwordBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Password)
$passwordPlain = [Runtime.InteropServices.Marshal]::PtrToStringAuto($passwordBstr)

$localSitePath = "gcps-gcr-hk-partners"
$localEnvPath = Join-Path $localSitePath ".env"
$localServicePath = "gcps-gcr-hk-partners.service"
$remoteStagingPath = "/home/$User/gcps-gcr-hk-partners-staging"

if (-not (Test-Path $localSitePath)) {
  throw "Folder not found: $localSitePath"
}
if (-not (Test-Path $localEnvPath)) {
  throw "Missing file: $localEnvPath. Create it from .env.example first."
}
if (-not (Test-Path $localServicePath)) {
  throw "Missing file: $localServicePath"
}

try {
  Write-Host "[1/5] Ensure remote staging folder exists..."
  & $plink -ssh -batch -l $User -pw $passwordPlain $VmAddress "mkdir -p $remoteStagingPath"

  Write-Host "[2/5] Upload site files and service file..."
  $remoteTarget = "{0}@{1}:{2}/" -f $User, $VmAddress, $remoteStagingPath
  & $pscp -batch -pw $passwordPlain -r "$localSitePath\*" $remoteTarget
  & $pscp -batch -pw $passwordPlain $localEnvPath $remoteTarget

  $serviceTarget = "{0}@{1}:/tmp/gcps-gcr-hk-partners.service" -f $User, $VmAddress
  & $pscp -batch -pw $passwordPlain $localServicePath $serviceTarget

  Write-Host "[3/5] Install dependencies and restart systemd service..."
  & $plink -ssh -batch -l $User -pw $passwordPlain $VmAddress "echo '$passwordPlain' | sudo -S bash -lc 'set -e; mkdir -p $RemotePath; cp -r $remoteStagingPath/* $RemotePath/; chown -R ${User}:${User} $RemotePath; cd $RemotePath; npm install --omit=dev; cp /tmp/gcps-gcr-hk-partners.service /etc/systemd/system/gcps-gcr-hk-partners.service; systemctl daemon-reload; systemctl enable --now gcps-gcr-hk-partners.service; systemctl restart gcps-gcr-hk-partners.service; systemctl is-active gcps-gcr-hk-partners.service'"

  Write-Host "[4/5] Ensure Caddy reverse proxy block exists..."
  & $plink -ssh -batch -l $User -pw $passwordPlain $VmAddress "echo '$passwordPlain' | sudo -S bash -lc 'set -e; if ! grep -q "$Domain" /etc/caddy/Caddyfile; then cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak.gcps; printf "\n$Domain {\n  encode gzip\n  reverse_proxy 127.0.0.1:$Port\n}\n" >> /etc/caddy/Caddyfile; fi'"

  Write-Host "[5/5] Validate and reload Caddy..."
  & $plink -ssh -batch -l $User -pw $passwordPlain $VmAddress "echo '$passwordPlain' | sudo -S bash -lc 'set -e; caddy validate --config /etc/caddy/Caddyfile; systemctl reload caddy; systemctl is-active caddy; curl -sS http://127.0.0.1:$Port/healthz'"
}
finally {
  if ($passwordBstr -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordBstr)
  }
}

Write-Host "One-click deployment completed for https://$Domain"
