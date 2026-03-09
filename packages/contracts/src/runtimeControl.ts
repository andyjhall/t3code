import { Schema } from "effect";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas";

export const DesktopControlCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("focus-thread"),
    threadId: TrimmedNonEmptyString,
  }),
]);
export type DesktopControlCommand = typeof DesktopControlCommand.Type;

export const RunningInstanceManifest = Schema.Struct({
  version: Schema.Literal(1),
  instanceId: TrimmedNonEmptyString,
  mode: Schema.Union([Schema.Literal("web"), Schema.Literal("desktop")]),
  pid: Schema.Int,
  startedAt: IsoDateTime,
  stateDir: TrimmedNonEmptyString,
  server: Schema.Struct({
    cwd: TrimmedNonEmptyString,
    wsUrl: TrimmedNonEmptyString,
  }),
  desktop: Schema.optional(
    Schema.Struct({
      controlSocketPath: TrimmedNonEmptyString,
    }),
  ),
});
export type RunningInstanceManifest = typeof RunningInstanceManifest.Type;
