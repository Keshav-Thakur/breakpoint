export type LabId = "pod-placement" | "service-capacity" | "node-failure" | "rolling-update";
export type Settings = Record<string, number>;
type Field = { key: string; label: string; help: string; options: { value: number; label: string }[] };
type Scenario = {
  id: LabId;
  objective: string;
  explanation: string;
  assumptions: string[];
  defaults: Settings;
  fields: Field[];
};
export type Result = { success: boolean; verdict: string; metrics: { label: string; value: string }[]; details: string[] };

const choices = (values: number[], suffix = "") => values.map((value) => ({ value, label: `${value}${suffix}` }));

export const scenarios: Scenario[] = [
  {
    id: "pod-placement",
    objective: "Schedule all 4 replicas while requesting at least 250m CPU per pod.",
    explanation: "The scheduler considers requested CPU, not observed CPU usage. Adjust the request or node size to fit the workload.",
    assumptions: ["Two identical nodes; each has the selected allocatable CPU.", "Pods are placed first-fit in order. Only CPU requests are modeled; memory, limits, and other workloads are ignored."],
    defaults: { request: 600, nodeCpu: 1000 },
    fields: [
      { key: "request", label: "CPU request per pod", help: "Millicores reserved for each pod.", options: choices([100, 250, 500, 600, 750, 1000], "m") },
      { key: "nodeCpu", label: "Allocatable CPU per node", help: "CPU available to this workload on each node.", options: choices([1000, 1500, 2000], "m") },
    ],
  },
  {
    id: "service-capacity",
    objective: "Serve 450 requests per second with ready endpoints, without exceeding their modeled capacity.",
    explanation: "A Service sends traffic to ready endpoints. Increasing desired replicas alone does not help if pods are not ready.",
    assumptions: ["Each ready pod can serve 100 requests per second; traffic is evenly distributed.", "All replicas are already scheduled. There is no autoscaling, latency, or retry model."],
    defaults: { replicas: 3, unready: 0 },
    fields: [
      { key: "replicas", label: "Desired replicas", help: "Total scheduled pods.", options: choices([1, 2, 3, 4, 5, 6, 7, 8]) },
      { key: "unready", label: "Pods failing readiness", help: "At most the number of desired replicas can be unready.", options: choices([0, 1, 2, 3, 4, 5, 6, 7, 8]) },
    ],
  },
  {
    id: "node-failure",
    objective: "Keep capacity for 300 requests per second immediately after node 2 fails.",
    explanation: "Placement determines how many replicas disappear together. Compare packing with spreading before triggering the modeled failure.",
    assumptions: ["Three nodes, each holding at most two pods; node 2 always fails.", "Spread assigns pods round-robin; pack fills nodes in order. No replacement pods or rescheduling are modeled during the snapshot.", "Each surviving pod is ready and serves 100 requests per second."],
    defaults: { replicas: 4, placement: 0 },
    fields: [
      { key: "replicas", label: "Replicas before failure", help: "The cluster fits at most six pods.", options: choices([3, 4, 5, 6]) },
      { key: "placement", label: "Placement strategy", help: "A simplified placement rule, not a Kubernetes configuration.", options: [{ value: 0, label: "Pack nodes" }, { value: 1, label: "Spread across nodes" }] },
    ],
  },
  {
    id: "rolling-update",
    objective: "Complete the update while keeping at least 2 of 3 replicas ready throughout.",
    explanation: "A new pod must pass readiness before it contributes to availability. Rollout budgets determine when old pods can be removed.",
    assumptions: ["Start with 3 ready old pods. All new pods share the selected readiness outcome.", "At each deterministic step, create up to max surge and remove old pods only within max unavailable. No timing, scheduling, termination delay, or real probes are modeled."],
    defaults: { surge: 1, unavailable: 0, ready: 0 },
    fields: [
      { key: "surge", label: "Max surge", help: "Extra pods allowed above the desired 3.", options: choices([0, 1, 2]) },
      { key: "unavailable", label: "Max unavailable", help: "Maximum desired replicas allowed to be unready during rollout.", options: choices([0, 1, 2]) },
      { key: "ready", label: "New version readiness", help: "Whether every new pod passes its readiness check.", options: [{ value: 0, label: "Failing" }, { value: 1, label: "Passing" }] },
    ],
  },
];

export function getScenario(id: string): Scenario | undefined {
  return scenarios.find((scenario) => scenario.id === id);
}

/** Reject out-of-range and missing input instead of modeling an invalid configuration. */
export function simulate(id: LabId, settings: Settings): Result {
  const scenario = getScenario(id);
  if (!scenario || scenario.fields.some((field) => !field.options.some((option) => option.value === settings[field.key]))) {
    throw new Error("Invalid Kubernetes lab settings");
  }
  if (id === "pod-placement") {
    const remaining = [settings.nodeCpu, settings.nodeCpu];
    let scheduled = 0;
    for (let pod = 0; pod < 4; pod++) {
      const node = remaining.findIndex((cpu) => cpu >= settings.request);
      if (node !== -1) { remaining[node] -= settings.request; scheduled++; }
    }
    const pending = 4 - scheduled;
    const success = pending === 0 && settings.request >= 250;
    return {
      success,
      verdict: success ? "All replicas fit with the required CPU request." : "The workload does not meet the placement goal.",
      metrics: [{ label: "Scheduled", value: `${scheduled} / 4` }, { label: "Pending", value: `${pending}` }, { label: "CPU requested", value: `${scheduled * settings.request}m` }],
      details: [`Remaining allocatable CPU: node 1 ${remaining[0]}m; node 2 ${remaining[1]}m.`, settings.request < 250 ? "The per-pod request is below the 250m exercise minimum, even if pods fit." : "The per-pod request meets the 250m exercise minimum."],
    };
  }
  if (id === "service-capacity") {
    const unready = Math.min(settings.replicas, settings.unready);
    const ready = settings.replicas - unready;
    const capacity = ready * 100;
    const success = capacity >= 450;
    return {
      success,
      verdict: success ? "Ready endpoints can handle the modeled demand." : "Ready endpoint capacity is below demand.",
      metrics: [{ label: "Ready endpoints", value: `${ready} / ${settings.replicas}` }, { label: "Capacity", value: `${capacity} req/s` }, { label: "Unserved demand", value: `${Math.max(0, 450 - capacity)} req/s` }],
      details: [`Demand is 450 req/s. ${unready} pod(s) are excluded by readiness.`, ...(settings.unready > settings.replicas ? ["The selected unready count is capped at the replica count."] : [])],
    };
  }
  if (id === "node-failure") {
    const nodes = [0, 0, 0];
    for (let pod = 0; pod < settings.replicas; pod++) {
      const node = settings.placement === 1 ? pod % 3 : Math.floor(pod / 2);
      nodes[node]++;
    }
    const survivors = nodes[0] + nodes[2];
    return {
      success: survivors * 100 >= 300,
      verdict: survivors >= 3 ? "Surviving pods can handle the modeled demand." : "The failed node leaves insufficient capacity.",
      metrics: [{ label: "Pods before failure", value: nodes.join(" / ") }, { label: "Surviving pods", value: `${survivors}` }, { label: "Surviving capacity", value: `${survivors * 100} req/s` }],
      details: [`Before failure, nodes 1 / 2 / 3 host ${nodes.join(" / ")} pods.`, `Node 2 fails, removing ${nodes[1]} pod(s); demand remains 300 req/s.`],
    };
  }
  let old = 3;
  let newPods = 0;
  let minReady = 3;
  const trace: string[] = [];
  for (let step = 1; step <= 10 && (old > 0 || newPods < 3); step++) {
    const beforeOld = old;
    const beforeNew = newPods;
    const created = Math.min(3 - newPods, 3 + settings.surge - old - newPods);
    newPods += created;
    let ready = old + (settings.ready ? newPods : 0);
    const removed = Math.min(old, Math.max(0, ready - (3 - settings.unavailable)));
    old -= removed;
    ready -= removed;
    minReady = Math.min(minReady, ready);
    trace.push(`Step ${step}: created ${created}, removed ${removed}; ${old} old and ${newPods} new pods, ${ready} ready.`);
    if (old === beforeOld && newPods === beforeNew) break;
  }
  const complete = old === 0 && newPods === 3 && settings.ready === 1;
  const success = complete && minReady >= 2;
  return {
    success,
    verdict: success ? "Rollout completed while preserving the availability goal." : complete ? "Rollout completed, but availability dropped below the goal." : "Rollout is stalled before the new version is fully ready.",
    metrics: [{ label: "Old pods remaining", value: `${old}` }, { label: "New ready pods", value: `${settings.ready ? newPods : 0} / 3` }, { label: "Minimum ready", value: `${minReady} / 3` }],
    details: trace,
  };
}

