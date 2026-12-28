import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAuthStore } from "../state/authStore";
import { useChatStreamStore } from "../state/chatStreamStore";
import { useLogout } from "./useAuth";

const { logout } = vi.hoisted(() => ({ logout: vi.fn() }));

vi.mock("../api/auth", () => ({ getMe: vi.fn(), login: vi.fn(), logout }));

beforeEach(() => {
  logout.mockReset();
  useAuthStore
    .getState()
    .setAuthenticated({ id: "alice", email: "a@example.com", displayName: "A" });
});

describe("useLogout", () => {
  it.each([
    ["succeeds", () => logout.mockResolvedValue(undefined)],
    ["fails", () => logout.mockRejectedValue(new Error("offline"))],
  ])("leaves nothing for the next user when the request %s", async (_case, arrange) => {
    arrange();
    const queryClient = new QueryClient();
    queryClient.setQueryData(["messages", "ws-1", "thread-1"], { items: ["private"] });
    useChatStreamStore.getState().begin("thread-1", "gen-1", true);
    const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useLogout(), { wrapper });

    await act(() => result.current().catch(() => undefined));

    expect(useAuthStore.getState().status).toBe("unauthenticated");
    expect(useChatStreamStore.getState().activeStream).toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });
});
