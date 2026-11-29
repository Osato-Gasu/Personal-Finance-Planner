[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $PSScriptRoot
$hostPath = (Get-Process -Id $PID).Path
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('pfp-shared-step-' + [guid]::NewGuid().ToString('N'))
$project = Join-Path $scratch 'project'
$fixtureTemp = Join-Path $scratch 'temp'
$step = Join-Path $scratch 'step.ps1'
$tempSentinel = Join-Path $fixtureTemp 'keep.txt'

function Get-ProjectInventory {
    Get-ChildItem -LiteralPath $project -Recurse -Force -File | Sort-Object FullName | ForEach-Object {
        $_.FullName.Substring($project.Length + 1) + ' ' + (Get-FileHash -LiteralPath $_.FullName).Hash
    }
}

function Invoke-Step {
    $before = @(Get-ProjectInventory) -join "`n"
    $oldTemp = $env:TEMP
    $oldTmp = $env:TMP
    Push-Location $project
    try {
        $env:TEMP = $fixtureTemp
        $env:TMP = $fixtureTemp
        # Windows PowerShell can surface native stderr as ErrorRecords.
        $ErrorActionPreference = 'Continue'
        $escapedStep = $step.Replace("'", "''")
        $output = @(& $hostPath -Command ". '$escapedStep'" 2>&1)
        $code = $LASTEXITCODE
    } finally {
        $env:TEMP = $oldTemp
        $env:TMP = $oldTmp
        Pop-Location
    }
    if ((@(Get-ProjectInventory) -join "`n") -cne $before) {
        throw 'SharedSync step changed its source project.'
    }
    $left = @(Get-ChildItem -LiteralPath $fixtureTemp -Force)
    if ($left.Count -ne 1 -or $left[0].FullName -cne $tempSentinel -or
        [IO.File]::ReadAllText($tempSentinel) -cne 'keep') {
        throw 'SharedSync step left fixture data behind or changed unrelated temp data.'
    }
    [pscustomobject]@{ Code = $code; Output = ($output -join "`n") }
}

[IO.Directory]::CreateDirectory($scratch) | Out-Null
try {
    [IO.Directory]::CreateDirectory($fixtureTemp) | Out-Null
    [IO.File]::WriteAllText($tempSentinel, 'keep')
    foreach ($relative in @('tools/fixtures/shared-sync-pre-migration', 'docs/ai/PROJECT_ADAPTER.psd1',
        'docs/ai/LEGACY_TASK_INVENTORY.json', 'docs/ai/tasks', 'tools/test-shared-sync-contract.ps1',
        'tools/update-shared-reference.ps1', 'tools/test-shared2-bootstrap-smoke.ps1')) {
        $destination = Join-Path $project $relative
        [IO.Directory]::CreateDirectory((Split-Path -Parent $destination)) | Out-Null
        Copy-Item -LiteralPath (Join-Path $source $relative) -Destination $destination -Recurse
    }

    # Built-in pwsh/powershell runner wrapper (actions/runner v2.338.2).
    [IO.File]::WriteAllText($step, @'
$ErrorActionPreference = 'stop'
./tools/test-shared-sync-contract.ps1
if ((Test-Path -LiteralPath variable:\LASTEXITCODE)) { exit $LASTEXITCODE }
'@)
    $positive = Invoke-Step
    $pass = 'SharedSync contract tests passed: 59 checks.'
    if ($positive.Code -ne 0 -or -not $positive.Output.Contains($pass)) {
        throw "Expected 59 checks and step exit 0, got exit $($positive.Code): $($positive.Output)"
    }
    Write-Output $positive.Output
    Write-Output "Passing suite: step exit $($positive.Code); project and unrelated temp file unchanged; no fixture remains."

    # Only in the copied project, inject a successful apply that also writes
    # to the case's existing sentinel. The real lock-only assertion must fail.
    $hook = Join-Path $project 'tools/update-shared-reference.ps1'
    [IO.File]::AppendAllText($hook, @'

[IO.File]::WriteAllText((Join-Path $root 'keep.txt'), 'unexpected apply write')
'@)
    $negative = Invoke-Step
    $failure = 'SharedSync contract test failed: apply changes only the exact lock file'
    if ($negative.Code -eq 0 -or -not $negative.Output.Contains($failure) -or $negative.Output.Contains($pass)) {
        throw "Expected lock-only assertion failure and nonzero step exit, got exit $($negative.Code): $($negative.Output)"
    }
    Write-Output "Injected violation: step exit $($negative.Code); $failure"
    Write-Output 'Failing suite: project and unrelated temp file unchanged; no fixture remains.'
} finally {
    # scratch is exclusively the freshly created GUID directory above.
    Remove-Item -LiteralPath $scratch -Recurse -Force
}
