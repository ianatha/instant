import { Effect } from 'effect';
import { pullEmail } from '../../../lib/email.ts';

type AuthEmailPullOpts = {
  file?: string;
};

export const authEmailPullCmd = Effect.fn(function* (opts: AuthEmailPullOpts) {
  yield* pullEmail(opts.file);
});
