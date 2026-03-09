import { promises as fsPromises } from "node:fs";
import path from "node:path";

import {
  DesktopControlCommand,
  ServerOpenProjectResult,
  WS_METHODS,
  WsResponse,
} from "@t3tools/contracts";
import {
  readRunningInstanceManifest,
  resolveRunningInstanceManifestPath,
  sendDesktopControlCommand,
} from "@t3tools/shared/runtimeControl";
import { Schema } from "effect";
import WebSocket, { type RawData } from "ws";

type DesktopControlCommandModel = typeof DesktopControlCommand.Type;
type ServerOpenProjectResultModel = typeof ServerOpenProjectResult.Type;
type WsResponseModel = typeof WsResponse.Type;

function websocketRawToString(raw: RawData): string | null {
  if (typeof raw === "string") {
    return raw;
  }
  if (raw instanceof ArrayBuffer) {
    return Buffer.from(new Uint8Array(raw)).toString("utf8");
  }
  if (Array.isArray(raw)) {
    return Buffer.concat(raw.map((chunk) => Buffer.from(chunk))).toString("utf8");
  }
  if (Buffer.isBuffer(raw)) {
    return raw.toString("utf8");
  }
  return null;
}

export async function resolveCliWorkspaceRoot(rawPath: string): Promise<string> {
  const resolvedPath = path.resolve(rawPath.trim().length > 0 ? rawPath.trim() : ".");
  const stat = await fsPromises.stat(resolvedPath).catch(() => null);
  if (!stat) {
    throw new Error(`Project directory does not exist: ${resolvedPath}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Project path is not a directory: ${resolvedPath}`);
  }
  return resolvedPath;
}

class UnsupportedRunningInstanceError extends Error {}

async function requestOpenProject(input: {
  wsUrl: string;
  workspaceRoot: string;
}): Promise<ServerOpenProjectResultModel> {
  const requestId = "1";

  return await new Promise<ServerOpenProjectResultModel>((resolve, reject) => {
    const ws = new WebSocket(input.wsUrl);
    let settled = false;

    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      callback();
    };

    ws.once("open", () => {
      ws.send(
        JSON.stringify({
          id: requestId,
          body: {
            _tag: WS_METHODS.serverOpenProject,
            workspaceRoot: input.workspaceRoot,
          },
        }),
      );
    });

    ws.on("message", (raw) => {
      const payload = websocketRawToString(raw);
      if (!payload) return;

      let decoded: WsResponseModel;
      try {
        decoded = Schema.decodeUnknownSync(Schema.fromJsonString(WsResponse))(payload);
      } catch {
        return;
      }

      if ("type" in decoded) {
        return;
      }
      if (decoded.id !== requestId) {
        return;
      }
      if (decoded.error) {
        const message = decoded.error.message;
        const error =
          message.includes("Unknown method") || message.includes("Invalid request format")
            ? new UnsupportedRunningInstanceError(message)
            : new Error(message);
        settle(() => {
          ws.close();
          reject(error);
        });
        return;
      }

      try {
        const result = Schema.decodeUnknownSync(ServerOpenProjectResult)(decoded.result);
        settle(() => {
          ws.close();
          resolve(result);
        });
      } catch (error) {
        settle(() => {
          ws.close();
          reject(error);
        });
      }
    });

    ws.once("error", (error) => {
      settle(() => reject(error));
    });
    ws.once("close", () => {
      if (!settled) {
        settle(() => reject(new Error("Connection closed before a response was received.")));
      }
    });
  });
}

export async function tryOpenProjectInRunningInstance(input: {
  stateDir: string;
  workspaceRoot: string;
}): Promise<
  | {
      status: "connected";
      result: ServerOpenProjectResultModel;
      focusError?: Error;
    }
  | {
      status: "unavailable";
      reason: "manifest-missing" | "connect-failed" | "unsupported";
    }
> {
  const manifestPath = resolveRunningInstanceManifestPath(input.stateDir);
  const manifest = await readRunningInstanceManifest(manifestPath);
  if (!manifest) {
    return {
      status: "unavailable",
      reason: "manifest-missing",
    };
  }

  let result: ServerOpenProjectResultModel;
  try {
    result = await requestOpenProject({
      wsUrl: manifest.server.wsUrl,
      workspaceRoot: input.workspaceRoot,
    });
  } catch (error) {
    if (error instanceof UnsupportedRunningInstanceError) {
      return {
        status: "unavailable",
        reason: "unsupported",
      };
    }
    return {
      status: "unavailable",
      reason: "connect-failed",
    };
  }

  if (!manifest.desktop?.controlSocketPath) {
    return {
      status: "connected",
      result,
    };
  }

  const command: DesktopControlCommandModel = {
    type: "focus-thread",
    threadId: result.threadId,
  };
  try {
    await sendDesktopControlCommand({
      socketPath: manifest.desktop.controlSocketPath,
      command,
    });
    return {
      status: "connected",
      result,
    };
  } catch (error) {
    return {
      status: "connected",
      result,
      focusError: error instanceof Error ? error : new Error(String(error)),
    };
  }
}
