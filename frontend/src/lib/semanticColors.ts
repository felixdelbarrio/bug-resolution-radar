import type { CSSProperties } from "react";

type SemanticConfig = {
  statusByKey: Record<string, string>;
  priorityByKey: Record<string, string>;
  neutral: string;
  goalAccent: string;
  goalSurface: string;
};

const SEMANTIC_CONFIG: SemanticConfig = {
  statusByKey: {
    new: "var(--signal-status-intake)",
    ready: "var(--signal-status-intake)",
    analysing: "var(--signal-status-intake)",
    blocked: "var(--signal-status-intake)",
    "en progreso": "var(--signal-status-progress)",
    "in progress": "var(--signal-status-progress)",
    "to rework": "var(--signal-status-progress)",
    rework: "var(--signal-status-progress)",
    test: "var(--signal-status-progress)",
    "ready to verify": "var(--signal-status-progress)",
    accepted: "var(--signal-status-accepted)",
    "ready to deploy": "var(--signal-status-accepted)",
    deployed: "var(--signal-status-deployed)",
    closed: "var(--signal-priority-lowest)",
    resolved: "var(--signal-priority-lowest)",
    done: "var(--signal-priority-lowest)",
    open: "var(--signal-status-open)",
    created: "var(--signal-status-intake)"
  },
  priorityByKey: {
    "supone un impedimento": "var(--signal-priority-highest)",
    highest: "var(--signal-priority-highest)",
    high: "var(--signal-priority-high)",
    medium: "var(--signal-priority-medium)",
    low: "var(--signal-priority-low)",
    lowest: "var(--signal-priority-lowest)"
  },
  neutral: "var(--signal-neutral)",
  goalAccent: "var(--signal-goal-accent)",
  goalSurface: "var(--signal-goal-surface)"
};

function normalizeSemanticToken(value: string) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .replace(/\s+/g, " ");
}

function colorWithAlpha(color: string, alpha: number) {
  const source = String(color || "").trim() || SEMANTIC_CONFIG.neutral;
  const token = source.replace(/^#/, "");
  const boundedAlpha = Math.min(1, Math.max(0, alpha));
  if (/^[0-9a-fA-F]{6}$/.test(token)) {
    const r = Number.parseInt(token.slice(0, 2), 16);
    const g = Number.parseInt(token.slice(2, 4), 16);
    const b = Number.parseInt(token.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${boundedAlpha})`;
  }
  return `color-mix(in srgb, ${source} ${boundedAlpha * 100}%, transparent)`;
}

function chipPalette(color: string) {
  const normalized = String(color || "").trim().toUpperCase();
  const goalAccent = SEMANTIC_CONFIG.goalAccent.toUpperCase();
  if (normalized === goalAccent) {
    return {
      color: SEMANTIC_CONFIG.goalAccent,
      borderColor: colorWithAlpha(SEMANTIC_CONFIG.goalAccent, 0.64),
      backgroundColor: SEMANTIC_CONFIG.goalSurface
    };
  }
  return {
    color,
    borderColor: colorWithAlpha(color, 0.62),
    backgroundColor: colorWithAlpha(color, 0.16)
  };
}

export function statusColor(status: string) {
  return (
    SEMANTIC_CONFIG.statusByKey[normalizeSemanticToken(status)] ?? SEMANTIC_CONFIG.neutral
  );
}

export function priorityColor(priority: string) {
  return (
    SEMANTIC_CONFIG.priorityByKey[normalizeSemanticToken(priority)] ?? SEMANTIC_CONFIG.neutral
  );
}

export function semanticChipStyle(
  value: string,
  kind: "status" | "priority"
): CSSProperties {
  const color = kind === "priority" ? priorityColor(value) : statusColor(value);
  const palette = chipPalette(color);
  return {
    color: palette.color,
    borderColor: palette.borderColor,
    backgroundColor: palette.backgroundColor
  };
}

export function neutralChipStyle(fontSize = "0.8rem"): CSSProperties {
  return {
    color: "var(--color-primary-text-secondary)",
    borderColor: "var(--color-primary-border)",
    background:
      "color-mix(in srgb, var(--color-primary-bg-alternative) 86%, var(--color-primary-bg-surface))",
    fontSize
  };
}

export function kanbanHeaderStyle(status: string, active: boolean): CSSProperties {
  const color = statusColor(status);
  return {
    color,
    borderColor: colorWithAlpha(color, active ? 0.72 : 0.45),
    backgroundColor: colorWithAlpha(color, active ? 0.2 : 0.12),
    boxShadow: active ? `0 0 0 3px ${colorWithAlpha(color, 0.18)}` : "none"
  };
}

export function semanticButtonStyle(
  value: string,
  kind: "status" | "priority",
  active: boolean
): CSSProperties {
  const color = kind === "priority" ? priorityColor(value) : statusColor(value);
  return {
    color,
    borderColor: colorWithAlpha(color, active ? 0.72 : 0.45),
    backgroundColor: colorWithAlpha(color, active ? 0.2 : 0.12),
    boxShadow: active ? `0 0 0 3px ${colorWithAlpha(color, 0.16)}` : "none"
  };
}
