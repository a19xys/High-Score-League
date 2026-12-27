$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $env:SWEEP_N = '1'
    foreach ($sample in @('76:127:2','76:129:2','84:129:8','76:129:8','76:127:2','76:129:2','84:129:8','79:129:4','80:129:5','81:129:6','82:129:7','83:129:8','76:129:16','240:285:8')) {
        $env:SWEEP_COIN,$env:SWEEP_START,$env:SWEEP_LEN = $sample.Split(':')
        node probe.cjs
        if ($LASTEXITCODE) {throw 'MAME probe failed'}
    }
} finally {
    $env:SWEEP_COIN = $env:SWEEP_START = $env:SWEEP_LEN = $env:SWEEP_N = $null
    Pop-Location
}
