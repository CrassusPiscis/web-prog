param([switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$demoRoot = Join-Path $repo 'tmp/csr-demo'
$frontend = Join-Path $demoRoot 'frontend'
if (-not (Test-Path -LiteralPath (Join-Path $frontend 'package.json'))) {
    New-Item -ItemType Directory -Force -Path $demoRoot | Out-Null
    $archive = Join-Path $repo 'tmp/csr-demo-source.zip'
    git -C $repo archive --format=zip "--output=$archive" 8be285f frontend
    if ($LASTEXITCODE -ne 0) { throw 'Could not extract lab4 snapshot' }
    Expand-Archive -LiteralPath $archive -DestinationPath $demoRoot -Force
}
Push-Location $frontend
try {
    if (-not (Test-Path -LiteralPath 'node_modules/vite')) {
        npm.cmd ci
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    }
    $config = Join-Path $repo '.env'
    if (Test-Path -LiteralPath $config) {
        $backendLine = Get-Content -LiteralPath $config | Where-Object { $_ -match '^BACKEND_PORT=' } | Select-Object -First 1
        if ($backendLine) {
            $port = ($backendLine -split '=', 2)[1].Trim()
            if ($port -match '^\d+$') { $env:API_PROXY_TARGET = "http://127.0.0.1:$port" }
        }
    }
    if (-not $PrepareOnly) {
        Write-Host 'CSR: http://localhost:5173 | SSR: http://localhost:8080'
        Write-Host 'Keep this terminal open. Ctrl+C stops CSR only.'
        npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
    }
} finally { Pop-Location }
