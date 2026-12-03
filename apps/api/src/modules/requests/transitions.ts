import {
  assertTransition,
  TransitionError,
  type MachineActor,
  type MachineRequest,
  type RequestStatus,
  type TransitionInput,
} from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';

/** assertTransition, with refusals as the mocks answer them (D-3): not_owner 404, not_allowed_for_actor 403, else 409 { reason, status }. */
export function transitionOrThrow(
  req: MachineRequest,
  to: RequestStatus,
  actor: MachineActor,
  now: Date,
  input: TransitionInput = {},
): void {
  try {
    assertTransition(req, to, actor, now, input);
  } catch (e) {
    if (!(e instanceof TransitionError)) throw e;
    if (e.reason === 'not_owner') throw AppError.notFound('Request');
    if (e.reason === 'not_allowed_for_actor') throw AppError.forbidden();
    throw AppError.transition(e.reason, req.status);
  }
}
