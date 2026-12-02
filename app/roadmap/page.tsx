import Link from "next/link";
import { ArrowRight, BookOpen, FlaskConical, MessageSquareText } from "lucide-react";
import LearningShell from "../../components/LearningShell";

const steps = [
  { title: "Learn the signals", description: "Build a vocabulary for throughput, latency, queues, and reliability objectives.", href: "/resources/concepts", action: "Explore concepts", icon: BookOpen },
  { title: "Investigate the outage", description: "Run the URL shortener under baseline and viral traffic. Identify the first bottleneck before editing.", href: "/lab/01", action: "Open the lab", icon: FlaskConical },
  { title: "Improve and test", description: "Use load balancing, caching, and database tuning; submit the design to the chaos suite.", href: "/resources#tracks", action: "Browse learning tracks", icon: BookOpen },
  { title: "Explain the trade-offs", description: "Practice scoping, estimation, and communicating your design in a timed interview.", href: "/interviews", action: "Open interview practice", icon: MessageSquareText },
];

export default function RoadmapPage() {
  return <LearningShell active="/roadmap">
    <div className="learning-intro"><span className="eyebrow">YOUR LEARNING PATH</span><h1>Start with the fundamentals.</h1><p>A practical route from reading the signals to explaining the design decisions. Move at your own pace.</p></div>
    <div className="roadmap-list">{steps.map(({ title, description, href, action, icon: Icon }, index) => <article className="roadmap-step" key={title}>
      <div className="roadmap-index">{String(index + 1).padStart(2, "0")}</div><div className="roadmap-body"><span className="learning-icon"><Icon size={20} /></span><div><h2>{title}</h2><p>{description}</p><Link className="learning-text-link" href={href}>{action} <ArrowRight size={14} /></Link></div></div>
    </article>)}</div>
    <p className="learning-note">This is a suggested sequence, not a completion tracker. Your shared architecture and interview notes are saved locally.</p>
  </LearningShell>;
}
