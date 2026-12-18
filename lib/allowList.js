// lib/allowList.js — кто может войти на сайт. Чистые функции, без базы и без env: так их легко проверить.
export const OWNER = 'javo.nur.2004@gmail.com';

export const parseEmails = (value) =>
  String(value || '')
    .split(/[,\s;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

/**
 * Можно ли этому адресу на сайт.
 * masterEmail — чей это аккаунт по getMasterEmail (свои почты владельца сводятся к одной);
 * extra — адреса из ALLOWED_EMAILS; openToAll — ALLOW_ANY_GOOGLE_ACCOUNT=1 (аварийно вернуть вход всем).
 */
export function isAllowed(email, { masterEmail = null, extra = [], openToAll = false } = {}) {
  const value = String(email || '').trim().toLowerCase();
  if (!value) return false;
  if (openToAll) return true;
  return extra.includes(value) || masterEmail === OWNER;
}
