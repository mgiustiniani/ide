import type * as Monaco from "monaco-editor";
import type { EditorProps } from "./Editor";

const LANGUAGE_ALIASES: Record<string, string> = {
  c: "c",
  cpp: "cpp",
  kotlin: "kotlin",
  kt: "kotlin",
  kts: "kotlin",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  sql: "sql",
  python: "python",
  py: "python",
  shell: "shell",
  ini: "ini",
  toml: "ini",
  diff: "diff",
  patch: "diff",
  dockerfile: "dockerfile",
  proto: "protobuf",
  go: "go",
  scala: "scala",
  sc: "scala",
  objc: "objective-c",
  "objective-c": "objective-c",
  "objective-c++": "objective-c",
  m: "objective-c",
  mm: "objective-c",
  swift: "swift",
  groovy: "java",
  gradle: "java",
  csharp: "csharp",
  cs: "csharp",
  csx: "csharp",
  clojure: "clojure",
  clj: "clojure",
  cljs: "clojure",
  cljc: "clojure",
  edn: "clojure",
  adoc: "asciidoc",
  asciidoc: "asciidoc",
  css: "css",
  htm: "html",
  html: "html",
  vue: "html",
  svelte: "html",
  java: "java",
  javascript: "javascript",
  javascriptreact: "javascript",
  js: "javascript",
  jsx: "javascript",
  json: "json",
  jsonc: "json",
  less: "less",
  markdown: "markdown",
  md: "markdown",
  plaintext: "plaintext",
  rest: "rst",
  rs: "rust",
  rst: "rst",
  rust: "rust",
  scss: "scss",
  text: "plaintext",
  ts: "typescript",
  tsx: "typescript",
  typescript: "typescript",
  typescriptreact: "typescript",
};

const EXTENSION_LANGUAGES: Record<string, string> = {
  c: "c",
  cpp: "cpp",
  h: "cpp",
  hpp: "cpp",
  kt: "kotlin",
  kts: "kotlin",
  xml: "xml",
  svg: "xml",
  yaml: "yaml",
  yml: "yaml",
  sql: "sql",
  py: "python",
  sh: "shell",
  bash: "shell",
  properties: "ini",
  ini: "ini",
  toml: "ini",
  diff: "diff",
  patch: "diff",
  proto: "protobuf",
  go: "go",
  scala: "scala",
  sc: "scala",
  m: "objective-c",
  mm: "objective-c",
  swift: "swift",
  groovy: "java",
  gradle: "java",
  cs: "csharp",
  csx: "csharp",
  clj: "clojure",
  cljs: "clojure",
  cljc: "clojure",
  edn: "clojure",
  cc: "cpp",
  cxx: "cpp",
  "c++": "cpp",
  hh: "cpp",
  hxx: "cpp",
  "h++": "cpp",
  ipp: "cpp",
  tpp: "cpp",
  ixx: "cpp",
  cppm: "cpp",
  ccm: "cpp",
  cxxm: "cpp",
  pyi: "python",
  adoc: "asciidoc",
  asciidoc: "asciidoc",
  css: "css",
  htm: "html",
  html: "html",
  vue: "html",
  svelte: "html",
  java: "java",
  js: "javascript",
  jsx: "javascript",
  json: "json",
  jsonc: "json",
  less: "less",
  markdown: "markdown",
  md: "markdown",
  mdx: "markdown",
  rest: "rst",
  rs: "rust",
  rst: "rst",
  scss: "scss",
  text: "plaintext",
  txt: "plaintext",
  ts: "typescript",
  tsx: "typescript",
};

/** A trusted, bundled presentation contribution; this does not register semantic providers. */
export interface EditorLanguageContribution {
  readonly id: string;
  readonly aliases: readonly string[];
  readonly extensions: readonly string[];
  readonly tokenizer: Monaco.languages.IMonarchLanguage;
}

const contributions = new Map<string, { contribution: EditorLanguageContribution; monaco: typeof Monaco }>();
const contributedAliases = new Map<string, string>();
const contributedExtensions = new Map<string, string>();
const owns = (record: Record<string, string>, key: string) => Object.prototype.hasOwnProperty.call(record, key);

/** Install once at application composition; built-in languages cannot be replaced. */
export function registerEditorLanguageContribution(monaco: typeof Monaco, contribution: EditorLanguageContribution): boolean {
  const { id } = contribution;
  const existing = contributions.get(id);
  if (existing) return existing.contribution === contribution && existing.monaco === monaco;
  if (!/^[a-z][a-z0-9-]*$/.test(id)) return false;
  const aliases = [...new Set([id, ...contribution.aliases].map(alias => alias.toLowerCase()))];
  const extensions = [...new Set(contribution.extensions.map(extension => extension.toLowerCase()))];
  if (aliases.some(alias => !alias || owns(LANGUAGE_ALIASES, alias) || contributedAliases.has(alias))) return false;
  if (extensions.some(ext => !/^\.[a-z0-9]+$/.test(ext) || owns(EXTENSION_LANGUAGES, ext.slice(1)) || contributedExtensions.has(ext))) return false;
  if (monaco.languages.getLanguages().some(language =>
    aliases.includes(language.id.toLowerCase()) ||
    language.aliases?.some(alias => aliases.includes(alias.toLowerCase())) ||
    language.extensions?.some(extension => extensions.includes(extension.toLowerCase())))) return false;
  let provider: Monaco.IDisposable | undefined;
  try {
    // Monaco cannot unregister a language, so compile its tokenizer before claiming the id.
    provider = monaco.languages.setMonarchTokensProvider(id, contribution.tokenizer);
    monaco.languages.register({ id, aliases: [...contribution.aliases], extensions });
  } catch {
    provider?.dispose();
    return false;
  }
  contributions.set(id, { contribution, monaco });
  aliases.forEach(alias => contributedAliases.set(alias, id));
  extensions.forEach(extension => contributedExtensions.set(extension, id));
  return true;
}

/** Resolve app/contract language names and common file extensions to Monaco IDs. */
export function getMonacoLanguage(language: EditorProps["language"], filePath: string): string {
  const alias = String(language || "").toLowerCase();
  const declared = (owns(LANGUAGE_ALIASES, alias) ? LANGUAGE_ALIASES[alias] : undefined) ?? contributedAliases.get(alias);
  const path = /^[a-z][a-z0-9+.-]*:\/\//i.test(filePath)
    ? filePath.split(/[?#]/, 1)[0] ?? ""
    : filePath;
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  const hasExtension = (path.split(/[\\/]/).pop() ?? "").includes(".");
  if (declared && declared !== "plaintext") return declared;
  return (owns(EXTENSION_LANGUAGES, extension) ? EXTENSION_LANGUAGES[extension] : undefined)
    ?? (hasExtension ? contributedExtensions.get(`.${extension}`) : undefined) ?? declared ?? "plaintext";
}

/** A stable local URI gives every file its own Monaco model without network access. */
export function getMonacoModelPath(filePath: string): string {
  if (/^(?:file|refactorkit-java-source|refactorkit-java-platform-source|refactorkit-kotlin-source):\/\//i.test(filePath))
    return filePath;
  const normalized = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const encoded = encodeURI(normalized || "__untitled__").replace(/\?/g, "%3F").replace(/#/g, "%23");
  return `file:///${encoded}`;
}
