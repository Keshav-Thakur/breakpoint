"use client";

import { create } from "zustand";
import type { ChaosSuiteResult, GraphConfig, LabActions, LabState, ScenarioResult, SimulationStatus, TestScenario } from "../../@types/simulation";
import { createDefaultScenario, createNodeSettings, createUrlShortenerGraph } from "../../scenarios/lab-01-url-shortener";

interface LabStore extends LabState, LabActions {
  results: ScenarioResult[];
  suiteResults: ChaosSuiteResult | null;
  activeRunId: string | null;
  transportError: string | null;
  setStatus(status: SimulationStatus): void;
  setTransportError(message: string | null): void;
  clearVerdicts(): void;
}

export function simulationModelKey(graph: GraphConfig, scenario: TestScenario): string {
  return JSON.stringify({ graph: { ...graph, nodes: graph.nodes.map(({ position: _position, ...node }) => node) }, scenario });
}

export const useLabStore = create<LabStore>((set) => ({
  graph: createUrlShortenerGraph(),
  scenario: createDefaultScenario(),
  status: "idle",
  selectedNodeId: null,
  snapshot: null,
  history: [],
  logs: [],
  chaosResults: [],
  results: [],
  suiteResults: null,
  activeRunId: null,
  transportError: null,
  setGraph: (graph) => set({ graph }),
  updateNodeConfig: (nodeId, patch) => set((state) => ({
    graph: {
      ...state.graph,
      nodes: state.graph.nodes.map((node) => node.id === nodeId
        ? { ...node, config: createNodeSettings(node.type, { ...node.config, ...patch }) }
        : node),
    },
  })),
  setScenario: (scenario) => set({ scenario }),
  selectNode: (selectedNodeId) => set({ selectedNodeId }),
  setStatus: (status) => set({ status }),
  setTransportError: (transportError) => set({ transportError }),
  clearVerdicts: () => set({ results: [], suiteResults: null }),
  resetResults: () => set({
    status: "idle", snapshot: null, history: [], logs: [], chaosResults: [],
    results: [], suiteResults: null, activeRunId: null, transportError: null,
  }),
  consumeWorkerEvent: (event) => set((state) => {
    if (event.type === "error") return { transportError: event.message, status: state.status === "running" ? "paused" : state.status };
    if (event.type === "suiteCompleted") return { suiteResults: event.results };
    if (!("runId" in event)) return state;
    if (state.activeRunId && state.activeRunId !== event.runId) return state;
    if (event.type === "snapshot") {
      const last = state.history.at(-1);
      const history = last?.tick === event.snapshot.tick
        ? [...state.history.slice(0, -1), event.snapshot]
        : [...state.history, event.snapshot].slice(-1800);
      return { activeRunId: event.runId, snapshot: event.snapshot, history, status: event.snapshot.status };
    }
    if (event.type === "logs") return { logs: [...state.logs, ...event.entries].slice(-600) };
    if (event.type === "chaos") return {
      chaosResults: [...state.chaosResults.filter((item) => item.injectionId !== event.result.injectionId), event.result],
    };
    if (event.type === "completed") return { status: "completed", results: [event.result], suiteResults: null };
    return state;
  }),
}));
