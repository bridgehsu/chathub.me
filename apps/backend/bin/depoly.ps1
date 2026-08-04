#Requires -Version 5.1
<#
.SYNOPSIS
  Windows 版后端部署脚本（逻辑对齐 bin/depoly.sh）

.DESCRIPTION
  1) 本机 docker build 镜像
  2) 经 SSH 传到远端 docker load
  3) 上传 docker-compose.yml 与 .env
  4) 远端 docker compose up -d --force-recreate

  依赖：
  - Docker Desktop（或已安装并运行的 Docker Engine）
  - OpenSSH 客户端（Windows 可选功能里的「OpenSSH 客户端」，提供 ssh/scp）

.PARAMETER RemoteHost
  远端主机，默认 192.168.1.200

.PARAMETER SkipBuild
  跳过本机构建，直接传输已有镜像 IMAGE_NAME

.EXAMPLE
  .\bin\depoly.ps1

.EXAMPLE
  $env:SSH_PASSWORD = '***'; .\bin\depoly.ps1 -RemoteHost 192.168.1.200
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
    throw "缺少命令 '$Name'。$Hint"
  }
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
    # 仅在当前进程尚未设置时注入，避免覆盖显式环境变量
    if (-not (Test-Path "Env:$key")) {
      Set-Item -Path "Env:$key" -Value $val
    }
  }
}

function New-SshAskPassScript {
  $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("hx-deploy-" + [guid]::NewGuid().ToString("n"))
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  $cmdPath = Join-Path $dir "askpass.cmd"
  # 从环境变量读密码，避免把口令写进临时脚本文件
  $content = @'
@echo off
powershell -NoProfile -Command "[Console]::Out.Write($env:HX_DEPLOY_SSH_PASSWORD)"
'@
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
    throw "远端 SSH 命令失败 (exit=$LASTEXITCODE): $Command"
  }
}

function Copy-ToRemote {
  param(
    [Parameter(Mandatory = $true)][string]$LocalPath,
    [Parameter(Mandatory = $true)][string]$RemotePath,
    [Parameter(Mandatory = $true)][string[]]$ScpBaseArgs
  )
  if (-not (Test-Path -LiteralPath $LocalPath)) {
    throw "本地文件不存在: $LocalPath"
  }
  & scp @ScpBaseArgs $LocalPath "${RemoteUser}@${RemoteHost}:${RemotePath}"
  if ($LASTEXITCODE -ne 0) {
    throw "scp 上传失败 (exit=$LASTEXITCODE): $LocalPath -> $RemotePath"
  }
}

# ── 定位仓库根目录（本脚本在 apps/backend/bin）──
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

Write-Step "检查本机依赖"
Assert-Command "docker" "请安装并启动 Docker Desktop：https://www.docker.com/products/docker-desktop/"
Assert-Command "ssh" "请安装 Windows「OpenSSH 客户端」（设置 → 应用 → 可选功能）。"
Assert-Command "scp" "请安装 Windows「OpenSSH 客户端」（设置 → 应用 → 可选功能）。"

if (-not (Test-Path -LiteralPath $ComposeLocal)) {
  throw "找不到 docker-compose.yml: $ComposeLocal"
}
if (-not (Test-Path -LiteralPath $DockerfileLocal)) {
  throw "找不到 Dockerfile: $DockerfileLocal"
}
if (-not (Test-Path -LiteralPath $EnvLocal)) {
  throw "找不到本地 .env（部署会上传到远端）: $EnvLocal"
}

try {
  docker info 1>$null 2>$null
  if ($LASTEXITCODE -ne 0) { throw "docker info failed" }
} catch {
  throw "Docker 未运行。请先启动 Docker Desktop，待托盘图标就绪后再执行本脚本。"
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

# 避免本机已有 agent 密钥干扰密码登录（与 bash 脚本 PreferredAuthentications=password 一致）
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
  Write-Step "远端准备目录 $BackendDirRemote"
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command "mkdir -p '$BackendDirRemote'"

  if (-not $SkipBuild) {
    Write-Step "本机构建镜像 $ImageName"
    Push-Location $RootDir
    try {
      docker build -t $ImageName -f $DockerfileLocal $RootDir
      if ($LASTEXITCODE -ne 0) { throw "docker build 失败 (exit=$LASTEXITCODE)" }
    } finally {
      Pop-Location
    }
  } else {
    Write-Step "跳过构建（-SkipBuild），使用已有镜像 $ImageName"
  }

  Write-Step "导出镜像到临时文件"
  if (Test-Path -LiteralPath $tempTar) { Remove-Item -LiteralPath $tempTar -Force }
  docker save -o $tempTar $ImageName
  if ($LASTEXITCODE -ne 0) { throw "docker save 失败 (exit=$LASTEXITCODE)" }
  $tarSizeMb = [math]::Round((Get-Item -LiteralPath $tempTar).Length / 1MB, 1)
  Write-Host "镜像包大小: ${tarSizeMb} MB"

  Write-Step "上传镜像到远端 $RemoteTar"
  Copy-ToRemote -LocalPath $tempTar -RemotePath $RemoteTar -ScpBaseArgs $scpBaseArgs

  Write-Step "远端 docker load"
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command "docker load -i '$RemoteTar' && rm -f '$RemoteTar'"

  Write-Step "上传 docker-compose.yml"
  Copy-ToRemote -LocalPath $ComposeLocal -RemotePath $ComposeRemote -ScpBaseArgs $scpBaseArgs

  Write-Step "上传 .env"
  Copy-ToRemote -LocalPath $EnvLocal -RemotePath $EnvRemote -ScpBaseArgs $scpBaseArgs

  Write-Step "远端 docker compose 部署"
  $composeCmd = "cd '$BackendDirRemote' && docker compose --env-file .env -f docker-compose.yml up -d --no-build --force-recreate --remove-orphans"
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command $composeCmd

  Write-Step "检查服务状态 / 最近日志"
  $statusCmd = "cd '$BackendDirRemote' && docker compose --env-file .env -f docker-compose.yml ps && docker compose --env-file .env -f docker-compose.yml logs --no-color --tail=40"
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command $statusCmd

  Write-Host ""
  Write-Host "部署完成。" -ForegroundColor Green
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
