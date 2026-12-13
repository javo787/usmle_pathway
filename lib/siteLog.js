// lib/siteLog.js — запись ошибок сайта в тот же журнал, что и у бота.
import dbConnect from './mongodb';
import { writeLog } from './syslog';

export async function logSite(level, message) {
  console[level](message);
  try {
    await dbConnect();
    await writeLog('site', level, message);
  } catch {
    // журнал не должен ломать основной запрос
  }
}
