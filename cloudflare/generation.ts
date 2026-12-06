import { Context, Effect, Layer, Schema } from 'effect';
import type { ApiError } from './runtime';
import { external, reject, type Env } from './runtime';
const providerReply = Schema.Struct({
  choices: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ message: Schema.Struct({ content: Schema.NullOr(Schema.String) }) }),
    ),
  ),
  response: Schema.optionalKey(Schema.String),
});
export const conceptText = (value: string) => value.trim().length > 0 && value.trim().length <= 240;

export class Generator extends Context.Service<
  Generator,
  {
    readonly generate: (
      ip: string,
      system: string,
      user: string,
    ) => Effect.Effect<readonly string[], ApiError>;
  }
>()('@daydream/Generator') {}

export function generationLayer(env: Env) {
  const generate = Effect.fn('Daydream.generate')(function* (
    ip: string,
    system: string,
    user: string,
  ) {
    const { success } = yield* external(() => env.RATE.limit({ key: ip }));
    if (!success) return yield* reject(429, 'Please wait before generating again');
    const { meta } = yield* external(() =>
      env.DB.prepare(
        "INSERT INTO ai_usage VALUES(date('now'),1) ON CONFLICT(day) DO UPDATE SET calls=calls+1 WHERE calls < ?",
      )
        .bind(Number(env.DAILY_CALLS))
        .run(),
    );
    if (!meta.changes) return yield* reject(429, 'Daily generation budget reached');
    const reply: unknown = yield* external(() =>
      env.AI.run(
        env.MODEL,
        {
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          max_tokens: 64,
          chat_template_kwargs: { enable_thinking: false },
          temperature: 0.9,
        },
        { gateway: { id: env.GATEWAY, skipCache: true, collectLog: false } },
      ),
    );
    const parseFailure = () => reject(502, 'Generation unavailable');
    const result = yield* Schema.decodeUnknownEffect(providerReply)(reply).pipe(
      Effect.mapError(parseFailure),
    );
    const lines = (result.choices?.[0]?.message.content || result.response || '')
      .trim()
      .split(/\n+/)
      .map((line) =>
        line
          .replace(/^\s*(?:\d+[.)]\s*|[-*]\s*)/, '')
          .replace(/^["* ]+|["* ]+$/g, '')
          .trim(),
      )
      .filter(conceptText);
    if (!lines.length) return yield* parseFailure();
    return lines;
  });
  return Layer.succeed(Generator, { generate });
}

export const combine = Effect.fn('Daydream.combine')(function* (ip: string, a: string, b: string) {
  const generator = yield* Generator;
  const lines = yield* generator.generate(
    ip,
    'Invent one imaginative concept combining both given concepts. Respond only with a single title, 3 to 10 words, on one line.',
    JSON.stringify([a, b]),
  );
  return lines[0];
});
