import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowsPointingOutIcon, MinusIcon, PlusIcon, RectangleGroupIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { MessageCopyButton } from "./MessageCopyButton";
import type { makeT } from "./i18n";
import { requestWorkspaceDiagram } from "./workspace-diagram-client";
import { workspaceDiagramDocument } from "./workspace-diagram-frame";
import type { DiagramResult, WorkspaceDiagram } from "./workspace-diagram";
import { subscribeWorkspaceDiagramDrawing, workspaceDiagramDrawing } from "./violet-appearance";
import "./workspace-diagram.css";

type Translate = ReturnType<typeof makeT>;
type DiagramCopy = { copiedLabel: string; copyFailedLabel: string };

function observeDiagramTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-visual-theme", "data-contrast"] });
  return () => observer.disconnect();
}

function diagramTheme() {
  const { theme, visualTheme, contrast } = document.documentElement.dataset;
  return [theme, visualTheme, contrast].join(":");
}

export function useDrawingTheme(): string {
  return useSyncExternalStore(observeDiagramTheme, diagramTheme, () => "");
}

export function WorkspaceDiagramPending({ t }: { t: Translate }) {
  return <div className="wsd-diagram-pending" role="status">{t("ws.diagram.drawing")}</div>;
}

export function WorkspaceDrawingFrame({ html, label, identity }: { html: string; label: string; identity: string }) {
  return <iframe key={identity} sandbox="" referrerPolicy="no-referrer" tabIndex={-1} aria-hidden="true"
    title={label} srcDoc={html} className="wsd-diagram-frame" />;
}

function DiagramZoom({ html, label, identity, graph, t, onClose, trigger }: {
  html: string; label: string; identity: string; graph: WorkspaceDiagram; t: Translate;
  onClose(): void; trigger: HTMLElement | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    close.current?.focus();
    return () => {
      node?.close();
      if (trigger?.isConnected) trigger.focus();
    };
  }, [trigger]);
  const ratio = Math.max(0.2, Math.min(2.4, graph.width / graph.height));
  return <dialog ref={dialog} className="wsd-diagram-zoom" aria-label={t("ws.diagram.enlarge")}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="wsd-diagram-zoom-toolbar">
      <button type="button" disabled={zoom <= 1} aria-label={t("ws.diagram.zoomOut")} onClick={() => setZoom(value => Math.max(1, value - 0.25))}><MinusIcon /></button>
      <button type="button" onClick={() => setZoom(1)}>{t("ws.diagram.fit")}</button>
      <button type="button" disabled={zoom >= 3} aria-label={t("ws.diagram.zoomIn")} onClick={() => setZoom(value => Math.min(3, value + 0.25))}><PlusIcon /></button>
      <button type="button" ref={close} aria-label={t("ws.diagram.close")} onClick={onClose}><XMarkIcon /></button>
    </div>
    <div className="wsd-diagram-zoom-scroll" tabIndex={0} aria-label={label}>
      <div style={{ width: `${zoom * 100}%`, aspectRatio: ratio }}>
        <WorkspaceDrawingFrame html={html} label={label} identity={identity} />
      </div>
    </div>
  </dialog>;
}

function DiagramDrawing({ graph, t, enlarged, onClose, trigger }: {
  graph: WorkspaceDiagram; t: Translate; enlarged: boolean; onClose(): void; trigger: HTMLElement | null;
}) {
  const theme = useDrawingTheme();
  const html = useMemo(() => workspaceDiagramDocument(graph), [graph, theme]);
  const label = t("ws.diagram.title");
  return <>
    <div className="wsd-diagram-canvas" style={{ aspectRatio: Math.max(0.2, Math.min(3.4, graph.width / graph.height)) }}>
      <WorkspaceDrawingFrame html={html} label={label} identity={theme} />
    </div>
    <div className="hd-visually-hidden" aria-label={t("ws.diagram.textVersion")} role="group">
      <p>{t("ws.diagram.textVersion")}</p>
      <ul>{graph.nodes.map((node, index) => <li key={index}>{node.label}</li>)}</ul>
      <ul>{graph.edges.map((edge, index) => <li key={index}>
        {t(edge.kind === "line" ? "ws.diagram.line" : "ws.diagram.edge", {
          from: graph.nodes[edge.from].label, to: graph.nodes[edge.to].label,
        })}{edge.label ? ` (${edge.label})` : ""}
      </li>)}</ul>
    </div>
    {enlarged ? <DiagramZoom html={html} label={label} identity={theme} graph={graph} t={t} trigger={trigger} onClose={onClose} /> : null}
  </>;
}

function DiagramHeader({ source, t, copy, children }: { source: string; t: Translate; copy: DiagramCopy; children?: React.ReactNode }) {
  return <div className="wsd-diagram-header">
    <span><RectangleGroupIcon aria-hidden="true" />{t("ws.diagram.title")}</span>
    {children}
    <MessageCopyButton text={source} copyLabel={t("ws.diagram.copySource")} copiedLabel={copy.copiedLabel}
      failedLabel={copy.copyFailedLabel} showSuccessIcon />
  </div>;
}

function DiagramSource({ source, t }: { source: string; t: Translate }) {
  return <pre tabIndex={0} aria-label={t("ws.diagram.source")}><code>{source}</code></pre>;
}

function DrawWorkspaceDiagram({ source, t, copy }: { source: string; t: Translate; copy: DiagramCopy }) {
  const host = useRef<HTMLElement>(null);
  const [result, setResult] = useState<DiagramResult | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [enlarged, setEnlarged] = useState(false);
  const enlarge = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const scope = new AbortController();
    let start = () => void requestWorkspaceDiagram(source, scope.signal).then(value => {
      if (!scope.signal.aborted) setResult(value);
    });
    const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer?.disconnect();
      start();
      start = () => {};
    }) : null;
    if (observer) observer.observe(node);
    else start();
    return () => { observer?.disconnect(); scope.abort(); };
  }, [source]);

  const graph = result && "diagram" in result ? result.diagram : null;
  const failure = result && "failure" in result ? result.failure : null;
  return <section ref={host} className="wsd-diagram" aria-label={t("ws.diagram.title")}>
    <DiagramHeader source={source} t={t} copy={copy}>
      {graph ? <div className="wsd-diagram-view" role="group" aria-label={t("ws.diagram.title")}>
        <button type="button" aria-pressed={!showSource} onClick={() => setShowSource(false)}>{t("ws.diagram.title")}</button>
        <button type="button" aria-pressed={showSource} onClick={() => setShowSource(true)}>{t("ws.diagram.source")}</button>
      </div> : null}
      {graph && !showSource ? <button className="wsd-diagram-enlarge" ref={enlarge} type="button" onClick={() => setEnlarged(true)}
        aria-label={t("ws.diagram.enlarge")} title={t("ws.diagram.enlarge")}><ArrowsPointingOutIcon /></button> : null}
    </DiagramHeader>
    {failure ? <><p className="wsd-diagram-failure" role="alert">{t(`ws.diagram.${failure}`)}</p><DiagramSource source={source} t={t} /></> : null}
    {graph ? showSource ? <DiagramSource source={source} t={t} /> : <DiagramDrawing graph={graph} t={t} enlarged={enlarged} trigger={enlarge.current} onClose={() => setEnlarged(false)} /> : null}
    {!result ? <WorkspaceDiagramPending t={t} /> : null}
  </section>;
}

export function useDrawWorkspaceDiagrams(): boolean {
  return useSyncExternalStore(subscribeWorkspaceDiagramDrawing, workspaceDiagramDrawing, () => false);
}

export function WorkspaceDiagramBlock({ source, t, copy }: { source: string; t: Translate; copy: DiagramCopy }) {
  if (useDrawWorkspaceDiagrams()) return <DrawWorkspaceDiagram source={source} t={t} copy={copy} />;
  return <section className="wsd-diagram" aria-label={t("ws.diagram.title")}>
    <DiagramHeader source={source} t={t} copy={copy} /><DiagramSource source={source} t={t} />
  </section>;
}
