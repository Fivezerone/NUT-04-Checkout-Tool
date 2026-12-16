#Requires -Version 5.1
<#
.SYNOPSIS
    PowerShell wrapper for Docker-based NUT-04 operations.
.DESCRIPTION
    Wraps docker compose and docker buildx commands so Windows users
    get the same verbs as bin/nut (POSIX).
.PARAMETER Verb
    up | down | ci | extension | e2e | db-reset | logs | shell
.PARAMETER ExtraArgs
    Additional arguments forwarded verbatim (without PowerShell parameter prefix matching).
.EXAMPLE
    bin\nut.ps1 up
    bin\nut.ps1 ci
    bin\nut.ps1 opa test policy -v
    bin\nut.ps1 shell toolchain
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Verb = if ($args.Count -gt 0) { [string]$args[0] } else { 'help' }
$ExtraArgs = if ($args.Count -gt 1) { [string[]]$args[1..($args.Count - 1)] } else { @() }

$ExitCode = 0
$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot

try {
    switch ($Verb) {
        'up' {
            docker compose --profile dev up --build $ExtraArgs
            $ExitCode = $LASTEXITCODE
        }
        'down' {
            docker compose --profile dev down $ExtraArgs
            $ExitCode = $LASTEXITCODE
        }
        'ci' {
            docker compose --profile ci build ci
            $ExitCode = $LASTEXITCODE
            if ($ExitCode -eq 0) {
                docker compose --profile ci run --rm ci $ExtraArgs
                $ExitCode = $LASTEXITCODE
            }
        }
        'extension' {
            $destArg = "type=local,dest=./dist/extension"
            docker buildx build --target extension-artifact --output $destArg $ExtraArgs .
            $ExitCode = $LASTEXITCODE
        }
        'e2e' {
            docker compose --profile e2e run --rm e2e $ExtraArgs
            $ExitCode = $LASTEXITCODE
        }
        'db-reset' {
            docker compose --profile dev run --rm migrate down
            $ExitCode = $LASTEXITCODE
            if ($ExitCode -eq 0) {
                docker compose --profile dev run --rm migrate up
                $ExitCode = $LASTEXITCODE
            }
        }
        'logs' {
            docker compose --profile dev logs -f $ExtraArgs
            $ExitCode = $LASTEXITCODE
        }
        'opa' {
            docker compose --profile dev run --rm --no-deps toolchain opa $ExtraArgs
            $ExitCode = $LASTEXITCODE
        }
        'shell' {
            $svc = if ($ExtraArgs.Count -gt 0) { $ExtraArgs[0] } else { 'toolchain' }
            $rest = if ($ExtraArgs.Count -gt 1) { $ExtraArgs[1..($ExtraArgs.Count-1)] } else { @() }
            docker compose --profile dev run --rm $svc bash $rest
            $ExitCode = $LASTEXITCODE
        }
        default {
            Write-Host "Usage: bin\nut.ps1 <verb>" -ForegroundColor Cyan
            Write-Host "Verbs:"
            Write-Host "  up          Start dev stack"
            Write-Host "  down        Stop dev stack"
            Write-Host "  ci          Run all CI gates"
            Write-Host "  extension   Build the Chrome extension"
            Write-Host "  e2e         Run Playwright e2e suite"
            Write-Host "  db-reset    Drop and re-apply migrations"
            Write-Host "  logs        Tail service logs"
            Write-Host "  opa         Run OPA CLI inside toolchain container"
            Write-Host "  shell [svc] Open a shell in a service (default: toolchain)"
        }
    }
} finally {
    Pop-Location
}

exit $ExitCode

