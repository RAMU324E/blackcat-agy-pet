'use strict';
// Lightweight Windows Win32 tracker for Antigravity's visible desktop window bounds.
// Uses standard Windows Desktop Window Manager APIs (DwmGetWindowAttribute / GetForegroundWindow)
// so the transparent pet window stays snugly anchored in Antigravity's bottom-right corner.

const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

const PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Text;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class AgyWinTrack {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out RECT rect, int size);

    public static string Poll(uint selfPid) {
        IntPtr fg = GetForegroundWindow();
        uint fgPid = 0;
        if (fg != IntPtr.Zero) GetWindowThreadProcessId(fg, out fgPid);

        IntPtr bestHwnd = IntPtr.Zero;
        long bestArea = -1;
        bool agyIsFg = false;

        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd)) return true;
            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == 0 || pid == selfPid) return true;

            string pname = "";
            try { pname = Process.GetProcessById((int)pid).ProcessName; } catch { return true; }
            if (pname.IndexOf("uninstall", StringComparison.OrdinalIgnoreCase) >= 0) return true;
            var sb = new StringBuilder(256);
            GetWindowText(hWnd, sb, 256);
            string title = sb.ToString();

            bool match = pname.IndexOf("antigravity", StringComparison.OrdinalIgnoreCase) >= 0;
            if (!match) return true;
            if (title.IndexOf("agy-catgirl-pet", StringComparison.OrdinalIgnoreCase) >= 0
                || title.IndexOf("blackcat-agy-pet", StringComparison.OrdinalIgnoreCase) >= 0) return true;

            if (IsIconic(hWnd)) {
                if (bestHwnd == IntPtr.Zero) {
                    bestHwnd = hWnd;
                    bestArea = 0;
                }
                return true;
            }

            RECT r;
            int hr = DwmGetWindowAttribute(hWnd, 9, out r, Marshal.SizeOf(typeof(RECT)));
            if (hr != 0) GetWindowRect(hWnd, out r);
            long w = r.Right - r.Left;
            long h = r.Bottom - r.Top;
            if (w < 360 || h < 260) return true;

            long area = w * h;
            if (hWnd == fg) {
                agyIsFg = true;
                bestHwnd = hWnd;
                bestArea = long.MaxValue;
                return false;
            }
            if (area > bestArea) {
                bestArea = area;
                bestHwnd = hWnd;
            }
            return true;
        }, IntPtr.Zero);

        if (bestHwnd == IntPtr.Zero) {
            return "{\\"found\\":false}";
        }

        bool iconic = IsIconic(bestHwnd);
        RECT rect;
        if (DwmGetWindowAttribute(bestHwnd, 9, out rect, Marshal.SizeOf(typeof(RECT))) != 0) {
            GetWindowRect(bestHwnd, out rect);
        }
        uint dpi = 96;
        try { dpi = GetDpiForWindow(bestHwnd); if (dpi == 0) dpi = 96; } catch {}
        bool active = agyIsFg || (fgPid == selfPid);

        return string.Format(
            "{{\\"found\\":true,\\"minimized\\":{0},\\"active\\":{1},\\"dpi\\":{2},\\"rect\\":{{\\"left\\":{3},\\"top\\":{4},\\"right\\":{5},\\"bottom\\":{6}}}}}",
            iconic ? "true" : "false",
            active ? "true" : "false",
            dpi, rect.Left, rect.Top, rect.Right, rect.Bottom
        );
    }
}
"@
$selfPid = [uint32]$env:PET_SELF_PID
$last = ""
while ($true) {
    $line = [AgyWinTrack]::Poll($selfPid)
    if ($line -ne $last) {
        [Console]::Out.WriteLine($line)
        [Console]::Out.Flush()
        $last = $line
    }
    Start-Sleep -Milliseconds 220
}
`;

class AgyWindowTracker extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.lastState = { found: false, minimized: false, active: false, dpi: 96, rect: null };
  }

  start() {
    if (process.platform !== 'win32' || this.proc) return;
    const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
    this.proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        env: { ...process.env, PET_SELF_PID: String(process.pid) },
      },
    );

    let buf = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        try {
          const parsed = JSON.parse(line);
          this.lastState = parsed;
          this.emit('update', parsed);
        } catch {}
      }
    });

    this.proc.on('exit', () => {
      this.proc = null;
    });
  }

  stop() {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {}
      this.proc = null;
    }
  }
}

module.exports = { AgyWindowTracker };
