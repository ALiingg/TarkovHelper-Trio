$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    function Invoke-Checked([string] $Executable, [string[]] $Arguments) {
        & $Executable @Arguments
        if ($LASTEXITCODE -ne 0) { throw "$Executable $Arguments failed ($LASTEXITCODE)" }
    }
    $project = 'src/TarkovHelper.csproj'
    $tests = 'tests/Trio.Tests.csproj'
    Invoke-Checked 'dotnet' @('restore', $tests, '--locked-mode')
    Invoke-Checked 'dotnet' @('build', $tests, '-c', 'Release', '--no-restore')
    Invoke-Checked 'dotnet' @('run', '--project', $tests, '-c', 'Release', '--no-build')
    Get-ChildItem 'src/web/js' -Filter '*.js' -File | ForEach-Object {
        Invoke-Checked 'node' @('--check', $_.FullName)
    }
    Invoke-Checked 'node' @('--test', 'tests/modes.test.mjs')
    Invoke-Checked 'dotnet' @('publish', $project, '-c', 'Release', '--no-restore', '-o', 'artifacts/app')
    $required = @(
        'TarkovHelper.Trio.exe', 'TarkovHelper.Trio.dll', 'Microsoft.Web.WebView2.Wpf.dll',
        'runtimes/win-x64/native/WebView2Loader.dll', 'web/index.html', 'web/js/main.js',
        'web/css/app.css', 'web/vendor/leaflet/leaflet.js', 'web/vendor/leaflet/LICENSE'
    )
    foreach ($file in $required) {
        if (!(Test-Path -LiteralPath "artifacts/app/$file" -PathType Leaf)) { throw "Missing $file" }
    }
    Write-Host 'PASS: release files in artifacts/app'
} finally {
    Pop-Location
}
