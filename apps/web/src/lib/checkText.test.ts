import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkText } from './checkText.ts';

test('the checks under a figure or a graph are named in plain words, and other details are left as written', () => {
  assert.deepEqual(checkText({ method: 'lint', detail: 'Plot rendered from a validated spec.' }, 'figure'), { name: 'How it was made', detail: 'The builder drew this plot from a description that passed its checks.' });
  assert.deepEqual(checkText({ method: 'lint', detail: 'No problems in the data.' }, 'graph'), { name: 'Graph data', detail: 'No problems in the data.' });
  assert.deepEqual(checkText({ method: 'symbolic', detail: 'x' }, 'ide'), { name: 'Check', detail: 'x' });
});
