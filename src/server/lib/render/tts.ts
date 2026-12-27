import { spawn } from "node:child_process";

export type TtsEngine = "say" | "espeak-ng" | "espeak";

async function commandExists(cmd: string): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn("which", [cmd], { stdio: "ignore" });
    proc.on("close", (code) => resolve(code === 0));
    proc.on("error", () => resolve(false));
  });
}

let cachedEngine: TtsEngine | null | undefined;

/** Detects a free local TTS engine: macOS `say`, or Linux `espeak-ng`/`espeak`. */
export async function detectTtsEngine(): Promise<TtsEngine | null> {
  if (cachedEngine !== undefined) return cachedEngine;
  if (process.platform === "darwin" && (await commandExists("say"))) {
    cachedEngine = "say";
  } else if (await commandExists("espeak-ng")) {
    cachedEngine = "espeak-ng";
  } else if (await commandExists("espeak")) {
    cachedEngine = "espeak";
  } else {
    cachedEngine = null;
  }
  return cachedEngine;
}

/** Synthesizes `text` to a WAV file at `outputPath` using the given engine. */
export async function synthesizeSpeech(engine: TtsEngine, text: string, outputPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let proc;
    if (engine === "say") {
      // macOS `say` writes AIFF natively; .wav extension still works via -o with --data-format.
      proc = spawn("say", ["-o", outputPath, "--data-format=LEF32@22050", text], { stdio: "ignore" });
    } else {
      proc = spawn(engine, ["-w", outputPath, text], { stdio: "ignore" });
    }
    proc.on("error", reject);
    proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${engine} exited with code ${code}`))));
  });
}
