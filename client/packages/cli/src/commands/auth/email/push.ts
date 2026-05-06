import { Effect } from 'effect';
import { pushEmail } from '../../../lib/email.ts';

export const authEmailPushCmd = Effect.fn(function* () {
  yield* pushEmail;
});
