param(
    [Parameter(Mandatory)][string] $Installer,
    [Parameter(Mandatory)][string] $InstallerSha256,
    [Parameter(Mandatory)][string] $AppPath,
    [Parameter(Mandatory)][string] $BundleSha256,
    [uint32] $AppProcessId,
    [string] $ProfileDir,
    [string] $HandoffFile,
    [string] $PendingFile
)

$ErrorActionPreference = 'Stop'
$installDir = Split-Path -Parent $AppPath
$bundle = Join-Path $installDir 'resources/app.asar'
$backup = Join-Path (Split-Path -Parent $installDir) ('.theia-update-backup-' + [Guid]::NewGuid())

if ((Get-FileHash -LiteralPath $Installer).Hash -ne $InstallerSha256) {
    throw 'The cached NSIS installer does not match the verified update.'
}
if (-not (Test-Path -LiteralPath $bundle -PathType Leaf)) {
    throw 'Theia is missing its installed app bundle.'
}
if ($AppProcessId) {
    $previous = Get-Process -Id $AppProcessId -ErrorAction SilentlyContinue
    if ($HandoffFile) { New-Item -ItemType File -Path $HandoffFile | Out-Null }
    if ($previous -and -not $previous.WaitForExit(30000)) {
        throw 'Theia did not close before installation.'
    }
    if ($HandoffFile) {
        Remove-Item -LiteralPath $HandoffFile, $PSCommandPath -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath (Split-Path -Parent $HandoffFile) -ErrorAction SilentlyContinue
    }
}

function Start-Theia {
    if ($ProfileDir) {
        return Start-Process -FilePath $AppPath -ArgumentList ('--user-data-dir="{0}"' -f $ProfileDir) -PassThru
    }
    return Start-Process -FilePath $AppPath -PassThru
}

$replacement = $null
try {
    Copy-Item -LiteralPath $installDir -Destination $backup -Recurse
} catch {
    $failure = $_
    Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
    $previous = Start-Theia
    return @{ ProcessId = $previous.Id; Installed = $false; Error = $failure.Exception.Message }
}

try {
    if ((Get-FileHash -LiteralPath $Installer).Hash -ne $InstallerSha256) {
        throw 'The cached NSIS installer changed before launch.'
    }
    $setup = Start-Process -FilePath $Installer -ArgumentList "/S /D=$installDir" -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "Update setup exited with code $($setup.ExitCode)." }
    if ((Get-FileHash -LiteralPath $bundle).Hash -ne $BundleSha256) {
        throw 'The installed app bundle does not match the verified update.'
    }

    $env:THEIA_NSIS_UPDATE_RELAUNCH = '1'
    try { $replacement = Start-Theia } finally { Remove-Item Env:THEIA_NSIS_UPDATE_RELAUNCH }
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        Start-Sleep -Milliseconds 250
        $replacement.Refresh()
        if ($replacement.HasExited) { throw "The updated app exited with code $($replacement.ExitCode)." }
    } until ($replacement.MainWindowHandle -ne [IntPtr]::Zero -or [DateTime]::UtcNow -ge $deadline)
    if ($replacement.MainWindowHandle -eq [IntPtr]::Zero) { throw 'The updated app did not open a window.' }
} catch {
    $failure = $_
    if ($replacement -and -not $replacement.HasExited) {
        Stop-Process -Id $replacement.Id -Force
        $replacement.WaitForExit()
    }
    if (Test-Path -LiteralPath $installDir) {
        Remove-Item -LiteralPath $installDir -Recurse -Force
    }
    Move-Item -LiteralPath $backup -Destination $installDir
    $previous = Start-Theia
    # The caller can use the result to inspect the recovery process and report the failed attempt.
    return @{ ProcessId = $previous.Id; Installed = $false; Error = $failure.Exception.Message }
}

Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
if ($PendingFile) { Remove-Item -LiteralPath $PendingFile -Force -ErrorAction SilentlyContinue }
return @{ ProcessId = $replacement.Id; Installed = $true }
