/* Shared presentation behaviour for the React and Apps Script shells. */
(function (global) {
  const compact = global.matchMedia('(max-width: 780px), (max-width: 960px) and (pointer: coarse)');
  function isCompact() { return compact.matches; }
  function subscribe(callback) {
    compact.addEventListener('change', callback);
    return () => compact.removeEventListener('change', callback);
  }
  function bindNavigation(nav) {
    const trigger = nav.querySelector('.nav-more');
    const secondary = nav.querySelector('.nav-secondary');
    const close = (restoreFocus = false) => {
      if (trigger.getAttribute('aria-expanded') !== 'true') return;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus && isCompact() && !trigger.classList.contains('hidden')) trigger.focus();
    };
    function click(event) {
      if (trigger.contains(event.target)) {
        trigger.setAttribute('aria-expanded', String(trigger.getAttribute('aria-expanded') !== 'true'));
      } else if (!secondary.contains(event.target) || event.target.closest('.nav-button')) {
        close(secondary.contains(event.target));
      }
    }
    function keydown(event) {
      if (event.key === 'Escape' && trigger.getAttribute('aria-expanded') === 'true') {
        event.preventDefault();
        close(true);
      }
    }
    const unsubscribe = subscribe(() => close());
    document.addEventListener('click', click);
    document.addEventListener('keydown', keydown);
    return () => {
      unsubscribe();
      document.removeEventListener('click', click);
      document.removeEventListener('keydown', keydown);
    };
  }
  // The projection may specify a fixed Plotly width/height. The host owns sizing;
  // axes and legends must be allowed to reserve space without clipping labels.
  function chartLayout(source, compactMode = isCompact()) {
    const layout = { ...(source || {}) };
    delete layout.width;
    delete layout.height;
    const axis = value => ({ ...(value || {}), automargin: true });
    return {
      ...layout,
      autosize: true,
      margin: { l: 36, r: 18, t: 30, b: 34, ...(layout.margin || {}), autoexpand: true },
      ...(layout.xaxis || layout.yaxis ? { xaxis: axis(layout.xaxis), yaxis: axis(layout.yaxis) } : {}),
      ...(compactMode && layout.showlegend !== false ? {
        legend: { ...(layout.legend || {}), orientation: 'h', x: 0, xanchor: 'left', y: -0.2, yanchor: 'top', font: { ...(layout.legend || {}).font, size: 12 } }
      } : {})
    };
  }
  global.RadarResponsive = { isCompact, subscribe, bindNavigation, chartLayout };
})(window);
