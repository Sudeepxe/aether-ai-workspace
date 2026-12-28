import { renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../lib/apiClient";
import { useWorkspaceBootstrap } from "./useWorkspaceBootstrap";

const { createWorkspace, createThread, getWorkspace } = vi.hoisted(() => ({
  createWorkspace: vi.fn(),
  createThread: vi.fn(),
  getWorkspace: vi.fn(),
}));

vi.mock("../api/chat", () => ({ createWorkspace, createThread, getWorkspace }));

const LEGACY_KEY = "aether.defaultWorkspaceThread";

beforeEach(() => {
  localStorage.clear();
  getWorkspace.mockReset();
  let created = 0;
  createWorkspace.mockReset().mockImplementation(() => {
    created += 1;
    return Promise.resolve({ id: `ws-${created}` });
  });
  createThread
    .mockReset()
    .mockImplementation((workspaceId: string) => Promise.resolve({ id: `thread-${workspaceId}` }));
});

describe("useWorkspaceBootstrap", () => {
  it("creates one workspace under StrictMode and finds the same one after a reload", async () => {
    const first = renderHook(() => useWorkspaceBootstrap("alice"), { wrapper: StrictMode });
    await waitFor(() => expect(first.result.current.ids).not.toBeNull());
    const shown = first.result.current.ids;
    first.unmount();

    const reloaded = renderHook(() => useWorkspaceBootstrap("alice"), { wrapper: StrictMode });

    expect(reloaded.result.current.ids).toEqual(shown);
    expect(createWorkspace).toHaveBeenCalledTimes(1);
  });

  it("gives a second user their own workspace and keeps the first user's", async () => {
    const hook = renderHook(({ userId }) => useWorkspaceBootstrap(userId), {
      initialProps: { userId: "alice" },
    });
    await waitFor(() => expect(hook.result.current.ids?.workspaceId).toBe("ws-1"));

    hook.rerender({ userId: "bob" });
    expect(hook.result.current.ids).toBeNull();
    await waitFor(() => expect(hook.result.current.ids?.workspaceId).toBe("ws-2"));

    hook.rerender({ userId: "alice" });
    await waitFor(() => expect(hook.result.current.ids?.workspaceId).toBe("ws-1"));
    expect(createWorkspace).toHaveBeenCalledTimes(2);
  });

  it("keeps the history of a user whose ids were stored before they were per user", async () => {
    const legacy = { workspaceId: "old-ws", threadId: "old-thread" };
    localStorage.setItem(LEGACY_KEY, JSON.stringify(legacy));
    getWorkspace.mockResolvedValue({ id: "old-ws" });

    const { result } = renderHook(() => useWorkspaceBootstrap("alice"));

    await waitFor(() => expect(result.current.ids).toEqual(legacy));
    expect(createWorkspace).not.toHaveBeenCalled();
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it("leaves old ids alone when the server says they belong to someone else", async () => {
    const legacy = JSON.stringify({ workspaceId: "old-ws", threadId: "old-thread" });
    localStorage.setItem(LEGACY_KEY, legacy);
    getWorkspace.mockRejectedValue(new ApiError(404, "Not Found"));

    const { result } = renderHook(() => useWorkspaceBootstrap("bob"));

    await waitFor(() => expect(result.current.ids?.workspaceId).toBe("ws-1"));
    expect(localStorage.getItem(LEGACY_KEY)).toBe(legacy);
  });

  it("reports a failed setup and tries again on the next visit", async () => {
    createWorkspace.mockRejectedValueOnce(new Error("offline"));
    const failed = renderHook(() => useWorkspaceBootstrap("alice"));
    await waitFor(() => expect(failed.result.current.error).toBe("offline"));
    failed.unmount();

    const retried = renderHook(() => useWorkspaceBootstrap("alice"));

    await waitFor(() => expect(retried.result.current.ids).not.toBeNull());
    expect(retried.result.current.error).toBeNull();
  });
});
