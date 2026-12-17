import { lazy, type ComponentType } from 'react';

const DEFAULT_RETRIES = 3;
const RETRY_DELAYS_MS = [250, 700, 1400];

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function lazyWithRetry<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
  retries = DEFAULT_RETRIES
) {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await loader();
      } catch (err) {
        lastError = err;
        if (attempt < retries) {
          const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
          await wait(delay);
        }
      }
    }
    throw lastError;
  });
}

export function lazyNamedWithRetry<
  TKey extends string,
  TModule extends Record<TKey, ComponentType<any>>
>(
  loader: () => Promise<TModule>,
  exportName: TKey,
  retries = DEFAULT_RETRIES
) {
  return lazyWithRetry<TModule[TKey]>(
    async () => {
      const mod = await loader();
      const comp = mod[exportName];
      if (!comp) {
        throw new Error(`Lazy export "${String(exportName)}" was not found in module.`);
      }
      return { default: comp };
    },
    retries
  );
}
