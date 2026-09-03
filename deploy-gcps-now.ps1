$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$plink = "C:\Program Files\PuTTY\plink.exe"
$pscp = "C:\Program Files\PuTTY\pscp.exe"
$vm = "57.158.25.229"
$user = "charles"
$domain = "gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com"
$port = 8093
$remoteApp = "/var/www/gcps-gcr-hk-partners"
$staging = "/home/charles/gcps-gcr-hk-partners-staging"
$superadminEmails = "chenxideng1026@gmail.com"

$cred = Import-Clixml ".deploy-credential.xml"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($cred.Password)
$pw = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)

try {
  & $plink -ssh -batch -l $user -pw $pw $vm "mkdir -p $staging"

  $stagingTarget = "{0}@{1}:{2}/" -f $user, $vm, $staging
  & $pscp -batch -pw $pw -r "gcps-gcr-hk-partners\*" $stagingTarget

  $serviceTarget = "{0}@{1}:/tmp/gcps-gcr-hk-partners.service" -f $user, $vm
  & $pscp -batch -pw $pw "gcps-gcr-hk-partners.service" $serviceTarget

  $remoteScript = @"
set -e

echo '$pw' | sudo -S mkdir -p $remoteApp
echo '$pw' | sudo -S cp -r $staging/* $remoteApp/
echo '$pw' | sudo -S chown -R ${user}:${user} $remoteApp

cd $remoteApp
npm install --omit=dev

if grep -q '^SUPERADMIN_EMAILS=' .env; then
  sed -i 's|^SUPERADMIN_EMAILS=.*|SUPERADMIN_EMAILS=$superadminEmails|' .env
else
  printf '\nSUPERADMIN_EMAILS=$superadminEmails\n' >> .env
fi

echo '$pw' | sudo -S cp /tmp/gcps-gcr-hk-partners.service /etc/systemd/system/gcps-gcr-hk-partners.service
echo '$pw' | sudo -S systemctl daemon-reload
echo '$pw' | sudo -S systemctl enable --now gcps-gcr-hk-partners.service
echo '$pw' | sudo -S systemctl restart gcps-gcr-hk-partners.service
systemctl is-active gcps-gcr-hk-partners.service

if ! grep -q '$domain' /etc/caddy/Caddyfile; then
  cat > /tmp/gcps-caddy-block.conf <<'EOF'

$domain {
  encode gzip
  reverse_proxy 127.0.0.1:$port
}
EOF
  echo '$pw' | sudo -S sh -c 'cat /tmp/gcps-caddy-block.conf >> /etc/caddy/Caddyfile'
fi

echo '$pw' | sudo -S caddy validate --config /etc/caddy/Caddyfile
echo '$pw' | sudo -S systemctl reload caddy
systemctl is-active caddy
curl -sS http://127.0.0.1:$port/healthz
"@

  $remoteScriptBytes = [Text.Encoding]::UTF8.GetBytes(($remoteScript -replace "`r", ""))
  $encodedRemoteScript = [Convert]::ToBase64String($remoteScriptBytes)
  & $plink -ssh -batch -l $user -pw $pw $vm "echo $encodedRemoteScript | base64 -d | bash"
}
finally {
  if ($bstr -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}
