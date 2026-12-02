import { labs } from "../../scenarios/catalog";
import { kafkaLabs } from "../domain-labs/kafka/catalog";
import { kubernetesLabs } from "../domain-labs/kubernetes/catalog";

export const problems = [
  ...labs.map((lab) => ({
    id: lab.id, name: lab.title, description: lab.description, topics: lab.topics,
    type: "Architecture lab", href: `/lab/${lab.id}`,
  })),
  ...kafkaLabs.map((lab, index) => ({
    id: `K${String(index + 1).padStart(2, "0")}`, name: lab.title, description: lab.description,
    topics: [...new Set(["Kafka", ...lab.topics])], type: "Kafka lab", href: `/labs/kafka/${lab.id}`,
  })),
  ...kubernetesLabs.map((lab, index) => ({
    id: `C${String(index + 1).padStart(2, "0")}`, name: lab.title, description: lab.description,
    topics: [...new Set(["Kubernetes", ...lab.topics])], type: "Kubernetes lab", href: `/labs/kubernetes/${lab.id}`,
  })),
];
