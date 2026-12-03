import { parseWorkspaceDiagram } from "./workspace-diagram.ts";

self.onmessage = ({ data }: MessageEvent<unknown>) => {
  try {
    self.postMessage(typeof data === "string" ? parseWorkspaceDiagram(data) : { failure: "invalid" });
  } catch {
    self.postMessage({ failure: "invalid" });
  }
};
