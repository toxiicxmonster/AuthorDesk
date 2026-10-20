import { AI_TASKS, buildMessages, VIVID_FOCUS } from '../src/ai/prompts';
import { worldContextFor } from '../src/ai/characterContext';
import type { ReferenceEntry } from '../src/domain/schema';

const vivid = AI_TASKS.find((t) => t.id === 'vivid')!;
const ref = (id: string, type: ReferenceEntry['type'], name: string, fields: Record<string, string> = {}, extra: Partial<ReferenceEntry> = {}) =>
  ({ id, type, name, aliases: [], fields, summary: '', archivedAt: null, ...extra }) as unknown as ReferenceEntry;

describe('More vivid', () => {
  it('lets the model add description, unlike the line editor, and keeps the tense', () => {
    const [system, user] = buildMessages(vivid, { text: 'She walked into the kitchen. It was old. She sat down at the table.' });
    expect(system.content).toContain('descriptive-writing coach');
    expect(system.content).not.toContain('Never add anything');
    expect(user.content).toContain('so the reader can build a clear picture');
    expect(user.content).toContain('whichever senses suit it best');
    expect(user.content).toContain('past tense');
    expect(user.content).toContain('numbered list');
  });

  it('brings out the chosen sense and passes the World notes as facts', () => {
    const [system, user] = buildMessages(vivid, {
      text: 'The tavern was busy.',
      sense: VIVID_FOCUS[2],
      world: [{ name: 'The Gull', aliases: [], notes: { 'Sights, sounds, smells': 'Fish stew, pipe smoke, a fiddler' } }],
    });
    expect(user.content).toContain('Bring out mainly sounds and smells.');
    expect(system.content).toContain('World notes');
    expect(system.content).toContain('Fish stew, pipe smoke, a fiddler');
  });

  it('picks the scene location and the people, places and things the passage names', () => {
    const refs = [
      ref('l1', 'location', 'Gull Point Light', { sensory: 'Salt, kerosene, the lamp ticking' }),
      ref('l2', 'location', 'Saltmouth Harbour'),
      ref('c1', 'character', 'Mara Quill', { appearance: 'Freckled, salt-stiff braid' }),
      ref('g1', 'glossary', 'Mara'),
      ref('c2', 'character', 'Tobias Wren', {}, { archivedAt: '2026-01-01T00:00:00.000Z' }),
    ];
    const world = worldContextFor('Mara climbed the stairs. Tobias waited below.', refs, 'l1');
    expect(world.map((w) => w.name)).toEqual(['Gull Point Light', 'Mara Quill']);
    expect(world[0].notes['Sights, sounds, smells']).toBe('Salt, kerosene, the lamp ticking');
  });
});
