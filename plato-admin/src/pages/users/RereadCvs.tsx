import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '../../components/ConfirmDialog';
import { api, errorMessage } from '../../lib/api';

type Status = { running: boolean; total: number; done: number; failed: number; started_at: string | null; finished_at: string | null };

// Users page: read every seeker's CV again with today's reader (after a CV reading fix), with its progress.
export function RereadCvs() {
  const confirm = useConfirm();
  const [s, setS] = useState<Status | null>(null);

  useEffect(() => {
    let live = true;
    const tick = () =>
      api<Status>('/admin/users/reread-cvs')
        .then((r) => live && setS(r))
        .catch(() => undefined);
    void tick();
    // while a run goes, its numbers every 3 seconds
    const id = s?.running ? window.setInterval(() => void tick(), 3000) : undefined;
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [s?.running]);

  const start = async () => {
    if (!(await confirm({ title: 'Re-read every CV?', body: "Plato reads each seeker's last CV again with today's reader, one AI read per CV, and re-scores their matches. Their CV facts are replaced by the new read.", confirmLabel: 'Re-read all' }))) return;
    try {
      setS(await api<Status>('/admin/users/reread-cvs', { method: 'POST' }));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const left = s ? s.done + s.failed : 0;
  return (
    <span className="flex items-center gap-3">
      {s?.running ? (
        <span className="text-sm text-muted-foreground" aria-live="polite">
          Re-reading CVs {left} of {s.total}
          {s.failed ? ` · ${s.failed} failed` : ''}
        </span>
      ) : s?.finished_at ? (
        <span className="text-sm text-muted-foreground">
          Last re-read: {s.done} of {s.total} CVs{s.failed ? `, ${s.failed} failed` : ''}
        </span>
      ) : null}
      <button type="button" data-guide="users-reread" className="btn-outline" disabled={!s || s.running} onClick={() => void start()}>
        <FileText className="size-4" /> Re-read all CVs
      </button>
    </span>
  );
}
