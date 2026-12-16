// lib/emailAccess.js — сайт личный: входят свои аккаунты владельца и адреса из ALLOWED_EMAILS.
// Без этого любой аккаунт Google мог войти и тратить ключи Gemini и Groq через /api/voice и /api/ai-coach.
import { getMasterEmail } from './getMasterEmail';
import { isAllowed, parseEmails } from './allowList';

export async function isEmailAllowed(email) {
  const lower = String(email || '').trim().toLowerCase();
  const rules = { extra: parseEmails(process.env.ALLOWED_EMAILS), openToAll: process.env.ALLOW_ANY_GOOGLE_ACCOUNT === '1' };
  if (isAllowed(lower, rules)) return true; // быстро, без базы
  try {
    return isAllowed(lower, { ...rules, masterEmail: await getMasterEmail(lower) });
  } catch (e) {
    console.error('[access] не удалось проверить адрес:', e.message);
    return false; // при сомнении не пускаем
  }
}
