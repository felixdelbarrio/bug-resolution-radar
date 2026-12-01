# Theming

## Objective

Mantener una identidad visual consistente entre modo claro/oscuro sin estilos dispersos ni hardcodes no trazables.

## Theme Tokens

La fuente canónica de los tokens del navegador (desktop y WebApp) es
`frontend/src/styles/design-system.css`, basada en Market Pulse. Incluye los
roles semánticos, modo claro/oscuro, retícula, tipografía y componentes comunes.

- Superficies: `--color-primary-bg-alternative`, `--color-primary-bg-surface`.
- Texto: `--color-primary-text-main`, `--color-primary-text-secondary`.
- Bordes: `--color-primary-border`.
- Navegación y acciones: `--color-primary-bg-main`, `--color-primary-bg-action`,
  `--color-primary-bg-action-pressed`.
- Estados/prioridades y gráficos: `--signal-status-*`, `--signal-priority-*`,
  `--chart-series-*`.

Benton Sans es la tipografía funcional y Tiempos Headline se reserva para los
encabezados. La retícula web usa pasos de 8 px, gutter de 24 px, ancho máximo de
1360 px y radios de 16 px (contenedor) y 8 px (componente).

Responsabilidades:
- `frontend/src/styles/app.css`: fuentes y estilos específicos del escritorio.
- `apps-script/DesignSystem.html`: salida generada de `design-system.css`.
- `apps-script/Views.html`: estilos específicos de vistas WebApp, incluido el
  estado de operación durante la importación de snapshots.
- `apps-script/Responsive.html`: ajustes responsive específicos de la WebApp.
- `src/bug_resolution_radar/theme/design_tokens.py` y
  `src/bug_resolution_radar/theme/semantic_colors.py`: paleta de gráficos y
  exportaciones generados en Python, no variables CSS del navegador.

Los módulos compartidos de identidad y filtros (`marketAssets.js` y
`radarFilters.js`) se sincronizan con los HTML de Apps Script mediante
`scripts/sync_market_design.mjs`. No editar manualmente las salidas generadas.
Ejecutar `node scripts/sync_market_design.mjs` al cambiar la fuente y
`node scripts/sync_market_design.mjs --check` para detectar divergencias.

Las reglas CSS deben consumir tokens semánticos, no colores literales salvo
justificación explícita. Mantener el contraste de textos, chips y gráficos.

## Plotly Rules

Aplicación de tema:
- `apply_plotly_bbva(...)` en `src/bug_resolution_radar/theme/plotly_style.py`

Criterios:
- Títulos y leyendas sin ruido visual.
- Colores semánticos estables (estado/prioridad).
- Margen y tipografía homogéneos para API, frontend y PPT.

## React Integration

- `/api/bootstrap` entrega la preferencia `theme`; los tokens del navegador no
  forman parte de la respuesta HTTP. La SPA aplica el tema al documento y
  persiste la preferencia en settings.
- `frontend/src/lib/semanticColors.ts` resuelve los colores de estados y
  prioridades mediante las variables CSS compartidas.

## Select/Popover Rules

Los filtros se implementan en `frontend/src/lib/radarFilters.js` y se estilizan
mediante `frontend/src/styles/design-system.css`. Se distingue el borrador del
filtro aplicado: cerrar el diálogo no aplica cambios. Las selecciones de lectura
(Insights) y gráfico (Tendencias) se mantienen al navegar; la restauración de
filtros iniciales es explícita. El cambio de país conserva las selecciones
compatibles con el nuevo ámbito. La WebApp consume únicamente las variantes
materializadas y autorizadas.

## Safe Customization Checklist

Antes de mergear cambios visuales:
1. Revisar modo claro y oscuro, chips, gráficos y exportaciones.
2. Verificar los módulos compartidos con `node scripts/sync_market_design.mjs --check`.
3. Ejecutar `npm --prefix frontend run build` y `make CI`.
4. Comprobar la WebApp en Chromium, incluidos filtros, permisos y tamaños de pantalla,
   con `pytest -q tests/test_webapp_market_design.py` (requiere Playwright y Chromium).
