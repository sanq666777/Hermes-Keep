param(
  [int]$TargetPid = 0,
  [string]$Marker = ''
)

$ErrorActionPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class WinFocusHelper {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static IntPtr FindMainWindow(uint targetPid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hwnd, l) => {
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pid == targetPid) {
        var cls = new StringBuilder(128);
        GetClassName(hwnd, cls, 128);
        if (cls.ToString().StartsWith("Chrome_WidgetWin")) {
          found = hwnd;
          return false;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static void ForceForeground(IntPtr hwnd) {
    if (hwnd == IntPtr.Zero) return;
    if (IsIconic(hwnd)) {
      ShowWindow(hwnd, 9);
    } else {
      ShowWindow(hwnd, 5);
    }
    IntPtr fg = GetForegroundWindow();
    uint pid;
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out pid) : 0;
    uint curThread = GetCurrentThreadId();
    uint targetThread = GetWindowThreadProcessId(hwnd, out pid);

    keybd_event(0x12, 0x38, 0, UIntPtr.Zero);
    keybd_event(0x12, 0x38, 2, UIntPtr.Zero);

    bool attachedFg = false;
    bool attachedTarget = false;
    if (fgThread != 0 && fgThread != curThread) attachedFg = AttachThreadInput(fgThread, curThread, true);
    if (targetThread != 0 && targetThread != curThread) attachedTarget = AttachThreadInput(targetThread, curThread, true);

    SetWindowPos(hwnd, new IntPtr(-1), 0, 0, 0, 0, 0x0043);
    SetWindowPos(hwnd, new IntPtr(-2), 0, 0, 0, 0, 0x0043);
    BringWindowToTop(hwnd);
    SetForegroundWindow(hwnd);

    if (attachedTarget) AttachThreadInput(targetThread, curThread, false);
    if (attachedFg) AttachThreadInput(fgThread, curThread, false);
  }
}
"@

$wshell = New-Object -ComObject WScript.Shell

for ($i = 0; $i -lt 30; $i++) {
  $pids = @()
  if ($TargetPid -gt 0) {
    $gp0 = Get-Process -Id $TargetPid
    if ($gp0) { $pids += $TargetPid }
  }
  if ($pids.Count -eq 0 -and $Marker) {
    $procs = Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" | Where-Object {
      $_.CommandLine -and
      $_.CommandLine.IndexOf($Marker, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -and
      $_.CommandLine.IndexOf('--type=', [System.StringComparison]::OrdinalIgnoreCase) -lt 0
    }
    foreach ($p in $procs) { $pids += [int]$p.ProcessId }
  }
  foreach ($pidItem in $pids) {
    $hwnd = [WinFocusHelper]::FindMainWindow([uint32]$pidItem)
    if ($hwnd -eq [IntPtr]::Zero) {
      $gp = Get-Process -Id $pidItem
      if ($gp -and $gp.MainWindowHandle -ne 0) { $hwnd = $gp.MainWindowHandle }
    }
    if ($hwnd -ne [IntPtr]::Zero) {
      $wshell.AppActivate([int]$pidItem) | Out-Null
      [WinFocusHelper]::ForceForeground($hwnd)
      exit 0
    }
  }
  Start-Sleep -Milliseconds 100
}
