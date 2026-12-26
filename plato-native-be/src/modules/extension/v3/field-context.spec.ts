import {
  describeField,
  fieldQuestion,
  humanize,
  labelOf,
  rulesFor,
  treeContext,
} from './field-context';
import { placeholderQuestions, suspectFills } from './review';
import { groupQuestions, give, questionKey } from '../round-questions';

// A field question showed `What should Plato enter for ""?` on a live run (26 Dec): the field had no label.
const TREE = [
  'heading "Work experience" [ref_1]',
  'textbox "Current employer" required value="Acme" [ref_2]',
  'text "Notice period" [ref_3]',
  'spinbutton "" required [ref_4]',
  'heading "About you" [ref_5]',
  'textbox "*" required [ref_6]',
  'combobox "Select…" required options: Cairo | Giza | Alexandria [ref_7]',
  'textbox "q_88231" [ref_8]',
  'textbox "salary_expectation" [ref_9]',
  'button "Next" [ref_10]',
].join('\n');

const noEmpty = (o: object) => {
  for (const v of Object.values(o).flat())
    if (typeof v === 'string')
      expect(v.includes('""') || !v.trim()).toBe(false);
};

describe('field names', () => {
  it('a junk name is no name; an identifier is read as words', () => {
    for (const junk of [
      '',
      '   ',
      '*',
      ':',
      '"',
      'ref_12',
      'the field ref_4',
      'Select…',
      'Please select',
      'q_88231',
      'input-7',
      '12345',
    ])
      expect(labelOf(junk)).toBe('');
    expect(labelOf('salary_expectation')).toBe('Salary expectation');
    expect(labelOf('noticePeriod')).toBe('Notice period');
    expect(labelOf('LinkedIn')).toBe('LinkedIn');
    expect(labelOf('E-mail')).toBe('E-mail');
    expect(labelOf('First name *')).toBe('First name');
    expect(humanize('answers[3].value')).toBe('Answers value');
  });
});

describe('treeContext', () => {
  const ctx = treeContext(TREE);
  it('an unnamed field is described by its heading, the text before it, its kind and choices', () => {
    expect(ctx.ref_4).toMatchObject({
      role: 'spinbutton',
      section: 'Work experience',
      before: 'Notice period',
      name: 'unnamed number box after "Notice period"',
    });
    expect(ctx.ref_6).toMatchObject({
      section: 'About you',
      name: 'unnamed box under "About you"',
    });
    expect(ctx.ref_7.options).toEqual(['Cairo', 'Giza', 'Alexandria']);
    expect(ctx.ref_2.name).toBeUndefined(); // named fields keep their own name
  });
  it('two unnamed fields with the same surroundings never share a name', () => {
    const c = treeContext(
      'heading "Links" [ref_1]\ntextbox "" [ref_2]\ntextbox "" [ref_3]',
    );
    expect(c.ref_2.name).not.toBe(c.ref_3.name);
  });
});

describe('describeField / fieldQuestion', () => {
  const ctx = treeContext(TREE);
  it('an unnamed field: an explanation from its neighbours, never ""', () => {
    const q = fieldQuestion('', ctx.ref_4, { step: 'Experience', page: 2 });
    expect(q.label).toBe(
      'What should Plato enter in the unnamed number box right after "Notice period"?',
    );
    expect(q.place).toBe(
      'A required number box with no name, under "Work experience", right after "Notice period", on the "Experience" page. It takes a number.',
    );
    expect(q.solo).toBe(true);
    expect(`${q.label} ${q.why} ${q.place}`).not.toContain('""');
  });
  it('a list with no name lists its choices', () => {
    expect(describeField('Select…', ctx.ref_7)).toContain(
      'Its choices: Cairo, Giza, Alexandria.',
    );
  });
  it('nothing known at all: still words, and the picture is pointed to', () => {
    expect(describeField('')).toBe(
      'An unnamed required field on the form. The picture shows where it is.',
    );
    expect(fieldQuestion('', {}, { page: 3 }).label).toBe(
      'What should Plato enter in the unnamed field on step 3 of the form?',
    );
  });
  it('a named field keeps its question and gets its place', () => {
    const q = fieldQuestion(
      'Middle name',
      { role: 'textbox', section: 'About you' },
      { step: 'final page' },
    );
    expect(q.label).toBe('What should Plato enter for "Middle name"?');
    expect(q.place).toBe(
      'The "Middle name" box, under "About you", on the last page of the form.',
    );
    expect(q.solo).toBe(false);
  });
});

describe('the question at the end of a batch', () => {
  const ctx = treeContext(TREE);
  it('a "Pending" typed into an unnamed box is asked with words, not ""', () => {
    const typed = suspectFills(
      [{ ref: 'ref_4', label: '', value: 'Pending', ctx: ctx.ref_4 }],
      [],
    );
    expect(typed[0]).toMatchObject({
      label: 'unnamed number box after "Notice period"',
      ref: 'ref_4',
      source: 'placeholder',
    });
    const [q] = placeholderQuestions([typed[0].label], [], typed, () => ({
      ctx: ctx.ref_4,
      step: 'Experience',
      page: 2,
      shot: 'a'.repeat(24),
    }));
    expect(q.label).toBe(
      'What should Plato enter in the unnamed number box right after "Notice period"?',
    );
    expect(q.place).toContain('under "Work experience"');
    expect(q).toMatchObject({
      solo: true,
      shot: 'a'.repeat(24),
      fields: [typed[0].label],
    });
    noEmpty(q);
  });
  it('no context at all (an older session): still never ""', () => {
    const typed = suspectFills(
      [{ ref: 'ref_9', label: '', value: 'Pending' }],
      [],
    );
    const [q] = placeholderQuestions([typed[0].label], [], typed);
    expect(q.label).not.toContain('""');
    expect(q.place).toBeTruthy();
  });
});

describe('grouping across jobs', () => {
  const ask = (label: string, solo?: boolean) => ({
    waiting: {
      kind: 'ask' as const,
      text: 't',
      questions: [{ id: 'field1', label, type: 'text', ...(solo && { solo }) }],
    },
  });
  it('two unnamed fields of two jobs are two questions, however alike their words', () => {
    const label =
      'What should Plato enter in the unnamed box right after "Notice period"?';
    const groups = groupQuestions([
      { id: 'a'.repeat(24), ...ask(label, true) },
      { id: 'b'.repeat(24), ...ask(label, true) },
    ]);
    expect(groups).toHaveLength(2);
    // one answer reaches only its own form
    const [g] = groups;
    expect(
      give(ask(label, true).waiting, g.key, '30', null, 'a'.repeat(24)),
    ).not.toBeNull();
    expect(
      give(ask(label, true).waiting, g.key, '30', null, 'b'.repeat(24)),
    ).toBeNull();
  });
  it('a named question asked by two jobs is still asked once', () => {
    const groups = groupQuestions([
      { id: 'a'.repeat(24), ...ask('Notice period?') },
      { id: 'b'.repeat(24), ...ask('Notice period?') },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].asked).toHaveLength(2);
    expect(questionKey({ label: 'Notice period?', type: 'text' })).toBe(
      groups[0].key,
    );
  });
});

describe('what a field accepts', () => {
  it('read from the page tree, else from its name', () => {
    const c = treeContext(
      'spinbutton "Years" required min="0" max="50" [ref_1]\ntextbox "Start" input=date min="2026-12-26" [ref_2]\ntextbox "Bio" maxlength=200 [ref_3]',
    );
    expect(c.ref_1.rules).toEqual({ input: 'number', min: '0', max: '50' });
    expect(c.ref_2.rules).toEqual({ input: 'date', min: '2026-12-26' });
    expect(c.ref_3.rules).toEqual({ maxLength: 200 });
    expect(rulesFor('Work email', {})).toEqual({ input: 'email' });
    expect(rulesFor('Bio', c.ref_3)).toEqual({ maxLength: 200 });
    expect(rulesFor('Bio')).toBeUndefined();
  });
});
