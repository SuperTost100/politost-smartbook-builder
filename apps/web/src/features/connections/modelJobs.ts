// Which model does each job. Only the route of every role is saved: a job shows the route of its lead role,
// and a role counts as set separately when its route differs from that one.
import { DEFAULT_ROUTES, ROLES, ROLE_LABELS, type JOBS, type ProviderStatus, type Role, type RoleRoute, type Route } from '@smartbuilder/domain';

export type Routes = Record<Role, RoleRoute>;
export type Slot = 'primary' | 'fallback';
type Job = (typeof JOBS)[number];

/** The saved routes, with the default for a role that is newer than the saved settings. */
export const allRoutes = (saved: Partial<Routes>): Routes => Object.fromEntries(ROLES.map((r) => [r, saved[r] ?? DEFAULT_ROUTES[r]])) as Routes;

export const sameRoute = (a: Route | undefined, b: Route | undefined) => a?.provider === b?.provider && a?.model === b?.model && (a?.effort || undefined) === (b?.effort || undefined);

/** Whether a provider can do a role at all. One the page knows nothing about is let through. */
export function canDo(role: Role, provider: string, providers: ProviderStatus[]): boolean {
  const needs = ROLE_LABELS[role].needs;
  if (needs === 'claude') return provider === 'claude';
  if (needs === 'images') return providers.find((p) => p.provider === provider)?.capabilities.images ?? true;
  return true;
}

/** The roles that a change of the job's model takes along: its lead, and those on the same model as the lead now. */
export const followers = (routes: Routes, job: Job, slot: Slot): Role[] => job.roles.filter((r) => r === job.lead || sameRoute(routes[r][slot], routes[job.lead][slot]));

/** Sets one slot of the given roles. A role that cannot run on the new model keeps the one it has. */
export function setRoute(routes: Routes, roles: Role[], slot: Slot, route: Route | undefined, providers: ProviderStatus[]): Routes {
  const next = { ...routes };
  for (const role of roles) {
    if (route && !canDo(role, route.provider, providers)) continue;
    const { [slot]: _old, ...rest } = next[role];
    next[role] = (route ? { ...rest, [slot]: route } : rest) as RoleRoute;
  }
  return next;
}

export const isSeparate = (routes: Routes, job: Job, role: Role) => !sameRoute(routes[role].primary, routes[job.lead].primary) || !sameRoute(routes[role].fallback, routes[job.lead].fallback);

/** The routes with a role back on the models of its job, or the same object when nothing would change. */
export function followJob(routes: Routes, job: Job, role: Role, providers: ProviderStatus[]): Routes {
  const next = (['primary', 'fallback'] as const).reduce((r, slot) => setRoute(r, [role], slot, routes[job.lead][slot], providers), routes);
  return sameRoute(next[role].primary, routes[role].primary) && sameRoute(next[role].fallback, routes[role].fallback) ? routes : next;
}

export const isSuggested = (routes: Routes) => ROLES.every((r) => sameRoute(routes[r].primary, DEFAULT_ROUTES[r].primary) && sameRoute(routes[r].fallback, DEFAULT_ROUTES[r].fallback));

/** The route for a model picked from the list: the effort stays when the new model has it, else medium. */
export function pickModel(current: Route | undefined, provider: string, model: { id: string; efforts: string[] }): Route {
  const effort = [current?.effort, 'medium'].find((e) => e && model.efforts.includes(e));
  // "Default effort" is a choice too, so it stays when only the model changes.
  return { provider, model: model.id, ...(effort && !(current && !current.effort) ? { effort } : {}) };
}
