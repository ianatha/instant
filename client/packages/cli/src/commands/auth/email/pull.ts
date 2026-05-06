import { HttpClientResponse } from '@effect/platform';
import { Effect } from 'effect';
import { Schema } from 'effect';
import { CurrentApp } from '../../../context/currentApp.ts';
import { InstantHttpAuthed, withCommand } from '../../../lib/http.ts';

const NullableString = Schema.Union(Schema.String, Schema.Null);

const EmailTemplate = Schema.Struct({
  id: Schema.String,
  app_id: Schema.String,
  email_type: Schema.String,
  body: Schema.String,
  name: Schema.String,
  subject: Schema.String,
  email: NullableString,
  postmark_id: Schema.Union(Schema.Number, Schema.Null),
});

const PullEmailResponse = Schema.Union(
  Schema.Struct({
    template: Schema.Union(EmailTemplate, Schema.Null),
  }),
  EmailTemplate,
  Schema.Null,
);

export const authEmailPullCmd = Effect.fn(function* () {
  const { appId } = yield* CurrentApp;
  const http = (yield* InstantHttpAuthed).pipe(withCommand('auth email pull'));

  const emailState = yield* http
    .get(`/dash/apps/${appId}/email_templates`)
    .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(PullEmailResponse)));

  const template =
    emailState && 'template' in emailState ? emailState.template : emailState;

  yield* Effect.log(JSON.stringify(template, null, 2));
});
