import LearningShell from "../../components/LearningShell";
import ProblemCatalog from "../../components/ProblemCatalog";

export default function ProblemsPage() {
  return <LearningShell active="/problems">
    <div className="learning-intro"><span className="eyebrow">PRACTICE LIBRARY</span><h1>Problems</h1><p>Work through a production incident, then test your design against simulated failures.</p></div>
    <ProblemCatalog />
  </LearningShell>;
}
