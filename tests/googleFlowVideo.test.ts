import { expect, it } from 'vitest';
import { flowChromeProjectUrl } from '../src/main/googleFlowChrome';
const flowId = '11111111-2222-4333-a444-555555555555';
const flowLink = `https://flow.google.com/project/${flowId}`;

it('accepts a real Flow project URL and excludes browser navigation supplied by the model', () => {
  expect(flowChromeProjectUrl(`https://labs.google/fx/ko/tools/flow/project/${flowId}?source=copy`)).toBe(flowLink);
  expect(flowChromeProjectUrl(`http://flow.google.com/project/${flowId}`)).toBeUndefined();
  expect(flowChromeProjectUrl(`https://flow.google.com.evil.test/project/${flowId}`)).toBeUndefined();
  expect(flowChromeProjectUrl(`https://flow.google.com:8123/project/${flowId}`)).toBeUndefined();
});
