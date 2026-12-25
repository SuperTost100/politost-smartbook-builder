import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_ROUTES, JOBS, ROLES, type ProviderStatus, type Route } from '@smartbuilder/domain';
import { allRoutes, followers, followJob, isSeparate, isSuggested, pickModel, sameRoute, setRoute, type Routes } from './modelJobs.ts';

const job = (id: string) => JOBS.find((j) => j.id === id)!;
const providers = [['claude', true], ['codex', true], ['agent', false]].map(([provider, images]) => ({ provider, capabilities: { images } })) as unknown as ProviderStatus[];
const claude: Route = { provider: 'claude', model: 'claude-fable-5-2', effort: 'high' };
const gpt: Route = { provider: 'codex', model: 'gpt-6.3-astra', effort: 'medium' };

test('every role is in exactly one job, and every lead is in its own', () => {
  assert.deepEqual(JOBS.flatMap((j) => j.roles).sort(), [...ROLES].sort());
  for (const j of JOBS) assert.ok(j.roles.includes(j.lead), j.id);
});

test('a job takes along the roles on its model and leaves the ones set separately', () => {
  const routes = allRoutes({});
  assert.deepEqual(followers(routes, job('read')), ['bulk', 'evidence', 'student']);
  assert.deepEqual(followers(routes, job('check')), ['verifier'], 'one different model is enough to be separate, though the review has the same second model');
  const next = setRoute(routes, followers(routes, job('read')), 'primary', claude, providers);
  assert.deepEqual([next.bulk.primary, next.evidence.primary, next.student.primary], [claude, claude, claude]);
  assert.deepEqual(next.vision, DEFAULT_ROUTES.vision);
  assert.deepEqual(next.bulk.fallback, DEFAULT_ROUTES.bulk.fallback, 'the other slot stays');
  assert.deepEqual(next.writer, DEFAULT_ROUTES.writer, 'the other jobs stay');
  assert.deepEqual(routes, allRoutes({}), 'the input is not changed');
});

test('a role keeps its model when it cannot run on the new one', () => {
  const routes = allRoutes({});
  const next = setRoute(routes, ['planner', 'research'], 'primary', gpt, providers);
  assert.deepEqual([next.planner.primary, next.research.primary], [gpt, DEFAULT_ROUTES.research.primary]);
  const blind = setRoute(routes, ['vision'], 'primary', { provider: 'agent', model: 'x' }, providers);
  assert.deepEqual(blind.vision, DEFAULT_ROUTES.vision);
});

test('no second model removes the key, because the settings are saved as JSON', () => {
  const next = setRoute(allRoutes({}), ['writer'], 'fallback', undefined, providers);
  assert.deepEqual(next.writer, { primary: DEFAULT_ROUTES.writer.primary });
});

test('going back to the job copies both of its models, as far as the role can use them', () => {
  const routes = allRoutes({});
  assert.equal(isSeparate(routes, job('write'), 'exercises'), true);
  const next = followJob(routes, job('write'), 'exercises', providers);
  assert.deepEqual(next.exercises, routes.writer);
  assert.equal(isSeparate(next, job('write'), 'exercises'), false);
  assert.equal(followJob(routes, job('plan'), 'research', providers), routes, 'the GPT fallback of the plan cannot search the web, so nothing changes');
});

test('the defaults count as suggested, and one change does not', () => {
  assert.equal(isSuggested(allRoutes({})), true);
  assert.equal(isSuggested({ ...allRoutes({}), bulk: { primary: gpt } } as Routes), false);
  assert.equal(sameRoute({ provider: 'a', model: 'm', effort: '' }, { provider: 'a', model: 'm' }), true);
});

test('a picked model keeps the effort it can, falls back to medium, and leaves the default alone', () => {
  const m = (efforts: string[]) => ({ id: 'm', efforts });
  assert.equal(pickModel(claude, 'codex', m(['low', 'high'])).effort, 'high');
  assert.equal(pickModel({ ...claude, effort: 'max' }, 'codex', m(['low', 'medium'])).effort, 'medium');
  assert.equal('effort' in pickModel(claude, 'codex', m([])), false);
  assert.equal('effort' in pickModel({ provider: 'claude', model: 'x' }, 'codex', m(['medium'])), false);
  assert.equal(pickModel(undefined, 'codex', m(['medium'])).effort, 'medium');
});
