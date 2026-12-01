import createPlotlyComponent from "react-plotly.js/factory";
import Plotly from "plotly.js-basic-dist-min";
import { useSyncExternalStore } from "react";
import "../lib/responsive.js";

const Plot = createPlotlyComponent(Plotly);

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
  if (!figure) {
    return <div className="empty-card">No hay gráfico disponible para este bloque.</div>;
  }

  const layout = (figure.layout as Partial<Plotly.Layout>) ?? {};

  return (
    <Plot
      data={(figure.data as Plotly.Data[]) ?? []}
      layout={{
        ...window.RadarResponsive.chartLayout(layout, compact),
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
