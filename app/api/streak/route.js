// GET /api/streak?date=YYYY-MM-DD — серия для шапки сайта. date — сегодняшний день по часам устройства.
import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import DayLog from '@/models/DayLog';
import { getSessionEmail } from '@/lib/apiAuth';
import { getMasterEmail } from '@/lib/getMasterEmail';
import { computeStreak } from '@/lib/streak';

export async function GET(req) {
  const email = await getSessionEmail();
  if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const date = new URL(req.url).searchParams.get('date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return NextResponse.json({ error: 'Date required' }, { status: 400 });

  await dbConnect();
  const logs = await DayLog.find({ userId: await getMasterEmail(email), date: { $lte: date } })
    .sort({ date: -1 })
    .limit(400)
    .select('date planning checkInAt streakReset')
    .lean();
  return NextResponse.json(computeStreak(logs, date));
}
