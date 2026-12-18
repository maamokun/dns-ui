import { toast } from 'sonner';
import { mutate } from 'swr';
import { apiFetch, ApiError } from './client';

/** Global SWR fetcher: keys are API paths, e.g. `/servers/${id}/zones`. */
export const fetcher = (path: string) => apiFetch(path);

/** Fetcher for optional data: a failed request resolves to `fallback` instead of erroring. */
export const orFallback =
  <T,>(fallback: T) =>
  (path: string) =>
    apiFetch<T>(path).catch(() => fallback);

/** SWR options that report a failed load as a toast (stable id, so retries don't stack). */
export const toastOnError = (fallback: string, id: string) => ({
  onError: (err: unknown) => {
    toast.error(err instanceof ApiError ? err.message : fallback, { id });
  },
});

/** Drop every cached response, e.g. when the session ends, so the next user never sees it. */
export const clearSwrCache = () => mutate(() => true, undefined, { revalidate: false });
