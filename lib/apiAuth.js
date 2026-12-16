// lib/apiAuth.js — API, которые тратят ключ Gemini, доступны только вошедшим пользователям.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { isEmailAllowed } from './emailAccess';

export async function getSessionEmail() {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email?.toLowerCase() || null;
  // Сессия, выданная до закрытия входа, тоже не даёт тратить ключи ИИ.
  return email && (await isEmailAllowed(email)) ? email : null;
}
