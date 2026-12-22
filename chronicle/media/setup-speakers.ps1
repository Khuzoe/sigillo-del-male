# Optional. Run once after accepting the Community-1 terms on Hugging Face.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string] $Python,
    [string] $RuntimeDir = (Join-Path $env:LOCALAPPDATA 'KhuzoeChronicle\Media')
)
$ErrorActionPreference = 'Stop'
$runtime = (New-Item -ItemType Directory -Force -Path $RuntimeDir).FullName
$venv = Join-Path $runtime 'pyannote-env'
$pythonExe = Join-Path $venv 'Scripts\python.exe'
$modelPath = Join-Path $runtime 'community-1'
$env:PYANNOTE_METRICS_ENABLED = '0'
$env:HF_HUB_DISABLE_TELEMETRY = '1'
if (!(Test-Path -LiteralPath $pythonExe)) {
    & $Python -I -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw 'Creazione ambiente Python non riuscita.' }
}
& $pythonExe -I -m pip install 'pyannote.audio>=4,<5' 'huggingface_hub>=0.35,<2'
if ($LASTEXITCODE -ne 0) { throw 'Installazione di pyannote non riuscita.' }
# getpass keeps the token out of command history, config and process args.
$install = @'
from getpass import getpass
from huggingface_hub import snapshot_download
import sys
snapshot_download(repo_id='pyannote/speaker-diarization-community-1', local_dir=sys.argv[1],
                  token=getpass('Token Hugging Face per il download di Community-1: '))
'@
& $pythonExe -I -c $install $modelPath
if ($LASTEXITCODE -ne 0) { throw 'Download non riuscito. Verifica le condizioni del modello e il permesso di lettura.' }
& $pythonExe -I (Join-Path $PSScriptRoot 'speakers.py') --check
if ($LASTEXITCODE -ne 0) { throw 'Controllo di pyannote non riuscito.' }
Write-Host "Python locale $pythonExe"
Write-Host "Modello locale $modelPath"
