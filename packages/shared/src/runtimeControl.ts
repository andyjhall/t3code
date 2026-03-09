import { createHash } from "node:crypto";
import { promises as fsPromises } from "node:fs";
import { dirname, join } from "node:path";
import net from "node:net";

import { DesktopControlCommand, RunningInstanceManifest } from "@t3tools/contracts";
import { Schema } from "effect";

const MANIFEST_FILE_NAME = "running-instance.json";
type DesktopControlCommandModel = typeof DesktopControlCommand.Type;
type RunningInstanceManifestModel = typeof RunningInstanceManifest.Type;

export function resolveRunningInstanceManifestPath(stateDir: string): string {
  return join(stateDir, MANIFEST_FILE_NAME);
}

export function resolveDesktopControlSocketPath(stateDir: string): string {
  if (process.platform === "win32") {
    const suffix = createHash("sha256").update(stateDir).digest("hex").slice(0, 20);
    return `\\\\.\\pipe\\t3code-${suffix}`;
  }
  return join(stateDir, "desktop-control.sock");
}

export async function writeRunningInstanceManifest(input: {
  manifestPath: string;
  manifest: RunningInstanceManifestModel;
}): Promise<void> {
  await fsPromises.mkdir(dirname(input.manifestPath), { recursive: true });
  const tempPath = `${input.manifestPath}.tmp-${process.pid}-${Date.now()}`;
  const json = `${JSON.stringify(input.manifest, null, 2)}\n`;
  await fsPromises.writeFile(tempPath, json, { mode: 0o600 });
  await fsPromises.rename(tempPath, input.manifestPath);
  if (process.platform !== "win32") {
    await fsPromises.chmod(input.manifestPath, 0o600).catch(() => undefined);
  }
}

export async function readRunningInstanceManifest(
  manifestPath: string,
): Promise<RunningInstanceManifestModel | null> {
  try {
    const raw = await fsPromises.readFile(manifestPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Schema.decodeUnknownSync(RunningInstanceManifest)(parsed);
  } catch {
    return null;
  }
}

export async function removeRunningInstanceManifestIfOwned(input: {
  manifestPath: string;
  instanceId: string;
}): Promise<void> {
  try {
    const manifest = await readRunningInstanceManifest(input.manifestPath);
    if (!manifest || manifest.instanceId !== input.instanceId) {
      return;
    }
    await fsPromises.rm(input.manifestPath, { force: true });
  } catch {
    // Best effort cleanup only.
  }
}

export async function sendDesktopControlCommand(input: {
  socketPath: string;
  command: DesktopControlCommandModel;
}): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = net.createConnection(input.socketPath);
    let settled = false;

    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      callback();
    };

    socket.once("connect", () => {
      socket.end(`${JSON.stringify(input.command)}\n`);
    });
    socket.once("error", (error) => {
      settle(() => reject(error));
    });
    socket.once("close", (hadError) => {
      if (hadError) return;
      settle(resolve);
    });
  });
}
