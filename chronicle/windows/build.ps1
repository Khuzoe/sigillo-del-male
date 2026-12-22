param(
    [string]$OutputDirectory = (Split-Path $PSScriptRoot -Parent),
    [string]$PortraitPath
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$compiler = Join-Path ([System.Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
$source = Join-Path $PSScriptRoot 'Chronicle.cs'
$output = Join-Path $OutputDirectory 'Khuzoe Chronicle.exe'
$dashboardIcon = Join-Path $PSScriptRoot 'zoe-chronicle.ico'

function Build-ChronicleApplication([string]$IconPath) {
    & $compiler /nologo /target:winexe /platform:anycpu /optimize+ /codepage:65001 /warnaserror+ "/win32icon:$IconPath" "/out:$output" /reference:System.Drawing.dll /reference:System.Windows.Forms.dll $source
    if ($LASTEXITCODE -ne 0) { throw 'Compilazione non riuscita.' }
    Write-Output "Creato $output"
}

# Build from the same multi-size icon served by the dashboard on a clean checkout.
if (!$PortraitPath) {
    Build-ChronicleApplication $dashboardIcon
    return
}

$icon = Join-Path $PSScriptRoot ([guid]::NewGuid().ToString() + '.ico')

function New-ChronicleIconLayer([System.Drawing.Image]$Portrait, [int]$Size) {
    $image = [System.Drawing.Bitmap]::new($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($image)
    $attributes = [System.Drawing.Imaging.ImageAttributes]::new()
    $memory = [System.IO.MemoryStream]::new()
    try {
        # Render each Windows size from the complete square Discord portrait.
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
        $attributes.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
        $rect = [System.Drawing.Rectangle]::new(0, 0, $Size, $Size)
        $graphics.DrawImage($Portrait, $rect, 0, 0, $Portrait.Width, $Portrait.Height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)
        $image.Save($memory, [System.Drawing.Imaging.ImageFormat]::Png)
        return ,$memory.ToArray()
    } finally {
        foreach ($item in $memory, $attributes, $graphics, $image) { $item.Dispose() }
    }
}

$portrait = [System.Drawing.Image]::FromFile((Get-Item -LiteralPath $PortraitPath).FullName)
try {
    if ($portrait.Width -ne $portrait.Height -or $portrait.Width -lt 256) { throw 'Usa il ritratto quadrato di Zoe da almeno 256 px.' }
    $sizes = @(16, 20, 24, 32, 40, 48, 64, 96, 128, 256)
    $writer = [System.IO.BinaryWriter]::new([System.IO.File]::Open($icon, [System.IO.FileMode]::CreateNew))
    try {
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]$sizes.Count)
        $offset = 6 + 16 * $sizes.Count
        $layers = foreach ($size in $sizes) {
            $png = New-ChronicleIconLayer $portrait $size
            $writer.Write([byte]($size % 256))
            $writer.Write([byte]($size % 256))
            $writer.Write([uint16]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([uint32]$png.Length)
            $writer.Write([uint32]$offset)
            $offset += $png.Length
            ,$png
        }
        foreach ($layer in $layers) { $writer.Write([byte[]]$layer) }
    } finally { $writer.Dispose() }

    Build-ChronicleApplication $icon
    Copy-Item -LiteralPath $icon -Destination $dashboardIcon -Force
} finally {
    $portrait.Dispose()
    if (Test-Path -LiteralPath $icon) { Remove-Item -LiteralPath $icon }
}
