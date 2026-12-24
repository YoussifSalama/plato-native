import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'events';
import { Observable } from 'rxjs';

export type ApplyStep =
  | 'claimed'
  | 'checking' // is the posting still open? what does the form ask?
  | 'mapping' // profile -> answers
  | 'drafting' // LLM drafts for screening questions
  | 'needs_input'
  | 'filling' // browser open, typing
  | 'submitting'
  | 'human_check' // the site asks for a person; paused, window kept open
  | 'verified' // the person completed it; carrying on
  | 'submitted'
  | 'diagnosing' // the failure doctor is working out why it failed
  | 'retrying'
  | 'skipped'
  | 'failed'
  | 'expired'
  | 'heartbeat' // keeps a quiet stream open through proxies; never a change, every client ignores it
  | 'queue'; // an extension batch/item changed (queued, removed, skipped, answered): every open page reads again

export interface ApplyEvent {
  applicationId: string;
  jobId: string;
  status: string;
  step: ApplyStep;
  message: string;
  attempt: number;
  at: string;
  // step 'queue' only: which item moved, and to what (applicationId/jobId may be '' then)
  itemId?: string | null;
  state?: string | null;
}

// ponytail: in-process pub/sub, same as RunProgressBus — Redis pub/sub when there's >1 API instance.
@Injectable()
export class ApplyEventsBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  publish(jobSeekerId: string, event: ApplyEvent) {
    this.emitter.emit(jobSeekerId, event);
  }

  /**
   * The seeker's extension queue changed (a job queued, removed, skipped, answered, its CV ready or approved): every
   * open web page and the extension panel read again at once. Best effort: a missed one only waits for the next poll.
   */
  queueChanged(
    jobSeekerId: string,
    itemId?: string | null,
    state?: string | null,
  ) {
    this.publish(jobSeekerId, {
      applicationId: '',
      jobId: '',
      status: state ?? 'CHANGED',
      step: 'queue',
      message: '',
      attempt: 0,
      at: new Date().toISOString(),
      itemId: itemId ?? null,
      state: state ?? null,
    });
  }

  /** The keep-alive sent on a quiet stream: no change, every client ignores it. */
  static heartbeat(): ApplyEvent {
    return {
      applicationId: '',
      jobId: '',
      status: 'HEARTBEAT',
      step: 'heartbeat',
      message: '',
      attempt: 0,
      at: new Date().toISOString(),
    };
  }

  stream(jobSeekerId: string): Observable<ApplyEvent> {
    return new Observable((subscriber) => {
      const handler = (e: ApplyEvent) => subscriber.next(e);
      this.emitter.on(jobSeekerId, handler);
      return () => this.emitter.off(jobSeekerId, handler);
    });
  }
}
