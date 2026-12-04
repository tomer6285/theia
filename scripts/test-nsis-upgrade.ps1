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
$appPath = Join-Path $installDir 'Theia.exe'
$installedBundle = Join-Path $installDir 'resources/app.asar'
$helper = Join-Path $PSScriptRoot '../apps/electron/resources/install-nsis-update.ps1'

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

        $expectedBundleHash = (Get-FileHash -LiteralPath $bundle[0].FullName).Hash
        if ($version -eq '0.1.0') {
            $setup = Start-Process -FilePath $installer[0].FullName -ArgumentList "/S /D=$installDir" -Wait -PassThru
            if ($setup.ExitCode -ne 0) { throw "Theia $version setup exited with code $($setup.ExitCode)." }
            $originalBundleHash = $expectedBundleHash
        } else {
            $updateArgs = @{
                Installer = $installer[0].FullName
                InstallerSha256 = (Get-FileHash -LiteralPath $installer[0].FullName).Hash
                AppPath = $appPath
                ProfileDir = $profileDir
            }
            $failed = & $helper @updateArgs -BundleSha256 ('0' * 64)
            $app = Get-Process -Id $failed.ProcessId
            if ($failed.Installed -or (Get-FileHash -LiteralPath $installedBundle).Hash -ne $originalBundleHash) {
                throw 'The installer did not restore the previous version after the failed update.'
            }
            Stop-Process -Id $app.Id -Force
            $app.WaitForExit()
            $app = $null
            $result = & $helper @updateArgs -BundleSha256 $expectedBundleHash
            $app = Get-Process -Id $result.ProcessId
            if (-not $result.Installed) { throw "The upgrade was rolled back: $($result.Error)" }
        }

        if ((Get-FileHash -LiteralPath $installedBundle).Hash -ne $expectedBundleHash) {
            throw "The installed bundle does not match Theia $version."
        }
    }

    Write-Output "PASS: unsigned NSIS rolled back a failed update, then upgraded and opened Theia 0.1.1 on $Architecture"
}
finally {
    if ($app -and -not $app.HasExited) {
        Stop-Process -Id $app.Id -Force
        $app.WaitForExit()
    }
    Remove-Item -LiteralPath $root -Recurse -Force
}
