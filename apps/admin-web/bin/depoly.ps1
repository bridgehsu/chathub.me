#Requires -Version 5.1
<#
.SYNOPSIS
  Windows admin-web deploy script (same flow as bin/depoly.sh)

.DESCRIPTION
  1) pnpm build / build:test
  2) zip dist -> dist.zip
  3) scp to remote /website/hx-admin
  4) remote unzip over dist

  Requires: pnpm, OpenSSH Client (ssh/scp); remote needs unzip or python3

.PARAMETER BuildMode
  production (default) or test

.EXAMPLE
  .\bin\depoly.ps1
  .\bin\depoly.ps1 -BuildMode test
  pnpm --filter @hx/admin-web run deploy:win
#>
[CmdletBinding()]
param(
  [ValidateSet("production", "prod", "test")]
  [string]$BuildMode = "production",
  [string]$DeployHost = $(if ($env:DEPLOY_HOST) { $env:DEPLOY_HOST } else { "192.168.1.200" }),
  [string]$DeployUser = $(if ($env:DEPLOY_USER) { $env:DEPLOY_USER } else { "root" }),
  [int]$DeployPort = $(if ($env:DEPLOY_PORT) { [int]$env:DEPLOY_PORT } else { 22 }),
  [string]$DeployDir = $(if ($env:DEPLOY_DIR) { $env:DEPLOY_DIR } else { "/website/hx-admin" }),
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

function New-SshAskPassScript {
  $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("hx-admin-deploy-" + [guid]::NewGuid().ToString("n"))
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

# Compress-Archive uses Windows backslashes; Linux unzip then fails.
# Match bash `zip -qr dist.zip dist` with forward-slash entry names (dist/...).
function New-UnixStyleZip {
  param(
    [Parameter(Mandatory = $true)][string]$SourceDir,
    [Parameter(Mandatory = $true)][string]$ZipPath
  )
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem

  if (-not (Test-Path -LiteralPath $SourceDir -PathType Container)) {
    throw "Source dir not found: $SourceDir"
  }
  if (Test-Path -LiteralPath $ZipPath) {
    Remove-Item -LiteralPath $ZipPath -Force
  }

  $sourceFull = (Resolve-Path -LiteralPath $SourceDir).Path
  $rootParent = Split-Path -Parent $sourceFull
  $zip = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    Get-ChildItem -LiteralPath $sourceFull -Recurse -File | ForEach-Object {
      $rel = $_.FullName.Substring($rootParent.Length).TrimStart("\").Replace("\", "/")
      [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $zip,
        $_.FullName,
        $rel,
        [System.IO.Compression.CompressionLevel]::Optimal
      )
    }
  } finally {
    $zip.Dispose()
  }
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppDir = (Resolve-Path (Join-Path $ScriptDir "..")).Path
$LocalDist = Join-Path $AppDir "dist"
$LocalZip = Join-Path $AppDir "dist.zip"

switch ($BuildMode) {
  { $_ -in @("production", "prod") } {
    $BuildMode = "production"
    $BuildScript = "build"
  }
  "test" {
    $BuildScript = "build:test"
  }
}

$DeployPassword = $env:DEPLOY_PASSWORD
if (-not $DeployPassword) { $DeployPassword = $env:SSH_PASSWORD }
if (-not $DeployPassword) { $DeployPassword = $env:PASSWORD }
if (-not $DeployPassword) { $DeployPassword = "Go8^eahKf2*mad&1kJi" }

Write-Step "Check local dependencies"
Assert-Command "pnpm" "Install pnpm: https://pnpm.io/installation"
Assert-Command "ssh" "Install Windows OpenSSH Client (Settings -> Optional features)."
Assert-Command "scp" "Install Windows OpenSSH Client (Settings -> Optional features)."

Write-Host "APP_DIR      = $AppDir"
Write-Host "BUILD_MODE   = $BuildMode"
Write-Host "REMOTE       = ${DeployUser}@${DeployHost}:${DeployPort}"
Write-Host "DEPLOY_DIR   = $DeployDir"

$ask = New-SshAskPassScript
$prevAskPass = $env:SSH_ASKPASS
$prevAskReq = $env:SSH_ASKPASS_REQUIRE
$prevDisplay = $env:DISPLAY
$prevHxPass = $env:HX_DEPLOY_SSH_PASSWORD
$env:SSH_ASKPASS = $ask.Path
$env:SSH_ASKPASS_REQUIRE = "force"
$env:DISPLAY = "1"
$env:HX_DEPLOY_SSH_PASSWORD = $DeployPassword

$sshCommon = @(
  "-p", "$DeployPort",
  "-o", "PreferredAuthentications=password",
  "-o", "PubkeyAuthentication=no",
  "-o", "StrictHostKeyChecking=no",
  "-o", "UserKnownHostsFile=NUL",
  "-o", "NumberOfPasswordPrompts=1"
)
$sshTarget = "${DeployUser}@${DeployHost}"
$sshBaseArgs = $sshCommon + @($sshTarget)
$scpBaseArgs = @(
  "-P", "$DeployPort",
  "-o", "PreferredAuthentications=password",
  "-o", "PubkeyAuthentication=no",
  "-o", "StrictHostKeyChecking=no",
  "-o", "UserKnownHostsFile=NUL",
  "-o", "NumberOfPasswordPrompts=1"
)

try {
  if (Test-Path -LiteralPath $LocalDist) {
    Remove-Item -LiteralPath $LocalDist -Recurse -Force
  }
  if (Test-Path -LiteralPath $LocalZip) {
    Remove-Item -LiteralPath $LocalZip -Force
  }

  if (-not $SkipBuild) {
    Write-Step "Build admin-web ($BuildScript)"
    Push-Location $AppDir
    try {
      pnpm run $BuildScript
      if ($LASTEXITCODE -ne 0) { throw "pnpm $BuildScript failed (exit=$LASTEXITCODE)" }
    } finally {
      Pop-Location
    }
  } else {
    Write-Step "Skip build (-SkipBuild), use existing dist"
  }

  if (-not (Test-Path -LiteralPath $LocalDist)) {
    throw "Build output missing: $LocalDist"
  }

  Write-Step "Pack dist.zip (unix path separators)"
  New-UnixStyleZip -SourceDir $LocalDist -ZipPath $LocalZip
  $zipMb = [math]::Round((Get-Item -LiteralPath $LocalZip).Length / 1MB, 2)
  Write-Host "Zip size: ${zipMb} MB"

  Write-Step "Ensure remote dir $DeployDir"
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command ("mkdir -p '{0}'" -f $DeployDir)

  Write-Step "Upload dist.zip"
  Copy-ToRemote `
    -LocalPath $LocalZip `
    -RemotePath ("{0}/dist.zip" -f $DeployDir) `
    -ScpBaseArgs $scpBaseArgs `
    -RemoteUser $DeployUser `
    -RemoteHost $DeployHost

  Write-Step "Remote unpack"
  # Same as depoly.sh: cd && rm -rf dist && unzip && rm zip
  # Do not join if/elif/else with && (that becomes invalid: then ... && elif)
  $remoteUnpack = "cd '{0}' && rm -rf dist && unzip -o dist.zip >/dev/null && rm -f dist.zip" -f $DeployDir
  Invoke-Remote -SshBaseArgs $sshBaseArgs -Command $remoteUnpack

  Write-Host ""
  Write-Host ("Admin deploy OK: {0}@{1}:{2} -> {3}" -f $DeployUser, $DeployHost, $DeployPort, $DeployDir) -ForegroundColor Green
} finally {
  if ($prevAskPass) { $env:SSH_ASKPASS = $prevAskPass } else { Remove-Item Env:SSH_ASKPASS -ErrorAction SilentlyContinue }
  if ($prevAskReq) { $env:SSH_ASKPASS_REQUIRE = $prevAskReq } else { Remove-Item Env:SSH_ASKPASS_REQUIRE -ErrorAction SilentlyContinue }
  if ($prevDisplay) { $env:DISPLAY = $prevDisplay } else { Remove-Item Env:DISPLAY -ErrorAction SilentlyContinue }
  if ($null -ne $prevHxPass) { $env:HX_DEPLOY_SSH_PASSWORD = $prevHxPass } else { Remove-Item Env:HX_DEPLOY_SSH_PASSWORD -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $ask.Dir) {
    Remove-Item -LiteralPath $ask.Dir -Recurse -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $LocalZip) {
    Remove-Item -LiteralPath $LocalZip -Force -ErrorAction SilentlyContinue
  }
}
