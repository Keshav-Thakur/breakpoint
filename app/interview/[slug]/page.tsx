import InterviewWorkspace from "../../../components/InterviewWorkspace";
import { notFound } from "next/navigation";

export default async function InterviewPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (slug !== "url-shortener") notFound();
  return <InterviewWorkspace slug={slug} />;
}
