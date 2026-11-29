[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$hookSource = Join-Path $root 'tools/update-shared-reference.ps1'
$smokeSource = Join-Path $root 'tools/test-shared2-bootstrap-smoke.ps1'
if ($PSVersionTable.PSVersion.Major -ge 6) { $powershell = Get-Command pwsh -ErrorAction SilentlyContinue }
else { $powershell = Get-Command powershell -ErrorAction SilentlyContinue }
if ($null -eq $powershell) { $powershell = Get-Command pwsh -ErrorAction SilentlyContinue }
if ($null -eq $powershell) { throw 'No PowerShell host is available for SharedSync contract fixtures.' }
$tempBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([char]92,[char]47) + [IO.Path]::DirectorySeparatorChar
$tempRoots = New-Object 'Collections.Generic.List[string]'
$checks = 0

function Assert-Contract([bool]$Condition, [string]$Name) {
    if (-not $Condition) { throw ('SharedSync contract test failed: ' + $Name) }
    Write-Verbose ('PASS: ' + $Name)
    $script:checks++
}

function Write-Utf8([string]$Path, [string]$Text) {
    $parent = Split-Path -Parent $Path
    if ($parent) { [IO.Directory]::CreateDirectory($parent) | Out-Null }
    [IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

function New-Fixture {
    $fixture = Join-Path ([IO.Path]::GetTempPath()) ('pfp-shared-sync-' + [guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($fixture) | Out-Null
    $script:tempRoots.Add($fixture)
    [IO.Directory]::CreateDirectory((Join-Path $fixture 'tools')) | Out-Null
    $adapter = 'docs/ai/PROJECT_ADAPTER.psd1'
    $destination = Join-Path $fixture $adapter
    [IO.Directory]::CreateDirectory((Split-Path -Parent $destination)) | Out-Null
    Copy-Item -LiteralPath (Join-Path $root $adapter) -Destination $destination -Force
    # The no-argument route expects the pre-TASK-041 dialect. These excerpts
    # come from d21e9b26582722ec800cbac0e9fa5e74e1ef9d75, not today's entry.
    $entryFixture = Join-Path $PSScriptRoot 'fixtures/shared-sync-pre-migration'
    Copy-Item -LiteralPath (Join-Path $entryFixture 'legacy-agents.txt') -Destination (Join-Path $fixture 'AGENTS.md')
    Copy-Item -LiteralPath (Join-Path $entryFixture 'legacy-project.txt') -Destination (Join-Path $fixture 'docs/ai/PROJECT.md')
    Copy-Item -LiteralPath $hookSource -Destination (Join-Path $fixture 'tools/update-shared-reference.ps1') -Force
    Copy-Item -LiteralPath $smokeSource -Destination (Join-Path $fixture 'tools/test-shared2-bootstrap-smoke.ps1') -Force
    if (Test-Path -LiteralPath (Join-Path $root 'docs/ai/tasks') -PathType Container) {
        Copy-Item -LiteralPath (Join-Path $root 'docs/ai/tasks') -Destination (Join-Path $fixture 'docs/ai/tasks') -Recurse -Force
    }
    if (Test-Path -LiteralPath (Join-Path $root 'docs/ai/LEGACY_TASK_INVENTORY.json') -PathType Leaf) {
        Copy-Item -LiteralPath (Join-Path $root 'docs/ai/LEGACY_TASK_INVENTORY.json') -Destination (Join-Path $fixture 'docs/ai/LEGACY_TASK_INVENTORY.json') -Force
    }
    Write-Utf8 (Join-Path $fixture 'keep.txt') 'user-owned sentinel`n'
    Write-Utf8 (Join-Path $fixture 'docs/ai/SHARED_RULES.lock.yml') @"
schema_version: 2
source_repository: Osato-Gasu/shared
source_version: 2.0.5
source_commit: 0000000000000000000000000000000000000000
"@
    return $fixture
}

function Invoke-FixtureScript([string]$Fixture, [string]$RelativeScript, [hashtable]$Identity) {
    $names = @('SHARED_SYNC_SOURCE_REPOSITORY','SHARED_SYNC_SOURCE_VERSION','SHARED_SYNC_SOURCE_COMMIT')
    $old = @{}
    foreach ($name in $names) {
        $old[$name] = if (Test-Path -LiteralPath ('Env:' + $name)) { (Get-Item -LiteralPath ('Env:' + $name)).Value } else { $null }
    }
    try {
        foreach ($name in $names) { Remove-Item -LiteralPath ('Env:' + $name) -ErrorAction SilentlyContinue }
        if ($null -ne $Identity) {
            if ($null -ne $Identity.Repository) { Set-Item -LiteralPath Env:SHARED_SYNC_SOURCE_REPOSITORY -Value ([string]$Identity.Repository) }
            if ($null -ne $Identity.Version) { Set-Item -LiteralPath Env:SHARED_SYNC_SOURCE_VERSION -Value ([string]$Identity.Version) }
            if ($null -ne $Identity.Commit) { Set-Item -LiteralPath Env:SHARED_SYNC_SOURCE_COMMIT -Value ([string]$Identity.Commit) }
        }
        $scriptPath = Join-Path $Fixture $RelativeScript
        Push-Location $Fixture
        try {
            $previousErrorAction = $ErrorActionPreference
            try {
                $ErrorActionPreference = 'Continue'
                $output = @(& $powershell.Source -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $scriptPath 2>&1)
                $code = $LASTEXITCODE
            } finally { $ErrorActionPreference = $previousErrorAction }
        } finally { Pop-Location }
        return [pscustomobject]@{ Code = $code; Output = (($output | ForEach-Object { [string]$_ }) -join "`n") }
    } finally {
        foreach ($name in $names) {
            Remove-Item -LiteralPath ('Env:' + $name) -ErrorAction SilentlyContinue
            if ($null -ne $old[$name]) { Set-Item -LiteralPath ('Env:' + $name) -Value ([string]$old[$name]) }
        }
    }
}

function Get-Bytes([string]$Path) { return [IO.File]::ReadAllBytes($Path) }
function Same-Bytes([byte[]]$Left, [byte[]]$Right) {
    if ($Left.Length -ne $Right.Length) { return $false }
    for ($i = 0; $i -lt $Left.Length; $i++) { if ($Left[$i] -ne $Right[$i]) { return $false } }
    return $true
}

function Get-FixtureFileInventory([string]$Fixture, [string]$Except) {
    return @(Get-ChildItem -LiteralPath $Fixture -Recurse -Force -File | ForEach-Object {
        if ($_.FullName -cne $Except) {
            $_.FullName.Substring($Fixture.Length + 1) + ' ' + (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
        }
    } | Sort-Object) -join "`n"
}

function Assert-SmokeRejection([string]$Fixture, [hashtable]$Identity, [string]$Name, [string]$Diagnostic) {
    $before = Get-FixtureFileInventory $Fixture
    $rejected = Invoke-FixtureScript $Fixture 'tools/test-shared2-bootstrap-smoke.ps1' $Identity
    if ($rejected.Code -eq 0 -or -not $rejected.Output.Contains($Diagnostic)) {
        throw "SharedSync contract test failed: ${Name}. Expected '$Diagnostic', got exit $($rejected.Code): $($rejected.Output)"
    }
    Assert-Contract $true ($Name + ': ' + $Diagnostic)
    Assert-Contract ((Get-FixtureFileInventory $Fixture) -ceq $before) ($Name + ' leaves all fixture files unchanged')
}

try {
    $child = & $powershell.Source -NoProfile -NonInteractive -Command 'Write-Output (Get-Process -Id $PID).Path; Write-Output $PSVersionTable.PSVersion.ToString()'
    if ($LASTEXITCODE -ne 0) { throw 'Could not identify the SharedSync fixture child host.' }
    Write-Output ('SharedSync fixture child host: ' + ($child -join ' '))

    # A released future Shared identity is supplied only by the three env values.
    $fixture = New-Fixture
    $identity = @{
        Repository = 'Osato-Gasu/shared'
        Version = '2.0.7'
        Commit = ('a' * 40)
    }
    $lockPath = Join-Path $fixture 'docs/ai/SHARED_RULES.lock.yml'
    $otherFiles = Get-FixtureFileInventory $fixture $lockPath
    $result = Invoke-FixtureScript $fixture 'tools/update-shared-reference.ps1' $identity
    Assert-Contract ($result.Code -eq 0) ('valid future released identity applies' + "`n" + $result.Output)
    $lock = [IO.File]::ReadAllText($lockPath)
    Assert-Contract ($lock -ceq "schema_version: 2`nsource_repository: Osato-Gasu/shared`nsource_version: 2.0.7`nsource_commit: $($identity.Commit)`n") 'applied lock is exact'
    Assert-Contract ((Get-FixtureFileInventory $fixture $lockPath) -ceq $otherFiles) 'apply changes only the exact lock file'
    Assert-Contract (([IO.File]::ReadAllText((Join-Path $fixture 'keep.txt'))) -ceq 'user-owned sentinel`n') 'apply hook preserves user file'
    Assert-Contract (@(Get-ChildItem -LiteralPath $fixture -Recurse -Force -File | Where-Object { $_.Name -like '*.tmp' }).Count -eq 0) 'apply hook leaves no temporary file'
    $result = Invoke-FixtureScript $fixture 'tools/test-shared2-bootstrap-smoke.ps1' $identity
    Assert-Contract ($result.Code -eq 0) ('smoke accepts exact env target' + "`n" + $result.Output)
    $result = Invoke-FixtureScript $fixture 'tools/test-shared2-bootstrap-smoke.ps1' $null
    Assert-Contract ($result.Code -eq 0) 'smoke defaults to current lock without env'

    # Every rejected input must fail before changing the lock.
    $negativeCases = @(
        @{ Name = 'wrong repository'; Identity = @{ Repository='Osato-Gasu/not-shared'; Version='2.0.8'; Commit=('b' * 40) } }
        @{ Name = 'unsupported major'; Identity = @{ Repository='Osato-Gasu/shared'; Version='1.9.9'; Commit=('b' * 40) } }
        @{ Name = 'malformed version'; Identity = @{ Repository='Osato-Gasu/shared'; Version=('2.0.8' + "`n"); Commit=('b' * 40) } }
        @{ Name = 'prerelease'; Identity = @{ Repository='Osato-Gasu/shared'; Version='4.0.0-rc.2'; Commit=('b' * 40) } }
        @{ Name = 'malformed SHA'; Identity = @{ Repository='Osato-Gasu/shared'; Version='2.0.8'; Commit=('b' * 39) } }
        @{ Name = 'null SHA'; Identity = @{ Repository='Osato-Gasu/shared'; Version='2.0.8'; Commit=('0' * 40) } }
        @{ Name = 'trailing control in SHA'; Identity = @{ Repository='Osato-Gasu/shared'; Version='2.0.8'; Commit=(('b' * 40) + "`n") } }
        @{ Name = 'partial env'; Identity = @{ Repository='Osato-Gasu/shared'; Version=$null; Commit=$null } }
    )
    foreach ($case in $negativeCases) {
        $before = Get-Bytes $lockPath
        $beforeTree = Get-FixtureFileInventory $fixture
        $result = Invoke-FixtureScript $fixture 'tools/update-shared-reference.ps1' $case.Identity
        Assert-Contract ($result.Code -ne 0) ($case.Name + ' is rejected')
        Assert-Contract (Same-Bytes $before (Get-Bytes $lockPath)) ($case.Name + ' is rejected before write')
        Assert-Contract ((Get-FixtureFileInventory $fixture) -ceq $beforeTree) ($case.Name + ' leaves all fixture files unchanged')
    }

    # Invoke the adapter's argument-free smoke hook. Exercise both sides of
    # identity matching, including no-env runs against a legacy fixture.
    Assert-SmokeRejection $fixture @{ Version='2.0.7' } 'partial smoke env' 'environment must contain all three values or none'
    Assert-SmokeRejection $fixture @{ Repository='Osato-Gasu/shared'; Version='2.0.8'; Commit=$identity.Commit } 'version mismatch' 'target version does not match the lock'
    Assert-SmokeRejection $fixture @{ Repository='Osato-Gasu/shared'; Version=$identity.Version; Commit=('c' * 40) } 'commit mismatch' 'target commit does not match the lock'
    Assert-SmokeRejection $fixture @{ Repository='Osato-Gasu/shared'; Version='4.0.0-rc.2'; Commit=$identity.Commit } 'prerelease env with released lock' 'environment version is not released numeric semver'
    $upper = @{ Repository='Osato-Gasu/shared'; Version='2.0.7'; Commit=(('a' * 40).ToUpperInvariant()) }
    $result = Invoke-FixtureScript $fixture 'tools/test-shared2-bootstrap-smoke.ps1' $upper
    Assert-Contract ($result.Code -eq 0) 'smoke canonicalizes upper-case full SHA'

    foreach ($case in @(
        @{ From='schema_version: 2'; To='schema_version: 1'; Diagnostic='lock schema_version is not 2' }
        @{ From='Osato-Gasu/shared'; To='Osato-Gasu/other'; Diagnostic='lock source repository is invalid' }
        @{ From='2.0.7'; To='2.0'; Diagnostic='lock source version is not released numeric semver' }
        @{ From=$identity.Commit; To=('z' * 40); Diagnostic='lock source commit is not a full SHA-1' }
        @{ From=$identity.Commit; To=('0' * 40); Diagnostic='lock source commit is the null SHA' }
    )) {
        Write-Utf8 $lockPath ($lock.Replace($case.From, $case.To))
        Assert-SmokeRejection $fixture $null ('legacy lock ' + $case.To) $case.Diagnostic
    }

    Write-Utf8 $lockPath ($lock.Replace('2.0.7', '4.0.0-rc.2'))
    Assert-SmokeRejection $fixture $null 'legacy prerelease without env' 'lock source version is not released numeric semver'
    Assert-SmokeRejection $fixture @{ Repository='Osato-Gasu/shared'; Version='4.0.0-rc.2'; Commit=$identity.Commit } 'legacy prerelease with matching env' 'lock source version is not released numeric semver'
    Write-Utf8 $lockPath $lock

    $adapterPath = Join-Path $fixture 'docs/ai/PROJECT_ADAPTER.psd1'
    $adapterText = [IO.File]::ReadAllText($adapterPath)
    Write-Utf8 $adapterPath ($adapterText -creplace "(?m)^(\s*AllowedPaths\s*=\s*@\('docs/ai/SHARED_RULES\.lock\.yml')\)", "`$1,'keep.txt')")
    Assert-SmokeRejection $fixture $identity 'adapter allows out-of-scope write to keep.txt' 'SharedSync allowlist is not lock-only'
    Write-Utf8 $adapterPath $adapterText

    # Preserve the historical documentation dialect and its no-env boundary.
    Write-Utf8 (Join-Path $fixture 'AGENTS.md') "# Personal Finance Planner bootstrap`n`nRead the exact Shared commit."
    Write-Utf8 (Join-Path $fixture 'docs/ai/PROJECT.md') @'
- monetary calculations and rounding semantics;
- effective rule periods and their source identity;
- prevention of double counting;
- data preservation and lossless migration/import/export behavior;
'@
    $result = Invoke-FixtureScript $fixture 'tools/test-shared2-bootstrap-smoke.ps1' $null
    Assert-Contract ($result.Code -eq 0) ('historical bootstrap with released lock works without env' + "`n" + $result.Output)
    Write-Utf8 $lockPath ($lock.Replace('2.0.7', '4.0.0-rc.2'))
    Assert-SmokeRejection $fixture $null 'historical bootstrap with prerelease lock without env' 'lock source version is not released numeric semver'

    Write-Output ("SharedSync contract tests passed: $checks checks.")
} finally {
    foreach ($path in $tempRoots) {
        $resolved = [IO.Path]::GetFullPath($path)
        $leaf = Split-Path -Leaf $resolved
        if (-not $resolved.StartsWith($tempBase, [StringComparison]::OrdinalIgnoreCase) -or
            $leaf -notmatch '^pfp-shared-sync-[0-9a-f]{32}$') {
            throw ('Refusing to clean an unexpected SharedSync fixture path: ' + $resolved)
        }
        if (Test-Path -LiteralPath $resolved) { Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

# Report the suite result, not the exit code of its last (expected) rejection.
# Only reached after all assertions and the fixture cleanup block.
exit 0
