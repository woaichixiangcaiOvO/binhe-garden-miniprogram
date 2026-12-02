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
$previous = [Environment]::GetEnvironmentVariable('BINHE_WXML_COMPILED', 'Process')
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
  $env:BINHE_WXML_COMPILED = $compiledWxml
  & node --test (Join-Path $project 'tests\demo-flow.test.cjs')
  if ($LASTEXITCODE -ne 0) { throw 'Demo verification failed.' }
} finally {
  Pop-Location
  [Environment]::SetEnvironmentVariable('BINHE_WXML_COMPILED', $previous, 'Process')
  foreach ($file in @($compiledWxml, $compiledWxss)) {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
  }
  [IO.Directory]::Delete($scratch)
}
