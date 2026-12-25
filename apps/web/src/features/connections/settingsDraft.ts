import { useCallback, useEffect, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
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
  /** Saves what is still waiting. */
  flush: () => Promise<void>;
  /** The settings as they are now, also for a callback that outlives the page. */
  latest: () => Settings | undefined;
}

export const merge = <T extends SettingsPatch>(base: T, patch: SettingsPatch): T => ({ ...base, ...patch, ...(base.routes || patch.routes ? { routes: { ...base.routes, ...patch.routes } } : {}) });

// One for the whole app and not one per visit of the page: a save can still be under way when the page opens again, and
// the changes of the two visits must arrive in the order they were made.
let pending: SettingsPatch = {};
let timer: number | undefined;
let sending: Promise<void> = Promise.resolve();
const watchers = new Set<(state: SettingsDraft['state']) => void>();
const report = (state: SettingsDraft['state']) => watchers.forEach((w) => w(state));

const current = (qc: QueryClient) => { const saved = qc.getQueryData<Settings>(qk.settings); return saved && merge(saved, pending); };

/** The settings with the changes made on the page, which are saved half a second after the last one. */
export function useSettingsDraft(saved: Settings | undefined): SettingsDraft {
  const qc = useQueryClient();
  const toast = useToast();
  const [settings, setSettings] = useState(() => saved && merge(saved, pending));
  const [state, setState] = useState<SettingsDraft['state']>('idle');

  // An answer that arrives while a newer change waits must not put the old value back on the screen.
  useEffect(() => { if (saved) setSettings(merge(saved, pending)); }, [saved]);

  const flush = useCallback(() => {
    window.clearTimeout(timer);
    sending = sending.then(async () => {
      if (!Object.keys(pending).length) return;
      const body = pending;
      pending = {};
      report('saving');
      try {
        qc.setQueryData(qk.settings, await api('PUT /api/settings', { body: body as Partial<Settings> }));
        report('saved');
      } catch (e) {
        report('error');
        // A toast, because the page may be closed by now.
        toast(`The settings could not be saved. ${errorText(e)}`, { tone: 'danger' });
      }
    });
    return sending;
  }, [qc, toast]);

  const change = useCallback((patch: SettingsPatch) => {
    setSettings((s) => s && merge(s, patch));
    pending = merge(pending, patch);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void flush(), 500);
  }, [flush]);

  useEffect(() => { watchers.add(setState); return () => { watchers.delete(setState); }; }, []);

  // Leaving the page right after a change still saves it.
  useEffect(() => () => void flush(), [flush]);

  const latest = useCallback(() => current(qc), [qc]);
  return { settings, state, change, flush, latest };
}
