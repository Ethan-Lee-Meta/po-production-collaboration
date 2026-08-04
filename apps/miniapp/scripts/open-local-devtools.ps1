[CmdletBinding()]
param(
  [string]$AppId = $env:WECHAT_MINIAPP_APPID,

  [ValidatePattern('^https?://')]
  [string]$ApiBaseUrl = 'http://127.0.0.1:18081/api/v1',

  [switch]$EnableUrlCheck,

  [string]$DeveloperToolsCli = $env:WECHAT_DEVTOOLS_CLI,

  [switch]$ConfigureOnly
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($AppId -notmatch '^wx[0-9a-fA-F]{16}$') {
  throw 'Provide a valid AppID through -AppId or the WECHAT_MINIAPP_APPID environment variable.'
}

$scriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectDirectory = (Resolve-Path (Join-Path $scriptDirectory '..')).Path
$utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)

$privateConfigPath = Join-Path $projectDirectory 'project.private.config.json'
$privateConfig = [ordered]@{
  appid = $AppId
  setting = [ordered]@{
    urlCheck = [bool]$EnableUrlCheck
  }
} | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($privateConfigPath, "$privateConfig`n", $utf8WithoutBom)

$escapedApiBaseUrl = $ApiBaseUrl.Replace('\', '\\').Replace('"', '\"')
$localApiConfigPath = Join-Path $projectDirectory 'config.local.js'
$localApiConfig = @"
module.exports = {
  API_BASE_URL: "$escapedApiBaseUrl",
  ROLE_PREVIEW_ENABLED: true,
};
"@
[System.IO.File]::WriteAllText($localApiConfigPath, $localApiConfig, $utf8WithoutBom)

Write-Host "Configured local mini-program files:" -ForegroundColor Green
Write-Host "  AppID: $AppId"
Write-Host "  API:   $ApiBaseUrl"
Write-Host "  URL validation: $([bool]$EnableUrlCheck)"
Write-Host "  Project: $projectDirectory"

if ($ConfigureOnly) {
  exit 0
}

$candidates = @()
if ($DeveloperToolsCli) {
  $candidates += $DeveloperToolsCli
}
if (${env:ProgramFiles(x86)}) {
  $candidates += (Join-Path ${env:ProgramFiles(x86)} 'Tencent\微信web开发者工具\cli.bat')
  $candidates += (Join-Path ${env:ProgramFiles(x86)} 'Tencent\微信开发者工具\cli.bat')
}
if ($env:ProgramFiles) {
  $candidates += (Join-Path $env:ProgramFiles 'Tencent\微信web开发者工具\cli.bat')
  $candidates += (Join-Path $env:ProgramFiles 'Tencent\微信开发者工具\cli.bat')
}

# The IDE is often installed on a non-system drive. Search every mounted
# file-system drive in addition to the standard Windows install locations.
$driveRoots = Get-PSDrive -PSProvider FileSystem |
  Select-Object -ExpandProperty Root |
  Sort-Object -Unique
foreach ($driveRoot in $driveRoots) {
  $candidates += (Join-Path $driveRoot 'Program Files (x86)\Tencent\微信web开发者工具\cli.bat')
  $candidates += (Join-Path $driveRoot 'Program Files (x86)\Tencent\微信开发者工具\cli.bat')
  $candidates += (Join-Path $driveRoot 'Program Files\Tencent\微信web开发者工具\cli.bat')
  $candidates += (Join-Path $driveRoot 'Program Files\Tencent\微信开发者工具\cli.bat')
}
if ($env:LOCALAPPDATA) {
  $candidates += (Join-Path $env:LOCALAPPDATA '微信开发者工具\cli.bat')
  $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\微信开发者工具\cli.bat')
}

$cliPath = $candidates |
  Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } |
  Select-Object -First 1

if (-not $cliPath) {
  $searched = ($candidates | Where-Object { $_ } | ForEach-Object { "  $_" }) -join "`n"
  throw @"
WeChat Developer Tools CLI was not found.
Set WECHAT_DEVTOOLS_CLI to the full path of cli.bat and rerun this script.
Searched paths:
$searched
"@
}

Write-Host "Opening WeChat Developer Tools through: $cliPath" -ForegroundColor Cyan
& $cliPath open --project $projectDirectory
if ($LASTEXITCODE -ne 0) {
  throw "WeChat Developer Tools CLI exited with code $LASTEXITCODE. Confirm that the tool is installed, logged in, and the current WeChat account is authorized for AppID $AppId."
}
