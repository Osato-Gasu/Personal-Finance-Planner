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
    Write-Utf8 $currentPath ($current -replace 'owner:\r?\n', '')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK field is missing: docs/ai/tasks/TASK-999.md/owner' 'current missing field is rejected'
    Write-Utf8 $currentPath ($current -replace 'runtime: NOT_RUN', 'runtime: INVENTED')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'current TASK runtime is invalid: docs/ai/tasks/TASK-999.md' 'current invalid value is rejected'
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
    Write-Utf8 $historicalPath ($historical -replace 'id: TASK-075', "id: TASK-075`nunknown_field: value")
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK field is not recognized' 'historical unknown fields are rejected'
    Write-Utf8 $historicalPath ($historical -replace '(?m)^verification: [^\r\n]+', 'verification: PASS')
    $bad = Invoke-Failure $validator $fixture
    Assert-Failure $bad 'historical TASK verification is invalid' 'historical inconclusive evidence cannot become PASS'
    $historicalFull = ($current -replace 'TASK-999', 'TASK-075') -replace 'status: READY', 'status: MERGED' -replace 'verification: NOT_RUN', 'verification: INCONCLUSIVE'
    Write-Utf8 $historicalPath $historicalFull
    $result = Invoke-Failure $validator $fixture
    Assert-True $result.Output.Contains('required file is missing: docs/ai/PRODUCT_IDENTITIES.yml') 'full schema preserving historical outcomes reaches overlay validation'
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
    Remove-Item -LiteralPath $historicalPath -Force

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
