[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$utf8 = New-Object Text.UTF8Encoding($false)
$shell = Join-Path $PSHOME $(if ($PSEdition -eq 'Core') { 'pwsh.exe' } else { 'powershell.exe' })
$checks = 0
function Assert-True([bool]$Condition, [string]$Message) { if (-not $Condition) { throw "FAIL: $Message" }; $script:checks++ }
function Assert-Failure([object]$Result, [string]$Diagnostic, [string]$Message) {
    Assert-True $Result.Failed $Message
    $output = $Result.Output | Out-String
    Assert-True $output.Contains($Diagnostic) "$Message (diagnostic)"
}
function Invoke-Failure([string]$ScriptPath, [string]$ProjectRoot) {
    $stdoutPath = Join-Path $ProjectRoot '.__governance-contract.stdout.txt'
    $stderrPath = Join-Path $ProjectRoot '.__governance-contract.stderr.txt'
    try {
        $process = Start-Process -FilePath $shell -ArgumentList @('-NoProfile','-File',"`"$ScriptPath`"",'-ProjectRoot',"`"$ProjectRoot`"") -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath -Wait -PassThru -WindowStyle Hidden
        $output = (Get-Content -Raw -LiteralPath $stdoutPath -ErrorAction SilentlyContinue) + (Get-Content -Raw -LiteralPath $stderrPath -ErrorAction SilentlyContinue)
        [pscustomobject]@{ Failed = ($process.ExitCode -ne 0); Output = $output }
    } catch {
        [pscustomobject]@{ Failed = $true; Output = ($_ | Out-String) }
    } finally {
        Remove-Item -LiteralPath $stdoutPath,$stderrPath -Force -ErrorAction SilentlyContinue
    }
}
function Write-Utf8([string]$Path, [string]$Text) { [IO.File]::WriteAllText($Path, $Text, $utf8) }

$governance = Join-Path $root 'tools/validate-ai-governance.ps1'
Assert-True (Test-Path -LiteralPath $governance -PathType Leaf) 'governance entrypoint exists'
$governanceText = [IO.File]::ReadAllText($governance, $utf8)
Assert-True ($governanceText.Contains("if (`$status -eq 'ACTIVE') { `$active++ }")) 'pending CI debt does not prevent an unrelated ACTIVE TASK'

$workflowPath = Join-Path $root '.github/workflows/ci.yml'
$workflow = [IO.File]::ReadAllText($workflowPath, $utf8)
# The canonical governance validator owns the Shared lock format.
& $shell -NoProfile -NonInteractive -File $governance -ProjectRoot $root
Assert-True ($LASTEXITCODE -eq 0) 'supported future Shared lock shape is present (canonical governance validation)'
foreach ($fragment in @('workflow_dispatch:', 'candidate_sha:', 'head_sha', 'actions/setup-node@v5', 'tools/test-governance-contract.ps1')) {
    Assert-True $workflow.Contains($fragment) "CI contains $fragment"
}
$guardIndex = $workflow.IndexOf('Exact candidate SHA guard', [StringComparison]::Ordinal)
$setupIndex = $workflow.IndexOf('actions/setup-node@v5', [StringComparison]::Ordinal)
Assert-True ($guardIndex -ge 0 -and $guardIndex -lt $setupIndex) 'exact candidate guard precedes Node setup/tests'
Assert-True ($workflow -match '(?s)workflow_dispatch:.*candidate_sha.*required:\s*true') 'candidate_sha is required for workflow dispatch'
$withoutHeadGuard = $workflow.Replace('$head_sha', '$removed_head')
Assert-True (-not ($withoutHeadGuard -match 'head_sha')) 'candidate guard negative mutation is detectable'

$fixture = [IO.Path]::GetFullPath((Join-Path ([IO.Path]::GetTempPath()) ('pfp-governance-negative-' + [guid]::NewGuid().ToString('N'))))
try {
    [IO.Directory]::CreateDirectory((Join-Path $fixture 'docs/ai')) | Out-Null
    [IO.Directory]::CreateDirectory((Join-Path $fixture 'tools')) | Out-Null
    Copy-Item -LiteralPath $governance -Destination (Join-Path $fixture 'tools/validate-ai-governance.ps1')
    Copy-Item -LiteralPath (Join-Path $root 'tools/validate-project-overlay.ps1') -Destination (Join-Path $fixture 'tools/validate-project-overlay.ps1')
    Write-Utf8 (Join-Path $fixture 'docs/ai/SHARED_RULES.lock.yml') "schema_version: 1`nsource_repository: Osato-Gasu/shared`nsource_version: 9.9.9`nsource_commit: 1234567890abcdef1234567890abcdef12345678`n"
    Write-Utf8 (Join-Path $fixture 'docs/ai/PROJECT_ADAPTER.psd1') '@{ SchemaVersion = 2 }'
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'lock schema_version must be 2' 'schema-1 lock is rejected'
    Write-Utf8 (Join-Path $fixture 'docs/ai/SHARED_RULES.lock.yml') "schema_version: 2`nsource_repository: wrong/repository`nsource_version: 9.9.9`nsource_commit: 1234567890abcdef1234567890abcdef12345678`n"
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'lock source_repository is invalid' 'wrong repository is rejected'
    Write-Utf8 (Join-Path $fixture 'docs/ai/SHARED_RULES.lock.yml') "schema_version: 2`nsource_repository: Osato-Gasu/shared`nsource_version: 9.9.9`nsource_commit: 0000000000000000000000000000000000000000`n"
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'lock source_commit must be a non-zero full SHA' 'zero lock SHA is rejected'
    Write-Utf8 (Join-Path $fixture 'docs/ai/SHARED_RULES.lock.yml') "schema_version: 2`nsource_repository: Osato-Gasu/shared`nsource_version: 9.9.9`nsource_commit: 1234567890abcdef1234567890abcdef12345678`n"
    Write-Utf8 (Join-Path $fixture 'docs/ai/PROJECT_ADAPTER.psd1') @'
@{
  SchemaVersion = 2
  Paths = @{}
  Commands = @{}
  CI = @{ FormalTrigger = 'workflow_dispatch'; CandidateShaInput = 'candidate_sha'; DevelopmentBranchPrefix = 'no-ci/'; ReleasedMainGate = 'identity_only'; NonePathGlobs = @('docs/ai/SHARED_RULES.lock.yml'); ExtendedPathGlobs = @() }
  SharedSync = @{ Enabled = $true; LockPath = 'docs/ai/SHARED_RULES.lock.yml'; ApplyScript = 'tools/update-shared-reference.ps1'; SmokeScripts = @('tools/test-shared2-bootstrap-smoke.ps1'); AllowedPaths = @('docs/ai/SHARED_RULES.lock.yml'); AutoIntegrate = $true; SharedSyncCiMode = 'none' }
}
'@
    [IO.Directory]::CreateDirectory((Join-Path $fixture 'docs/ai/tasks')) | Out-Null
    Write-Utf8 (Join-Path $fixture 'docs/ai/tasks/TASK-020.md') @'
---
task_id: TASK-020
status: ACTIVE
phase: Release
definition_state: DESIGNED
---
'@
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'canonical TASK tracking axes are incomplete' 'maintained TASK with partial five-axis tracking is rejected'
    Write-Utf8 (Join-Path $fixture 'docs/ai/tasks/TASK-020.md') @'
---
task_id: TASK-020
status: ACTIVE
phase: Release
---
'@
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'canonical TASK tracking axes are incomplete' 'maintained TASK with all five axes removed is rejected'
    Write-Utf8 (Join-Path $fixture 'docs/ai/tasks/TASK-020.md') @'
---
task_id: TASK-020
status: PENDING_REMOTE_CI
phase: Completion
definition_state: DESIGNED
implementation_state: IMPLEMENTED
static_verification_state: PASS
runtime_verification_state: NOT_REQUIRED
hold_state: NONE
hold_reason: null
next_actor: CODEX_MAIN
handoff_ref: none
formal_ci_state: PENDING_REMOTE_CI
formal_ci_subject_sha: null
frozen_remote_ref: no-ci/task-020
formal_ci_workflow: ci.yml
ci_mode: candidate
---
'@
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'PENDING_REMOTE_CI TASK requires a non-zero full formal_ci_subject_sha' 'PENDING_REMOTE_CI with null exact SHA is rejected'
    $task = Get-Content -Raw (Join-Path $fixture 'docs/ai/tasks/TASK-020.md')
    Write-Utf8 (Join-Path $fixture 'docs/ai/tasks/TASK-020.md') ($task -replace 'formal_ci_subject_sha: null', 'formal_ci_subject_sha: 0000000000000000000000000000000000000000')
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'PENDING_REMOTE_CI TASK requires a non-zero full formal_ci_subject_sha' 'PENDING_REMOTE_CI with all-zero SHA is rejected'
    Write-Utf8 (Join-Path $fixture 'docs/ai/tasks/TASK-020.md') ($task -replace 'hold_state: NONE', 'hold_state: HOLD')
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'HOLD TASK requires hold_reason' 'HOLD TASK without a reason is rejected'
    Write-Utf8 (Join-Path $fixture 'docs/ai/tasks/TASK-020.md') ($task -replace 'formal_ci_subject_sha: null', 'formal_ci_subject_sha: 1234567890abcdef1234567890abcdef12345678' -replace 'status: PENDING_REMOTE_CI', 'status: ACTIVE' -replace 'formal_ci_state: PENDING_REMOTE_CI', 'formal_ci_state: PENDING_REMOTE_CI' -replace 'frozen_remote_ref: no-ci/task-020\r?\n', '')
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'PENDING_REMOTE_CI TASK requires frozen_remote_ref' 'ACTIVE TASK with pending formal CI and missing debt is rejected'
    Write-Utf8 (Join-Path $fixture 'docs/ai/tasks/TASK-020.md') ($task -replace 'formal_ci_subject_sha: null', 'formal_ci_subject_sha: 1234567890abcdef1234567890abcdef12345678' -replace 'definition_state: DESIGNED', 'definition_state: INVALID')
    $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-ai-governance.ps1') $fixture
    Assert-Failure $bad 'definition_state is invalid' 'invalid TASK axis value is rejected'

    # New full-schema records remain strict; legacy profiles cannot be used by new IDs.
    Remove-Item -LiteralPath (Join-Path $fixture 'docs/ai/tasks/TASK-020.md') -Force
    $current = @'
---
schema: 1
id: TASK-999
title: Example
kind: fix
status: READY
mode: strict
risk: normal
owner:
branch: work/TASK-999
touches_paths: ["tools/example.ps1"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: test
shared:
---
'@
    $currentPath = Join-Path $fixture 'docs/ai/tasks/TASK-999.md'
    $validator = Join-Path $fixture 'tools/validate-ai-governance.ps1'
    # Governance errors exit before the overlay runs, and this fixture has no
    # product identities, so this diagnostic shows governance accepted the TASKs.
    $overlayReached = 'required file is missing: docs/ai/PRODUCT_IDENTITIES.yml'
    Write-Utf8 $currentPath ($current -replace 'owner:\r?\n', '')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK field is missing: docs/ai/tasks/TASK-999.md/owner' 'current missing field is rejected'
    Write-Utf8 $currentPath ($current -replace 'runtime: NOT_RUN', 'runtime: INVENTED')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK runtime is invalid: docs/ai/tasks/TASK-999.md' 'current invalid value is rejected'
    foreach ($status in @('"AC\0TIVE"', '"ACT\u200BIVE"')) {
        Write-Utf8 $currentPath ($current.Replace('status: READY', ('status: ' + $status)))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'current TASK status is invalid: docs/ai/tasks/TASK-999.md' "current status requires ordinal equality ($status)"
    }
    Write-Utf8 $currentPath ($current -replace 'branch: work/TASK-999', 'branch: []')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK branch must be a scalar: docs/ai/tasks/TASK-999.md' 'current list branch is rejected'
    Write-Utf8 $currentPath ($current -replace 'id: TASK-999', 'id: TASK-998')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'TASK filename and id do not match: docs/ai/tasks/TASK-999.md' 'current mismatched ID is rejected'
    Write-Utf8 $currentPath ($current -replace 'schema: 1', "schema: 1`nunknown_field: value")
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK field is not recognized' 'current unknown field is rejected'
    Write-Utf8 $currentPath ($current -replace 'schema: 1', "schema: 1`ntask_id: TASK-999")
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'TASK frontmatter mixes current and legacy formats: docs/ai/tasks/TASK-999.md' 'mixed formats are rejected'
    Write-Utf8 $currentPath "---`nid: TASK-999`ntitle: Example`nstatus: DONE`nbranch: work/TASK-999`nbase: 1234567890abcdef1234567890abcdef12345678`n---`n"
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK field is missing: docs/ai/tasks/TASK-999.md/schema' 'new IDs cannot use the short historical profile'
    Write-Utf8 $currentPath "---`ntitle: Example`nstatus: DONE`n---`n"
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'TASK frontmatter format is unrecognized: docs/ai/tasks/TASK-999.md' 'unknown format is rejected'
    Write-Utf8 $currentPath (($task -replace 'TASK-020', 'TASK-999') -replace 'formal_ci_subject_sha: null', 'formal_ci_subject_sha: 1234567890abcdef1234567890abcdef12345678')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'legacy TASK format is not allowed for this ID: docs/ai/tasks/TASK-999.md' 'new IDs cannot use legacy task_id format'
    Remove-Item -LiteralPath $currentPath -Force

    $historicalPath = Join-Path $fixture 'docs/ai/tasks/TASK-075.md'
    $historical = [IO.File]::ReadAllText((Join-Path $root 'docs/ai/tasks/TASK-075.md'), $utf8)
    # A bare CR must not hide a field in a comment. With a real line break,
    # the same field must reach the duplicate-key or mixed-format check.
    $rawControl = 'TASK frontmatter contains a raw control character'
    foreach ($case in @(
        @($currentPath, $current, 'status: READY', 'status: ACTIVE # ok', 'status: DONE', 'TASK frontmatter key is duplicated: docs/ai/tasks/TASK-999.md/status'),
        @($historicalPath, $historical, 'status: MERGED', 'status: MERGED # ok', 'ci: PASS', 'historical TASK field is not recognized (unknown or mixed format): docs/ai/tasks/TASK-075.md/ci')
    )) {
        $path, $record, $original, $comment, $extra, $diagnostic = $case
        Write-Utf8 $path ($record.Replace($original, "$comment`r$extra"))
        Assert-Failure (Invoke-Failure $validator $fixture) $rawControl "bare CR cannot hide $extra"
        foreach ($newline in @("`n", "`r`n")) {
            $normalized = $record -replace '\r?\n', $newline
            Write-Utf8 $path ($normalized.Replace($original, "$comment$newline$extra"))
            Assert-Failure (Invoke-Failure $validator $fixture) $diagnostic "line break exposes $extra"
            Write-Utf8 $path ($normalized.Replace($original, $comment))
            $result = Invoke-Failure $validator $fixture
            Assert-True $result.Output.Contains($overlayReached) "valid line endings and comment are accepted ($original)"
        }
        Remove-Item -LiteralPath $path -Force
    }
    foreach ($code in @(0, 8, 11, 12, 27, 31, 127, 133, 159)) {
        Write-Utf8 $currentPath ($current.Replace('title: Example', ('title: ' + [char]$code)))
        Assert-Failure (Invoke-Failure $validator $fixture) $rawControl "current title rejects raw control $code"
    }
    Remove-Item -LiteralPath $currentPath -Force
    Write-Utf8 $historicalPath $historical
    $result = Invoke-Failure $validator $fixture
    Assert-True (-not $result.Output.Contains('TASK-075.md')) 'known historical profile is accepted'
    Write-Utf8 $historicalPath ($historical -replace 'id: TASK-075', 'id: TASK-076')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'TASK filename and id do not match: docs/ai/tasks/TASK-075.md' 'historical mismatched ID is rejected'
    Write-Utf8 $historicalPath ($historical -replace '(?m)^base: [^\r\n]+\r?\n', '')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK field is missing: docs/ai/tasks/TASK-075.md/base' 'historical missing field is rejected'
    Write-Utf8 $historicalPath ($historical -replace 'status: MERGED', 'status: INVENTED')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK status is invalid: docs/ai/tasks/TASK-075.md' 'historical invalid value is rejected'
    Write-Utf8 $historicalPath ($historical.Replace('id: TASK-075', 'id: "TASK-0\075"'))
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'TASK filename and id do not match: docs/ai/tasks/TASK-075.md' 'short historical id rejects a decoded NUL'
    $shortFixedValuesWithNul = @{
        'branch: work/TASK-075' = 'branch: "work/TA\0SK-075"'
        'device: true' = 'device: "tr\0ue"'
        'independent_review: NOT_REQUIRED' = 'independent_review: "NO\0T_REQUIRED"'
        'browser_check: PASS' = 'browser_check: "P\0ASS"'
    }
    foreach ($line in $shortFixedValuesWithNul.Keys) {
        Write-Utf8 $historicalPath ($historical.Replace($line, $shortFixedValuesWithNul[$line]))
        $bad = Invoke-Failure $validator $fixture
        $key = ($line -split ':', 2)[0]
        Assert-Failure $bad "historical TASK $key is invalid: docs/ai/tasks/TASK-075.md" "short historical $key rejects a decoded NUL"
    }
    Write-Utf8 $historicalPath ($historical -replace 'id: TASK-075', "id: TASK-075`nunknown_field: value")
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK field is not recognized' 'historical unknown fields are rejected'
    Write-Utf8 $historicalPath ($historical -replace '(?m)^verification: [^\r\n]+', 'verification: PASS')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK verification is invalid' 'historical inconclusive evidence cannot become PASS'
    $historicalFull = ($current -replace 'TASK-999', 'TASK-075') -replace 'status: READY', 'status: MERGED' -replace 'verification: NOT_RUN', 'verification: INCONCLUSIVE' -replace 'runtime: NOT_RUN', 'runtime: PENDING'
    Write-Utf8 $historicalPath $historicalFull
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'full schema preserving historical outcomes reaches overlay validation'
    Write-Utf8 $historicalPath ($historicalFull -replace 'verification: INCONCLUSIVE', 'verification: PASS')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK verification is invalid: docs/ai/tasks/TASK-075.md' 'full schema cannot turn inconclusive evidence into PASS'
    Write-Utf8 $historicalPath ($historicalFull -replace 'status: MERGED', 'status: DONE' -replace 'verification: INCONCLUSIVE', 'verification: PASS')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK status is invalid: docs/ai/tasks/TASK-075.md' 'full schema cannot turn the historical MERGED status into DONE'
    Write-Utf8 $historicalPath ($historical -replace '(?m)^base: [^\r\n]+', 'base: 0000000000000000000000000000000000000000')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK base is invalid: docs/ai/tasks/TASK-075.md' 'short historical zero base SHA is rejected'
    foreach ($action in @('[]','"','"\q"')) {
        Write-Utf8 $historicalPath ($historical -replace '(?m)^next_action: [^\r\n]+', ('next_action: ' + $action))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'historical TASK next_action must be a scalar: docs/ai/tasks/TASK-075.md' "short historical malformed next_action is rejected ($action)"
    }
    Write-Utf8 $historicalPath ($historical -replace '(?m)^title: [^\r\n]+', 'title: []')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK title is invalid' 'historical list title is rejected'
    Write-Utf8 $historicalPath ($historical -replace '(?m)^branch: [^\r\n]+', 'branch:')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK branch is invalid' 'historical empty branch is rejected'
    Remove-Item -LiteralPath $historicalPath -Force
    $historicalPath = Join-Path $fixture 'docs/ai/tasks/TASK-076.md'
    $historical = [IO.File]::ReadAllText((Join-Path $root 'docs/ai/tasks/TASK-076.md'), $utf8)
    Write-Utf8 $historicalPath ($historical -replace 'verification: PASS', 'browser_check: PASS')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK field is missing: docs/ai/tasks/TASK-076.md/verification' 'historical verification cannot be replaced with another field'
    Assert-True $bad.Output.Contains('historical TASK field is not recognized') 'historical substituted field is rejected'
    Write-Utf8 $historicalPath ($historical.Replace('verification: PASS', 'verification: "P\0ASS"'))
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK verification is invalid: docs/ai/tasks/TASK-076.md' 'short historical verification rejects a decoded NUL'
    $historicalFull = ($current -replace 'TASK-999', 'TASK-076') -replace 'status: READY', 'status: DONE' -replace 'verification: NOT_RUN', 'verification: FAIL' -replace 'runtime: NOT_RUN', 'runtime: PASS'
    Write-Utf8 $historicalPath $historicalFull
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK verification is invalid: docs/ai/tasks/TASK-076.md' 'full schema cannot turn historical PASS into FAIL'
    Remove-Item -LiteralPath $historicalPath -Force
    $historicalPath = Join-Path $fixture 'docs/ai/tasks/TASK-074.md'
    $historical = [IO.File]::ReadAllText((Join-Path $root 'docs/ai/tasks/TASK-074.md'), $utf8)
    Write-Utf8 $historicalPath (($historical -replace '(?m)^base: [^\r\n]+', 'base: INVALID') -replace '(?m)^device: [^\r\n]+', 'device: INVALID')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK base is invalid: docs/ai/tasks/TASK-074.md' 'historical full-schema base is validated'
    Assert-True $bad.Output.Contains('current TASK device is invalid: docs/ai/tasks/TASK-074.md') 'historical full-schema device is validated'
    Write-Utf8 $historicalPath ($historical -replace '(?m)^base: [^\r\n]+', 'base: 0000000000000000000000000000000000000000')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK base is invalid: docs/ai/tasks/TASK-074.md' 'historical full-schema zero base SHA is rejected'
    # device compares the decoded scalar: the quoted string "false" stays
    # equivalent to the boolean (TASK-074 compatibility); other text is rejected.
    Write-Utf8 $historicalPath ($historical -replace '(?m)^device: [^\r\n]+', 'device: "false"')
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'TASK-074 quoted device string is treated as the same scalar'
    foreach ($device in @('yes','"True"','""','"fa\0lse"')) {
        Write-Utf8 $historicalPath ($historical -replace '(?m)^device: [^\r\n]+', ('device: ' + $device))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'current TASK device is invalid: docs/ai/tasks/TASK-074.md' "TASK-074 non-boolean device is rejected ($device)"
    }
    Remove-Item -LiteralPath $historicalPath -Force

    # Use the recorded outcomes as positive controls and mutate each field.
    # For TASK-071/073/074, exercise adding the omitted owner and shared fields
    # to the actual records, including a rewrite of ci to PASS.
    $pinnedResults = [ordered]@{
        'TASK-062' = [ordered]@{ status = 'DONE'; verification = 'PASS_WITH_KNOWN_HARNESS_ISSUE'; runtime = 'PENDING_USER_TRIAL_LATER'; ci = 'NOT_REQUESTED' }
        'TASK-071' = [ordered]@{ status = 'DONE'; verification = 'PASS'; runtime = 'PASS'; ci = 'NOT_REQUESTED' }
        'TASK-073' = [ordered]@{ status = 'MERGED'; verification = 'PASS'; runtime = 'PASS'; ci = 'NOT_REQUESTED' }
        'TASK-074' = [ordered]@{ status = 'MERGED'; verification = 'PASS'; runtime = 'PASS'; ci = 'NOT_REQUESTED' }
        'TASK-075' = [ordered]@{ status = 'MERGED'; verification = 'INCONCLUSIVE'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
        'TASK-076' = [ordered]@{ status = 'DONE'; verification = 'PASS'; runtime = 'PASS'; ci = 'NOT_REQUESTED' }
        'TASK-077' = [ordered]@{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
        'TASK-078' = [ordered]@{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
        'TASK-079' = [ordered]@{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
        'TASK-080' = [ordered]@{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
        'TASK-081' = [ordered]@{ status = 'DONE'; verification = 'PASS'; runtime = 'PENDING'; ci = 'NOT_REQUESTED' }
    }
    foreach ($id in $pinnedResults.Keys) {
        $pinnedPath = Join-Path $fixture "docs/ai/tasks/$id.md"
        if ($id -cin @('TASK-071','TASK-073','TASK-074')) {
            $record = [IO.File]::ReadAllText((Join-Path $root "docs/ai/tasks/$id.md"), $utf8)
            $full = $record -replace '(?m)^(next_action:[^\r\n]*)(\r?\n)', '${1}${2}owner:${2}shared:${2}'
        } else {
            $full = $current -replace 'TASK-999', $id
            foreach ($key in $pinnedResults[$id].Keys) { $full = $full -replace "(?m)^$key`: [^\r\n]+", "$key`: $($pinnedResults[$id][$key])" }
        }
        Write-Utf8 $pinnedPath $full
        $result = Invoke-Failure $validator $fixture
        Assert-True $result.Output.Contains($overlayReached) "full schema with the recorded outcomes is accepted ($id)"
        foreach ($key in $pinnedResults[$id].Keys) {
            $pinned = $pinnedResults[$id][$key]
            $substitute = if ($key -eq 'status') { if ($pinned -ceq 'DONE') { 'MERGED' } else { 'DONE' } } elseif ($pinned -ceq 'PASS') { 'FAIL' } else { 'PASS' }
            Write-Utf8 $pinnedPath ($full -replace "(?m)^$key`: [^\r\n]+", "$key`: $substitute")
            $bad = Invoke-Failure $validator $fixture
            Assert-Failure $bad "historical TASK $key is invalid: docs/ai/tasks/$id.md" "full schema cannot change the recorded $key ($id $pinned -> $substitute)"
        }
        Remove-Item -LiteralPath $pinnedPath -Force
    }
    # The recorded TASK-062 is accepted; replacing its known-harness pass and its
    # remaining user trial with PASS is rejected for both fields.
    $historicalPath = Join-Path $fixture 'docs/ai/tasks/TASK-062.md'
    $historical = [IO.File]::ReadAllText((Join-Path $root 'docs/ai/tasks/TASK-062.md'), $utf8)
    Write-Utf8 $historicalPath $historical
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'recorded TASK-062 is accepted'
    Write-Utf8 $historicalPath (($historical -replace '(?m)^verification: [^\r\n]+', 'verification: PASS') -replace '(?m)^runtime: [^\r\n]+', 'runtime: PASS')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK verification is invalid: docs/ai/tasks/TASK-062.md' 'TASK-062 known-harness pass cannot become PASS'
    Assert-True $bad.Output.Contains('historical TASK runtime is invalid: docs/ai/tasks/TASK-062.md') 'TASK-062 remaining user trial cannot become PASS'
    Remove-Item -LiteralPath $historicalPath -Force
    # The recorded short records remain accepted unchanged.
    foreach ($id in @('TASK-075','TASK-076','TASK-077','TASK-078','TASK-079','TASK-080','TASK-081')) {
        $historicalPath = Join-Path $fixture "docs/ai/tasks/$id.md"
        Write-Utf8 $historicalPath ([IO.File]::ReadAllText((Join-Path $root "docs/ai/tasks/$id.md"), $utf8))
        $result = Invoke-Failure $validator $fixture
        Assert-True $result.Output.Contains($overlayReached) "recorded short historical record is accepted ($id)"
        Remove-Item -LiteralPath $historicalPath -Force
    }

    # Escapes must name a Unicode scalar value, and the decoded text is what is
    # checked (review reproductions plus related controls).
    $historicalPath = Join-Path $fixture 'docs/ai/tasks/TASK-075.md'
    $historical = [IO.File]::ReadAllText((Join-Path $root 'docs/ai/tasks/TASK-075.md'), $utf8)
    $u = '\' + 'u'  # built from parts so editing tools never decode the escape text
    foreach ($action in @('"\U00110000"','"\UFFFFFFFF"',('"' + $u + 'D800"'),('"' + $u + 'DFFF"'),('"' + $u + 'D83D' + $u + 'DE00"'),'"\U0000D800"','"\x4"',('"' + $u + '12G4"'))) {
        Write-Utf8 $historicalPath ($historical -replace '(?m)^next_action: [^\r\n]+', ('next_action: ' + $action))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'historical TASK next_action must be a scalar: docs/ai/tasks/TASK-075.md' "short historical invalid escape is rejected ($action)"
    }
    foreach ($title in @('"\x20"','"\t"','" \_\N\L\P"',('"' + $u + '3000"'),'"\U00110000"')) {
        Write-Utf8 $historicalPath ($historical -replace '(?m)^title: [^\r\n]+', ('title: ' + $title))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'historical TASK title is invalid: docs/ai/tasks/TASK-075.md' "short historical blank or invalid title is rejected ($title)"
    }
    Write-Utf8 $historicalPath (($historical -replace '(?m)^next_action: [^\r\n]+', ('next_action: "' + $u + '3042\U0001F600\x41"')) -replace '(?m)^branch: [^\r\n]+', 'branch: "work/\x54ASK-075"')
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'short historical valid escapes are decoded and accepted'
    Write-Utf8 $historicalPath ($historical -replace '(?m)^branch: [^\r\n]+', 'branch: "work/\x54ASK-076"')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK branch is invalid: docs/ai/tasks/TASK-075.md' 'short historical branch is compared after decoding'
    Remove-Item -LiteralPath $historicalPath -Force
    foreach ($branch in @('"\U00110000"',('"' + $u + 'D800"'),'"work/\UFFFFFFFF"')) {
        Write-Utf8 $currentPath ($current -replace 'branch: work/TASK-999', ('branch: ' + $branch))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'current TASK branch must be a scalar: docs/ai/tasks/TASK-999.md' "current invalid escape is rejected ($branch)"
    }
    Write-Utf8 $currentPath ($current -replace 'next_action: test', ('next_action: "' + $u + 'DBFF' + $u + 'DC00"'))
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK next_action must be a scalar: docs/ai/tasks/TASK-999.md' 'current surrogate escapes are rejected even as a pair'
    foreach ($title in @('"\x20"',('"' + $u + 'D800"'),'"\t\_"',('"' + $u + '3000"'),"' '")) {
        Write-Utf8 $currentPath ($current -replace 'title: Example', ('title: ' + $title))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'current TASK title must be a non-empty scalar: docs/ai/tasks/TASK-999.md' "current blank or invalid title is rejected ($title)"
    }
    Write-Utf8 $currentPath ($current -replace 'title: Example', ('title: "' + $u + '3042\U0010FFFF"') -replace 'next_action: test', 'next_action: ""' -replace 'owner:', "owner: ''")
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'current valid escapes and the existing empty values are accepted'
    foreach ($paths in @('["\uD800"]', '["\uDC00"]', '["\uD83D\u0041"]', '["a",]', '["\t"]', '["\u0000"]', '["a\u0000b"]')) {
        Write-Utf8 $currentPath ($current.Replace('["tools/example.ps1"]', $paths))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'current TASK touches_paths must be an array of non-empty strings: docs/ai/tasks/TASK-999.md' "invalid touches_paths is rejected ($paths)"
    }
    $unicodePaths = '["tools/\uD83D\uDE00.ps1", "tools/{0}.ps1", "tools/\\uD800.ps1"]' -f [char]::ConvertFromUtf32(0x1F600)
    foreach ($paths in @($unicodePaths, '[ ] # no paths')) {
        Write-Utf8 $currentPath ($current.Replace('["tools/example.ps1"]', $paths))
        $result = Invoke-Failure $validator $fixture
        Assert-True $result.Output.Contains($overlayReached) "valid touches_paths is accepted ($paths)"
    }
    Write-Utf8 $currentPath $current
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'current example with empty owner and shared is accepted'

    # Only ASCII space and tab separate a value. Unicode white space belongs to
    # the value, so an enumerated value carrying it is rejected (review
    # reproductions: U+00A0 after and U+3000 before ACTIVE).
    $nbsp = [string][char]0x00A0
    $ideographicSpace = [string][char]0x3000
    $currentBlankValues = @(
        @('status: READY', ('status: ACTIVE' + $nbsp), 'status'),
        @('status: READY', ('status: ' + $ideographicSpace + 'ACTIVE'), 'status'),
        @('status: READY', ('status: READY' + $nbsp + '# comment'), 'status'),
        @('status: READY', ('status: READY ' + $ideographicSpace), 'status'),
        @('ci: NOT_REQUESTED', ('ci: NOT_REQUESTED' + $nbsp), 'ci'),
        @('schema: 1', ('schema: 1' + $ideographicSpace), 'schema')
    )
    for ($i = 0; $i -lt $currentBlankValues.Count; $i++) {
        $case = $currentBlankValues[$i]
        Write-Utf8 $currentPath ($current.Replace($case[0], $case[1]))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad "current TASK $($case[2]) is invalid: docs/ai/tasks/TASK-999.md" "current $($case[2]) keeps Unicode white space in the value (case $i)"
    }
    Write-Utf8 $currentPath ($current.Replace('status: READY', "status:`tACTIVE `t # ASCII blanks").Replace('schema: 1', "schema: 1`t"))
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'current values separated by ASCII space and tab are accepted'
    Remove-Item -LiteralPath $currentPath -Force

    $historicalPath = Join-Path $fixture 'docs/ai/tasks/TASK-075.md'
    $historical = [IO.File]::ReadAllText((Join-Path $root 'docs/ai/tasks/TASK-075.md'), $utf8)
    $shortBlankValues = @(
        @('status: MERGED', ('status: MERGED' + $nbsp), 'status'),
        @('status: MERGED', ('status: ' + $ideographicSpace + 'MERGED'), 'status'),
        @('browser_check: PASS', ('browser_check: PASS' + $ideographicSpace), 'browser_check'),
        @('independent_review: NOT_REQUIRED', ('independent_review: ' + $nbsp + 'NOT_REQUIRED'), 'independent_review'),
        @('device: true', ('device: true' + $nbsp), 'device')
    )
    foreach ($case in $shortBlankValues) {
        Write-Utf8 $historicalPath ($historical.Replace($case[0], $case[1]))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad "historical TASK $($case[2]) is invalid: docs/ai/tasks/TASK-075.md" "short historical $($case[2]) keeps Unicode white space in the value"
    }
    Write-Utf8 $historicalPath ($historical.Replace('status: MERGED', "status: `tMERGED `t").Replace('browser_check: PASS', "browser_check: PASS # ASCII blanks"))
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'short historical values separated by ASCII space and tab are accepted'
    Remove-Item -LiteralPath $historicalPath -Force
    $historicalPath = Join-Path $fixture 'docs/ai/tasks/TASK-076.md'
    $historical = [IO.File]::ReadAllText((Join-Path $root 'docs/ai/tasks/TASK-076.md'), $utf8)
    foreach ($ci in @(('NOT_REQUESTED' + $nbsp), ($ideographicSpace + 'NOT_REQUESTED'))) {
        Write-Utf8 $historicalPath ($historical.Replace('ci: NOT_REQUESTED', ('ci: ' + $ci)))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'historical TASK ci is invalid: docs/ai/tasks/TASK-076.md' 'short historical ci keeps Unicode white space in the value'
    }
    Remove-Item -LiteralPath $historicalPath -Force

    # TASK-020 keeps its legacy record. Rewriting it in the current or short
    # format, which would replace the legacy checks and its recorded COMPLETED
    # and PASS results, is rejected, and so is a legacy record carrying keys of
    # the current or short format (review reproductions).
    [IO.Directory]::CreateDirectory((Join-Path $fixture 'docs/ai/handoffs')) | Out-Null
    $legacyHandoff = 'docs/ai/handoffs/TASK-020_GPT_FINALIZATION_APPROVAL_SHARED_2.0.8.md'
    Copy-Item -LiteralPath (Join-Path $root $legacyHandoff) -Destination (Join-Path $fixture $legacyHandoff)
    $legacyPath = Join-Path $fixture 'docs/ai/tasks/TASK-020.md'
    $legacy = [IO.File]::ReadAllText((Join-Path $root 'docs/ai/tasks/TASK-020.md'), $utf8)
    Write-Utf8 $legacyPath $legacy
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'recorded legacy TASK-020 is accepted'
    foreach ($key in @('status','static_verification_state','runtime_verification_state','formal_ci_state','verify_state','release_main_ci_state','local_completion_preflight_state')) {
        $original = if ($key -eq 'status') { 'COMPLETED' } else { 'PASS' }
        $changed = if ($key -eq 'status') { 'CANCELLED' } else { 'FAIL' }
        $diagnostic = "legacy TASK $key is missing or differs from the recorded result: docs/ai/tasks/TASK-020.md"
        Write-Utf8 $legacyPath ($legacy.Replace("${key}: $original", "${key}: $changed"))
        Assert-Failure (Invoke-Failure $validator $fixture) $diagnostic "legacy $key cannot change"
        Write-Utf8 $legacyPath ($legacy -replace "(?m)^${key}: $original\r?\n", '')
        Assert-Failure (Invoke-Failure $validator $fixture) $diagnostic "legacy $key cannot be removed"
        Write-Utf8 $legacyPath ($legacy.Replace("${key}: $original", "$($key.ToUpperInvariant()): $original"))
        Assert-Failure (Invoke-Failure $validator $fixture) $diagnostic "legacy $key cannot be replaced with a differently cased key"
    }
    $legacyInvalidValues = @(
        @('task_id: TASK-020', ('task_id: TASK-020' + $nbsp), 'canonical TASK id is invalid'),
        @('status: COMPLETED', ('status: COMPLETED' + $nbsp), 'TASK status is invalid'),
        @('static_verification_state: PASS', ('static_verification_state: ' + $ideographicSpace + 'PASS'), 'static_verification_state is invalid'),
        @('status: COMPLETED', "status: 'COMPLETED", 'legacy TASK field must be a scalar'),
        @('status: COMPLETED', 'status: "COMPLETED''', 'legacy TASK field must be a scalar'),
        @('task_id: TASK-020', 'task_id:TASK-020', 'legacy TASK frontmatter line is malformed'),
        @('phase: Completion', 'phase: "Com\0pletion"', 'TASK phase is invalid'),
        @('formal_ci_state: PASS', 'formal_ci_state: "P\u200BASS"', 'formal_ci_state is invalid'),
        @('status: COMPLETED', "status: COMPLETED # ok`rstatus: ACTIVE", $rawControl)
    )
    foreach ($case in $legacyInvalidValues) {
        Write-Utf8 $legacyPath ($legacy.Replace($case[0], $case[1]))
        Assert-Failure (Invoke-Failure $validator $fixture) $case[2] "invalid legacy value rejected for $($case[0])"
    }
    $quotedLegacy = $legacy.Replace('task_id: TASK-020', "task_id:`t'TASK-020' `t").Replace('status: COMPLETED', 'status: "COMPLETED" # ok')
    Write-Utf8 $legacyPath ($quotedLegacy.Replace('static_verification_state: PASS', "static_verification_state:`t PASS`t # ok").Replace('formal_ci_state: PASS', 'formal_ci_state: "P\x41SS"'))
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains($overlayReached) 'legacy quoted scalars, escapes, ASCII blanks and comments are accepted'
    $legacyAsCurrent = ($current -replace 'TASK-999', 'TASK-020') -replace 'status: READY', 'status: DONE'
    $legacyRewrites = [ordered]@{
        'current format with failed results' = $legacyAsCurrent -replace 'verification: NOT_RUN', 'verification: FAIL' -replace 'runtime: NOT_RUN', 'runtime: FAIL' -replace 'ci: NOT_REQUESTED', 'ci: FAIL'
        'current format with passed results' = $legacyAsCurrent -replace 'verification: NOT_RUN', 'verification: PASS' -replace 'runtime: NOT_RUN', 'runtime: PASS' -replace 'ci: NOT_REQUESTED', 'ci: PASS'
        'short format' = "---`nid: TASK-020`ntitle: Example`nstatus: DONE`nbranch: work/TASK-020`nbase: 1234567890abcdef1234567890abcdef12345678`nbrowser_check: PASS`nnext_action: none`n---`n"
        'format without keys' = "---`ntitle: Example`nstatus: DONE`n---`n"
    }
    foreach ($name in $legacyRewrites.Keys) {
        Write-Utf8 $legacyPath $legacyRewrites[$name]
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'legacy TASK format is required for this ID: docs/ai/tasks/TASK-020.md' "TASK-020 cannot leave the legacy format ($name)"
    }
    foreach ($line in @('browser_check: PASS','independent_review: NOT_REQUIRED','device: true','base: 1234567890abcdef1234567890abcdef12345678','verification: PASS','runtime: PASS','ci: PASS','schema: 1','id: TASK-020')) {
        Write-Utf8 $legacyPath ($legacy -replace '(?m)^(task_id: TASK-020)(\r?\n)', ('${1}${2}' + $line + '${2}'))
        $bad = Invoke-Failure $validator $fixture
        Assert-Failure $bad 'TASK frontmatter mixes current and legacy formats: docs/ai/tasks/TASK-020.md' "legacy TASK-020 rejects a key of another format ($line)"
    }
    Remove-Item -LiteralPath $legacyPath -Force

    # A matching identity is accepted by the real-root check above. Alter each
    # product file in an isolated fixture and demand the precise mismatch.
    Copy-Item -LiteralPath (Join-Path $root 'docs/product') -Destination (Join-Path $fixture 'docs/product') -Recurse
    Copy-Item -LiteralPath (Join-Path $root 'docs/ai/PRODUCT_IDENTITIES.yml') -Destination (Join-Path $fixture 'docs/ai/PRODUCT_IDENTITIES.yml')
    foreach ($product in @('DATA_MODEL.md','CALCULATIONS.md')) {
        $target = Join-Path $fixture ('docs/product/' + $product)
        [IO.File]::AppendAllText($target, "`nidentity-negative-test`n", $utf8)
        $bad = Invoke-Failure (Join-Path $fixture 'tools/validate-project-overlay.ps1') $fixture
        Assert-Failure $bad ("product identity byte hash mismatch: docs/product/" + $product) 'changed product bytes are rejected'
        Copy-Item -LiteralPath (Join-Path $root ('docs/product/' + $product)) -Destination $target -Force
    }
    Write-Output "Governance contract passed: $checks checks."
} finally {
    if (Test-Path -LiteralPath $fixture -PathType Container) {
        $resolved = [IO.Path]::GetFullPath($fixture)
        $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
        if (-not $resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $resolved) -notlike 'pfp-governance-negative-*') { throw "unsafe fixture cleanup path: $resolved" }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
