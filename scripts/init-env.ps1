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
    foreach ($key in @('REALTIME_SERVICE_TOKEN', 'FINAL_JWT_SECRET', 'FINAL_SERVICE_TOKEN')) {
        if ($existing -notmatch "(?m)^${key}=[^\r\n]+") {
            $existing = $existing -replace "(?m)^${key}=.*\r?\n?", ''
            $existing = $existing.TrimEnd() + "`r`n$key=" + (New-RandomSecret 48) + "`r`n"
            Write-Output "Added $key"
        }
    }
    if ($existing -cne [System.IO.File]::ReadAllText($target)) {
        [System.IO.File]::WriteAllText($target, $existing, (New-Object System.Text.UTF8Encoding $false))
    }
    exit 0
}
$settings = @(
    'DB_USERNAME=postgres'
    ('DB_PASSWORD=' + (New-RandomSecret 24))
    ('JWT_SECRET=' + (New-RandomSecret 48))
    ('REALTIME_SERVICE_TOKEN=' + (New-RandomSecret 48))
    ('FINAL_JWT_SECRET=' + (New-RandomSecret 48))
    ('FINAL_SERVICE_TOKEN=' + (New-RandomSecret 48))
    'FINAL_RTC_IP=127.0.0.3'
    'JWT_ACCESS_EXPIRATION_MS=900000'
    'JWT_REFRESH_EXPIRATION_MS=604800000'
    'FINAL_FRONTEND_PORT=8082'
    'FINAL_BACKEND_PORT=8002'
    'BOOTSTRAP_ADMIN_USERNAME=admin'
    'BOOTSTRAP_ADMIN_EMAIL=admin@example.com'
    ('BOOTSTRAP_ADMIN_PASSWORD=' + (New-RandomSecret 18))
)
[System.IO.File]::WriteAllLines($target, $settings, (New-Object System.Text.UTF8Encoding $false))
Write-Output '.env created. Admin login: admin. Password: BOOTSTRAP_ADMIN_PASSWORD in .env.'
