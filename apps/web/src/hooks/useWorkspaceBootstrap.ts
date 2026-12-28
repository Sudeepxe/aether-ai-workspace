/**
 * S3 scope decision: there is no `GET /me/workspaces` endpoint yet (it's
 * in §4.3's resource catalog but was never wired — building it needs an
 * RLS-policy decision, since "list every workspace this user belongs
 * to" is structurally a cross-tenant read that the per-request
 * `SET LOCAL app.tenant_id` scoping can't express, unlike every other
 * query in this codebase so far). Rather than make that RLS-model
 * change under this sprint's time pressure, the SPA creates one
 * workspace + thread on first login and remembers the ids client-side
 * (a UUID pair, not a security-sensitive token — fine for localStorage
 * per ADR-5.5, which is about *tenant content*, not identifiers). A
 * real workspace switcher needs the RLS extension above and is
 * deferred to whichever later sprint first needs multi-workspace UX.
 *
 * The ids are stored per user: a browser can be shared, and one user's
 * workspace is a 404 for the next.
 */
import { useEffect, useState } from "react";

import { createThread, createWorkspace, getWorkspace } from "../api/chat";
import { ApiError } from "../lib/apiClient";

/** Written before ids were stored per user, so it doesn't say whose it is. */
const LEGACY_STORAGE_KEY = "aether.defaultWorkspaceThread";
const storageKey = (userId: string): string => `${LEGACY_STORAGE_KEY}.${userId}`;

interface CachedIds {
  workspaceId: string;
  threadId: string;
}

interface BootstrapState {
  ids: CachedIds | null;
  error: string | null;
}

function readCache(key: string): CachedIds | null {
  const raw = localStorage.getItem(key);
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<CachedIds> | null;
    return typeof parsed?.workspaceId === "string" && typeof parsed.threadId === "string"
      ? { workspaceId: parsed.workspaceId, threadId: parsed.threadId }
      : null;
  } catch {
    return null;
  }
}

/** Keeps an existing user's history across the move to per-user keys. The
 * server decides whose workspace it is; if it isn't this user's, the entry
 * stays for its owner's next sign-in. */
async function adoptLegacyIds(): Promise<CachedIds | null> {
  const legacy = readCache(LEGACY_STORAGE_KEY);
  if (legacy === null) {
    return null;
  }
  try {
    await getWorkspace(legacy.workspaceId);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  return legacy;
}

async function resolveIds(userId: string): Promise<CachedIds> {
  let ids = readCache(storageKey(userId)) ?? (await adoptLegacyIds());
  if (ids === null) {
    const workspace = await createWorkspace("My Workspace");
    const thread = await createThread(workspace.id, "New chat");
    ids = { workspaceId: workspace.id, threadId: thread.id };
  }
  localStorage.setItem(storageKey(userId), JSON.stringify(ids));
  return ids;
}

const inFlight = new Map<string, Promise<CachedIds>>();

/** One setup per user at a time. React's StrictMode runs effects twice in
 * development; without this, each run created its own workspace, and the one
 * remembered for the next reload could differ from the one on screen. */
function resolveIdsOnce(userId: string): Promise<CachedIds> {
  let pending = inFlight.get(userId);
  if (pending === undefined) {
    pending = resolveIds(userId).finally(() => inFlight.delete(userId));
    inFlight.set(userId, pending);
  }
  return pending;
}

/** Pass null while the user isn't known yet. */
export function useWorkspaceBootstrap(userId: string | null): BootstrapState {
  const [resolved, setResolved] = useState<(BootstrapState & { userId: string }) | null>(null);

  useEffect(() => {
    if (userId === null) {
      return;
    }
    let cancelled = false;
    resolveIdsOnce(userId).then(
      (ids) => {
        if (!cancelled) {
          setResolved({ userId, ids, error: null });
        }
      },
      (err: unknown) => {
        if (!cancelled) {
          const error = err instanceof Error ? err.message : "bootstrap failed";
          setResolved({ userId, ids: null, error });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (resolved !== null && resolved.userId === userId) {
    return { ids: resolved.ids, error: resolved.error };
  }
  return { ids: userId === null ? null : readCache(storageKey(userId)), error: null };
}
