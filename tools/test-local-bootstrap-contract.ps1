[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$shell = (Get-Process -Id $PID).Path
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$scratch = Join-Path $temp ('pfp-local-bootstrap-' + [guid]::NewGuid().ToString('N'))
$files = @('AGENTS.md', 'docs/ai/PROJECT.md')
$smoke = 'tools/test-shared2-bootstrap-smoke.ps1'
$validator = 'tools/validate-ai-governance.ps1'

function Invoke-Smoke([string]$Project, [int]$ExpectedCode, [string]$Diagnostic) {
    $ErrorActionPreference = 'Continue' # 5.1 wraps native stderr as ErrorRecords.
    $output = @(& $shell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $Project $smoke) -LocalBootstrap 2>&1)
    $code = $LASTEXITCODE
    if ($code -ne $ExpectedCode -or -not (($output -join [Environment]::NewLine).Contains($Diagnostic))) {
        throw "Expected exit $ExpectedCode and '$Diagnostic', got exit $($code): $($output -join ' ')"
    }
    Write-Output "exit $code - $Diagnostic"
}

Invoke-Smoke $root 0 'AI governance validation passed'
$common = '\[Osato-Gasu/ai-dev-workflow\]\(https://github\.com/Osato-Gasu/ai-dev-workflow\)'
$old = '\u65e2\u5b58task\u3068shared\u306e\u7d4c\u8def'
$current = '\u65b0\u898f\u958b\u767aai-dev-workflow'
$cases = @(
    ,@(0, $common, '', 'current entry omits new common workflow route')
    ,@(0, $common, '[Osato-Gasu/ai-dev-workflow](https://github.com/Osato-Gasu/shared)', 'current entry omits new common workflow route')
    ,@(0, '\x60RULES\.md\x60', ' RULES.old', 'current entry omits same-SHA common rules read')
    ,@(0, $old, [regex]::Unescape($current), 'current entry has an invalid section for existing TASK/Shared route')
    ,@(0, $current, [regex]::Unescape($old), 'current entry has an invalid section for current Project conditions')
    ,@(0, $current, [regex]::Unescape('\u30ed\u30fc\u30ab\u30ebcodex\u306e\u65b0\u898f\u958b\u767a'), 'current entry has an invalid section for current Project conditions')
    ,@(0, '(?m)^4\. [^\r\n]+', ('$0' + [Environment]::NewLine + '5. [Old route](docs/ai/PROJECT.md#' + [regex]::Unescape('\u30ed\u30fc\u30ab\u30ebcodex\u306e\u65b0\u898f\u958b\u767a') + ')'), 'current entry requires exactly steps 1 through 4 in order')
    ,@(0, '\u8aad\u307f\u53d6\u308a\u306b\u9650\u308b\u3002', [regex]::Unescape('\u8aad\u307f\u53d6\u308a\u306b\u9650\u308b\u5fc5\u8981\u306f\u306a\u3044\u3002'), 'current entry omits new common workflow route')
    ,@(0, '\u8a18\u9332\u3057\u305f\u7248\u30fb\u62c5\u5f53\u30fb\u8a31\u53ef\u3092\u7167\u5408\u3059\u308b', '', 'current entry omits recorded TASK route')
    ,@(0, '\]\(docs/ai/PROJECT\.md\)', '](docs/ai/OTHER.md)', 'current entry omits Project owner')
    ,@(0, '\]\(docs/product/\)', '](docs/ai/)', 'current entry omits product owner')
    ,@(1, '(?m)^4\. \*\*Data preservation\*\*[^\r\n]+', '', 'current product invariants omit Data preservation')
    ,@(1, 'docs/product/REVIEW_POLICY\.md', 'docs/ai/REVIEW_POLICY.md', 'current product invariants omit the review policy owner')
)

if (Test-Path -LiteralPath $scratch) { throw 'Fixture directory already exists.' }
[IO.Directory]::CreateDirectory($scratch) | Out-Null
try {
    foreach ($relative in ($files + $smoke + $validator)) {
        $destination = Join-Path $scratch $relative
        [IO.Directory]::CreateDirectory((Split-Path -Parent $destination)) | Out-Null
        Copy-Item -LiteralPath (Join-Path $root $relative) -Destination $destination
    }
    # A valid entry still fails when the real validator rejects this incomplete copy.
    Invoke-Smoke $scratch 1 'canonical governance validation failed'
    foreach ($case in $cases) {
        $destination = Join-Path $scratch $files[$case[0]]
        $original = [IO.File]::ReadAllText($destination)
        $change = [regex]::new([string]$case[1])
        if ($change.Matches($original).Count -ne 1) { throw "Expected exactly one mutation target: $($case[1])" }
        try {
            [IO.File]::WriteAllText($destination, $change.Replace($original, [string]$case[2], 1))
            Invoke-Smoke $scratch 1 $case[3]
        } finally {
            Copy-Item -LiteralPath (Join-Path $root $files[$case[0]]) -Destination $destination -Force
        }
    }
} finally {
    if ((Split-Path -Parent (Resolve-Path -LiteralPath $scratch).Path) -cne $temp.TrimEnd('\','/')) {
        throw 'Fixture resolved outside its expected parent.'
    }
    Remove-Item -LiteralPath $scratch -Recurse -Force
}
Write-Output "Local bootstrap contract passed ($($cases.Count) entry mutations and canonical validator rejection)."
