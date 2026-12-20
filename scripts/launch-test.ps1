# LetxCode Apps: does an installed app open, and does the program stay responsive and go away when closed?
# Runs on Windows against a built "LetxCode Apps.exe". Exit code 0 = every check passed.
#   powershell -ExecutionPolicy Bypass -File scripts/launch-test.ps1 -Exe "src-tauri\target\release\LetxCode Apps.exe"
param([Parameter(Mandatory = $true)][string]$Exe)
$ErrorActionPreference = 'Stop'

Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string n);
  [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<string> Visible(uint pid) {
    var o = new List<string>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(256); GetWindowText(h, s, 256); if (s.Length > 0) o.Add(h.ToInt64() + "|" + s); }
      return true; }, IntPtr.Zero);
    return o;
  }
  // True when the instance's message window answers within ms (a hung main thread does not).
  public static bool Answers(string id, uint ms) {
    var h = FindWindow(id + "-sic", id + "-siw"); if (h == IntPtr.Zero) return false;
    IntPtr r; return SendMessageTimeout(h, 0 /*WM_NULL*/, IntPtr.Zero, IntPtr.Zero, 2 /*SMTO_ABORTIFHUNG*/, ms, out r) != IntPtr.Zero;
  }
}
"@

$ID = 'app.freeman.apps'
$name = [IO.Path]::GetFileNameWithoutExtension($Exe)
$data = Join-Path $env:LOCALAPPDATA $ID
$results = [ordered]@{}
$failed = 0
function Check($label, [bool]$ok, $detail) {
  $script:results[$label] = @{ ok = $ok; detail = "$detail" }
  if (-not $ok) { $script:failed++ }
  Write-Host ("{0}  {1}  {2}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $label, $detail)
}
function Stop-All { Get-Process -Name $name, msedgewebview2 -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3 }
function Wait-Window($p, $title, $secs) {
  $t = [Diagnostics.Stopwatch]::StartNew()
  while ($t.Elapsed.TotalSeconds -lt $secs) {
    $w = [W]::Visible([uint32]$p.Id) | Where-Object { $_.Split('|', 2)[1] -eq $title }
    if ($w) { return @{ hwnd = [IntPtr][long]($w | Select-Object -First 1).Split('|')[0]; secs = [math]::Round($t.Elapsed.TotalSeconds, 1) } }
    Start-Sleep -Milliseconds 250
  }
  return $null
}
function Dump($why) {
  Write-Host "--- $why"
  foreach ($q in @(Get-Process -Name $name -ErrorAction SilentlyContinue)) {
    Write-Host ("pid {0} started {1:HH:mm:ss} windows: {2}" -f $q.Id, $q.StartTime, ([W]::Visible([uint32]$q.Id) -join ' ; '))
  }
  $wv = @(Get-Process -Name msedgewebview2 -ErrorAction SilentlyContinue)
  Write-Host ("msedgewebview2 processes: {0}, {1:N0} MB" -f $wv.Count, (($wv | Measure-Object WorkingSet64 -Sum).Sum / 1MB))
}
function Main-Process { Get-Process -Name $name -ErrorAction SilentlyContinue | Sort-Object StartTime | Select-Object -First 1 }

# A computer with TimeMaster installed (example.com stands in for the real site, so the network does not matter).
Stop-All
if (Test-Path $data) { Remove-Item $data -Recurse -Force }
New-Item -ItemType Directory -Force $data | Out-Null
@{ installed = @{ timemaster = @{ name = 'TimeMaster'; open = 'https://example.com/'; mirror = ''; desktop = $false; installed = 1 } }; pending_delete = @(); renamed_to_lextcode = $true; renamed_to_letxcode = $true } |
  ConvertTo-Json -Depth 5 | ForEach-Object { [IO.File]::WriteAllText((Join-Path $data 'state.json'), $_, (New-Object Text.UTF8Encoding $false)) }  # no BOM, as the program writes it

# 1. The Start menu entry, with nothing running: TimeMaster opens.
$p = Start-Process -FilePath $Exe -ArgumentList '--app', 'timemaster' -PassThru
$w = Wait-Window $p 'TimeMaster' 30
Check 'start-menu-opens' ($null -ne $w) $(if ($w) { "window after $($w.secs) s" } else { 'no TimeMaster window within 30 s' })
Dump 'after the Start menu launch' 

# 2. The Start menu entry again while it runs: the running copy answers at once and stays responsive.
$t = [Diagnostics.Stopwatch]::StartNew()
$p2 = Start-Process -FilePath $Exe -ArgumentList '--app', 'timemaster' -PassThru
$null = $p2.WaitForExit(15000)
$fwd = [math]::Round($t.Elapsed.TotalSeconds, 1)
Check 'second-launch-hands-over' ($p2.HasExited -and $fwd -lt 5) "second copy exited after $fwd s"
Start-Sleep 3
Check 'responsive-after-second-launch' ([W]::Answers($ID, 3000)) 'message window answers WM_NULL within 3 s'

# 3. Closing TimeMaster (opened from the Start menu) ends the program: nothing left running in the background.
if ($w) { [void][W]::PostMessage($w.hwnd, 0x10 <#WM_CLOSE#>, [IntPtr]::Zero, [IntPtr]::Zero) }
$gone = $false
for ($i = 0; $i -lt 40; $i++) { if (-not (Get-Process -Name $name -ErrorAction SilentlyContinue)) { $gone = $true; break }; Start-Sleep -Milliseconds 250 }
$left = @(Get-Process -Name $name -ErrorAction SilentlyContinue).Count
Dump 'after closing TimeMaster'
Check 'closing-app-ends-program' $gone "$left copies still running 10 s after the window closed"

# 3b. The Start menu entry again after closing TimeMaster (a copy left running answers it, if one is left).
$p = Start-Process -FilePath $Exe -ArgumentList '--app', 'timemaster' -PassThru
$null = $p.WaitForExit(12000)
$mp = Main-Process
$w = if ($mp) { Wait-Window $mp 'TimeMaster' 30 } else { $null }
Dump 'after opening TimeMaster again'
Check 'reopen-after-close' ($null -ne $w) $(if ($w) { "window after $($w.secs) s" } else { 'no TimeMaster window within 30 s' })
Check 'responsive-after-reopen' ([W]::Answers($ID, 3000)) 'message window answers WM_NULL within 3 s'
Stop-All

# 4. LetxCode Apps itself, then its Open TimeMaster button, pressed through Windows UI Automation (in a separate
#    process, so a program that stops answering cannot stop the test). Five rounds, each from a fresh start.
for ($round = 1; $round -le 5; $round++) {
  if ($round -gt 1) { Stop-All }
  Write-Host "== round $round"
  $p = Start-Process -FilePath $Exe -PassThru
  $m = Wait-Window $p 'LetxCode Apps' 30
  Check "r$round-launcher-opens" ($null -ne $m) $(if ($m) { "window after $($m.secs) s" } else { 'no window within 30 s' })
  $job = Start-Job -ArgumentList ([long]$m.hwnd) -ScriptBlock {
    param($h)
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $root = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$h)
    $byName = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, 'Open TimeMaster')
    $byType = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
    $cond = New-Object Windows.Automation.AndCondition($byName, $byType)
    for ($i = 0; $i -lt 60; $i++) {
      $b = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $cond)
      if ($b) {
        # 1.3.1: a real mouse click in the middle of the button, as a person makes it. UI Automation's Invoke on a
        # WebView2 page that has just been built was sometimes lost (round 1 only), which is not what a person meets.
        Add-Type -Namespace LT -Name M -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, System.UIntPtr e);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);
'@
        [void][LT.M]::SetForegroundWindow([IntPtr]$h); Start-Sleep -Milliseconds 300
        $r = $b.Current.BoundingRectangle
        if ($r.Width -gt 0) {
          [void][LT.M]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)); Start-Sleep -Milliseconds 150
          [LT.M]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60; [LT.M]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
          $how = 'clicked'
        } else { $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); $how = 'invoked (no on-screen box)' }
        Start-Sleep 8
        # What the window says afterwards (its toast reads "TimeMaster is open in its own window." or the error).
        $said = $root.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
          ForEach-Object { $_.Current.Name } | Where-Object { $_ -match 'open|error|could not|not' } | Select-Object -Unique -First 6
        return ($how + '; the window says: ' + ($said -join ' | '))
      }
      Start-Sleep -Milliseconds 500
    }
    'button not found'
  }
  $null = Wait-Job $job -Timeout 45
  Write-Host ("Open TimeMaster: " + $(if ($job.State -eq 'Completed') { Receive-Job $job } else { "UI Automation still waiting ($($job.State))" }))
  $w = Wait-Window $p 'TimeMaster' 30
  Dump 'after the Open button'
  Check "r$round-open-button-opens" ($null -ne $w) $(if ($w) { "window after $($w.secs) s" } else { 'no TimeMaster window within 30 s' })
  Start-Sleep 6
  $hung = if ($m) { [W]::IsHungAppWindow($m.hwnd) } else { $true }
  Check "r$round-launcher-not-hung-after-open-button" (-not $hung) 'Windows does not mark the LetxCode Apps window "Not responding"'
}
# 5. Closing TimeMaster leaves LetxCode Apps open (its own window is still showing).
if ($w) { [void][W]::PostMessage($w.hwnd, 0x10, [IntPtr]::Zero, [IntPtr]::Zero); Start-Sleep 4 }
Check 'launcher-stays-after-app-closes' ($null -ne (Wait-Window $p 'LetxCode Apps' 5)) 'LetxCode Apps window still showing'
Stop-All

$results | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 launch-test.json
Write-Host "$failed check(s) failed"
exit $failed
