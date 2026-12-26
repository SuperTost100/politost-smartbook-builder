import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { DEFAULT_ROUTES, JOBS, ROLES, ROLE_LABELS, type ProbeResult, type ProviderStatus, type Role, type RoleRoute, type Route, type Settings } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { ModelPicker, describeRoute } from './ModelPicker';
import { allRoutes, canDo, followers, followJob, isSeparate, isSuggested, sameRoute, sameRoutes, setRoute, type Routes, type Slot } from './modelJobs';
import type { SettingsDraft } from './settingsDraft';

type Probe = ProbeResult | { running: true } | { error: string };
type Job = (typeof JOBS)[number];
const isRunning = (p: Probe | undefined) => !!p && 'running' in p;
const SLOTS = [['primary', 'First choice'], ['fallback', 'If unavailable']] as const;

export function Models({ providers, draft }: { providers: ProviderStatus[]; draft: SettingsDraft & { settings: Settings } }) {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [advanced, setAdvanced] = useState(params.has('advanced'));
  const [flash, setFlash] = useState<Role | null>(null);
  const [probes, setProbes] = useState<Partial<Record<Role, { route: RoleRoute; result: Probe }>>>({});
  const routes = allRoutes(draft.settings.routes);
  // A test result belongs to the models it was run with, whoever changed them since.
  const probeOf = (role: Role) => { const p = probes[role]; return p && sameRoutes(p.route, routes[role]) ? p.result : undefined; };

  const save = (next: Routes) => {
    const changed = ROLES.filter((r) => !sameRoutes(next[r], allRoutes(draft.latest()?.routes ?? {})[r]));
    if (changed.length) draft.change({ routes: Object.fromEntries(changed.map((r) => [r, next[r]])) });
  };

  const suggest = () => {
    save({ ...DEFAULT_ROUTES });
    toast('Every step is back on the suggested models.', { action: { label: 'Undo', onClick: () => {
      // Only what the click changed: a step picked again since then keeps its new model.
      const now = allRoutes(draft.latest()?.routes ?? {});
      save(Object.fromEntries(ROLES.map((r) => [r, sameRoutes(now[r], DEFAULT_ROUTES[r]) ? routes[r] : now[r]])) as Routes);
    } }, ms: 10_000 });
  };

  const probe = async (role: Role) => {
    const run = { route: routes[role], result: { running: true } as const };
    setProbes((p) => ({ ...p, [role]: run }));
    const saved = await draft.flush();
    // The service tests the models it has. They are others when the save failed, or when the step was changed while it ran:
    // the save of that change may already be on its way, ahead of the test.
    if (![saved, draft.latest()].every((s) => sameRoutes(allRoutes(s?.routes ?? {})[role], run.route))) return setProbes((p) => (p[role] === run ? { ...p, [role]: undefined } : p));
    const result: Probe = await api('POST /api/connections/probe', { body: { role } }).catch((e: unknown) => ({ error: errorText(e) }));
    // Another test may be running by now, when the model was changed during this one.
    setProbes((p) => (p[role] === run ? { ...p, [role]: { ...run, result } } : p));
  };

  const toggle = (open: boolean) => {
    setAdvanced(open);
    if (open !== params.has('advanced')) setParams((p) => { if (open) p.set('advanced', '1'); else p.delete('advanced'); return p; }, { replace: true });
  };

  const showStep = (role: Role) => {
    flushSync(() => { setAdvanced(true); setFlash(role); });
    const row = document.getElementById(`cn-step-${role}`);
    row?.scrollIntoView({ block: 'center' });
    row?.querySelector<HTMLElement>('.cn-pick__button')?.focus({ preventScroll: true });
    window.setTimeout(() => setFlash((f) => (f === role ? null : f)), 1600);
  };

  return (
    <section className="ui-card ui-card--pad cn-section" aria-labelledby="cn-models-h">
      <div className="cn-section__head">
        <div>
          <h2 id="cn-models-h" className="ui-panel-title">Models</h2>
          <p className="ui-muted cn-lede">Choose a model for each job. The second one takes over when the first is unavailable or out of quota. A book set to pause when Claude runs out never uses the second model of a step that starts on Claude.</p>
        </div>
        <div className="ui-row cn-save">
          <span className={`cn-state${draft.state === 'error' ? ' is-error' : ''}`} role="status" aria-live="polite">{draft.state === 'saving' ? 'Saving…' : draft.state === 'saved' ? 'Saved' : draft.state === 'error' ? 'Not saved' : ''}</span>
          <button type="button" className="ui-btn ui-btn--sm" disabled={isSuggested(routes)} onClick={suggest}>Use suggested models</button>
        </div>
      </div>

      <div>
        <div className="cn-job cn-job--head" aria-hidden="true"><span>Job</span>{SLOTS.map(([slot, name]) => <span key={slot}>{name}</span>)}</div>
        <ul className="cn-jobs">
          {JOBS.map((job) => (
            <li key={job.id} className="cn-job">
              <div>
                <h3 className="cn-job__name">{job.label}</h3>
                <p className="cn-job__help">{job.help}</p>
                <Separate job={job} routes={routes} providers={providers} onShow={showStep} />
              </div>
              {SLOTS.map(([slot]) => <SlotPicker key={slot} name={job.label} role={job.lead} slot={slot} routes={routes} providers={providers} roles={() => followers(routes, job)} onChange={save} />)}
            </li>
          ))}
        </ul>
      </div>

      <details className="cn-steps" open={advanced} onToggle={(e) => toggle(e.currentTarget.open)}>
        <summary>Advanced <span>Choose a model for each of the {ROLES.length} steps</span></summary>
        {JOBS.map((job) => (
          <div key={job.id}>
            <h3 className="cn-steps__job">{job.label}</h3>
            <ul className="cn-jobs">
              {job.roles.map((role) => {
                const { label, help } = ROLE_LABELS[role];
                const back = followJob(routes, job, role, providers);
                return (
                  <li key={role} id={`cn-step-${role}`} className={`cn-job${flash === role ? ' is-flash' : ''}`}>
                    <div>
                      <h4 className="cn-job__name">{label}</h4>
                      <p className="cn-job__help">{help}{role !== job.lead && !isSeparate(routes, job, role) && ` Same as ${job.label}.`}</p>
                      <div className="ui-row cn-job__actions">
                        <button type="button" className="ui-btn ui-btn--link" aria-label={`Test ${label}`} disabled={isRunning(probeOf(role))} onClick={() => void probe(role)}>{isRunning(probeOf(role)) ? 'Testing…' : 'Test'}</button>
                        {back !== routes && <button type="button" className="ui-btn ui-btn--link" onClick={() => save(back)}>Use the same as {job.label}</button>}
                        <ProbeText p={probeOf(role)} />
                      </div>
                    </div>
                    {SLOTS.map(([slot]) => <SlotPicker key={slot} name={label} role={role} slot={slot} routes={routes} providers={providers} roles={() => [role]} onChange={save} />)}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </details>
    </section>
  );
}

function SlotPicker({ name, role, slot, routes, providers, roles, onChange }: { name: string; role: Role; slot: Slot; routes: Routes; providers: ProviderStatus[]; roles: () => Role[]; onChange: (next: Routes) => void }) {
  // Decided when the picker opens. Else a step set separately would join the job as soon as a model passed through on the way matches it.
  const taken = useRef<Role[]>([]);
  const column = SLOTS.find(([s]) => s === slot)![1];
  return (
    <ModelPicker
      label={`${name}, ${column.toLowerCase()}`}
      column={column}
      route={routes[role][slot]}
      providers={providers.filter((p) => canDo(role, p.provider, providers))}
      optional={slot === 'fallback'}
      onOpen={() => { taken.current = roles(); }}
      onChange={(route: Route | undefined) => onChange(setRoute(routes, taken.current, slot, route, providers))}
    />
  );
}

/** The steps of a job that run on another model than the job, each a link to its row under Advanced. */
function Separate({ job, routes, providers, onShow }: { job: Job; routes: Routes; providers: ProviderStatus[]; onShow: (role: Role) => void }) {
  const own = job.roles.filter((r) => isSeparate(routes, job, r));
  if (!own.length) return null;
  const lead = routes[job.lead];
  const model = (role: Role) => {
    const { primary, fallback } = routes[role];
    if (sameRoute(primary, lead.primary)) return fallback ? `${describeRoute(fallback, providers).name} if unavailable` : 'no second model';
    const { name, effort } = describeRoute(primary, providers);
    return primary.provider === lead.primary.provider && primary.model === lead.primary.model ? `${name}, ${effort}` : name;
  };
  return (
    <p className="cn-job__own">Set separately: {own.map((r, i) => (
      <span key={r}>{i === 0 ? '' : i === own.length - 1 ? ' and ' : ', '}<button type="button" className="ui-btn ui-btn--link" onClick={() => onShow(r)}>{ROLE_LABELS[r].label} ({model(r)})</button></span>
    ))}</p>
  );
}

function ProbeText({ p }: { p: Probe | undefined }) {
  if (!p || 'running' in p) return null;
  if ('error' in p) return <span className="cn-probe is-bad" role="status">{p.error}</span>;
  return <span className={`cn-probe ${p.ok ? 'is-ok' : 'is-bad'}`} role="status">{p.ok ? 'Works' : 'Failed'} ({(p.ms / 1000).toFixed(1)} s). {p.detail}</span>;
}
