<#
  Packages ClaudeTV into a signed .wgt and (optionally) installs it on the TV.
  Needs Tizen Studio with the Samsung TV + Samsung Certificate extensions (see README.md).

  .\build.ps1                               # build only  -> build\ClaudeTV.wgt
  .\build.ps1 -TvIp 192.168.1.50            # build, install, launch
  .\build.ps1 -TvIp 192.168.1.50 -Profile MyTV
#>
param(
  [string]$TvIp = "",
  [string]$Profile = "TV",          # security profile name from Tizen Certificate Manager
  [string]$TizenHome = ""           # Tizen Studio folder, if not C:\tizen-studio
)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

# ---- find the Tizen CLI ----
$candidates = @($TizenHome, $env:TIZEN_STUDIO, "C:\tizen-studio", "D:\tizen-studio", "$env:USERPROFILE\tizen-studio") | Where-Object { $_ }
$tizen = $null; $sdb = $null
foreach ($c in $candidates) {
  if (Test-Path "$c\tools\ide\bin\tizen.bat") { $tizen = "$c\tools\ide\bin\tizen.bat"; $sdb = "$c\tools\sdb.exe"; break }
}
if (-not $tizen) { throw "Tizen Studio not found. Install it (README step 1) or pass -TizenHome <folder>." }
Write-Host "Using $tizen"

# ---- stage only the app files (keeps test/ and this script off the TV) ----
$build = Join-Path $here "build"
$stage = Join-Path $build "app"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force $stage | Out-Null
foreach ($item in @("config.xml", "index.html", "icon.png", "css", "js")) {
  Copy-Item -Recurse (Join-Path $here $item) $stage
}
# Bundled free channels (only the playlist, not the check report/results)
$free = Join-Path $here "free\free-tv.m3u"
if (Test-Path $free) {
  New-Item -ItemType Directory -Force (Join-Path $stage "free") | Out-Null
  Copy-Item $free (Join-Path $stage "free")
} else {
  Write-Warning "free\free-tv.m3u missing: run 'python tools\check_free_channels.py' to include free channels."
}

# ---- package + sign ----
& $tizen package -t wgt -s $Profile -- $stage
if ($LASTEXITCODE -ne 0) { throw "Packaging failed. Is the security profile '$Profile' created in Certificate Manager?" }
$wgt = Get-ChildItem $stage -Filter *.wgt | Select-Object -First 1
if (-not $wgt) { throw "No .wgt produced." }
$out = Join-Path $build "ClaudeTV.wgt"
Move-Item -Force $wgt.FullName $out
Write-Host "Built $out"

if (-not $TvIp) { Write-Host "Done. Pass -TvIp <address> to install on the TV."; exit 0 }

# ---- install + launch ----
$serial = "${TvIp}:26101"
& $sdb connect $TvIp
& $tizen install -n $out -s $serial
if ($LASTEXITCODE -ne 0) { throw "Install failed. See README > Troubleshooting." }
& $tizen run -p TvIptv0001.TvIptv -s $serial
Write-Host "Installed and launched on $TvIp"
