// lib/apiAuth.js — API, которые тратят ключ Gemini, доступны только вошедшим пользователям.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';

export async function getSessionEmail() {
  const session = await getServerSession(authOptions);
  return session?.user?.email?.toLowerCase() || null;
}
