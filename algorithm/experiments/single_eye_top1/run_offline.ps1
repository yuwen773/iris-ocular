[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $Python,
    [Parameter(Mandatory)] [string] $ImageRoot,
    [Parameter(Mandatory)] [string] $Artifacts,
    [Parameter(Mandatory)] [string] $CacheRoot
)

$ErrorActionPreference = 'Stop'
$env:TEMP = Join-Path $CacheRoot 'temp'
$env:TMP = $env:TEMP
$env:PIP_CACHE_DIR = Join-Path $CacheRoot 'pip'
$env:TORCH_HOME = Join-Path $CacheRoot 'torch'
$env:HF_HOME = Join-Path $CacheRoot 'huggingface'
$env:CUDA_CACHE_PATH = Join-Path $CacheRoot 'cuda-kernel'
New-Item -ItemType Directory -Force -Path $env:TEMP,$env:CUDA_CACHE_PATH | Out-Null
$runDir = Join-Path $Artifacts 'runs/first-comparison'
New-Item -ItemType Directory -Force -Path $runDir | Out-Null
$runner = Join-Path $PSScriptRoot 'run.py'
$arguments = @(
    '--manifest', (Join-Path $Artifacts 'manifest_reviewed.csv'),
    '--folds', (Join-Path $Artifacts 'fold_assignment_reviewed.csv'),
    '--review', (Join-Path $Artifacts 'duplicate_review.json'),
    '--weights', (Join-Path $Artifacts 'pretrained'),
    '--images', $ImageRoot,
    '--out', $runDir
)

& $Python -m pip freeze | Set-Content -LiteralPath (Join-Path $runDir 'requirements-freeze.txt')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
foreach ($stage in @('smoke', 'cv', 'holdout')) {
    & $Python -u $runner $stage @arguments
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
