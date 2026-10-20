import { REFERENCE_TEMPLATES } from '../domain/referenceTemplates';
import type { ReferenceEntry } from '../domain/schema';
import type { CharacterContext } from './prompts';

export const CHARACTER_FIELD_LABELS: Record<string, string> = Object.fromEntries(REFERENCE_TEMPLATES.character.map((f) => [f.key, f.label]));

/** Listed characters named in the text (full name, any part of it, or an alias). */
export function charactersIn(text: string, refs: readonly ReferenceEntry[]): ReferenceEntry[] {
  return refs.filter((r) =>
    [r.name, ...r.aliases]
      .flatMap((n) => [n, ...n.split(/\s+/).filter((p) => p.length >= 3)])
      .some((n) => new RegExp(`(?<![\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'u').test(text)),
  );
}

/** A character's reference entry as read-only notes for the model. */
export function toCharacterContext(r: ReferenceEntry): CharacterContext {
  const notes: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.fields)) if (v?.trim()) notes[CHARACTER_FIELD_LABELS[k] ?? k] = v;
  if (r.summary?.trim()) notes.Summary = r.summary;
  return { name: r.name, aliases: r.aliases, notes };
}

/** Kinds of World entry that describe something the reader can picture (for "More vivid"). */
const PICTURABLE = new Set(['character', 'location', 'item', 'faction', 'species']);

/**
 * World entries for "More vivid": the scene's location, plus the people, places and things named in the passage
 * (or the paragraphs around it), with their notes trimmed so the prompt stays small.
 */
export function worldContextFor(text: string, refs: readonly ReferenceEntry[], locationId?: string | null): CharacterContext[] {
  const live = refs.filter((r) => !r.archivedAt && PICTURABLE.has(r.type));
  const named = charactersIn(text, live);
  const place = locationId ? live.find((r) => r.id === locationId) : undefined;
  const picked = place && !named.includes(place) ? [place, ...named] : named;
  return picked.slice(0, 8).map((r) => {
    const labels = Object.fromEntries((REFERENCE_TEMPLATES[r.type] ?? []).map((f) => [f.key, f.label]));
    const notes: Record<string, string> = {};
    if (r.summary?.trim()) notes.Summary = r.summary.slice(0, 300);
    for (const [k, v] of Object.entries(r.fields)) if (v?.trim()) notes[labels[k] ?? k] = v.slice(0, 300);
    return { name: r.name, aliases: r.aliases, notes };
  });
}
