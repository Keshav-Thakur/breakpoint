"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow, Background, Controls, Handle, Position, BaseEdge, getBezierPath, MarkerType,
  type Node, type NodeProps, type Edge, type EdgeProps, type Connection, type NodeChange, type ReactFlowInstance,
} from "@xyflow/react";
import {
  Activity, ArrowLeft, ArrowRight, ArrowUpRight, Boxes, ChevronRight, CircleCheck, Cpu,
  Database, Globe, HardDrive, Layers, Network, Pause, Play, Plus, Radio,
  RotateCcw, Shield, SkipForward, Trash2, TriangleAlert, Unplug, X,
} from "lucide-react";
import { LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts";
import type { ChaosInjection, FailureMode, NodeConfig, NodeMetrics, NodeSettings, NodeType, SimulationWorkerCommand, SimulationWorkerEvent } from "../@types/simulation";
import { createDefaultScenario, createIncidentScenario, createSpikeScenario, createColdCacheScenario, createEdge, createNode, createNodeSettings, NODE_LABELS, NODE_SETTING_LIMITS } from "../scenarios/lab-01-url-shortener";
import { simulationModelKey, useLabStore } from "../lib/store/useLabStore";
import { getWorkspaceState, useWorkspace } from "../lib/workspace/useWorkspace";
import { createWorkspaceBackup, MAX_BACKUP_BYTES, readWorkspaceBackup } from "../lib/workspace/backup";
import { createLabResetPatch } from "../lib/workspace/reset-lab";
import { removeComponent } from "../lib/workspace/remove-component";
import { createPlaygroundStarter, playgroundSignals, PLAYGROUND_ID } from "../lib/workspace/playground";
import { validateWorkspace } from "../lib/workspace/validation";
import { getLab } from "../scenarios/catalog";
import { inspectorFields, SETTING_LABELS, supportsSingleflight } from "./labInspector";
import CloudSyncControls from "./CloudSyncControls";
import "@xyflow/react/dist/style.css";

const icons = { client: Globe, loadBalancer: Network, service: Boxes, cache: HardDrive, database: Database, queue: Layers, cdn: Globe, circuitBreaker: Shield };
const palette: NodeType[] = ["loadBalancer", "service", "cache", "database", "queue", "cdn", "circuitBreaker"];
const number = (value = 0) => new Intl.NumberFormat("en", { maximumFractionDigits: 0 }).format(value);
const clock = (ms = 0) => `${Math.floor(ms / 60000).toString().padStart(2, "0")}:${Math.floor(ms / 1000 % 60).toString().padStart(2, "0")}`;
type SystemNode = Node<{ config: NodeConfig; metrics?: NodeMetrics }, "system">;
type TrafficEdge = Edge<{ rps: number; errors: boolean; running: boolean }, "traffic">;
type Command = SimulationWorkerCommand extends infer T ? T extends { requestId: string } ? Omit<T, "requestId"> : never : never;

function SystemCard({ data, selected }: NodeProps<SystemNode>) {
  const { config: node, metrics: m } = data;
  const Icon = icons[node.type];
  return <div className={`system-node ${selected ? "is-selected" : ""} health-${m?.health ?? "healthy"}`}>
    {node.type !== "client" && <Handle type="target" position={Position.Left} aria-label={`${node.label} input`} />}
    <div className="node-heading"><span className={`node-symbol type-${node.type}`}><Icon size={18} /></span><span className="node-kind">{NODE_LABELS[node.type]}</span><i className="health-dot" /></div>
    <strong>{node.label}</strong>
    <div className="node-metrics"><span>{number(m?.throughputRps)} <small>req/s</small></span><span title="Simulated capacity utilization; for databases, the higher of capacity and connection pool utilization">{Math.round((m?.utilization ?? 0) * 100)}% <small>utilization</small></span></div>
    <div className="node-meter"><i style={{ width: `${Math.min(100, (m?.utilization ?? 0) * 100)}%` }} /></div>
    <div className="node-footer"><span>{node.config.replicas} replica{node.config.replicas !== 1 ? "s" : ""}</span><span>{node.type === "cache" || node.type === "cdn" ? `${Math.round((m?.cacheHitRate ?? 0) * 100)}% hit` : `Q ${number(m?.queueDepth)}`}</span></div>
    <Handle type="source" position={Position.Right} aria-label={`${node.label} output`} />
  </div>;
}

function TrafficConnection(props: EdgeProps<TrafficEdge>) {
  const [path, x, y] = getBezierPath(props);
  const active = !!props.data?.rps && props.data.running;
  return <>
    <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} interactionWidth={24}
      style={{ stroke: props.selected ? "#f47b35" : props.data?.errors ? "#ef6b73" : active ? "#75bbab" : "#50545b", strokeWidth: props.selected ? 3 : 1.7 }} />
    {active && <path d={path} fill="none" stroke={props.data?.errors ? "#fb8c91" : "#b1f1d9"} strokeWidth={3} strokeDasharray="4 28" className="traffic-dashes" style={{ animationDuration: `${Math.max(.35, 2 - Math.log10(props.data?.rps || 1) * .35)}s` }} />}
    {!!props.data?.rps && <g transform={`translate(${x},${y})`}><rect x={-34} y={-11} width={68} height={22} rx={6} fill="#22252a" /><text fill="#c6cdc9" textAnchor="middle" dy={4} fontSize={10}>{number(props.data.rps)} rps</text></g>}
  </>;
}

const nodeTypes = { system: SystemCard };
const edgeTypes = { traffic: TrafficConnection };

type Workspace = ReturnType<typeof useWorkspace>;

export default function LabWorkspace({ labId = "01", legacyImportEnabled = false }: { labId?: string; legacyImportEnabled?: boolean }) {
  const workspace = useWorkspace(labId);
  const lab = getLab(labId);
  const title = labId === PLAYGROUND_ID ? "Architecture playground" : lab?.title ?? "Workspace";
  if (!workspace.document) return <main className="lab-shell workspace-loading">
    <Link href="/" className="back-link"><ArrowLeft size={13} /> Overview</Link>
    <h1>{title}</h1>
    {workspace.status === "loading" ? <p role="status">Loading your local workspace…</p> : <div role="alert">
      <p>Could not load your workspace. {workspace.error}</p>
      <button className="primary-button" onClick={workspace.reload}>Try again</button>
    </div>}
  </main>;
  return <LabContent workspace={workspace} labId={labId} legacyImportEnabled={legacyImportEnabled} />;
}

function LabContent({ workspace, labId, legacyImportEnabled }: { workspace: Workspace; labId: string; legacyImportEnabled: boolean }) {
  const playground = labId === PLAYGROUND_ID;
  const lab = getLab(labId);
  const title = playground ? "Architecture playground" : lab!.title;
  const isOriginal = labId === "01";
  const store = useLabStore();
  const { document: workspaceDocument, update } = workspace;
  // LabContent is only mounted after the workspace has loaded.
  const { graph, scenario } = workspaceDocument!;
  const state = {
    ...store,
    setGraph: (next: typeof graph) => update({ graph: next }),
    setScenario: (next: typeof scenario) => update({ scenario: next }),
    updateNodeConfig: (nodeId: string, patch: Partial<NodeSettings>) => update({
      graph: { ...graph, nodes: graph.nodes.map((node) => node.id === nodeId
        ? { ...node, config: createNodeSettings(node.type, { ...node.config, ...patch }) } : node) },
    }),
  };
  const { status, history, logs, selectedNodeId, results, suiteResults, transportError } = state;
  const modelKey = simulationModelKey(graph, scenario);
  const modelKeyRef = useRef(modelKey);
  modelKeyRef.current = modelKey;
  const documentRef = useRef({ graph, scenario });
  documentRef.current = { graph, scenario };
  const previousModelKey = useRef(modelKey);
  const runModelKey = useRef(modelKey);
  const suiteModelKey = useRef<string | null>(null);
  const resultModelKey = useRef<string | null>(null);
  const worker = useRef<Worker | null>(null);
  const backupInput = useRef<HTMLInputElement | null>(null);
  const pending = useRef(new Map<string, { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout>; opensRun: boolean }>());
  const accepting = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [rate, setRate] = useState(1);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const [logFilter, setLogFilter] = useState("all");
  const [showScore, setShowScore] = useState(false);
  const [flow, setFlow] = useState<ReactFlowInstance<SystemNode, TrafficEdge> | null>(null);
  const [notice, setNotice] = useState("Connect the pieces. Find the bottleneck. Make it resilient.");
  const [failureMode, setFailureMode] = useState<FailureMode>("offline");
  const [failureMagnitude, setFailureMagnitude] = useState(0.5);
  const [failureDurationMs, setFailureDurationMs] = useState(5_000);
  const [canImport, setCanImport] = useState(false);
  useEffect(() => { setCanImport(legacyImportEnabled && window.location.hostname === "127.0.0.1" && ["01", "02", "03"].includes(labId)); }, [labId, legacyImportEnabled]);
  useEffect(() => {
    if (previousModelKey.current === modelKey) return;
    previousModelKey.current = modelKey;
    setDirty(true);
    setScrub(null);
    setShowScore(false);
    useLabStore.getState().clearVerdicts();
    setNotice("Architecture changed. Previous simulation metrics are stale; Play or Step starts a fresh run.");
  }, [modelKey]);
  useEffect(() => { void flow?.fitView({ padding: .24, maxZoom: 1.1 }); }, [flow, graph.nodes.length]);
  const send = useCallback((command: Command) => new Promise<void>((resolve, reject) => {
    const port = worker.current;
    if (!port) { reject(new Error("Simulation worker is unavailable. Reload to reconnect.")); return; }
    const requestId = crypto.randomUUID();
    const opensRun = command.type === "configure" || command.type === "reset";
    if (opensRun) accepting.current = false;
    const timer = setTimeout(() => {
      pending.current.delete(requestId);
      reject(new Error(`Worker did not acknowledge ${command.type}. Reload to reconnect.`));
    }, command.type === "runSuite" ? 120000 : 10000);
    pending.current.set(requestId, { resolve, reject, timer, opensRun });
    try { port.postMessage({ ...command, requestId } satisfies SimulationWorkerCommand); }
    catch (error) { clearTimeout(timer); pending.current.delete(requestId); reject(error); }
  }), []);

  useEffect(() => {
    const store = useLabStore.getState();
    store.resetResults();
    let active = true;
    let port: Worker;
    const fail = (message: string) => {
      if (!active) return;
      useLabStore.getState().setTransportError(message);
      setReady(false);
      for (const item of pending.current.values()) { clearTimeout(item.timer); item.reject(new Error(message)); }
      pending.current.clear();
    };
    try {
      port = new Worker(new URL("../lib/simulation/engine.worker.ts", import.meta.url), { type: "module" });
      worker.current = port;
      port.onmessage = ({ data }: MessageEvent<SimulationWorkerEvent>) => {
        if (!active) return;
        if (data.type === "ready") {
          const current = documentRef.current;
          runModelKey.current = modelKeyRef.current;
          void send({ type: "configure", graph: current.graph, scenario: current.scenario })
            .then(() => { if (active) setReady(true); }).catch((error: Error) => {
              if (!active) return;
              useLabStore.getState().setTransportError(error.message);
              setDirty(true);
              setReady(true);
            });
        } else if (data.type === "suiteCompleted") {
          useLabStore.getState().consumeWorkerEvent(data);
          if (!playground && suiteModelKey.current === modelKeyRef.current) setShowScore(true);
        } else if (data.type === "ack" || (data.type === "error" && data.requestId)) {
          const item = pending.current.get(data.requestId!);
          if (item) {
            clearTimeout(item.timer);
            pending.current.delete(data.requestId!);
            if (data.type === "error") item.reject(new Error(data.message));
            else { if (item.opensRun) accepting.current = true; item.resolve(); }
          }
          if (data.type === "error") useLabStore.getState().consumeWorkerEvent(data);
        } else if (data.type === "error") {
          useLabStore.getState().consumeWorkerEvent(data);
          void send({ type: "pause" }).catch(() => undefined);
        } else if (accepting.current) {
          useLabStore.getState().consumeWorkerEvent(data);
          if (data.type === "completed") {
            resultModelKey.current = runModelKey.current;
            if (!playground && resultModelKey.current === modelKeyRef.current) setShowScore(true);
          }
        }
      };
      port.onerror = (event) => { event.preventDefault(); fail(event.message || "Simulation worker failed. Reload to reconnect."); };
      port.onmessageerror = () => fail("Could not decode a simulation update. Reload to reconnect.");
    } catch (error) { fail(error instanceof Error ? error.message : "Could not start simulation worker."); }
    const requests = pending.current;
    return () => {
      active = false;
      accepting.current = false;
      worker.current?.terminate();
      worker.current = null;
      for (const item of requests.values()) { clearTimeout(item.timer); item.reject(new Error("Workspace closed")); }
      requests.clear();
    };
  }, [send, playground]);

  const run = async (action: "start" | "pause" | "reset" | "step") => {
    if (!ready || busy) return;
    setBusy(true);
    setScrub(null);
    state.setTransportError(null);
    try {
      if (action !== "pause" && (dirty || (status === "completed" && (action === "start" || action === "step")))) {
        if (status === "running") await send({ type: "pause" });
        state.resetResults();
        runModelKey.current = modelKey;
        await send({ type: "configure", graph, scenario });
        setDirty(false);
        setNotice("Architecture applied. A fresh, deterministic run starts at 00:00.");
      }
      if (action === "reset") { state.resetResults(); setShowScore(false); }
      await send({ type: action });
    } catch (error) { state.setTransportError(error instanceof Error ? error.message : "Simulation command failed"); }
    finally { setBusy(false); }
  };
  const editable = ready && !busy && status !== "running" && workspace.status !== "loading";
  const resetLab = async () => {
    if (!editable || workspace.status === "conflict" || workspace.status === "error") return;
    if (!window.confirm(playground ? "Restore the playground starter? This replaces only your playground design and load settings." : isOriginal ? "Restore the original URL shortener architecture and baseline scenario? This replaces the shared architecture used by the mock interview. Interview notes will be kept." : "Restore this lab's original architecture and scenario? Your current design for this lab will be replaced.")) return;
    setBusy(true);
    state.setTransportError(null);
    try {
      const starter = playground ? createPlaygroundStarter() : isOriginal ? createLabResetPatch() : { graph: lab!.createGraph(), scenario: lab!.createScenario() };
      state.resetResults();
      await send({ type: "configure", graph: starter.graph, scenario: starter.scenario });
      state.selectNode(null);
      setSelectedEdge(null);
      setScrub(null);
      setShowScore(false);
      setDirty(true);
      update(starter);
      setNotice(playground ? "Playground starter restored. Add components and connections; wait for the saved indicator." : "Original architecture restored. Run simulation to start again from 00:00; wait for the saved indicator.");
    } catch (error) {
      state.setTransportError(error instanceof Error ? error.message : "Could not reset the lab");
    } finally {
      setBusy(false);
    }
  };
  const importLocalWorkspace = async () => {
    if (!editable || workspace.status !== "saved") return;
    const before = getWorkspaceState(labId);
    if (before?.status !== "saved" || !before.document) return;
    if (!window.confirm("Import the old local-server workspace into this browser? This replaces this lab's browser draft. The original file is not changed.")) return;
    setBusy(true);
    try {
      const response = await fetch(isOriginal ? "/api/workspace" : `/api/labs/${labId}/workspace`, { cache: "no-store" });
      if (!response.ok) throw new Error(`Local workspace import failed (HTTP ${response.status}).`);
      const imported: unknown = await response.json();
      validateWorkspace(imported);
      if (!getWorkspaceState(labId)?.replaceIfUnchanged(before.document, { graph: imported.graph, scenario: imported.scenario, ...(isOriginal ? { interview: imported.interview } : {}) })) {
        throw new Error("The workspace changed while importing. No local workspace was replaced.");
      }
      state.selectNode(null);
      setSelectedEdge(null);
      setNotice("Imported the local-server workspace into this browser. Wait for the saved indicator.");
    } catch (error) {
      state.setTransportError(error instanceof Error ? error.message : "Could not import local workspace.");
    } finally { setBusy(false); }
  };
  const exportBackup = () => {
    try {
      const current = getWorkspaceState(labId)?.document;
      if (!current) throw new Error("Workspace is not available to export.");
      const blob = new Blob([createWorkspaceBackup(labId, current)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = playground ? "breakpoint-playground.json" : `breakpoint-lab-${labId}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setNotice(playground ? "Playground backup download started; it does not include your lab or interview workspace." : "Backup download started. It contains this lab's current draft and interview notes.");
    } catch (error) {
      state.setTransportError(error instanceof Error ? error.message : "Could not export the workspace.");
    }
  };
  const restoreBackup = async (file: File) => {
    const before = getWorkspaceState(labId);
    if (!editable || before?.status !== "saved" || !before.document) return;
    setBusy(true);
    state.setTransportError(null);
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error("Backup exceeds the size limit.");
      const imported = readWorkspaceBackup(await file.text(), labId);
      const current = getWorkspaceState(labId);
      if (!current || current.status !== "saved" || current.document !== before.document) {
        throw new Error("The workspace changed while the backup was being read. No backup was restored.");
      }
      if (!window.confirm(playground ? "Restore this playground backup? Only the playground draft will be replaced."
        : isOriginal
        ? "Restore this backup? It replaces the lab architecture, scenario, and shared interview notes in this browser."
        : "Restore this backup? It replaces this lab's architecture, scenario, and notes in this browser.")) return;
      const confirmed = getWorkspaceState(labId);
      if (!confirmed || confirmed.status !== "saved" || confirmed.document !== before.document) {
        throw new Error("The workspace changed before restore. No backup was restored.");
      }
      if (!confirmed.replaceIfUnchanged(before.document, { graph: imported.graph, scenario: imported.scenario, ...(!playground ? { interview: imported.interview } : {}) })) {
        throw new Error("The workspace changed before restore. No backup was restored.");
      }
      state.selectNode(null);
      setSelectedEdge(null);
      setScrub(null);
      setShowScore(false);
      setNotice("Backup loaded into this browser. Wait for the saved indicator; another tab's changes may cause a save conflict.");
    } catch (error) {
      state.setTransportError(error instanceof Error ? error.message : "Could not restore the backup.");
    } finally { setBusy(false); }
  };
  const submitSuite = async () => {
    if (!ready || busy) return;
    setBusy(true);
    state.setTransportError(null);
    setShowScore(false);
    try {
      if (status === "running") await send({ type: "pause" });
      suiteModelKey.current = modelKey;
      await send({ type: "runSuite", graph });
      setNotice("Chaos suite complete. Your live simulation is preserved; review the scorecard.");
    } catch (error) { state.setTransportError(error instanceof Error ? error.message : "Chaos suite failed"); }
    finally { setBusy(false); }
  };
  const modify = (action: () => void) => { if (!editable) return; action(); };
  const snapshot = scrub === null ? state.snapshot : history[scrub] ?? state.snapshot;
  const staleMetrics = !!snapshot && (dirty || runModelKey.current !== modelKey);
  const selectedNode = graph.nodes.find((node) => node.id === selectedNodeId);
  const removeSelectedNode = () => {
    if (!selectedNode || !editable) return;
    const connections = graph.edges.filter((edge) => edge.source === selectedNode.id || edge.target === selectedNode.id).length;
    const resetScenario = scenario.failures.some((failure) => failure.nodeId === selectedNode.id);
    if (!window.confirm(`Remove "${selectedNode.label}" and its ${connections} connection${connections === 1 ? "" : "s"}?${resetScenario ? playground ? " Scheduled failures targeting it will be removed." : " This scenario targets the component, so the lab will return to its starter scenario." : ""}`)) return;
    const result = removeComponent(graph, scenario, selectedNode.id, playground ? { ...scenario, failures: scenario.failures.filter((failure) => failure.nodeId !== selectedNode.id) } : lab!.createScenario());
    update({ graph: result.graph, ...(result.resetScenario ? { scenario: result.scenario } : {}) });
    state.selectNode(null);
    setSelectedEdge(null);
  };
  const nodes: SystemNode[] = graph.nodes.map((node) => ({
    id: node.id, type: "system", position: node.position,
    data: { config: node, metrics: snapshot?.nodes[node.id] }, selected: node.id === selectedNodeId,
    draggable: editable, connectable: editable,
  }));
  const edges: TrafficEdge[] = graph.edges.map((edge) => ({
    ...edge, type: "traffic", selected: edge.id === selectedEdge,
    markerEnd: { type: MarkerType.ArrowClosed, color: "#686f75" },
    data: { rps: snapshot?.edges[edge.id]?.throughputRps ?? 0, errors: (snapshot?.edges[edge.id]?.droppedRequests ?? 0) > 0, running: status === "running" && scrub === null },
  }));
  const onNodesChange = (changes: NodeChange<SystemNode>[]) => {
    const selection = changes.find((change) => change.type === "select" && change.selected);
    if (selection?.type === "select") { state.selectNode(selection.id); setSelectedEdge(null); }
    const positions = changes.filter((change): change is Extract<NodeChange<SystemNode>, { type: "position" }> => change.type === "position" && !!change.position);
    if (!positions.length || !editable) return;
    state.setGraph({ ...graph, nodes: graph.nodes.map((node) => {
      const change = positions.find((item) => item.id === node.id);
      return change?.type === "position" && change.position ? { ...node, position: change.position } : node;
    }) });
  };
  const connect = (connection: Connection) => modify(() => {
    if (!connection.source || !connection.target || connection.source === connection.target
      || graph.edges.length >= 500 || graph.edges.some((edge) => edge.source === connection.source && edge.target === connection.target)) return;
    state.setGraph({ ...graph, edges: [...graph.edges, createEdge(crypto.randomUUID(), connection.source, connection.target)] });
  });
  const addNode = (type: NodeType) => modify(() => {
    if (graph.nodes.length >= 100) { setNotice("The workspace supports at most 100 components."); return; }
    const id = !playground && type === "cache" && !graph.nodes.some((node) => node.id === "redirect-cache")
      ? "redirect-cache" : `${type}-${crypto.randomUUID()}`;
    const node = createNode(type, id, { x: 200 + graph.nodes.length % 3 * 250, y: 380 + Math.floor(graph.nodes.length / 3) * 100 });
    state.setGraph({ ...graph, nodes: [...graph.nodes, node] });
    state.selectNode(node.id);
    setSelectedEdge(null);
  });
  const chartData = useMemo(() => history.filter((_, i) => i % Math.max(1, Math.floor(history.length / 140)) === 0).map((s) => ({
    time: s.elapsedMs / 1000, traffic: s.throughputRps, p50: s.latencyP50Ms, p99: s.latencyP99Ms, errors: s.errorRate * 100,
  })), [history]);
  const activeIncident = (snapshot?.activeFailureIds.length ?? 0) > 0;
  const sloBad = !!snapshot && (snapshot.errorRate > scenario.targets.maxErrorRate || snapshot.latencyP99Ms > (scenario.targets.maxP99LatencyMs ?? scenario.targets.maxP95LatencyMs));
  const hitNodes = Object.values(snapshot?.nodes ?? {}).filter((node) => ["cache", "cdn"].includes(graph.nodes.find((item) => item.id === node.nodeId)?.type ?? ""));
  const cacheHit = hitNodes.length ? hitNodes.reduce((sum, node) => sum + node.cacheHitRate, 0) / hitNodes.length : 0;
  const selectedEdgeConfig = graph.edges.find((edge) => edge.id === selectedEdge);
  const coldCache = graph.nodes.find((node) => node.id === "redirect-cache" && node.type === "cache")
    ?? graph.nodes.find((node) => node.type === "cache");
  const scenarioOptions = [createDefaultScenario(), createIncidentScenario(), createSpikeScenario()];
  if (coldCache) {
    const cold = createColdCacheScenario();
    cold.failures = cold.failures.map((failure) => failure.mode === "cacheFlush" ? { ...failure, nodeId: coldCache.id } : failure);
    scenarioOptions.push(cold);
  }
  const scoreIsCurrent = !playground && (suiteResults
    ? suiteModelKey.current === modelKey
    : results.length > 0 && resultModelKey.current === modelKey);
  const signals = snapshot && !staleMetrics ? playgroundSignals(graph, snapshot) : [];
  const failureModes: FailureMode[] = [
    "offline", "latency", "errorRate", "cpuPressure", "memoryPressure", "packetLoss",
    ...(selectedNode?.type === "client" ? ["loadSpike" as const] : []),
    ...(selectedNode && ["cache", "cdn"].includes(selectedNode.type) ? ["cacheFlush" as const] : []),
  ];
  const effectiveFailureMode = failureModes.includes(failureMode) ? failureMode : failureModes[0];
  const injectFailure = async () => {
    if (!selectedNode || !ready || busy || (playground && (dirty || scrub !== null))) return;
    const failure: ChaosInjection = {
      id: crypto.randomUUID(),
      nodeId: selectedNode.id,
      mode: effectiveFailureMode,
      magnitude: ["offline", "cacheFlush"].includes(effectiveFailureMode) ? 1 : Math.min(effectiveFailureMode === "loadSpike" ? 100 : 1, failureMagnitude),
      startAtMs: snapshot?.elapsedMs ?? 0,
      durationMs: effectiveFailureMode === "cacheFlush" ? 100 : failureDurationMs,
    };
    try {
      state.setTransportError(null);
      await send({ type: "inject", failure });
    } catch (error) {
      state.setTransportError(error instanceof Error ? error.message : "Could not inject failure");
    }
  };
  const cancelFailure = async (injectionId: string) => {
    try {
      state.setTransportError(null);
      await send({ type: "cancelFailure", injectionId });
    } catch (error) {
      state.setTransportError(error instanceof Error ? error.message : "Could not cancel failure");
    }
  };
  return <main className="lab-shell">
    <header className="lab-header">
      <Link href="/" className="brand"><span className="brand-mark"><Activity size={20} /></span>break<span className="brand-light">point</span><span className="beta-tag">BETA</span></Link>
      <div className="lab-breadcrumb"><span>WORKSPACE</span><ChevronRight size={13} /><strong>{playground ? title : `${labId} / ${title}`}</strong></div>
      <div className="connection-status"><i className={`health-dot ${!ready ? "waiting" : ""}`} />{ready ? "Engine connected" : transportError ? "Engine offline" : "Connecting engine"}</div>
    </header>
    <section className="workspace-title">
      <div><Link href={playground ? "/" : "/problems"} className="back-link"><ArrowLeft size={13} /> {playground ? "Overview" : "All labs"}</Link><h1>{title} <span className="outline-tag">{playground ? "OPEN PLAYGROUND" : `LAB ${labId}`}</span></h1><p>{playground ? "Build and explore an independent, browser-only model." : lab!.description}</p></div>
      <div className="workspace-meta"><span><Radio size={14} /> LOCAL SIMULATION</span><strong>Seed {scenario.seed} <span>· deterministic</span></strong></div>
      {isOriginal && <button className="primary-button suite-button" disabled={!ready || busy} onClick={() => void submitSuite()}><Shield size={16} />{busy ? "Working…" : "Submit to Chaos Suite"}<ArrowUpRight size={15} /></button>}
    </section>

    <div className="workspace-save-bar" role="status">
      <span>{workspace.status === "saved" ? "Saved in this browser" : workspace.status === "saving" ? "Saving…" : workspace.status === "loading" ? "Loading…" : workspace.status === "conflict" ? "Save conflict — local changes are not saved" : "Save failed — local changes are not saved"}. Browser data can be cleared or evicted; cloud sync is manual when available.</span>
      {isOriginal && <Link href="/interview/url-shortener">Open mock interview · same architecture <ArrowRight size={14} /></Link>}
      <button type="button" onClick={exportBackup}>Download backup</button>
      <button type="button" disabled={!editable || workspace.status !== "saved"} onClick={() => backupInput.current?.click()}>Restore backup</button>
      <input ref={backupInput} type="file" accept=".json,application/json" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void restoreBackup(file);
      }} />
      {canImport && <button disabled={!editable || workspace.status !== "saved"} onClick={() => void importLocalWorkspace()}>Import old local workspace</button>}
      {workspace.status === "error" && <button onClick={() => update({ graph })}>Retry saving local changes</button>}
      {(workspace.status === "error" || workspace.status === "conflict") && <button onClick={() => {
        if (window.confirm("Reload the saved workspace? Unsaved local changes will be discarded.")) workspace.reload();
      }}>Reload saved workspace</button>}
      {workspace.error && <span>{workspace.error}</span>}
    </div>
    <CloudSyncControls labId={labId} editable={editable} />
    {staleMetrics && <p className="workspace-stale" role="status">Previous run metrics and history are stale for this architecture. Run or step to update them.</p>}

    {playground ? <details className="lab-learning-brief" open>
      <summary>About this model <span>Read before experimenting</span></summary>
      <div className="lab-learning-brief-content">
        <p>Start with a client, add generic components and connect their handles. A database terminates requests and ignores outgoing links; other nodes need a downstream route, except for cache hits. An unconnected client fails requests. Select nodes and links to edit them. Pause before editing; changes start a fresh run.</p>
        <p>Modeled types: client, load balancer, service, cache, database, queue, CDN and circuit breaker. These are simplified generic models, not vendor products. Kafka, Kubernetes, CloudFront and API Gateway are not simulated in this playground. AI suggestions are not available.</p>
        <p>The engine models request routing, capacity, queues, latency, errors, cache behavior, database pools and selected failures. Outgoing links route requests rather than fan out; service replicas require a load balancer for distribution. The queue is a simplified request-processing node, not an asynchronous messaging system. It does not validate production architecture, infrastructure deployment, security, consistency, or real cloud costs. Cycles are unsupported; at least one client is required. Large simulations may exceed the local work limit.</p>
      </div>
    </details> : <details className="lab-learning-brief" open>
      <summary>Incident brief <span>Start here · what to investigate</span></summary>
      <div className="lab-learning-brief-content">
        <p><strong>Your goal:</strong> {lab!.goal}</p>
        <ol>{lab!.hints.map((hint) => <li key={hint}>{hint}</li>)}</ol>
        <p>Want the theory? Read <Link href={`/resources/concepts#${lab!.lesson}`}>the related lesson</Link> and <Link href="/resources/concepts#capacity-queues">capacity and queues</Link>.</p>
        <small>The simulator is an educational approximation. A cache or larger pool is not automatically the right answer for every real workload.</small>
      </div>
    </details>}
    <div className="lab-reset-controls">
      <span>{playground ? "Reset simulation clears the run but keeps your design. Restore starter replaces the playground with a single client and default load." : `Reset simulation clears the current run but keeps your design. Restore lab replaces ${isOriginal ? "the shared design" : "this lab's design"} with the original starter.`}</span>
      <button type="button" disabled={!editable || workspace.status === "conflict" || workspace.status === "error"} onClick={() => void resetLab()}><RotateCcw size={14} /> {playground ? "Restore starter" : "Restore lab"}</button>
    </div>

    {!playground && <div className={`incident-banner ${activeIncident || sloBad ? "incident-active" : ""}`} role="status">
      {activeIncident || sloBad ? <TriangleAlert size={20} /> : <Shield size={20} />}
      <div><strong>{activeIncident ? "INCIDENT ACTIVE" : sloBad ? "SLO BREACHED" : "SYSTEM BRIEF"}</strong><span>{activeIncident ? "Injected failure in progress. Watch the blast radius and recovery." : sloBad ? "Your architecture is outside its reliability targets. Pause, inspect, and iterate." : "Start with the baseline. Add resilience, then test your design under pressure."}</span></div>
      <div className="incident-clock">{clock(snapshot?.elapsedMs)} <small>/ {clock(scenario.durationMs)}</small></div>
      <span className={`severity ${sloBad || activeIncident ? "critical" : ""}`}>{sloBad || activeIncident ? "SEV 2" : "STANDBY"}</span>
    </div>}
    {transportError && <div className="transport-error" role="alert"><TriangleAlert size={17} />{transportError}</div>}
    {playground ? <section className="playground-scenario panel" aria-label="Offered load configuration">
      <div className="panel-heading"><h2>Offered load</h2><span className="subtle">CHANGES APPLY ON THE NEXT RUN</span></div>
      <div className="playground-fields">
        {([
          ["requestsPerSecond", "Requests / second", 0, 100000, 1],
          ["readRatio", "Read fraction (0–1)", 0, 1, 0.01],
          ["hotKeyRatio", "Hot-key fraction (0–1)", 0, 1, 0.01],
          ["rampUpMs", "Ramp-up (ms)", 0, scenario.durationMs, 100],
        ] as const).map(([key, label, min, max, step]) => <label className="setting-field" key={key}>{label}<input type="number" min={min} max={max} step={step} disabled={!editable} value={scenario.load[key]} onChange={(event) => {
          const value = Number(event.target.value);
          if (Number.isFinite(value)) state.setScenario({ ...scenario, load: { ...scenario.load, [key]: Math.min(max, Math.max(min, value)) } });
        }} /></label>)}
        <label className="setting-field">Duration (ms)<input type="number" min={100} max={3600000} step={100} disabled={!editable} value={scenario.durationMs} onChange={(event) => {
          const value = Number(event.target.value);
          if (!Number.isFinite(value)) return;
          const durationMs = Math.min(3600000, Math.max(100, Math.round(value / 100) * 100));
          state.setScenario({ ...scenario, durationMs, load: { ...scenario.load, rampUpMs: Math.min(durationMs, scenario.load.rampUpMs) }, failures: scenario.failures.filter((failure) => failure.startAtMs < durationMs) });
        }} /></label>
        <label className="setting-field">Seed<input type="number" min={0} max={4294967295} step={1} disabled={!editable} value={scenario.seed} onChange={(event) => {
          const value = Number(event.target.value);
          if (Number.isFinite(value)) state.setScenario({ ...scenario, seed: Math.min(4294967295, Math.max(0, Math.round(value))) });
        }} /></label>
      </div>
      <p>Offered load is shared across clients. Seeded traffic is deterministic for the same graph, settings and failure schedule. Live injections are not saved; repeat them at the same simulation time to reproduce a run. Replay history is in memory only (up to 1,800 ticks); the event stream remains live.</p>
    </section> : <div className="scenario-bar">{isOriginal ? <label>TEST SCENARIO <select aria-label="Test scenario" value={scenario.id} disabled={!editable} onChange={(event) => {
      const next = scenarioOptions.find((item) => item.id === event.target.value);
      if (next) modify(() => state.setScenario(next));
    }}>{scenarioOptions.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label> : <strong>{scenario.name}</strong>}<span>{scenario.description}{isOriginal && !coldCache ? " Add a cache to make the cold-cache scenario available." : ""}</span></div>}

    <section className="hud-grid" aria-label="Live system metrics">
      {[
        { title: "THROUGHPUT", value: number(snapshot?.throughputRps), unit: "req/s", note: playground ? "Completed requests, latest tick" : `Target ≥ min(offered, ${number(scenario.targets.minThroughputRps)}) req/s`, icon: Activity },
        { title: "ERROR RATE", value: ((snapshot?.errorRate ?? 0) * 100).toFixed(2), unit: "%", note: playground ? "Failures, latest tick" : `SLO ≤ ${scenario.targets.maxErrorRate * 100}%`, icon: Shield },
        { title: "P99 LATENCY", value: number(snapshot?.latencyP99Ms), unit: "ms", note: playground ? "Settled requests, latest tick" : `SLO ≤ ${scenario.targets.maxP99LatencyMs ?? scenario.targets.maxP95LatencyMs} ms`, icon: Cpu },
        { title: "CACHE HIT RATIO", value: (cacheHit * 100).toFixed(1), unit: "%", note: hitNodes.length ? "Across cache + CDN nodes" : "Add a cache to reduce database load", icon: HardDrive },
      ].map(({ title, value, unit, note, icon: Icon }) => <article className="metric-card" key={title}><div><span>{title}</span><Icon size={15} /></div><strong>{value}<small>{unit}</small></strong><p>{note}</p></article>)}
    </section>
    {playground && <section className="playground-signals panel" aria-label="Modeled bottleneck signals">
      <div className="panel-heading"><h2>Modeled bottleneck signals</h2><span className="subtle">{scrub === null ? "CURRENT TICK" : `REPLAY · ${clock(snapshot?.elapsedMs)}`}</span></div>
      <p>Signals use this snapshot&apos;s utilization and queue depth, plus cumulative drops. They are not a production diagnosis.</p>
      {!snapshot || staleMetrics ? <p>Run or step the current model to inspect signals.</p> : signals.length ? <ul>{signals.map((signal) => <li key={signal.id}><strong>{signal.label}</strong> · {signal.signals.join(" · ")}</li>)}</ul> : <p>No high utilization (≥80%), queued work, or drops in this snapshot. This does not prove the design is healthy.</p>}
    </section>}

    <section className="editor-grid">
      <aside className="node-palette panel">
        <div className="panel-heading"><h2>Components</h2><Boxes size={15} /></div>
        <p>Build your architecture</p>
        {(playground ? ["client" as const, ...palette] : palette).map((type) => { const Icon = icons[type]; return <button key={type} onClick={() => addNode(type)} disabled={!editable} title={editable ? `Add ${NODE_LABELS[type]}` : "Pause the simulation to edit"}><Icon size={17} /><span>{NODE_LABELS[type]}</span><Plus size={13} /></button>; })}
        <div className="palette-tip"><Unplug size={17} /><p>Drag between handles to connect. Select a component to tune or remove it.</p><span>{status === "running" ? "Pause to change topology." : "Changes start a fresh run."}</span></div>
      </aside>
      <div className="canvas-panel panel">
        <div className="panel-heading"><h2><span className="orange-dot" />Architecture canvas</h2><span className="subtle">{graph.nodes.length} NODES · {graph.edges.length} CONNECTIONS</span></div>
        <div className="flow-canvas">
          <ReactFlow<SystemNode, TrafficEdge> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={setFlow}
            onNodesChange={onNodesChange} onConnect={connect}
            onEdgesChange={(changes) => {
              const selection = changes.find((change) => change.type === "select" && change.selected);
              if (selection?.type === "select") { setSelectedEdge(selection.id); state.selectNode(null); }
            }}
            onNodeClick={(_, node) => { state.selectNode(node.id); setSelectedEdge(null); }}
            onEdgeClick={(_, edge) => { setSelectedEdge(edge.id); state.selectNode(null); }}
            onPaneClick={() => { state.selectNode(null); setSelectedEdge(null); }}
            nodesConnectable={editable} deleteKeyCode={null} fitView fitViewOptions={{ padding: .24, maxZoom: 1.1 }}
            minZoom={.2} maxZoom={1.7} proOptions={{ hideAttribution: true }} colorMode="dark">
            <Background color="#3a3b40" gap={22} size={1} /><Controls showInteractive={false} />
          </ReactFlow>
          <div className="canvas-legend"><i className="health-dot" /> Healthy <i className="health-dot degraded" /> Degraded <i className="health-dot overloaded" /> Overloaded <i className="health-dot down" /> Down</div>
          {scrub !== null && <span className="replay-label">HISTORY · {clock(snapshot?.elapsedMs)}</span>}
        </div>
        <div className="simulation-toolbar">
          <div className="transport-buttons"><button className="play-button" disabled={!ready || busy} onClick={() => void run(status === "running" ? "pause" : "start")} aria-label={status === "running" ? "Pause simulation" : "Start simulation"}>{status === "running" ? <Pause size={15} /> : <Play size={15} />}{status === "running" ? "Pause" : status === "completed" ? "Run again" : "Run simulation"}</button><button className="icon-button" disabled={!editable} onClick={() => void run("step")} aria-label="Advance one simulation tick"><SkipForward size={17} /></button><button className="icon-button" disabled={!ready || busy} onClick={() => void run("reset")} aria-label="Reset simulation"><RotateCcw size={16} /></button></div>
          <div className="playback-rate" aria-label="Playback speed">{[1, 2, 5].map((speed) => <button key={speed} aria-pressed={rate === speed} disabled={!ready || busy} className={rate === speed ? "active" : ""} onClick={async () => { try { await send({ type: "setRate", rate: speed }); setRate(speed); } catch (error) { state.setTransportError(String(error)); } }}>{speed}x</button>)}</div>
          <span className={`run-status status-${status}`}>{dirty ? "CHANGES PENDING" : busy ? "SYNCING" : status.toUpperCase()}</span>
        </div>
        <div className="history-scrubber"><span>{scrub === null ? "LIVE" : "REPLAY"}</span><input aria-label="Scrub simulation history" type="range" min={0} max={Math.max(0, history.length - 1)} value={scrub ?? Math.max(0, history.length - 1)} disabled={status === "running" || history.length < 2} onChange={(event) => setScrub(Number(event.target.value))} /><button onClick={() => setScrub(null)} disabled={scrub === null}>Back to live</button></div>
      </div>
      <aside className="inspector panel">
        <div className="panel-heading"><h2>{selectedEdge ? "Connection" : "Inspector"}</h2><button className="icon-button" aria-label="Clear selection" onClick={() => { state.selectNode(null); setSelectedEdge(null); }}><X size={14} /></button></div>
        {selectedNode ? <div className="inspector-content"><span className="eyebrow">{NODE_LABELS[selectedNode.type]}</span><h3>{selectedNode.label}</h3><p className="inspector-hint">{editable ? "Values are bounded to safe limits. Changes take effect on the next run or step." : "Pause the simulation to configure this component."}</p>
          {playground && snapshot?.nodes[selectedNode.id] && <p className="inspector-hint">Snapshot{staleMetrics ? " (previous run)" : ""}: {number(snapshot.nodes[selectedNode.id].incomingRps)} incoming req/s · {number(snapshot.nodes[selectedNode.id].throughputRps)} completed req/s · {number(snapshot.nodes[selectedNode.id].queueDepth)} queued · {number(snapshot.nodes[selectedNode.id].droppedRequests)} cumulative drops · {snapshot.nodes[selectedNode.id].latencyP99Ms.toFixed(1)} ms p99</p>}
          <button className="danger-button inspector-remove" disabled={!editable} title={editable ? "Remove this component and its connections" : "Pause the simulation to remove components"} onClick={removeSelectedNode}><Trash2 size={14} />Remove component</button>
          <label className="setting-field">Display name<input value={selectedNode.label} disabled={!editable} maxLength={60} onChange={(event) => modify(() => state.setGraph({ ...graph, nodes: graph.nodes.map((node) => node.id === selectedNode.id ? { ...node, label: event.target.value } : node) }))} /></label>
          {inspectorFields(selectedNode.type).map((key) => { const limit = NODE_SETTING_LIMITS[key]; return <label className="setting-field" key={key}>{SETTING_LABELS[key]}<input type="number" min={limit.min} max={limit.max} step={limit.integer ? 1 : "any"} disabled={!editable} value={selectedNode.config[key]} onChange={(event) => modify(() => state.updateNodeConfig(selectedNode.id, { [key]: Number(event.target.value) } as Partial<NodeSettings>))} /></label>; })}
          {selectedNode.type === "cache" || selectedNode.type === "cdn" ? <p className="inspector-hint">Hit probability applies only to resident, unexpired entries. Memory limits resident entries.</p> : selectedNode.type === "circuitBreaker" ? <p className="inspector-hint">A threshold of 0 disables opening the circuit.</p> : null}
          {supportsSingleflight(selectedNode.type) && <label className="toggle-field"><span>Singleflight <small>{selectedNode.type === "service" ? "Coalesce misses at downstream caches or CDNs" : "Coalesce misses at this cache"}</small></span><input type="checkbox" checked={selectedNode.config.singleflight} disabled={!editable} onChange={(event) => modify(() => state.updateNodeConfig(selectedNode.id, { singleflight: event.target.checked }))} /></label>}
          <div className="chaos-controls">
            <span className="eyebrow">LIVE FAILURE INJECTION</span>
            <label className="setting-field">Failure mode<select value={effectiveFailureMode} disabled={!ready || busy} onChange={(event) => setFailureMode(event.target.value as FailureMode)}>{failureModes.map((mode) => <option key={mode} value={mode}>{mode}</option>)}</select></label>
            {!["offline", "cacheFlush"].includes(effectiveFailureMode) && <label className="setting-field">Magnitude<input type="number" min={0} max={effectiveFailureMode === "loadSpike" ? 100 : 1} step={0.05} value={Math.min(effectiveFailureMode === "loadSpike" ? 100 : 1, failureMagnitude)} disabled={!ready || busy} onChange={(event) => setFailureMagnitude(Math.min(effectiveFailureMode === "loadSpike" ? 100 : 1, Math.max(0, Number(event.target.value) || 0)))} /></label>}
            {effectiveFailureMode !== "cacheFlush" && <label className="setting-field">Duration (ms)<input type="number" min={100} max={120_000} step={100} value={failureDurationMs} disabled={!ready || busy} onChange={(event) => setFailureDurationMs(Math.min(120_000, Math.max(100, Number(event.target.value) || 100)))} /></label>}
            {playground && (dirty || scrub !== null) && <p className="inspector-hint">Start the current model and return to live view before injecting.</p>}
            <button className="primary-button" disabled={!ready || busy || status === "completed" || (playground && (dirty || scrub !== null))} onClick={() => void injectFailure()}><TriangleAlert size={14} />Inject into selected component</button>
            {state.chaosResults.filter((item) => ["scheduled", "active"].includes(item.status)).map((item) => <div className="active-chaos" key={item.injectionId}><span>{item.mode} · {item.nodeId}</span><button disabled={!ready || busy} onClick={() => void cancelFailure(item.injectionId)}>Cancel</button></div>)}
          </div>
        </div>         : selectedEdgeConfig ? <div className="inspector-content"><span className="eyebrow">DIRECTED LINK</span><h3>{selectedEdgeConfig.source} → {selectedEdgeConfig.target}</h3><p className="inspector-hint">Tune latency, relative routing weight, and packet loss. Changes take effect on the next run or step.{graph.nodes.find((node) => node.id === selectedEdgeConfig.source)?.type === "loadBalancer" ? " Load balancers route round-robin across positive-weight links; weight 0 excludes a link." : ""}</p>
          {([
            ["latencyMs", 0, 60_000, 1],
            ["weight", 0, 1_000, 0.1],
            ["packetLoss", 0, 1, 0.01],
          ] as const).map(([key, min, max, step]) => <label className="setting-field" key={key}>{key.replace(/([A-Z])/g, " $1")}<input type="number" min={min} max={max} step={step} disabled={!editable} value={selectedEdgeConfig[key]} onChange={(event) => {
            const value = Number(event.target.value);
            if (!Number.isFinite(value)) return;
            modify(() => state.setGraph({ ...graph, edges: graph.edges.map((edge) => edge.id === selectedEdgeConfig.id ? { ...edge, [key]: Math.min(max, Math.max(min, value)) } : edge) }));
          }} /></label>)}
          <button className="danger-button" disabled={!editable} onClick={() => modify(() => { state.setGraph({ ...graph, edges: graph.edges.filter((edge) => edge.id !== selectedEdge) }); setSelectedEdge(null); })}><Unplug size={14} />Unlink connection</button>
        </div>
          : <div className="inspector-empty"><div><Cpu size={27} /></div><h3>Every detail matters.</h3><p>Select a component to inspect live metrics and fine-tune its configuration.</p><span>TIP / Try increasing the database pool size.</span></div>}
      </aside>
    </section>
    <p className="workspace-notice" role="status"><CircleCheck size={13} />{notice}</p>

    <section className="observability-grid">
      <article className="chart-panel panel"><div className="panel-heading"><h2>Traffic & errors</h2><span className="chart-key"><i />req/s <i className="red" />error %</span></div><div className="chart-area" role="img" aria-label="Throughput and error rate over simulation time"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData}><CartesianGrid stroke="#292c31" vertical={false} /><XAxis dataKey="time" tick={{ fill: "#80838e", fontSize: 10 }} tickFormatter={(value) => `${value}s`} minTickGap={30} /><YAxis tick={{ fill: "#80838e", fontSize: 10 }} width={42} /><YAxis yAxisId="errors" orientation="right" tick={{ fill: "#d47a80", fontSize: 10 }} width={30} domain={[0, "auto"]} /><Tooltip contentStyle={{ background: "#22252a", border: "1px solid #3b3e45", borderRadius: 8 }} labelFormatter={(value) => `${value}s`} /><Line type="monotone" dataKey="traffic" stroke="#f47b35" strokeWidth={2} dot={false} isAnimationActive={false} /><Line yAxisId="errors" type="monotone" dataKey="errors" stroke="#ee7b87" dot={false} isAnimationActive={false} /></LineChart></ResponsiveContainer></div></article>
      <article className="chart-panel panel"><div className="panel-heading"><h2>Response latency</h2><span className="chart-key"><i className="green" />p50 <i />p99</span></div><div className="chart-area" role="img" aria-label="P50 and P99 latency in milliseconds"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData}><CartesianGrid stroke="#292c31" vertical={false} /><XAxis dataKey="time" tick={{ fill: "#80838e", fontSize: 10 }} tickFormatter={(value) => `${value}s`} minTickGap={30} /><YAxis tick={{ fill: "#80838e", fontSize: 10 }} width={42} /><Tooltip contentStyle={{ background: "#22252a", border: "1px solid #3b3e45", borderRadius: 8 }} labelFormatter={(value) => `${value}s`} /><Line type="monotone" dataKey="p50" stroke="#77bdac" dot={false} isAnimationActive={false} /><Line type="monotone" dataKey="p99" stroke="#f47b35" strokeWidth={2} dot={false} isAnimationActive={false} /></LineChart></ResponsiveContainer></div></article>
      <article className="logs-panel panel"><div className="panel-heading"><h2><span className="orange-dot" />Event stream</h2><select aria-label="Filter logs by severity" value={logFilter} onChange={(event) => setLogFilter(event.target.value)}><option value="all">All levels</option>{["debug", "info", "warn", "error"].map((level) => <option key={level} value={level}>{level}</option>)}</select></div><div className="log-stream" role="log" aria-label="Simulation events">{logs.filter((log) => logFilter === "all" || log.level === logFilter).slice(-100).reverse().map((log) => <div className={`log-entry level-${log.level}`} key={log.id}><time>{clock(log.elapsedMs)}</time><span>{log.level.toUpperCase()}</span><p>{log.message}</p></div>)}{logs.filter((log) => logFilter === "all" || log.level === logFilter).length === 0 && <p className="logs-empty">No events yet. Run the simulation to see what your system is telling you.</p>}</div></article>
    </section>
    <footer className="workspace-footer"><span>BREAKPOINT <span> / </span> Learn by breaking things.</span><span>Simulation cost ${Number(snapshot?.estimatedCostPerHour ?? 0).toFixed(3)}/hr · {snapshot?.tick ?? 0} ticks{staleMetrics ? " · previous run" : ""}</span>{scoreIsCurrent && <button onClick={() => setShowScore(true)}>View scorecard <ArrowUpRight size={13} /></button>}</footer>
    {showScore && scoreIsCurrent && <div className="modal-backdrop" onClick={() => setShowScore(false)}><section className="scorecard panel" role="dialog" aria-modal="true" aria-labelledby="score-title" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (event.key === "Escape") setShowScore(false);
      if (event.key === "Tab") {
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const first = buttons[0], last = buttons.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}><button autoFocus className="icon-button modal-close" aria-label="Close scorecard" onClick={() => setShowScore(false)}><X size={20} /></button><span className="eyebrow">{suiteResults ? `CHAOS SUITE · ${suiteResults.score}%` : "SIMULATION COMPLETE"}</span><h2 id="score-title">{(suiteResults ? suiteResults.passed : results.every((result) => result.passed)) ? "Targets met in this simulation." : "You found the weak spot."}</h2><p>{suiteResults ? "A targeted set of simulated checks, not a production-readiness certification. Throughput is not graded in the chaos suite; cost is graded only in its budget case." : "Measured against this scenario's whole-window targets."}</p>{(suiteResults?.cases ?? results).map((result) => {
      const targets = "targets" in result ? result.targets : scenario.targets;
      const duration = "durationMs" in result ? result.durationMs : scenario.durationMs;
      const checks = "evaluatedChecks" in result
        ? Object.entries(result.checks).filter(([name]) => result.evaluatedChecks.includes(name as keyof typeof result.checks))
        : Object.entries(result.checks);
      return <div key={result.scenarioId} className="score-case">
        <h3>{"name" in result ? result.name : result.scenarioId}<span className={result.passed ? "pass" : "fail"}>{result.passed ? "PASS" : "FAIL"}</span></h3>
        {result.observation && <p>Window: {duration / 1000}s · p99: {result.observation.latencyP99Ms.toFixed(1)} ms (limit ≤ {targets.maxP99LatencyMs ?? targets.maxP95LatencyMs} ms) · errors: {(result.observation.errorRate * 100).toFixed(2)}% (limit ≤ {targets.maxErrorRate * 100}%) · completed: {result.observation.completedRequests.toLocaleString()} / {result.observation.generatedRequests.toLocaleString()}</p>}
        {checks.map(([name, passed]) => <div className="score-check" key={name}><span>{name}</span><strong className={passed ? "pass" : "fail"}>{passed ? "PASS" : "NEEDS WORK"}</strong></div>)}
        {"feedback" in result && <ul className="score-feedback">{result.feedback.map((feedback, index) => <li key={index}>{feedback}</li>)}</ul>}
      </div>;
    })}<button className="primary-button" onClick={() => setShowScore(false)}>Back to the architecture <ChevronRight size={16} /></button></section></div>}
  </main>;
}
