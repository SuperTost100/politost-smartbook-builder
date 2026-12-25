import { useCallback, useEffect, useReducer } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Role, RoleRoute, Settings } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk } from '../../lib/queries';
import { useToast } from '../../components/Toast';

/** What changed. The routes hold only the roles that changed, so a save cannot undo what another tab saved for the others. */
export type SettingsPatch = Omit<Partial<Settings>, 'routes'> & { routes?: Partial<Record<Role, RoleRoute>> };

export interface SettingsDraft {
  settings: Settings | undefined;
  state: 'idle' | 'saving' | 'saved' | 'error';
  change: (patch: SettingsPatch) => void;
  /** Saves what is still waiting, and answers with the settings the service has now. */
  flush: () => Promise<Settings | undefined>;
  /** The settings as they are now, also for a callback that outlives the page. */
  latest: () => Settings | undefined;
}

export const merge = <T extends SettingsPatch>(base: T, patch: SettingsPatch): T => ({ ...base, ...patch, ...(base.routes || patch.routes ? { routes: { ...base.routes, ...patch.routes } } : {}) });

// One for the whole app and not one per visit of the page: a save can still be under way when the page opens again, and
// the changes of the two visits must arrive in the order they were made.
/** Changes that wait for the next save, also those of a save that failed. */
let pending: SettingsPatch = {};
/** The changes of the save under way. */
let sent: SettingsPatch = {};
let timer: number | undefined;
let sending: Promise<void> = Promise.resolve();
let state: SettingsDraft['state'] = 'idle';
const pages = new Set<() => void>();
const show = (next: SettingsDraft['state']) => { state = next; pages.forEach((render) => render()); };

const withChanges = (saved: Settings | undefined) => saved && merge(merge(saved, sent), pending);

/** The settings with the changes made on the page, which are saved half a second after the last one. */
export function useSettingsDraft(saved: Settings | undefined): SettingsDraft {
  const qc = useQueryClient();
  const toast = useToast();
  const [, render] = useReducer((n: number) => n + 1, 0);

  const flush = useCallback(() => {
    window.clearTimeout(timer);
    sending = sending.then(async () => {
      if (!Object.keys(pending).length) return;
      sent = pending;
      pending = {};
      show('saving');
      try {
        qc.setQueryData(qk.settings, await api('PUT /api/settings', { body: sent as Partial<Settings> }));
        sent = {};
        show('saved');
      } catch (e) {
        // Kept, so the page still shows them and the next save sends them again.
        pending = merge(sent, pending);
        sent = {};
        show('error');
        // A toast, because the page may be closed by now.
        toast(`The settings could not be saved. ${errorText(e)}`, { tone: 'danger' });
      }
    });
    return sending.then(() => qc.getQueryData<Settings>(qk.settings));
  }, [qc, toast]);

  const change = useCallback((patch: SettingsPatch) => {
    pending = merge(pending, patch);
    show(state);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void flush(), 500);
  }, [flush]);

  useEffect(() => {
    pages.add(render);
    if (state === 'saved') show('idle'); // of an earlier visit
    return () => { pages.delete(render); };
  }, []);

  // Leaving the page right after a change still saves it.
  useEffect(() => () => void flush(), [flush]);

  const latest = useCallback(() => withChanges(qc.getQueryData<Settings>(qk.settings)), [qc]);
  return { settings: withChanges(saved), state, change, flush, latest };
}
