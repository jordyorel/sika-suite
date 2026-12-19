import { pickMsg, t } from './core';

export class ApiError extends Error {
  code: string;
  constructor(message: string, code = '') { super(message); this.code = code; }
}
export const isOffline = (err: unknown) => err instanceof ApiError && err.code === 'network';
export const errorText = (err: unknown) => (err instanceof Error ? err.message : t('Erreur', 'Error'));

/** JSON from the public API. Network failures carry the code "network". */
export async function request<T>(url: string, { body, headers, fallback }: { body?: unknown; headers?: Record<string, string>; fallback?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, body === undefined ? { cache: 'no-store', headers }
      : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(t('Connexion impossible. Vérifiez votre réseau puis réessayez.', 'Cannot connect. Check your network and try again.'), 'network');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(pickMsg(data?.error?.message) || fallback || t('Erreur', 'Error'), data?.error?.code || String(res.status));
  return data as T;
}
export const lostText = (err: unknown) => (isOffline(err) ? t('Connexion perdue. Réessayez.', 'Connection lost. Try again.') : errorText(err));
