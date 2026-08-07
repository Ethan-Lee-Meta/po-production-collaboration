[CmdletBinding()]
param(
  [string]$AppId = $env:WECHAT_MINIAPP_APPID,

  [string]$ApiBaseUrl = $env:WECHAT_MINIAPP_API_BASE_URL,

  [string]$ReleaseDirectory = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$scriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectDirectory = (Resolve-Path (Join-Path $scriptDirectory '..')).Path
$validatorPath = Join-Path $scriptDirectory 'validate-release.mjs'
$preparePath = Join-Path $scriptDirectory 'prepare-release.mjs'
$sourceValidatorPath = Join-Path $scriptDirectory 'validate-release-source.mjs'

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js 22 or later is required to prepare the mini-program release package.'
}

if ([string]::IsNullOrWhiteSpace($ReleaseDirectory)) {
  $ReleaseDirectory = Join-Path $projectDirectory '.release'
} elseif (-not [System.IO.Path]::IsPathRooted($ReleaseDirectory)) {
  $ReleaseDirectory = Join-Path $projectDirectory $ReleaseDirectory
}
$ReleaseDirectory = [System.IO.Path]::GetFullPath($ReleaseDirectory)

& node $validatorPath `
  --app-id $AppId `
  --api-base-url $ApiBaseUrl `
  --url-check true `
  --role-preview-enabled false
if ($LASTEXITCODE -ne 0) {
  throw 'Mini-program release configuration validation failed. No release package was generated.'
}

& node $preparePath `
  --app-id $AppId `
  --api-base-url $ApiBaseUrl `
  --output $ReleaseDirectory
if ($LASTEXITCODE -ne 0) {
  throw 'Mini-program release package preparation failed.'
}

& node $sourceValidatorPath --project-dir $ReleaseDirectory
if ($LASTEXITCODE -ne 0) {
  throw 'Mini-program release package failed source safety validation.'
}

Write-Host 'Prepared isolated mini-program release package:' -ForegroundColor Green
Write-Host "  AppID:   $AppId"
Write-Host "  API:     $($ApiBaseUrl.TrimEnd('/'))"
Write-Host '  URL validation: enabled'
Write-Host '  Role preview: removed from release package'
Write-Host '  Password login UI: absent'
Write-Host "  Release directory: $ReleaseDirectory"
Write-Host ''
Write-Host 'Import the RELEASE DIRECTORY above into WeChat Developer Tools for the formal upload. Do not upload the development source directory.' -ForegroundColor Cyan
