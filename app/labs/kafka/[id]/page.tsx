import { notFound } from "next/navigation";
import LearningShell from "../../../../components/LearningShell";
import KafkaLab from "../../../../components/domain-labs/kafka/KafkaLab";
import { getKafkaLab, getKafkaMetadata } from "../../../../lib/domain-labs/kafka/simulation";

export default async function KafkaLabPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const lab = getKafkaLab(id);
  const metadata = getKafkaMetadata(id);
  if (!lab || !metadata) notFound();
  return <LearningShell active="/problems"><KafkaLab key={id} lab={lab} metadata={metadata} /></LearningShell>;
}
