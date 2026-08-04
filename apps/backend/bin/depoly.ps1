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
  # Strings below are remote bash; && is for the remote shell, not PowerShell.
  $loadCmd = 'docker load -i ''' + $RemoteTar + ''' && rm -f ''' + $RemoteTar + ''''
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command $loadCmd

  Write-Step "Upload docker-compose.yml"
  Copy-ToRemote -LocalPath $ComposeLocal -RemotePath $ComposeRemote -ScpBaseArgs $scpBaseArgs -RemoteUser $RemoteUser -RemoteHost $RemoteHost

  Write-Step "Upload .env"
  Copy-ToRemote -LocalPath $EnvLocal -RemotePath $EnvRemote -ScpBaseArgs $scpBaseArgs -RemoteUser $RemoteUser -RemoteHost $RemoteHost

  Write-Step "Remote docker compose up"
  $composeCmd = 'cd ''' + $BackendDirRemote + ''' && docker compose --env-file .env -f docker-compose.yml up -d --no-build --force-recreate --remove-orphans'
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command $composeCmd

  Write-Step "Check status / recent logs"
  $statusCmd = 'cd ''' + $BackendDirRemote + ''' && docker compose --env-file .env -f docker-compose.yml ps && docker compose --env-file .env -f docker-compose.yml logs --no-color --tail=40'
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
