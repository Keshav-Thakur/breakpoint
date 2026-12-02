import Link from "next/link";
import { ArrowRight } from "lucide-react";
import LearningShell from "../../../components/LearningShell";

const framework = [
  ["Scope", "Clarify the core user actions, scale, and what is out of scope."],
  ["Model", "Name the important entities, APIs, and read/write paths."],
  ["Design", "Trace a request end to end through the simplest viable components."],
  ["Investigate", "Choose bottlenecks and failure modes; explain alternatives and trade-offs."],
  ["Review", "Summarize reliability, costs, and the next measurements you would make."],
];
const formulas = [
  ["Average requests / second", "requests per day ÷ 86,400"],
  ["Peak requests / second", "average rate × an explicit peak factor"],
  ["Stored bytes", "items per day × bytes per item × retention days × copies"],
  ["Bandwidth", "requests / second × bytes per request"],
  ["Average in-flight work", "throughput × average time in system (Little's Law)"],
];
const availability = [
  ["99%", "about 3.65 days"],
  ["99.9%", "about 8.76 hours"],
  ["99.99%", "about 52.6 minutes"],
];
const choices = [
  ["One API instance is saturated", "Distribute traffic to stateless replicas", "A shared database may become the next bottleneck."],
  ["Repeated reads overload storage", "Cache popular values", "Plan expiry, invalidation, and cold-cache behavior."],
  ["A slow dependency stalls callers", "Bound timeouts and use controlled retries", "Retries can amplify load; writes may need idempotency."],
  ["Read traffic overwhelms a primary", "Consider read replicas", "Replica lag can make reads stale."],
  ["Bursty asynchronous work", "Buffer with a queue and workers", "Monitor lag and account for duplicate or failed deliveries."],
];

export default function CheatSheetPage() {
  return <LearningShell active="/resources">
    <div className="learning-intro"><span className="eyebrow">QUICK REFERENCE</span><h1>Keep the essentials close.</h1><p>A compact guide to estimating, discussing, and testing system designs. These are starting points, not substitutes for measurement.</p></div>
    <nav className="cheat-jump" aria-label="Cheat sheet sections"><a href="#framework">Interview flow</a><a href="#estimation">Estimation</a><a href="#availability">Availability</a><a href="#choices">Building blocks</a><a href="#simulation">Simulator assumptions</a></nav>
    <section className="learning-section" id="framework"><div className="learning-section-title"><div><span className="eyebrow">STRUCTURE YOUR THINKING</span><h2>A practical interview flow</h2></div></div><div className="cheat-table-wrap"><table className="cheat-table"><thead><tr><th>Step</th><th>What to cover</th></tr></thead><tbody>{framework.map(([name, text]) => <tr key={name}><th scope="row">{name}</th><td>{text}</td></tr>)}</tbody></table></div></section>
    <section className="learning-section" id="estimation"><div className="learning-section-title"><div><span className="eyebrow">BACK-OF-THE-ENVELOPE</span><h2>Estimation formulas</h2><p>State assumptions and use consistent units. Calculate only what can affect a decision.</p></div></div><div className="cheat-table-wrap"><table className="cheat-table"><thead><tr><th>Quantity</th><th>Formula</th></tr></thead><tbody>{formulas.map(([name, formula]) => <tr key={name}><th scope="row">{name}</th><td><code>{formula}</code></td></tr>)}</tbody></table></div><p className="learning-note">Example: 1 million requests per day ÷ 86,400 ≈ 11.6 requests per second on average. A burst can be much higher.</p></section>
    <section className="learning-section" id="availability"><div className="learning-section-title"><div><span className="eyebrow">RELIABILITY TARGETS</span><h2>Availability and downtime</h2><p>Illustrative maximum downtime over a 365-day year, assuming a time-based availability objective.</p></div></div><div className="cheat-table-wrap"><table className="cheat-table"><thead><tr><th>Availability target</th><th>Allowed downtime / year</th></tr></thead><tbody>{availability.map(([target, downtime]) => <tr key={target}><th scope="row">{target}</th><td>{downtime}</td></tr>)}</tbody></table></div><p className="learning-note">A request-based SLO uses eligible requests rather than elapsed time; define the measurement and window before calculating a budget.</p></section>
    <section className="learning-section" id="choices"><div className="learning-section-title"><div><span className="eyebrow">DIAGNOSE BEFORE ADDING BOXES</span><h2>Choosing a building block</h2></div></div><div className="cheat-table-wrap"><table className="cheat-table"><thead><tr><th>Symptom</th><th>Consider</th><th>Watch for</th></tr></thead><tbody>{choices.map(([symptom, choice, caveat]) => <tr key={symptom}><th scope="row">{symptom}</th><td>{choice}</td><td>{caveat}</td></tr>)}</tbody></table></div></section>
    <section className="learning-section" id="simulation"><div className="learning-notice"><strong>The lab is a model, not a cloud benchmark.</strong> Component capacity, latency, and costs are configurable and illustrative. The simulator does not model every production concern, including replication lag. Use real workload measurements and current provider pricing for real designs.</div><Link className="learning-text-link" href="/resources/concepts">Read concept lessons and sources <ArrowRight size={14} /></Link></section>
  </LearningShell>;
}
