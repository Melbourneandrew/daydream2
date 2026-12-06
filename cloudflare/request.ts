import { Effect, Schema } from 'effect';
import { conceptText } from './generation';
import { reject } from './runtime';
const text = Schema.String.check(Schema.makeFilter(conceptText));
const concepts = Schema.Struct({ concept_1: text, concept_2: text });
export const readPair = Effect.fn('Daydream.readPair')(function* (request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return yield* reject(415, 'Expected JSON');
  const body = request.body;
  if (!body) return yield* reject(400, 'Missing body');
  const invalid = () => reject(400, 'Invalid JSON');
  const input = yield* Effect.acquireUseRelease(
    Effect.try({ try: () => body.getReader(), catch: invalid }),
    (reader) =>
      Effect.gen(function* () {
        let size = 0,
          source = '';
        const decoder = new TextDecoder();
        while (true) {
          const part = yield* Effect.tryPromise({ try: () => reader.read(), catch: invalid });
          if (part.done) break;
          const value: unknown = part.value;
          if (!(value instanceof Uint8Array)) return yield* invalid();
          size += value.byteLength;
          if (size > 4096) {
            yield* Effect.tryPromise({ try: () => reader.cancel(), catch: invalid });
            return yield* reject(413, 'Body too large');
          }
          source += decoder.decode(value, { stream: true });
        }
        return yield* Effect.try({
          try: (): unknown => JSON.parse(source + decoder.decode()),
          catch: invalid,
        });
      }),
    (reader) => Effect.sync(() => reader.releaseLock()),
  );
  return yield* Schema.decodeUnknownEffect(concepts)(input).pipe(
    Effect.mapError(() => reject(422, 'Provide two concepts of up to 240 characters each')),
  );
});
