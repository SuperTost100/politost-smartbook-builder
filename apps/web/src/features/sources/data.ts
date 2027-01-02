// Data the Sources screen and the slide screen share: the model a role runs on, and the mutations on links and pages.
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Resource, ResourceLink, ResourceRole, Role } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk, useConnections, useSettings } from '../../lib/queries';
import { useToast } from '../../components/Toast';

/** Files whose pages the screen shows: read, and of a kind that has page images. */
export const hasPages = (r: Resource) => r.status === 'ready' && (r.kind === 'pdf' || r.kind === 'docx' || r.kind === 'pptx');

/**
 * The model a role runs on, as the person reads it: "Codex (GPT-6 Luna)". Falls back to the ids while Connections
 * loads. Null while the settings load.
 */
export function useRouteLabel(role: Role): { primary: string | null; fallback: string | null } {
  const routes = useSettings().data?.routes[role];
  const id = (r: { provider: string; model: string } | undefined) => (r ? `${r.provider}/${r.model}` : null);
  return { primary: useModelLabel(id(routes?.primary)), fallback: useModelLabel(id(routes?.fallback)) };
}

/** "Codex (GPT-6-Luna)" for "codex/gpt-6-luna", the way a run records the model it used; the ids until the connections are known. */
export function useModelLabel(id: string | null | undefined): string | null {
  const connections = useConnections();
  if (!id) return null;
  const [providerId, modelId] = id.includes('/') ? [id.slice(0, id.indexOf('/')), id.slice(id.indexOf('/') + 1)] : [null, id];
  const provider = providerId ? connections.data?.providers.find((p) => p.provider === providerId) : undefined;
  const model = (provider ? provider.models : connections.data?.providers.flatMap((p) => p.models))?.find((m) => m.id === modelId)?.label ?? modelId;
  return providerId ? `${provider?.label ?? providerId} (${model})` : model;
}

export function useEvidenceMode() {
  return useSettings().data?.evidenceMode;
}

/** Every action of the screen refreshes the same queries: what changed shows on both screens. */
function useRefresh(pid: string) {
  const qc = useQueryClient();
  return () => {
    for (const key of [qk.resources(pid), qk.links(pid), ['pages'], ['page'], qk.sourcesState(pid), qk.project(pid)]) void qc.invalidateQueries({ queryKey: key as unknown[] });
  };
}

export function useSourceActions(pid: string) {
  const toast = useToast();
  const qc = useQueryClient();
  const refresh = useRefresh(pid);
  const fail = (e: unknown) => toast(errorText(e), { tone: 'danger' });
  const opts = { onSuccess: refresh, onError: fail };
  return {
    refresh,
    tick: useMutation({
      // Quick clicks are saved one after the other, in order, and only the last one asks for the list again.
      mutationKey: ['tick', pid],
      scope: { id: `tick ${pid}` },
      mutationFn: (v: { id: string; ticked: boolean }) => api('PATCH /api/links/:lid', { params: { lid: v.id }, body: { ticked: v.ticked } }),
      // The box shows the new tick at once. It used to keep the old one until the list came back, so a quick second click asked
      // for the same tick again, and a list asked for before the click could put the old tick back.
      onMutate: async (v) => {
        await qc.cancelQueries({ queryKey: qk.links(pid) });
        const before = qc.getQueryData<ResourceLink[]>(qk.links(pid))?.find((l) => l.id === v.id)?.ticked;
        qc.setQueryData<ResourceLink[]>(qk.links(pid), (old) => old?.map((l) => (l.id === v.id ? { ...l, ticked: v.ticked } : l)));
        return before;
      },
      onSettled: () => { if (qc.isMutating({ mutationKey: ['tick', pid] }) === 1) refresh(); },
      onError: (e, v, before) => {
        if (before !== undefined) qc.setQueryData<ResourceLink[]>(qk.links(pid), (old) => old?.map((l) => (l.id === v.id ? { ...l, ticked: before } : l)));
        fail(e);
      },
    }),
    readLinks: useMutation({ mutationFn: (linkIds: string[]) => api('POST /api/projects/:id/links/read', { params: { id: pid }, body: { linkIds } }), ...opts }),
    archive: useMutation({ mutationFn: (id: string) => api('POST /api/links/:lid/archive', { params: { lid: id } }), ...opts }),
    document: useMutation({ mutationFn: (v: { id: string; choice: 'named' | 'whole' | 'none' }) => api('POST /api/links/:lid/document', { params: { lid: v.id }, body: { choice: v.choice } }), ...opts }),
    attach: useMutation({
      mutationFn: (v: { id: string; file: File }) => {
        const form = new FormData();
        form.append('file', v.file, v.file.name);
        return api('POST /api/links/:lid/file', { params: { lid: v.id }, form });
      },
      ...opts,
    }),
    readPages: useMutation({ mutationFn: (v: { rid: string; pages?: number[] }) => api('POST /api/resources/:rid/pages/read', { params: { rid: v.rid }, body: { pages: v.pages } }), ...opts }),
    patchResource: useMutation({ mutationFn: (v: { rid: string; role?: ResourceRole; included?: boolean }) => api('PATCH /api/resources/:rid', { params: { rid: v.rid }, body: { role: v.role, included: v.included } }), ...opts }),
  };
}

export type SourceActions = ReturnType<typeof useSourceActions>;

export const ROLES: { value: ResourceRole; label: string }[] = [
  { value: 'theory', label: 'Theory' },
  { value: 'exercises', label: 'Exercises' },
  { value: 'exams', label: 'Exams' },
  { value: 'mixed', label: 'Mixed' },
];

/**
 * Call when a button that opens links is pressed. The call it returns resolves once every link tick made until then is saved,
 * and throws when one could not be: that box is ticked again, so opening could open a link the author unticked.
 */
function watchTicks(qc: QueryClient, pid: string): () => Promise<void> {
  const cache = qc.getMutationCache();
  const all = () => cache.findAll({ mutationKey: ['tick', pid] });
  const before = new Set(all().filter((m) => m.state.status !== 'pending'));
  return () => new Promise((resolve, reject) => {
    const settled = () => {
      const since = all().filter((m) => !before.has(m));
      if (since.some((m) => m.state.status === 'pending')) return false;
      if (since.some((m) => m.state.status === 'error')) reject(new Error('A link tick could not be saved, so no link was opened. Check the ticks and try again.'));
      else resolve();
      return true;
    };
    if (settled()) return;
    const stop = cache.subscribe(() => { if (settled()) stop(); });
  });
}

/**
 * What a card of the files that need the author sends: the unread pages of these files, and the ticked links of `linksOf`. The
 * service picks those links by the ticks it has stored and never ticks one, so the ticks on their way are saved first.
 */
export function useReading(pid: string) {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = useRefresh(pid);
  return useMutation({
    mutationFn: async ({ pages, linksOf }: { pages: { rid: string; idx: number[] }[]; linksOf: string[] }) => {
      const ticksSaved = watchTicks(qc, pid);
      for (const f of pages) if (f.idx.length) await api('POST /api/resources/:rid/pages/read', { params: { rid: f.rid }, body: { pages: f.idx } });
      if (!linksOf.length) return;
      await ticksSaved();
      await api('POST /api/projects/:id/links/read', { params: { id: pid }, body: { resourceIds: linksOf } });
    },
    onSettled: refresh,
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
}

/** For a button that goes away once what it asked for has started: focus moves to `to`, unless the author moved it meanwhile. */
export const focusAfter = (button: HTMLElement, to: HTMLElement | null) => () => {
  const at = document.activeElement;
  if (!at || at === document.body || at === button) to?.focus();
};

/** Leaves pages out, so the builder stops asking about them, or takes them back. The toast offers the way back. */
export function useLeaveOut(pid: string) {
  const toast = useToast();
  const refresh = useRefresh(pid);
  const mutation = useMutation({
    mutationFn: (v: { rid: string; pages: number[]; out: boolean; unit: string }) => api('POST /api/resources/:rid/pages/leave-out', { params: { rid: v.rid }, body: { pages: v.pages, out: v.out } }),
    onSuccess: (_d, v) => {
      refresh();
      if (v.out) toast(`${v.pages.length} ${v.pages.length === 1 ? v.unit : `${v.unit}s`} left out. You can still read ${v.pages.length === 1 ? 'it' : 'them'} later.`, { ms: 10_000, action: { label: 'Undo', onClick: () => mutation.mutate({ ...v, out: false }) } });
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  return mutation;
}
