// GET /api/system — факты о сайте, базе и боте + список проблем + последние записи журнала.
import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import DayLog from '@/models/DayLog';
import { LOGS, STATE, KEEP_DAYS, redact } from '@/lib/syslog';
import { hasAccess } from '@/lib/systemAccess';
import { diagnose } from '@/lib/diagnose';
import { getModels } from '@/ai/core';
import { getTextModels, STT_MODELS } from '@/ai/groq';

export const dynamic = 'force-dynamic';

const SITE_ENV = ['MONGODB_URI', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'GROQ_API_KEY', 'GROQ_MODEL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'NEXTAUTH_SECRET', 'NEXTAUTH_URL', 'SYSTEM_PASSWORD'];

export async function GET(req) {
  if (!(await hasAccess(req))) return NextResponse.json({ locked: true }, { status: 401 });

  const siteEnv = Object.fromEntries(SITE_ENV.map((n) => [n, !!process.env[n]]));
  const mongo = { ok: false, ms: null, error: '' };
  let bot = null;
  let logs = [];
  let today = null;

  try {
    const started = Date.now();
    await dbConnect();
    const db = mongoose.connection.db;
    await db.command({ ping: 1 });
    Object.assign(mongo, { ok: true, ms: Date.now() - started });

    const date = new URL(req.url).searchParams.get('date');
    const [state, entries, log] = await Promise.all([
      db.collection(STATE).findOne({ _id: 'bot' }),
      db.collection(LOGS).find({}, { projection: { _id: 0 } }).sort({ ts: -1 }).limit(100).toArray(),
      date ? DayLog.findOne({ userId: 'javo.nur.2004@gmail.com', date }).lean() : null,
    ]);
    bot = state;
    logs = entries;
    today = {
      exists: !!log,
      hasPlan: (log?.planning?.schedule || '').trim().length > 5,
      hourlyAnswers: log?.hourlyResponses?.length || 0,
    };
  } catch (e) {
    mongo.error = redact(e.message);
  }

  return NextResponse.json(
    {
      problems: diagnose({ mongo, siteEnv, bot }),
      mongo,
      siteEnv,
      bot,
      today,
      logs,
      models: getModels(),
      groqModels: [STT_MODELS[0], getTextModels()[0]],
      retentionDays: KEEP_DAYS,
      commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7),
      checkedAt: new Date(),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
