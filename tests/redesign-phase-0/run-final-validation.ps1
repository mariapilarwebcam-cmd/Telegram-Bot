param([switch]$Write)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$manifestPath = Join-Path $root 'tests\fixtures\redesign-phase-0\final-validation-manifest-v1.json'
$reportPath = Join-Path $root 'tests\fixtures\redesign-phase-0\final-validation-report-v1.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$node = Join-Path $root '.local-test-tmp\node22\extracted\node-v22.24.0-win-x64\node.exe'
if (-not (Test-Path -LiteralPath $node)) { throw 'Node 22 local no encontrado en .local-test-tmp/node22' }
$temp = Join-Path $root '.local-test-tmp'
New-Item -ItemType Directory -Force -Path $temp | Out-Null
$oldTemp = $env:TEMP
$oldTmp = $env:TMP
$env:TEMP = $temp
$env:TMP = $temp
$rows = @()
Push-Location -LiteralPath $root
try {
  foreach ($category in @('integrated', 'economic')) {
    foreach ($relative in $manifest.$category) {
      $file = Join-Path $root $relative
      if (-not (Test-Path -LiteralPath $file)) { throw "Suite ausente: $relative" }
      # Windows PowerShell wraps native stderr warnings as error records; TAP
      # counts arrive on stdout and stderr is the Node SQLite ExperimentalWarning.
      # Node 22's Windows SQLite can rarely terminate a process with 0xC0000005.
      # Only that native crash (no TAP, exit -1073741819) gets one clean retry;
      # ordinary test failures are never retried or hidden.
      $exit = 0
      for ($attempt = 1; $attempt -le 2; $attempt++) {
        $previousPreference = $ErrorActionPreference
        $ErrorActionPreference = 'SilentlyContinue'
        $output = (& $node $file 2>$null | Out-String)
        $exit = $LASTEXITCODE
        $ErrorActionPreference = $previousPreference
        $tests = [int][regex]::Match($output, '(?m)^# tests (\d+)\s*$').Groups[1].Value
        if ($exit -eq -1073741819 -and $tests -eq 0 -and $attempt -eq 1) {
          Write-Host "$relative native crash 0xC0000005; retrying once in a fresh process"
          continue
        }
        break
      }
      $passed = [int][regex]::Match($output, '(?m)^# pass (\d+)\s*$').Groups[1].Value
      $failed = [int][regex]::Match($output, '(?m)^# fail (\d+)\s*$').Groups[1].Value
      $todo = [int][regex]::Match($output, '(?m)^# todo (\d+)\s*$').Groups[1].Value
      $rows += [pscustomobject]@{ category = $category; file = $relative; exit_code = $exit; tests = $tests; passed = $passed; failed = $failed; todo = $todo }
      Write-Host "$relative [$category] tests=$tests pass=$passed fail=$failed todo=$todo exit=$exit"
      if ($exit -ne 0 -or $failed -ne 0 -or $passed -le 0) { throw "Suite fallida: $relative" }
    }
  }
} finally {
  Pop-Location
  $env:TEMP = $oldTemp
  $env:TMP = $oldTmp
}
$integrated = @($rows | Where-Object { $_.category -eq 'integrated' })
$economic = @($rows | Where-Object { $_.category -eq 'economic' })
$report = [pscustomobject]@{
  contract = 'final-validation-report-v1'
  base_sha = $manifest.base_sha
  node_version = ((& $node --version) -join '').Trim()
  suites = $rows
  totals = [pscustomobject]@{
    integrated_suites = $integrated.Count
    integrated_tests = [int](($integrated | Measure-Object -Property tests -Sum).Sum)
    integrated_passed = [int](($integrated | Measure-Object -Property passed -Sum).Sum)
    economic_suites = $economic.Count
    economic_tests = [int](($economic | Measure-Object -Property tests -Sum).Sum)
    economic_passed = [int](($economic | Measure-Object -Property passed -Sum).Sum)
    failed = [int](($rows | Measure-Object -Property failed -Sum).Sum)
    todo = [int](($rows | Measure-Object -Property todo -Sum).Sum)
  }
}
$json = ($report | ConvertTo-Json -Depth 8) + "`n"
if ($Write) {
  [IO.File]::WriteAllText($reportPath, $json, [Text.UTF8Encoding]::new($false))
  Write-Host "report written: $reportPath"
} else {
  if (-not (Test-Path -LiteralPath $reportPath)) { throw 'Falta el informe versionado; ejecutar con -Write' }
  $previous = Get-Content -LiteralPath $reportPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $a = $previous | ConvertTo-Json -Depth 8 -Compress
  $b = ($report | ConvertTo-Json -Depth 8) | ConvertFrom-Json | ConvertTo-Json -Depth 8 -Compress
  if ($a -ne $b) { throw 'El informe actual no coincide con el versionado' }
  Write-Host 'report matches the versioned snapshot'
}
