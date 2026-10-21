import { describe, expect, it } from 'vitest';
import { findTenseSlips, narrationVerbs, tenseSlipMessage, toPast } from '../src/proofreading/tense';

const past = [
  'I stepped out of the room into the hallway.',
  'I stared at the wall and pressed my hand to my lips.',
  'She sighed. I clutched my phone tighter.',
  'He tightened his grip on the controller.',
  'I lowered my phone and wiped my face.',
  'I nodded. I sat down.',
];

describe('tense slips', () => {
  it('marks where a present-tense stretch starts in a past-tense scene', () => {
    const texts = [...past, 'I quietly reach for the knob and turn it. I change into some clothes.', 'I got in the Jeep and drove.'];
    const slips = findTenseSlips(texts);
    expect(slips).toHaveLength(1);
    expect(slips[0]).toMatchObject({ block: 6, word: 'reach', tense: 'present', main: 'past', run: 2, replacement: 'reached' });
    expect(tenseSlipMessage(slips[0])).toContain('mostly told in the past tense');
  });

  it('ignores dialogue, text messages and outline notes', () => {
    const texts = [...past, '"I want some peace and quiet," he snapped. "I am trying to hear my game."', 'Me: Hey, I love you! I miss you.', '- Finn helps her clean up'];
    expect(findTenseSlips(texts)).toEqual([]);
  });

  it('reads character names as subjects but not place names', () => {
    const v = narrationVerbs(['Jace snapped at me. The Book Shop sits on the corner. Finn picks up a box.'], ['Jace Kensington', 'The Book Shop', 'Finn Callahan']);
    expect(v.map((x) => [x.word, x.tense])).toEqual([
      ['snapped', 'past'],
      ['picks', 'present'],
    ]);
  });

  it('says nothing when the tense is evenly mixed or the scene is short', () => {
    expect(findTenseSlips(['I walked in. I sit down.'])).toEqual([]);
    expect(findTenseSlips(past)).toEqual([]);
  });

  it('flags a past slip in a present-tense scene without guessing a fix', () => {
    const present = ['I walk in. I sit down and I wait.', 'She smiles at me. He laughs. I look away.', 'I breathe out.', 'I stood up.', 'I open the door.'];
    const slips = findTenseSlips(present);
    expect(slips.map((s) => [s.word, s.replacement])).toEqual([['stood', null]]);
  });

  it('puts verbs into the past', () => {
    expect(['rub', 'reach', 'picks', 'tries', 'is', 'hold', 'arrive', 'open', 'watches', 'Make'].map((w) => toPast(w, /s$/.test(w)))).toEqual([
      'rubbed', 'reached', 'picked', 'tried', 'was', 'held', 'arrived', 'opened', 'watched', 'Made',
    ]);
  });
});

describe('confused tense and sections', () => {
  // A memory told in the past that keeps jumping into the present (the shape of a real chapter, made-up words).
  const jumping = [
    ...past,
    'I hold back tears as the ringing stops. I get up.',
    'I stared at the phone. I waited.',
    'I open our messages and I send a text.',
    'I lowered my phone. She was my grandma.',
  ];

  it('marks a stretch that keeps jumping between tenses as one confused-tense stretch, not verb by verb', async () => {
    const { checkTense, mixedTenseMessage } = await import('../src/proofreading/tense');
    const { slips, mixed } = checkTense(jumping);
    expect(slips).toEqual([]);
    expect(mixed).toHaveLength(1);
    expect(mixed[0]).toMatchObject({ first: 6, last: 8, main: 'past' });
    expect(mixed[0].present).toEqual(['hold', 'get', 'open', 'send']);
    expect(mixedTenseMessage(mixed[0])).toMatch(/keeps jumping between the past tense \(“stepped”.*\) and the present tense \(“hold”, “get”, “open”, “send”\)/);
  });

  it('judges each section between page breaks on its own', async () => {
    const { checkTense } = await import('../src/proofreading/tense');
    const presentOpening = ['I sit by the window. I watch the rain. I think about that day. I hate it. I wait. I breathe. I count. I listen.'];
    // A present-tense opening, a page break (rule: section starts at block 1, or a "* * *" paragraph), then a past memory.
    expect(checkTense([...presentOpening, ...past], [], [1])).toEqual({ slips: [], mixed: [] });
    expect(checkTense([...presentOpening, '* * *', ...past])).toEqual({ slips: [], mixed: [] });
    // As one section, the present opening would be a slip.
    expect(checkTense([...presentOpening, ...past, ...past]).slips).toHaveLength(1);
  });
});

describe('tense slips and the AI Editor', () => {
  it('asks the AI to put the sentence back in the scene’s tense, not keep the slip', async () => {
    const { aiTaskForMark } = await import('../src/ai/markTask');
    const { buildMessages, AI_TASKS } = await import('../src/ai/prompts');
    const pick = aiTaskForMark({ ruleId: 'tense-shift', category: 'grammar', original: 'reach', data: { toTense: 'past' } });
    expect(pick).toEqual({ task: 'tense', focus: 'reach', toTense: 'past' });
    const m = buildMessages(AI_TASKS.find((t) => t.id === pick!.task)!, { text: 'I quietly reach for the knob.', focus: 'reach', toTense: 'past' });
    expect(m[1].content).toContain('slipped out of it');
    expect(m[1].content).toContain('into the past tense');
    expect(m[1].content).not.toContain('Keep it in the present tense');
    expect(m[0].content).not.toContain('voice, tense,');
  });
});

describe('Change tense', () => {
  it('retells a passage in the past, present or future tense, leaving dialogue alone', async () => {
    const { buildMessages, AI_TASKS, TENSES, maxTokensFor } = await import('../src/ai/prompts');
    const tense = AI_TASKS.find((t) => t.id === 'tense')!;
    const text = 'She walked to the door. “I’m going,” she said.';
    for (const to of TENSES) {
      const [system, user] = buildMessages(tense, { text, toTense: to });
      expect(user.content).toContain(`Retell the passage in the ${to} tense`);
      expect(user.content).toContain('inside quotation marks exactly as they are');
      expect(user.content).not.toContain('slipped out');
      expect(user.content).not.toContain('Keep it in the past tense');
      expect(system.content).not.toContain('voice, tense,');
    }
    expect(buildMessages(tense, { text, toTense: 'future' })[1].content).toContain('“I will reach”');
    // The model sometimes changes the tense inside the quotes too, and copies the """ marks: the dialogue goes back as written.
    const { bestOf } = await import('../src/ai/markRewrite');
    const original = '"I want some peace, Winnie." He tightened his grip. "Is that too much?"';
    const answer = '""""I wanted some peace, Winnie." He tightens his grip. "Was that too much?""""';
    expect(bestOf(tense, answer, original, null)).toBe('"I want some peace, Winnie." He tightens his grip. "Is that too much?"');
    expect(bestOf(tense, '"I want some peace." He tightens his grip. "Is that too much?', original.replace(', Winnie', ''), null)).toBe('"I want some peace." He tightens his grip. "Is that too much?"');
    // The future tense adds words, so it gets a little more room than a plain one-version edit.
    expect(maxTokensFor(tense, 300)).toBeGreaterThan(maxTokensFor(AI_TASKS.find((t) => t.id === 'grammar')!, 300));
  });
});
