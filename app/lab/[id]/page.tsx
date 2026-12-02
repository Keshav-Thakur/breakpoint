import { notFound } from "next/navigation";
import LabWorkspace from "../../../components/LabWorkspace";
import { getLab } from "../../../scenarios/catalog";
import { localWorkspaceEnabled } from "../../../lib/workspace/http";

export default async function LabPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const labId = id === "lab-01-url-shortener" ? "01" : id;
  if (!getLab(labId)) notFound();
  return <LabWorkspace key={labId} labId={labId} legacyImportEnabled={localWorkspaceEnabled()} />;
}
