import { describe, expect, it } from "vitest";
import type { SimulationWorkerCommand, SimulationWorkerEvent } from "../../@types/simulation";
import { createEdge, createNode } from "../../scenarios/lab-01-url-shortener";
import { DeterministicSimulationEngine } from "../simulation/engine";
import { attachSimulationWorker } from "../simulation/engine.worker";
import { createPlaygroundStarter, playgroundSignals } from "./playground";
import { validateWorkspace } from "./validation";
import { createPlaygroundWorkspace } from "./playground";

describe("playground model", () => {
  it("starts independently with a valid one-client draft", () => {
    const workspace = createPlaygroundWorkspace();
    expect(() => validateWorkspace(workspace)).not.toThrow();
    expect(workspace.graph.nodes.map((node) => node.type)).toEqual(["client"]);
    expect(workspace.graph.edges).toEqual([]);
    expect(() => new DeterministicSimulationEngine(workspace.graph, workspace.scenario)).not.toThrow();
  });

  it("replays a connected overloaded model deterministically and reports actual node signals", () => {
    const { graph, scenario } = createPlaygroundStarter();
    graph.nodes.push(createNode("service", "api", { x: 300, y: 0 }, { capacityRps: 10, maxQueueDepth: 1 }));
    graph.edges.push(createEdge("in", "client", "api"));
    scenario.durationMs = 2000;
    scenario.load.requestsPerSecond = 200;
    const run = () => {
      const engine = new DeterministicSimulationEngine(graph, scenario);
      engine.start();
      const history = [];
      for (let i = 0; i < 20; i++) history.push(engine.step());
      return history;
    };
    const first = run(), second = run();
    expect(first).toEqual(second);
    const last = first.at(-1)!;
    expect(last.nodes.api.droppedRequests).toBeGreaterThan(0);
    expect(playgroundSignals(graph, last).find((signal) => signal.id === "api")?.signals.join(" ")).toContain("cumulative drops");
    expect(playgroundSignals(graph, first[0]).every((signal) => graph.nodes.some((node) => node.id === signal.id))).toBe(true);
  });

  it("reconfigures the worker after topology edits and rejects cycles", () => {
    const { graph, scenario } = createPlaygroundStarter();
    const events: SimulationWorkerEvent[] = [];
    const port = { onmessage: null as ((event: MessageEvent<SimulationWorkerCommand>) => void) | null, postMessage: (event: SimulationWorkerEvent) => events.push(event), close: () => {} };
    const cleanup = attachSimulationWorker(port);
    const send = (command: SimulationWorkerCommand) => port.onmessage!({ data: command } as MessageEvent<SimulationWorkerCommand>);
    send({ type: "configure", requestId: "initial", graph, scenario });
    graph.nodes.push(createNode("database", "db", { x: 200, y: 0 }));
    graph.edges.push(createEdge("forward", "client", "db"));
    send({ type: "configure", requestId: "edited", graph, scenario });
    send({ type: "step", requestId: "step" });
    const snapshots = events.filter((event) => event.type === "snapshot");
    expect(snapshots.at(-1)?.snapshot.nodes.db).toBeDefined();
    const stepped = snapshots.at(-1)!.snapshot;
    send({ type: "reset", requestId: "reset" });
    send({ type: "step", requestId: "replay" });
    const replay = events.filter((event) => event.type === "snapshot").at(-1)!.snapshot;
    expect({ ...replay, runId: "" }).toEqual({ ...stepped, runId: "" });
    graph.edges.push(createEdge("back", "db", "client"));
    send({ type: "configure", requestId: "cycle", graph, scenario });
    expect(events.find((event) => event.type === "error" && event.requestId === "cycle")).toMatchObject({ code: "INVALID_CONFIG", message: "Cyclic graphs are unsupported" });
    cleanup();
  });
});
