import { useCallback, useEffect, useRef, useState } from 'react';
import type { Settings } from '@smartbuilder/domain';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../../lib/api';
import { qk } from '../../lib/queries';

export interface SettingsDraft {
  settings: Settings | undefined;
  state: 'idle' | 'saving' | 'saved' | 'error';
  error: string;
  change: (patch: Partial<Settings>) => void;
  /** Saves what is still waiting. */
  flush: () => Promise<void>;
}

/** The settings with the changes made on the page, which are saved half a second after the last one. */
export function useSettingsDraft(saved: Settings | undefined): SettingsDraft {
  const qc = useQueryClient();
  const [settings, setSettings] = useState(saved);
  const [state, setState] = useState<SettingsDraft['state']>('idle');
  const [error, setError] = useState('');
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<Partial<Settings> | null>(null);
  const sending = useRef<Promise<void>>(Promise.resolve());

  // An answer that arrives while a newer change waits must not put the old value back on the screen.
  useEffect(() => { if (saved) setSettings({ ...saved, ...pending.current }); }, [saved]);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    // One save after the other, so an older one cannot arrive last.
    sending.current = sending.current.then(async () => {
      const body = pending.current;
      if (!body) return;
      pending.current = null;
      setState('saving');
      try {
        qc.setQueryData(qk.settings, await api('PUT /api/settings', { body }));
        setState('saved');
      } catch (e) {
        setState('error');
        setError(errorText(e));
      }
    });
    return sending.current;
  }, [qc]);

  const change = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => s && { ...s, ...patch });
    pending.current = { ...pending.current, ...patch };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 500);
  }, [flush]);

  // Leaving the page right after a change still saves it.
  useEffect(() => () => void flush(), [flush]);

  return { settings, state, error, change, flush };
}
