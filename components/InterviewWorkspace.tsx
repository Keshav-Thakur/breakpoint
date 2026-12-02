"use client";

import "@xyflow/react/dist/style.css";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Background, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider,
  type Connection, type Edge, type EdgeChange, type Node, type NodeChange, type NodeProps,
} from "@xyflow/react";
import { ArrowLeft, ArrowRight, Clock3, Plus, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GraphConfig, NodeType } from "../@types/simulation";
import { useWorkspace } from "../lib/workspace/useWorkspace";
import type { WorkspaceDocument, WorkspaceInterview } from "../lib/workspace/types";
import { createEdge, createNode, NODE_LABELS } from "../scenarios/lab-01-url-shortener";

const stages = [
  { title: "Requirements", minutes: 8, startsAt: 2700, prompt: "Clarify who creates and opens short links. Estimate traffic and storage; agree on latency, availability, expiry, and abuse constraints." },
  { title: "High-level design", minutes: 15, startsAt: 2220, prompt: "Trace link creation and redirects through the shared architecture. Explain identifiers, ownership of state, and the read/write paths." },
  { title: "Deep dive", minutes: 15, startsAt: 1320, prompt: "Choose a bottleneck. Explain consistency, caching, retries, and recovery, then respond to the practice twist." },
  { title: "Review", minutes: 7, startsAt: 420, prompt: "Summarize your decisions, remaining risks, and alternatives. Identify what you would measure or test next." },
];
const twistPrompt = "Redirect traffic grows 10× while the most popular links expire from cache. What fails first, and how would you limit the impact?";
const kinds = Object.keys(NODE_LABELS) as NodeType[];
const button = "rounded-lg border border-border px-3 py-2 text-xs text-muted hover:border-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40";
const input = "mt-2 w-full rounded-lg border border-border bg-background p-2 text-sm text-foreground outline-none focus:border-accent";
type DesignNode = Node<{ label: string; kind: NodeType }, "design">;

function formatTime(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export function advanceInterviewClock(current: WorkspaceInterview, elapsed: number): WorkspaceInterview {
  if (current.completed || elapsed <= 0) return current;
  const remainingSeconds = Math.max(0, current.remainingSeconds - Math.floor(elapsed));
  const stage = stages.reduce((phase, item, index) => remainingSeconds <= item.startsAt ? index : phase, 0);
  return { ...current, remainingSeconds, stage, completed: remainingSeconds === 0,
    twist: stage >= 2 ? current.twist || twistPrompt : current.twist };
}

export function nextInterviewPhase(current: WorkspaceInterview): WorkspaceInterview {
  if (current.completed) return current;
  if (current.stage === 3) return { ...current, completed: true };
  const stage = current.stage + 1;
  return { ...current, stage, remainingSeconds: stages[stage].startsAt,
    twist: stage >= 2 ? current.twist || twistPrompt : current.twist };
}

function DesignCard({ data }: NodeProps<DesignNode>) {
  return <div className="min-w-[140px] rounded-lg border border-border bg-surface px-4 py-3 text-foreground">
    {data.kind !== "client" && <Handle type="target" position={Position.Left} aria-label={`${data.label} input`} />}
    <span className="block text-[10px] uppercase tracking-wider text-muted">{NODE_LABELS[data.kind]}</span>
    <strong className="block max-w-[220px] truncate text-sm">{data.label}</strong>
    <Handle type="source" position={Position.Right} aria-label={`${data.label} output`} />
  </div>;
}
const nodeTypes = { design: DesignCard };

function InterviewCanvas({ graph, editable, change }: {
  graph: GraphConfig; editable: boolean; change: (modify: (graph: GraphConfig) => GraphConfig) => void;
}) {
  const [selectedNode, selectNode] = useState<string | null>(null);
  const [selectedEdge, selectEdge] = useState<string | null>(null);
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [notice, setNotice] = useState("");
  const node = graph.nodes.find((item) => item.id === selectedNode);
  const edge = graph.edges.find((item) => item.id === selectedEdge);
  const nodes: DesignNode[] = graph.nodes.map((item) => ({
    id: item.id, type: "design", position: item.position, data: { label: item.label, kind: item.type },
    selected: item.id === selectedNode, draggable: editable, connectable: editable,
  }));
  const edges: Edge[] = graph.edges.map((item) => ({
    id: item.id, source: item.source, target: item.target, label: item.label,
    selected: item.id === selectedEdge, markerEnd: { type: MarkerType.ArrowClosed },
    style: { stroke: item.enabled ? "#f47b35" : "#6b7280", strokeDasharray: item.enabled ? undefined : "5 5" },
  }));
  const onNodesChange = (changes: NodeChange<DesignNode>[]) => {
    for (const item of changes) if (item.type === "select") {
      if (item.selected) { selectNode(item.id); selectEdge(null); }
      else selectNode((current) => current === item.id ? null : current);
    }
    if (!editable || !changes.some((item) => item.type === "remove" || item.type === "position" && item.position)) return;
    change((current) => {
      const removed = new Set(changes.filter((item) => item.type === "remove").map((item) => item.id));
      return { ...current, nodes: current.nodes.filter((item) => !removed.has(item.id)).map((item) => {
        const position = changes.find((entry) => entry.type === "position" && entry.id === item.id);
        return position?.type === "position" && position.position ? { ...item, position: position.position } : item;
      }), edges: current.edges.filter((item) => !removed.has(item.source) && !removed.has(item.target)) };
    });
  };
  const onEdgesChange = (changes: EdgeChange[]) => {
    for (const item of changes) if (item.type === "select") {
      if (item.selected) { selectEdge(item.id); selectNode(null); }
      else selectEdge((current) => current === item.id ? null : current);
    }
    if (editable && changes.some((item) => item.type === "remove")) {
      change((current) => ({ ...current, edges: current.edges.filter((item) => !changes.some((entry) => entry.type === "remove" && entry.id === item.id)) }));
    }
  };
  const connect = (connection: Pick<Connection, "source" | "target">) => {
    if (!editable) return;
    change((current) => {
      if (!current.nodes.some((item) => item.id === connection.source)
        || !current.nodes.some((item) => item.id === connection.target && item.type !== "client")
        || connection.source === connection.target
        || current.edges.some((item) => item.source === connection.source && item.target === connection.target)) {
        setNotice("Choose different components and a new connection. Clients cannot receive connections.");
        return current;
      }
      setNotice("Connection added to the shared architecture.");
      return { ...current, edges: [...current.edges, createEdge(crypto.randomUUID(), connection.source, connection.target)] };
    });
  };
  const removeSelected = () => {
    if (!editable) return;
    change((current) => ({
      ...current, nodes: current.nodes.filter((item) => item.id !== selectedNode),
      edges: current.edges.filter((item) => item.id !== selectedEdge && item.source !== selectedNode && item.target !== selectedNode),
    }));
    selectNode(null); selectEdge(null);
  };
  return <section className="overflow-hidden rounded-xl border border-border bg-surface" aria-label="Shared architecture editor">
    <div className="border-b border-border p-4">
      <h2 className="text-sm font-semibold">Shared architecture</h2>
      <p className="mt-1 text-xs leading-5 text-muted">The same components, settings, and connections as the URL shortener lab — not a separate sketch. Changes here affect your next simulation.</p>
    </div>
    <fieldset disabled={!editable} className="flex flex-wrap gap-2 border-b border-border p-3">
      <legend className="sr-only">Add a component</legend>
      {kinds.map((kind) => <button key={kind} className={button} onClick={() => {
        const id = `${kind}-${crypto.randomUUID()}`;
        change((current) => ({ ...current, nodes: [...current.nodes, createNode(kind, id, { x: 100 + current.nodes.length % 3 * 210, y: 120 + Math.floor(current.nodes.length / 3) * 120 })] }));
        selectNode(id); selectEdge(null);
      }}><Plus size={12} className="mr-1 inline" />{NODE_LABELS[kind]}</button>)}
    </fieldset>
    <div className="h-[390px] bg-[#111318]">
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
        onConnect={connect} nodesDraggable={editable} nodesConnectable={editable} edgesReconnectable={false}
        deleteKeyCode={editable ? ["Backspace", "Delete"] : null} fitView minZoom={0.15} maxZoom={2}
        aria-label="Architecture canvas. Tab to select components; arrow keys move them; Delete removes selection.">
        <Background color="#303136" gap={20} /><Controls showInteractive={false} />
      </ReactFlow>
    </div>
    <fieldset disabled={!editable} className="space-y-3 border-t border-border p-4">
      <legend className="sr-only">Architecture properties and keyboard connection controls</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-muted">Select component
          <select className={input} value={node?.id ?? ""} onChange={(event) => { selectNode(event.target.value || null); selectEdge(null); }}>
            <option value="">Choose a component</option>{graph.nodes.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label className="text-xs text-muted">Select connection
          <select className={input} value={edge?.id ?? ""} onChange={(event) => { selectEdge(event.target.value || null); selectNode(null); }}>
            <option value="">Choose a connection</option>{graph.edges.map((item) => <option key={item.id} value={item.id}>{graph.nodes.find((n) => n.id === item.source)?.label} → {graph.nodes.find((n) => n.id === item.target)?.label}</option>)}
          </select>
        </label>
      </div>
      {node && <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-muted">Component label<input className={input} maxLength={120} value={node.label} onChange={(event) => {
          const label = event.target.value;
          change((current) => ({ ...current, nodes: current.nodes.map((item) => item.id === node.id ? { ...item, label } : item) }));
        }} /></label>
        <label className="text-xs text-muted">Component type · settings retained<select className={input} value={node.type} onChange={(event) => {
          const type = event.target.value as NodeType;
          change((current) => ({ ...current, nodes: current.nodes.map((item) => item.id === node.id ? { ...item, type } : item),
            edges: type === "client" ? current.edges.filter((item) => item.target !== node.id) : current.edges }));
        }}>{kinds.map((kind) => <option key={kind} value={kind}>{NODE_LABELS[kind]}</option>)}</select></label>
        <p className="text-[11px] text-muted sm:col-span-2">Tune capacity and other simulation settings in the lab. Changing to Client removes incoming connections.</p>
      </div>}
      {edge && <label className="block text-xs text-muted">Connection label<input className={input} maxLength={120} value={edge.label ?? ""} onChange={(event) => {
        const label = event.target.value;
        change((current) => ({ ...current, edges: current.edges.map((item) => item.id === edge.id ? { ...item, label } : item) }));
      }} /></label>}
      {(node || edge) && <button className={button} onClick={removeSelected}><Trash2 size={12} className="mr-1 inline" />Remove selected {node ? "component and its connections" : "connection"}</button>}
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="text-xs text-muted">Connect from<select className={input} value={source} onChange={(event) => setSource(event.target.value)}>
          <option value="">Source component</option>{graph.nodes.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        <label className="text-xs text-muted">Connect to<select className={input} value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">Target component</option>{graph.nodes.filter((item) => item.type !== "client").map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        <button className={button} disabled={!source || !target} onClick={() => connect({ source, target })}>Connect</button>
      </div>
      <p role="status" className="text-xs text-muted">{notice || "Drag to arrange. Connect handles, or use the selectors above. Tab and arrow keys also work on the canvas."}</p>
    </fieldset>
  </section>;
}

function InterviewBody({ slug }: { slug: string }) {
  const { document, status, error, update, reload } = useWorkspace();
  const latest = useRef<WorkspaceDocument | null>(document);
  latest.current = document;
  const [running, setRunning] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [reloadOpen, setReloadOpen] = useState(false);
  const reloadTrigger = useRef<HTMLButtonElement>(null);
  const timerToggle = useRef<HTMLButtonElement>(null);
  const editable = !!document && status !== "loading" && status !== "error" && status !== "conflict";
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const commitInterview = useCallback((patch: Partial<WorkspaceInterview>) => {
    const current = latest.current;
    if (!current || !editableRef.current) return;
    const interview = { ...current.interview, ...patch };
    latest.current = { ...current, interview };
    update({ interview });
  }, [update]);
  const changeGraph = useCallback((modify: (graph: GraphConfig) => GraphConfig) => {
    const current = latest.current;
    if (!current || !editableRef.current) return;
    const graph = modify(current.graph);
    if (graph === current.graph) return;
    latest.current = { ...current, graph };
    update({ graph });
  }, [update]);

  useEffect(() => {
    if (!editable) setRunning(false);
  }, [editable]);
  useEffect(() => {
    if (!running || !editable) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const current = latest.current?.interview;
      if (!current || current.completed || !editableRef.current) return;
      const now = performance.now();
      const elapsed = Math.floor((now - last) / 1000);
      if (!elapsed) return;
      last += elapsed * 1000;
      const next = advanceInterviewClock(current, elapsed);
      commitInterview(next);
      if (next.completed) setRunning(false);
    }, 250);
    return () => window.clearInterval(timer);
  }, [running, editable, commitInterview]);

  const session = document?.interview;
  const stage = session?.stage ?? 0;
  const advance = () => {
    const current = latest.current?.interview;
    if (!current || !editable || current.completed) return;
    const next = nextInterviewPhase(current);
    if (next.completed) setRunning(false);
    commitInterview(next);
  };
  return <main className="min-h-screen bg-background">
    <header className="sticky top-0 z-30 flex flex-wrap items-center gap-3 border-b border-border bg-surface/95 px-5 py-3 backdrop-blur">
      <Link href="/" className="flex items-center gap-2 text-sm text-muted hover:text-foreground"><ArrowLeft size={16} />Breakpoint</Link>
      <span className="hidden h-5 border-l border-border sm:block" />
      <p className="text-sm font-semibold">Interview <span className="text-muted">/ URL shortener</span></p>
      <div className="ml-auto flex items-center gap-2 rounded-lg border border-border px-3 py-2 font-mono text-sm" role="timer" aria-label={`${formatTime(session?.remainingSeconds ?? 2700)} remaining in session`}>
        <Clock3 size={15} />{formatTime(session?.remainingSeconds ?? 2700)}
      </div>
      <button ref={timerToggle} className={button} disabled={!editable || session?.completed} onClick={() => setRunning((value) => !value)}>{running ? "Pause timer" : "Start / resume timer"}</button>
    </header>
    <div className="mx-auto max-w-[1500px] px-4 pt-4 lg:px-6">
      <div className="rounded-xl border border-border bg-surface px-4 py-3 text-xs leading-5 text-muted">
        <p>Trial workspace in this browser · architecture shared with the URL shortener lab. Browser data can be cleared or evicted; cloud sync is not available yet.</p>
        <p role="status" aria-live="polite">{status === "loading" ? "Loading saved workspace. Editing is disabled." : status === "saved" ? "Saved in this browser." : status === "saving" ? "Saving in this browser…" : status === "conflict" ? "Another tab changed this workspace. Your unsaved draft is preserved; resolve before continuing." : "Saving is unavailable. Your draft may not survive closing this page."}</p>
        <p>Timer starts paused after every visit. Time away from this page is not tracked. While running, elapsed time includes background tabs.</p>
        {(status === "error" || status === "conflict") && <div role="alert" className="mt-2 text-amber-300"><p>{error || "Could not load or save this workspace."}</p>
          {status === "error" && document && <button className={`${button} mr-2 mt-2`} onClick={() => {
            const current = latest.current;
            if (current) update({ graph: current.graph, scenario: current.scenario, interview: current.interview });
          }}>Retry saving draft</button>}
          <button ref={reloadTrigger} className={`${button} mt-2`} onClick={() => { setRunning(false); setReloadOpen(true); }}>Reload saved workspace…</button>
        </div>}
      </div>
    </div>
    {document && session && <div className="mx-auto grid max-w-[1500px] gap-5 p-4 lg:grid-cols-[200px_minmax(0,1fr)_280px] lg:p-6">
      <aside className="self-start rounded-xl border border-border bg-surface p-3">
        <p className="px-2 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">45-minute practice</p>
        <ol className="space-y-1">{stages.map((item, index) => <li key={item.title} aria-current={index === stage ? "step" : undefined} className={`flex items-center gap-3 rounded-lg px-3 py-3 ${index === stage ? "bg-accent/10 text-foreground" : "text-muted"}`}>
          <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs ${index === stage ? "bg-accent text-black" : "bg-white/[0.06]"}`}>{index + 1}</span>
          <span><span className="block text-xs font-medium">{item.title}</span><span className="text-[10px] text-muted">{item.minutes} min</span></span>
        </li>)}</ol>
        <p className="mt-3 px-2 text-xs leading-5 text-muted">Phases advance when their time expires. Next phase skips unused time; only reset starts over.</p>
        <Link href="/lab/lab-01-url-shortener" className={`${button} mt-5 flex items-center gap-2`}>Test this architecture <ArrowRight size={13} /></Link>
      </aside>
      <section className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-start gap-3 rounded-xl border border-border bg-surface p-5">
          <Sparkles size={20} className="mt-1 text-accent" />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-accent">{session.completed ? "Practice complete" : `Phase ${stage + 1} · ${running ? "Timer running" : "Timer paused"}`}</p>
            <h1 className="mt-1 text-xl font-semibold">{stages[stage].title}</h1>
            <p className="mt-1 text-sm leading-6 text-muted">{stages[stage].prompt}</p>
            {!session.completed && <p className="mt-2 font-mono text-xs text-muted">{formatTime(Math.max(0, session.remainingSeconds - (stages[stage + 1]?.startsAt ?? 0)))} left in this phase</p>}
          </div>
          <button onClick={advance} disabled={!editable || session.completed} className={button}>{stage === 3 ? "Finish practice" : "Next phase"}<ArrowRight size={13} className="ml-1 inline" /></button>
        </div>
        {session.twist && <section className="rounded-xl border border-amber-400/30 bg-amber-400/[0.06] p-4">
          <h2 className="text-xs font-semibold text-amber-300">Practice twist · fixed prompt, not a simulated incident</h2>
          <p className="mt-2 text-sm">{session.twist}</p>
        </section>}
        <InterviewCanvas graph={document.graph} editable={editable} change={changeGraph} />
        <fieldset disabled={!editable} className="grid gap-3 md:grid-cols-2">
          <legend className="sr-only">Saved interview notes</legend>
          <label className="rounded-xl border border-border bg-surface p-4"><span className="text-xs font-semibold">Requirements & estimates</span><textarea value={session.requirements} onChange={(event) => commitInterview({ requirements: event.target.value })} rows={5} placeholder="Users, traffic, storage, SLOs, constraints…" className={input} /></label>
          <label className="rounded-xl border border-border bg-surface p-4"><span className="text-xs font-semibold">Deep-dive notes</span><textarea value={session.notes} onChange={(event) => commitInterview({ notes: event.target.value })} rows={5} placeholder="Bottleneck, failure mode, recovery, and next experiment…" className={input} /></label>
        </fieldset>
      </section>
      <aside className="space-y-4">
        <section className="rounded-xl border border-border bg-surface p-4">
          <h2 className="text-sm font-semibold">Self-reflection, not an evaluation</h2>
          <p className="mt-2 text-xs leading-5 text-muted">No interviewer or AI is assessing this session. Text length and component count do not measure design quality. There is no hiring verdict.</p>
          <ul className="mt-4 space-y-3 text-xs leading-5 text-muted">
            <li><strong className="text-foreground">Scope:</strong> Which assumptions did I verify? Are my scale estimates defensible?</li>
            <li><strong className="text-foreground">Design:</strong> Can I trace a request and explain data ownership?</li>
            <li><strong className="text-foreground">Resilience:</strong> What fails first? How would I detect and recover from it?</li>
            <li><strong className="text-foreground">Trade-offs:</strong> Which alternative did I reject, and why? What would change my decision?</li>
          </ul>
        </section>
        <label className="block rounded-xl border border-border bg-surface p-4"><span className="text-xs font-semibold">Trade-offs & reflection</span><span className="mt-1 block text-[11px] text-muted">Record evidence, gaps, and one next step.</span><textarea disabled={!editable} value={session.tradeoffs} onChange={(event) => commitInterview({ tradeoffs: event.target.value })} rows={7} placeholder="I chose… because… Next I would test…" className={input} /></label>
        {session.completed && <p role="status" className="rounded-lg border border-accent/40 p-3 text-xs leading-5">Practice complete. Your architecture and notes remain editable. Review your reasoning above or test the design in the lab.</p>}
        <Dialog.Root open={resetOpen} onOpenChange={setResetOpen}>
          <Dialog.Trigger asChild><button disabled={!editable} className={`${button} flex w-full items-center justify-center gap-2`} onClick={() => setRunning(false)}><RotateCcw size={13} />Reset interview…</button></Dialog.Trigger>
          <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-40 bg-black/70" /><Dialog.Content onCloseAutoFocus={(event) => {
            event.preventDefault();
            (reloadTrigger.current ?? timerToggle.current)?.focus();
          }} className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-surface p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-semibold">Reset interview only?</Dialog.Title>
            <Dialog.Description className="mt-3 text-sm leading-6 text-muted">This clears all interview notes, the twist, phase progress, and timer. Your shared architecture and lab scenario are kept. This cannot be undone.</Dialog.Description>
            <div className="mt-5 flex justify-end gap-3"><Dialog.Close asChild><button className={button}>Keep interview</button></Dialog.Close><button disabled={!editable} className={button} onClick={() => {
              setRunning(false);
              commitInterview({ slug, stage: 0, remainingSeconds: 2700, requirements: "", notes: "", tradeoffs: "", twist: "", completed: false });
              setResetOpen(false);
            }}>Clear interview</button></div>
            <Dialog.Close asChild><button className="absolute right-4 top-4 text-muted" aria-label="Close reset confirmation"><X size={16} /></button></Dialog.Close>
          </Dialog.Content></Dialog.Portal>
        </Dialog.Root>
      </aside>
    </div>}
    <Dialog.Root open={reloadOpen} onOpenChange={setReloadOpen}>
      <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-40 bg-black/70" /><Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-surface p-6 shadow-2xl">
        <Dialog.Title className="text-lg font-semibold">Reload saved workspace?</Dialog.Title>
        <Dialog.Description className="mt-3 text-sm leading-6 text-muted">Unsaved architecture and interview changes in this tab will be discarded. The timer will stay paused.</Dialog.Description>
        <div className="mt-5 flex justify-end gap-3"><Dialog.Close asChild><button className={button}>Keep draft</button></Dialog.Close><button className={button} onClick={() => { setRunning(false); reload(); setReloadOpen(false); }}>Discard draft and reload</button></div>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  </main>;
}

export default function InterviewWorkspace({ slug }: { slug: string }) {
  return <ReactFlowProvider><InterviewBody slug={slug} /></ReactFlowProvider>;
}
