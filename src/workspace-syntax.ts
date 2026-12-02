import { createHighlighterCore } from "@shikijs/core";
import { createJavaScriptRegexEngine } from "@shikijs/engine-javascript";

const languages = {
  javascript: () => import("@shikijs/langs/javascript"),
  jsx: () => import("@shikijs/langs/jsx"),
  typescript: () => import("@shikijs/langs/typescript"),
  tsx: () => import("@shikijs/langs/tsx"),
  python: () => import("@shikijs/langs/python"),
  shellscript: () => import("@shikijs/langs/shellscript"),
  json: () => import("@shikijs/langs/json"),
  jsonc: () => import("@shikijs/langs/jsonc"),
  yaml: () => import("@shikijs/langs/yaml"),
  rust: () => import("@shikijs/langs/rust"),
  go: () => import("@shikijs/langs/go"),
  sql: () => import("@shikijs/langs/sql"),
  css: () => import("@shikijs/langs/css"),
  html: () => import("@shikijs/langs/html"),
  markdown: () => import("@shikijs/langs/markdown"),
  diff: () => import("@shikijs/langs/diff"),
};
const aliases: Record<string, string> = {
  js: "javascript", ts: "typescript", py: "python", sh: "shellscript", shell: "shellscript",
  bash: "shellscript", zsh: "shellscript", yml: "yaml", rs: "rust", md: "markdown",
};

const categories = {
  keyword: ["keyword", "storage", "constant.language"],
  string: ["string"],
  number: ["constant.numeric"],
  comment: ["comment"],
  function: ["entity.name.function", "support.function", "variable.function"],
  type: ["entity.name.type", "entity.name.class", "support.type", "support.class"],
};
export type SyntaxCategory = keyof typeof categories;
export type SyntaxToken = { content: string; category?: SyntaxCategory };

const categoryColors = new Map(Object.keys(categories).map((key, index) => [`#00000${index + 1}`, key as SyntaxCategory]));

const highlighter = createHighlighterCore({
  themes: [{
    name: "hara-syntax", type: "dark",
    colors: { "editor.foreground": "#ffffff", "editor.background": "#000000" },
    tokenColors: Array.from(categoryColors, ([foreground, category]) => ({ scope: categories[category], settings: { foreground } })),
  }],
  langs: [],
  engine: createJavaScriptRegexEngine({ forgiving: true }),
});
const loaded = new Map<string, Promise<void>>();
const MAX_PAINT_TOKENS = 8_192;

export async function highlightWorkspaceCode(source: string, label: string): Promise<SyntaxToken[][] | null> {
  const language = (Object.hasOwn(aliases, label) ? aliases[label] : label) as keyof typeof languages;
  if (!Object.hasOwn(languages, language)) return null;
  const engine = await highlighter;
  let loading = loaded.get(language);
  if (!loading) {
    loading = engine.loadLanguage(languages[language]);
    loaded.set(language, loading);
  }
  await loading;
  const raw = engine.codeToTokensBase(source, { lang: language, theme: "hara-syntax" });
  if (raw.reduce((count, line) => count + line.length, 0) > MAX_PAINT_TOKENS) return null;
  return raw.map(line => line.map(token => ({
    content: token.content,
    category: token.color ? categoryColors.get(token.color.toLowerCase()) : undefined,
  })));
}
