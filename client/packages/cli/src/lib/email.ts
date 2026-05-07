import {
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  Path,
} from '@effect/platform';
import chalk from 'chalk';
import { Effect, Schema } from 'effect';
import { CurrentApp } from '../context/currentApp.ts';
import { ProjectInfo } from '../context/projectInfo.ts';
import { BadArgsError } from '../errors.ts';
import { readLocalEmailFile } from '../old.js';
import { UI } from '../ui/index.ts';
import { getEmailPathToWrite } from '../util/findConfigCandidates.ts';
import { InstantHttpAuthed, withCommand } from './http.ts';
import { writeTypescript } from './pullSchema.ts';
import { promptOk } from './ui.ts';

const EmailConfig = Schema.Struct({
  authEmail: Schema.Struct({
    subject: Schema.String,
    from: Schema.String,
    fromAddress: Schema.optional(Schema.String),
    body: Schema.String,
  }),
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

export class NoEmailFileFound extends Schema.TaggedError<NoEmailFileFound>(
  'NoEmailFileFound',
)('NoEmailFileFound', {
  message: Schema.String,
}) {}

export const readEmailConfig = (emailPath?: string) =>
  Effect.gen(function* () {
    const emailFile = yield* Effect.tryPromise({
      try: () => readLocalEmailFile(emailPath),
      catch: (e) =>
        BadArgsError.make({
          message: `Error reading instant.email.ts file: ${e}`,
        }),
    });

    if (!emailFile) {
      return yield* NoEmailFileFound.make({
        message:
          "We couldn't find your `instant.email.ts` file. Make sure it's in the root directory. (Hint: You can use an INSTANT_EMAIL_FILE_PATH environment variable to specify it.)",
      });
    }

    return yield* Schema.decodeUnknown(EmailConfig)(emailFile.email).pipe(
      Effect.catchTag('ParseError', (e) =>
        BadArgsError.make({
          message: `Invalid instant.email.ts file: ${e.message}`,
        }),
      ),
    );
  });

export const pushEmail = (emailPath?: string) =>
  Effect.gen(function* () {
    const emailConfig = yield* readEmailConfig(emailPath);
    const { appId } = yield* CurrentApp;
    const http = yield* InstantHttpAuthed;
    const authEmail = emailConfig.authEmail;
    const senderEmail = authEmail.fromAddress ?? '';

    yield* http
      .pipe(
        withCommand('auth email push'),
        HttpClient.mapRequestInputEffect(
          HttpClientRequest.bodyJson({
            'email-type': 'magic-code',
            subject: authEmail.subject,
            body: authEmail.body,
            'sender-email': senderEmail,
            'sender-name': authEmail.from,
          }),
        ),
      )
      .post(`/dash/apps/${appId}/email_templates`)
      .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Any)));

    yield* Effect.log(
      [
        chalk.green('Email template saved!'),
        '',
        chalk.bold('Pushed fields:'),
        `  Email type: ${chalk.cyan('magic-code')}`,
        `  Subject: ${chalk.cyan(authEmail.subject)}`,
        `  Sender name: ${chalk.cyan(authEmail.from)}`,
        `  Sender email: ${chalk.cyan(senderEmail || '(default)')}`,
        `  Body: ${chalk.cyan(`${authEmail.body.length} characters`)}`,
      ].join('\n'),
    );
  });

export const pullEmail = (emailPath?: string) =>
  Effect.gen(function* () {
    yield* Effect.log('Pulling email template...');

    const { appId } = yield* CurrentApp;
    const http = (yield* InstantHttpAuthed).pipe(withCommand('auth email pull'));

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

    yield* writeTypescript(fullEmailPath, generateEmailTypescriptFile(template));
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
