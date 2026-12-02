import type { SimulationWorkerCommand, SimulationWorkerEvent } from "../../@types/simulation";
import { DeterministicSimulationEngine, SimulationError } from "./engine";
import { runChaosSuite } from "./grader";

interface WorkerPort {
  postMessage(event: SimulationWorkerEvent): void;
  onmessage: ((event: MessageEvent<SimulationWorkerCommand>) => void) | null;
  close(): void;
}

/** Injectable port permits protocol tests without loading the engine on the UI thread. */
export function attachSimulationWorker(port: WorkerPort) {
  const engine = new DeterministicSimulationEngine();
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  let rate = 1;
  let configured = false;
  let suiteGeneration = 0;
  const stop = () => { if (timer !== undefined) clearInterval(timer); timer = undefined; };
  const emit = () => {
    const snapshot = engine.snapshot();
    port.postMessage({ type: "snapshot", runId: snapshot.runId, snapshot });
    engine.drainEvents().forEach(event => port.postMessage(event));
    if (snapshot.status === "completed") stop();
  };
  const error = (cause: unknown, requestId?: string) => {
    port.postMessage({ type: "error", requestId, code: cause instanceof SimulationError ? cause.code : "INTERNAL_ERROR", message: cause instanceof Error ? cause.message : "Unexpected worker error" });
  };
  const startClock = () => {
    stop();
    timer = setInterval(() => {
      try { engine.step(); emit(); } catch (cause) { stop(); error(cause); }
    }, 100 / rate);
  };
  port.onmessage = ({ data }) => {
    try {
      if (!data || typeof data.requestId !== "string") throw new SimulationError("INVALID_CONFIG", "Command requires requestId");
      if (disposed) throw new SimulationError("INVALID_STATE", "Worker disposed");
      switch (data.type) {
        case "configure": engine.configure(data.graph, data.scenario); configured = true; stop(); break;
        case "runSuite": {
          if (configured && engine.snapshot().status === "running") {
            throw new SimulationError("INVALID_STATE", "Pause the live simulation before running the chaos suite");
          }
          const results = runChaosSuite(data.graph);
          const runId = `suite:${data.requestId}:${++suiteGeneration}`;
          port.postMessage({ type: "ack", requestId: data.requestId });
          port.postMessage({ type: "suiteCompleted", runId, results });
          port.postMessage({ type: "logs", runId, entries: [{
            id: `${runId}:completed`, runId, elapsedMs: 0, level: "info", category: "lifecycle",
            message: `Chaos suite completed: ${results.score}% (${results.passed ? "PASS" : "FAIL"})`,
          }] });
          return;
        }
        case "start":
          engine.start();
          if (timer === undefined) startClock();
          break;
        case "pause": engine.pause(); stop(); break;
        case "setRate":
          if (!Number.isFinite(data.rate) || data.rate < 0.25 || data.rate > 16) throw new SimulationError("INVALID_CONFIG", "Playback rate must be in [0.25, 16]");
          engine.snapshot();
          rate = data.rate;
          if (timer !== undefined) startClock();
          break;
        case "reset": engine.reset(); stop(); break;
        case "step": engine.step(); break;
        case "snapshot": engine.snapshot(); break;
        case "inject": {
          const elapsedMs = engine.snapshot().elapsedMs;
          engine.inject({
            ...data.failure,
            startAtMs: Math.max(data.failure.startAtMs, elapsedMs),
          });
          break;
        }
        case "cancelFailure": engine.cancelFailure(data.injectionId); break;
        case "dispose": stop(); engine.dispose(); disposed = true; break;
        default: throw new SimulationError("INVALID_CONFIG", "Unknown command");
      }
      port.postMessage({ type: "ack", requestId: data.requestId });
      if (disposed) port.close(); else emit();
    } catch (cause) { error(cause, data?.requestId); }
  };
  port.postMessage({ type: "ready", protocolVersion: 1 });
  return () => { stop(); engine.dispose(); disposed = true; port.onmessage = null; };
}

if (typeof self !== "undefined" && typeof document === "undefined") {
  attachSimulationWorker(self as unknown as WorkerPort);
}
