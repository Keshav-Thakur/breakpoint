import { notFound } from "next/navigation";
import KubernetesLab from "../../../../components/domain-labs/kubernetes/KubernetesLab";
import { kubernetesLabs } from "../../../../lib/domain-labs/kubernetes/catalog";
import { getScenario } from "../../../../lib/domain-labs/kubernetes/simulation";

export default async function KubernetesLabPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const scenario = getScenario(id);
  const metadata = kubernetesLabs.find((lab) => lab.id === id);
  if (!scenario || !metadata) notFound();
  return <KubernetesLab key={id} scenario={scenario} metadata={metadata} />;
}
