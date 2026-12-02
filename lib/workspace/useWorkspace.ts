"use client";

import { useEffect } from "react";
import { useStore } from "zustand";
import { createWorkspaceClient } from "./client";
import { browserWorkspaceFetcher } from "./browser-storage";

const clients = new Map<string, ReturnType<typeof createWorkspaceClient>>();

export function getWorkspaceState(labId: string) {
  return clients.get(labId)?.store.getState();
}

export function useWorkspace(labId = "01") {
  let client = clients.get(labId);
  if (!client) {
    client = createWorkspaceClient(browserWorkspaceFetcher(labId));
    clients.set(labId, client);
  }
  const state = useStore(client.store);
  useEffect(() => { client.ensureLoaded(); }, [client]);
  return state;
}
