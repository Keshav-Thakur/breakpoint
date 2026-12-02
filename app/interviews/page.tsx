import Link from "next/link";
import { ArrowRight, Clock3, MessageSquareText } from "lucide-react";
import LearningShell from "../../components/LearningShell";

export default function InterviewsPage() {
  return <LearningShell active="/interviews">
    <div className="learning-intro"><span className="eyebrow">INTERVIEW PRACTICE</span><h1>Practice the conversation.</h1><p>Structure your thinking, explain trade-offs, and explore the same architecture you use in the lab.</p></div>
    <article className="learning-feature-card"><div className="learning-feature-icon"><MessageSquareText size={25} /></div><div><span className="eyebrow">AVAILABLE SESSION</span><h2>Design a URL shortener</h2><p>Scope the requirements, sketch a redirect path, investigate a traffic twist, and reflect on your choices. Your notes and architecture are saved to this machine.</p><div className="learning-tags"><span><Clock3 size={12} /> 45 minutes</span><span>Self-guided</span><span>Shared lab architecture</span></div><Link href="/interview/url-shortener" className="primary-button">Start practice <ArrowRight size={15} /></Link></div></article>
    <div className="learning-notice"><strong>Practice, not a hiring verdict.</strong> The session provides prompts and self-reflection, not an automated evaluation. The timer reopens paused; time away is not tracked.</div>
    <div className="learning-section-title"><div><span className="eyebrow">PREPARE</span><h2>Go in with a plan</h2></div><Link href="/resources/cheat-sheet" className="learning-text-link">Open cheat sheet <ArrowRight size={14} /></Link></div>
    <div className="learning-grid three">{[{ n: "01", title: "Agree on scope", body: "Clarify the main user actions, scale, and reliability expectations." }, { n: "02", title: "Trace a request", body: "Explain how data flows through each component before discussing alternatives." }, { n: "03", title: "Drive a deep dive", body: "Choose a bottleneck or failure and explain your mitigation and trade-offs." }].map((item) => <article className="learning-card" key={item.n}><span className="learning-card-index">{item.n}</span><h3>{item.title}</h3><p>{item.body}</p></article>)}</div>
  </LearningShell>;
}
