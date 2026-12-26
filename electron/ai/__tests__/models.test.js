import { describe, expect, it } from 'vitest';
import { groupByEffort, withEffort } from '../models.js';

const list = [
  { id: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
  { id: 'gemini-4-neon-xhigh', name: 'Gemini Neon (XHigh)' },
  { id: 'gemini-4-neon-medium', name: 'Gemini Neon (Medium)' },
  { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
  { id: 'claude-opus-5-5-low', name: 'Claude Opus 5.5 (Low)' },
];

describe('models that are listed once per effort', () => {
  const models = groupByEffort(list);

  it('become one model with its efforts in order', () => {
    expect(models).toEqual([
      { id: 'gemini-4-neon', name: 'Gemini Neon', efforts: ['medium', 'high', 'xhigh'], effort: 'medium' },
      { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low'], effort: 'low' },
    ]);
  });

  it('get back a name from the list', () => {
    for (const { id } of list) {
      const model = models.find((m) => id.startsWith(m.id));
      expect(withEffort(models, model.id, id.slice(model.id.length + 1))).toBe(id);
    }
    expect(withEffort(models, 'gemini-4-neon', '')).toBe('gemini-4-neon-medium');
    expect(withEffort(models, 'claude-opus-5-5', 'max')).toBe('claude-opus-5-5-low');
  });
});
