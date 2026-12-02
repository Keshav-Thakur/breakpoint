"use client";

import Link from "next/link";
import { useState } from "react";
import LearningShell from "../../LearningShell";
import { kubernetesLabs } from "../../../lib/domain-labs/kubernetes/catalog";
import { getScenario, simulate, type Settings } from "../../../lib/domain-labs/kubernetes/simulation";
import styles from "./KubernetesLab.module.css";

type Scenario = NonNullable<ReturnType<typeof getScenario>>;
type Metadata = (typeof kubernetesLabs)[number];

export default function KubernetesLab({ scenario, metadata }: { scenario: Scenario; metadata: Metadata }) {
  const [settings, setSettings] = useState<Settings>(() => ({ ...scenario.defaults }));
  const result = simulate(scenario.id, settings);

  return <LearningShell active="/problems">
    <div className={styles.lab}>
      <nav aria-label="Kubernetes labs" className={styles.labNav}>
        {kubernetesLabs.map((lab, index) => <Link key={lab.id} href={`/labs/kubernetes/${lab.id}`} aria-current={lab.id === scenario.id ? "page" : undefined}>
          <span>{String(index + 1).padStart(2, "0")}</span> {lab.title}
        </Link>)}
      </nav>
      <header className={styles.header}>
        <p className="eyebrow">KUBERNETES / INTERACTIVE LAB</p>
        <h1>{metadata.title}</h1>
        <p>{scenario.explanation}</p>
      </header>
      <section className={styles.objective} aria-labelledby="objective-title">
        <h2 id="objective-title">Your objective</h2>
        <p>{scenario.objective}</p>
      </section>
      <div className={styles.grid}>
        <section className={styles.panel} aria-labelledby="settings-title">
          <div className={styles.panelHeading}><div><span className="eyebrow">CONFIGURATION</span><h2 id="settings-title">Change the conditions</h2></div></div>
          <p>Choose values to update the simulation immediately.</p>
          <div className={styles.fields}>
            {scenario.fields.map((field) => <div key={field.key} className={styles.field}>
              <label htmlFor={field.key}>{field.label}</label>
              <p id={`${field.key}-help`}>{field.help}</p>
              <select id={field.key} aria-describedby={`${field.key}-help`} value={settings[field.key]} onChange={(event) => {
                const value = Number(event.target.value);
                setSettings((current) => ({ ...current, [field.key]: value }));
              }}>
                {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </div>)}
          </div>
          <button type="button" className={styles.reset} onClick={() => setSettings({ ...scenario.defaults })}>Reset to starting conditions</button>
          <p className={styles.storage}>Settings exist only in this page&apos;s memory. Drafts are not saved, do not persist on reload or navigation, and are not cloud synced.</p>
        </section>
        <section className={styles.panel} aria-labelledby="results-title">
          <div className={styles.panelHeading}><div><span className="eyebrow">SIMULATED TELEMETRY</span><h2 id="results-title">Observe the outcome</h2></div></div>
          <div aria-live="polite" aria-atomic="true">
            <p className={`${styles.verdict} ${result.success ? styles.success : styles.warning}`}><strong>{result.success ? "GOAL MET" : "NOT YET"}</strong> {result.verdict}</p>
            <div className={styles.metrics}>
              {result.metrics.map((metric) => <div key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong></div>)}
            </div>
            <h3>What happened</h3>
            <ul className={styles.details}>{result.details.map((detail, index) => <li key={index}>{detail}</li>)}</ul>
          </div>
        </section>
      </div>
      <section className={styles.model} aria-labelledby="model-title">
        <span className="eyebrow">READ THE MODEL</span>
        <h2 id="model-title">A teaching simulation, not a cluster</h2>
        <p>These deterministic rules are deliberately simplified. They do not run Kubernetes and are not exact predictions of real cluster behavior.</p>
        <ul>{scenario.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}</ul>
      </section>
    </div>
  </LearningShell>;
}
