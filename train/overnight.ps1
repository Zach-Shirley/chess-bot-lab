# Carries on training until a set time, rates the results, and rebuilds the page.
#   .\train\overnight.ps1                 until 7:00 AM
#   .\train\overnight.ps1 -Until 06:30
param([string]$Until = '07:00')
Set-Location (Split-Path $PSScriptRoot)
if (Test-Path STOP) { Remove-Item STOP }
node train/train.js --until $Until
if ($LASTEXITCODE) { Write-Host 'Training stopped with an error, so the page was left as it was.'; exit 1 }
node train/rate.js --count 16 --pairs 50
if ($LASTEXITCODE) { exit 1 }
node train/publish.js
node web/build.js
Write-Host 'Done. Open "Chess Bot Lab.html".'
