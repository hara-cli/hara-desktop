import { parseWorkspaceChart } from "./workspace-chart.ts";
import { parseWorkspaceDiagram } from "./workspace-diagram.ts";

self.onmessage = ({ data }: MessageEvent<unknown>) => {
  try {
    if (typeof data === "string") {
      self.postMessage(parseWorkspaceDiagram(data));
    } else if (data && typeof data === "object" && Object.keys(data).length === 2
      && "kind" in data && data.kind === "chart" && "source" in data && typeof data.source === "string") {
      self.postMessage(parseWorkspaceChart(data.source));
    } else {
      self.postMessage({ failure: "invalid" });
    }
  } catch {
    self.postMessage({ failure: "invalid" });
  }
};
