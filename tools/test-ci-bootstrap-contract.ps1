[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$workflowPath = Join-Path (Split-Path -Parent $PSScriptRoot) '.github/workflows/ci.yml'
$workflow = [IO.File]::ReadAllText($workflowPath)
$command = './tools/test-shared2-bootstrap-smoke.ps1'
$hosts = [ordered]@{ '7' = 'pwsh'; '5.1' = 'powershell' }

function Get-InvalidBootstrapHosts([string]$Workflow) {
    foreach ($version in $hosts.Keys) {
        # Match the exact step and its shell/run pair, not a flag elsewhere in the YAML.
        $step = [regex]::Escape("      - name: Test Shared2 bootstrap smoke (PowerShell $version)")
        $shell = [regex]::Escape("        shell: $($hosts[$version])")
        $run = [regex]::Escape("        run: $command -LocalBootstrap")
        $pattern = "(?m)^$step\r?" + '\n' + "$shell\r?" + '\n' + "$run\r?$"
        if ([regex]::Matches($Workflow, $pattern).Count -ne 1) { $version }
    }
}

$invalid = @(Get-InvalidBootstrapHosts $workflow)
if ($invalid.Count -gt 0) {
    throw ('CI must pass -LocalBootstrap in the named smoke steps for PowerShell: ' + ($invalid -join ', '))
}

# Remove the flag from each host separately. The other host must still pass.
foreach ($version in $hosts.Keys) {
    $step = [regex]::Escape("      - name: Test Shared2 bootstrap smoke (PowerShell $version)")
    $call = [regex]::Escape("        run: $command")
    $pattern = "(?m)(^$step\r?\n        shell: [^\r\n]+\r?\n$call) -LocalBootstrap(?=\r?$)"
    $mutant = [regex]::Replace($workflow, $pattern, '$1')
    $invalid = @(Get-InvalidBootstrapHosts $mutant)
    if ($invalid.Count -ne 1 -or $invalid[0] -cne $version) {
        throw "CI bootstrap contract failed to detect a missing switch only on PowerShell $version."
    }
    Write-Output "Rejects a missing -LocalBootstrap only on PowerShell $version."
}
Write-Output 'CI bootstrap contract passed for both named steps.'
