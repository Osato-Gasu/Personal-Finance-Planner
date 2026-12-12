[CmdletBinding()]
param(
    [string]$ProjectRoot
)

$ErrorActionPreference = 'Stop'
$root = if ([string]::IsNullOrWhiteSpace($ProjectRoot)) { [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')) } else { [IO.Path]::GetFullPath($ProjectRoot) }
$failures = New-Object 'Collections.Generic.List[string]'

function Fail([string]$Message) { $script:failures.Add($Message) }
function Require-File([string]$Relative) {
    $path = Join-Path $root $Relative
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { Fail "required file is missing: $Relative"; return $null }
    return $path
}
function Read-NoBom([string]$Path, [string]$Relative) {
    try {
        $bytes = [IO.File]::ReadAllBytes($Path)
        if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { Fail "UTF-8 BOM is not permitted: $Relative" }
        $encoding = New-Object Text.UTF8Encoding($false, $true)
        return $encoding.GetString($bytes)
    } catch { Fail "strict UTF-8 read failed: $Relative ($($_.Exception.Message))"; return '' }
}
function Get-YamlScalar([string]$Text, [string]$Key, [string]$Relative, [switch]$Optional) {
    $matches = [regex]::Matches($Text, "(?m)^$([regex]::Escape($Key)):\s*(.*?)\s*$")
    if ($matches.Count -eq 0) { if (-not $Optional) { Fail "lock field is missing: $Key" }; return $null }
    if ($matches.Count -ne 1) { Fail "lock field must occur exactly once: $Key"; return $null }
    $value = $matches[0].Groups[1].Value.Trim()
    if (($value.StartsWith("'") -and $value.EndsWith("'")) -or ($value.StartsWith('"') -and $value.EndsWith('"'))) {
        if ($value.Length -lt 2) { Fail "lock field is malformed: $Key"; return $null }
        $value = $value.Substring(1, $value.Length - 2)
    }
    return $value
}
function Assert-RelativePath([string]$Value, [string]$Field) {
    if ([string]::IsNullOrWhiteSpace($Value) -or [IO.Path]::IsPathRooted($Value) -or $Value.Contains('\') -or $Value.Contains('..') -or $Value.Contains(':')) { Fail "$Field must be a safe repository-relative path" }
}
function Get-Frontmatter([string]$Text, [string]$Relative) {
    $match = [regex]::Match($Text, '\A---\r?\n(?<body>.*?)\r?\n---(?:\r?\n|\z)', [Text.RegularExpressions.RegexOptions]::Singleline)
    if (-not $match.Success) { Fail "TASK frontmatter is missing or malformed: $Relative"; return @{} }
    $result = @{}
    foreach ($line in ($match.Groups['body'].Value -split '\r?\n')) {
        # After splitting LF/CRLF, any remaining CR is bare. Check the whole
        # line before discarding blanks or comments, including in legacy TASKs.
        if ($line -match '[\x00-\x08\x0B-\x1F\x7F-\x9F]') { Fail "TASK frontmatter contains a raw control character: $Relative"; continue }
        if ($line -match '\A[ \t]*\z') { continue }
        if ($line -notmatch '^([A-Za-z_][A-Za-z0-9_-]*):(.*)$') { Fail "TASK frontmatter line is malformed: $Relative"; continue }
        $key = $Matches[1]
        if ($result.ContainsKey($key)) { Fail "TASK frontmatter key is duplicated: $Relative/$key"; continue }
        $result[$key] = $Matches[2]
    }
    return $result
}

# Current TASK.md frontmatter is flat, with a JSON string array for touches_paths.
# Read-NoBom validates literal UTF-8. Check JSON syntax before ConvertFrom-Json
# so both shells reject unpaired surrogate escapes and trailing commas.
$jsonBmpEscape = 'u(?![dD][89a-fA-F])[0-9a-fA-F]{4}'
$jsonSurrogatePair = 'u[dD][89a-bA-B][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}'
$jsonPathString = '"(?:[^"\\\x00-\x1F]|\\(?:["\\/bfnrt]|' + $jsonBmpEscape + '|' + $jsonSurrogatePair + '))*"'
$touchesPathsPattern = "\A(?<array>\[[ \t]*(?:$jsonPathString(?:[ \t]*,[ \t]*$jsonPathString)*[ \t]*)?\])(?:[ \t]+#.*)?\z"

$currentTaskValues = @{
    schema = @('1')
    kind = @('chore','fix','feature','spec','risk')
    status = @('DRAFT','READY','ACTIVE','REVIEW','MERGED','DONE','BLOCKED','CANCELLED')
    mode = @('direct','standard','strict')
    risk = @('low','normal','high','critical')
    verification = @('NOT_RUN','PASS','FAIL','INCONCLUSIVE','SELF_ONLY','NOT_REQUIRED','PASS_WITH_KNOWN_HARNESS_ISSUE')
    runtime = @('NOT_RUN','NOT_REQUIRED','PENDING','PENDING_USER_TRIAL_LATER','PASS','FAIL')
    ci = @('NOT_NEEDED','NOT_REQUESTED','PASS','FAIL','PENDING_REMOTE_CI')
}
$currentTaskKeys = @($currentTaskValues.Keys) + @('id','title','owner','branch','touches_paths','next_action','shared')
# Titles and branch names also occur in historical TASK metadata.
$currentOnlyKeys = @($currentTaskKeys | Where-Object { $_ -notin @('title','status','risk','branch','next_action') })
# YAML separates a key, its value and a trailing comment only with ASCII space
# and tab. Any other character, including Unicode white space, is part of the value.
$yamlBlank = [char[]]@([char]0x20, [char]0x09)

# Preserve recorded outcomes even when a historical TASK uses the full schema.
# Every status/result field is pinned, so a format switch cannot add or change
# an outcome. A short record is checked for the keys it carries; a full-schema
# rewrite must carry all four with these values. Values that a short record
# leaves out are taken from that record's body:
#   TASK-062  front matter as recorded (known harness issue; user trial remains).
#   TASK-071/073/074  all four outcomes as recorded in front matter.
#   TASK-075  CI not run (run only on request); laptop post-merge check passed,
#             development PC unconfirmed -> runtime PENDING.
#   TASK-077..079  same-SHA tests and independent review passed; CI not started;
#             development/pushed builds on both PCs and normal-profile operation
#             not performed -> runtime PENDING.
#   TASK-080  Windows guest portable test exit 0 and review passed -> verification
#             PASS. The user excluded the badge check, and both-device runtime
#             confirmation is unrecorded -> runtime PENDING. CI not started.
#   TASK-081  tests and review passed; both PCs' normal Main entry still
#             unconfirmed -> runtime PENDING; CI not started.
# Changing any of these requires an explicit, reviewed edit of this table.
$historicalTaskResults = @{
    'TASK-062' = @{ status = 'DONE'; verification = 'PASS_WITH_KNOWN_HARNESS_ISSUE'; runtime = 'PENDING_USER_TRIAL_LATER'; ci = 'NOT_REQUESTED' }
    'TASK-071' = @{ status = 'DONE'; verification = 'PASS'; runtime = 'PASS'; ci = 'NOT_REQUESTED' }
    'TASK-073' = @{ status = 'MERGED'; verification = 'PASS'; runtime = 'PASS'; ci = 'NOT_REQUESTED' }
    'TASK-074' = @{ status = 'MERGED'; verification = 'PASS'; runtime = 'PASS'; ci = 'NOT_REQUESTED' }
    'TASK-075' = @{ status = 'MERGED'; verification = 'INCONCLUSIVE'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
    'TASK-076' = @{ status = 'DONE'; verification = 'PASS'; runtime = 'PASS'; ci = 'NOT_REQUESTED' }
    'TASK-077' = @{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
    'TASK-078' = @{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
    'TASK-079' = @{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
    'TASK-080' = @{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
    'TASK-081' = @{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
}

# These seven records predate the full schema. Limit the compatibility profile
# to their identities; new records must use the full current contract.
$shortHistoricalProfiles = @{
    'TASK-075' = @('id','title','status','branch','base','device','verification','independent_review','browser_check','next_action')
    'TASK-076' = @('id','title','status','branch','base','device','verification','runtime','ci','next_action')
    'TASK-077' = @('id','title','status','branch','base','next_action')
    'TASK-078' = @('id','title','status','branch','base','next_action')
    'TASK-079' = @('id','title','status','branch','base','next_action')
    'TASK-080' = @('id','title','status','branch','base','verification','ci','next_action')
    'TASK-081' = @('id','title','status','branch','base','ci')
}

# TASK-020 is the only record in the legacy task_id format. It must stay in that
# format, so its recorded results stay under the legacy checks; a rewrite into
# another format is rejected rather than validated under different rules.
$legacyTaskResults = @{
    'TASK-020' = @{ status = 'COMPLETED'; static_verification_state = 'PASS'; runtime_verification_state = 'PASS'; formal_ci_state = 'PASS'; verify_state = 'PASS'; release_main_ci_state = 'PASS'; local_completion_preflight_state = 'PASS' }
}
# Keys of the current and short formats that a legacy record never carries. The
# names shared with legacy metadata (title, status, risk, branch, next_action)
# are excluded, as in $currentOnlyKeys.
$legacyForbiddenKeys = @(@($currentOnlyKeys) + @($shortHistoricalProfiles.Values | ForEach-Object { $_ }) |
    Where-Object { $_ -cnotin @('title','status','risk','branch','next_action') } | Sort-Object -Unique)

# Decode a YAML double-quoted body. Returns $null for an unknown escape, a code
# point above U+10FFFF, or a surrogate code point (YAML escapes name code points,
# so a surrogate is never valid, even as half of a pair).
function ConvertFrom-YamlDoubleQuoted([string]$Body) {
    $builder = New-Object Text.StringBuilder
    $i = 0
    while ($i -lt $Body.Length) {
        $ch = [string]$Body[$i]
        if ($ch -cne '\') { [void]$builder.Append($ch); $i++; continue }
        if ($i + 1 -ge $Body.Length) { return $null }
        $escape = [string]$Body[$i + 1]
        $width = switch -CaseSensitive ($escape) { 'x' { 2 } 'u' { 4 } 'U' { 8 } default { 0 } }
        if ($width -eq 0) {
            $code = switch -CaseSensitive ($escape) {
                '0' { 0x00 } 'a' { 0x07 } 'b' { 0x08 } 't' { 0x09 } "`t" { 0x09 } 'n' { 0x0A } 'v' { 0x0B }
                'f' { 0x0C } 'r' { 0x0D } 'e' { 0x1B } ' ' { 0x20 } '"' { 0x22 } '/' { 0x2F } '\' { 0x5C }
                'N' { 0x85 } '_' { 0xA0 } 'L' { 0x2028 } 'P' { 0x2029 } default { -1 }
            }
            if ($code -lt 0) { return $null }
            [void]$builder.Append([char]$code)
            $i += 2
            continue
        }
        if ($i + 2 + $width -gt $Body.Length) { return $null }
        $hex = $Body.Substring($i + 2, $width)
        if ($hex -cnotmatch '\A[0-9a-fA-F]+\z') { return $null }
        $code = [Convert]::ToInt64($hex, 16)
        if ($code -gt 0x10FFFF -or ($code -ge 0xD800 -and $code -le 0xDFFF)) { return $null }
        [void]$builder.Append([char]::ConvertFromUtf32([int]$code))
        $i += 2 + $width
    }
    return $builder.ToString()
}

# Returns the decoded scalar, or $null when the value is not a valid scalar.
# An empty value stays '' so the existing empty owner/shared/next_action remain valid.
function Get-CurrentTaskScalar([string]$Value) {
    if ($Value.StartsWith('"') -or $Value.StartsWith("'")) {
        if ($Value -cmatch '\A(?:"(?<value>(?:[^"\\]|\\(?:[0abtnvfre \t"\\/N_LP]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}))*)"|''(?<value>(?:[^'']|'''')*)'')(?:[ \t]+#.*)?\z') {
            $body = $Matches['value']
            if ($Value.StartsWith("'")) { return $body.Replace("''", "'") }
            return (ConvertFrom-YamlDoubleQuoted $body)
        }
        return $null
    }
    $plain = $Value -replace '\A#.*$|[ \t]+#.*$'
    if ($plain -match '\A(?:[-?:](?:[ \t]|\z)|[\[\]{},|>&*!%@`])|:(?:[ \t]|\z)') { return $null }
    return $plain
}

# String equality used by Array.IndexOf is ordinal and case-sensitive.
function Test-OrdinalMember([string]$Value, [string[]]$Allowed) {
    return [Array]::IndexOf($Allowed, $Value) -ge 0
}

function Assert-HistoricalTaskResults([hashtable]$Front, [string]$FileId, [string]$Relative, [switch]$ShortForm) {
    $expected = $historicalTaskResults[$FileId]
    foreach ($key in $expected.Keys) {
        if (-not $Front.ContainsKey($key)) { continue }
        $value = Get-CurrentTaskScalar $Front[$key]
        if ($ShortForm -and [string]::Equals($FileId, 'TASK-075', [StringComparison]::Ordinal) -and $key -eq 'verification') {
            # The short record includes the reason with the outcome.
            $sha = [Security.Cryptography.SHA256]::Create()
            try { $digest = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes([string]$value)))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
            if ($digest -cne '1da776b7b8f547f4310558a7b60020bc4ce8593c7f8f5cb29af68c3e38561c49') { Fail "historical TASK verification is invalid: $Relative" }
        } elseif (-not [string]::Equals($value, $expected[$key], [StringComparison]::Ordinal)) {
            Fail "historical TASK $key is invalid: $Relative"
        }
    }
}

function Assert-CurrentTask([hashtable]$Front, [string]$FileId, [string]$Relative) {
    $oldFull = Test-OrdinalMember $FileId @('TASK-071','TASK-073','TASK-074')
    $hasHistoricalBaseAndDevice = [string]::Equals($FileId, 'TASK-074', [StringComparison]::Ordinal)
    $allowedKeys = @($currentTaskKeys)
    if ($hasHistoricalBaseAndDevice) { $allowedKeys += @('base','device') }
    foreach ($key in $currentTaskKeys) {
        if (-not $Front.ContainsKey($key) -and -not ($oldFull -and $key -in @('owner','shared'))) { Fail "current TASK field is missing: $Relative/$key" }
    }
    foreach ($key in @($Front.Keys)) {
        if ($key -cnotin $allowedKeys) { Fail "current TASK field is not recognized (unknown or mixed format): $Relative/$key" }
        if ($Front[$key] -notmatch '\A(?:[ \t]|\z)') { Fail "current TASK frontmatter line is malformed: $Relative/$key" }
        $Front[$key] = $Front[$key].Trim($yamlBlank)
    }
    foreach ($key in $currentTaskValues.Keys) {
        if (-not $Front.ContainsKey($key)) { continue }
        $value = if ($key -eq 'schema') { $Front[$key] -replace '[ \t]+#.*$' } else { Get-CurrentTaskScalar $Front[$key] }
        if (-not (Test-OrdinalMember $value $currentTaskValues[$key])) { Fail "current TASK $key is invalid: $Relative" }
    }
    foreach ($key in @('owner','branch','next_action','shared')) {
        if ($Front.ContainsKey($key) -and $null -eq (Get-CurrentTaskScalar $Front[$key])) { Fail "current TASK $key must be a scalar: $Relative" }
    }
    if ($Front.ContainsKey('id')) {
        $id = Get-CurrentTaskScalar $Front.id
        if ($id -cnotmatch '\ATASK-[0-9]{3,6}\z') { Fail "current TASK id is invalid: $Relative" }
        if (-not [string]::Equals($id, $FileId, [StringComparison]::Ordinal)) { Fail "TASK filename and id do not match: $Relative" }
    }
    if ($Front.ContainsKey('title') -and ([string]::IsNullOrWhiteSpace((Get-CurrentTaskScalar $Front.title)) -or
        $Front.title -match '\A(?:null|~)(?:[ \t]+#.*)?\z')) {
        Fail "current TASK title must be a non-empty scalar: $Relative"
    }
    if (Test-OrdinalMember $FileId $historicalTaskResults.Keys) { Assert-HistoricalTaskResults $Front $FileId $Relative }
    if ($hasHistoricalBaseAndDevice) {
        # device is compared as a YAML scalar's decoded text, so the quoted
        # strings "true"/"false" are accepted as the same values as the booleans
        # (unchanged TASK-074 compatibility); any other text is rejected.
        foreach ($key in @('base','device')) { if (-not $Front.ContainsKey($key)) { Fail "current TASK field is missing: $Relative/$key" } }
        if ($Front.ContainsKey('base') -and (Get-CurrentTaskScalar $Front.base) -cnotmatch '\A(?!0{40}\z)[0-9a-f]{40}\z') { Fail "current TASK base is invalid: $Relative" }
        if ($Front.ContainsKey('device') -and -not (Test-OrdinalMember (Get-CurrentTaskScalar $Front.device) @('true','false'))) { Fail "current TASK device is invalid: $Relative" }
    }
    if ($Front.ContainsKey('touches_paths')) {
        try {
            if ($Front.touches_paths -cnotmatch $touchesPathsPattern) { throw 'expected a JSON string array with valid Unicode' }
            $json = $Matches['array']
            # Windows PowerShell 5.1 returns the array intact by default.
            $paths = if ($PSEdition -eq 'Core') {
                ,(ConvertFrom-Json -InputObject $json -NoEnumerate)
            } else {
                ,(ConvertFrom-Json -InputObject $json)
            }
            foreach ($path in $paths) {
                if ($path -isnot [string] -or [string]::IsNullOrWhiteSpace($path) -or $path.IndexOf([char]0) -ge 0) { throw 'expected non-empty strings without NUL' }
            }
        } catch { Fail "current TASK touches_paths must be an array of non-empty strings: $Relative" }
    }
}

function Assert-ShortHistoricalTask([hashtable]$Front, [string]$FileId, [string]$Relative) {
    $allowed = @($shortHistoricalProfiles[$FileId])
    foreach ($key in $allowed) {
        if (-not $Front.ContainsKey($key)) { Fail "historical TASK field is missing: $Relative/$key" }
    }
    foreach ($key in @($Front.Keys)) {
        if ($key -cnotin $allowed) { Fail "historical TASK field is not recognized (unknown or mixed format): $Relative/$key" }
        if ($Front[$key] -notmatch '\A(?:[ \t]|\z)') { Fail "historical TASK frontmatter line is malformed: $Relative/$key" }
        $Front[$key] = $Front[$key].Trim($yamlBlank)
    }
    if ($Front.ContainsKey('id') -and -not [string]::Equals((Get-CurrentTaskScalar $Front.id), $FileId, [StringComparison]::Ordinal)) { Fail "TASK filename and id do not match: $Relative" }
    if ($Front.ContainsKey('title') -and ([string]::IsNullOrWhiteSpace((Get-CurrentTaskScalar $Front.title)) -or $Front.title -match '\A(?:null|~)(?:[ \t]+#.*)?\z')) { Fail "historical TASK title is invalid: $Relative" }
    if ($Front.ContainsKey('branch') -and -not [string]::Equals((Get-CurrentTaskScalar $Front.branch), "work/$FileId", [StringComparison]::Ordinal)) { Fail "historical TASK branch is invalid: $Relative" }
    Assert-HistoricalTaskResults $Front $FileId $Relative -ShortForm
    if ($Front.ContainsKey('base') -and (Get-CurrentTaskScalar $Front.base) -cnotmatch '\A(?!0{40}\z)[0-9a-f]{40}\z') { Fail "historical TASK base is invalid: $Relative" }
    if ($Front.ContainsKey('device') -and -not [string]::Equals((Get-CurrentTaskScalar $Front.device), 'true', [StringComparison]::Ordinal)) { Fail "historical TASK device is invalid: $Relative" }
    if ($Front.ContainsKey('next_action') -and $null -eq (Get-CurrentTaskScalar $Front.next_action)) { Fail "historical TASK next_action must be a scalar: $Relative" }
    if ($Front.ContainsKey('independent_review') -and -not [string]::Equals((Get-CurrentTaskScalar $Front.independent_review), 'NOT_REQUIRED', [StringComparison]::Ordinal)) { Fail "historical TASK independent_review is invalid: $Relative" }
    if ($Front.ContainsKey('browser_check') -and -not [string]::Equals((Get-CurrentTaskScalar $Front.browser_check), 'PASS', [StringComparison]::Ordinal)) { Fail "historical TASK browser_check is invalid: $Relative" }
}

if (-not (Test-Path -LiteralPath $root -PathType Container)) { throw "ProjectRoot is not a directory: $ProjectRoot" }
$lockPath = Require-File 'docs/ai/SHARED_RULES.lock.yml'
$adapterPath = Require-File 'docs/ai/PROJECT_ADAPTER.psd1'

if ($null -ne $lockPath) {
    $lock = Read-NoBom $lockPath 'docs/ai/SHARED_RULES.lock.yml'
    $schema = Get-YamlScalar $lock 'schema_version' 'docs/ai/SHARED_RULES.lock.yml'
    if ($schema -ne '2') { Fail "lock schema_version must be 2 (actual '$schema')" }
    $repository = Get-YamlScalar $lock 'source_repository' 'docs/ai/SHARED_RULES.lock.yml'
    if ($repository -cne 'Osato-Gasu/shared') { Fail "lock source_repository is invalid: $repository" }
    $version = Get-YamlScalar $lock 'source_version' 'docs/ai/SHARED_RULES.lock.yml'
    if ([string]::IsNullOrWhiteSpace($version) -or $version -match '^<.*>$' -or $version -notmatch '^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$') { Fail "lock source_version is invalid: $version" }
    $commit = Get-YamlScalar $lock 'source_commit' 'docs/ai/SHARED_RULES.lock.yml'
    if ($commit -notmatch '^[0-9a-fA-F]{40}$' -or $commit -match '^0+$') { Fail 'lock source_commit must be a non-zero full SHA' }
    $tree = Get-YamlScalar $lock 'source_tree' 'docs/ai/SHARED_RULES.lock.yml' -Optional
    if ($null -ne $tree -and $tree -notmatch '^[0-9a-fA-F]{40}$') { Fail 'lock source_tree must be a full SHA when present' }
    $manifest = Get-YamlScalar $lock 'manifest_sha256' 'docs/ai/SHARED_RULES.lock.yml' -Optional
    if ($null -ne $manifest -and $manifest -notmatch '^[0-9A-Fa-f]{64}$') { Fail 'lock manifest_sha256 must be 64 hex characters when present' }
}

$adapter = $null
if ($null -ne $adapterPath) {
    try { $adapter = Import-PowerShellDataFile -LiteralPath $adapterPath }
    catch { Fail "PROJECT_ADAPTER.psd1 cannot be imported: $($_.Exception.Message)" }
}
if ($null -ne $adapter) {
    if ([int]$adapter.SchemaVersion -ne 2) { Fail 'PROJECT_ADAPTER SchemaVersion must be 2' }
    foreach ($section in @('Paths','Commands','CI','SharedSync')) { if (-not $adapter.ContainsKey($section)) { Fail "PROJECT_ADAPTER section is missing: $section" } }
    $sync = $adapter.SharedSync
    if ($null -ne $sync) {
        if ($sync.Enabled -ne $true) { Fail 'SharedSync.Enabled must be true' }
        if ([string]$sync.LockPath -cne 'docs/ai/SHARED_RULES.lock.yml') { Fail 'SharedSync.LockPath must be the exact lock path' }
        Assert-RelativePath ([string]$sync.ApplyScript) 'SharedSync.ApplyScript'
        if (@($sync.SmokeScripts).Count -lt 1) { Fail 'SharedSync.SmokeScripts must contain at least one script' }
        foreach ($script in @($sync.SmokeScripts)) { Assert-RelativePath ([string]$script) 'SharedSync.SmokeScripts entry' }
        if (@($sync.AllowedPaths).Count -ne 1 -or [string]$sync.AllowedPaths[0] -cne 'docs/ai/SHARED_RULES.lock.yml') { Fail 'SharedSync.AllowedPaths must contain only the exact lock path' }
        if ($sync.AutoIntegrate -ne $true) { Fail 'SharedSync.AutoIntegrate must be true' }
        if ([string]$sync.SharedSyncCiMode -cne 'none') { Fail 'SharedSync.SharedSyncCiMode must be none' }
    }
    $ci = $adapter.CI
    if ($null -ne $ci) {
        if ([string]$ci.FormalTrigger -cne 'workflow_dispatch') { Fail 'CI.FormalTrigger must be workflow_dispatch' }
        if ([string]$ci.CandidateShaInput -cne 'candidate_sha') { Fail 'CI.CandidateShaInput must be candidate_sha' }
        if ([string]$ci.DevelopmentBranchPrefix -cne 'no-ci/') { Fail 'CI.DevelopmentBranchPrefix must be no-ci/' }
        if ([string]$ci.ReleasedMainGate -cne 'identity_only') { Fail 'CI.ReleasedMainGate must be identity_only' }
        $nonePaths = @($ci.NonePathGlobs)
        if ($nonePaths -notcontains 'docs/ai/SHARED_RULES.lock.yml') { Fail 'CI.NonePathGlobs must include the lock-only future sync path' }
        foreach ($path in $nonePaths) { if ([string]$path -ne 'docs/ai/SHARED_RULES.lock.yml') { Fail "CI.NonePathGlobs contains an out-of-scope path: $path" } }
    }
}

$tasksDir = Join-Path $root 'docs/ai/tasks'
$active = 0
if (Test-Path -LiteralPath $tasksDir -PathType Container) {
    foreach ($file in @(Get-ChildItem -LiteralPath $tasksDir -Filter 'TASK-*.md' -File | Sort-Object Name)) {
        $relative = ('docs/ai/tasks/' + $file.Name).Replace('\','/')
        $text = Read-NoBom $file.FullName $relative
        $front = Get-Frontmatter $text $relative
        $currentKeysPresent = @($currentOnlyKeys | Where-Object { $front.ContainsKey($_) })
        $isLegacyId = Test-OrdinalMember $file.BaseName $legacyTaskResults.Keys
        if ($front.ContainsKey('task_id')) {
            $mixedKeys = @($legacyForbiddenKeys | Where-Object { $front.ContainsKey($_) })
            if ($mixedKeys.Count -gt 0) { Fail "TASK frontmatter mixes current and legacy formats: $relative ($($mixedKeys -join ', '))"; continue }
            if (-not $isLegacyId) { Fail "legacy TASK format is not allowed for this ID: $relative"; continue }
        } elseif ($isLegacyId) {
            Fail "legacy TASK format is required for this ID: $relative"
            continue
        } elseif (-not $front.ContainsKey('schema') -and (Test-OrdinalMember $file.BaseName $shortHistoricalProfiles.Keys)) {
            Assert-ShortHistoricalTask $front $file.BaseName $relative
            continue
        } elseif ($currentKeysPresent.Count -gt 0) {
            Assert-CurrentTask $front $file.BaseName $relative
            if ([string]::Equals((Get-CurrentTaskScalar $front.status), 'ACTIVE', [StringComparison]::Ordinal)) { $active++ }
            continue
        } else {
            Fail "TASK frontmatter format is unrecognized: $relative"
            continue
        }
        foreach ($key in @($front.Keys)) {
            if ($front[$key] -notmatch '\A(?:[ \t]|\z)') { Fail "legacy TASK frontmatter line is malformed: $relative/$key" }
            $front[$key] = Get-CurrentTaskScalar ($front[$key].Trim($yamlBlank))
            if ($null -eq $front[$key]) { Fail "legacy TASK field must be a scalar: $relative/$key" }
        }
        # Require every recorded outcome. Keep checking the tracking axes and
        # pending CI evidence independently, even on an outcome mismatch.
        $expected = $legacyTaskResults[$file.BaseName]
        foreach ($key in $expected.Keys) {
            if (-not (Test-OrdinalMember $key @($front.Keys)) -or -not [string]::Equals($front[$key], $expected[$key], [StringComparison]::Ordinal)) {
                Fail "legacy TASK $key is missing or differs from the recorded result: $relative"
            }
        }
        if (-not $front.ContainsKey('task_id') -or [string]$front.task_id -cnotmatch '\ATASK-[0-9]+\z') { Fail "canonical TASK id is invalid: $relative" }
        if ($front.ContainsKey('task_id') -and -not [string]::Equals($front.task_id, $file.BaseName, [StringComparison]::Ordinal)) { Fail "TASK filename and task_id do not match: $relative" }
        $taskNumber = [int]$file.BaseName.Substring(5)
        $status = [string]$front.status
        if (-not (Test-OrdinalMember $status @('PLANNED','ACTIVE','PENDING_REMOTE_CI','BLOCKED','COMPLETED','CANCELLED','SUPERSEDED'))) { Fail "TASK status is invalid: $relative ($status)" }
        if ($status -eq 'ACTIVE') { $active++ }
        if (-not (Test-OrdinalMember $front.phase @('Discovery','Requirements','Design','IndependentReview','SpecGate','Implementation','BuildVerifyFix','RCFreeze','Acceptance','GoNoGo','Release','Completion'))) { Fail "TASK phase is invalid: $relative" }
        $axisKeys = @('definition_state','implementation_state','static_verification_state','runtime_verification_state','hold_state')
        $axisPresent = @($axisKeys | Where-Object { $front.ContainsKey($_) })
        if ($axisPresent.Count -gt 0 -or $taskNumber -ge 20) {
            if ($axisPresent.Count -ne $axisKeys.Count) { Fail "canonical TASK tracking axes are incomplete: $relative" }
            if (-not (Test-OrdinalMember $front.definition_state @('CONSIDERING','DESIGNED'))) { Fail "definition_state is invalid: $relative" }
            if (-not (Test-OrdinalMember $front.implementation_state @('NOT_IMPLEMENTED','IMPLEMENTING','IMPLEMENTED'))) { Fail "implementation_state is invalid: $relative" }
            if (-not (Test-OrdinalMember $front.static_verification_state @('NOT_RUN','PASS','FAIL','NOT_REQUIRED'))) { Fail "static_verification_state is invalid: $relative" }
            if (-not (Test-OrdinalMember $front.runtime_verification_state @('NOT_REQUIRED','PENDING','PASS','FAIL'))) { Fail "runtime_verification_state is invalid: $relative" }
            if (-not (Test-OrdinalMember $front.hold_state @('NONE','HOLD'))) { Fail "hold_state is invalid: $relative" }
            if ([string]$front.hold_state -eq 'HOLD' -and (-not $front.ContainsKey('hold_reason') -or [string]::IsNullOrWhiteSpace([string]$front.hold_reason) -or [string]$front.hold_reason -eq 'null')) { Fail "HOLD TASK requires hold_reason: $relative" }
        }
        if ($front.ContainsKey('formal_ci_state') -and -not (Test-OrdinalMember $front.formal_ci_state @('NOT_REQUIRED','NOT_RUN','RUNNING','PENDING_REMOTE_CI','PASS','FAIL'))) { Fail "formal_ci_state is invalid: $relative" }
        if ($taskNumber -ge 20) {
            if (-not $front.ContainsKey('next_actor') -or -not (Test-OrdinalMember $front.next_actor @('GPT_ORCHESTRATOR','INDEPENDENT_REVIEW','CODEX_MAIN','USER','NONE'))) { Fail "maintained TASK next_actor is invalid or missing: $relative" }
            if (-not $front.ContainsKey('handoff_ref') -or [string]::IsNullOrWhiteSpace([string]$front.handoff_ref) -or [string]$front.handoff_ref -eq 'null') { Fail "maintained TASK handoff_ref is missing: $relative" }
            elseif ([string]$front.handoff_ref -ne 'none') {
                Assert-RelativePath ([string]$front.handoff_ref) 'TASK handoff_ref'
                if (-not (Test-Path -LiteralPath (Join-Path $root ([string]$front.handoff_ref)) -PathType Leaf)) { Fail "TASK handoff_ref file is missing: $relative" }
            }
        }
        if ($status -eq 'PENDING_REMOTE_CI' -or [string]$front.formal_ci_state -eq 'PENDING_REMOTE_CI') {
            if (-not $front.ContainsKey('formal_ci_subject_sha') -or [string]$front.formal_ci_subject_sha -notmatch '\A[0-9a-fA-F]{40}\z' -or [string]$front.formal_ci_subject_sha -match '\A0+\z') { Fail "PENDING_REMOTE_CI TASK requires a non-zero full formal_ci_subject_sha: $relative" }
            foreach ($field in @('frozen_remote_ref','formal_ci_workflow','ci_mode')) { if (-not $front.ContainsKey($field) -or [string]::IsNullOrWhiteSpace([string]$front[$field]) -or [string]$front[$field] -eq 'null') { Fail "PENDING_REMOTE_CI TASK requires $field`: $relative" } }
        }
    }
}
if ($active -gt 1) { Fail "at most one ACTIVE canonical TASK is allowed (actual $active)" }

if ($failures.Count -gt 0) { foreach ($failure in $failures) { [Console]::Error.WriteLine("governance error: $failure") }; exit 1 }
$overlay = Join-Path $root 'tools/validate-project-overlay.ps1'
if (-not (Test-Path -LiteralPath $overlay -PathType Leaf)) { Write-Error 'Project overlay validator is missing'; exit 1 }
& $overlay -ProjectRoot $root
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Output "AI governance validation passed (Shared lock schema 2; active_tasks=$active)."
