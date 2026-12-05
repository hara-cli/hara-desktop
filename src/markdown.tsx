import { localMediaPath, type WorkspaceMediaAccess, type WorkspaceMediaDescription } from "./workspace-media";
// Assistant-bubble markdown (Codex.app renders md; so do we). marked → DOMPurify → innerHTML,
// memoized per text. Links open in the system browser via the opener plugin — never navigate the
// webview (that would replace the whole app with the linked page).
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { WebCitationContext } from "./WorkspaceWebSources";
import { citationMarkdown, type CitationPlaceholder } from "./workspace-web-citation-markdown";
import { WorkspaceMediaCard } from "./WorkspaceMediaCard";
import { marked, type Token } from "marked";
import DOMPurify from "dompurify";
import { openUrl } from "@tauri-apps/plugin-opener";
import { copyTextToClipboard } from "./clipboard";
import { makeT, normalizeLocale } from "./i18n";
import { prepareWorkspaceMarkdown, type WorkspaceCodeCopyTarget } from "./workspace-rich-markdown";
import type { RenderedFileLink } from "./workspace-file-links";
import { MessageCopyButton } from "./MessageCopyButton";
import { WorkspaceDiagramBlock } from "./WorkspaceDiagram";
import { WorkspaceChartBlock } from "./WorkspaceChart";
import { WorkspaceMathBlock, WorkspaceMathInline } from "./WorkspaceMath";
import { DIAGRAM_MARKER, type WorkspaceDrawingSource } from "./workspace-diagram-markdown";
import { MATH_MARKER, getMathCopySource } from "./workspace-math";
import { workspaceRichMarkup, type WorkspaceMathSource } from "./workspace-math-markdown";
import { supportsWorkspaceDiagrams } from "./violet-appearance";

marked.setOptions({ gfm: true, breaks: true });

const MEDIA_ATTRIBUTES = ["data-hara-media-source", "data-hara-media-kind", "data-hara-media-alt"];

// Chat renders inert formatting. Network-capable HTML and CSS never reach the live document.
const CHAT_MARKUP = {
  ALLOWED_TAGS: [
    "a", "abbr", "b", "blockquote", "br", "caption", "code", "dd", "del", "details", "div",
    "dl", "dt", "em", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "input", "kbd",
    "li", "mark", "ol", "p", "pre", "s", "samp", "small", "span", "strong", "sub", "summary",
    "sup", "table", "tbody", "td", "th", "thead", "tr", "u", "ul", "var",
  ],
  ALLOWED_ATTR: ["href", "title", "class", "align", "colspan", "rowspan", "start",
    "type", "checked", "disabled", "open", DIAGRAM_MARKER, MATH_MARKER, ...MEDIA_ATTRIBUTES],
  ALLOW_DATA_ATTR: false,
};

function externalImageUrl(source: string): string | null {
  if (!/^(?:https?:)?\/\//i.test(source)) return null;
  try {
    const url = new URL(source.startsWith("//") ? "https:" + source : source);
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

export function Md({
  text,
  copyCodeLabel,
  copiedLabel,
  copyFailedLabel,
  media, mediaUnavailableLabel = "Unable to display", locale = "en", rich = false, fileLinks, onFileLink, lexed, diagrams = true,
}: {
  text: string;
  fileLinks?: readonly RenderedFileLink[]; onFileLink?: (id: string) => void;
  rich?: boolean;
  lexed?: Token[]; diagrams?: boolean;
  copyCodeLabel: string;
  copiedLabel: string;
  copyFailedLabel: string;
  media?: WorkspaceMediaAccess; mediaUnavailableLabel?: string; revealMediaLabel?: string; locale?: string;
}) {
  const citation = useContext(WebCitationContext);
  const [citationTargets,setCitationTargets] = useState<{node:HTMLElement;item:CitationPlaceholder}[]>([]);
  const nonceRef = useRef("");
  if (citation && !nonceRef.current && typeof globalThis.crypto?.randomUUID === "function") nonceRef.current = crypto.randomUUID().replace(/-/g,"");
  const nonce = nonceRef.current;
  const citationMarkup = useMemo(()=>citation && !lexed ? citationMarkdown(citation.text,text,citation.markers,nonce,fileLinks) : {text,placeholders:[]},
    [citation?.text,citation?.markers,text,nonce,fileLinks,lexed]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const mediaScope = media?.mediaScope ?? "";
  const [fileTargets, setFileTargets] = useState<{ node: HTMLElement; link: RenderedFileLink }[]>([]);
  const [codeTargets, setCodeTargets] = useState<WorkspaceCodeCopyTarget[]>([]);
  const [targets, setTargets] = useState<Array<{ node: HTMLElement; path: string; alt: string; kind: "image" | "video" | "file" }>>([]);
  const [diagramTargets, setDiagramTargets] = useState<Array<{ node: HTMLElement; key: string } & WorkspaceDrawingSource>>([]);
  const [mathTargets, setMathTargets] = useState<Array<{ node: HTMLElement; key: string } & WorkspaceMathSource>>([]);
  const t = useMemo(() => makeT(normalizeLocale(locale) ?? "en"), [locale]);
  const rendered = useMemo(() => {
    try {
      const blocked = [...(fileLinks?.map(link => link.marker) ?? []), ...citationMarkup.placeholders.map(row => row.key)];
      const enableDiagrams = rich && diagrams && typeof document !== "undefined" && supportsWorkspaceDiagrams();
      const { html: parsed, diagramSources: sources, mathSources } = rich
        ? workspaceRichMarkup(citationMarkup.text, blocked, lexed, { diagrams: enableDiagrams, math: true })
        : {
            html: lexed ? marked.parser(lexed, { gfm: true, breaks: true }) : marked.parse(citationMarkup.text, { async: false }) as string,
            diagramSources: undefined,
            mathSources: undefined,
          };
      if (typeof document === "undefined") return { html: DOMPurify.sanitize(parsed, CHAT_MARKUP), sources, mathSources };
      const template = document.createElement("template");
      template.innerHTML = parsed;
      for (const node of template.content.querySelectorAll(`[${DIAGRAM_MARKER}]`)) {
        if (node.tagName !== "DIV" || node.hasChildNodes() || !sources?.has(node.getAttribute(DIAGRAM_MARKER) ?? "")) {
          node.removeAttribute(DIAGRAM_MARKER);
        }
      }
      for (const node of template.content.querySelectorAll(`[${MATH_MARKER}]`)) {
        const key = node.getAttribute(MATH_MARKER) ?? "";
        const entry = mathSources?.get(key);
        const expectedTag = entry?.display ? "DIV" : "SPAN";
        if (!entry || node.tagName !== expectedTag || node.hasChildNodes()) {
          node.removeAttribute(MATH_MARKER);
        }
      }
      for (const attribute of MEDIA_ATTRIBUTES) {
        for (const node of template.content.querySelectorAll(`[${attribute}]`)) node.removeAttribute(attribute);
      }
      for (const node of template.content.querySelectorAll("input")) {
        if (node.getAttribute("type")?.toLowerCase() === "checkbox") node.setAttribute("disabled", "");
        else node.remove();
      }
      const imageLabel = makeT(normalizeLocale(locale) ?? "en")("ws.markdown.openExternalImage");
      for (const node of template.content.querySelectorAll("img,video")) {
        const source = (node.getAttribute("src") ?? node.querySelector("source")?.getAttribute("src") ?? "").trim();
        const alt = node.getAttribute("alt") ?? "";
        const local = localMediaPath(source);
        const external = node.tagName === "IMG" ? externalImageUrl(source) : null;
        if (local === null && external === null) {
          node.replaceWith(alt);
          continue;
        }
        const replacement = document.createElement(external === null ? "span" : "a");
        if (external !== null) {
          replacement.setAttribute("href", external);
          replacement.textContent = alt ? `${imageLabel} (${alt})` : imageLabel;
        } else if (local !== null) {
          replacement.setAttribute("data-hara-media-source", local);
          replacement.setAttribute("data-hara-media-kind", node.tagName === "VIDEO" ? "video" : "image");
          replacement.setAttribute("data-hara-media-alt", alt);
        }
        const wrappingLink = node.closest("a");
        node.replaceWith(replacement);
        if (wrappingLink) wrappingLink.replaceWith(...wrappingLink.childNodes);
      }
      for (const node of template.content.querySelectorAll("a[href]")) {
        const local = localMediaPath(node.getAttribute("href") ?? "");
        if (local !== null && /\.(?:pdf|zip|xlsx|md|txt)$/iu.test(local)) { const placeholder = document.createElement("span");
          placeholder.setAttribute("data-hara-media-source", local); placeholder.setAttribute("data-hara-media-kind", "file"); placeholder.setAttribute("data-hara-media-alt", node.textContent ?? ""); node.replaceWith(placeholder); }
      }
      return { html: DOMPurify.sanitize(template.innerHTML, CHAT_MARKUP), sources, mathSources };
    } catch {
      return { html: "", sources: undefined, mathSources: undefined };
    }
  }, [citationMarkup, locale, rich, fileLinks, lexed, diagrams]);
  const { html, sources, mathSources } = rendered;
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !sources?.size) {
      setDiagramTargets(current => current.length ? [] : current);
      return;
    }
    const matched = new Map<string, HTMLElement[]>();
    for (const node of root.querySelectorAll<HTMLElement>(`[${DIAGRAM_MARKER}]`)) {
      const key = node.getAttribute(DIAGRAM_MARKER) ?? "";
      const matches = matched.get(key);
      if (matches) matches.push(node);
      else matched.set(key, [node]);
    }
    setDiagramTargets([...sources].flatMap(([key, source]) => {
      const nodes = matched.get(key);
      return nodes?.length === 1 ? [{ node: nodes[0], ...source, key }] : [];
    }));
  }, [sources, mediaScope]);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !mathSources?.size) {
      setMathTargets(current => current.length ? [] : current);
      return;
    }
    const matched = new Map<string, HTMLElement[]>();
    for (const node of root.querySelectorAll<HTMLElement>(`[${MATH_MARKER}]`)) {
      const key = node.getAttribute(MATH_MARKER) ?? "";
      const matches = matched.get(key);
      if (matches) matches.push(node);
      else matched.set(key, [node]);
    }
    setMathTargets([...mathSources].flatMap(([key, source]) => {
      const nodes = matched.get(key);
      return nodes?.length === 1 ? [{ node: nodes[0], ...source, key }] : [];
    }));
  }, [mathSources, mediaScope]);
  // React compares this object by identity. Keep it stable so parent metadata/menu renders do not
  // replace the code-copy/media nodes installed by effects. A Workspace scope change replaces the root.
  const markup = useMemo(() => ({ __html: html }), [html]);
  useLayoutEffect(() => {
    if (!rich || !rootRef.current) return;
    const result = prepareWorkspaceMarkdown(rootRef.current, makeT(normalizeLocale(locale) ?? "en"));
    setCodeTargets(result.copyTargets);
    return result.dispose;
  }, [html, locale, mediaScope, rich]);
  useEffect(() => {
    const root = rootRef.current;
    if (!root || rich) return;
    const cleanups: Array<() => void> = [];
    root.querySelectorAll("pre").forEach((pre) => {
      const code = pre.querySelector("code");
      if (!code) return;
      pre.classList.add("has-code-copy");
      const source = code.textContent ?? "";
      let active = true;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "md-code-copy";
      button.textContent = copyCodeLabel;
      button.setAttribute("aria-label", copyCodeLabel);
      button.title = copyCodeLabel;
      let resetTimer: number | null = null;
      const onCopy = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        void copyTextToClipboard(source).then((ok) => {
          if (!active) return;
          const label = ok ? copiedLabel : copyFailedLabel;
          button.textContent = label;
          button.setAttribute("aria-label", label);
          button.title = label;
          if (resetTimer !== null) window.clearTimeout(resetTimer);
          resetTimer = window.setTimeout(() => {
            button.textContent = copyCodeLabel;
            button.setAttribute("aria-label", copyCodeLabel);
            button.title = copyCodeLabel;
            resetTimer = null;
          }, 1_600);
        });
      };
      button.addEventListener("click", onCopy);
      pre.appendChild(button);
      cleanups.push(() => {
        active = false;
        if (resetTimer !== null) window.clearTimeout(resetTimer);
        button.removeEventListener("click", onCopy);
        button.remove();
        pre.classList.remove("has-code-copy");
      });
    });
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [html, mediaScope, rich, copyCodeLabel, copiedLabel, copyFailedLabel]);
  const mediaRequests = useMemo(() => new Map<string, Promise<WorkspaceMediaDescription>>(), [media, mediaScope, html]);
  const loadMedia = useCallback((path: string, refresh: boolean): Promise<WorkspaceMediaDescription> => {
    if (refresh) mediaRequests.delete(path);
    const previous = mediaRequests.get(path); if (previous) return previous;
    const request = media?.describeMedia ? media.describeMedia(path, mediaScope) : media ? media.registerMedia(path, mediaScope).then(value => ({ state: "ready" as const, media: value })) : Promise.reject(new Error("Media unavailable"));
    mediaRequests.set(path, request); return request;
  }, [media, mediaScope, mediaRequests]);
  useLayoutEffect(() => {
    const root = rootRef.current; if (!root) return;
    const nodes = [...root.querySelectorAll<HTMLElement>("[data-hara-media-source]")];
    setTargets(nodes.slice(0, 64).map(node => ({ node, path: node.getAttribute("data-hara-media-source") ?? "", alt: node.getAttribute("data-hara-media-alt") ?? "", kind: node.getAttribute("data-hara-media-kind") === "file" ? "file" as const : node.getAttribute("data-hara-media-kind") === "video" ? "video" as const : "image" as const })));
    for (const node of nodes.slice(64)) node.textContent = mediaUnavailableLabel;
  }, [html, mediaScope, mediaUnavailableLabel]);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !fileLinks?.length) { setFileTargets([]); return; }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const targets: { node: HTMLElement; link: RenderedFileLink }[] = [];
    const seen = new Set<string>();
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
      if (!node.isConnected) continue;
      for (const link of fileLinks.filter(link => node.data.includes(link.marker))) {
        const index = node.data.indexOf(link.marker);
        const after = node.splitText(index);
        after.deleteData(0, link.marker.length);
        // Subsequent markers in this original text node can be processed by the same walk.
        if (after.data) nodes.push(after);
        if (node.parentElement?.closest("pre, a, summary") || seen.has(link.id)) {
          after.before(document.createTextNode(link.label));
        } else {
          const span = document.createElement("span");
          seen.add(link.id);
          after.before(span);
          targets.push({ node: span, link });
        }
        break;
      }
    }
    setFileTargets(targets);
    return () => {
      for (const target of targets) if (root.contains(target.node)) target.node.replaceWith(document.createTextNode(target.link.label));
    };
  }, [html, mediaScope, fileLinks]);

  useLayoutEffect(()=>{
    const root=rootRef.current;
    if(!root || !citationMarkup.placeholders.length) {setCitationTargets([]); return;}
    const results:{node:HTMLElement;item:CitationPlaceholder}[]=[];
    for(const item of citationMarkup.placeholders) {
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT), matches:Text[]=[];
      while(walker.nextNode()) {
        const node=walker.currentNode as Text;
        if(node.data.includes(item.key)) matches.push(node);
      }
      const count=matches.reduce((n,node)=>n+node.data.split(item.key).length-1,0);
      if(count!==1 || matches[0]?.parentElement?.closest("pre,code,a,summary")) {
        for(const node of matches) node.data=node.data.split(item.key).join(item.label);
        continue;
      }
      const node=matches[0], after=node.splitText(node.data.indexOf(item.key));
      after.deleteData(0,item.key.length);
      const span=document.createElement("span"); after.before(span); results.push({node:span,item});
    }
    setCitationTargets(results);
    return ()=>{for(const target of results) if(root.contains(target.node)) target.node.replaceWith(document.createTextNode(target.item.label));};
  },[html,mediaScope,citationMarkup]);
  const openLink = (e: React.MouseEvent) => {
    const a = e.target instanceof Element ? e.target.closest("a") : null;
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (/^https?:\/\//.test(href)) void openUrl(href).catch(() => {});
  };
  const onCopySelection = useCallback((event: React.ClipboardEvent<HTMLDivElement>) => {
    const root = rootRef.current;
    const selection = typeof window !== "undefined" ? window.getSelection() : null;
    if (!root || !selection || selection.isCollapsed || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    const mathNodes = [...root.querySelectorAll<HTMLElement>(".wsd-math")].filter(node => range.intersectsNode(node));
    if (!mathNodes.length) return;
    const fragment = range.cloneContents();
    const clonedMaths = [...fragment.querySelectorAll(".wsd-math")];
    if (clonedMaths.length) {
      clonedMaths.forEach((cloned, index) => {
        const raw = mathNodes[index] ? getMathCopySource(mathNodes[index]) : undefined;
        if (raw !== undefined) cloned.replaceWith(document.createTextNode(raw));
      });
    } else if (mathNodes.length === 1) {
      const raw = getMathCopySource(mathNodes[0]);
      if (raw !== undefined) {
        event.preventDefault();
        event.clipboardData.setData("text/plain", raw);
        return;
      }
    }
    fragment.querySelectorAll("button, .wsd-math-fallback-note").forEach(el => el.remove());
    const textOut = fragment.textContent ?? "";
    if (textOut) {
      event.preventDefault();
      event.clipboardData.setData("text/plain", textOut);
    }
  }, []);
  const fallbackText = fileLinks?.reduce((value, link) => value.split(link.marker).join(link.label), text) ?? text;
  // fallback to plain text when sanitize/parse produced nothing for non-empty input
  if ((!html && text.trim()) || (fileLinks?.length && typeof document === "undefined")) return <>{fallbackText}</>;
  return <><div key={mediaScope} ref={rootRef} className={rich ? "md md-rich" : "md"} onClick={openLink} onAuxClick={e => { if (e.button === 1) openLink(e); }} onCopy={onCopySelection} dangerouslySetInnerHTML={markup} />
    {diagramTargets.filter(target => sources?.has(target.key) && target.node.isConnected && rootRef.current?.contains(target.node)).map(({ node, source, key, kind }) => {
      const drawing = { source, t, copy: { copiedLabel, copyFailedLabel } };
      return createPortal(kind === "chart" ? <WorkspaceChartBlock {...drawing} locale={locale} />
        : <WorkspaceDiagramBlock {...drawing} />, node, key);
    })}
    {mathTargets.filter(target => mathSources?.has(target.key) && target.node.isConnected && rootRef.current?.contains(target.node)).map(({ node, source, raw, display, key }) =>
      createPortal(display
        ? <WorkspaceMathBlock source={source} raw={raw} t={t} copy={{ copiedLabel, copyFailedLabel }} />
        : <WorkspaceMathInline source={source} raw={raw} />, node, key))}
    {citation ? citationTargets.filter(target=>target.node.isConnected&&rootRef.current?.contains(target.node)&&citationMarkup.placeholders.includes(target.item)).map(({node,item})=>
      createPortal(<button type="button" className="wsd-web-citation" aria-label={t("ws.web.focusSource",{n:item.n})}
        onClick={()=>citation.focus(item.n)}>{item.label}</button>,node,item.key)) : null}
    {onFileLink ? fileTargets.filter(target => target.node.isConnected && rootRef.current?.contains(target.node)).map(({ node, link }) =>
      createPortal(<button type="button" className="md-file-link" onClick={() => onFileLink(link.id)}>{link.label}</button>, node, link.id)) : null}
    {rich ? codeTargets.filter(target => target.node.isConnected && rootRef.current?.contains(target.node)).map((target, index) =>
      createPortal(<MessageCopyButton className="md-code-copy" text={target.text} copyLabel={copyCodeLabel} copiedLabel={copiedLabel}
        failedLabel={copyFailedLabel} showSuccessIcon />, target.node, `code:${index}`)) : null}
    {targets.filter(target => target.node.isConnected && rootRef.current?.contains(target.node)).map((target, index) => createPortal(<WorkspaceMediaCard key={`${mediaScope}:${index}:${target.path}`} source={target.path} alt={target.alt} kind={target.kind} media={media} scope={mediaScope} locale={locale} load={loadMedia} />, target.node, `${mediaScope}:${index}:${target.path}`))}</>;
}
