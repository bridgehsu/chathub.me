#Requires -Version 5.1
<#
.SYNOPSIS
  Windows backend deploy (same flow as bin/depoly.sh)

.DESCRIPTION
  1) docker build image locally
  2) scp + remote docker load
  3) upload docker-compose.yml and .env
  4) remote docker compose up -d --force-recreate

  Requires: Docker Desktop, OpenSSH Client (ssh/scp)

.EXAMPLE
  .\bin\depoly.ps1
  pnpm --filter @hx/backend run deploy:win
#>
[CmdletBinding()]
param(
  [string]$RemoteHost = $(if ($env:REMOTE_HOST) { $env:REMOTE_HOST } else { "192.168.1.200" }),
  [string]$RemoteUser = $(if ($env:REMOTE_USER) { $env:REMOTE_USER } else { "root" }),
  [int]$RemotePort = $(if ($env:REMOTE_PORT) { [int]$env:REMOTE_PORT } else { 22 }),
  [string]$RemoteDir = $(if ($env:REMOTE_DIR) { $env:REMOTE_DIR } else { "/opt/hx-translator" }),
  [string]$ImageName = $(if ($env:IMAGE_NAME) { $env:IMAGE_NAME } else { "hx-backend:latest" }),
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

function Write-Step([string]$Message) {
  Write-Host ""
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Assert-Command([string]$Name, [string]$Hint) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Missing command '$Name'. $Hint"
  }
}

function Resolve-DockerCli {
  $cmd = Get-Command docker -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }

  # VS Code / pnpm tasks often miss User PATH after Docker Desktop install
  $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $merged = @()
  if ($machinePath) { $merged += ($machinePath -split ';' | Where-Object { $_ }) }
  if ($userPath) { $merged += ($userPath -split ';' | Where-Object { $_ }) }
  $merged += @(
    "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin",
    "$env:ProgramFiles\Docker\Docker\resources\bin",
    "${env:ProgramFiles(x86)}\Docker\Docker\resources\bin"
  )
  foreach ($dir in ($merged | Select-Object -Unique)) {
    if (-not $dir) { continue }
    if ($env:Path -notlike "*$dir*") {
      $env:Path = "$dir;$env:Path"
    }
    $exe = Join-Path $dir "docker.exe"
    if (Test-Path -LiteralPath $exe) { return $exe }
  }

  $cmd = Get-Command docker -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  return $null
}

function Import-DotEnv([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  Get-Content -LiteralPath $Path -Encoding UTF8 | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith("#")) { return }
    $eq = $line.IndexOf("=")
    if ($eq -lt 1) { return }
    $key = $line.Substring(0, $eq).Trim()
    $val = $line.Substring($eq + 1).Trim()
    if (
      ($val.StartsWith('"') -and $val.EndsWith('"')) -or
      ($val.StartsWith("'") -and $val.EndsWith("'"))
    ) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    if (-not (Test-Path "Env:$key")) {
      Set-Item -Path "Env:$key" -Value $val
    }
  }
}

function New-SshAskPassScript {
  $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("hx-deploy-" + [guid]::NewGuid().ToString("n"))
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  $cmdPath = Join-Path $dir "askpass.cmd"
  $content = "@echo off`r`npowershell -NoProfile -Command `"[Console]::Out.Write(`$env:HX_DEPLOY_SSH_PASSWORD)`""
  Set-Content -LiteralPath $cmdPath -Value $content -Encoding ASCII
  return @{ Dir = $dir; Path = $cmdPath }
}

function Invoke-Remote {
  param(
    [Parameter(Mandatory = $true)][string]$Command,
    [Parameter(Mandatory = $true)][string[]]$SshBaseArgs
  )
  & ssh @SshBaseArgs $Command
  if ($LASTEXITCODE -ne 0) {
    throw "Remote SSH failed (exit=$LASTEXITCODE): $Command"
  }
}

function Copy-ToRemote {
  param(
    [Parameter(Mandatory = $true)][string]$LocalPath,
    [Parameter(Mandatory = $true)][string]$RemotePath,
    [Parameter(Mandatory = $true)][string[]]$ScpBaseArgs,
    [Parameter(Mandatory = $true)][string]$RemoteUser,
    [Parameter(Mandatory = $true)][string]$RemoteHost
  )
  if (-not (Test-Path -LiteralPath $LocalPath)) {
    throw "Local file not found: $LocalPath"
  }
  & scp @ScpBaseArgs $LocalPath "${RemoteUser}@${RemoteHost}:${RemotePath}"
  if ($LASTEXITCODE -ne 0) {
    throw "scp failed (exit=$LASTEXITCODE): $LocalPath -> $RemotePath"
  }
}

function Get-DotEnvValue([string]$Path, [string]$Key) {
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  foreach ($line in (Get-Content -LiteralPath $Path -Encoding UTF8)) {
    $t = $line.Trim()
    if (-not $t -or $t.StartsWith("#")) { continue }
    $eq = $t.IndexOf("=")
    if ($eq -lt 1) { continue }
    if ($t.Substring(0, $eq).Trim() -ne $Key) { continue }
    $val = $t.Substring($eq + 1).Trim()
    if (
      ($val.StartsWith('"') -and $val.EndsWith('"')) -or
      ($val.StartsWith("'") -and $val.EndsWith("'"))
    ) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    return $val
  }
  return $null
}

function New-DeployEnvFile {
  param(
    [Parameter(Mandatory = $true)][string]$LocalEnvPath,
    [Parameter(Mandatory = $true)][string]$OutPath,
    [Parameter(Mandatory = $true)][string[]]$SshBaseArgs,
    [Parameter(Mandatory = $true)][string]$RemoteEnvPath
  )
  Copy-Item -LiteralPath $LocalEnvPath -Destination $OutPath -Force

  $remoteTmp = Join-Path ([System.IO.Path]::GetTempPath()) ("hx-remote-env-" + [guid]::NewGuid().ToString("n"))
  try {
    # Only cat when remote env exists (avoid bash errors)
    $fetchCmd = "if test -f '{0}'; then cat '{0}'; fi" -f $RemoteEnvPath
    & ssh @SshBaseArgs $fetchCmd | Set-Content -LiteralPath $remoteTmp -Encoding UTF8

    $localDb = Get-DotEnvValue $OutPath "DATABASE_URL"
    $remoteDb = Get-DotEnvValue $remoteTmp "DATABASE_URL"

    # Local sqlite must never overwrite remote postgres (caused crash loop / fake CORS)
    if ((-not $localDb) -or ($localDb -like "file:*")) {
      Write-Host "Local DATABASE_URL is sqlite/dev; preserving remote postgres DATABASE_URL"
      if (-not $remoteDb -or $remoteDb -like "file:*") {
        $builtCmd = @'
U=$(grep -E '^PGSQL_USER=' /opt/pgsql/.env | cut -d= -f2- | tr -d '\r"')
P=$(grep -E '^PGSQL_PASSWORD=' /opt/pgsql/.env | cut -d= -f2- | tr -d '\r"')
D=$(grep -E '^PGSQL_DATABASE=' /opt/pgsql/.env | cut -d= -f2- | tr -d '\r"')
printf 'postgresql://%s:%s@192.168.1.200:5432/%s\n' "$U" "$P" "$D"
'@
        $built = & ssh @SshBaseArgs $builtCmd
        if ($LASTEXITCODE -ne 0 -or -not $built) {
          throw "Cannot resolve remote postgres DATABASE_URL. Fix remote .env or /opt/pgsql/.env before deploy."
        }
        $remoteDb = ([string]$built).Trim()
      }
      Set-DotEnvValue $OutPath "DATABASE_URL" $remoteDb
    }

    # Crypto secrets: ALWAYS keep remote values when present. Overwriting with local
    # (sqlite/dev) keys makes existing ciphertext decrypt to null in admin archive UI.
    $alwaysPreserveKeys = @(
      "HX_MASTER_KEY", "HX_LOOKUP_KEY", "HX_JWT_SECRET",
      # Empty local MINIO_ROOT_PASSWORD caused Access Denied on archive upload
      "MINIO_ENDPOINT", "MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD", "MINIO_BUCKET",
      "MINIO_REGION", "MINIO_USE_SSL", "MINIO_PUBLIC_URL"
    )
    foreach ($key in $alwaysPreserveKeys) {
      $remoteVal = Get-DotEnvValue $remoteTmp $key
      if ($remoteVal) {
        $localVal = Get-DotEnvValue $OutPath $key
        if ($localVal -ne $remoteVal) {
          Write-Host ("Preserving remote {0} (refuse local overwrite)" -f $key)
        } else {
          Write-Host ("Keeping remote {0}" -f $key)
        }
        Set-DotEnvValue $OutPath $key $remoteVal
      }
    }

    # If remote backend .env still missing MinIO password, pull from /opt/minio/.env
    $backendMinioPass = Get-DotEnvValue $OutPath "MINIO_ROOT_PASSWORD"
    if (-not $backendMinioPass) {
      $minioPassCmd = @'
strip(){ printf '%s' "$1" | tr -d '\r' | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }
U=$(strip "$(grep -E '^MINIO_ROOT_USER=' /opt/minio/.env | head -1 | cut -d= -f2-)")
P=$(strip "$(grep -E '^MINIO_ROOT_PASSWORD=' /opt/minio/.env | head -1 | cut -d= -f2-)")
B=$(strip "$(grep -E '^MINIO_BUCKET=' /opt/minio/.env | head -1 | cut -d= -f2-)")
E=$(strip "$(grep -E '^MINIO_ENDPOINT=' /opt/minio/.env | head -1 | cut -d= -f2-)")
printf '%s\n%s\n%s\n%s\n' "$U" "$P" "$B" "$E"
'@
      $minioLines = & ssh @SshBaseArgs $minioPassCmd
      if ($LASTEXITCODE -eq 0 -and $minioLines) {
        $arr = @($minioLines | ForEach-Object { "$_".Trim() })
        if ($arr.Count -ge 2 -and $arr[1]) {
          Write-Host "Filling MinIO credentials from /opt/minio/.env"
          if ($arr[0]) { Set-DotEnvValue $OutPath "MINIO_ROOT_USER" $arr[0] }
          Set-DotEnvValue $OutPath "MINIO_ROOT_PASSWORD" $arr[1]
          if ($arr.Count -ge 3 -and $arr[2]) { Set-DotEnvValue $OutPath "MINIO_BUCKET" $arr[2] }
          if ($arr.Count -ge 4 -and $arr[3]) {
            Set-DotEnvValue $OutPath "MINIO_ENDPOINT" $arr[3]
            Set-DotEnvValue $OutPath "MINIO_PUBLIC_URL" $arr[3]
          }
        }
      }
    }

    # Proxy keys often only present on remote production .env
    $preserveKeys = @(
      "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"
    )
    foreach ($key in $preserveKeys) {
      $localVal = Get-DotEnvValue $OutPath $key
      $remoteVal = Get-DotEnvValue $remoteTmp $key
      if ((-not $localVal) -and $remoteVal) {
        Write-Host ("Preserving remote {0}" -f $key)
        Set-DotEnvValue $OutPath $key $remoteVal
      }
    }
  } finally {
    if (Test-Path -LiteralPath $remoteTmp) { Remove-Item -LiteralPath $remoteTmp -Force -ErrorAction SilentlyContinue }
  }
}

function Set-DotEnvValue([string]$Path, [string]$Key, [string]$Value) {
  $lines = @()
  if (Test-Path -LiteralPath $Path) {
    $lines = @(Get-Content -LiteralPath $Path -Encoding UTF8)
  }
  $out = @()
  $found = $false
  $escaped = $Value -replace '"', '\"'
  foreach ($line in $lines) {
    if ($line -match ("^\s*{0}=" -f [regex]::Escape($Key))) {
      $out += ('{0}="{1}"' -f $Key, $escaped)
      $found = $true
    } else {
      $out += $line
    }
  }
  if (-not $found) { $out += ('{0}="{1}"' -f $Key, $escaped) }
  Set-Content -LiteralPath $Path -Value $out -Encoding UTF8
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = (Resolve-Path (Join-Path $ScriptDir "..\..\..")).Path
$BackendDirLocal = Join-Path $RootDir "apps\backend"
$ComposeLocal = Join-Path $BackendDirLocal "docker-compose.yml"
$DockerfileLocal = Join-Path $BackendDirLocal "Dockerfile"
$EnvLocal = Join-Path $BackendDirLocal ".env"

Import-DotEnv $EnvLocal

$SshPassword = $env:SSH_PASSWORD
if (-not $SshPassword) { $SshPassword = $env:PASSWORD }
if (-not $SshPassword) { $SshPassword = "Go8^eahKf2*mad&1kJi" }

$BackendDirRemote = "$RemoteDir/apps/backend"
$ComposeRemote = "$BackendDirRemote/docker-compose.yml"
$EnvRemote = "$BackendDirRemote/.env"
$RemoteTar = "/tmp/hx-backend-image.tar"

Write-Step "Check local tools"
$dockerExe = Resolve-DockerCli
if (-not $dockerExe) {
  throw "Missing command 'docker'. Docker Desktop is installed but not on PATH for this shell. Restart Cursor after install, or ensure Local\Programs\DockerDesktop\resources\bin is on User PATH."
}
Write-Host "DOCKER_CLI   = $dockerExe"
Assert-Command "ssh" "Install Windows OpenSSH Client (Settings -> Apps -> Optional features)."
Assert-Command "scp" "Install Windows OpenSSH Client (Settings -> Apps -> Optional features)."

if (-not (Test-Path -LiteralPath $ComposeLocal)) {
  throw "docker-compose.yml not found: $ComposeLocal"
}
if (-not (Test-Path -LiteralPath $DockerfileLocal)) {
  throw "Dockerfile not found: $DockerfileLocal"
}
if (-not (Test-Path -LiteralPath $EnvLocal)) {
  throw "Local .env not found (required for remote upload): $EnvLocal"
}

& $dockerExe info 1>$null 2>$null
if ($LASTEXITCODE -ne 0) {
  throw "Docker engine is not ready. Open Docker Desktop and wait until status is 'Engine running'."
}

Write-Host "ROOT_DIR     = $RootDir"
Write-Host "REMOTE       = ${RemoteUser}@${RemoteHost}:${RemotePort}"
Write-Host "REMOTE_DIR   = $RemoteDir"
Write-Host "IMAGE_NAME   = $ImageName"

$ask = New-SshAskPassScript
$prevAskPass = $env:SSH_ASKPASS
$prevAskReq = $env:SSH_ASKPASS_REQUIRE
$prevDisplay = $env:DISPLAY
$prevHxPass = $env:HX_DEPLOY_SSH_PASSWORD
$env:SSH_ASKPASS = $ask.Path
$env:SSH_ASKPASS_REQUIRE = "force"
$env:DISPLAY = "1"
$env:HX_DEPLOY_SSH_PASSWORD = $SshPassword

$sshCommon = @(
  "-p", "$RemotePort",
  "-o", "PreferredAuthentications=password",
  "-o", "PubkeyAuthentication=no",
  "-o", "StrictHostKeyChecking=no",
  "-o", "UserKnownHostsFile=NUL",
  "-o", "NumberOfPasswordPrompts=1"
)
$sshTarget = "${RemoteUser}@${RemoteHost}"
$sshBaseArgs = $sshCommon + @($sshTarget)
$scpBaseArgs = @(
  "-P", "$RemotePort",
  "-o", "PreferredAuthentications=password",
  "-o", "PubkeyAuthentication=no",
  "-o", "StrictHostKeyChecking=no",
  "-o", "UserKnownHostsFile=NUL",
  "-o", "NumberOfPasswordPrompts=1"
)

$tempTar = Join-Path ([System.IO.Path]::GetTempPath()) ("hx-backend-" + [guid]::NewGuid().ToString("n") + ".tar")

try {
  Write-Step "Prepare remote dir $BackendDirRemote"
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command ("mkdir -p '{0}'" -f $BackendDirRemote)

  if (-not $SkipBuild) {
    Write-Step "Build image $ImageName"
    Push-Location $RootDir
    try {
      & $dockerExe build -t $ImageName -f $DockerfileLocal $RootDir
      if ($LASTEXITCODE -ne 0) { throw "docker build failed (exit=$LASTEXITCODE)" }
    } finally {
      Pop-Location
    }
  } else {
    Write-Step "Skip build (-SkipBuild), use existing image $ImageName"
  }

  Write-Step "Export image to temp tar"
  if (Test-Path -LiteralPath $tempTar) { Remove-Item -LiteralPath $tempTar -Force }
  & $dockerExe save -o $tempTar $ImageName
  if ($LASTEXITCODE -ne 0) { throw "docker save failed (exit=$LASTEXITCODE)" }
  $tarSizeMb = [math]::Round((Get-Item -LiteralPath $tempTar).Length / 1MB, 1)
  Write-Host ("Image tar size: {0} MB" -f $tarSizeMb)

  Write-Step "Upload image to $RemoteTar"
  Copy-ToRemote -LocalPath $tempTar -RemotePath $RemoteTar -ScpBaseArgs $scpBaseArgs -RemoteUser $RemoteUser -RemoteHost $RemoteHost

  Write-Step "Remote docker load"
  $loadCmd = "docker load -i '{0}' && rm -f '{0}'" -f $RemoteTar
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command $loadCmd

  Write-Step "Upload docker-compose.yml"
  Copy-ToRemote -LocalPath $ComposeLocal -RemotePath $ComposeRemote -ScpBaseArgs $scpBaseArgs -RemoteUser $RemoteUser -RemoteHost $RemoteHost

  Write-Step "Upload .env (preserve remote postgres URL + crypto keys)"
  $deployEnv = Join-Path ([System.IO.Path]::GetTempPath()) ("hx-backend-env-" + [guid]::NewGuid().ToString("n"))
  try {
    New-DeployEnvFile -LocalEnvPath $EnvLocal -OutPath $deployEnv -SshBaseArgs $sshBaseArgs -RemoteEnvPath $EnvRemote
    $deployDb = Get-DotEnvValue $deployEnv "DATABASE_URL"
    if (-not $deployDb -or $deployDb -like "file:*") {
      throw "Refusing to upload .env: DATABASE_URL is still sqlite/empty after merge. Aborting to avoid crash loop."
    }
    Write-Host ("Deploy DATABASE_URL starts with: {0}" -f $deployDb.Substring(0, [Math]::Min(24, $deployDb.Length)))
    Copy-ToRemote -LocalPath $deployEnv -RemotePath $EnvRemote -ScpBaseArgs $scpBaseArgs -RemoteUser $RemoteUser -RemoteHost $RemoteHost
  } finally {
    if (Test-Path -LiteralPath $deployEnv) { Remove-Item -LiteralPath $deployEnv -Force -ErrorAction SilentlyContinue }
  }

  Write-Step "Remote docker compose up"
  $composeCmd = "cd '{0}' && docker compose --env-file .env -f docker-compose.yml up -d --no-build --force-recreate --remove-orphans" -f $BackendDirRemote
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command $composeCmd

  Write-Step "Check status / recent logs"
  $statusCmd = "cd '{0}' && docker compose --env-file .env -f docker-compose.yml ps && docker compose --env-file .env -f docker-compose.yml logs --no-color --tail=40" -f $BackendDirRemote
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command $statusCmd

  Write-Host ""
  Write-Host "Deploy finished." -ForegroundColor Green
} finally {
  if ($prevAskPass) { $env:SSH_ASKPASS = $prevAskPass } else { Remove-Item Env:SSH_ASKPASS -ErrorAction SilentlyContinue }
  if ($prevAskReq) { $env:SSH_ASKPASS_REQUIRE = $prevAskReq } else { Remove-Item Env:SSH_ASKPASS_REQUIRE -ErrorAction SilentlyContinue }
  if ($prevDisplay) { $env:DISPLAY = $prevDisplay } else { Remove-Item Env:DISPLAY -ErrorAction SilentlyContinue }
  if ($null -ne $prevHxPass) { $env:HX_DEPLOY_SSH_PASSWORD = $prevHxPass } else { Remove-Item Env:HX_DEPLOY_SSH_PASSWORD -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $ask.Dir) {
    Remove-Item -LiteralPath $ask.Dir -Recurse -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $tempTar) {
    Remove-Item -LiteralPath $tempTar -Force -ErrorAction SilentlyContinue
  }
}
