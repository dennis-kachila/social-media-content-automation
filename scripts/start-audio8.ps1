param(
    [string]$RuntimeRoot = 'D:\Audio8Runtime\onnx_runtime_0_1b_int8'
)

$ErrorActionPreference = 'Stop'
$healthUrl = 'http://127.0.0.1:8024/api/health'
try {
    $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
    if ($health) {
        Write-Output "Audio8 is already running at $healthUrl"
        exit 0
    }
} catch {
    # Start the local server below.
}

$python = Join-Path $RuntimeRoot '.venv\Scripts\python.exe'
$model = Join-Path $RuntimeRoot 'model\runtime_manifest.json'
if (-not (Test-Path -LiteralPath $python -PathType Leaf) -or -not (Test-Path -LiteralPath $model -PathType Leaf)) {
    throw "Audio8 runtime or model is missing at $RuntimeRoot"
}

$env:ARKTTS_MODEL_DIR = Join-Path $RuntimeRoot 'model'
$env:ARKTTS_VOICES_DIR = Join-Path $RuntimeRoot 'voices'
$env:ARKTTS_REGISTRATION_DIR = Join-Path $RuntimeRoot 'model\registration'
$env:ARKTTS_PRECISION = 'int8'
$env:ARKTTS_CODEC_PRECISION = 'fp16'
$env:ARKTTS_THREADS = '5'
$stdout = Join-Path $RuntimeRoot 'service.log'
$stderr = Join-Path $RuntimeRoot 'service.error.log'
$arguments = '-m uvicorn arktts_runtime.service:app --app-dir "' + $RuntimeRoot + '" --host 127.0.0.1 --port 8024'
$process = Start-Process -FilePath $python -ArgumentList $arguments -WorkingDirectory $RuntimeRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru

for ($attempt = 0; $attempt -lt 90; $attempt++) {
    try {
        $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
        if ($health) {
            Write-Output "Audio8 is ready at http://127.0.0.1:8024 (PID $($process.Id))"
            exit 0
        }
    } catch {
        if ($process.HasExited) {
            throw "Audio8 exited during startup. See $stderr"
        }
    }
    Start-Sleep -Seconds 1
}

throw "Audio8 did not become ready. See $stderr"
