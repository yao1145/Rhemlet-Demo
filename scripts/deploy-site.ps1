<#
.SYNOPSIS
Deploy or roll back the Rhemlet Demo static site over SSH.

.DESCRIPTION
Builds (unless -SkipBuild), writes dist/release.json, packages artifacts/<release>.tar.gz,
uploads it over scp, verifies SHA256 on the host, atomically swaps the relative
/opt/reactive-md/site symlink, checks the origin and public site, prunes older releases
while preserving the current and previous targets, and runs scripts/smoke-browser.mjs.

With -Rollback, switches /opt/reactive-md/site back to -RollbackTarget or the previous
release under /opt/reactive-md/releases. With -DryRun, prints every step without running
build, archive, SSH, SCP, or browser smoke commands.
#>
[CmdletBinding()]
param(
  [string]$Fix,
  [switch]$DryRun,
  [switch]$SkipBuild,
  [ValidateRange(1, 100)]
  [int]$KeepReleases = 5,
  [string]$HostAlias = 'rocky2-ts',
  [string]$SiteUrl = 'https://yaozi.raricy.com',
  [switch]$Rollback,
  [string]$RollbackTarget
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ReleaseNamePattern = '^[A-Za-z0-9._-]+$'
$RemoteBase = '/opt/reactive-md'
$RemoteSite = "$RemoteBase/site"
$RemoteReleases = "$RemoteBase/releases"
$OriginReleaseUrl = 'http://127.0.0.1:8081/release.json'

function Assert-ValidReleaseName([string]$Name, [string]$Label) {
  if ($Name -notmatch $ReleaseNamePattern) {
    throw "Invalid $Label '$Name'. Allowed characters: letters, digits, '.', '_', '-'."
  }
}

function Assert-LastExitCode([string]$Step) {
  if ($LASTEXITCODE -ne 0) {
    throw "$Step failed with exit code $LASTEXITCODE."
  }
}

function Invoke-SmokeCheck([string]$TargetUrl) {
  $previousDemoUrl = $env:DEMO_URL
  $env:DEMO_URL = $TargetUrl
  try {
    & node scripts/smoke-browser.mjs
    Assert-LastExitCode 'Public smoke check'
  } finally {
    if ($null -eq $previousDemoUrl) {
      Remove-Item Env:DEMO_URL -ErrorAction SilentlyContinue
    } else {
      $env:DEMO_URL = $previousDemoUrl
    }
  }
}

function Verify-PublicRelease([string]$TargetUrl, [string]$ExpectedRelease, [string]$ExpectedCommit) {
  $releaseUrl = ($TargetUrl.TrimEnd('/')) + '/release.json'
  $remoteMeta = Invoke-RestMethod -Uri $releaseUrl -Method Get
  Write-Host "Public release.json: release=$($remoteMeta.release) commit=$($remoteMeta.commit)"
  if ($remoteMeta.release -ne $ExpectedRelease) {
    throw "Public release mismatch: expected '$ExpectedRelease', got '$($remoteMeta.release)'."
  }
  if ($ExpectedCommit -and $remoteMeta.commit -ne $ExpectedCommit) {
    throw "Public commit mismatch: expected '$ExpectedCommit', got '$($remoteMeta.commit)'."
  }
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
Push-Location $repoRoot
try {
  $normalizedSiteUrl = $SiteUrl.TrimEnd('/')

  if ($Rollback) {
    if ($RollbackTarget) {
      Assert-ValidReleaseName $RollbackTarget 'RollbackTarget'
    }

    $targetDisplay = if ($RollbackTarget) { $RollbackTarget } else { '<previous release under ' + $RemoteReleases + '>' }
    $rollbackScript = @"
set -eu
current=`$(readlink '$RemoteSite')
current_name=`${current#releases/}
requested='$RollbackTarget'
if [ -n "`$requested" ]; then
  target="`$requested"
else
  target=`$(ls -1t '$RemoteReleases' | grep -vxF "`$current_name" | head -n 1 || true)
fi
if [ -z "`$target" ]; then
  printf 'No rollback target found.\n' >&2
  exit 1
fi
case "`$target" in
  *[!A-Za-z0-9._-]* ) printf 'Invalid release name: %s\n' "`$target" >&2; exit 1 ;;
esac
test -f "$RemoteReleases/`$target/index.html"
test -f "$RemoteReleases/`$target/release.json"
printf 'Switching %s from %s to releases/%s\n' '$RemoteSite' "`$current" "`$target"
tmp_link="$RemoteBase/site-rollback-`$target"
rm -f "`$tmp_link"
ln -s "releases/`$target" "`$tmp_link"
mv -Tf "`$tmp_link" '$RemoteSite'
curl -fsS '$OriginReleaseUrl'
printf '\nROLLED_BACK_TO=%s\n' "`$target"
"@

    if ($DryRun) {
      Write-Host '[dry-run] Mode: rollback'
      Write-Host "[dry-run] Host: $HostAlias"
      Write-Host "[dry-run] Target release: $targetDisplay"
      Write-Host "[dry-run] Would execute remote atomic switch via ssh ${HostAlias}:"
      Write-Host $rollbackScript
      Write-Host "[dry-run] Would verify $normalizedSiteUrl/release.json"
      Write-Host "[dry-run] Would run: DEMO_URL=$normalizedSiteUrl node scripts/smoke-browser.mjs"
      return
    }

    $rollbackScript = $rollbackScript.Replace("`r`n", "`n")
    $output = & ssh $HostAlias $rollbackScript
    Assert-LastExitCode 'Remote rollback'
    $output | ForEach-Object { Write-Host $_ }
    $resolvedLine = $output | Where-Object { $_ -like 'ROLLED_BACK_TO=*' } | Select-Object -Last 1
    if (-not $resolvedLine) {
      throw 'Could not determine rolled-back release name from SSH output.'
    }
    $resolvedTarget = $resolvedLine.Substring('ROLLED_BACK_TO='.Length).Trim()
    Verify-PublicRelease -TargetUrl $normalizedSiteUrl -ExpectedRelease $resolvedTarget -ExpectedCommit ''
    Invoke-SmokeCheck -TargetUrl $normalizedSiteUrl
    Write-Host "Rollback complete: $resolvedTarget"
    return
  }

  # Deploy mode
  if (-not $Fix -and -not $DryRun) {
    throw 'Pass -Fix "<description>" when deploying (or use -Rollback).'
  }
  $fixText = if ($Fix) { $Fix } else { 'Describe this change' }

  $commit = (& git rev-parse HEAD).Trim()
  Assert-LastExitCode 'git rev-parse HEAD'
  $dirty = [bool](& git status --porcelain --untracked-files=normal)
  Assert-LastExitCode 'git status'
  $release = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $commit.Substring(0, 7) + '-demo'
  Assert-ValidReleaseName $release 'release'
  $tarballPath = Join-Path 'artifacts' "$release.tar.gz"
  $remoteTarball = "/tmp/$release.tar.gz"
  $builtAt = [DateTime]::UtcNow.ToString('o')
  $metadata = [ordered]@{
    release = $release
    commit = $commit
    builtAt = $builtAt
    fix = $fixText
    workingTreeChanges = $dirty
  }

  $deployRemoteTemplate = {
    param([string]$Rel, [string]$Sha, [int]$Keep)
    @"
set -eu
release='$Rel'
expected_sha256='$Sha'
keep_releases=$Keep
previous=`$(readlink '$RemoteSite')
printf 'Rollback target: %s\n' "`$previous"
printf '%s  %s\n' "`$expected_sha256" '/tmp/'`"`$release`".tar.gz | sha256sum -c -
test ! -e "$RemoteReleases/`$release"
mkdir -p "$RemoteReleases/`$release"
tar -xzf "/tmp/`$release.tar.gz" -C "$RemoteReleases/`$release"
chmod -R a+rX "$RemoteReleases/`$release"
test -f "$RemoteReleases/`$release/index.html"
test -f "$RemoteReleases/`$release/release.json"
tmp_link="$RemoteBase/site-next-`$release"
rm -f "`$tmp_link"
ln -s "releases/`$release" "`$tmp_link"
mv -Tf "`$tmp_link" '$RemoteSite'
curl -fsS '$OriginReleaseUrl'
printf '\n'
prev_name=`${previous#releases/}
kept=0
for name in `$(ls -1t '$RemoteReleases'); do
  if [ "`$name" = "`$release" ] || [ "`$name" = "`$prev_name" ]; then
    kept=`$((kept + 1))
    continue
  fi
  if [ "`$kept" -lt "`$keep_releases" ]; then
    kept=`$((kept + 1))
    continue
  fi
  rm -rf "$RemoteReleases/`$name"
done
rm -f "/tmp/`$release.tar.gz"
"@
  }

  if ($DryRun) {
    Write-Host '[dry-run] Mode: deploy'
    Write-Host "[dry-run] Release: $release"
    Write-Host "[dry-run] Commit: $commit (workingTreeChanges=$dirty)"
    if ($SkipBuild) {
      Write-Host '[dry-run] Step 1: skip npm run build (-SkipBuild)'
    } else {
      Write-Host '[dry-run] Step 1: npm run build'
    }
    Write-Host '[dry-run] Step 2: write dist/release.json:'
    Write-Host ($metadata | ConvertTo-Json)
    Write-Host "[dry-run] Step 3: tar -czf $tarballPath -C dist ."
    Write-Host "[dry-run] Step 4: Get-FileHash $tarballPath -Algorithm SHA256"
    Write-Host "[dry-run] Step 5: ssh $HostAlias 'readlink $RemoteSite; cat $RemoteSite/release.json'"
    Write-Host "[dry-run] Step 6: scp $tarballPath ${HostAlias}:${remoteTarball}"
    Write-Host "[dry-run] Step 7: ssh $HostAlias atomic switch + origin check + prune (keep=$KeepReleases):"
    Write-Host (& $deployRemoteTemplate $release '<local-tarball-sha256>' $KeepReleases)
    Write-Host "[dry-run] Step 8: verify $normalizedSiteUrl/release.json matches release=$release commit=$commit"
    Write-Host "[dry-run] Step 9: DEMO_URL=$normalizedSiteUrl node scripts/smoke-browser.mjs"
    return
  }

  if (-not $SkipBuild) {
    Write-Host 'Building site...'
    & npm run build
    Assert-LastExitCode 'npm run build'
  }

  if (-not (Test-Path 'dist/index.html')) {
    throw 'dist/index.html is missing. Run npm run build or omit -SkipBuild.'
  }

  New-Item -ItemType Directory -Force 'artifacts' | Out-Null
  $metadata | ConvertTo-Json | Set-Content -Encoding utf8 'dist/release.json'
  Write-Host "Wrote dist/release.json ($release)"

  & tar -czf $tarballPath -C 'dist' '.'
  Assert-LastExitCode 'tar archive'

  $sha256 = (Get-FileHash $tarballPath -Algorithm SHA256).Hash.ToLowerInvariant()
  Write-Host "Packed $tarballPath (sha256=$sha256)"

  Write-Host "Reading current release on ${HostAlias}..."
  & ssh $HostAlias "readlink '$RemoteSite'; cat '$RemoteSite/release.json'"
  Assert-LastExitCode 'Read remote current release'

  Write-Host "Uploading $tarballPath to ${HostAlias}:${remoteTarball}..."
  & scp $tarballPath "${HostAlias}:${remoteTarball}"
  Assert-LastExitCode 'scp upload'

  Write-Host 'Switching remote symlink atomically...'
  $remoteScript = (& $deployRemoteTemplate $release $sha256 $KeepReleases).Replace("`r`n", "`n")
  & ssh $HostAlias $remoteScript
  Assert-LastExitCode 'Remote atomic switch'

  Verify-PublicRelease -TargetUrl $normalizedSiteUrl -ExpectedRelease $release -ExpectedCommit $commit
  Invoke-SmokeCheck -TargetUrl $normalizedSiteUrl
  Write-Host "Deploy complete: $release"
} finally {
  Pop-Location
}
