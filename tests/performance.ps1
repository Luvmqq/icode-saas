# Run from the repository root. All data stays in a dedicated disposable Compose project.
param([string]$ImagePrefix = 'icode-v2', [switch]$SkipLoad)
$ErrorActionPreference = 'Stop'
function Test-PerfExitCode {
    if ($LASTEXITCODE -ne 0) { throw "Performance stage failed with exit code $LASTEXITCODE" }
}
$project = "icode-perf"
$existing = docker container ls --filter "label=com.docker.compose.project=$project" -a -q
Test-PerfExitCode
$existingData = docker volume ls --filter "label=com.docker.compose.project=$project" -q
Test-PerfExitCode
if ($existing -or $existingData) { throw "Use a clean icode-perf project and empty test volume." }
$compose = @("compose", "-p", $project, "-f", "compose.yaml", "-f", "tests/performance.yaml")
$previousPort = $env:WEB_PORT
try {
    $env:WEB_PORT = '18197'
    foreach ($name in @("api", "web")) {
        docker image tag "$ImagePrefix-$name" "$project-$name"
        Test-PerfExitCode
    }
    docker @compose up -d --no-build --wait
    Test-PerfExitCode
    $stages = @("recovery", "contention")
    if (!$SkipLoad) { $stages += "load" }
    foreach ($stage in $stages) {
        node tests/performance.mjs $stage
        Test-PerfExitCode
    }
} finally {
    $env:WEB_PORT = $previousPort
    docker @compose down --volumes
}
