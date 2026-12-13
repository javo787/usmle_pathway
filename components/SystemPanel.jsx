'use client';

// Созлама → Тизим текшируви. Личный раздел владельца, поэтому сервисы названы как есть.
import React, { useCallback, useState } from 'react';
import { Activity, ChevronDown, ClipboardCopy, Loader, Lock, RefreshCw } from 'lucide-react';

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().split('T')[0];
const time = (d) => (d ? new Date(d).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

function Row({ label, ok, value }) {
  return (
    <div className="flex items-start justify-between gap-3 text-xs py-1">
      <span className="opacity-60">{label}</span>
      <span className={`font-bold text-right break-all ${ok === true ? 'text-emerald-500' : ok === false ? 'text-red-500' : ''}`}>{value}</span>
    </div>
  );
}

function Block({ title, children }) {
  return (
    <div className="rounded-xl border border-current/10 p-3">
      <div className="text-[10px] font-black uppercase tracking-widest opacity-40 mb-1">{title}</div>
      {children}
    </div>
  );
}

const Env = ({ env }) =>
  Object.entries(env || {}).map(([name, set]) => (
    <Row key={name} label={name} ok={set || undefined} value={set ? 'задана' : 'нет'} />
  ));

export default function SystemPanel({ theme }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [models, setModels] = useState(null);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setBusy('load');
    setError('');
    try {
      const res = await fetch(`/api/system?date=${today()}`, { cache: 'no-store' });
      if (res.status === 401) {
        setData(null);
        setLocked(true);
      } else if (res.ok) {
        setData(await res.json());
        setLocked(false);
      } else setError(`Сайт ответил ошибкой ${res.status}. Посмотрите Vercel → Logs.`);
    } catch {
      setError('Нет связи с сайтом.');
    } finally {
      setBusy('');
    }
  }, []);

  const toggle = () => {
    if (!open && !data) load();
    setOpen(!open);
  };

  const unlock = async (e) => {
    e.preventDefault();
    setBusy('unlock');
    setError('');
    try {
      const res = await fetch('/api/system/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return setError(json.error || `Ошибка ${res.status}`);
      setPassword('');
      await load();
    } catch {
      setError('Нет связи с сайтом.');
    } finally {
      setBusy('');
    }
  };

  const lock = async () => {
    await fetch('/api/system/unlock', { method: 'DELETE' }).catch(() => {});
    setData(null);
    setModels(null);
    setLocked(true);
  };

  const checkModels = async () => {
    setBusy('check');
    try {
      const res = await fetch('/api/system/check', { method: 'POST' });
      if (res.status === 401) return lock();
      setModels((await res.json()).results);
    } catch {
      setError('Проверка ИИ не удалась.');
    } finally {
      setBusy('');
    }
  };

  const logs = (data?.logs || []).filter((l) => !onlyErrors || l.level === 'error');

  const copy = async () => {
    const report = [
      ...data.problems.map((p) => `[${p.level}] ${p.title} — ${p.hint}`),
      ...logs.map((l) => `${l.ts} ${l.source} ${l.level}: ${l.message}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(report || 'Проблем не найдено.');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Браузер не дал скопировать.');
    }
  };

  const bot = data?.bot;

  return (
    <div className="mb-6">
      <button
        onClick={toggle}
        aria-expanded={open}
        className={`w-full p-3 rounded-xl border flex items-center justify-between text-sm font-bold ${theme.input} ${theme.text}`}
      >
        <span className="flex items-center gap-2"><Activity size={16} /> Тизим текшируви</span>
        <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className={`mt-3 space-y-3 ${theme.text}`}>
          {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
          {busy === 'load' && !data && <p className="text-xs opacity-60">Проверяю…</p>}

          {locked && (
            <form onSubmit={unlock} className="flex gap-2">
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Пароль"
                autoComplete="current-password"
                aria-label="Пароль раздела"
                className={`flex-1 min-w-0 p-3 rounded-xl text-sm border ${theme.input}`}
              />
              <button disabled={!password || busy === 'unlock'} className={`px-4 rounded-xl text-xs font-bold ${theme.button}`}>
                {busy === 'unlock' ? <Loader size={14} className="animate-spin" /> : 'Открыть'}
              </button>
            </form>
          )}

          {data && (
            <>
              <div className="flex gap-2">
                <button onClick={load} className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${theme.button}`}>
                  <RefreshCw size={13} className={busy === 'load' ? 'animate-spin' : ''} /> Обновить
                </button>
                <button onClick={lock} className={`px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 border ${theme.input}`}>
                  <Lock size={13} /> Закрыть
                </button>
              </div>

              <Block title="Где проблема">
                {data.problems.length === 0 && <p className="text-xs font-bold text-emerald-500">Проблем не найдено. ИИ проверьте кнопкой ниже.</p>}
                {data.problems.map((p) => (
                  <div key={p.title} className="py-1">
                    <p className={`text-xs font-black ${p.level === 'error' ? 'text-red-500' : 'text-amber-500'}`}>{p.title}</p>
                    <p className="text-[11px] opacity-70">{p.hint}</p>
                  </div>
                ))}
              </Block>

              <Block title="ИИ: Gemini, затем Groq">
                <Row label="Gemini по порядку" value={data.models.join(' → ')} />
                <Row label="Запас: Groq" value={data.siteEnv.GROQ_API_KEY ? data.groqModels.join(' → ') : 'нет GROQ_API_KEY'} />
                {models?.map((m) => (
                  <div key={m.model}>
                    <Row label={m.model} ok={m.ok} value={m.ok ? `работает, ${m.ms} мс` : m.error} />
                    {!m.ok && <p className="text-[10px] opacity-60 break-all">{m.detail}</p>}
                  </div>
                ))}
                <button onClick={checkModels} disabled={busy === 'check'} className={`w-full mt-2 py-2 rounded-xl text-xs font-bold ${theme.button}`}>
                  {busy === 'check' ? 'Проверяю…' : 'Проверить ИИ сейчас'}
                </button>
              </Block>

              <Block title="Telegram-бот">
                {!bot?.seenAt ? (
                  <p className="text-xs text-red-500">Сигналов ещё не было.</p>
                ) : (
                  <>
                    <Row label="Последний сигнал" value={time(bot.seenAt)} />
                    <Row label="Работает без перезапуска" value={`${Math.floor(bot.uptimeSec / 3600)} ч ${Math.floor((bot.uptimeSec % 3600) / 60)} мин`} />
                    <Row label="Telegram API" ok={bot.telegramOk} value={bot.telegramOk ? `@${bot.botName}` : 'ошибка'} />
                    <Row label="Юзербот" ok={bot.userbot || undefined} value={bot.userbot ? 'подключён' : 'нет'} />
                    <Row label="Английский бот" ok={bot.englishBot || undefined} value={bot.englishBot ? 'запущен' : 'выключен'} />
                    <Row label="Последнее голосовое OK" value={bot.lastVoiceOkAt ? `${time(bot.lastVoiceOkAt)} · ${bot.lastVoiceModel}` : '—'} />
                    <Row label="Node.js" value={bot.node} />
                  </>
                )}
              </Block>

              <Block title="MongoDB и сегодняшний день">
                <Row label="MongoDB" ok={data.mongo.ok} value={data.mongo.ok ? `${data.mongo.ms} мс` : data.mongo.error} />
                {data.today && (
                  <>
                    <Row label="План на сегодня" ok={data.today.hasPlan} value={data.today.hasPlan ? 'есть' : 'нет'} />
                    <Row label="Ежечасных ответов" value={data.today.hourlyAnswers} />
                  </>
                )}
              </Block>

              <Block title={`Сайт (Vercel)${data.commit ? ` · ${data.commit}` : ''}`}><Env env={data.siteEnv} /></Block>
              {bot?.env && <Block title="Сервер бота"><Env env={bot.env} /></Block>}

              <Block title={`Журнал ошибок за ${data.retentionDays} дней`}>
                <div className="flex gap-2 my-2">
                  <button onClick={() => setOnlyErrors(!onlyErrors)} aria-pressed={onlyErrors} className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold border ${theme.input}`}>
                    {onlyErrors ? 'Показаны ошибки' : 'Показаны все'}
                  </button>
                  <button onClick={copy} className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold border flex items-center justify-center gap-1 ${theme.input}`}>
                    <ClipboardCopy size={12} /> {copied ? 'Скопировано' : 'Копировать'}
                  </button>
                </div>
                {logs.length === 0 && <p className="text-xs opacity-60">Записей нет.</p>}
                <ol className="max-h-80 overflow-auto space-y-1.5 font-mono text-[10px]">
                  {logs.map((l, i) => (
                    <li key={`${l.ts}-${i}`} className={`border-l-2 pl-2 break-all ${l.level === 'error' ? 'border-red-500' : 'border-amber-500'}`}>
                      <span className="opacity-50">{time(l.ts)} {l.source}</span> {l.message}
                    </li>
                  ))}
                </ol>
              </Block>
            </>
          )}
        </div>
      )}
    </div>
  );
}
