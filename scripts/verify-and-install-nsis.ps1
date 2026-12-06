param(
  [switch]$Install
)

$ErrorActionPreference = "Stop"

$apps = @(
  @{ Id = "downex";     Name = "Downex";     File = "DownexSetup.exe" },
  @{ Id = "cp";         Name = "CP Engine";  File = "cpsetup.exe" },
  @{ Id = "ble";        Name = "BLE";        File = "BleSetup.exe" },
  @{ Id = "scheduleme"; Name = "ScheduleMe"; File = "SmSetup.exe" },
  @{ Id = "gpn";        Name = "GPN Notes";  File = "GpnSetup.exe" },
  @{ Id = "send2me";    Name = "Send2Me";    File = "Send2MeSetup.exe" }
)

$baseDir = "C:\GITHUB\all-base-app"
$allOk = $true

Write-Host "=== Gaurav's PC Suite — NSIS Installer Verification ===" -ForegroundColor Cyan

foreach ($app in $apps) {
  $path = Join-Path $baseDir $app.File
  if (-not (Test-Path $path)) {
    Write-Host "[MISSING] $($app.Name) ($($app.File))" -ForegroundColor Red
    $allOk = $false
    continue
  }

  $item = Get-Item $path
  $bytes = [System.IO.File]::ReadAllBytes($path)
  $isPE = $bytes.Length -ge 2 -and $bytes[0] -eq 0x4D -and $bytes[1] -eq 0x5A
  $headAscii = [System.Text.Encoding]::ASCII.GetString($bytes[0..([Math]::Min(131072, $bytes.Length) - 1)])
  $isNsis = $headAscii -match "Nullsoft"
  $mb = [math]::Round($item.Length / 1MB, 2)

  if ($isPE -and $isNsis) {
    Write-Host "[OK] $($app.Name) | $($app.File) | $mb MB | PE=True | NSIS=True" -ForegroundColor Green
  } else {
    Write-Host "[WARN] $($app.Name) | $($app.File) | $mb MB | PE=$isPE | NSIS=$isNsis" -ForegroundColor Yellow
    $allOk = $false
  }

  if ($Install -and $isPE -and $isNsis) {
    Write-Host "  -> Installing $($app.Name) silently in background (/S /UPDATE)..." -ForegroundColor DarkGray
    $proc = Start-Process -FilePath $path -ArgumentList "/S", "/UPDATE" -WindowStyle Hidden -Wait -PassThru
    if ($proc.ExitCode -eq 0) {
      Write-Host "  -> Installed $($app.Name) (ExitCode 0)" -ForegroundColor Green
    } else {
      Write-Host "  -> Failed $($app.Name) (ExitCode $($proc.ExitCode))" -ForegroundColor Red
      $allOk = $false
    }
  }
}

if (-not $allOk) {
  exit 1
}
