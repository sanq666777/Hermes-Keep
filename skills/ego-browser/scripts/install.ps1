#v1.0 2026.11.16 22:54
#
# Installs ego lite only when it is missing, then starts onboarding.
# An existing installation is left unchanged and its ego-browser path is
# printed. The script takes no arguments; run ego-browser for commands.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
#
# It also runs through Invoke-Expression, as in irm <url> | iex. Typed into
# an open window, it leaves the window open and puts the exit code in
# $LASTEXITCODE. Normal completion leaves $? True; version and language-mode
# precondition failures throw. A one-shot powershell -Command, or a powershell
# that reads commands from a pipe, exits with the code.
#
# Installing usually raises a User Account Control prompt that the user has
# to answer. Started from a background process, such as an agent's shell,
# the prompt can open behind other windows or only flash on the taskbar, so
# tell the user to look for it; the script reminds them while it waits.
#
# Diagnostics go to the process's stderr, not to PowerShell's error stream:
# inside a PowerShell session, 2> does not capture them, so run a separate
# powershell to log them. stdout carries only ego-browser's own output.
# Exit codes: 0 when ego lite was already installed, otherwise the exit code
# of ego-browser onboarding after a successful install. Script errors exit
# with 1. A failing installer's code is passed on unless its low 8 bits are
# 0, which Git Bash would report as success, in which case the script exits
# with 1. The full code is always in the "error:" line on stderr.
#
# Keep this file ASCII-only for Windows PowerShell 5.1 without a BOM.

# Everything runs in a script block. Through Invoke-Expression this script
# shares the caller's scope, and in a window that stays open its functions,
# variables and preferences must not outlive it.
& {
  $SetupUrlX64 = 'https://cdn.ego.app/setup/windows/x64/egoliteSetup.exe'
  # Arm64 currently uses the x64 installer.
  $SetupUrlArm64 = $SetupUrlX64
  $DownloadPageUrl = 'https://lite.ego.app/'
  # The O= field of the code signing certificate's subject.
  $SignerPattern = '(?:^|,\s*)O="?CITRO LABS PTE\. LIMITED"?(?:,|$)'
  $AppGuid = '{712B23BF-E734-4038-BE42-D5736B6D9570}'
  $ProductPath = 'Citro Labs\ego lite\Application'
  $BrowserExeName = 'ego.exe'
  $CliExeName = 'ego-browser.exe'
  # The updater exits with this code when another installation holds its
  # setup lock.
  $SetupLockedExitCode = 75075
  # The updater could not register itself with its service.
  $SetupRegistrationFailedExitCode = 75003
  $MinimumWindowsMajorVersion = 10
  $ExitCodeKey = 'install.ps1 exit code'

  if ($PSVersionTable.PSVersion -lt [version]'5.1') {
    $global:LASTEXITCODE = 1
    throw ('install.ps1 requires PowerShell 5.1 or later. Update PowerShell ' +
           'or download the official installer from ' + $DownloadPageUrl)
  }

  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $ScriptArgs = @($args)

  if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {
    $global:LASTEXITCODE = 1
    throw ('install.ps1 needs the FullLanguage mode of PowerShell. Install ' +
           'ego lite from ' + $DownloadPageUrl + ' instead.')
  }

  # A redirected stderr is read by programs, which expect the UTF-8 that
  # ego-browser also writes; the console code page would garble non-ASCII
  # paths such as a Chinese user name.
  $StderrWriter = $null
  if ([Console]::IsErrorRedirected) {
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $StderrWriter = New-Object System.IO.StreamWriter(
        [Console]::OpenStandardError(), $utf8)
    $StderrWriter.AutoFlush = $true
  }

  # Diagnostics always use process stderr, which the terminal shows by default.
  function Write-Log([string]$Message) {
    if ($StderrWriter) {
      $StderrWriter.WriteLine($Message)
    } else {
      [Console]::Error.WriteLine($Message)
    }
  }

  # exit would end a whole PowerShell session that runs this script through
  # Invoke-Expression, so unwind to the end of the script instead, which
  # decides how to finish.
  function Stop-Script([string]$Message, [int]$ExitCode = 1) {
    Write-Log ('error: ' + $Message)
    $unwind = New-Object System.Exception $Message
    $unwind.Data[$ExitCodeKey] = $ExitCode
    throw $unwind
  }

  function Get-RegistryValue([string]$Hive, [string]$View, [string]$SubKey,
                             [string]$Name) {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($Hive, $View)
    try {
      $key = $base.OpenSubKey($SubKey)
      if ($null -eq $key) {
        return $null
      }
      try {
        return $key.GetValue($Name)
      } finally {
        $key.Close()
      }
    } finally {
      $base.Close()
    }
  }

  function Get-FileVersion([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
      return $null
    }
    $info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($Path)
    if (-not ($info.FileMajorPart -or $info.FileMinorPart -or
              $info.FileBuildPart -or $info.FilePrivatePart)) {
      return $null
    }
    return ('{0}.{1}.{2}.{3}' -f $info.FileMajorPart, $info.FileMinorPart,
            $info.FileBuildPart, $info.FilePrivatePart)
  }

  function Find-InstallDirectory {
    $levels = @(
      @{ Hive = 'LocalMachine'; View = 'Registry32';
         Roots = @($env:ProgramW6432,
                   [Environment]::GetFolderPath('ProgramFiles'),
                   [Environment]::GetFolderPath('ProgramFilesX86')) },
      @{ Hive = 'CurrentUser'; View = 'Default';
         Roots = @([Environment]::GetFolderPath('LocalApplicationData')) }
    )
    foreach ($level in $levels) {
      $uninstall = Get-RegistryValue $level.Hive $level.View `
          "SOFTWARE\Citro Labs\Update\ClientState\$AppGuid" 'UninstallString'
      $dirs = New-Object 'System.Collections.Generic.List[string]'
      # UninstallString is <Application>\<version>\Installer\setup.exe.
      if ($uninstall) {
        try {
          $setupPath = ([string]$uninstall).Trim().Trim('"')
          $dirs.Add([IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName(
              [IO.Path]::GetDirectoryName($setupPath))))
        } catch {
        }
      }
      foreach ($root in $level.Roots) {
        if ($root) {
          $dirs.Add((Join-Path $root $ProductPath))
        }
      }
      foreach ($dir in $dirs) {
        if (-not $dir) {
          continue
        }
        # Join-Path fails on a missing drive, which a stale value can name.
        $browser = [IO.Path]::Combine($dir, $BrowserExeName)
        if (Test-Path -LiteralPath $browser -PathType Leaf) {
          return $dir
        }
      }
    }
    return $null
  }

  # ego-browser ships in the version directory of the installed browser.
  function Get-CliPath([string]$ApplicationDir) {
    $version = Get-FileVersion (Join-Path $ApplicationDir $BrowserExeName)
    if (-not $version) {
      return $null
    }
    $cli = Join-Path (Join-Path $ApplicationDir $version) $CliExeName
    if (Test-Path -LiteralPath $cli -PathType Leaf) {
      return $cli
    }
    return $null
  }

  function Write-CliUsage([string]$Cli, [bool]$ShowOnboardingNotice = $true) {
    if ($ShowOnboardingNotice) {
      Write-Log 'Complete onboarding before using ego-browser.'
    }
    Write-Log 'Use either option below:'
    Write-Log ('Current terminal: run ego-browser using the full path "{0}".' -f
               $Cli)
    Write-Log 'New terminal: run ego-browser.exe directly.'
  }

  function Start-Onboarding([string]$ApplicationDir, [bool]$Elevated) {
    $cli = Get-CliPath $ApplicationDir
    if (-not $cli) {
      Stop-Script ('ego lite was installed in "' + $ApplicationDir + '", but ' +
                   'its ego-browser was not found.')
    }

    Write-Log 'Starting ego lite onboarding ...'
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $cli
    $startInfo.Arguments = 'onboarding'
    $startInfo.UseShellExecute = $false
    $process = [System.Diagnostics.Process]::Start($startInfo)
    try {
      $process.WaitForExit()
      $exitCode = $process.ExitCode
    } finally {
      $process.Dispose()
    }
    if ($exitCode -ne 0) {
      $where = ''
      if ($Elevated) {
        $where = ' from a terminal that is not elevated'
      }
      Write-Log (('error: ego lite was installed, but onboarding exited with ' +
                  'code {0}. Retry{1} using the command for your shell:') -f
                 $exitCode, $where)
      Write-Log ('cmd: "{0}" onboarding' -f $cli)
      Write-Log ('PowerShell: & "{0}" onboarding' -f $cli)
    }
    # Keep the prerequisite on failures; successful CLI calls already handle it.
    Write-CliUsage $cli ($exitCode -ne 0)
    return $exitCode
  }

  # Waits for the installer alone: a per-user install launches the browser,
  # which must not keep this script waiting. A User Account Control prompt
  # raised from a background process can open behind other windows or only
  # flash on the taskbar. Remind the user after the first minute, then every
  # minute while any prompt is pending. It may belong
  # to another program, so the reminder names the one to answer.
  function Wait-Installer([System.Diagnostics.Process]$Process) {
    $clock = [System.Diagnostics.Stopwatch]::StartNew()
    $nextReminder = 60
    while (-not $Process.WaitForExit(1000)) {
      if ($clock.Elapsed.TotalSeconds -lt $nextReminder) {
        continue
      }
      if (@(Get-Process -Name consent -ErrorAction Ignore).Count) {
        Write-Log ('Still installing. If a Windows permission prompt (User ' +
                   'Account Control) for "ego Installer" from CITRO LABS ' +
                   'PTE. LIMITED is open, choose Yes to install.')
        Write-Log ('The prompt may open behind other windows or flash on ' +
                   'the taskbar.')
        Write-Log 'Installation may take a few minutes; do not interrupt it.'
      }
      # Count from now, not from the missed due time, so that a pause, such
      # as sleep or a selection that holds up the console, does not set off
      # a burst of reminders.
      $nextReminder = $clock.Elapsed.TotalSeconds + 60
    }
  }

  # ShellExecute keeps the installer from inheriting this console's handles,
  # so its own logging stays out of the stderr that ego-browser writes to.
  function Invoke-Installer([string]$Path) {
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $Path
    $startInfo.Arguments = '--silent=allow-uac'
    $startInfo.UseShellExecute = $true
    $process = [System.Diagnostics.Process]::Start($startInfo)
    try {
      Write-Log 'Installing ego lite, please wait...'
      Wait-Installer $process
      return $process.ExitCode
    } finally {
      $process.Dispose()
    }
  }

  function Select-SetupUrl([string]$Architecture) {
    switch ($Architecture) {
      'AMD64' { return $SetupUrlX64 }
      'ARM64' { return $SetupUrlArm64 }
      default {
        Stop-Script ('unsupported Windows architecture: ' + $Architecture)
      }
    }
  }

  function Enable-Tls12 {
    $protocols = [Net.ServicePointManager]::SecurityProtocol
    # 0 is SystemDefault, which already lets Windows pick TLS 1.2 or later.
    if ([int]$protocols -ne 0 -and -not ([int]$protocols -band 3072)) {
      [Net.ServicePointManager]::SecurityProtocol =
          [Net.SecurityProtocolType]([int]$protocols -bor 3072)
    }
  }

  # WebException messages are localized on a worker thread whatever the
  # script's culture, so describe failures by status instead.
  function Get-DownloadError($ErrorRecord) {
    $exception = $ErrorRecord.Exception
    while ($exception -and -not ($exception -is [Net.WebException]) -and
           $exception.InnerException) {
      $exception = $exception.InnerException
    }
    if ($exception -is [Net.WebException]) {
      if ($exception.Response -and $exception.Response.StatusCode) {
        return ('HTTP {0} {1}' -f [int]$exception.Response.StatusCode,
                $exception.Response.StatusCode)
      }
      return ('network error {0}' -f $exception.Status)
    }
    return $ErrorRecord.Exception.Message
  }

  # Wait up to 30 seconds for a response, not for the complete file download.
  # Retry failed downloads up to three attempts.
  function Save-Installer([string]$Url, [string]$Destination) {
    Enable-Tls12
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      try {
        # Without a timeout, a connection that never answers hangs forever.
        Invoke-WebRequest -Uri $Url -OutFile $Destination -UseBasicParsing `
            -TimeoutSec 30
        return
      } catch {
        $message = Get-DownloadError $_
        if ($attempt -eq 3) {
          Stop-Script ('failed to download ego lite from {0}: {1}' -f
                       $Url, $message)
        }
        Write-Log ('Download failed ({0}); retrying ...' -f $message)
        Start-Sleep -Seconds 2
      }
    }
  }

  function Assert-InstallerSignature([string]$Path) {
    # A PowerShell 7 parent that starts this script through another process,
    # such as Git Bash, leaves its own module paths in PSModulePath, and
    # Windows PowerShell then cannot load Microsoft.PowerShell.Security from
    # them. Load the in-box module by its path instead.
    if ($PSVersionTable.PSEdition -ne 'Core') {
      $module = 'Microsoft.PowerShell.Security'
      Import-Module ([IO.Path]::Combine($PSHOME, 'Modules', $module,
                                        $module + '.psd1'))
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $Path
    $subject = ''
    if ($signature.SignerCertificate) {
      $subject = $signature.SignerCertificate.Subject
    }
    if ($signature.Status -ne 'Valid' -or $subject -notmatch $SignerPattern) {
      # Limit untrusted certificate text before displaying it.
      $signer = $subject -replace '[^\x20-\x7E]', '?'
      if ($signer.Length -gt 100) {
        $signer = $signer.Substring(0, 100) + '...'
      }
      if ($signature.Status -ne 'Valid') {
        $reason = switch ([string]$signature.Status) {
          'NotSigned' { 'the downloaded file has no digital signature' }
          'HashMismatch' {
            'the file contents do not match its signature; the file may ' +
            'have been changed or damaged'
          }
          'NotTrusted' { 'Windows does not trust the signing certificate' }
          default { 'Windows could not verify the digital signature' }
        }
        Stop-Script (('installer signature verification failed: {0} ' +
                      '(status: {1}). Installation stopped. Download the ' +
                      'installer again from {2}') -f
                     $reason, $signature.Status, $DownloadPageUrl)
      }
      Stop-Script (('installer publisher mismatch. Expected organization: ' +
                    'CITRO LABS PTE. LIMITED. Actual certificate: {0}. ' +
                    'Installation stopped. Download the official installer ' +
                    'from {1}') -f $signer, $DownloadPageUrl)
    }
  }

  # The installer can hold its file for a moment after it exits. Failed
  # attempts are ignored rather than caught so that they leave no records in
  # $Error of a session that stays open.
  function Remove-TempDir([string]$Path) {
    for ($attempt = 1; $attempt -le 10; $attempt++) {
      Remove-Item -LiteralPath $Path -Recurse -Force -Confirm:$false `
          -ErrorAction Ignore
      if (-not (Test-Path -LiteralPath $Path)) {
        return
      }
      Start-Sleep -Seconds 1
    }
    Write-Log ('warning: could not remove ' + $Path)
  }

  function Install-EgoLite([bool]$Elevated) {
    if ($Elevated) {
      Write-Log ('Running as administrator, so ego lite will be installed ' +
                 'for all users. install.ps1 does not need administrator ' +
                 'rights.')
    }
    if (-not [Environment]::Is64BitOperatingSystem) {
      Stop-Script 'ego lite needs 64-bit Windows.'
    }
    $architecture = [Environment]::GetEnvironmentVariable(
        'PROCESSOR_ARCHITECTURE', 'Machine')
    $setupUrl = Select-SetupUrl $architecture
    $tempRoot = [IO.Path]::GetTempPath()
    # Clear what an interrupted earlier run left behind.
    foreach ($stale in @(Get-ChildItem -LiteralPath $tempRoot -Directory `
                             -Filter 'ego-lite-install-*' `
                             -ErrorAction Ignore)) {
      if ($stale.LastWriteTime -lt (Get-Date).AddDays(-1)) {
        Remove-Item -LiteralPath $stale.FullName -Recurse -Force `
            -Confirm:$false -ErrorAction Ignore
      }
    }
    $tempDir = Join-Path $tempRoot `
        ('ego-lite-install-' + [Guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $tempDir
    try {
      $setup = Join-Path $tempDir 'egoliteSetup.exe'
      Write-Log ('Downloading ego lite installer from {0} ...' -f $setupUrl)
      if (-not $Elevated) {
        Write-Log 'If Windows asks for permission, choose Yes to install.'
      }
      Save-Installer $setupUrl $setup
      Assert-InstallerSignature $setup
      Write-Log 'Installer downloaded and verified.'
      try {
        $exitCode = Invoke-Installer $setup
      } catch [System.ComponentModel.Win32Exception] {
        # The installer is an x64 program. Windows on Arm releases without x64
        # emulation, such as Windows 10 before build 21277, cannot start it and
        # report ERROR_BAD_EXE_FORMAT (193) or ERROR_EXE_MACHINE_TYPE_MISMATCH
        # (216).
        if ($architecture -ne 'ARM64' -or
            @(193, 216) -notcontains $_.Exception.NativeErrorCode) {
          throw
        }
        Stop-Script (('could not start the x64 installer (Windows error ' +
                      '{0}). This Windows on Arm may not be able to run x64 ' +
                      'programs; update to Windows 11.') -f
                     $_.Exception.NativeErrorCode)
      }
    } finally {
      Remove-TempDir $tempDir
    }
    if ($exitCode -eq 0) {
      return
    }
    # Pass the installer's code on, except codes whose low 8 bits are 0, such
    # as 75008: Git Bash keeps only those bits and would report success.
    $scriptExitCode = $exitCode
    if (($exitCode -band 0xFF) -eq 0) {
      $scriptExitCode = 1
    }
    if ($exitCode -eq $SetupLockedExitCode) {
      Stop-Script ('another ego lite installation is running (exit code ' +
                   '75075). Wait for it to finish, then run install.ps1 ' +
                   'again.') $scriptExitCode
    }
    if ($exitCode -eq $SetupRegistrationFailedExitCode) {
      Stop-Script ('ego lite updater registration failed (exit code 75003, ' +
                   '0x000124FB). Run install.ps1 again and choose Yes in ' +
                   'the Windows permission (UAC) prompt, or ask the user ' +
                   'to download and run the official installer from ' +
                   $DownloadPageUrl + ' outside the agent terminal.') `
          $scriptExitCode
    }
    Stop-Script (('the ego lite installer failed with exit code {0} ' +
                  '(0x{0:X8}). Check updater.log under "Citro Labs\EgoUpdater" ' +
                  'in Program Files (x86) or %LOCALAPPDATA% for details, ' +
                  'or install ego ' +
                  'lite from ' + $DownloadPageUrl) -f $exitCode) $scriptExitCode
  }

  function Invoke-Main {
    $windowsMajorVersion = Get-RegistryValue 'LocalMachine' 'Registry64' `
        'SOFTWARE\Microsoft\Windows NT\CurrentVersion' `
        'CurrentMajorVersionNumber'
    if ([int]$windowsMajorVersion -lt $MinimumWindowsMajorVersion) {
      Stop-Script 'install.ps1 requires Windows 10 or later.'
    }

    $applicationDir = Find-InstallDirectory
    $cli = $null
    if ($applicationDir) {
      $cli = Get-CliPath $applicationDir
    }

    # Earlier versions forwarded arguments to ego-browser; fail loudly rather
    # than let a caller believe its command ran.
    if ($ScriptArgs.Count -gt 0) {
      if (-not $applicationDir) {
        Stop-Script ('install.ps1 takes no arguments. ego lite is not ' +
                     'installed; run install.ps1 without arguments to ' +
                     'install it, then use ego-browser for other commands.')
      }
      $where = ''
      if ($cli) {
        $where = ' at "' + $cli + '"'
      }
      Stop-Script ('install.ps1 takes no arguments; it only installs ego ' +
                   'lite. Run ego-browser' + $where + ' directly for other ' +
                   'commands.')
    }

    if ($applicationDir) {
      Write-Log 'ego lite is already installed; no need to install it again.'
      if ($cli) {
        Write-CliUsage $cli $false
      } else {
        Write-Log ('warning: ego lite is installed in "' + $applicationDir +
                   '", but its ego-browser was not found. Reinstall ego lite ' +
                   'from ' + $DownloadPageUrl)
      }
      return 0
    }

    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    if ($identity.IsSystem) {
      Stop-Script 'run install.ps1 as the signed-in user, not as SYSTEM.'
    }
    $principal = New-Object Security.Principal.WindowsPrincipal $identity
    $elevated = $principal.IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)
    Install-EgoLite $elevated

    $applicationDir = Find-InstallDirectory
    if (-not $applicationDir) {
      Stop-Script ('the ego lite installer exited with code 0, but ego lite ' +
                   'was not found where it installs. The installer log is ' +
                   'updater.log under "Citro Labs\EgoUpdater" in Program ' +
                   'Files (x86) or in %LOCALAPPDATA%.')
    }
    return (Start-Onboarding $applicationDir $elevated)
  }

  # Tells whether a user types commands into this session, so that exit
  # would close their window. The console host reads typed commands unless
  # its input is redirected or it ends after -Command or -File, which only
  # its own noExit flag tells reliably (_noExit in PowerShell 7). Other
  # hosts, such as the ISE, are treated as typed into.
  function Test-TypedSession {
    if ($Host.Name -ne 'ConsoleHost') {
      return $true
    }
    # Input from a pipe or a file comes from a program, which wants the code.
    if ([Console]::IsInputRedirected) {
      return $false
    }
    try {
      $flags = [Reflection.BindingFlags]'Instance, NonPublic'
      $console = $Host.GetType().GetProperty('ExternalHost', $flags).GetValue(
          $Host, $null)
      foreach ($name in @('noExit', '_noExit')) {
        $field = $console.GetType().GetField($name, $flags)
        if ($field) {
          return [bool]$field.GetValue($console)
        }
      }
    } catch {
    }
    # Without the flag, keep exit codes reliable rather than windows open.
    return $false
  }

  $exitCode = 0
  $callerUICulture = [Threading.Thread]::CurrentThread.CurrentUICulture
  try {
    # Temporarily use English messages on this PowerShell thread only;
    # this does not change Windows settings. Restore the language in finally.
    [Threading.Thread]::CurrentThread.CurrentUICulture =
        [Globalization.CultureInfo]::GetCultureInfo('en-US')
    # The cast fails loudly should anything in Invoke-Main write output
    # besides its exit code.
    $exitCode = [int](Invoke-Main)
  } catch {
    if ($_.Exception.Data.Contains($ExitCodeKey)) {
      $exitCode = $_.Exception.Data[$ExitCodeKey]
    } else {
      Write-Log ('error: {0} (install.ps1 line {1})' -f
                 $_.Exception.Message, $_.InvocationInfo.ScriptLineNumber)
      $exitCode = 1
    }
  } finally {
    [Threading.Thread]::CurrentThread.CurrentUICulture = $callerUICulture
  }

  # exit ends only this script when it runs from a file. Through
  # Invoke-Expression it ends the whole session, which passes the code on to
  # a program but would close a window that the user typed the command into.
  # $MyInvocation.ScriptName is the file that called this block, if any.
  if ($MyInvocation.ScriptName -or -not (Test-TypedSession)) {
    exit $exitCode
  }
  $global:LASTEXITCODE = $exitCode
} @args

# SIG # Begin signature block
# MIIoqAYJKoZIhvcNAQcCoIIomTCCKJUCAQExDzANBglghkgBZQMEAgEFADB5Bgor
# BgEEAYI3AgEEoGswaTA0BgorBgEEAYI3AgEeMCYCAwEAAAQQH8w7YFlLCE63JNLG
# KX7zUQIBAAIBAAIBAAIBAAIBADAxMA0GCWCGSAFlAwQCAQUABCDbs9kjcIwvivcZ
# H9T2E6/u56ctOy2lDParK7/XBmlc+qCCDd4wggawMIIEmKADAgECAhAIrUCyYNKc
# TJ9ezam9k67ZMA0GCSqGSIb3DQEBDAUAMGIxCzAJBgNVBAYTAlVTMRUwEwYDVQQK
# EwxEaWdpQ2VydCBJbmMxGTAXBgNVBAsTEHd3dy5kaWdpY2VydC5jb20xITAfBgNV
# BAMTGERpZ2lDZXJ0IFRydXN0ZWQgUm9vdCBHNDAeFw0yMTA0MjkwMDAwMDBaFw0z
# NjA0MjgyMzU5NTlaMGkxCzAJBgNVBAYTAlVTMRcwFQYDVQQKEw5EaWdpQ2VydCwg
# SW5jLjFBMD8GA1UEAxM4RGlnaUNlcnQgVHJ1c3RlZCBHNCBDb2RlIFNpZ25pbmcg
# UlNBNDA5NiBTSEEzODQgMjAyMSBDQTEwggIiMA0GCSqGSIb3DQEBAQUAA4ICDwAw
# ggIKAoICAQDVtC9C0CiteLdd1TlZG7GIQvUzjOs9gZdwxbvEhSYwn6SOaNhc9es0
# JAfhS0/TeEP0F9ce2vnS1WcaUk8OoVf8iJnBkcyBAz5NcCRks43iCH00fUyAVxJr
# Q5qZ8sU7H/Lvy0daE6ZMswEgJfMQ04uy+wjwiuCdCcBlp/qYgEk1hz1RGeiQIXhF
# LqGfLOEYwhrMxe6TSXBCMo/7xuoc82VokaJNTIIRSFJo3hC9FFdd6BgTZcV/sk+F
# LEikVoQ11vkunKoAFdE3/hoGlMJ8yOobMubKwvSnowMOdKWvObarYBLj6Na59zHh
# 3K3kGKDYwSNHR7OhD26jq22YBoMbt2pnLdK9RBqSEIGPsDsJ18ebMlrC/2pgVItJ
# wZPt4bRc4G/rJvmM1bL5OBDm6s6R9b7T+2+TYTRcvJNFKIM2KmYoX7BzzosmJQay
# g9Rc9hUZTO1i4F4z8ujo7AqnsAMrkbI2eb73rQgedaZlzLvjSFDzd5Ea/ttQokbI
# YViY9XwCFjyDKK05huzUtw1T0PhH5nUwjewwk3YUpltLXXRhTT8SkXbev1jLchAp
# QfDVxW0mdmgRQRNYmtwmKwH0iU1Z23jPgUo+QEdfyYFQc4UQIyFZYIpkVMHMIRro
# OBl8ZhzNeDhFMJlP/2NPTLuqDQhTQXxYPUez+rbsjDIJAsxsPAxWEQIDAQABo4IB
# WTCCAVUwEgYDVR0TAQH/BAgwBgEB/wIBADAdBgNVHQ4EFgQUaDfg67Y7+F8Rhvv+
# YXsIiGX0TkIwHwYDVR0jBBgwFoAU7NfjgtJxXWRM3y5nP+e6mK4cD08wDgYDVR0P
# AQH/BAQDAgGGMBMGA1UdJQQMMAoGCCsGAQUFBwMDMHcGCCsGAQUFBwEBBGswaTAk
# BggrBgEFBQcwAYYYaHR0cDovL29jc3AuZGlnaWNlcnQuY29tMEEGCCsGAQUFBzAC
# hjVodHRwOi8vY2FjZXJ0cy5kaWdpY2VydC5jb20vRGlnaUNlcnRUcnVzdGVkUm9v
# dEc0LmNydDBDBgNVHR8EPDA6MDigNqA0hjJodHRwOi8vY3JsMy5kaWdpY2VydC5j
# b20vRGlnaUNlcnRUcnVzdGVkUm9vdEc0LmNybDAcBgNVHSAEFTATMAcGBWeBDAED
# MAgGBmeBDAEEATANBgkqhkiG9w0BAQwFAAOCAgEAOiNEPY0Idu6PvDqZ01bgAhql
# +Eg08yy25nRm95RysQDKr2wwJxMSnpBEn0v9nqN8JtU3vDpdSG2V1T9J9Ce7FoFF
# UP2cvbaF4HZ+N3HLIvdaqpDP9ZNq4+sg0dVQeYiaiorBtr2hSBh+3NiAGhEZGM1h
# mYFW9snjdufE5BtfQ/g+lP92OT2e1JnPSt0o618moZVYSNUa/tcnP/2Q0XaG3Ryw
# YFzzDaju4ImhvTnhOE7abrs2nfvlIVNaw8rpavGiPttDuDPITzgUkpn13c5Ubdld
# AhQfQDN8A+KVssIhdXNSy0bYxDQcoqVLjc1vdjcshT8azibpGL6QB7BDf5WIIIJw
# 8MzK7/0pNVwfiThV9zeKiwmhywvpMRr/LhlcOXHhvpynCgbWJme3kuZOX956rEnP
# LqR0kq3bPKSchh/jwVYbKyP/j7XqiHtwa+aguv06P0WmxOgWkVKLQcBIhEuWTatE
# QOON8BUozu3xGFYHKi8QxAwIZDwzj64ojDzLj4gLDb879M4ee47vtevLt/B3E+bn
# KD+sEq6lLyJsQfmCXBVmzGwOysWGw/YmMwwHS6DTBwJqakAwSEs0qFEgu60bhQji
# WQ1tygVQK+pKHJ6l/aCnHwZ05/LWUpD9r4VIIflXO7ScA+2GRfS0YW6/aOImYIbq
# yK+p/pQd52MbOoZWeE4wggcmMIIFDqADAgECAhALigxA3WFldMDjpNkEtg0fMA0G
# CSqGSIb3DQEBCwUAMGkxCzAJBgNVBAYTAlVTMRcwFQYDVQQKEw5EaWdpQ2VydCwg
# SW5jLjFBMD8GA1UEAxM4RGlnaUNlcnQgVHJ1c3RlZCBHNCBDb2RlIFNpZ25pbmcg
# UlNBNDA5NiBTSEEzODQgMjAyMSBDQTEwHhcNMjYxMDE5MDAwMDAwWhcNMjcxMDE4
# MjM1OTU5WjCBrjETMBEGCysGAQQBgjc8AgEDEwJTRzEdMBsGA1UEDwwUUHJpdmF0
# ZSBPcmdhbml6YXRpb24xEzARBgNVBAUTCjIwMjU0Mzg5M00xCzAJBgNVBAYTAlNH
# MRIwEAYDVQQHEwlTSU5HQVBPUkUxIDAeBgNVBAoTF0NJVFJPIExBQlMgUFRFLiBM
# SU1JVEVEMSAwHgYDVQQDExdDSVRSTyBMQUJTIFBURS4gTElNSVRFRDCCAaIwDQYJ
# KoZIhvcNAQEBBQADggGPADCCAYoCggGBANdlh49OYgt43NikALF34Qo8APAnHFNg
# MfPOOaoZhBJAlaH5w4hdBSzXsX580szni7cLy/YpXh8kELhX3WEVqMw8Xej1iUf9
# hp7AzIE2VQoaeDQSbCxcBq3lgWjS8Ema3qdt8yiLh0J+NsRIrMchENYu7oKRrYbZ
# 3n565hU6JYiAc1XeZSrjAldJZY3KcdtBMXgpPZovlb5VUCXAd2+vHqSqeSH2ZKQS
# 5h6PIRhkIgbyeJ1pX0O5CUVKVkrIEXIDfdf7RV+UiCwLi8s5ZS/gsZWgC3qPlwDt
# wLia+ZW3AKU3rjAE6MLirFS4pJFhcBl7sluZYW9w8gflmu2FdErIIiuuwmQf8avw
# fCorbk00qYd06Ky20vMFJMbMCQ2mZF81FTXxyYmEP+qpn6+eLIOscn0DEGYXct/5
# F7m+0iFc3ECB0wUXLGIopsySYHgrt2l+N4ZqJ6/8/5Mkmfm4RNDg8vw+lzNEj6Xk
# ABj83aGf9WJ/kq56IVsiF6bH9IUPByayFQIDAQABo4ICAjCCAf4wHwYDVR0jBBgw
# FoAUaDfg67Y7+F8Rhvv+YXsIiGX0TkIwHQYDVR0OBBYEFKv2/IdaVRouM3jXAWtV
# XAUyGsHVMD0GA1UdIAQ2MDQwMgYFZ4EMAQMwKTAnBggrBgEFBQcCARYbaHR0cDov
# L3d3dy5kaWdpY2VydC5jb20vQ1BTMA4GA1UdDwEB/wQEAwIHgDATBgNVHSUEDDAK
# BggrBgEFBQcDAzCBtQYDVR0fBIGtMIGqMFOgUaBPhk1odHRwOi8vY3JsMy5kaWdp
# Y2VydC5jb20vRGlnaUNlcnRUcnVzdGVkRzRDb2RlU2lnbmluZ1JTQTQwOTZTSEEz
# ODQyMDIxQ0ExLmNybDBToFGgT4ZNaHR0cDovL2NybDQuZGlnaWNlcnQuY29tL0Rp
# Z2lDZXJ0VHJ1c3RlZEc0Q29kZVNpZ25pbmdSU0E0MDk2U0hBMzg0MjAyMUNBMS5j
# cmwwgZQGCCsGAQUFBwEBBIGHMIGEMCQGCCsGAQUFBzABhhhodHRwOi8vb2NzcC5k
# aWdpY2VydC5jb20wXAYIKwYBBQUHMAKGUGh0dHA6Ly9jYWNlcnRzLmRpZ2ljZXJ0
# LmNvbS9EaWdpQ2VydFRydXN0ZWRHNENvZGVTaWduaW5nUlNBNDA5NlNIQTM4NDIw
# MjFDQTEuY3J0MAkGA1UdEwQCMAAwDQYJKoZIhvcNAQELBQADggIBABKTkAa8Snvl
# sitt2bykxmm9waqm+Bsze1aOlnK46XxT+qT1Lf1sAdUTYNdwTJ1t5NWwxgJYTEKT
# rI/SxzCyisIdKStbRP6KcIPm3F66MzHQQlbg1g0xlkSEzF5h+7cgB+jYXaVbB4FC
# co93zMOKqQ5eCQv7egjRiUyIB3qRxD87RtdHK4ZG61injb2yo62fDwJs/Ku2DuzZ
# 7qs5fOYu+FOl9kkVVyiHVI8P92L4mLGvLgOkdn44xg0ukQ0p9EXv7engrCcS+QaK
# z/f2JzCbLj7wNitj7tNLHXf5r8BQd3tuYcdi3l9JRYlpgPsmQ6wNbZ29Lpfcaju/
# oHrkwo/lYQVXQouEZawhSZ56N6/p9NxYKkWS7yGtvs2CLXTBKXUEx9Pb9ZL12coE
# 2uChR3N4hA5c9PbTeY7I8fQrN+lHKHnOEU12qgXVqevBveR4cgSeoQvt1KH9xKNU
# 1d+wH5Dlf7HdAopJXxV2L2XIVXO/QLIHRRMXbRHu7DgJxAEgpWy+NIT69yNY1On/
# nz3iv/DVIv6mPU5aZSpijttcvGB7aebMgGaZekRKIBPQ2zgRF4K3OOpDCDg4D1L2
# 9miivpMAG18iXfZfL/GFMXkGCDAEOHLtZGCArEagO16LfoxdS+tL/RcaEja6xJ2b
# ceYdG+ITbQDbsYfc+bqCXJWQm668HvuVMYIaIDCCGhwCAQEwfTBpMQswCQYDVQQG
# EwJVUzEXMBUGA1UEChMORGlnaUNlcnQsIEluYy4xQTA/BgNVBAMTOERpZ2lDZXJ0
# IFRydXN0ZWQgRzQgQ29kZSBTaWduaW5nIFJTQTQwOTYgU0hBMzg0IDIwMjEgQ0Ex
# AhALigxA3WFldMDjpNkEtg0fMA0GCWCGSAFlAwQCAQUAoHwwEAYKKwYBBAGCNwIB
# DDECMAAwGQYJKoZIhvcNAQkDMQwGCisGAQQBgjcCAQQwHAYKKwYBBAGCNwIBCzEO
# MAwGCisGAQQBgjcCARUwLwYJKoZIhvcNAQkEMSIEIH7A+y45BRhTcn8RfrByoaFW
# BTKKmRcu0cMSqGCFRqkKMA0GCSqGSIb3DQEBAQUABIIBgKARMT4MJ3WrYXdnpflT
# w1WH3t0o8bsrQ3BuOqS91RoGyTBy/iPr5PL/n9MZLHQ9SYbIr7wGbhXDcoUSbaGb
# msrEG8y9AtCWrosQNkP1ktoTPm7FOc81YRAv3Xrwx1/m/W8NtTCpBEqF1OZQdUa3
# /Nryn/3sfLNZgP0lWIADJBn7rQpzKgsNYumXQzgZZ3iNFxefBRcmYT840VrSZ0Tx
# EPdpScYmJxhpCNGWyVS7u3FqCi0QwR/5dnGrwPnlOZtY4GfwxzsymO/UtxCGDV1t
# hrLvYaAMfsFOCQxZs+rWvoDv1vyO5VoKDbNFw2giJHZsfdNW9VEx7qLNwugOZI3p
# 7Miw6QHT4+8zsFUifdDOWxu82PD9Q3CNdcEM/spXpP3JrhzH2DvdCMMsdkIKZmWh
# ev9tF3EnnQ2HgH0LMq86lYKeWwGxMcCaFp+GAj1lnQgQEIFoC2bcbc2rPqDGQUJ2
# xf2Bf4/PGNjfwilz5LQLuUmart7DQyAbRZJpy8dKDdKJpaGCF3YwghdyBgorBgEE
# AYI3AwMBMYIXYjCCF14GCSqGSIb3DQEHAqCCF08wghdLAgEDMQ8wDQYJYIZIAWUD
# BAIBBQAwdwYLKoZIhvcNAQkQAQSgaARmMGQCAQEGCWCGSAGG/WwHATAxMA0GCWCG
# SAFlAwQCAQUABCCx7ASYWnIH2vRbCguICfaLDxgwVvNw4vwcwTYnWE8LhQIQd9Rm
# cJ8ruHbvqvqGtHupThgPMjAyNjEyMTQwNTA2NDhaoIITOjCCBu0wggTVoAMCAQIC
# EAhP3DNPfkVO28MPj/mSGDUwDQYJKoZIhvcNAQELBQAwaTELMAkGA1UEBhMCVVMx
# FzAVBgNVBAoTDkRpZ2lDZXJ0LCBJbmMuMUEwPwYDVQQDEzhEaWdpQ2VydCBUcnVz
# dGVkIEc0IFRpbWVTdGFtcGluZyBSU0E0MDk2IFNIQTI1NiAyMDI1IENBMTAeFw0y
# NjA4MDUwMDAwMDBaFw0zNzExMDQyMzU5NTlaMGMxCzAJBgNVBAYTAlVTMRcwFQYD
# VQQKEw5EaWdpQ2VydCwgSW5jLjE7MDkGA1UEAxMyRGlnaUNlcnQgU0hBMjU2IFJT
# QTQwOTYgVGltZXN0YW1wIFJlc3BvbmRlciAyMDI2IDEwggIiMA0GCSqGSIb3DQEB
# AQUAA4ICDwAwggIKAoICAQC2e6byyf7NSvjUm0xls/04xjD4fAkOkbnGQi7+Wpx8
# 1iYxfzViaxSIctuH3KSl5YEYpMuFgGsA31N2D9ATMbfZdw5uaAhuWevQKhDdZIB4
# NnqcfpfpWQXJiQnDdAElETC+bhSEvNLGbA8DtwUpFMQ4yyYQSPqomT92osQAv6hB
# i47ATZS6JfVWe6XxhF4jJZ3iSAuf2Cros1czRSmWRHqMv9AfGZvp8ygYElhudpQj
# tcPpwoOl6QrZJUyV3iINvN4cO05prGV0fkjG426xDr2d3z9lcSIHkdvGPdGUrXdx
# fVbgOUVcp2/8ISEzwKPW++Wa+E2ujI91EZtukGWDJ/xZ27k3oHKEXBRGfRTqjOU+
# jE3ba/5++JSE/7oNHnjs5mekExYN96LV/mxUbCKJb8pBNY4r3uD7hEmk/M81XhVg
# wDA7aMzYC3LZBg9WY5BMmbSay5ecmtJuXaB/0nKWmQmVZeqTVDgsmzHP5MQuhAJk
# iWNuC9MmCg9TZHXbJ2/yLVSov9p16UDTLtT0+aa1vN71fHeu1qMLlLNB3WOB/ADC
# xr3S/1hxI92Z6jKgEED/btwIvbfuXkNNhg8MtDg43c4tMZae9FvqMOt/9PvmAxF9
# TNIsIFB8G6yb36ZJZGUL8N/pL971DyLXcK6HM5PYnH5X+eVtczhCgHCVQCF6XDAl
# PQIDAQABo4IBlTCCAZEwDAYDVR0TAQH/BAIwADAdBgNVHQ4EFgQUFMljijAu1Er7
# bpTz5uNAfvXszeIwHwYDVR0jBBgwFoAU729TSunkBnx6yuKQVvYv1Ensy04wDgYD
# VR0PAQH/BAQDAgeAMBYGA1UdJQEB/wQMMAoGCCsGAQUFBwMIMIGVBggrBgEFBQcB
# AQSBiDCBhTAkBggrBgEFBQcwAYYYaHR0cDovL29jc3AuZGlnaWNlcnQuY29tMF0G
# CCsGAQUFBzAChlFodHRwOi8vY2FjZXJ0cy5kaWdpY2VydC5jb20vRGlnaUNlcnRU
# cnVzdGVkRzRUaW1lU3RhbXBpbmdSU0E0MDk2U0hBMjU2MjAyNUNBMS5jcnQwXwYD
# VR0fBFgwVjBUoFKgUIZOaHR0cDovL2NybDMuZGlnaWNlcnQuY29tL0RpZ2lDZXJ0
# VHJ1c3RlZEc0VGltZVN0YW1waW5nUlNBNDA5NlNIQTI1NjIwMjVDQTEuY3JsMCAG
# A1UdIAQZMBcwCAYGZ4EMAQQCMAsGCWCGSAGG/WwHATANBgkqhkiG9w0BAQsFAAOC
# AgEAjcU6YR6dUgrfmawJgH59KECxa9Ji8sEi2g10CBDaMiqsaxWyW5cwlT/6ZF5s
# FznazqVsoC85U9dqLOYqQwst+UQQoNlDHgKRLa3xoc+OReFreFhnTXSG0Vrd2E2C
# ZqUfm+5a+He1MJ/h+tNLuA+0Zzhn/Fo+FDYAHWZHx4R79ZsfRFYe9UiXpXBDf6Dk
# Uo183Y38NYmR/XfDYf7YZ+oR9t3flbDwK+hgGMs0gNNp1w9Z2CyOyI5or/sSwomA
# uNQ0hWC9xoU4stD8aWsD7RkcmgVRs6vlIk3zPKQ+ylcheWkMlj+CoVRlFE55pv0Z
# WCaFt04lwP/rdGHE9qEVQZtyRE42ox7oNgC/r+Y4bSlZ3dw9K2x1xLtu6PkPKeLB
# FjzKigwfqm3Hm+k/+lnME8F5kPZTgiy2HLEHklpryqs6QHnPXrRNeIzkAMyylnRN
# 8P0wmirS0WkU+ywpEWFZ4QNg+9xS43tTuW9x0eXh7NDc1P/sV+zWxHXKH8tFt1nc
# HdVzqrZaYPyYMLSn2TOXajveJW1L3joiQSPsWRGxkbDDW15jERFE4LvjnGu2O9zD
# 1nLJSMdlYZEikl4w2w+q4IN/R+TIe0H4ngCI1moJCTbevGH4punIxM1Uoi0nmX3Z
# K+XbRT01uowE5ViXWHng0RgsmrX/EdYUo80r3TfMlkD0/YMwgga0MIIEnKADAgEC
# AhANx6xXBf8hmS5AQyIMOkmGMA0GCSqGSIb3DQEBCwUAMGIxCzAJBgNVBAYTAlVT
# MRUwEwYDVQQKEwxEaWdpQ2VydCBJbmMxGTAXBgNVBAsTEHd3dy5kaWdpY2VydC5j
# b20xITAfBgNVBAMTGERpZ2lDZXJ0IFRydXN0ZWQgUm9vdCBHNDAeFw0yNTA1MDcw
# MDAwMDBaFw0zODAxMTQyMzU5NTlaMGkxCzAJBgNVBAYTAlVTMRcwFQYDVQQKEw5E
# aWdpQ2VydCwgSW5jLjFBMD8GA1UEAxM4RGlnaUNlcnQgVHJ1c3RlZCBHNCBUaW1l
# U3RhbXBpbmcgUlNBNDA5NiBTSEEyNTYgMjAyNSBDQTEwggIiMA0GCSqGSIb3DQEB
# AQUAA4ICDwAwggIKAoICAQC0eDHTCphBcr48RsAcrHXbo0ZodLRRF51NrY0NlLWZ
# loMsVO1DahGPNRcybEKq+RuwOnPhof6pvF4uGjwjqNjfEvUi6wuim5bap+0lgloM
# 2zX4kftn5B1IpYzTqpyFQ/4Bt0mAxAHeHYNnQxqXmRinvuNgxVBdJkf77S2uPoCj
# 7GH8BLuxBG5AvftBdsOECS1UkxBvMgEdgkFiDNYiOTx4OtiFcMSkqTtF2hfQz3zQ
# Sku2Ws3IfDReb6e3mmdglTcaarps0wjUjsZvkgFkriK9tUKJm/s80FiocSk1VYLZ
# lDwFt+cVFBURJg6zMUjZa/zbCclF83bRVFLeGkuAhHiGPMvSGmhgaTzVyhYn4p0+
# 8y9oHRaQT/aofEnS5xLrfxnGpTXiUOeSLsJygoLPp66bkDX1ZlAeSpQl92QOMeRx
# ykvq6gbylsXQskBBBnGy3tW/AMOMCZIVNSaz7BX8VtYGqLt9MmeOreGPRdtBx3yG
# OP+rx3rKWDEJlIqLXvJWnY0v5ydPpOjL6s36czwzsucuoKs7Yk/ehb//Wx+5kMqI
# MRvUBDx6z1ev+7psNOdgJMoiwOrUG2ZdSoQbU2rMkpLiQ6bGRinZbI4OLu9BMIFm
# 1UUl9VnePs6BaaeEWvjJSjNm2qA+sdFUeEY0qVjPKOWug/G6X5uAiynM7Bu2ayBj
# UwIDAQABo4IBXTCCAVkwEgYDVR0TAQH/BAgwBgEB/wIBADAdBgNVHQ4EFgQU729T
# SunkBnx6yuKQVvYv1Ensy04wHwYDVR0jBBgwFoAU7NfjgtJxXWRM3y5nP+e6mK4c
# D08wDgYDVR0PAQH/BAQDAgGGMBMGA1UdJQQMMAoGCCsGAQUFBwMIMHcGCCsGAQUF
# BwEBBGswaTAkBggrBgEFBQcwAYYYaHR0cDovL29jc3AuZGlnaWNlcnQuY29tMEEG
# CCsGAQUFBzAChjVodHRwOi8vY2FjZXJ0cy5kaWdpY2VydC5jb20vRGlnaUNlcnRU
# cnVzdGVkUm9vdEc0LmNydDBDBgNVHR8EPDA6MDigNqA0hjJodHRwOi8vY3JsMy5k
# aWdpY2VydC5jb20vRGlnaUNlcnRUcnVzdGVkUm9vdEc0LmNybDAgBgNVHSAEGTAX
# MAgGBmeBDAEEAjALBglghkgBhv1sBwEwDQYJKoZIhvcNAQELBQADggIBABfO+xaA
# HP4HPRF2cTC9vgvItTSmf83Qh8WIGjB/T8ObXAZz8OjuhUxjaaFdleMM0lBryPTQ
# M2qEJPe36zwbSI/mS83afsl3YTj+IQhQE7jU/kXjjytJgnn0hvrV6hqWGd3rLAUt
# 6vJy9lMDPjTLxLgXf9r5nWMQwr8Myb9rEVKChHyfpzee5kH0F8HABBgr0UdqirZ7
# bowe9Vj2AIMD8liyrukZ2iA/wdG2th9y1IsA0QF8dTXqvcnTmpfeQh35k5zOCPmS
# Nq1UH410ANVko43+Cdmu4y81hjajV/gxdEkMx1NKU4uHQcKfZxAvBAKqMVuqte69
# M9J6A47OvgRaPs+2ykgcGV00TYr2Lr3ty9qIijanrUR3anzEwlvzZiiyfTPjLbnF
# RsjsYg39OlV8cipDoq7+qNNjqFzeGxcytL5TTLL4ZaoBdqbhOhZ3ZRDUphPvSRmM
# Thi0vw9vODRzW6AxnJll38F0cuJG7uEBYTptMSbhdhGQDpOXgpIUsWTjd6xpR6oa
# Qf/DJbg3s6KCLPAlZ66RzIg9sC+NJpud/v4+7RWsWCiKi9EOLLHfMR2ZyJ/+xhCx
# 9yHbxtl5TPau1j/1MIDpMPx0LckTetiSuEtQvLsNz3Qbp7wGWqbIiOWCnb5WqxL3
# /BAPvIXKUjPSxyZsq8WhbaM2tszWkPZPubdcMIIFjTCCBHWgAwIBAgIQDpsYjvnQ
# Lefv21DiCEAYWjANBgkqhkiG9w0BAQwFADBlMQswCQYDVQQGEwJVUzEVMBMGA1UE
# ChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3d3cuZGlnaWNlcnQuY29tMSQwIgYD
# VQQDExtEaWdpQ2VydCBBc3N1cmVkIElEIFJvb3QgQ0EwHhcNMjIwODAxMDAwMDAw
# WhcNMzExMTA5MjM1OTU5WjBiMQswCQYDVQQGEwJVUzEVMBMGA1UEChMMRGlnaUNl
# cnQgSW5jMRkwFwYDVQQLExB3d3cuZGlnaWNlcnQuY29tMSEwHwYDVQQDExhEaWdp
# Q2VydCBUcnVzdGVkIFJvb3QgRzQwggIiMA0GCSqGSIb3DQEBAQUAA4ICDwAwggIK
# AoICAQC/5pBzaN675F1KPDAiMGkz7MKnJS7JIT3yithZwuEppz1Yq3aaza57G4QN
# xDAf8xukOBbrVsaXbR2rsnnyyhHS5F/WBTxSD1Ifxp4VpX6+n6lXFllVcq9ok3DC
# srp1mWpzMpTREEQQLt+C8weE5nQ7bXHiLQwb7iDVySAdYyktzuxeTsiT+CFhmzTr
# BcZe7FsavOvJz82sNEBfsXpm7nfISKhmV1efVFiODCu3T6cw2Vbuyntd463JT17l
# Necxy9qTXtyOj4DatpGYQJB5w3jHtrHEtWoYOAMQjdjUN6QuBX2I9YI+EJFwq1WC
# QTLX2wRzKm6RAXwhTNS8rhsDdV14Ztk6MUSaM0C/CNdaSaTC5qmgZ92kJ7yhTzm1
# EVgX9yRcRo9k98FpiHaYdj1ZXUJ2h4mXaXpI8OCiEhtmmnTK3kse5w5jrubU75KS
# Op493ADkRSWJtppEGSt+wJS00mFt6zPZxd9LBADMfRyVw4/3IbKyEbe7f/LVjHAs
# QWCqsWMYRJUadmJ+9oCw++hkpjPRiQfhvbfmQ6QYuKZ3AeEPlAwhHbJUKSWJbOUO
# UlFHdL4mrLZBdd56rF+NP8m800ERElvlEFDrMcXKchYiCd98THU/Y+whX8QgUWtv
# sauGi0/C1kVfnSD8oR7FwI+isX4KJpn15GkvmB0t9dmpsh3lGwIDAQABo4IBOjCC
# ATYwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4EFgQU7NfjgtJxXWRM3y5nP+e6mK4c
# D08wHwYDVR0jBBgwFoAUReuir/SSy4IxLVGLp6chnfNtyA8wDgYDVR0PAQH/BAQD
# AgGGMHkGCCsGAQUFBwEBBG0wazAkBggrBgEFBQcwAYYYaHR0cDovL29jc3AuZGln
# aWNlcnQuY29tMEMGCCsGAQUFBzAChjdodHRwOi8vY2FjZXJ0cy5kaWdpY2VydC5j
# b20vRGlnaUNlcnRBc3N1cmVkSURSb290Q0EuY3J0MEUGA1UdHwQ+MDwwOqA4oDaG
# NGh0dHA6Ly9jcmwzLmRpZ2ljZXJ0LmNvbS9EaWdpQ2VydEFzc3VyZWRJRFJvb3RD
# QS5jcmwwEQYDVR0gBAowCDAGBgRVHSAAMA0GCSqGSIb3DQEBDAUAA4IBAQBwoL9D
# XFXnOF+go3QbPbYW1/e/Vwe9mqyhhyzshV6pGrsi+IcaaVQi7aSId229GhT0E0p6
# Ly23OO/0/4C5+KH38nLeJLxSA8hO0Cre+i1Wz/n096wwepqLsl7Uz9FDRJtDIeuW
# cqFItJnLnU+nBgMTdydE1Od/6Fmo8L8vC6bp8jQ87PcDx4eo0kxAGTVGamlUsLih
# Vo7spNU96LHc/RzY9HdaXFSMb++hUD38dglohJ9vytsgjTVgHAIDyyCwrFigDkBj
# xZgiwbJZ9VVrzyerbHbObyMt9H5xaiNrIv8SuFQtJ37YOtnwtoeW/VvRXKwYw02f
# c7cBqZ9Xql4o4rmUMYIDfDCCA3gCAQEwfTBpMQswCQYDVQQGEwJVUzEXMBUGA1UE
# ChMORGlnaUNlcnQsIEluYy4xQTA/BgNVBAMTOERpZ2lDZXJ0IFRydXN0ZWQgRzQg
# VGltZVN0YW1waW5nIFJTQTQwOTYgU0hBMjU2IDIwMjUgQ0ExAhAIT9wzT35FTtvD
# D4/5khg1MA0GCWCGSAFlAwQCAQUAoIHRMBoGCSqGSIb3DQEJAzENBgsqhkiG9w0B
# CRABBDAcBgkqhkiG9w0BCQUxDxcNMjYxMjE0MDUwNjQ4WjArBgsqhkiG9w0BCRAC
# DDEcMBowGDAWBBRR2avaA0lz2E9CZqykgkjms2nEOTAvBgkqhkiG9w0BCQQxIgQg
# SFE0m2d82EUMBDkxXY4Sb7kWI5yFP8KapQGPgFM3+kAwNwYLKoZIhvcNAQkQAi8x
# KDAmMCQwIgQgLaCdp/QTH5/nLbbF5unJZWdVrwQ/HqdCzA0hIOFB6/wwDQYJKoZI
# hvcNAQEBBQAEggIAUknHkdhzi0c0iszLN1HYFY2rCFU00j2RCCrNLL9NvIKd8Qap
# bHTfEaQF0Fc6k3AmG/UO2MY1dDnHuh+u+HpW7LDgcNeJdjXotjC2b2OTh7ImwYrE
# 3zpiytf5+6ru4Odf+TbJbw8gyTzG2GnfSgE9iXsk3rBrYsqK1Z4pDMFLCnW4iQzi
# 1BPHktWO7EmOD0yihs4DkTrRHUBvpm8pI2bIOcY1pOM5030f9k7AdA89LNWO+Kle
# bHRaiXKQZf9iz6zeaugtHFSPDYSFkGLlbPiQs6PAmj8pZDW2kzxUMRlzlEqDoOKK
# 4K11s6+ZhcNHyzoONyqGJc9BElDhS2FPRlghpLt67PqQG8b7FUOL/1PMJqNCvHlO
# /wwAC18fdzPakS9+kHxFoPxGLV9AC5WOcd2ISAEE5vxOa1D7wVX94+3k0axo7Ipn
# CbtfNkG3yMKGx8GPpF0wqrXNFzY6T5cd2hyEC8RPvqOSN+BjBn7YDxXHjmOmweu8
# e+Kb0j5NT56BnWpzx9/lmUgeSxh5b8Trbw2jxzSxWFS9dkzkr4OO0r3HIsC5FSqD
# /A9bRZ4SLvHtRkNBhZwztzMqZYi2jqI2ghzQXhOoQP1kcdbx212UIGYHahE76eEc
# bxoF0EDoir7BHBCVI2kefytKaUTj+/EADvvhZvr75YmyTX5oEZ3M/lTqx2Q=
# SIG # End signature block
