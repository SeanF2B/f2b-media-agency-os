"use client";
// Contracts → Live document. The contract exactly as the client will see it, editable in place:
// click any heading, paragraph or bullet to change the wording, add paragraphs, bullet lists or whole
// new sections anywhere, remove a section, or reset an edited one back to F2B's standard wording.
// Edits are stored on the contract (data.edits + per-service scope) and flow into the signing page,
// the PDF and the signed fingerprint, because they all render from the same clauses().
import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { bodyToBlocks, clauses, CONTRACT_CSS, money, serviceScope, totals, type Clause, type ContractData, type ContractEdits, type CustomSection } from "@/lib/contracts/core";

type Props = { data: ContractData; onChange: (next: ContractData) => void; reference?: string };

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const newId = () => Math.random().toString(36).slice(2, 10);
const clean = (text: string) => text.replace(/ /g, " ").replace(/[ \t]+\n/g, "\n").trim();
const longDate = (iso: string) => iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";

/** Uncontrolled contentEditable that only commits on blur, so typing never fights React. */
function Editable({ value, onCommit, as = "p", className = "", placeholder = "", singleLine = false, label }: { value: string; onCommit: (text: string) => void; as?: "p" | "h2" | "h4" | "span"; className?: string; placeholder?: string; singleLine?: boolean; label: string }) {
  const ref = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { const el = ref.current; if (el && document.activeElement !== el && el.innerText !== value) el.innerText = value; }, [value]);
  const Tag = as as "p";
  return <Tag ref={(el: HTMLElement | null) => { ref.current = el; }} className={`cl-ed ${className}`} contentEditable suppressContentEditableWarning role="textbox" aria-label={label} aria-multiline={!singleLine} data-placeholder={placeholder} data-no-ai spellCheck
    onKeyDown={(e: KeyboardEvent<HTMLElement>) => { if (e.key === "Enter" && singleLine) { e.preventDefault(); e.currentTarget.blur(); } if (e.key === "Escape") { e.currentTarget.innerText = value; e.currentTarget.blur(); } }}
    onPaste={(e) => { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); }}
    onBlur={(e) => { const text = clean(e.currentTarget.innerText); if (text !== value) onCommit(text); }} />;
}

/** A bullet list you edit like a document: Enter makes a new bullet, an empty bullet disappears on save. */
function EditableList({ items, onCommit, className = "", label }: { items: string[]; onCommit: (items: string[]) => void; className?: string; label: string }) {
  const ref = useRef<HTMLUListElement | null>(null);
  const key = items.join("\u0001");
  useLayoutEffect(() => {
    const el = ref.current; if (!el || el.contains(document.activeElement)) return;
    el.replaceChildren(...(items.length ? items : [""]).map((text) => { const li = document.createElement("li"); li.innerText = text; return li; }));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <ul ref={ref} className={`cl-ed cl-list ${className}`} contentEditable suppressContentEditableWarning role="textbox" aria-label={label} aria-multiline data-no-ai spellCheck
    onPaste={(e) => { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); }}
    onBlur={(e) => {
      const lis = [...e.currentTarget.querySelectorAll("li")].map((li) => clean(li.innerText)).filter(Boolean);
      const next = lis.length ? lis : clean(e.currentTarget.innerText).split("\n").map((l) => l.trim()).filter(Boolean);
      if (next.join("\u0001") !== key) onCommit(next);
    }} />;
}

const isListBlock = (block: string) => { const lines = block.split("\n").map((l) => l.trim()).filter(Boolean); return lines.length > 0 && lines.every((l) => /^[-•]\s?/.test(l)); };
const listItems = (block: string) => block.split("\n").map((l) => l.trim().replace(/^[-•]\s?/, "")).filter(Boolean);

export function ContractLiveDoc({ data, onChange, reference }: Props) {
  const edits: ContractEdits = data.edits || {};
  const shown = clauses(data);
  const tot = totals(data), cur = data.terms.currency, p = data.parties, t = data.terms;

  const update = (fn: (draft: ContractData) => void) => { const next = clone(data); next.edits = next.edits || {}; fn(next); onChange(next); };
  const customOf = (draft: ContractData, key: string) => (draft.edits?.custom || []).find((c) => `c:${c.id}` === key);
  /** Blocks shown for editing: the scope clause edits only its opening paragraph (service scopes are edited per service). */
  const blocksOf = (c: Clause) => c.key === "scope" ? [String(c.body[0] || "")] : bodyToBlocks(c.body);
  const setBlocks = (c: Clause, blocks: string[]) => update((d) => {
    const kept = blocks.filter((b) => b.trim());
    if (c.custom) { const s = customOf(d, c.key); if (s) s.body = kept; return; }
    d.edits!.clauses = d.edits!.clauses || {};
    d.edits!.clauses[c.key] = { ...(d.edits!.clauses[c.key] || {}), body: c.key === "scope" ? [kept.join(" ") || " "] : kept.length ? kept : [" "] };
  });
  const setHeading = (c: Clause, heading: string) => update((d) => {
    if (c.custom) { const s = customOf(d, c.key); if (s) s.heading = heading || "Untitled section"; return; }
    d.edits!.clauses = d.edits!.clauses || {};
    const e = { ...(d.edits!.clauses[c.key] || {}) };
    if (heading) e.heading = heading; else delete e.heading;
    d.edits!.clauses[c.key] = e;
  });
  const addSection = (after: string) => update((d) => {
    const section: CustomSection = { id: newId(), heading: "New section", body: ["Write the terms for this section here."], after };
    d.edits!.custom = [...(d.edits!.custom || []), section];
  });
  const removeSection = (c: Clause) => update((d) => {
    if (c.custom) {
      const id = c.key.slice(2), gone = customOf(d, c.key);
      // Anything anchored under the removed section moves up to where it was.
      d.edits!.custom = (d.edits!.custom || []).filter((s) => s.id !== id).map((s) => s.after === c.key ? { ...s, after: gone?.after || "general" } : s);
      return;
    }
    d.edits!.clauses = d.edits!.clauses || {};
    d.edits!.clauses[c.key] = { ...(d.edits!.clauses[c.key] || {}), removed: true };
  });
  const resetSection = (key: string) => update((d) => { if (d.edits?.clauses) delete d.edits.clauses[key]; });
  const restore = (key: string) => update((d) => { const e = d.edits?.clauses?.[key]; if (e) { delete e.removed; if (!Object.keys(e).length) delete d.edits!.clauses![key]; } });

  // Headings of standard sections that were removed, so they can be put back.
  const removedKeys = Object.entries(edits.clauses || {}).filter(([, e]) => e.removed).map(([k]) => k);
  const allStandard = removedKeys.length ? clauses({ ...data, edits: { ...edits, clauses: Object.fromEntries(Object.entries(edits.clauses || {}).map(([k, e]) => [k, { ...e, removed: false }])) } }) : [];

  const sectionTools = (c: Clause) => <span className="cl-tools" contentEditable={false}>
    {c.edited && !c.custom && <button type="button" onClick={() => resetSection(c.key)} title="Put back F2B's standard wording">Reset wording</button>}
    <button type="button" className="danger" onClick={() => removeSection(c)} title="Remove this section from the contract">Remove</button>
  </span>;

  const blockTools = (c: Clause, blocks: string[], i: number) => <span className="cl-block-tools" contentEditable={false}>
    <button type="button" onClick={() => setBlocks(c, [...blocks.slice(0, i + 1), "New paragraph.", ...blocks.slice(i + 1)])} title="Add a paragraph below">＋ Paragraph</button>
    <button type="button" onClick={() => setBlocks(c, [...blocks.slice(0, i + 1), "- New point", ...blocks.slice(i + 1)])} title="Add a bullet list below">＋ Bullets</button>
    {blocks.length > 1 && <button type="button" className="danger" onClick={() => setBlocks(c, blocks.filter((_, j) => j !== i))} title="Delete this paragraph" aria-label="Delete paragraph">✕</button>}
  </span>;

  const renderBlocks = (c: Clause) => {
    const blocks = blocksOf(c);
    return blocks.map((block, i) => <div className="cl-block" key={`${c.key}-${i}-${blocks.length}`}>
      {isListBlock(block)
        ? <EditableList items={listItems(block)} label={`${c.heading} bullet list`} onCommit={(items) => setBlocks(c, blocks.map((b, j) => j === i ? items.map((x) => `- ${x}`).join("\n") : b))} />
        : <Editable value={block} label={`${c.heading} paragraph`} placeholder="Type here…" onCommit={(text) => setBlocks(c, blocks.flatMap((b, j) => j === i ? text.split(/\n{2,}/) : [b]))} />}
      {c.key !== "scope" && blockTools(c, blocks, i)}
    </div>);
  };

  const scopeServices = () => data.services.map((s, i) => {
    const sc = serviceScope(s), edited = s.summary !== undefined || s.includes !== undefined || s.excludes !== undefined;
    const setSvc = (fn: (svc: ContractData["services"][number]) => void) => update((d) => fn(d.services[i]));
    return <div className="ct-scope cl-scope" key={`${s.name}-${i}`}>
      <div className="cl-scope-head"><h4>{s.name}</h4>{edited && <button type="button" className="cl-mini" contentEditable={false} onClick={() => setSvc((x) => { delete x.summary; delete x.includes; delete x.excludes; })}>Reset wording</button>}</div>
      <Editable value={sc.summary} label={`${s.name} scope summary`} onCommit={(text) => setSvc((x) => { x.summary = text; })} />
      {s.notes && <p className="cl-note" contentEditable={false}>{s.notes} <small>(notes — change in Details)</small></p>}
      <small className="cl-label">Includes</small>
      <EditableList items={sc.includes} label={`${s.name} includes`} onCommit={(items) => setSvc((x) => { x.includes = items; })} />
      <small className="cl-label">Not included</small>
      <EditableList items={sc.excludes} className="out" label={`${s.name} not included`} onCommit={(items) => setSvc((x) => { x.excludes = items; })} />
    </div>;
  });

  return <div className="cl-wrap">
    <style>{CONTRACT_CSS}</style>
    <p className="cl-help">Click any text to edit it. Use <b>＋ Paragraph</b>, <b>＋ Bullets</b> and <b>＋ Add section</b> to add your own terms. Services, prices and names are changed in <b>Details</b>.</p>
    <article className="ct-doc cl-doc">
      <header className="ct-head"><b className="ct-logo-text">{p.providerName}</b></header>
      <h1>{data.title}</h1>
      <p className="ct-meta">{reference ? `Ref. ${reference} · ` : ""}Start date {longDate(t.startDate)}</p>
      <section className="ct-parties"><div><small>Provider</small><b>{p.providerName}</b>{p.providerAddress && <span>{p.providerAddress}</span>}{p.providerEmail && <span>{p.providerEmail}</span>}</div><div><small>Client</small><b>{p.clientName || "—"}</b>{p.clientAddress && <span>{p.clientAddress}</span>}{p.signerEmail && <span>{p.signerEmail}</span>}</div></section>
      <section><h2>Schedule of Services</h2>
        <table className="ct-table"><thead><tr><th>Service</th><th>Setup</th><th>Monthly</th></tr></thead><tbody>
          {data.services.length ? data.services.map((s, i) => <tr key={`${s.name}-${i}`}><td><b>{s.name}</b>{s.notes && <small>{s.notes}</small>}</td><td>{s.setupFee ? money(s.setupFee, cur) : "—"}</td><td>{money(s.monthlyFee, cur)}</td></tr>) : <tr><td colSpan={3}><i>No services selected yet</i></td></tr>}
        </tbody><tfoot><tr><td>Total</td><td>{tot.setup ? money(tot.setup, cur) : "—"}</td><td>{money(tot.monthly, cur)}</td></tr>
          {t.subscriptionDiscountPct > 0 && tot.monthly > 0 && <tr className="disc"><td>Paying by subscription ({t.subscriptionDiscountPct}% off)</td><td /><td>{money(tot.discounted, cur)}</td></tr>}</tfoot></table>
      </section>
      <AddSection onAdd={() => addSection("top")} />
      {shown.map((c, i) => <div key={c.key}>
        <section className={`cl-section ${c.edited ? "edited" : ""} ${c.custom ? "custom" : ""}`}>
          <div className="cl-sec-head"><span className="cl-num">{i + 1}.</span><Editable as="h2" value={c.heading} singleLine label={`Section ${i + 1} heading`} onCommit={(text) => setHeading(c, text)} />{(c.edited || c.custom) && <em className="cl-tag">{c.custom ? "Your section" : "Edited"}</em>}{sectionTools(c)}</div>
          {renderBlocks(c)}
          {c.key === "scope" && scopeServices()}
        </section>
        <AddSection onAdd={() => addSection(c.key)} />
      </div>)}
      {removedKeys.length > 0 && <div className="cl-removed" contentEditable={false}><small>Removed from this contract:</small>{removedKeys.map((k) => <button type="button" key={k} onClick={() => restore(k)} title="Put this section back">↺ {allStandard.find((c) => c.key === k)?.heading || k}</button>)}</div>}
      <section className="ct-sign"><h2>Signatures</h2><p className="ct-small">Signature boxes for both parties are added here on the signing page.</p></section>
    </article>
  </div>;
}

function AddSection({ onAdd }: { onAdd: () => void }) {
  return <div className="cl-add" contentEditable={false}><button type="button" onClick={onAdd}>＋ Add section here</button></div>;
}
