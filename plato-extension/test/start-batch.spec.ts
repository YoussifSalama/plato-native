import { describe, expect, it, vi } from 'vitest';
import { createBatchRunner } from '../src/core/batch-runner';
import type { ApiItem, RunSettings } from '../src/core/types';
import { beginBatch, type StartDeps } from '../src/panel/start-batch';

const item = (id: string, over: Partial<ApiItem> = {}): ApiItem => ({ id, batch_id: 'b', job_id: `j${id}`, provider: 'fx', state: 'PENDING', attempt_id: null, seq: 0, lease_expires_at: null, detail: null, verify_reason: null, job: { title: `Job ${id}`, company: 'Acme', url: 'https://fx.test/' }, ...over });
const settings = (over: Partial<RunSettings> = {}): RunSettings => ({ autoSubmit: false, coverLetter: false, speed: 'smart', customMessage: '', tabs: 2, resume: null, resumeMode: 'profile', ...over });
const setup = (s: RunSettings) => {
  const runner = createBatchRunner({ get: async () => null, set: async () => undefined });
  // the full API surface the panel has: a call to saveSettings would be the panel overwriting the web's choice
  const api = { settings: vi.fn(async () => s), saveSettings: vi.fn(async () => s), createBatch: vi.fn(async (ids: string[]) => ({ batch_id: 'n', items: ids.map((j) => item(`new-${j}`, { job_id: j })), rejected: [] })), consent: vi.fn(async () => ({ ok: true as const })) };
  const d: StartDeps = { api, runner, meta: (i) => ({ jobId: i.job_id, title: i.job?.title ?? 'Job', company: i.job?.company ?? '', provider: i.provider }), autoSubmit: true, tabs: 3 };
  return { d, api, runner };
};

describe('a batch from Plato: the web’s choices win, the panel asks and saves nothing', () => {
  it('tailored items keep resume_choice tailored and never save resumeMode, though the saved setting says profile', async () => {
    const { d, api, runner } = setup(settings({ resumeMode: 'profile', submitMode: 'review' }));
    const items = Array.from({ length: 10 }, (_, k) => item(`t${k}`, { resume_choice: 'tailored', held: k < 3 ? 'tailoring' : null }));
    const r = await beginBatch(d, { queued: items, label: 'Picked on Plato', open: 0 });
    expect(items.every((i) => i.resume_choice === 'tailored')).toBe(true);
    expect(api.saveSettings).not.toHaveBeenCalled();
    expect(api.createBatch).not.toHaveBeenCalled(); // queued on Plato: nothing is queued again
    expect(runner.current()!.itemIds).toEqual(items.map((i) => i.id)); // all ten, the ones whose CV is being made wait in line
    expect(r.mode).toBe('review');
    expect(api.consent).toHaveBeenCalledWith({ decision: 'allow', jobs: 10, tabs: 3, auto_submit: false, submit_mode: 'review' });
  });

  it('an old batch with no mode of its own: the submit mode comes from the saved settings, read at the start', async () => {
    const { d, api } = setup(settings({ submitMode: 'auto' }));
    const r = await beginBatch(d, { queued: [item('a')], label: 'x', open: 0 });
    expect(api.settings).toHaveBeenCalledTimes(1);
    expect(r.mode).toBe('auto');
    expect(api.consent).toHaveBeenCalledWith(expect.objectContaining({ auto_submit: true, submit_mode: 'auto' }));
    expect(api.saveSettings).not.toHaveBeenCalled();
  });

  it('the batch\'s own mode (chosen in Plato\'s apply modal) wins over the saved settings, both ways', async () => {
    const batch = (m: 'auto' | 'review') => ({ batch: { label: null, created_at: '2026-12-26T00:00:00Z', submit_mode: m } });
    const a = setup(settings({ submitMode: 'review' }));
    const ra = await beginBatch(a.d, { queued: [item('a', batch('auto')), item('b', batch('auto'))], label: 'x', open: 0 });
    expect(ra.mode).toBe('auto');
    expect(a.api.consent).toHaveBeenCalledWith(expect.objectContaining({ auto_submit: true, submit_mode: 'auto' }));
    const r = setup(settings({ submitMode: 'auto' }));
    const rr = await beginBatch(r.d, { queued: [item('a', batch('review'))], label: 'x', open: 0 });
    expect(rr.mode).toBe('review');
    expect(r.api.consent).toHaveBeenCalledWith(expect.objectContaining({ auto_submit: false, submit_mode: 'review' }));
    const mix = setup(settings({ submitMode: 'auto' }));
    expect((await beginBatch(mix.d, { queued: [item('a', batch('auto')), item('b', batch('review'))], label: 'x', open: 0 })).mode).toBe('review'); // a mix never auto-sends
    expect(a.api.saveSettings).not.toHaveBeenCalled();
  });

  it('a --submit=off build never reports auto, whatever the batch chose', async () => {
    const { d, api } = setup(settings({ submitMode: 'auto' }));
    await beginBatch({ ...d, autoSubmit: false }, { queued: [item('a', { batch: { label: null, created_at: 'x', submit_mode: 'auto' } })], label: 'x', open: 0 });
    expect(api.consent).toHaveBeenCalledWith(expect.objectContaining({ auto_submit: false }));
    expect(d.runner.current()!.autoSubmit).toBe(false);
  });

  it('"Run it again" queues the jobs anew with their batch\'s own mode, over the saved one', async () => {
    const { d, api } = setup(settings({ submitMode: 'review' }));
    await beginBatch(d, { queued: [], again: ['jx'], label: 'x', open: 0, mode: 'auto' });
    expect(api.createBatch).toHaveBeenCalledWith(['jx'], undefined, false, 'auto', undefined);
  });

  it('"Run it again": the jobs that did not go are queued anew with the saved mode and start with the rest at once', async () => {
    const { d, api, runner } = setup(settings({ submitMode: 'review' }));
    await beginBatch(d, { queued: [item('back')], again: ['jx', 'jy'], label: 'x', open: 0 });
    expect(api.createBatch).toHaveBeenCalledWith(['jx', 'jy'], undefined, false, 'review', undefined);
    expect(runner.current()!.itemIds).toEqual(['new-jx', 'new-jy', 'back']);
    expect(api.saveSettings).not.toHaveBeenCalled();
  });

  it('refused while a batch runs or the last one still waits for the seeker; nothing is saved or started', async () => {
    const { d, api, runner } = setup(settings());
    await expect(beginBatch(d, { queued: [item('a')], label: 'x', open: 2 })).rejects.toThrow('Answer or skip the 2 jobs from your last batch first.');
    runner.start([{ itemId: 'z', meta: { jobId: 'jz', title: 'Z', company: '', provider: 'fx' } }], 'x', false);
    await expect(beginBatch(d, { queued: [item('a')], label: 'x', open: 0 })).rejects.toThrow('already applying');
    expect(api.consent).not.toHaveBeenCalled();
  });
});
