import { useId, useLayoutEffect, useRef } from "react";
import "../lib/marketAssets.js";
import "../lib/radarFilters.js";

export type FilterField = {
  name: string;
  label: string;
  options: { value: string; label: string }[];
  multiple?: boolean;
  input?: "search";
  hidden?: boolean;
};

type Props = {
  fields: FilterField[];
  applied: RadarFilterValues;
  initial: RadarFilterValues;
  all: RadarFilterValues;
  onChange: (values: RadarFilterValues, action?: string) => void;
  alwaysChips?: string[];
  excludeWhen?: RadarFilterExclusions;
  disabled?: boolean;
  hideAll?: boolean;
};

// Market Pulse owns the drawer, searchable selects, keyboard interaction and chips.
// This adapter owns only React lifecycle and the application-specific query state.
export function DashboardFilters(props: Props) {
  const id = `radar-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const controller = useRef<RadarFilterController | null>(null);
  const schema = props.fields.map(field => `${field.name}:${field.label}:${Boolean(field.multiple)}:${field.input ?? "select"}`).join("|");

  function syncFields() {
    const root = host.current;
    if (!root) return;
    for (const field of latest.current.fields) {
      const input = root.querySelector<HTMLInputElement>(`input[name="${field.name}"]`);
      if (input) {
        const label = input.closest<HTMLLabelElement>(".filter-field");
        if (label) label.hidden = Boolean(field.hidden);
        input.value = String(latest.current.applied[field.name] ?? "");
        input.disabled = Boolean(field.hidden);
        continue;
      }
      const select = root.querySelector<HTMLSelectElement>(`select[name="${field.name}"]`);
      if (!select) continue;
      const label = select.closest<HTMLLabelElement>(".filter-field");
      if (label) label.hidden = Boolean(field.hidden);
      const current = latest.current.applied[field.name];
      const selected = Array.isArray(current) ? current : [current ?? ""];
      const options = [...field.options];
      // A filter remains selected when visiting a country in which its value is absent.
      for (const value of selected) {
        if (value && !options.some(option => option.value === value)) options.push({ value, label: value });
      }
      select.replaceChildren(...options.map(option => new Option(option.label, option.value, false, selected.includes(option.value))));
      if (!field.multiple) select.value = String(current ?? "");
      select.disabled = Boolean(field.hidden);
    }
  }

  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    const form = document.createElement("form");
    form.className = "filter-panel";
    form.hidden = true;
    for (const field of latest.current.fields) {
      const label = document.createElement("label");
      label.className = "filter-field";
      label.append(document.createTextNode(field.label));
      const select = field.input ? document.createElement("input") : document.createElement("select");
      if (select instanceof HTMLInputElement) select.type = field.input ?? "text";
      select.id = `${id}-${field.name}`;
      select.name = field.name;
      select.multiple = Boolean(field.multiple);
      label.htmlFor = select.id;
      label.append(select);
      form.append(label);
    }
    root.replaceChildren(form);
    syncFields();
    controller.current = window.RadarFilters.create(root, {
      applied: () => latest.current.applied,
      initial: () => latest.current.initial,
      all: () => latest.current.all,
      commit: (values, action) => latest.current.onChange(values, action),
      prepare: syncFields,
      choose: (_key, selected, value) => selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value],
      alwaysChips: latest.current.alwaysChips,
      excludeWhen: latest.current.excludeWhen
    });
    return () => {
      controller.current?.close();
      controller.current = null;
      root.replaceChildren();
    };
  }, [schema, id]);

  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    // Do not overwrite an unapplied draft when data or query state is refreshed.
    if (!root.querySelector("dialog")?.open) {
      syncFields();
      controller.current?.refresh();
    }
    controller.current?.render();
    controller.current?.enable(!props.disabled);
    const clear = root.querySelector<HTMLButtonElement>("[data-all]");
    if (clear) clear.hidden = Boolean(props.hideAll);
  });

  return <div id={id} ref={host} className="radar-filters" />;
}
