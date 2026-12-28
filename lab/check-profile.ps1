param(
 [ValidateSet('init','preserved','verify')][string]$Mode,
 [ValidateSet('clean','0.3.0','0.3.1')][string]$Version
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$homeQa="$PSScriptRoot\runs\upgrade\profiles\$Version"
$output="$root\evidencias\profile-$Version-$Mode.txt"
$original=@{}
foreach($key in @('APPDATA','LOCALAPPDATA','TMP','TEMP','HSL_USER_DATA_DIR')){
 $original[$key]=[Environment]::GetEnvironmentVariable($key)
}
try {
 $env:HSL_USER_DATA_DIR=$homeQa
 $env:APPDATA="$homeQa\roaming"
 $env:LOCALAPPDATA="$homeQa\local"
 $env:TMP=$env:TEMP="$homeQa\tmp"
 New-Item $env:APPDATA,$env:LOCALAPPDATA,$env:TEMP -ItemType Directory -Force | Out-Null
 $electron="$PSScriptRoot\..\local\hsl-local-app\node_modules\electron\dist\electron.exe"
 $p=Start-Process -FilePath $electron -ArgumentList ('"'+$PSScriptRoot+'\upgrade.cjs" '+$Mode+' '+$Version) -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput $output -RedirectStandardError "$output.err"
 Get-Content $output
 if($p.ExitCode -or !(Select-String '^PASS' -Quiet $output)){Get-Content "$output.err" -Tail 6;throw 'Profile failed'}
} finally {
 foreach($key in $original.Keys){[Environment]::SetEnvironmentVariable($key,$original[$key])}
}
