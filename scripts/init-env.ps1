$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$target = Join-Path $projectRoot '.env'
function New-RandomSecret {
    param([int]$Length = 32)
    $bytes = New-Object byte[] $Length
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
    return [Convert]::ToBase64String($bytes)
}
if (Test-Path -LiteralPath $target) {
    $existing = [System.IO.File]::ReadAllText($target)
    if ($existing -notmatch '(?m)^REALTIME_SERVICE_TOKEN=.+') {
        $existing = $existing -replace '(?m)^REALTIME_SERVICE_TOKEN=.*\r?\n?', ''
        $existing = $existing.TrimEnd() + "`r`nREALTIME_SERVICE_TOKEN=" + (New-RandomSecret 48) + "`r`n"
        [System.IO.File]::WriteAllText($target, $existing, (New-Object System.Text.UTF8Encoding $false))
        Write-Output 'Added REALTIME_SERVICE_TOKEN; existing credentials preserved.'
    } else { Write-Output '.env already configured; no changes made.' }
    exit 0
}
$settings = @(
    'DB_USERNAME=postgres'
    ('DB_PASSWORD=' + (New-RandomSecret 24))
    ('JWT_SECRET=' + (New-RandomSecret 48))
    ('REALTIME_SERVICE_TOKEN=' + (New-RandomSecret 48))
    'RTC_PUBLIC_IP=127.0.0.1'
    'JWT_ACCESS_EXPIRATION_MS=900000'
    'JWT_REFRESH_EXPIRATION_MS=604800000'
    'FRONTEND_PORT=8080'
    'BACKEND_PORT=8000'
    'BOOTSTRAP_ADMIN_USERNAME=admin'
    'BOOTSTRAP_ADMIN_EMAIL=admin@example.com'
    ('BOOTSTRAP_ADMIN_PASSWORD=' + (New-RandomSecret 18))
)
[System.IO.File]::WriteAllLines($target, $settings, (New-Object System.Text.UTF8Encoding $false))
Write-Output '.env created. Admin login: admin. Password: BOOTSTRAP_ADMIN_PASSWORD in .env.'
