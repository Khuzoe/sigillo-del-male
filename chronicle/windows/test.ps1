param([string]$OutputDirectory = (Split-Path $PSScriptRoot -Parent))

$ErrorActionPreference = 'Stop'
$file = Join-Path $OutputDirectory 'Khuzoe Chronicle.exe'
$application = [System.Reflection.Assembly]::LoadFile($file)
$server = $application.GetType('Khuzoe.Server', $true)
$url = 'http://127.0.0.1:47842/#' + ('a' * 64)
if (!$server::IsDashboard($url)) { throw 'URL locale scartato.' }
foreach ($invalid in @($url.Replace('127.0.0.1', 'example.com'), $url.Replace('47842', '1'), ($url + '&'), ($url + "`n"), $url.Substring(0, $url.Length - 1))) {
    if ($server::IsDashboard($invalid)) { throw 'URL esterno o non valido accettato.' }
}
Add-Type -AssemblyName System.Drawing
$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($file)
try {
    if (!$icon -or $icon.Width -lt 16) { throw 'Icona assente.' }
} finally { if ($icon) { $icon.Dispose() } }

# Check that the executable embeds the same PNG layers as the dashboard icon.
$ico = Join-Path $PSScriptRoot 'zoe-chronicle.ico'
& node.exe -e @'
const fs = require('node:fs'), assert = require('node:assert/strict');
const ico = fs.readFileSync(process.argv[1]), exe = fs.readFileSync(process.argv[2]);
const sizes = [];
for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const entry = 6 + 16 * i, size = ico[entry] || 256;
    const offset = ico.readUInt32LE(entry + 12);
    const layer = ico.subarray(offset, offset + ico.readUInt32LE(entry + 8));
    assert.equal(layer.readUInt32BE(16), size);
    assert.equal(layer.readUInt32BE(20), size);
    assert.ok(exe.includes(layer), 'Icona assente a ' + size + ' px');
    sizes.push(size);
}
assert.deepEqual(sizes, [16,20,24,32,40,48,64,96,128,256]);
'@ $ico $file
if ($LASTEXITCODE -ne 0) { throw 'Icona Windows diversa da quella del pannello.' }

# Exercise the compiled child-process wrapper only. Do not start the tray,
# write to the registry, open the browser or connect to a real service.
$fixture = Join-Path $PSScriptRoot 'fixtures'
$child = $server::new([string]$fixture)
try {
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    while (!$child.Dashboard -and !$child.Stopped -and $timer.Elapsed.TotalSeconds -lt 10) {
        Start-Sleep -Milliseconds 50
    }
    if ($child.Dashboard -ne $url) { throw 'Avvio server simulato fallito.' }
    $child.Stop()
    $timer.Restart()
    while (!$child.Stopped -and $timer.Elapsed.TotalSeconds -lt 10) {
        Start-Sleep -Milliseconds 50
    }
    if (!$child.Stopped -or $child.Problem -notlike '*47842*') { throw 'Verifica arresto o diagnostica fallita.' }
} finally { $child.Dispose() }
Write-Output 'OK - icona, URL locale, avvio nascosto, arresto via stdin e diagnostica.'
