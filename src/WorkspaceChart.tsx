import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ChartBarIcon } from "@heroicons/react/24/outline";
import { MessageCopyButton } from "./MessageCopyButton";
import type { makeT } from "./i18n";
import { useDrawWorkspaceDiagrams, useDrawingTheme, WorkspaceDiagramPending, WorkspaceDrawingFrame } from "./WorkspaceDiagram";
import { requestWorkspaceChart } from "./workspace-diagram-client";
import { chartCsv, chartData, chartTable, CHART_RING, CHART_VIEW, type Chart, type ChartLayout, type ChartResult } from "./workspace-chart";
import { chartArcHit, chartArcPath, chartBar, chartNumber, chartPalette, chartViewBox, workspaceChartDocument } from "./workspace-chart-frame";
import "./workspace-chart.css";

type Translate = ReturnType<typeof makeT>;
type ChartBlockProps = { source: string; locale: string; t: Translate; copy: { copiedLabel: string; copyFailedLabel: string } };

function ChartDrawing({ chart, layout, locale, title }: { chart: Chart; layout: ChartLayout; locale: string; title: string }) {
  const theme = useDrawingTheme();
  const palette = useMemo(() => chartPalette(document.documentElement), [theme]);
  const html = useMemo(() => workspaceChartDocument(chart, layout, locale, palette), [chart, layout, locale, palette]);
  const data = useMemo(() => chartData(chart), [chart]);
  const [point, setPoint] = useState(0);
  const [focused, setFocused] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const active = focused ?? hovered;
  const selected = active === null ? null : data[active];
  const anchor = active === null ? null : layout.points[active];
  const color = active === null || !selected ? undefined : palette.colors[chart.type === "donut" ? active : selected.series];
  const label = (index: number) => {
    const { x, y, series } = data[index];
    const category = typeof x === "number" ? chartNumber(x, locale, true) : x;
    return `${category} · ${chart.series[series].name} · ${chartNumber(y, locale, true)}`;
  };
  const moveFocus = (event: KeyboardEvent<HTMLSpanElement>, index: number) => {
    const next = event.key === "Home" ? 0 : event.key === "End" ? data.length - 1
      : event.key === "ArrowRight" || event.key === "ArrowDown" ? (index + 1) % data.length
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index + data.length - 1) % data.length : null;
    if (next === null) return;
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll<HTMLSpanElement>("[data-chart-point]")[next]?.focus();
  };
  const hoverRing = (event: PointerEvent<HTMLDivElement>) => {
    if (chart.type !== "donut") return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const index = chartArcHit(layout, (event.clientX - rect.left) * CHART_VIEW.width / rect.width,
      (event.clientY - rect.top) * CHART_VIEW.height / rect.height);
    setHovered(index < 0 ? null : index);
  };

  return <>
    {chart.type === "donut" || chart.series.length > 1 ? <ul className="wsd-chart-legend">
      {(chart.type === "donut" ? chart.x : chart.series.map(row => row.name)).map((name, i) =>
        <li key={i}><span aria-hidden="true" style={{ backgroundColor: palette.colors[i] }} />{name}</li>)}
    </ul> : null}
    <div className={`wsd-chart-plot${chart.type === "donut" ? " is-donut" : ""}`} role="group" aria-label={title}
      onPointerMove={hoverRing} onPointerLeave={() => setHovered(null)}>
      <WorkspaceDrawingFrame html={html} label={title} identity={theme + ":" + locale} />
      {active !== null && anchor && color ? <svg className="wsd-chart-spotlight" viewBox={chartViewBox} aria-hidden="true">
        <rect width={CHART_VIEW.width} height={CHART_VIEW.height} fill={palette.surface} opacity={.48} />
        {chart.type === "donut"
          ? <path d={chartArcPath(layout.arcs[active].start, layout.arcs[active].end)} fill="none" stroke={color} strokeWidth={CHART_RING.stroke} />
          : chart.type === "bar" ? <rect {...chartBar(layout, active)} fill={color} />
          : <circle cx={anchor.x} cy={anchor.y} r={5} fill={color} />}
      </svg> : null}
      {layout.points.map(({ x, y }, index) => {
        const hit = chart.type === "bar" ? chartBar(layout, index) : null;
        return <span key={index} className={hit ? "wsd-chart-point is-bar" : "wsd-chart-point"} data-chart-point={index} role="img" aria-label={label(index)}
          tabIndex={point === index ? 0 : -1}
          style={hit ? { left: `${hit.x / CHART_VIEW.width * 100}%`, top: `${hit.y / CHART_VIEW.height * 100}%`,
            width: `${hit.width / CHART_VIEW.width * 100}%`, height: `${hit.height / CHART_VIEW.height * 100}%` }
            : { left: `${x / CHART_VIEW.width * 100}%`, top: `${y / CHART_VIEW.height * 100}%` }}
          onPointerEnter={() => setHovered(index)} onPointerLeave={() => setHovered(null)}
          onFocus={() => { setPoint(index); setFocused(index); }} onBlur={() => setFocused(null)}
          onKeyDown={event => moveFocus(event, index)} />;
      })}
      {active !== null && anchor ? <div className="wsd-chart-tooltip" role="tooltip" aria-hidden="true"
        style={{ left: `${Math.max(18, Math.min(82, anchor.x / CHART_VIEW.width * 100))}%`,
          top: `${anchor.y / CHART_VIEW.height * 100}%`, transform: anchor.y > 50 ? "translate(-50%, calc(-100% - 7px))" : "translate(-50%, 8px)" }}>
        {label(active)}
      </div> : null}
    </div>
  </>;
}

function ChartTable({ data, title, locale, t }: { data: ReturnType<typeof chartTable>; title: string; locale: string; t: Translate }) {
  const [expanded, setExpanded] = useState(false);
  const folded = !expanded && data.rows.length > 12;
  return <>
    <div className="md-rich-table-scroll" tabIndex={0} role="region" aria-label={t("ws.rich.tableScroll")}>
      <table><caption className="hd-visually-hidden">{title}</caption><thead><tr>
        {data.headings.map((name, index) => <th key={index} scope="col">{name}</th>)}
      </tr></thead><tbody>
        {(folded ? data.rows.slice(0, 10) : data.rows).map((row, i) => <tr key={i}>
          {row.map((cell, j) => j === 0 ? <th key={j} scope="row" className={typeof cell === "number" ? "md-rich-number" : ""}>
            {typeof cell === "number" ? chartNumber(cell, locale, true) : cell}</th> : <td key={j} className={typeof cell === "number" ? "md-rich-number" : ""}>
            {typeof cell === "number" ? chartNumber(cell, locale, true) : cell}</td>)}
        </tr>)}
      </tbody></table>
    </div>
    {data.rows.length > 12 ? <button type="button" className="md-rich-toggle" aria-expanded={!folded} onClick={() => setExpanded(value => !value)}>
      {folded ? t("ws.rich.expandRows", { n: data.rows.length }) : t("ws.rich.collapse")}
    </button> : null}
  </>;
}

function ChartBlock({ source, locale, t, copy, draw }: ChartBlockProps & { draw: boolean }) {
  const host = useRef<HTMLElement>(null);
  const [result, setResult] = useState<ChartResult | null>(null);
  const [showTable, setShowTable] = useState(false);
  useEffect(() => {
    const node = host.current;
    if (!draw || !node) return;
    const scope = new AbortController();
    const start = () => void requestWorkspaceChart(source, scope.signal).then(value => {
      if (!scope.signal.aborted) setResult(value);
    });
    const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer?.disconnect();
      start();
    }) : null;
    if (observer) observer.observe(node);
    else start();
    return () => { observer?.disconnect(); scope.abort(); };
  }, [draw, source]);

  const prepared = result && "chart" in result ? result : null;
  const failure = result && "failure" in result ? result.failure : null;
  const title = prepared?.chart.title ?? t("ws.chart.title");
  const table = useMemo(() => prepared ? chartTable(prepared.chart, t("ws.chart.category"), t("ws.chart.series")) : null, [prepared, t]);
  const copyData = useCallback(() => table ? chartCsv([table.headings, ...table.rows]) : source, [table, source]);
  return <section ref={host} className="wsd-diagram wsd-chart" aria-label={title}>
    <div className="wsd-diagram-header">
      <span><ChartBarIcon aria-hidden="true" />{title}</span>
      {prepared ? <div className="wsd-diagram-view" role="group" aria-label={t("ws.chart.title")}>
        <button type="button" aria-pressed={!showTable} onClick={() => setShowTable(false)}>{t("ws.chart.graph")}</button>
        <button type="button" aria-pressed={showTable} onClick={() => setShowTable(true)}>{t("ws.chart.table")}</button>
      </div> : null}
      <MessageCopyButton copiedLabel={copy.copiedLabel} failedLabel={copy.copyFailedLabel} text={prepared ? copyData : source} copyLabel={t(prepared ? "ws.chart.copyData" : "ws.diagram.copySource")} showSuccessIcon />
    </div>
    {failure ? <p className="wsd-diagram-failure" role="alert">{t(`ws.chart.${failure}`)}</p> : null}
    {!draw || failure ? <pre tabIndex={0} aria-label={t("ws.diagram.source")}><code>{source}</code></pre>
      : !prepared || !table ? <WorkspaceDiagramPending t={t} />
      : showTable ? <ChartTable data={table} title={title} locale={locale} t={t} />
      : <ChartDrawing chart={prepared.chart} layout={prepared.layout} locale={locale} title={title} />}
  </section>;
}

export function WorkspaceChartBlock(props: ChartBlockProps) {
  const draw = useDrawWorkspaceDiagrams();
  return <ChartBlock {...props} draw={draw} key={`${draw}:${props.source}`} />;
}
