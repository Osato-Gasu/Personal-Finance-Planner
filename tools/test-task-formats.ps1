[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$validator = Join-Path $PSScriptRoot 'validate-ai-governance.ps1'
$shell = Join-Path $PSHOME $(if ($PSEdition -eq 'Core') { 'pwsh.exe' } else { 'powershell.exe' })
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
$fixture = Join-Path $tempRoot ('pfp-task-formats-' + [guid]::NewGuid().ToString('N'))
$taskDir = Join-Path $fixture 'docs/ai/tasks'
$utf8 = New-Object Text.UTF8Encoding($false)
$checks = 0

function Write-Fixture([string]$Relative, [string]$Text) {
    $path = Join-Path $fixture $Relative
    [IO.Directory]::CreateDirectory((Split-Path -Parent $path)) | Out-Null
    [IO.File]::WriteAllText($path, $Text, $utf8)
}

function Assert-Validation([string]$Case, [string]$Diagnostic, [switch]$Pass) {
    $stdout = Join-Path $fixture 'stdout.txt'
    $stderr = Join-Path $fixture 'stderr.txt'
    $proc = Start-Process -FilePath $shell -ArgumentList @('-NoProfile','-File',"`"$validator`"",'-ProjectRoot',"`"$fixture`"") -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    $output = [IO.File]::ReadAllText($stdout) + [IO.File]::ReadAllText($stderr)
    $overlayReached = $output.Contains('TASK format fixture overlay reached')
    if (($Pass -and ($proc.ExitCode -ne 0 -or -not $overlayReached)) -or
        (-not $Pass -and ($proc.ExitCode -ne 1 -or $overlayReached)) -or
        -not $output.Contains($Diagnostic)) {
        throw "FAIL [$Case], exit $($proc.ExitCode), expected '$Diagnostic': $output"
    }
    $script:checks++
}

try {
    Write-Fixture 'docs/ai/SHARED_RULES.lock.yml' @'
schema_version: 2
source_repository: Osato-Gasu/shared
source_version: 9.9.9
source_commit: 1234567890abcdef1234567890abcdef12345678
'@
    Write-Fixture 'docs/ai/PROJECT_ADAPTER.psd1' @'
@{
    SchemaVersion = 2
    Paths = @{ TaskHtml = 'docs/ai/TASKS.html' }
    Commands = @{ TaskHtmlUpdate = 'update'; TaskHtmlCheck = 'check' }
    CI = @{ FormalTrigger = 'workflow_dispatch'; CandidateShaInput = 'candidate_sha'; DevelopmentBranchPrefix = 'no-ci/'; ReleasedMainGate = 'identity_only'; NonePathGlobs = @('docs/ai/SHARED_RULES.lock.yml') }
    SharedSync = @{ Enabled = $true; LockPath = 'docs/ai/SHARED_RULES.lock.yml'; ApplyScript = 'tools/update-shared-reference.ps1'; SmokeScripts = @('tools/test-shared2-bootstrap-smoke.ps1'); AllowedPaths = @('docs/ai/SHARED_RULES.lock.yml'); AutoIntegrate = $true; SharedSyncCiMode = 'none' }
}
'@
    # Isolate the TASK checks. The unmodified overlay is tested separately on the real trees.
    Write-Fixture 'tools/validate-project-overlay.ps1' "param([string]`$ProjectRoot)`nWrite-Output 'TASK format fixture overlay reached'`nexit 0"
    Write-Fixture 'tools/update-task-html.ps1' ''
    [IO.Directory]::CreateDirectory($taskDir) | Out-Null
    foreach ($id in '020','021','022','023') {
        Copy-Item -LiteralPath (Join-Path $root "docs/ai/tasks/TASK-$id.md") -Destination $taskDir
    }
    $handoff = 'docs/ai/handoffs/TASK-020_GPT_FINALIZATION_APPROVAL_SHARED_2.0.8.md'
    Write-Fixture $handoff 'Legacy reference target.'
    Assert-Validation 'unchanged canonical TASK-020 through TASK-023' 'active_tasks=0' -Pass

    $current = [IO.File]::ReadAllText((Join-Path $root 'docs/ai/shared/templates/TASK.md'), $utf8)
    $current = $current -replace 'id: TASK-000', 'id: TASK-019' -replace '(?m)^title:[ \t]*\r?$', 'title: Format test'
    $current = $current -replace '(?m)^status: DRAFT', 'status: ACTIVE' -replace '(?m)^kind: chore', 'kind: fix'
    $currentPath = 'docs/ai/tasks/TASK-019.md'
    Write-Fixture $currentPath $current
    Assert-Validation 'current format below legacy threshold; template placeholders and comments' 'active_tasks=1' -Pass
    Write-Fixture $currentPath ($current -replace '(?m)^touches_paths: \[\]', 'touches_paths: ["docs/ai/tasks/TASK-019.md"]')
    Assert-Validation 'current single string path' 'active_tasks=1' -Pass
    $quoted = $current.Replace('id: TASK-019', 'id: "TASK-019" # quoted id').Replace('status: ACTIVE', "status: 'ACTIVE'")
    Write-Fixture $currentPath $quoted
    Assert-Validation 'quoted current id and status, including ACTIVE counting' 'active_tasks=1' -Pass
    foreach ($key in 'schema','id','title','kind','status','mode','risk','owner','branch','touches_paths','verification','runtime','ci','next_action','shared') {
        Write-Fixture $currentPath ($current -replace "(?m)^${key}:[^\r\n]*\r?\n", '')
        Assert-Validation "missing $key" "current TASK field is missing: $currentPath/$key"
    }
    foreach ($variant in @(
        @('schema: 1', 'schema: 2', 'current TASK schema is invalid'),
        @('schema: 1', 'schema: "1"', 'current TASK schema is invalid'),
        @('schema: 1', 'schema:1', 'TASK frontmatter line is malformed'),
        @('schema: 1', "schema: 1`nSchema: 1", 'TASK frontmatter key is duplicated'),
        @('id: TASK-019', 'id: TASK-020', 'TASK filename and id do not match'),
        @('id: TASK-019', 'id: task-019', 'current TASK id is invalid'),
        @('id: TASK-019', "id: TASK-019`nid: TASK-019", 'TASK frontmatter key is duplicated'),
        @('id: TASK-019', "id: TASK-019`ntask_id: TASK-019", 'TASK frontmatter mixes current and legacy formats'),
        @('id: TASK-019', "id: TASK-019`nphase: Completion", 'current TASK field is not recognized'),
        @('id: TASK-019', "id: TASK-019`nformal_ci_state: PASS", 'current TASK field is not recognized'),
        @('id: TASK-019', "id: TASK-019`nnew_marker: true", 'current TASK field is not recognized'),
        @('title: Format test', 'title: null', 'current TASK title must be a non-empty scalar'),
        @('title: Format test', "title: '   ' # blank title", 'current TASK title must be a non-empty scalar'),
        @('title: Format test', 'title: "unclosed', 'current TASK title must be a non-empty scalar'),
        @('kind: fix', 'kind: invalid', 'current TASK kind is invalid'),
        @('status: ACTIVE', 'status: COMPLETED', 'current TASK status is invalid'),
        @('mode: direct', 'mode: invalid', 'current TASK mode is invalid'),
        @('risk: normal', 'risk: invalid', 'current TASK risk is invalid'),
        @('verification: NOT_RUN', 'verification: invalid', 'current TASK verification is invalid'),
        @('runtime: PENDING', 'runtime: invalid', 'current TASK runtime is invalid'),
        @('ci: NOT_NEEDED', 'ci: invalid', 'current TASK ci is invalid'),
        @('touches_paths: []', 'touches_paths: tools/a', 'current TASK touches_paths must be an array'),
        @('touches_paths: []', 'touches_paths: [["tools/a"]]', 'current TASK touches_paths must be an array'),
        @('touches_paths: []', 'touches_paths: [null]', 'current TASK touches_paths must be an array'),
        @('touches_paths: []', 'touches_paths: [" "]', 'current TASK touches_paths must be an array')
    )) {
        Write-Fixture $currentPath ($current.Replace($variant[0], $variant[1]))
        Assert-Validation $variant[1] $variant[2]
    }
    Write-Fixture $currentPath "---`nstatus: READY`n---`n"
    Assert-Validation 'unknown format' 'TASK frontmatter format is unrecognized'
    Write-Fixture $currentPath "id: TASK-019`n"
    Assert-Validation 'missing frontmatter' 'TASK frontmatter is missing or malformed'
    Remove-Item -LiteralPath (Join-Path $fixture $currentPath)
    foreach ($number in '1000','999999','99','1000000') {
        $numberPath = "docs/ai/tasks/TASK-$number.md"
        Write-Fixture $numberPath ($current.Replace('id: TASK-019', "id: TASK-$number"))
        if ($number.Length -in 4,6) {
            Assert-Validation "valid $($number.Length)-digit current ID" 'active_tasks=1' -Pass
        } else {
            Assert-Validation "invalid $($number.Length)-digit current ID" 'current TASK id is invalid'
        }
        Remove-Item -LiteralPath (Join-Path $fixture $numberPath)
    }

    Write-Fixture $currentPath $current
    $legacyPath = 'docs/ai/tasks/TASK-020.md'
    $legacy = [IO.File]::ReadAllText((Join-Path $fixture $legacyPath), $utf8)
    Write-Fixture $legacyPath ($legacy.Replace('COMPLETED', 'ACTIVE'))
    Assert-Validation 'legacy and current share the ACTIVE count' 'at most one ACTIVE canonical TASK is allowed'
    Remove-Item -LiteralPath (Join-Path $fixture $currentPath)
    foreach ($variant in @(
        @('task_id: TASK-020', 'task_id: TASK-019', 'TASK filename and task_id do not match'),
        @('task_id: TASK-020', 'task_id: invalid', 'canonical TASK id is invalid'),
        @('task_id: TASK-020', "task_id: TASK-020`nTask_Id: TASK-020", 'TASK frontmatter key is duplicated'),
        @('task_id: TASK-020', "task_id: TASK-020`nruntime: PASS", 'TASK frontmatter mixes current and legacy formats'),
        @('status: COMPLETED', 'status: DONE', 'TASK status is invalid'),
        @('phase: Completion', 'phase: invalid', 'TASK phase is invalid'),
        @('next_actor: CODEX_MAIN', 'next_actor: invalid', 'maintained TASK next_actor is invalid or missing'),
        @("handoff_ref: $handoff", 'handoff_ref: docs/ai/missing.md', 'TASK handoff_ref file is missing'),
        @("handoff_ref: $handoff", 'handoff_ref: ../missing.md', 'TASK handoff_ref must be a safe repository-relative path')
    )) {
        Write-Fixture $legacyPath ($legacy.Replace($variant[0], $variant[1]))
        Assert-Validation $variant[1] $variant[2]
    }
    Write-Fixture $legacyPath ($legacy -replace '(?m)^task_id:[^\r\n]*\r?\n', '')
    Assert-Validation 'legacy missing task_id' 'TASK frontmatter format is unrecognized'
    Write-Fixture 'docs/ai/tasks/TASK-099.md' ($legacy.Replace('task_id: TASK-020', "task_id: TASK-099`ntitle: Legacy title`nbranch: work/TASK-099"))
    Write-Fixture $legacyPath $legacy
    Assert-Validation 'legacy format with a higher number' 'active_tasks=0' -Pass
    Write-Output "TASK format contract passed: $checks cases."
} finally {
    if (Test-Path -LiteralPath $fixture -PathType Container) {
        $resolved = (Resolve-Path -LiteralPath $fixture).Path
        if (-not $resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or
            (Split-Path -Leaf $resolved) -cnotmatch '\Apfp-task-formats-[a-f0-9]{32}\z') {
            throw "unsafe fixture cleanup path: $resolved"
        }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
