# Windows x64. No elevated Windows account or changes to PATH are needed.
[CmdletBinding()]
param(
    [string] $RuntimeDir = (Join-Path $env:LOCALAPPDATA 'KhuzoeChronicle\Media'),
    [ValidateSet('base','small')][string] $Model = 'base'
)
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitOperatingSystem) { throw 'Occorre Windows a 64 bit.' }
$root = (New-Item -ItemType Directory -Force -Path $RuntimeDir).FullName
$work = (New-Item -ItemType Directory -Path (Join-Path $root ("download-" + [guid]::NewGuid().ToString('N')))).FullName

function Get-ChronicleArtifact([string] $Uri, [string] $Sha, [string] $Name) {
    $target = Join-Path $work $Name
    Write-Host "Scarico $Name"
    & curl.exe -fSL --silent --show-error --proto '=https' --proto-redir '=https' --connect-timeout 20 --retry 2 -o $target $Uri
    if ($LASTEXITCODE -ne 0) { throw "Download di $Name non riuscito." }
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $Sha) {
        throw "SHA256 di $Name non corrispondente. Installazione interrotta."
    }
    return $target
}

function Install-ChronicleTools([string] $Uri, [string] $Sha, [string] $Dest, [string[]] $Names) {
    $target = Join-Path $root $Dest
    if (Test-Path -LiteralPath (Join-Path $target $Names[0]) -PathType Leaf) { return }
    $archive = Get-ChronicleArtifact $Uri $Sha ($Dest + '.zip')
    $staging = Join-Path $work $Dest
    Expand-Archive -LiteralPath $archive -DestinationPath $staging
    $exe = Get-ChildItem -LiteralPath $staging -File -Recurse -Filter $Names[0] | Select-Object -First 1
    if (!$exe) { throw "Programma mancante nell'archivio $Dest." }
    New-Item -ItemType Directory -Path $target -Force | Out-Null
    Get-ChildItem -LiteralPath $exe.DirectoryName -File -Filter '*.dll' | Copy-Item -Destination $target -Force
    foreach ($name in $Names) {
        Copy-Item -LiteralPath (Join-Path $exe.DirectoryName $name) -Destination $target -Force
    }
    Get-ChildItem -LiteralPath $staging -Recurse -File -Filter 'LICENSE*' | Copy-Item -Destination $target -Force
}

try {
    Install-ChronicleTools 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip' 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b' 'whisper-b5907' @('whisper-cli.exe')
    Install-ChronicleTools 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip' 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd' 'ffmpeg-9.1' @('ffmpeg.exe')
    $sha = @{
        'base' = '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898'
        'small' = 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb'
    }
    $filename = "ggml-$Model-q5_1.bin"
    $modelPath = Join-Path $root $filename
    if (!(Test-Path -LiteralPath $modelPath -PathType Leaf)) {
        $download = Get-ChronicleArtifact "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$filename" $sha[$Model] $filename
        Move-Item -LiteralPath $download -Destination $modelPath
    } elseif ((Get-FileHash -LiteralPath $modelPath -Algorithm SHA256).Hash -ne $sha[$Model]) {
        throw "Il file esistente $modelPath ha un hash inatteso. Controllarlo prima di riprovare."
    }
    $voicePath = Join-Path $root 'ggml-silero-v6.2.0.bin'
    if (!(Test-Path -LiteralPath $voicePath)) {
        $download = Get-ChronicleArtifact 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin' '2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987' 'ggml-silero-v6.2.0.bin'
        Move-Item -LiteralPath $download -Destination $voicePath
    }
    Write-Host "Strumenti audio installati in $root"
    Write-Host "Modello $modelPath"
} finally {
    $resolved = (Resolve-Path -LiteralPath $work).ProviderPath
    if ((Split-Path -Parent $resolved) -eq $root -and (Split-Path -Leaf $resolved) -match '^download-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $resolved -Force -Recurse
    }
}
