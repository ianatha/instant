import { HttpClientResponse, Path } from '@effect/platform';
import { Effect, Schema } from 'effect';
import type { OptsFromCommand, pullDef } from '../index.ts';
import { CurrentApp } from '../context/currentApp.ts';
import { ProjectInfo } from '../context/projectInfo.ts';
import { BadArgsError } from '../errors.ts';
import { readLocalEmailFile } from '../old.js';
import { UI } from '../ui/index.ts';
import { getEmailPathToWrite } from '../util/findConfigCandidates.ts';
import { InstantHttpAuthed, withCommand } from '../lib/http.ts';
import { pullSchema, writeTypescript } from '../lib/pullSchema.ts';
import { pullPerms } from '../lib/pullPerms.ts';
import { promptOk } from '../lib/ui.ts';

export type SchemaPermsOrBoth = 'schema' | 'perms' | 'all';

export const pullCommand = (
  arg: SchemaPermsOrBoth,
  opts: OptsFromCommand<typeof pullDef>,
) =>
  Effect.gen(function* () {
    arg ||= 'all';
    if (arg === 'schema' || arg === 'all') {
      yield* pullSchema({
        experimentalTypePreservation: opts.experimentalTypePreservation,
      });
    }
    if (arg === 'perms' || arg === 'all') {
      yield* pullPerms;
    }
  });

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

export const pullEmail = (emailPath?: string) =>
  Effect.gen(function* () {
    yield* Effect.log('Pulling email template...');

    const { appId } = yield* CurrentApp;
    const http = (yield* InstantHttpAuthed).pipe(
      withCommand('auth email pull'),
    );

    const emailState = yield* http
      .get(`/dash/apps/${appId}/email_templates`)
      .pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(PullEmailResponse)),
      );

    const template =
      emailState && 'template' in emailState ? emailState.template : emailState;

    if (!template) {
      yield* Effect.log('No email template configured. Skipping.');
      return;
    }

    const prevEmailFile = yield* Effect.tryPromise({
      try: () => readLocalEmailFile(emailPath),
      catch: (e) =>
        BadArgsError.make({
          message: `Error reading local email file: ${e}`,
        }),
    });

    const shortEmailPath =
      prevEmailFile?.path ?? emailPath ?? getEmailPathToWrite();

    if (prevEmailFile) {
      const shouldContinue = yield* promptOk({
        promptText: `This will overwrite your local ${shortEmailPath} file, OK to proceed?`,
        modifyOutput: UI.modifiers.yPadding,
        inline: true,
      });
      if (!shouldContinue) return;
    }

    const path = yield* Path.Path;
    const { pkgDir } = yield* ProjectInfo;
    const fullEmailPath = shortEmailPath.startsWith('/')
      ? shortEmailPath
      : path.join(pkgDir, shortEmailPath);

    yield* writeTypescript(
      fullEmailPath,
      generateEmailTypescriptFile(template),
    );
    yield* Effect.log('Wrote email template to ' + shortEmailPath);
  });

const generateEmailTypescriptFile = (template: typeof EmailTemplate.Type) => {
  const fromAddress = template.email
    ? JSON.stringify(template.email)
    : 'undefined';

  return `const email = {
  authEmail: {
    subject: ${JSON.stringify(template.subject)},
    from: ${JSON.stringify(template.name)},
    fromAddress: ${fromAddress},
    body: ${toTemplateLiteral(template.body)},
  },
};

export default email;
`;
};

const toTemplateLiteral = (value: string) =>
  `\`${value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')}\``;
