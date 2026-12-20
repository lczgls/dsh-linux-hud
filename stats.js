/**
 * Linux host facts for the status HUD, collected from /proc, /sys and statfs.
 * No child processes: every value is read straight from the kernel interfaces.
 *
 * CPU%, per-core load, network rates and per-process CPU need two observations,
 * so the module keeps the previous sample; the first request therefore reports
 * null for those fields.
 *
 * @module dsh-linux-hud/stats
 */
import os from "node:os";
import { readFile, readdir, statfs } from "node:fs/promises";

/** Listening ports the HUD reports on: dsh-web and the phone bridge. Override with env. */
const SERVICE_PORTS = {
  web: Number(process.env.DSH_LINUX_HUD_WEB_PORT || 3080),
  phone: Number(process.env.DSH_LINUX_HUD_PHONE_PORT || 8788)
};
/** Mount points / directory whose disk usage the HUD shows; override with env. */
const WORKSPACE_DIR = process.env.DSH_LINUX_HUD_WORKSPACE || os.homedir() + "/workspace";
const BACKUP_MOUNT = process.env.DSH_LINUX_HUD_BACKUP_DISK || "/mnt/backup";
const MEDIA_MOUNT = process.env.DSH_LINUX_HUD_MEDIA_DISK || "/mnt/usb1_3-1";
/** How many busiest processes to report. */
const TOP_PROCESSES = 3;

let previous = null;

async function text(path) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

/** Split /proc/stat into the aggregate row and one row per core. */
function cpuSamples(statText) {
  const total = { idle: 0, total: 0 };
  const cores = [];
  for (const line of statText.split("\n")) {
    if (!line.startsWith("cpu")) continue;
    const fields = line.trim().split(/\s+/);
    const label = fields[0];
    const numbers = fields.slice(1).map(Number);
    if (numbers.length < 4 || numbers.some((n) => !Number.isFinite(n))) continue;
    const idle = numbers[3] + (numbers[4] ?? 0);
    const sum = numbers.reduce((a, b) => a + b, 0);
    if (label === "cpu") {
      total.idle = idle;
      total.total = sum;
    } else if (/^cpu\d+$/.test(label)) {
      cores.push({ idle, total: sum });
    }
  }
  return { total, cores };
}

function memorySample(memText) {
  const values = {};
  for (const line of memText.split("\n")) {
    const match = /^(\w+):\s+(\d+)/.exec(line);
    if (match) values[match[1]] = Number(match[2]) * 1024;
  }
  return values;
}

function networkSample(netText) {
  let rx = 0;
  let tx = 0;
  for (const line of netText.split("\n").slice(2)) {
    const at = line.indexOf(":");
    if (at < 0) continue;
    const name = line.slice(0, at).trim();
    if (name === "" || name === "lo") continue;
    const fields = line.slice(at + 1).trim().split(/\s+/).map(Number);
    if (fields.length < 9 || !Number.isFinite(fields[0]) || !Number.isFinite(fields[8])) continue;
    rx += fields[0];
    tx += fields[8];
  }
  return { rx, tx };
}

/** Per-process CPU ticks (utime + stime) keyed by pid. */
async function processSample() {
  const out = new Map();
  let entries = [];
  try {
    entries = await readdir("/proc");
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const stat = await text(`/proc/${entry}/stat`);
    if (stat === "") continue;
    const open = stat.indexOf("(");
    const close = stat.lastIndexOf(")");
    if (open < 0 || close < open) continue;
    const name = stat.slice(open + 1, close);
    const fields = stat.slice(close + 2).trim().split(/\s+/);
    const utime = Number(fields[11]);
    const stime = Number(fields[12]);
    if (!Number.isFinite(utime) || !Number.isFinite(stime)) continue;
    out.set(entry, { name, ticks: utime + stime });
  }
  return out;
}

async function temperatures() {
  const out = { pkg: null, core: null };
  const zone = Number((await text("/sys/class/thermal/thermal_zone0/temp")).trim());
  if (Number.isFinite(zone) && zone > 0) out.pkg = Math.round(zone / 1000);
  try {
    for (const entry of await readdir("/sys/class/hwmon")) {
      const base = `/sys/class/hwmon/${entry}`;
      if ((await text(`${base}/name`)).trim() !== "coretemp") continue;
      for (let i = 1; i <= 8; i += 1) {
        const raw = Number((await text(`${base}/temp${i}_input`)).trim());
        if (Number.isFinite(raw) && raw > 0) {
          out.core = Math.round(raw / 1000);
          break;
        }
      }
      if (out.core !== null) break;
    }
  } catch {}
  return out;
}

/** Fan tachometers exposed by the board's hwmon chips. */
async function fans() {
  const out = [];
  try {
    for (const entry of await readdir("/sys/class/hwmon")) {
      const base = `/sys/class/hwmon/${entry}`;
      const name = (await text(`${base}/name`)).trim();
      for (let i = 1; i <= 4; i += 1) {
        const raw = Number((await text(`${base}/fan${i}_input`)).trim());
        if (Number.isFinite(raw) && raw > 0) {
          out.push({ name: name === "" ? entry : name, rpm: Math.round(raw) });
          break;
        }
      }
    }
  } catch {}
  return out;
}

/** Which of our two services currently own a LISTEN socket. */
async function services() {
  const listening = new Set();
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    const table = await text(file);
    for (const line of table.split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 4 || fields[3] !== "0A") continue; // TCP_LISTEN
      const port = Number.parseInt(fields[1].split(":").pop(), 16);
      if (Number.isFinite(port)) listening.add(port);
    }
  }
  const out = {};
  for (const [key, port] of Object.entries(SERVICE_PORTS)) out[key] = listening.has(port);
  return out;
}

/** Disk usage of the filesystem holding the workspace. */
async function disk() {
  try {
    const info = await statfs(WORKSPACE_DIR);
    const total = info.blocks * info.bsize;
    const bfree = info.bfree * info.bsize;
    const avail = info.bavail * info.bsize;
    return { total, used: total - bfree, free: avail };
  } catch {
    return null;
  }
}

/** A removable or secondary disk: mounted, present but unmounted, or absent. */
async function externalDisk(mountPoint) {
  const mounts = await text("/proc/self/mounts");
  const entry = mounts
    .split("\n")
    .map((line) => line.split(" "))
    .find((fields) => fields.length > 2 && fields[1] === mountPoint);
  const device = entry?.[0] ?? "";
  const blockName = device.replace(/^\/dev\//, "").replace(/\d+$/, "");
  let present = false;
  try {
    present = blockName !== "" && (await readdir("/sys/block")).includes(blockName);
  } catch {}
  if (entry === undefined) return { mounted: false, present };
  try {
    const info = await statfs(mountPoint);
    const total = info.blocks * info.bsize;
    const used = total - info.bfree * info.bsize;
    const free = info.bavail * info.bsize;
    return {
      mounted: true,
      present: true,
      device,
      total,
      used,
      free,
      percent: total > 0 ? round1((used / total) * 100) : null
    };
  } catch {
    return { mounted: false, present };
  }
}

/** The 465G external disk holding the weekly backups. */
const backupDisk = () => externalDisk(BACKUP_MOUNT);

/** The 5T portable drive holding the media library. */
const mediaDisk = () => externalDisk(MEDIA_MOUNT);

function percentOf(idle, total) {
  return total > 0 ? Math.max(0, Math.min(100, (1 - idle / total) * 100)) : null;
}

function round1(n) {
  return n === null ? null : Math.round(n * 10) / 10;
}

/**
 * One snapshot of the host. Resolves to a JSON-friendly payload; error fields
 * are `null` until a second sample exists.
 *
 * @returns {Promise<object>} status payload for the HUD.
 */
export async function collect() {
  const [statText, memText, netText, temp, fan, svc, diskUse, procs, backup, media] = await Promise.all([
    text("/proc/stat"),
    text("/proc/meminfo"),
    text("/proc/net/dev"),
    temperatures(),
    fans(),
    services(),
    disk(),
    processSample(),
    backupDisk(),
    mediaDisk()
  ]);

  const now = Date.now();
  const { total: cpu, cores } = cpuSamples(statText);
  const net = networkSample(netText);
  const mem = memorySample(memText);

  let cpuPercent = null;
  let perCore = null;
  let netRate = null;
  let top = null;

  if (previous) {
    const totalDelta = cpu.total - previous.cpu.total;
    if (totalDelta > 0) cpuPercent = round1(percentOf(cpu.idle - previous.cpu.idle, totalDelta));
    if (previous.cores.length === cores.length) {
      perCore = cores.map((sample, i) => {
        const delta = sample.total - previous.cores[i].total;
        const idleDelta = sample.idle - previous.cores[i].idle;
        return delta > 0 ? round1(percentOf(idleDelta, delta)) : null;
      });
    }
    const seconds = (now - previous.at) / 1000;
    if (seconds > 0.2 && previous.net) {
      netRate = {
        rx: Math.max(0, (net.rx - previous.net.rx) / seconds),
        tx: Math.max(0, (net.tx - previous.net.tx) / seconds)
      };
    }
    if (totalDelta > 0 && previous.procs) {
      const share = (cores.length || 1) * 100;
      const rows = [];
      for (const [pid, entry] of procs) {
        const before = previous.procs.get(pid);
        if (!before) continue;
        const delta = entry.ticks - before.ticks;
        if (delta <= 0) continue;
        rows.push({ pid: Number(pid), name: entry.name, cpu: round1((delta / totalDelta) * share) });
      }
      rows.sort((a, b) => b.cpu - a.cpu);
      top = rows.slice(0, TOP_PROCESSES);
      if (top.length === 0) top = [];
    }
  }

  previous = { cpu, cores, net, procs, at: now };

  const total = mem.MemTotal ?? 0;
  const available = mem.MemAvailable ?? mem.MemFree ?? 0;
  const load = os.loadavg();

  return {
    ts: now,
    uptime: os.uptime(),
    cores: os.cpus().length,
    cpu: cpuPercent,
    perCore,
    load: [load[0], load[1], load[2]].map((n) => Math.round(n * 100) / 100),
    mem: {
      total,
      used: Math.max(0, total - available),
      available,
      percent: total ? round1(((total - available) / total) * 100) : null
    },
    swap: { total: mem.SwapTotal ?? 0, used: Math.max(0, (mem.SwapTotal ?? 0) - (mem.SwapFree ?? 0)) },
    disk: diskUse ? { ...diskUse, percent: round1((diskUse.used / diskUse.total) * 100) } : null,
    backup,
    media,
    temp,
    fan,
    net: netRate,
    top,
    services: svc
  };
}
