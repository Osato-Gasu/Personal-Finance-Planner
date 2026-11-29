[CmdletBinding()]
param([switch]$LocalBootstrap)

$ErrorActionPreference = 'Stop'

function Stop-Smoke([string]$Message) {
    throw ('Shared 2 bootstrap smoke failed: ' + $Message)
}

function Assert-Smoke([bool]$Condition, [string]$Message) {
    if (-not $Condition) { Stop-Smoke $Message }
}

function Read-Lock([string]$Path) {
    Assert-Smoke (Test-Path -LiteralPath $Path -PathType Leaf) 'Shared lock is missing'
    $bytes = [IO.File]::ReadAllBytes($Path)
    Assert-Smoke ($bytes.Length -gt 0) 'Shared lock is empty'
    Assert-Smoke (-not ($bytes.Length -ge 3 -and $bytes[0] -eq 0xef -and $bytes[1] -eq 0xbb -and $bytes[2] -eq 0xbf)) 'Shared lock must be UTF-8 without BOM'
    try {
        $strictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
        $text = $strictUtf8.GetString($bytes)
    } catch { Stop-Smoke 'Shared lock is not valid UTF-8' }
    $fields = [ordered]@{}
    foreach ($line in @($text -split "`n")) {
        $line = $line.TrimEnd("`r")
        if ($line -eq '') { continue }
        $match = [regex]::Match($line, '^(?<key>[a-z][a-z0-9_]*)\s*:\s*(?<value>[^\r\n]+)$')
        if (-not $match.Success) { Stop-Smoke 'Shared lock contains an ambiguous line' }
        $key = $match.Groups['key'].Value
        if ($fields.Contains($key)) { Stop-Smoke ('Shared lock repeats key: ' + $key) }
        $fields[$key] = $match.Groups['value'].Value.Trim()
    }
    $expectedKeys = @('schema_version','source_repository','source_version','source_commit')
    Assert-Smoke ((@($fields.Keys | ForEach-Object { [string]$_ } | Sort-Object) -join '|') -ceq ((@($expectedKeys | Sort-Object)) -join '|')) 'Shared lock schema-2 fields are not exact'
    Assert-Smoke ([string]$fields.schema_version -ceq '2') 'Shared lock schema_version is not 2'
    Assert-Smoke ([string]$fields.source_repository -ceq 'Osato-Gasu/shared') 'Shared lock source repository is invalid'
    $versionMatch = [regex]::Match([string]$fields.source_version, '\A(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z')
    Assert-Smoke $versionMatch.Success 'Shared lock source version is not released numeric semver'
    try { $major = [int64]$versionMatch.Groups[1].Value } catch { Stop-Smoke 'Shared lock source version is out of range' }
    Assert-Smoke ($major -ge 2) 'Shared lock source version is outside Shared 2.x-or-later policy'
    Assert-Smoke ([regex]::IsMatch([string]$fields.source_commit, '\A[0-9a-fA-F]{40}\z')) 'Shared lock source commit is not a full SHA-1'
    Assert-Smoke (-not [regex]::IsMatch([string]$fields.source_commit, '\A0{40}\z')) 'Shared lock source commit is the null SHA'
    Assert-Smoke ([string]$fields.source_commit -ceq ([string]$fields.source_commit).ToLowerInvariant()) 'Shared lock source commit is not canonical lowercase'
    return [pscustomobject]@{
        Schema = [string]$fields.schema_version
        Repository = [string]$fields.source_repository
        Version = [string]$fields.source_version
        Commit = ([string]$fields.source_commit).ToLowerInvariant()
    }
}

function Get-EnvironmentIdentity {
    $values = @{
        Repository = [Environment]::GetEnvironmentVariable('SHARED_SYNC_SOURCE_REPOSITORY')
        Version = [Environment]::GetEnvironmentVariable('SHARED_SYNC_SOURCE_VERSION')
        Commit = [Environment]::GetEnvironmentVariable('SHARED_SYNC_SOURCE_COMMIT')
    }
    $present = 0
    foreach ($value in $values.Values) { if ($null -ne $value) { $present++ } }
    if ($present -eq 0) { return $null }
    Assert-Smoke ($present -eq 3) 'Shared identity environment must contain all three values or none'
    Assert-Smoke ([string]$values.Repository -ceq 'Osato-Gasu/shared') 'Shared identity environment repository is invalid'
    $versionMatch = [regex]::Match([string]$values.Version, '\A(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z')
    Assert-Smoke $versionMatch.Success 'Shared identity environment version is not released numeric semver'
    try { $major = [int64]$versionMatch.Groups[1].Value } catch { Stop-Smoke 'Shared identity environment version is out of range' }
    Assert-Smoke ($major -ge 2) 'Shared identity environment version is outside Shared 2.x-or-later policy'
    Assert-Smoke ([regex]::IsMatch([string]$values.Commit, '\A[0-9a-fA-F]{40}\z')) 'Shared identity environment commit is not a full SHA-1'
    Assert-Smoke (-not [regex]::IsMatch([string]$values.Commit, '\A0{40}\z')) 'Shared identity environment commit is the null SHA'
    return [pscustomobject]@{
        Repository = [string]$values.Repository
        Version = [string]$values.Version
        Commit = ([string]$values.Commit).ToLowerInvariant()
    }
}

function Assert-RelativeProjectPath([string]$Path, [string]$Name) {
    Assert-Smoke (-not [string]::IsNullOrWhiteSpace($Path)) ($Name + ' is empty')
    Assert-Smoke (-not [IO.Path]::IsPathRooted($Path)) ($Name + ' must be relative')
    Assert-Smoke (-not $Path.Contains('..')) ($Name + ' must not escape the Project root')
    Assert-Smoke (-not $Path.Contains(':')) ($Name + ' contains a drive designator')
    return $Path.Replace('/', [IO.Path]::DirectorySeparatorChar)
}

function Assert-CurrentBootstrap([string]$Agents, [string]$Project, [switch]$LocalEntry) {
    # Verify the routes in the entry steps, not the wording of the heading.
    $routes = @(
        @{ Step = '1'; Target = 'docs/ai/PROJECT.md'; Name = 'Project owner' }
        @{ Step = '1'; Target = 'docs/product/'; Name = 'product owner' }
    )
    if ($LocalEntry) {
        $routes += @(
            @{ Step = '2'; Target = 'docs/ai/PROJECT.md#'; Name = 'existing TASK/Shared route'; Heading = '^\u65E2\u5B58TASK\u3068Shared\u306E\u7D4C\u8DEF$' }
            @{ Step = '4'; Target = 'docs/ai/PROJECT.md#'; Name = 'current Project conditions'; Heading = '^\u65B0\u898F\u958B\u767A\uff08ai-dev-workflow\uff09$' }
        )
        # Reject extra or reordered entry steps, including a second route after step 4.
        $steps = @([regex]::Matches($Agents, '(?m)^[ \t]*(?<marker>[0-9]+[.)])[ \t]+') |
            ForEach-Object { $_.Groups['marker'].Value })
        Assert-Smoke (($steps -join '|') -ceq '1.|2.|3.|4.') 'current entry requires exactly steps 1 through 4 in order'
        foreach ($rule in @(
            @{ Step = '2'; Name = 'recorded TASK route'; Terms = @(
                '\u56fa\u5b9a\u6e08\u307f\u30fb\u7740\u624b\u6e08\u307f\u30fb\u7d4c\u8def\u3092\u8a18\u9332\u6e08\u307f\u306e TASK \u3068\u5408\u610f\u6e08\u307f\u306e\u4f8b\u5916'
                '\u8a18\u9332\u3057\u305f\u7248\u30fb\u62c5\u5f53\u30fb\u8a31\u53ef\u3092\u7167\u5408\u3059\u308b'
                '\u65e7\u30ed\u30fc\u30ab\u30ebCodex\u30fbShared\u306e\u4f5c\u696d\u306f '
                ' \u3067\u518d\u958b\u3057\u3001\u5171\u901a\u898f\u5b9a\u3092\u76f4\u63a5\u9069\u7528\u3059\u308b\u7d4c\u8def\u3092\u65e2\u306b\u8a18\u9332\u3057\u305f\u4f5c\u696d\u3082\u3001\u65e2\u5b9a\u3092\u9078\u3073\u76f4\u3055\u305a\u8a18\u9332\u3057\u305f\u7d4c\u8def\u3067\u518d\u958b\u3059\u308b'
            ) }
            @{ Step = '2'; Name = 'new common workflow route'; Terms = @(
                'Main \u3078\u7d71\u5408\u3055\u308c\u305f\u5f8c\u306b\u9650\u308a'
                '\u305d\u308c\u3089\u306b\u8a72\u5f53\u3057\u306a\u3044\u91cd\u8907\u306e\u306a\u3044\u65b0\u898f\u4f5c\u696d'
                '\u4ed5\u69d8\u672a\u56fa\u5b9a\u30fb\u5b9f\u88c5\u3084\u8a66\u4f5c\u304c\u672a\u7740\u624b\u30fb\u9069\u7528\u7d4c\u8def\u672a\u78ba\u5b9a\u306e DRAFT \u306b '
                '\[Osato-Gasu/ai-dev-workflow\]\(https://github\.com/Osato-Gasu/ai-dev-workflow\) \u3092\u76f4\u63a5\u9069\u7528\u3059\u308b'
                '\u65e2\u5b58\u4f5c\u696d\u304b\u65b0\u898f\u304b\u3092\u78ba\u304b\u3081\u3089\u308c\u306a\u3044\u5834\u5408\u306f\u8aad\u307f\u53d6\u308a\u306b\u9650\u308b\u3002[ \t]*\z'
            ) }
            @{ Step = '3'; Name = 'same-SHA common rules read'; Terms = @(
                '\u30ea\u30e2\u30fc\u30c8 `main` \u306e\u5b8c\u5168 SHA'
                '\u540c\u4e00\u30b3\u30df\u30c3\u30c8\u306e `AGENTS\.md` \u3068 `RULES\.md` \u3092\u8aad\u307f'
                '\u9069\u7528\u7248\u3068\u6700\u65b0\u306e\u8aad\u53d6\u7248\u306f\u533a\u5225'
                '\u6700\u65b0\u306e\u4e21\u6587\u66f8\u3092\u7167\u5408\u3067\u304d\u306a\u3044\u9593\u306f\u8aad\u307f\u53d6\u308a\u306b\u9650\u308a\u3001'
                '\u53e4\u3044\u30ed\u30fc\u30ab\u30eb\u5199\u3057\u3084\u65e7 Shared \u306b\u5207\u308a\u66ff\u3048\u306a\u3044\u3002[ \t]*\z'
            ) }
        )) {
            $line = [regex]::Match($Agents, ('(?m)^' + $rule.Step + '\.[ \t]+[^\r\n]+')).Value
            $pattern = $rule.Terms -join '[^\r\n]*'
            Assert-Smoke ($line -cmatch $pattern) ('current entry omits ' + $rule.Name)
        }
    } else {
        # The no-argument adapter keeps the pre-migration checks.
        $routes += @(
            @{ Step = '2'; Target = 'docs/ai/PROJECT.md#'; Name = 'new local route'; Heading = '\u30ED\u30FC\u30AB\u30EB[ \t]*Codex.*\u65B0\u898F' } # local Codex, new work
            @{ Step = '3'; Target = 'docs/ai/PROJECT.md#'; Name = 'existing TASK/Shared route'; Heading = '\u65E2\u5B58.*TASK.*Shared' } # existing TASK / Shared
        )
    }
    foreach ($route in $routes) {
        $target = [regex]::Escape($route.Target)
        # The two Project section links must point to different, existing headings.
        $fragment = if ($route.Target.EndsWith('#')) { '(?<fragment>[^)]+)' } else { '' }
        if ($LocalEntry -and $fragment) {
            $line = [regex]::Match($Agents, ('(?m)^' + $route.Step + '\.[ \t]+[^\r\n]+')).Value
            Assert-Smoke ([regex]::Matches($line, '\]\(docs/ai/PROJECT\.md#[^)]+\)').Count -eq 1) ('current entry requires one section link for ' + $route.Name)
        }
        $match = [regex]::Match($Agents, ('(?m)^' + $route.Step + '\.[ \t]+[^\r\n]*\]\(' + $target + $fragment + '\)'))
        Assert-Smoke $match.Success ('current entry omits ' + $route.Name)
        if ($fragment) {
            $anchor = $match.Groups['fragment'].Value
            $headings = [regex]::Matches($Project, '(?m)^##[ \t]+([^\r\n]+)')
            $heading = @($headings | Where-Object {
                ($_.Groups[1].Value.ToLowerInvariant() -replace '[^\p{L}\p{N} -]' -replace ' ', '-') -ceq $anchor
            })
            Assert-Smoke ($heading.Count -eq 1 -and $heading[0].Groups[1].Value -match $route.Heading) ('current entry has an invalid section for ' + $route.Name)
        }
    }
    if ($LocalEntry) {
        Assert-Smoke ($Agents -cmatch '(?m)^1\.[ \t]+[^\r\n]*\]\(docs/ai/BACKLOG\.md\)') 'current entry omits BACKLOG'
        # TASK paths are no longer spelled out in step 1. Keep the target TASK
        # lookup there and the TASK file's explicit authority in the entry.
        Assert-Smoke ($Agents -cmatch '(?m)^1\.[ \t]+[^\r\n]*\u5BFE\u8C61 TASK' -and
            $Agents -cmatch '(?m)^\u73FE\u5728\u72B6\u614B\u306E\u6B63\u672C\u306F TASK \u30D5\u30A1\u30A4\u30EB') 'current entry omits TASK ownership'
    } else {
        Assert-Smoke ($Agents -match '(?m)^1\. [^\r\n]*docs/ai/tasks/TASK-NNN\.md') 'current entry omits TASK ownership'
    }

    # The numbered safeguards must live together in the product invariants section.
    # Check invariant names and the key concepts in their explanation, without
    # requiring an exact sentence (regex escapes keep this script ASCII on 5.1).
    $safety = [regex]::Match($Project, '(?ms)^##[ \t]+[^\r\n]*\u88FD\u54C1\u4E0D\u5909\u6761\u4EF6[^\r\n]*\r?\n(?<body>.*?)(?=^##[ \t]|\z)').Groups['body'].Value
    foreach ($rule in @(
        @{ Name = 'Monetary calculation and rounding'; Terms = @('\u91D1\u984D\u8A08\u7B97', '\u7AEF\u6570\u51E6\u7406') } # monetary calculations, rounding
        @{ Name = 'Effective rule periods and sources'; Terms = @('\u9069\u7528\u671F\u9593', '\u51FA\u5178') } # effective periods, sources
        @{ Name = 'Double counting prevention'; Terms = @('\u4E8C\u91CD\u8A08\u4E0A', '\u6B63\u672C') } # double counting, authoritative value
        @{
            Name = 'Data preservation'
            Terms = @(
                '\u79FB\u884C', '\u30A4\u30F3\u30DD\u30FC\u30C8', '\u30A8\u30AF\u30B9\u30DD\u30FC\u30C8', '\u7121\u640D\u5931' # lossless migration/import/export
                '\u691C\u8A3C\u5931\u6557', '\u53D6\u6D88', '\u65E2\u5B58\u30C7\u30FC\u30BF[^\r\n]*\u5909\u3048\u306A\u3044' # failures/cancellation preserve existing data
            )
        }
    )) {
        $description = [regex]::Match($safety, ('(?im)^\d+\. \*\*' + [regex]::Escape($rule.Name) + '\*\*(?<text>[^\r\n]+)')).Groups['text'].Value
        foreach ($term in $rule.Terms) {
            Assert-Smoke ($description -match $term) ('current product invariants omit ' + $rule.Name)
        }
    }
    Assert-Smoke ($safety -match '(?m)^\d+\. [^\r\n]*\bstale\b[^\r\n]*\u5408\u8A08[^\r\n]*\u672A\u5BFE\u5FDC') 'current product invariants omit freshness, totals or unsupported conditions'
    Assert-Smoke ($safety -match '(?m)^\d+\. [^\r\n]*XSS') 'current product invariants omit basic security'
    Assert-Smoke ($safety -match '(?m)^\d+\. [^\r\n]*docs/product/REVIEW_POLICY\.md') 'current product invariants omit the review policy owner'
}

$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$lockPath = Join-Path $root 'docs/ai/SHARED_RULES.lock.yml'
if ($LocalBootstrap) {
    Assert-Smoke ($null -eq (Get-EnvironmentIdentity)) 'local bootstrap cannot be combined with SharedSync environment'
} else {
    # The adapter invokes this script without arguments. No env still means
    # legacy smoke against a released lock, not the local bootstrap mode.
    $lock = Read-Lock $lockPath
    $environmentIdentity = Get-EnvironmentIdentity
    if ($null -ne $environmentIdentity) {
        Assert-Smoke ($environmentIdentity.Repository -ceq $lock.Repository) 'smoke target repository does not match the lock'
        Assert-Smoke ($environmentIdentity.Version -ceq $lock.Version) 'smoke target version does not match the lock'
        Assert-Smoke ($environmentIdentity.Commit -ceq $lock.Commit) 'smoke target commit does not match the lock'
    }
}

$agentsPath = Join-Path $root 'AGENTS.md'
$projectPath = Join-Path $root 'docs/ai/PROJECT.md'
$adapterPath = Join-Path $root 'docs/ai/PROJECT_ADAPTER.psd1'
Assert-Smoke (Test-Path -LiteralPath $agentsPath -PathType Leaf) 'Project AGENTS.md is missing'
Assert-Smoke (Test-Path -LiteralPath $projectPath -PathType Leaf) 'Project.md is missing'
$agents = [IO.File]::ReadAllText($agentsPath)
$project = [IO.File]::ReadAllText($projectPath)
if (-not $LocalBootstrap -and $agents -cmatch '(?m)^# Personal Finance Planner bootstrap\r?$') {
    Assert-Smoke ($agents.Contains('Shared')) 'Project bootstrap is not the Shared 2 bootstrap'
    Assert-Smoke ($project.Contains('monetary calculations') -and $project.Contains('effective rule periods') -and $project.Contains('double counting') -and $project.Contains('data preservation')) 'financial safety owner is incomplete'
} else {
    Assert-CurrentBootstrap $agents $project -LocalEntry:$LocalBootstrap
}

if ($LocalBootstrap) {
    $validator = Join-Path $PSScriptRoot 'validate-ai-governance.ps1'
    $hostExe = (Get-Process -Id $PID).Path
    & $hostExe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $validator -ProjectRoot $root
    Assert-Smoke ($LASTEXITCODE -eq 0) 'canonical governance validation failed'
    Write-Output 'Current local bootstrap smoke passed.'
    return
}

try { $adapter = Import-PowerShellDataFile -LiteralPath $adapterPath } catch { Stop-Smoke ('Project adapter cannot be parsed: ' + $_.Exception.Message) }
$adapterKeys = @($adapter.Keys | ForEach-Object { [string]$_ } | Sort-Object)
Assert-Smoke ((@($adapterKeys) -join '|') -ceq 'CI|Commands|Paths|SchemaVersion|SharedSync') 'Project adapter root fields are not schema 2'
Assert-Smoke ([int]$adapter.SchemaVersion -eq 2) 'Project adapter schema is not 2'

$sync = $adapter.SharedSync
$syncKeys = @($sync.Keys | ForEach-Object { [string]$_ } | Sort-Object)
Assert-Smoke ((@($syncKeys) -join '|') -ceq 'AllowedPaths|ApplyScript|AutoIntegrate|Enabled|LockPath|SharedSyncCiMode|SmokeScripts') 'SharedSync fields are not exact'
Assert-Smoke ($sync.Enabled -is [bool] -and [bool]$sync.Enabled) 'SharedSync is not enabled'
Assert-Smoke ($sync.AutoIntegrate -is [bool] -and [bool]$sync.AutoIntegrate) 'SharedSync automatic integration is not enabled'
Assert-Smoke ([string]$sync.LockPath -ceq 'docs/ai/SHARED_RULES.lock.yml') 'SharedSync lock path is invalid'
Assert-Smoke ([string]$sync.ApplyScript -ceq 'tools/update-shared-reference.ps1') 'SharedSync apply hook is invalid'
Assert-Smoke (@($sync.SmokeScripts).Count -eq 1 -and [string]$sync.SmokeScripts[0] -ceq 'tools/test-shared2-bootstrap-smoke.ps1') 'SharedSync smoke hook is invalid'
Assert-Smoke (@($sync.AllowedPaths).Count -eq 1 -and [string]$sync.AllowedPaths[0] -ceq 'docs/ai/SHARED_RULES.lock.yml') 'SharedSync allowlist is not lock-only'
Assert-Smoke ([string]$sync.SharedSyncCiMode -ceq 'none') 'SharedSync CI mode is not none'

$ci = $adapter.CI
Assert-Smoke ([string]$ci.ReleasedMainGate -ceq 'identity_only') 'Released main gate is not identity_only'
Assert-Smoke (@($ci.NonePathGlobs).Count -eq 1 -and [string]$ci.NonePathGlobs[0] -ceq 'docs/ai/SHARED_RULES.lock.yml') 'CI none path policy is not lock-only'
Assert-Smoke (@($ci.ExtendedPathGlobs) -contains '.github/workflows/**') 'CI governance workflow path is not extended'
Assert-Smoke (@($ci.ExtendedPathGlobs) -contains 'tools/**') 'CI Project tool path is not extended'

Write-Output 'Shared 2 bootstrap smoke passed.'
