param([switch]$CompanionOnly, [switch]$EditorsOnly, [switch]$IncludeReleases, [switch]$IncludeTrackLibrary, [switch]$IncludeOrganisation, [switch]$IncludeTimeline, [switch]$IncludeBackground, [switch]$AutopilotOnly, [string]$ScreenshotDirectory, [string]$Executable = 'target/release/soryphase.exe', [int]$BasePort = 9222)

$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$scratch = (New-Item -ItemType Directory -Path (Join-Path $workspace ('target\smoke-' + [guid]::NewGuid().ToString('N')))).FullName
$env:VESTIGE_DATA_DIR = Join-Path $scratch 'data'
$binary = (Resolve-Path (Join-Path $workspace $Executable)).Path
$env:SORYPHASE_EDITORS_ONLY = if ($EditorsOnly) { '1' } else { '0' }
$env:VESTIGE_SMOKE_RELEASES = if ($IncludeReleases) { '1' } else { '0' }
$env:VESTIGE_SMOKE_TRACKS = if ($IncludeTrackLibrary -or $IncludeOrganisation -or $IncludeTimeline) { '1' } else { '0' }
$env:VESTIGE_SMOKE_ORGANISATION = if ($IncludeOrganisation -or $IncludeTimeline) { '1' } else { '0' }
$env:VESTIGE_SMOKE_TIMELINE = if ($IncludeTimeline) { '1' } else { '0' }
$env:SORYPHASE_SMOKE_BACKGROUND = if ($IncludeBackground) { '1' } else { '0' }
$env:SORYPHASE_SMOKE_AUTOPILOT_ONLY = if ($AutopilotOnly) { '1' } else { '0' }
$env:SORYPHASE_SCREENSHOTS = $ScreenshotDirectory
if ($IncludeBackground) {
    Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class SoryphaseSmokeWindow {
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr window);
}
'@
}
function Invoke-DesktopSmoke([string]$Phase, [int]$Port) {
    $env:VESTIGE_SMOKE_PHASE = $Phase
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $scratch "webview-$Phase"
    $env:SORYPHASE_CDP_PORT = "$Port"
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port"
    $application = Start-Process -FilePath $binary -WindowStyle Hidden -PassThru
    try {
        $page = $null
        $deadline = [DateTime]::UtcNow.AddSeconds(45)
        while (!$page -and [DateTime]::UtcNow -lt $deadline) {
            if ($application.HasExited) { throw "Soryphase exited at startup ($($application.ExitCode))" }
            try { $page = (Invoke-RestMethod "http://127.0.0.1:$Port/json" -TimeoutSec 1) | Where-Object type -eq 'page' } catch {}
            if (!$page) { Start-Sleep -Milliseconds 400 }
        }
        if (!$page) { throw 'The desktop WebView2 test target did not start' }
        node (Join-Path $PSScriptRoot 'smoke-workflows.mjs') (Join-Path $scratch 'exports')
        if ($LASTEXITCODE -ne 0) { throw "Desktop smoke test failed ($LASTEXITCODE)" }
        if ($IncludeBackground -and !$AutopilotOnly -and $Phase -eq 'workflows') {
            $application.Refresh()
            $window = $application.MainWindowHandle
            if ($window -eq [IntPtr]::Zero -or !$application.CloseMainWindow()) { throw 'Could not send the native window close action' }
            $deadline = [DateTime]::UtcNow.AddSeconds(10)
            while ([SoryphaseSmokeWindow]::IsWindowVisible($window) -and [DateTime]::UtcNow -lt $deadline) {
                Start-Sleep -Milliseconds 200
            }
            if ($application.HasExited -or [SoryphaseSmokeWindow]::IsWindowVisible($window)) { throw 'Closing did not hide Soryphase to the tray' }
            $env:VESTIGE_SMOKE_PHASE = 'hidden'
            node (Join-Path $PSScriptRoot 'smoke-workflows.mjs') (Join-Path $scratch 'exports')
            if ($LASTEXITCODE -ne 0) { throw "Tray smoke test failed ($LASTEXITCODE)" }
        }
    } finally {
        if (!$application.HasExited) { Stop-Process -Id $application.Id }
        $application.WaitForExit()
    }
}

Push-Location $workspace
try {
    if ($CompanionOnly) {
        Invoke-DesktopSmoke 'companion-seed' $BasePort
        Invoke-DesktopSmoke 'companion' ($BasePort + 1)
        Invoke-DesktopSmoke 'companion-restart' ($BasePort + 2)
        return
    }
    Invoke-DesktopSmoke 'workflows' $BasePort
    if ($EditorsOnly) { Invoke-DesktopSmoke 'queue-restart' ($BasePort + 1) }
    if (!$AutopilotOnly -and !$EditorsOnly) { Invoke-DesktopSmoke 'restart' ($BasePort + 1) }
} finally {
    Pop-Location
}
