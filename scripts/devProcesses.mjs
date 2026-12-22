// Process helpers for `npm run dev` (scripts/dev-emulators.mjs):
//  - the process tree it started (firebase CLI, the Firestore emulator's Java process, the app
//    server, dev-session), so Ctrl+C can stop all of it, including a Java process the CLI left
//    behind (an orphan is no longer in the tree, so the tree is remembered while it is alive);
//  - who holds a port, so a leftover emulator from an earlier run is reported before starting.
// Windows uses PowerShell (CIM / Get-NetTCPConnection); other systems use ps / lsof.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const isWindows = process.platform === 'win32';
const PROJECT_ROOT = path.resolve('.');

function powershell(script) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 15_000
  });
}

/** Every running process: { pid, ppid, created, name, commandLine }. */
export function listProcesses() {
  try {
    if (isWindows) {
      const raw = powershell(
        'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CreationDate,Name,CommandLine | ConvertTo-Json -Compress -Depth 2'
      );
      const rows = JSON.parse(raw || '[]');
      return (Array.isArray(rows) ? rows : [rows]).map((r) => ({
        pid: Number(r.ProcessId),
        ppid: Number(r.ParentProcessId),
        created: String(r.CreationDate ?? ''),
        name: String(r.Name ?? ''),
        commandLine: String(r.CommandLine ?? '')
      }));
    }
    const raw = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,lstart=,args='], { encoding: 'utf8' });
    return raw.split('\n').filter(Boolean).map((line) => {
      const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/);
      if (!m) return null;
      return { pid: Number(m[1]), ppid: Number(m[2]), created: m[3], name: path.basename(m[4].split(' ')[0]), commandLine: m[4] };
    }).filter(Boolean);
  } catch {
    return [];
  }
}

/** The descendants of rootPid (not rootPid itself) in a process list. */
export function descendantsOf(rootPid, processes) {
  const byParent = new Map();
  for (const p of processes) {
    if (!byParent.has(p.ppid)) byParent.set(p.ppid, []);
    byParent.get(p.ppid).push(p);
  }
  const out = [];
  const queue = [rootPid];
  const seen = new Set([rootPid]);
  while (queue.length) {
    for (const child of byParent.get(queue.shift()) || []) {
      if (seen.has(child.pid)) continue;
      seen.add(child.pid);
      out.push(child);
      queue.push(child.pid);
    }
  }
  return out;
}

/** Stops one process (and on Windows its remaining tree). Never throws. */
export function killProcess(pid) {
  try {
    if (isWindows) {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      process.kill(pid, 'SIGKILL');
    }
    return true;
  } catch {
    return false;
  }
}

/** The process listening on a TCP port, or null: { pid, name, commandLine }. */
export function portOwner(port) {
  try {
    let pid = 0;
    if (isWindows) {
      const raw = powershell(
        `Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess`
      ).trim();
      pid = Number(raw);
    } else {
      const raw = execFileSync('lsof', ['-nP', `-iTCP:${Number(port)}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      pid = Number(raw.split('\n')[0]);
    }
    if (!pid) return null;
    const info = listProcesses().find((p) => p.pid === pid);
    return { pid, name: info?.name || '', commandLine: info?.commandLine || '' };
  } catch {
    return null;
  }
}

/** The pid of the running `npm run dev` (dev-emulators.mjs) the process belongs to, or 0. */
export function runningDevRoot(pid) {
  const byPid = new Map(listProcesses().map((p) => [p.pid, p]));
  let p = byPid.get(pid);
  for (let depth = 0; p && depth < 12; depth++) {
    if (p.pid !== process.pid && p.commandLine.includes('dev-emulators.mjs')) return p.pid;
    p = byPid.get(p.ppid);
  }
  return 0;
}

/** True when a process looks like a leftover of this project's `npm run dev` (emulator or app server). */
export function isLeftoverFromProject(owner) {
  const norm = (s) => (isWindows ? s.toLowerCase().replace(/\//g, '\\') : s);
  const cmd = norm(owner?.commandLine || '');
  return cmd.includes('cloud-firestore-emulator') || cmd.includes('firebase-tools') || cmd.includes(norm(PROJECT_ROOT));
}

/** The exact command to stop a process, for the current system. */
export function stopCommand(pid) {
  return isWindows ? `taskkill /PID ${pid} /T /F` : `kill ${pid}`;
}
