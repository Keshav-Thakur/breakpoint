"use client";

import Link from "next/link";
import { useState } from "react";
import { kafkaLabs } from "../../../lib/domain-labs/kafka/catalog";
import { simulate, type Lab } from "../../../lib/domain-labs/kafka/simulation";
import styles from "./KafkaLab.module.css";

type Metadata = (typeof kafkaLabs)[number];

export default function KafkaLab({ lab, metadata }: { lab: Lab; metadata: Metadata }) {
  const [settings, setSettings] = useState(() => ({ ...lab.initial }));
  const result = simulate(lab.id, settings);

  return <div className={styles.page}>
    <div className={styles.breadcrumb}><Link href="/problems">Problems</Link><span aria-hidden="true"> / </span><span>Kafka lab</span></div>
    <div className={styles.heading}>
      <div><p className="eyebrow">KAFKA / INTERACTIVE LAB</p><h1>{metadata.title}</h1><p>{metadata.description}</p></div>
      <span className={styles.badge}>DETERMINISTIC MODEL</span>
    </div>
    <section className={styles.brief} aria-labelledby="objective">
      <span className="eyebrow">YOUR CHALLENGE</span><h2 id="objective">{lab.objective}</h2>
      <p>Change the controls to explore the scenario. Results update immediately; there is no real Kafka cluster.</p>
    </section>
    <div className={styles.workspace}>
      <section className={styles.panel} aria-labelledby="controls-title">
        <div className={styles.panelHeader}><div><span className="eyebrow">01 / CONFIGURE</span><h2 id="controls-title">Tune the scenario</h2></div><button type="button" className={styles.reset} onClick={() => setSettings({ ...lab.initial })}>Reset</button></div>
        <p className={styles.muted}>Use the sliders or keyboard arrow keys. Select a different option where offered.</p>
        <div className={styles.controls}>
          {lab.controls.map((control) => {
            const inputId = `${lab.id}-${control.key}`;
            return <div className={styles.control} key={control.key}>
              <div className={styles.controlHeading}><label htmlFor={inputId}>{control.label}</label>{!control.options && <output htmlFor={inputId}>{settings[control.key]}{control.suffix ?? ""}</output>}</div>
              {control.options
                ? <select id={inputId} value={settings[control.key]} aria-describedby={`${inputId}-help`} onChange={(event) => setSettings((current) => ({ ...current, [control.key]: Number(event.target.value) }))}>{control.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
                : <input id={inputId} type="range" min={control.min} max={control.max} step={control.step} value={settings[control.key]} aria-describedby={`${inputId}-help`} aria-valuetext={`${settings[control.key]}${control.suffix ?? ""}`} onChange={(event) => setSettings((current) => ({ ...current, [control.key]: Number(event.target.value) }))} />}
              <p id={`${inputId}-help`}>{control.help}</p>
            </div>;
          })}
        </div>
        <p className={styles.storage}><strong>Settings are not saved.</strong> Refreshing or leaving can discard them. These exercises do not use browser storage or cloud sync.</p>
      </section>
      <section className={styles.panel} aria-labelledby="results-title">
        <div className={styles.panelHeader}><div><span className="eyebrow">02 / OBSERVE</span><h2 id="results-title">Simulated telemetry</h2></div><span className={styles.live}>LIVE MODEL</span></div>
        <div className={result.passed ? styles.success : styles.warning} role="status"><strong>{result.passed ? "TARGET MET" : "TARGET NOT MET"}</strong><span>{result.verdict}</span></div>
        <div className={styles.metrics}>{result.metrics.map((metric) => <div key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.detail}</small></div>)}</div>
        <h3 className={styles.tableTitle}>Breakdown</h3>
        <div className={styles.tableWrap}><table><caption className={styles.srOnly}>Simulated scenario breakdown</caption><tbody>{result.rows.map((row) => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.value}</td></tr>)}</tbody></table></div>
        <p className={styles.insight}>{result.explanation}</p>
      </section>
    </div>
    <section className={styles.assumptions} aria-labelledby="assumptions-title"><span className="eyebrow">MODEL NOTES</span><h2 id="assumptions-title">What this simulation leaves out</h2><p>These are deterministic teaching approximations, not Kafka measurements or predictions. Results depend on the rules below.</p><ul>{lab.assumptions.map((item) => <li key={item}>{item}</li>)}</ul></section>
    <nav className={styles.more} aria-label="Other Kafka labs"><span>EXPLORE ANOTHER LAB</span><div>{kafkaLabs.filter((item) => item.id !== lab.id).map((item) => <Link key={item.id} href={`/labs/kafka/${item.id}`}>{item.title} <span aria-hidden="true">↗</span></Link>)}</div></nav>
  </div>;
}
