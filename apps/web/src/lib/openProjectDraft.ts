import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  type NativeApi,
  type OrchestrationReadModel,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";

import { newCommandId, newThreadId } from "./utils";

type DraftEnvMode = "local" | "worktree";

type SetProjectDraftThreadId = (
  projectId: ProjectId,
  threadId: ThreadId,
  options?: {
    createdAt?: string;
    runtimeMode?: typeof DEFAULT_RUNTIME_MODE;
    interactionMode?: typeof DEFAULT_PROVIDER_INTERACTION_MODE;
    branch?: string | null;
    worktreePath?: string | null;
    envMode?: DraftEnvMode;
  },
) => void;

async function syncSnapshot(
  orchestration: NativeApi["orchestration"],
  syncServerReadModel: (snapshot: OrchestrationReadModel) => void,
): Promise<OrchestrationReadModel> {
  const snapshot = await orchestration.getSnapshot();
  syncServerReadModel(snapshot);
  return snapshot;
}

export async function convertEmptyServerThreadToDraft(input: {
  orchestration: NativeApi["orchestration"];
  threadId: ThreadId;
  projectId?: ProjectId;
  syncServerReadModel: (snapshot: OrchestrationReadModel) => void;
  setProjectDraftThreadId: SetProjectDraftThreadId;
}): Promise<{ projectId: ProjectId; threadId: ThreadId }> {
  const snapshot = await syncSnapshot(input.orchestration, input.syncServerReadModel);
  const serverThread = snapshot.threads.find(
    (entry) => entry.id === input.threadId && entry.deletedAt === null,
  );

  if (!serverThread) {
    if (!input.projectId) {
      throw new Error("Unable to resolve the opened thread.");
    }
    const draftThreadId = newThreadId();
    input.setProjectDraftThreadId(input.projectId, draftThreadId, {
      createdAt: new Date().toISOString(),
      runtimeMode: DEFAULT_RUNTIME_MODE,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      envMode: "local",
    });
    return {
      projectId: input.projectId,
      threadId: draftThreadId,
    };
  }

  const hasThreadActivity =
    serverThread.messages.length > 0 ||
    serverThread.latestTurn !== null ||
    serverThread.session !== null;
  if (hasThreadActivity) {
    return {
      projectId: serverThread.projectId,
      threadId: serverThread.id,
    };
  }

  await input.orchestration.dispatchCommand({
    type: "thread.delete",
    commandId: newCommandId(),
    threadId: serverThread.id,
  });
  await syncSnapshot(input.orchestration, input.syncServerReadModel).catch(() => undefined);

  const draftThreadId = newThreadId();
  input.setProjectDraftThreadId(serverThread.projectId, draftThreadId, {
    createdAt: serverThread.createdAt,
    runtimeMode: serverThread.runtimeMode,
    interactionMode: serverThread.interactionMode,
    branch: serverThread.branch,
    worktreePath: serverThread.worktreePath,
    envMode: serverThread.worktreePath ? "worktree" : "local",
  });
  return {
    projectId: serverThread.projectId,
    threadId: draftThreadId,
  };
}
