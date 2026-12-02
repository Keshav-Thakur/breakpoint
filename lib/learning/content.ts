import { expandedConcepts } from "./expanded-content";

export interface Concept {
  id: string;
  title: string;
  area: string;
  summary: string;
  lesson: string;
  example: string;
  caveat: string;
  source: { label: string; url: string };
}

export const concepts: Concept[] = [
  {
    id: "latency-throughput", title: "Latency, throughput, and percentiles", area: "Foundations",
    summary: "Separate how long a request takes from how much work a system completes.",
    lesson: "Latency measures elapsed time for one operation; throughput is completed operations per unit of time. A p99 of 80 ms means 99% of measured requests finished in at most 80 ms. Averages can hide a slow tail.",
    example: "Compare p50 and p99 during the viral spike. If the tail grows while traffic rises, inspect queues and per-component utilization.",
    caveat: "Percentiles depend on the observation window and workload. Do not average p99 values from different windows to calculate a combined p99.",
    source: { label: "Google SRE: Service level objectives", url: "https://sre.google/sre-book/service-level-objectives/" },
  },
  {
    id: "capacity-queues", title: "Capacity, utilization, and queues", area: "Foundations",
    summary: "Understand why delays grow as demand approaches available capacity.",
    lesson: "When work arrives faster than a component can process it, waiting work accumulates or is rejected. Even before the limit, variation in arrival and service times can increase queueing delay.",
    example: "Run the incident scenario and compare the API and database queue depths with the offered request rate. A larger pool helps only if the database can handle the extra work.",
    caveat: "Little's Law relates averages: average in-flight work = average throughput × average time in the system. It does not predict tail latency by itself.",
    source: { label: "AWS Builders' Library: Avoiding overload", url: "https://aws.amazon.com/builders-library/using-load-shedding-to-avoid-overload/" },
  },
  {
    id: "slo", title: "SLIs, SLOs, and error budgets", area: "Reliability",
    summary: "Turn a user-facing reliability goal into something you can measure.",
    lesson: "An indicator (SLI) is a measured behavior, such as successful requests. An objective (SLO) is a target over a stated window. The error budget is the allowed amount of unreliability within that window.",
    example: "For 100,000 eligible requests and a 99.9% success objective, the budget is 100 unsuccessful requests. Decide explicitly which requests count.",
    caveat: "A latency target and an error target describe different properties. The lab uses illustrative thresholds rather than a real customer agreement.",
    source: { label: "Google SRE: Embracing risk", url: "https://sre.google/sre-book/embracing-risk/" },
  },
  {
    id: "load-balancing", title: "Load balancing and replicas", area: "Scaling",
    summary: "Spread incoming requests across healthy service instances.",
    lesson: "A load balancer chooses a backend for each request. Multiple replicas increase capacity only when work is distributed to them and the downstream dependencies can also handle the additional load.",
    example: "Add a load balancer before the redirect service and increase its replicas. Compare API utilization with database utilization: the bottleneck may simply move.",
    caveat: "In-memory session state, uneven requests, and a shared database can prevent replicas from scaling linearly.",
    source: { label: "Google SRE: Load balancing", url: "https://sre.google/sre-book/load-balancing-frontend/" },
  },
  {
    id: "cache-aside", title: "Cache-aside reads", area: "Caching",
    summary: "Use a cache to avoid repeatedly querying the backing store.",
    lesson: "With cache-aside, an application looks for a value in the cache. On a miss it reads the database and, if successful, stores a copy for later requests. Writes need a separate invalidation or update strategy.",
    example: "Place a cache on the path from the API to the database. Watch the cache-hit ratio rise and database demand fall as popular links are fetched.",
    caveat: "A cache is not free capacity: entries expire or are evicted, and cached values can become stale. TTL is a bound on lifetime, not a complete consistency policy.",
    source: { label: "AWS: Caching best practices", url: "https://aws.amazon.com/caching/best-practices/" },
  },
  {
    id: "hot-keys", title: "Hot keys and cold-cache herds", area: "Caching",
    summary: "Protect a database when many requests miss the same cached key.",
    lesson: "A popular item can attract a burst of simultaneous misses after expiry or restart. Coalescing identical in-flight fetches, often called singleflight, lets callers share one backing-store request.",
    example: "Run the cold-cache scenario with singleflight off, then on. Compare database request rate, queue depth, and errors at restart.",
    caveat: "Coalescing only helps requests for the same key. Capacity, expiry policy, and handling failed fills still matter.",
    source: { label: "AWS Builders' Library: Caching challenges", url: "https://aws.amazon.com/builders-library/caching-challenges-and-strategies/" },
  },
  {
    id: "database-pools", title: "Database connections and read replicas", area: "Storage",
    summary: "Manage concurrent queries without assuming the primary can do unlimited work.",
    lesson: "A connection pool bounds concurrent access. A small pool can create waits; an oversized pool can overload the database. Read replicas can serve eligible reads while writes still go to the primary.",
    example: "Observe the database queue during the spike. Adjust pool size and replicas, then compare latency and cost instead of assuming that more connections are always better.",
    caveat: "Real replicas may lag and return stale data. This educational simulator splits reads and writes but does not model replication lag or consistency guarantees.",
    source: { label: "PostgreSQL: Warm standby and streaming replication", url: "https://www.postgresql.org/docs/current/warm-standby.html" },
  },
  {
    id: "timeouts-retries", title: "Timeouts, retries, and overload", area: "Reliability",
    summary: "Contain a slow dependency without multiplying the incident.",
    lesson: "A timeout limits how long a caller waits. Retrying transient failures can improve success, but additional attempts consume capacity; bounded retries and backoff reduce the risk of a retry storm.",
    example: "When a dependency slows down, compare the cost of waiting with the extra load caused by retrying. In the lab, inspect errors and queue depth when changing timeout and retry settings.",
    caveat: "Retries of operations with side effects need an idempotency strategy. The simulator is not a complete model of duplicate writes.",
    source: { label: "AWS Builders' Library: Timeouts, retries, and backoff", url: "https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/" },
  },
  {
    id: "cost-tradeoffs", title: "Cost and reliability trade-offs", area: "Operations",
    summary: "Evaluate resilience alongside the resources needed to provide it.",
    lesson: "Extra replicas, caches, and reserved capacity can improve resilience but add ongoing cost. Compare changes against a stated workload and objective instead of optimizing one number in isolation.",
    example: "After the design meets its latency and error targets, inspect the chaos-suite budget check and remove capacity only if the other checks still pass.",
    caveat: "The lab's hourly prices and monthly projection are illustrative, not cloud quotes. Real bills include additional dimensions such as storage and data transfer.",
    source: { label: "AWS Well-Architected: Cost optimization", url: "https://docs.aws.amazon.com/wellarchitected/latest/cost-optimization-pillar/welcome.html" },
  },
  ...expandedConcepts,
];

export const tracks = [
  {
    id: "fundamentals", title: "Foundations for incident response",
    description: "Start with the measurements and constraints needed to reason about a failing request path.",
    concepts: ["latency-throughput", "capacity-queues", "slo", "load-balancing"],
    next: "Run the baseline and viral traffic scenarios in the URL shortener lab.",
  },
  {
    id: "caching-storage", title: "Caching and database pressure",
    description: "Follow a read from the application through the cache and into its backing store.",
    concepts: ["cache-aside", "hot-keys", "database-pools"],
    next: "Compare cache hits, database demand, and the cold-cache restart test.",
  },
  {
    id: "reliability", title: "Resilience and trade-offs",
    description: "Explore how failure handling and resource choices change the outcome.",
    concepts: ["timeouts-retries", "slo", "cost-tradeoffs"],
    next: "Inject a dependency failure and explain the reliability and cost trade-off.",
  },
  {
    id: "messaging", title: "Messaging and asynchronous work",
    description: "Understand how queues, streams, and consumers handle bursts and failures.",
    concepts: ["queues-workers", "kafka-streams", "poison-messages", "idempotency", "notifications-fanout"],
    next: "Sketch how you would send a confirmation without duplicating an order.",
  },
  {
    id: "data-systems", title: "Data systems and consistency",
    description: "Explore database access, replication, partitioning, and their failure modes.",
    concepts: ["sql-indexes", "replication-failover", "replica-consistency", "sharding", "nosql-quorums"],
    next: "Explain which reads need fresh data and what happens if a primary fails.",
  },
  {
    id: "application-design", title: "Building an application end to end",
    description: "Connect access control, state, storage, and search to a complete design.",
    concepts: ["system-design", "gateway-auth", "sessions-realtime", "object-storage", "search-geo"],
    next: "Describe the user actions and data flow before choosing components.",
  },
];

export function getConcept(id: string) {
  return concepts.find((concept) => concept.id === id);
}

export function filterConcepts(query: string, area: string) {
  const search = query.trim().toLowerCase();
  return concepts.filter((concept) =>
    (area === "All areas" || concept.area === area) &&
    [concept.title, concept.area, concept.summary, concept.lesson, concept.example, concept.caveat].join(" ").toLowerCase().includes(search),
  );
}
