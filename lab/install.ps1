# Windows-only checks for the dedicated, silent QA installer. No shell protocol.
param([ValidateSet("0.3.0","0.3.1","0.3.2","uninstall")][string]$Version)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..\distribution").Path
$target = Join-Path $root 'installed'
$name = "HSL F3 QA 9d287"
$protocol = 'HKCU:\Software\Classes\highscoreleague\shell\open\command'
$before = (Get-ItemProperty -LiteralPath $protocol -ErrorAction SilentlyContinue).'(default)'
$reg = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\3f8fdcd9-61bc-4ac2-95ac-387a3559d287'
$record = Get-ItemProperty -LiteralPath $reg -ErrorAction SilentlyContinue
if ($record -and ($record.DisplayName -notlike "$name*" -or $record.UninstallString -notlike "*$target\*")) {throw 'Unexpected QA uninstall registration'}
if ((Test-Path $target) -and !$record -and !(Test-Path "$target\$name.exe")) {
 $left = @(Get-ChildItem -LiteralPath $target -Force)
 if ((Get-Item -LiteralPath $target).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
     $left.Count -ne 1 -or $left[0].Name -ne "Uninstall $name.exe" -or $left[0].PSIsContainer) {throw 'Unexpected residue'}
 Rename-Item -LiteralPath $target -NewName ("uninstalled-"+[guid]::NewGuid())
}
if (Test-Path $target) {
 if ((Get-Item -LiteralPath $target).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or !(Test-Path "$target\$name.exe")) {throw 'Unsafe target'}
}
if (Get-Process -Name $name -ErrorAction SilentlyContinue) {throw 'QA application is running'}
if ($Version -eq 'uninstall') {
 $setup = Join-Path $target "Uninstall $name.exe"
 if (!$record) {throw 'Missing registration'}
 $argsList = @('/S',"_?=$target")
} else {
 $setup = Join-Path $root "isolated\$Version\qa-$Version.exe"
 $info = (Get-Item $setup).VersionInfo
 if ($info.ProductName -ne $name -or $info.ProductVersion -ne $Version) {throw 'Installer version mismatch'}
 $argsList = @('/S','/currentuser',"/D=$target")
}
$p = Start-Process -FilePath $setup -ArgumentList $argsList -WorkingDirectory $root -WindowStyle Hidden -PassThru -Wait
if ($p.ExitCode -ne 0) {throw "NSIS exit $($p.ExitCode)"}
if ($before -ne (Get-ItemProperty -LiteralPath $protocol -ErrorAction SilentlyContinue).'(default)') {throw 'Protocol changed'}
if ($Version -eq 'uninstall') {
 if ((Test-Path "$target\$name.exe") -or (Test-Path $reg)) {throw 'Uninstall incomplete'}
} else {
 if ((Get-Content "$target\f3-marker.txt") -ne $name) {throw 'QA marker missing'}
 $exe = Get-Item -LiteralPath "$target\$name.exe"
 if ($exe.VersionInfo.ProductVersion -ne "$Version.0") {throw 'Installed version mismatch'}
 foreach($file in @("$name.exe",'resources\app.asar','resources\mame\0.287\mame.exe')){
   if ((Get-FileHash -LiteralPath "$target\$file").Hash -ne (Get-FileHash -LiteralPath "$root\$Version\$file").Hash) {throw "Mismatch $file"}
 }
}
"PASS NSIS $Version, ordinary protocol unchanged"
