import { CanActivate, GoneException, Injectable } from '@nestjs/common';

/**
 * Career is closed (owner, 1 Jan 2027): coach chat, interviews, quizzes and assessments answer 410, so
 * nothing there can spend. Its code and the seekers' history stay. The tailored CV lives under
 * /job-seeker/career/resumes and is not part of this: Jobs and Applications use it.
 */
@Injectable()
export class CareerClosedGuard implements CanActivate {
  canActivate(): boolean {
    throw new GoneException('This part of Plato is no longer available.');
  }
}
