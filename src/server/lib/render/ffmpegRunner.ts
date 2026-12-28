import { spawn } from "node:child_process";
import readline from "node:readline";

export interface FfmpegProgress {
  outTimeSec: number;
  speed: number | null;
  done: boolean;
}

function parseOutTime(value: string): number | null {
  // "00:00:03.50" style, or occasionally "N/A"
  const m = value.match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  if (!m || !m[1] || !m[2] || !m[3]) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export interface RunFfmpegOptions {
  onProgress?: (progress: FfmpegProgress) => void;
  ffmpegPath?: string;
}

/** Spawns ffmpeg with argv directly (no shell interpolation) and streams structured progress. */
export function runFfmpeg(args: string[], opts: RunFfmpegOptions = {}): Promise<void> {
  const ffmpegPath = opts.ffmpegPath ?? "ffmpeg";
  const fullArgs = ["-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1", ...args];

  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, fullArgs, { stdio: ["ignore", "pipe", "pipe"], shell: false });

    let stderr = "";
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    let pending: Record<string, string> = {};
    const rl = readline.createInterface({ input: proc.stdout });
    rl.on("line", (line) => {
      const eq = line.indexOf("=");
      if (eq === -1) return;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim();
      pending[key] = value;

      if (key === "progress") {
        const done = value === "end";
        const outTimeSec = pending.out_time ? parseOutTime(pending.out_time) ?? 0 : 0;
        const speedStr = pending.speed?.replace("x", "").trim();
        const speed = speedStr && speedStr !== "N/A" ? Number(speedStr) : null;
        opts.onProgress?.({ outTimeSec, speed: Number.isNaN(speed) ? null : speed, done });
        pending = {};
      }
    });

    proc.on("error", reject);
    proc.on("close", (code) => {
      rl.close();
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}\n${stderr.slice(-4000)}`));
    });
  });
}

export function runFfprobeJson(absPath: string, ffprobePath = "ffprobe"): Promise<any> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      ffprobePath,
      ["-v", "error", "-show_format", "-show_streams", "-of", "json", absPath],
      { stdio: ["ignore", "pipe", "pipe"], shell: false },
    );
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (c) => (stdout += c.toString()));
    proc.stderr.on("data", (c) => (stderr += c.toString()));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) {
        try {
          resolve(JSON.parse(stdout));
        } catch (e) {
          reject(e);
        }
      } else {
        reject(new Error(`ffprobe exited with code ${code}\n${stderr}`));
      }
    });
  });
}
