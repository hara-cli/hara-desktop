export type MacUpdaterTarget = "darwin-x86_64" | "darwin-aarch64";

export class DesktopUpdaterArchitectureError extends Error {
  constructor() {
    super("desktop updater architecture mismatch");
    this.name = "DesktopUpdaterArchitectureError";
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** Fail closed if a macOS manifest maps the selected target to the other CPU architecture. */
export function assertMacUpdaterManifestTarget(
  rawJson: Record<string, unknown>,
  target: MacUpdaterTarget,
): void {
  const platforms = record(rawJson.platforms);
  const entry = record(platforms?.[target]);
  const url = typeof entry?.url === "string" ? entry.url.toLowerCase() : "";
  const expectsIntel = target === "darwin-x86_64";
  const hasIntel = /(?:x86[_-]?64|x64)/u.test(url);
  const hasArm = /(?:aarch64|arm64)/u.test(url);
  if (!url || (expectsIntel ? !hasIntel || hasArm : !hasArm || hasIntel)) {
    throw new DesktopUpdaterArchitectureError();
  }
}

export type DesktopUpdateErrorCode = "transport" | "architecture" | "signature" | "unknown";

export function desktopUpdaterErrorCode(error: unknown, phase: "check" | "download" = "check"): DesktopUpdateErrorCode {
  if (error instanceof DesktopUpdaterArchitectureError) return "architecture";
  if (error === "HARA_UPDATE_TRANSPORT") return "transport";
  if (error === "HARA_UPDATE_ARCHITECTURE") return "architecture";
  // The pinned plugin serializes minisign::InvalidSignature as this exact constant.
  // HTTP status text, URLs and arbitrary errors are never interpreted or shown.
  if (phase === "download" && error === "The signature verification failed") return "signature";
  return "unknown";
}

export function desktopUpdaterErrorText(locale: "en" | "zh", error: unknown, phase: "check" | "download" = "check"): string {
  const code = desktopUpdaterErrorCode(error, phase);
  return (locale === "zh" ? {
    architecture: "更新清单中的安装包与本机架构不一致。请使用官网对应的安装包。",
    transport: "无法连接到更新服务。请检查网络后重试。",
    signature: "更新签名未通过验证。当前版本仍可使用。",
    unknown: "更新服务未返回可用结果。当前版本仍可使用。",
  } : {
    architecture: "The update package does not match this Mac's architecture. Use the matching installer from the website.",
    transport: "Could not reach the update service. Check your connection and try again.",
    signature: "The update signature could not be verified. Your current version is still usable.",
    unknown: "The update service did not return a usable result. Your current version is still usable.",
  })[code];
}
