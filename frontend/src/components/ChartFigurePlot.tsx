import createPlotlyComponent from "react-plotly.js/factory";
import Plotly from "plotly.js-basic-dist-min";
import { useSyncExternalStore } from "react";
import "../lib/responsive.js";

const Plot = createPlotlyComponent(Plotly);

function subscribeTheme(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

function readTheme() {
  return document.documentElement.dataset.theme ?? "light";
}

type ChartFigurePlotProps = {
  figure: Record<string, unknown> | null;
  height?: number;
};

export default function ChartFigurePlot({
  figure,
  height = 320
}: ChartFigurePlotProps) {
  // Subscribe so the compact legend is reflowed on orientation/breakpoint changes.
  const compact = useSyncExternalStore(window.RadarResponsive.subscribe, window.RadarResponsive.isCompact);
  useSyncExternalStore(subscribeTheme, readTheme);
  if (!figure) {
    return <div className="empty-card">No hay gráfico disponible para este bloque.</div>;
  }

  const layout = (figure.layout as Partial<Plotly.Layout>) ?? {};
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string) => styles.getPropertyValue(name).trim();
  const responsiveLayout = window.RadarResponsive.chartLayout(layout, compact);
  const legend = responsiveLayout.legend ?? {};

  return (
    <Plot
      data={(figure.data as Plotly.Data[]) ?? []}
      layout={{
        ...responsiveLayout,
        legend: {
          ...legend,
          bgcolor: token("--color-primary-bg-alternative"),
          bordercolor: token("--color-primary-border"),
          font: { ...legend.font, color: token("--color-primary-text-main") },
          title: { ...legend.title, font: { ...legend.title?.font, color: token("--color-primary-text-main") } }
        },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        height
      }}
      config={{
        displayModeBar: false,
        responsive: true,
        scrollZoom: false
      }}
      className="plot"
      useResizeHandler
      style={{ width: "100%", height }}
    />
  );
}
