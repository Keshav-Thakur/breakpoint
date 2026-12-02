import Link from "next/link";
import { ArrowRight, BookOpen, Compass, FileText } from "lucide-react";
import LearningShell from "../../components/LearningShell";
import { concepts, getConcept, tracks } from "../../lib/learning/content";

export default function ResourcesPage() {
  return <LearningShell active="/resources">
    <div className="learning-intro"><span className="eyebrow">LEARN THE WHY</span><h1>Go a little deeper.</h1><p>Build the mental models behind the canvas. Start with a track, look up a concept, or keep the cheat sheet close at hand.</p></div>
    <div className="learning-grid three">
      <Link href="/resources/concepts" className="learning-card learning-link-card"><BookOpen size={22} /><span className="eyebrow">CONCEPT LIBRARY</span><h2>{concepts.length} focused lessons</h2><p>Definitions, worked examples, and model limitations.</p><span className="learning-text-link">Browse lessons <ArrowRight size={14} /></span></Link>
      <Link href="#tracks" className="learning-card learning-link-card"><Compass size={22} /><span className="eyebrow">STUDY TRACKS</span><h2>Follow a learning path</h2><p>Small sequences that connect the concepts to the lab.</p><span className="learning-text-link">Explore tracks <ArrowRight size={14} /></span></Link>
      <Link href="/resources/cheat-sheet" className="learning-card learning-link-card"><FileText size={22} /><span className="eyebrow">QUICK REFERENCE</span><h2>Keep the essentials handy</h2><p>Estimation formulas, design choices, and interview prompts.</p><span className="learning-text-link">Open cheat sheet <ArrowRight size={14} /></span></Link>
    </div>
    <section id="tracks" className="learning-section">
      <div className="learning-section-title"><div><span className="eyebrow">STUDY AT YOUR OWN PACE</span><h2>Learning tracks</h2><p>Follow available lessons in order, then try the suggested exercise. Not every topic is simulated in the URL shortener lab; there is no completion tracker yet.</p></div></div>
      <div className="track-list">{tracks.map((track) => <article id={track.id} className="track-card" key={track.id}><div><span className="eyebrow">LEARNING TRACK</span><h3>{track.title}</h3><p>{track.description}</p><p className="track-next"><strong>Try it:</strong> {track.next}</p></div><div className="track-lessons"><span>{track.concepts.length} LESSONS</span>{track.concepts.map((id) => {
        const concept = getConcept(id);
        return concept ? <Link key={id} href={`/resources/concepts#${id}`}>{concept.title}<ArrowRight size={13} /></Link> : null;
      })}</div></article>)}</div>
    </section>
    <section className="learning-section" id="study-plans">
      <div className="learning-section-title"><div><span className="eyebrow">PUT IT INTO PRACTICE</span><h2>Study plans</h2><p>Two routes through the lessons and activities available today.</p></div></div>
      <div className="learning-grid">
        <article className="learning-card"><span className="eyebrow">NEW TO SYSTEM DESIGN</span><h3>Incident fundamentals</h3><p>Begin with latency and capacity, run the baseline, investigate the spike, then review caching and database pools.</p><Link className="learning-text-link" href="/roadmap">Follow the learning path <ArrowRight size={14} /></Link></article>
        <article className="learning-card"><span className="eyebrow">PREPARING FOR AN INTERVIEW</span><h3>Practice and reflect</h3><p>Review the estimation guide, sketch the URL shortener under a timer, and test the same architecture in the lab.</p><Link className="learning-text-link" href="/interviews">Explore interview practice <ArrowRight size={14} /></Link></article>
      </div>
    </section>
  </LearningShell>;
}
