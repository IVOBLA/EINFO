export function buildScenarioControl({
  worldNow,
  worldDelta,
  forecast,
  activeEffects,
  taskDeltaSummary,
  budgets,
  llmProtokollMin,
  llmProtokollMax
}) {
  const constraints = [
    "Erfinde keine Weltmesswerte. Verwende nur WORLD_NOW/DELTA.",
    "Neue Effekte nur, wenn TASK_DELTA_SUMMARY nicht leer ist.",
    "Ausgabeformat: JSON mit Feld operations. Optional user_effects[].",
    `LLM_PROTOKOLL_MIN: ${llmProtokollMin}`,
    `LLM_PROTOKOLL_MAX: ${llmProtokollMax}`,
    "Antworten auf offene Rückfragen MUESSEN bezugNr setzen. Zusaetzliche Protokolle ohne bezugNr auf LLM_PROTOKOLL_MAX begrenzen."
  ];
  return [
    `WORLD_NOW: ${JSON.stringify(worldNow)}`,
    `WORLD_DELTA: ${JSON.stringify(worldDelta)}`,
    `WORLD_FORECAST: ${JSON.stringify(forecast)}`,
    `ACTIVE_EFFECTS: ${JSON.stringify(activeEffects)}`,
    `TASK_DELTA_SUMMARY: ${JSON.stringify(taskDeltaSummary)}`,
    `ACTION_BUDGET: ${JSON.stringify(budgets)}`,
    "CONSTRAINTS:",
    ...constraints.map((line) => `- ${line}`)
  ].join("\n");
}
