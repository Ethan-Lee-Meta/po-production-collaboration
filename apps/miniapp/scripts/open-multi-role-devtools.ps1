[CmdletBinding()]
param(
  [string]$AppId = 'wx6f67f51ebdbc0cf2',
  [string]$DeveloperToolsCli = 'D:\Program Files (x86)\Tencent\微信web开发者工具\cli.bat',
  [switch]$Open
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($AppId -notmatch '^wx[0-9a-fA-F]{16}$') {
  throw 'Provide a valid mini-program AppID.'
}
if (-not (Test-Path -LiteralPath $DeveloperToolsCli -PathType Leaf)) {
  throw "WeChat Developer Tools CLI was not found: $DeveloperToolsCli"
}

$scriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectDirectory = (Resolve-Path (Join-Path $scriptDirectory '..')).Path
$repositoryDirectory = (Resolve-Path (Join-Path $projectDirectory '..\..')).Path
$sessionRoot = Join-Path $repositoryDirectory '.data\miniapp-sessions'
$utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)

$definitions = @(
  [ordered]@{ key = 'admin'; username = 'admin'; label = '管理员' },
  [ordered]@{ key = 'sales'; username = 'liu-liang'; label = '营业-刘良' },
  [ordered]@{ key = 'yarn-warehouse'; username = 'xue-wangge'; label = '毛仓-薛旺革' },
  [ordered]@{ key = 'front-finishing-a'; username = 'peng-jiawei'; label = '前整-彭加伟' },
  [ordered]@{ key = 'front-finishing-b'; username = 'ke-xiaojun'; label = '前整-柯小君' },
  [ordered]@{ key = 'accessories'; username = 'tang-debing'; label = '辅料-唐德兵' },
  [ordered]@{ key = 'back-finishing'; username = 'hong'; label = '后整-洪总' },
  [ordered]@{ key = 'shipping'; username = 'lisa'; label = '船务-Lisa' }
)

$baseLocalConfigPath = Join-Path $projectDirectory 'config.local.js'
$baseLocalConfig = Get-Content -Raw -LiteralPath $baseLocalConfigPath
if ($baseLocalConfig -notmatch 'ROLE_PREVIEW_ADMIN_USERNAME' -or
    $baseLocalConfig -notmatch 'ROLE_PREVIEW_ADMIN_PASSWORD') {
  throw 'Configure ignored local role-preview credentials before creating simulators.'
}
$baseLocalConfig = [regex]::Replace(
  $baseLocalConfig,
  '(?m)^\s*ROLE_PREVIEW_DEFAULT_USERNAME:.*\r?\n',
  ''
)

$runtimeItems = @(
  'pages',
  'services',
  'app.js',
  'app.json',
  'app.wxss',
  'config.js',
  'sitemap.json'
)

New-Item -ItemType Directory -Force -Path $sessionRoot | Out-Null
$sessionRootFull = (Resolve-Path $sessionRoot).Path.TrimEnd('\') + '\'
$projects = @()

foreach ($definition in $definitions) {
  $target = Join-Path $sessionRoot $definition.key
  New-Item -ItemType Directory -Force -Path $target | Out-Null
  $targetFull = (Resolve-Path $target).Path
  if (-not $targetFull.StartsWith($sessionRootFull, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing unexpected simulator target: $targetFull"
  }

  foreach ($item in $runtimeItems) {
    Copy-Item -LiteralPath (Join-Path $projectDirectory $item) -Destination $targetFull -Recurse -Force
  }

  $projectConfig = Get-Content -Raw -LiteralPath (Join-Path $projectDirectory 'project.config.json') |
    ConvertFrom-Json
  $projectConfig.projectname = "po-flow-$($definition.key)"
  $projectConfig.setting.urlCheck = $false
  [System.IO.File]::WriteAllText(
    (Join-Path $targetFull 'project.config.json'),
    (($projectConfig | ConvertTo-Json -Depth 20) + "`n"),
    $utf8WithoutBom
  )

  $privateConfig = [ordered]@{
    appid = $AppId
    setting = [ordered]@{ urlCheck = $false }
  } | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText(
    (Join-Path $targetFull 'project.private.config.json'),
    "$privateConfig`n",
    $utf8WithoutBom
  )

  $sessionLocalConfig = $baseLocalConfig -replace
    '}\s*;\s*$',
    "  ROLE_PREVIEW_DEFAULT_USERNAME: `"$($definition.username)`",`n};`n"
  [System.IO.File]::WriteAllText(
    (Join-Path $targetFull 'config.local.js'),
    $sessionLocalConfig,
    $utf8WithoutBom
  )

  $projects += [PSCustomObject]@{
    Role = $definition.label
    Username = $definition.username
    Project = $targetFull
  }
}

$projects | Format-Table -AutoSize

if ($Open) {
  foreach ($project in $projects) {
    & $DeveloperToolsCli open --project $project.Project --lang zh
    if ($LASTEXITCODE -ne 0) {
      throw "Could not open simulator project: $($project.Project)"
    }
  }
}
