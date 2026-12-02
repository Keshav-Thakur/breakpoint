import Link from "next/link";
import { Activity, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

const links = [
  { href: "/playground", label: "Playground" },
  { href: "/problems", label: "Problems" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/interviews", label: "Mock interviews" },
  { href: "/resources", label: "Resources" },
];

export default function LearningShell({ active, children }: { active: string; children: ReactNode }) {
  return <main className="learning-shell">
    <header className="learning-header">
      <div className="learning-header-inner">
        <Link href="/" className="brand"><span className="brand-mark"><Activity size={20} /></span>break<span className="brand-light">point</span></Link>
        <nav className="learning-nav" aria-label="Learning navigation">
          {links.map((link) => <Link key={link.href} href={link.href} aria-current={active === link.href ? "page" : undefined}>{link.label}</Link>)}
        </nav>
        <Link href="/lab/01" className="learning-header-cta">Open lab <ArrowUpRight size={14} /></Link>
      </div>
    </header>
    <div className="learning-content">{children}</div>
    <footer className="learning-footer">
      <div><strong>break<span>point</span></strong><p>A local workspace for learning how systems behave under pressure.</p></div>
      <nav aria-label="Footer navigation">{links.map((link) => <Link key={link.href} href={link.href}>{link.label}</Link>)}<Link href="/sign-in">Learner sign-in</Link><Link href="/admin">Admin</Link></nav>
      <small>Built for practice. Simulation results are illustrative.</small>
    </footer>
  </main>;
}
