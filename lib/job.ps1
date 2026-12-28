# Holds each agent in a Windows job object, so stopping it stops every process it
# started. Following parent links, as taskkill /T does, loses what Git Bash runs.
#
# Reads "add <pid>" and "kill <pid>" from stdin and answers each with a line. The jobs
# end with this process, and it ends with the server's end of the pipe, so an agent
# never outlives a server that crashed.

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class Job {
  [StructLayout(LayoutKind.Sequential)]
  struct Limits {
    public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
    public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass, SchedulingClass;
    public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
    public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
  }
  const int ExtendedLimitInformation = 9;
  const uint KillOnJobClose = 0x2000;
  const uint TerminateAndSetQuota = 0x0101;

  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint exitCode);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

  static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }

  public static IntPtr Add(uint pid) {
    IntPtr process = OpenProcess(TerminateAndSetQuota, false, pid);
    Check(process != IntPtr.Zero);
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    Check(job != IntPtr.Zero);
    var limits = new Limits { LimitFlags = KillOnJobClose };
    Check(SetInformationJobObject(job, ExtendedLimitInformation, ref limits, Marshal.SizeOf(limits)));
    Check(AssignProcessToJobObject(job, process));
    CloseHandle(process);
    return job;
  }
  public static void Kill(IntPtr job) { TerminateJobObject(job, 1); CloseHandle(job); }
}
'@

$jobs = @{}
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $verb, $id = $line.Split(' ')
  try {
    if ($verb -eq 'add') { $jobs[$id] = [Job]::Add([uint32]$id) }
    elseif ($jobs.ContainsKey($id)) { [Job]::Kill($jobs[$id]); $jobs.Remove($id) }
    [Console]::Out.WriteLine("$verb $id ok")
  } catch {
    [Console]::Out.WriteLine("$verb $id failed: $($_.Exception.InnerException.Message)")
  }
}
