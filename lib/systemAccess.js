// lib/systemAccess.js — второй замок раздела "Тизим текшируви": вход владельца + пароль SYSTEM_PASSWORD.
import crypto from 'crypto';
import { getMasterEmail } from './getMasterEmail';
import { getSessionEmail } from './apiAuth';

export const COOKIE = 'system_access';
export const TTL_SEC = 60 * 60;
const OWNER = 'javo.nur.2004@gmail.com';

export const getPassword = () => String(process.env.SYSTEM_PASSWORD || '');

export async function isOwner() {
  const email = await getSessionEmail();
  return !!email && (await getMasterEmail(email)) === OWNER;
}

const sign = (expires) =>
  crypto.createHmac('sha256', `${getPassword()}:${process.env.NEXTAUTH_SECRET || ''}`).update(String(expires)).digest('hex');

const equal = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

export const checkPassword = (value) => !!getPassword() && equal(value, getPassword());

export function issueToken(now = Date.now()) {
  const expires = now + TTL_SEC * 1000;
  return `${expires}.${sign(expires)}`;
}

export async function hasAccess(req) {
  if (!getPassword() || !(await isOwner())) return false;
  const [expires, signature] = String(req.cookies.get(COOKIE)?.value || '').split('.');
  return Number(expires) > Date.now() && equal(signature || '', sign(expires));
}

export const cookieOptions = (maxAge) => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: process.env.NODE_ENV === 'production',
  path: '/api/system',
  maxAge,
});
