jest.mock('@nestjs/config', () => ({ ConfigService: class {} })); // ESM-only
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));
jest.mock('natural', () => ({
  TfIdf: class {
    addDocument() {}
  },
  WordTokenizer: class {},
  stopwords: [],
}));
import { AssessmentsController } from '../quizzes/assessments.controller';
import { QuizzesController } from '../quizzes/quizzes.controller';
import { InterviewController } from '../interview/interview.controller';
import { CareerClosedGuard } from './career-closed.guard';
import { CareerController } from './career.controller';

const guards = (of: object) =>
  (Reflect.getMetadata('__guards__', of) ?? []) as unknown[];

describe('Career is closed', () => {
  it('answers 410', () => {
    try {
      new CareerClosedGuard().canActivate();
      throw new Error('let through');
    } catch (e) {
      expect((e as { getStatus(): number }).getStatus()).toBe(410);
    }
  });
  it('quizzes, assessments and interviews are closed whole', () => {
    for (const c of [
      QuizzesController,
      AssessmentsController,
      InterviewController,
    ])
      expect(guards(c)).toContain(CareerClosedGuard);
  });
  it('the coach chat is closed; the tailored CV routes of Jobs and Applications are not', () => {
    const routes = Object.getOwnPropertyNames(CareerController.prototype)
      .map((k) => (CareerController.prototype as never)[k] as object)
      .filter((f) => Reflect.getMetadata('path', f));
    const closed = routes.filter((f) => guards(f).includes(CareerClosedGuard));
    const path = (f: object) => Reflect.getMetadata('path', f) as string;
    expect(closed.map(path).sort()).toEqual([
      'threads',
      'threads/:id/messages',
      'threads/:id/messages/stream',
      'threads/:id/voice/session',
    ]);
  });
});
