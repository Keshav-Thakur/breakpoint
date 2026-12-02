"use client";

import Link from "next/link";
import { ArrowUpRight, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { problems } from "../lib/learning/problem-catalog";

export default function ProblemCatalog() {
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState("All topics");
  const topics = ["All topics", ...new Set(problems.flatMap((problem) => problem.topics))];
  const filtered = useMemo(() => problems.filter((problem) =>
    (topic === "All topics" || problem.topics.includes(topic)) &&
    [problem.id, problem.name, problem.type, problem.description, ...problem.topics].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  ), [query, topic]);
  return <>
    <div className="learning-callout"><span className="learning-icon">01</span><div><span className="eyebrow">START HERE</span><h2>Start with a production incident.</h2><p>Choose an incident or a focused exercise. Architecture labs have separate drafts; the URL shortener shares its architecture with the mock interview.</p></div><Link href="/lab/01" className="primary-button">Open lab <ArrowUpRight size={15} /></Link></div>
    <div className="learning-toolbar">
      <label className="learning-search"><Search size={16} /><span className="sr-only">Search problems</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name or topic" /></label>
      <label className="sr-only" htmlFor="problem-topic">Filter by topic</label>
      <select id="problem-topic" className="learning-select" value={topic} onChange={(event) => setTopic(event.target.value)}>{topics.map((item) => <option key={item}>{item}</option>)}</select>
    </div>
    <div className="learning-list-heading"><span>{filtered.length} {filtered.length === 1 ? "problem" : "problems"}</span><span>Available locally</span></div>
    {filtered.length ? <div className="learning-problem-list">{filtered.map((problem) => <Link className="learning-problem" href={problem.href} key={problem.id}>
      <span className="problem-number">{problem.id}</span><div><div className="problem-title">{problem.name} <ArrowUpRight size={15} /></div><p>{problem.description}</p><div className="learning-tags">{problem.topics.map((item) => <span key={item}>{item}</span>)}</div></div><div className="problem-meta"><span>{problem.type}</span></div>
    </Link>)}</div> : <div className="learning-empty">No problems match these filters. Try another search or topic.</div>}
    <p className="learning-note">Architecture labs grade their visible scenario targets; the URL shortener also includes a chaos suite. Kafka and Kubernetes labs use separate, simplified domain models.</p>
  </>;
}
