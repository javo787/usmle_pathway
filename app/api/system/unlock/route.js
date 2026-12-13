import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import { STATE } from '@/lib/syslog';
import { COOKIE, TTL_SEC, checkPassword, cookieOptions, getPassword, isOwner, issueToken } from '@/lib/systemAccess';
import { logSite } from '@/lib/siteLog';

const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

export async function POST(req) {
  if (!(await isOwner())) return NextResponse.json({ error: 'Раздел доступен только владельцу.' }, { status: 403 });
  if (!getPassword()) {
    return NextResponse.json({ error: 'Пароль не задан. Добавьте SYSTEM_PASSWORD в Vercel и сделайте Redeploy.' }, { status: 503 });
  }

  // Счётчик попыток в базе: у serverless нет общей памяти. Нет базы — всё равно пускаем,
  // раздел нужен именно тогда, когда что-то сломано.
  let attempts = null;
  try {
    await dbConnect();
    attempts = mongoose.connection.db.collection(STATE);
  } catch {}
  const record = attempts ? await attempts.findOne({ _id: 'unlock' }) : null;
  if (record?.lockedUntil > new Date()) {
    return NextResponse.json({ error: 'Слишком много неверных попыток. Подождите 15 минут.' }, { status: 429 });
  }

  const { password } = await req.json().catch(() => ({}));
  if (!checkPassword(password || '')) {
    if (attempts) {
      const failures = (record?.failures || 0) + 1;
      const locked = failures >= MAX_FAILURES;
      await attempts.updateOne(
        { _id: 'unlock' },
        { $set: { failures: locked ? 0 : failures, lockedUntil: locked ? new Date(Date.now() + LOCK_MS) : null } },
        { upsert: true }
      );
    }
    await logSite('warn', 'Раздел "Тизим текшируви": неверный пароль');
    return NextResponse.json({ error: 'Неверный пароль.' }, { status: 401 });
  }

  if (attempts) await attempts.deleteOne({ _id: 'unlock' });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, issueToken(), cookieOptions(TTL_SEC));
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, '', cookieOptions(0));
  return res;
}
