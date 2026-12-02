/** Browser-independent metadata for catalog consumers. */
export const kubernetesLabs = [
  {
    id: "pod-placement",
    title: "Fit pods onto nodes",
    description: "Use CPU requests to schedule a workload without leaving replicas pending.",
    topics: ["Scheduling", "CPU requests", "Pods"],
  },
  {
    id: "service-capacity",
    title: "Scale service capacity",
    description: "Balance replica count and readiness against incoming service traffic.",
    topics: ["Services", "Scaling", "Readiness"],
  },
  {
    id: "node-failure",
    title: "Survive a node failure",
    description: "Compare packed and spread pod placement when a node fails.",
    topics: ["Availability", "Placement", "Node failure"],
  },
  {
    id: "rolling-update",
    title: "Unblock a rolling update",
    description: "Explore how readiness and rollout budgets affect deployment progress.",
    topics: ["Deployments", "Rollouts", "Readiness"],
  },
];
