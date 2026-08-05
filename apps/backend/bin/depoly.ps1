#Requires -Version 5.1
<#
.SYNOPSIS
  Windows backend deploy — same flow as bin/depoly.sh

.DESCRIPTION
  1) mkdir remote apps/backend
  2) docker build image locally
  3) docker save | ssh docker load
  4) upload docker-compose.yml and .env (as-is from local)
  5) remote docker compose up -d --no-build --force-recreate --remove-orphans
  6) remote ps + logs --tail=40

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
  # Docker Hub 不可达时默认走 DaoCloud；可覆盖：-NodeImage node:22-bullseye-slim
  [string]$NodeImage = $(if ($env:NODE_IMAGE) { $env:NODE_IMAGE } else { "docker.m.daocloud.io/library/node:22-bullseye-slim" })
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

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = (Resolve-Path (Join-Path $ScriptDir "..\..\..")).Path
$BackendDirLocal = Join-Path $RootDir "apps\backend"
$ComposeLocal = Join-Path $BackendDirLocal "docker-compose.yml"
$DockerfileLocal = Join-Path $BackendDirLocal "Dockerfile"
$EnvLocal = Join-Path $BackendDirLocal ".env"

# Same as depoly.sh: source local .env for SSH_PASSWORD etc.
Import-DotEnv $EnvLocal

$SshPassword = $env:SSH_PASSWORD
if (-not $SshPassword) { $SshPassword = $env:PASSWORD }
if (-not $SshPassword) { $SshPassword = "Go8^eahKf2*mad&1kJi" }

if (-not $SshPassword) {
  throw "Missing SSH_PASSWORD. Export SSH_PASSWORD before running this script."
}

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
  throw "Cannot find apps/backend/docker-compose.yml from $RootDir"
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
  Write-Step "Syncing source to ${RemoteUser}@${RemoteHost}:${RemoteDir}"
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command ("mkdir -p '{0}'" -f $BackendDirRemote)

  Write-Step "Building local image $ImageName"
  Push-Location $RootDir
  try {
    Write-Host "Base image: $NodeImage"
    & $dockerExe build -t $ImageName --build-arg ("NODE_IMAGE={0}" -f $NodeImage) -f $DockerfileLocal $RootDir
    if ($LASTEXITCODE -ne 0) { throw "docker build failed (exit=$LASTEXITCODE)" }
  } finally {
    Pop-Location
  }

  # Windows OpenSSH 管道传镜像不稳定，等价于 sh 的 docker save | ssh docker load：
  # 先 save 到临时 tar，scp 上去再 docker load（行为与 sh 一致，只是传输方式适配 Windows）
  Write-Step "Transferring image to remote"
  if (Test-Path -LiteralPath $tempTar) { Remove-Item -LiteralPath $tempTar -Force }
  & $dockerExe save -o $tempTar $ImageName
  if ($LASTEXITCODE -ne 0) { throw "docker save failed (exit=$LASTEXITCODE)" }
  $tarSizeMb = [math]::Round((Get-Item -LiteralPath $tempTar).Length / 1MB, 1)
  Write-Host ("Image tar size: {0} MB" -f $tarSizeMb)
  Copy-ToRemote -LocalPath $tempTar -RemotePath $RemoteTar -ScpBaseArgs $scpBaseArgs -RemoteUser $RemoteUser -RemoteHost $RemoteHost
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command ("docker load -i '{0}' && rm -f '{0}'" -f $RemoteTar)

  Write-Step "Uploading docker-compose.yml"
  Copy-ToRemote -LocalPath $ComposeLocal -RemotePath $ComposeRemote -ScpBaseArgs $scpBaseArgs -RemoteUser $RemoteUser -RemoteHost $RemoteHost

  Write-Step "Uploading .env to remote"
  Copy-ToRemote -LocalPath $EnvLocal -RemotePath $EnvRemote -ScpBaseArgs $scpBaseArgs -RemoteUser $RemoteUser -RemoteHost $RemoteHost

  Write-Step "Deploying backend with docker compose"
  $composeCmd = "cd '{0}' && docker compose --env-file .env -f docker-compose.yml up -d --no-build --force-recreate --remove-orphans" -f $BackendDirRemote
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command $composeCmd

  Write-Step "Checking service status"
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
