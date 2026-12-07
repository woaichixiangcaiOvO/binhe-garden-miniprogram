param([string]$DevToolsRoot = 'D:\Development\WeChatDevTools', [switch]$CompileOnly)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$program = Join-Path $project 'miniprogram'
$compiler = Join-Path $DevToolsRoot 'resources\app.asar.unpacked\node_modules\wcc-exec'
$wcc = Join-Path $compiler 'wcc.exe'
$wcsc = Join-Path $compiler 'wcsc.exe'
if (!(Test-Path -LiteralPath $wcc) -or !(Test-Path -LiteralPath $wcsc)) {
  throw 'WeChat compiler binaries not found. Set -DevToolsRoot to your install directory.'
}

$scratch = Join-Path ([IO.Path]::GetTempPath()) ('binhe-wechat-' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($scratch)
$compiledWxml = Join-Path $scratch 'wxml.js'
$compiledWxss = Join-Path $scratch 'wxss.js'
Push-Location -LiteralPath $program
try {
  $markup = @(Get-ChildItem -LiteralPath $program -Recurse -File -Filter '*.wxml' | ForEach-Object { './' + [IO.Path]::GetRelativePath($program, $_.FullName).Replace('\', '/') })
  $styles = @(Get-ChildItem -LiteralPath $program -Recurse -File -Filter '*.wxss' | ForEach-Object { './' + [IO.Path]::GetRelativePath($program, $_.FullName).Replace('\', '/') })
  & $wcc -d -o $compiledWxml @markup
  if ($LASTEXITCODE -ne 0) { throw 'WeChat WXML compiler failed.' }
  & $wcsc -lc -o $compiledWxss @styles
  if ($LASTEXITCODE -ne 0) { throw 'WeChat WXSS compiler failed.' }
  Write-Output "WeChat compilers passed: $($markup.Count) WXML and $($styles.Count) WXSS files."
  if ($CompileOnly) { return }
  if (!(Test-Path -LiteralPath (Join-Path $project 'node_modules\@electric-sql\pglite'))) {
    throw 'Install the locked verification dependencies at the repository root with npm ci.'
  }
  & npm --prefix $project test
  if ($LASTEXITCODE -ne 0) { throw 'Formal version verification failed.' }
} finally {
  Pop-Location
  foreach ($file in @($compiledWxml, $compiledWxss)) {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
  }
  [IO.Directory]::Delete($scratch)
}
