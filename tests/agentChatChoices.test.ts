import { describe, expect, it } from 'vitest';
import { parseAgentChatChoices } from '../src/shared/agentChatChoices';

const choices = [
  { label: '전체 길이 유지', message: '전체 길이를 유지하면서 스타일만 입혀 주세요.' },
  { label: '하이라이트로 줄이기', message: '하이라이트로 줄이고 싶어요. 목표 길이를 정하는 걸 도와주세요.' }
];
const response = (value: unknown, prefix = '어떤 방식으로 편집할까요?') => `${prefix}\n\n\`\`\`openscene-choices\n${JSON.stringify(value)}\n\`\`\``;

describe('assistant reply choice contract', () => {
  it('extracts bounded model-authored Korean replies without guessing a duration', () => {
    expect(parseAgentChatChoices(response({ choices }))).toEqual({ text: '어떤 방식으로 편집할까요?', choices });
  });

  it('preserves ordinary proposals rather than guessing actions from prose', () => {
    const text = '전체 길이를 유지할까요, 하이라이트로 줄일까요?';
    expect(parseAgentChatChoices(text)).toEqual({ text, choices: [] });
  });

  it.each([
    { choices: [] }, { choices: choices.slice(0, 1) }, { choices: Array(5).fill(choices[0]) },
    { choices: [choices[0], choices[0]] },
    { choices: [choices[0], { label: ' ', message: 'x' }] },
    { choices: [choices[0], { label: 'a'.repeat(81), message: 'x' }] },
    { choices: [choices[0], { label: 'Short', message: 'x'.repeat(2001) }] },
    { choices: [choices[0], { label: 'Short', message: 'Reply', tool: 'approve' }] },
    { choices, approve: true }
  ])('fails closed for malformed or oversized actions: %j', value => {
    const text = response(value);
    expect(parseAgentChatChoices(text)).toEqual({ text, choices: [] });
  });

  it('does not activate embedded, nested, incomplete or multiple choice blocks', () => {
    for (const text of [response({ choices }) + '\nMore text', response({ choices }) + '\n' + response({ choices }),
      '```markdown\n' + response({ choices }) + '\n```', response({ choices }).slice(0, -3),
      '```openscene-choices\nnot json\n```', response({ choices }, '')]) {
      expect(parseAgentChatChoices(text)).toEqual({ text, choices: [] });
    }
  });

  it('never turns indented Markdown list examples into send actions', () => {
    const payload = JSON.stringify({ choices });
    for (const indent of [' ', '  ', '   ']) {
      const text = `- Example only:\n\n${indent}\`\`\`openscene-choices\n${indent}${payload}\n${indent}\`\`\``;
      expect(parseAgentChatChoices(text)).toEqual({ text, choices: [] });
    }
  });
});

it('accepts an optional concise question title while rejecting invalid titles', () => {
  expect(parseAgentChatChoices(response({ question: '어느 길이로 편집할까요?', choices }))).toEqual({ text: '어떤 방식으로 편집할까요?', question: '어느 길이로 편집할까요?', choices });
  for (const question of ['', 'x'.repeat(301), 'bad\nheading', 42]) {
    const text = response({ question, choices });
    expect(parseAgentChatChoices(text)).toEqual({ text, choices: [] });
  }
});
