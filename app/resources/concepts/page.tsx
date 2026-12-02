import LearningShell from "../../../components/LearningShell";
import ConceptLibrary from "../../../components/ConceptLibrary";

export default function ConceptsPage() {
  return <LearningShell active="/resources">
    <div className="learning-intro"><span className="eyebrow">CONCEPT LIBRARY</span><h1>Understand the building blocks.</h1><p>Explore practical concepts, examples, trade-offs, and further reading. Some topics are conceptual exercises; the URL shortener lab models a smaller set of components.</p></div>
    <ConceptLibrary />
  </LearningShell>;
}
