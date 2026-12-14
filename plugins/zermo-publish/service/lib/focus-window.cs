using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class FocusWindow {
  delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  static IntPtr FindChromeWindow(HashSet<uint> pids) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hwnd, l) => {
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pids.Contains(pid) && IsWindowVisible(hwnd)) {
        var cls = new StringBuilder(128);
        GetClassName(hwnd, cls, 128);
        if (cls.ToString() == "Chrome_WidgetWin_1" && GetWindowTextLength(hwnd) > 0) {
          found = hwnd;
          return false;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  static HashSet<uint> FindPidsByMarker(string marker) {
    var set = new HashSet<uint>();
    if (string.IsNullOrEmpty(marker)) return set;
    try {
      using (var searcher = new ManagementObjectSearcher("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='chrome.exe' OR Name='msedge.exe'")) {
        foreach (ManagementObject obj in searcher.Get()) {
          var cmd = obj["CommandLine"] as string;
          if (!string.IsNullOrEmpty(cmd) &&
              cmd.IndexOf(marker, StringComparison.OrdinalIgnoreCase) >= 0 &&
              cmd.IndexOf("--type=", StringComparison.OrdinalIgnoreCase) < 0) {
            set.Add(Convert.ToUInt32(obj["ProcessId"]));
          }
        }
      }
    } catch {}
    return set;
  }

  static void ForceForeground(IntPtr hwnd) {
    if (hwnd == IntPtr.Zero) return;
    ShowWindow(hwnd, IsIconic(hwnd) ? 9 : 5);

    uint dummy;
    IntPtr fg = GetForegroundWindow();
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
    uint curThread = GetCurrentThreadId();
    uint targetThread = GetWindowThreadProcessId(hwnd, out dummy);

    keybd_event(0x12, 0x38, 0, UIntPtr.Zero);
    keybd_event(0x12, 0x38, 2, UIntPtr.Zero);

    bool attachedFg = fgThread != 0 && fgThread != curThread && AttachThreadInput(fgThread, curThread, true);
    bool attachedTarget = targetThread != 0 && targetThread != curThread && AttachThreadInput(targetThread, curThread, true);

    SetWindowPos(hwnd, new IntPtr(-1), 0, 0, 0, 0, 0x0043);
    BringWindowToTop(hwnd);
    SetForegroundWindow(hwnd);
    Thread.Sleep(80);
    SetWindowPos(hwnd, new IntPtr(-2), 0, 0, 0, 0, 0x0043);
    SetForegroundWindow(hwnd);

    if (attachedTarget) AttachThreadInput(targetThread, curThread, false);
    if (attachedFg) AttachThreadInput(fgThread, curThread, false);
  }

  [STAThread]
  static int Main(string[] args) {
    uint directPid = 0;
    string marker = "";
    bool existingOnly = false;
    if (args.Length >= 1) uint.TryParse(args[0], out directPid);
    if (args.Length >= 2) marker = args[1] ?? "";
    if (args.Length >= 3 && args[2] == "--existing") existingOnly = true;

    if (existingOnly) {
      var pids = FindPidsByMarker(marker);
      if (pids.Count > 0) {
        IntPtr hwnd = FindChromeWindow(pids);
        if (hwnd != IntPtr.Zero) {
          ForceForeground(hwnd);
          return 0;
        }
      }
      return 2;
    }

    for (int i = 0; i < 60; i++) {
      var pids = new HashSet<uint>();
      if (directPid > 0) {
        try {
          using (var p = Process.GetProcessById((int)directPid)) {
            if (!p.HasExited) pids.Add(directPid);
          }
        } catch {}
      }
      if (pids.Count == 0 || i >= 4) {
        foreach (var mp in FindPidsByMarker(marker)) pids.Add(mp);
      }
      if (pids.Count > 0) {
        IntPtr hwnd = FindChromeWindow(pids);
        if (hwnd != IntPtr.Zero) {
          ForceForeground(hwnd);
          return 0;
        }
      }
      Thread.Sleep(50);
    }
    return 0;
  }
}
