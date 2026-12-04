param(
    [Parameter(Mandatory)]
    [ValidateSet('x64', 'arm64')]
    [string] $Architecture
)

$ErrorActionPreference = 'Stop'
$scratch = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [System.IO.Path]::GetTempPath() }
$root = Join-Path $scratch ('theia-nsis-smoke-' + [Guid]::NewGuid())
$installDir = Join-Path $root 'installed'
$profileDir = Join-Path $root 'profile'
$app = $null

New-Item -ItemType Directory -Path $root | Out-Null
try {
    foreach ($version in @('0.1.0', '0.1.1')) {
        $output = Join-Path $root $version
        $builderArgs = @(
            '--win', 'nsis', "--$Architecture", '--publish', 'never',
            "-c.directories.output=$output", "-c.extraMetadata.version=$version",
            '-c.appId=com.theia.update-smoke', '-c.win.signAndEditExecutable=false', '-c.nsis.runAfterFinish=false'
        )
        pnpm --dir apps/electron exec electron-builder @builderArgs
        if ($LASTEXITCODE -ne 0) { throw "Could not package Theia $version for $Architecture." }

        $installer = @(Get-ChildItem -LiteralPath $output -File -Filter '*.exe')
        if ($installer.Count -ne 1) { throw "Expected exactly one NSIS installer for Theia $version." }
        $bundle = @(Get-ChildItem -LiteralPath $output -File -Recurse -Filter 'app.asar')
        if ($bundle.Count -ne 1) { throw "Expected exactly one packaged app bundle for Theia $version." }

        # NSIS takes the unquoted install path from the final /D argument.
        $setup = Start-Process -FilePath $installer[0].FullName -ArgumentList "/S /D=$installDir" -Wait -PassThru
        if ($setup.ExitCode -ne 0) { throw "Theia $version setup exited with code $($setup.ExitCode)." }

        $installedBundle = Join-Path $installDir 'resources/app.asar'
        if ((Get-FileHash -LiteralPath $installedBundle).Hash -ne (Get-FileHash -LiteralPath $bundle[0].FullName).Hash) {
            throw "The installed bundle does not match Theia $version."
        }
    }

    $profileArg = '--user-data-dir="{0}"' -f $profileDir
    $app = Start-Process -FilePath (Join-Path $installDir 'Theia.exe') -ArgumentList $profileArg -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        Start-Sleep -Milliseconds 250
        $app.Refresh()
        if ($app.HasExited) { throw "The upgraded Theia exited with code $($app.ExitCode)." }
    } until ($app.MainWindowHandle -ne [IntPtr]::Zero -or [DateTime]::UtcNow -ge $deadline)
    if ($app.MainWindowHandle -eq [IntPtr]::Zero) { throw 'The upgraded Theia did not open a window.' }
    Write-Output "PASS: unsigned NSIS upgraded Theia from 0.1.0 to 0.1.1 and opened the updated app on $Architecture"
}
finally {
    if ($app -and -not $app.HasExited) {
        Stop-Process -Id $app.Id -Force
        $app.WaitForExit()
    }
    Remove-Item -LiteralPath $root -Recurse -Force
}
