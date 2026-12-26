/** From least to most thinking. The programs share these names; one they do not is left out. */
export const EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

export const known = (efforts) => EFFORTS.filter((e) => efforts?.includes(e));

/**
 * Antigravity lists every model once per effort: "gemini-4-neon-high", "Gemini Neon (High)".
 * This makes one model of them, with the efforts to choose from.
 */
export function groupByEffort(list) {
  const models = [];
  for (const { id, name } of list) {
    const [, base, effort] = /^(.+)-([a-z]+)$/.exec(id) ?? [];
    if (!EFFORTS.includes(effort)) {
      models.push({ id, name });
      continue;
    }
    const found = models.find((m) => m.id === base && m.efforts);
    if (found) found.efforts.push(effort);
    else models.push({ id: base, name: name.replace(/\s*\([^()]*\)$/, ''), efforts: [effort] });
  }
  for (const m of models) {
    if (!m.efforts) continue;
    m.efforts = known(m.efforts);
    m.effort = m.efforts.includes('medium') ? 'medium' : m.efforts[0];
  }
  return models;
}

/** The name the program itself uses for a grouped model with this effort. */
export function withEffort(models, id, effort) {
  const model = models.find((m) => m.id === id);
  return model?.efforts ? `${id}-${model.efforts.includes(effort) ? effort : model.effort}` : id;
}
