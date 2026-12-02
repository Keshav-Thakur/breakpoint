/** Browser-independent metadata for catalog consumers. */
export const kafkaLabs = [
  {
    id: "partition-skew",
    title: "The hot partition",
    description: "Balance keyed producer traffic across partitions without hiding a hot key.",
    topics: ["Kafka", "Producers", "Partitions", "Key skew"],
  },
  {
    id: "consumer-lag",
    title: "Consumers falling behind",
    description: "Size a consumer group to keep partition lag from growing.",
    topics: ["Kafka", "Consumer groups", "Lag"],
  },
  {
    id: "rebalancing",
    title: "The rebalance interruption",
    description: "Compare whole-group and incremental partition pauses during membership changes.",
    topics: ["Kafka", "Consumer groups", "Rebalancing"],
  },
  {
    id: "acknowledgments",
    title: "An acknowledged write at risk",
    description: "Explore acknowledgment policy, in-sync replicas, and leader failure.",
    topics: ["Kafka", "Replication", "Acknowledgments"],
  },
];
