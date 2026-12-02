"use client";

import Link from "next/link";
import { ArrowUpRight, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { concepts, filterConcepts } from "../lib/learning/content";

export default function ConceptLibrary() {
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("All areas");
  const areas = ["All areas", ...new Set(concepts.map((concept) => concept.area))];
  const results = useMemo(() => filterConcepts(query, area), [query, area]);
  const hasFilters = Boolean(query) || area !== "All areas";
  function clearFilters() {
    setQuery("");
    setArea("All areas");
  }
  return <>
    <div className="concept-browse">
      <div><span className="eyebrow">BROWSE BY AREA</span><p>Choose an area or search all lessons.</p></div>
      <div className="concept-area-list" aria-label="Filter lessons by area">
        {areas.map((item) => <button type="button" key={item} aria-pressed={area === item} onClick={() => setArea(item)}>
          {item} <span>{item === "All areas" ? concepts.length : concepts.filter((concept) => concept.area === item).length}</span>
        </button>)}
      </div>
    </div>
    <div className="learning-toolbar">
      <label className="learning-search"><Search size={16} /><span className="sr-only">Search concepts</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search concepts, examples, and topics" /></label>
      {hasFilters && <button className="learning-clear" type="button" onClick={clearFilters}>Clear filters</button>}
    </div>
    <div className="learning-list-heading"><span role="status" aria-live="polite">{results.length} {results.length === 1 ? "lesson" : "lessons"}{area !== "All areas" ? ` in ${area}` : ""}</span><Link href="/resources">Back to resources</Link></div>
    <div className="concept-list">{results.map((concept) => <article className="concept-card" id={concept.id} key={concept.id}>
      <div className="concept-heading"><div><span className="eyebrow">{concept.area.toUpperCase()}</span><h2><a href={`#${concept.id}`}>{concept.title}</a></h2><p>{concept.summary}</p></div><span className="concept-number">FIELD NOTE</span></div>
      <p>{concept.lesson}</p><div className="concept-example"><span>WORKED EXAMPLE</span><p>{concept.example}</p></div><p className="concept-caveat"><strong>Keep in mind:</strong> {concept.caveat}</p>
      <a href={concept.source.url} target="_blank" rel="noopener noreferrer" className="learning-text-link">Further reading: {concept.source.label} <ArrowUpRight size={13} /></a>
    </article>)}</div>
    {!results.length && <div className="learning-empty">No lessons match these filters. Try a different search or <button type="button" className="learning-clear-inline" onClick={clearFilters}>clear filters</button>.</div>}
  </>;
}
