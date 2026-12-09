import { isDeepStrictEqual } from 'node:util';

// Ignore MongoDB subdocument IDs when comparing persisted rows to incoming JSON.
export function sameDraftValue(left: unknown, right: unknown): boolean {
  const normalize = (value: unknown): unknown =>
    JSON.parse(
      JSON.stringify(value ?? null, (key, item: unknown) =>
        key === '_id' ? undefined : item,
      ),
    ) as unknown;
  return isDeepStrictEqual(normalize(left), normalize(right));
}
