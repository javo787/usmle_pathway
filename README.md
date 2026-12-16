This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Запасной ИИ

Сначала запрос идёт в модели Gemini по очереди (`ai/core.js`). Если не ответила ни одна, а задан `GROQ_API_KEY`, его выполняет Groq (`ai/groq.js`): голос расшифровывает Whisper, отвечает gpt-oss. Это работает для бота, сайта и английского бота.

- Ключ бесплатный: console.groq.com → API Keys. Добавить и в Vercel, и на сервер бота.
- `GEMINI_MODEL` и `GROQ_MODEL` (необязательно) задают первую модель в каждой цепочке.
- Узбекский и таджикский Whisper распознаёт хуже Gemini, а произношение по расшифровке не оценить.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Кто может войти на сайт

Сайт личный, поэтому вход закрыт для чужих аккаунтов Google: иначе любой мог бы войти и тратить ключи Gemini и Groq через голос и AI-коуча.

- Входят свои почты владельца (список в `lib/getMasterEmail.js` и профиль в базе).
- `ALLOWED_EMAILS` в Vercel — дополнительные адреса через запятую (например, кто-то из семьи). После изменения нужен Redeploy.
- `ALLOW_ANY_GOOGLE_ACCOUNT=1` — аварийно вернуть вход всем, если вы сами не можете войти.
- Сессии, выданные раньше, тоже теряют доступ к ИИ: ключи тратить они больше не могут. Дневник, профиль и расходы такие сессии ещё видят, но только свои пустые данные.
