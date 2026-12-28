$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $version = ([xml](Get-Content -Raw -Encoding UTF8 src/TarkovHelper.csproj)).Project.PropertyGroup.Version
    if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected stable X.Y.Z version' }
    $id = 'ALiingg.TarkovHelper.Trio'
    $output = "artifacts/releases/$version"
    $inputDir = "artifacts/staging/$([guid]::NewGuid().ToString('N'))"
    if (Test-Path $output) { throw "Release directory already exists: $output" }
    & ./scripts/check.ps1
    dotnet tool restore
    if ($LASTEXITCODE) { throw 'Could not restore packaging tools' }
    dotnet publish src/TarkovHelper.csproj -c Release --no-restore -o $inputDir -p:DebugType=None -p:DebugSymbols=false
    if ($LASTEXITCODE) { throw 'Publish failed' }
    dotnet vpk pack --packId $id --packVersion $version --packAuthors ALiingg `
        --packTitle 'Tarkov Helper Trio' --mainExe TarkovHelper.Trio.exe --packDir $inputDir `
        --runtime win-x64 --framework net10-x64-desktop,webview2 --outputDir $output
    if ($LASTEXITCODE) { throw 'Packaging failed' }
    $assets = (Get-Content -Raw -Encoding UTF8 "$output/releases.win.json" | ConvertFrom-Json).Assets
    $name = "$id-$version-full.nupkg"
    if ($assets.Count -ne 1 -or $assets[0].FileName -ne $name -or
        $assets[0].SHA256 -ne (Get-FileHash "$output/$name" -Algorithm SHA256).Hash -or
        !(Test-Path "$output/$id-win-Setup.exe")) { throw 'Invalid release assets' }
    dotnet run --project tests/Trio.Tests.csproj -c Release --no-build -- $output
    if ($LASTEXITCODE) { throw 'Update tests failed' }
    Write-Host "Verified $output"
} finally {
    Pop-Location
}
