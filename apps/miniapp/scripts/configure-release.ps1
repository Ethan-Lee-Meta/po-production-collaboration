[CmdletBinding()]
param(
  [string]$AppId = $env:WECHAT_MINIAPP_APPID,

  [string]$ApiBaseUrl = $env:WECHAT_MINIAPP_API_BASE_URL
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$scriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectDirectory = (Resolve-Path (Join-Path $scriptDirectory '..')).Path
$validatorPath = Join-Path $scriptDirectory 'validate-release.mjs'

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js 22 or later is required to validate the mini-program release configuration.'
}

& node $validatorPath `
  --app-id $AppId `
  --api-base-url $ApiBaseUrl `
  --url-check true `
  --role-preview-enabled false
if ($LASTEXITCODE -ne 0) {
  throw 'Mini-program release configuration validation failed. No local configuration files were changed.'
}

$utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)
$privateConfigPath = Join-Path $projectDirectory 'project.private.config.json'
$privateConfig = [ordered]@{
  appid = $AppId
  setting = [ordered]@{
    urlCheck = $true
    compileHotReLoad = $false
  }
} | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($privateConfigPath, "$privateConfig`n", $utf8WithoutBom)

$escapedApiBaseUrl = $ApiBaseUrl.Replace('\', '\\').Replace('"', '\"').TrimEnd('/')
$localApiConfigPath = Join-Path $projectDirectory 'config.local.js'
$localApiConfig = @"
module.exports = {
  API_BASE_URL: "$escapedApiBaseUrl",
  ROLE_PREVIEW_ENABLED: false,
};
"@
[System.IO.File]::WriteAllText($localApiConfigPath, $localApiConfig, $utf8WithoutBom)

Write-Host 'Configured mini-program release files:' -ForegroundColor Green
Write-Host "  AppID: $AppId"
Write-Host "  API:   $escapedApiBaseUrl"
Write-Host '  URL validation: enabled'
Write-Host '  Role preview: disabled'
Write-Host "  Project: $projectDirectory"
Write-Host ''
Write-Host 'Open this project in WeChat Developer Tools, verify the request domain, then upload the release build.' -ForegroundColor Cyan
