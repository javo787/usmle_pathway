import { NextResponse } from 'next/server';
import { getSessionEmail } from '@/lib/apiAuth';
import { generate } from '@/ai/core';
import { logSite } from '@/lib/siteLog';

export const maxDuration = 60;

export async function POST(req) {
  try {
    if (!(await getSessionEmail())) {
      return NextResponse.json({ error: 'Аввал тизимга киринг.' }, { status: 401 });
    }
    const { text } = await req.json();

    const systemPrompt = `
      You are a strict English tutor for a medical student. 
      Analyze the following text: "${text}"
      
      Output ONLY a JSON object with these 3 fields:
      1. level: Estimated CEFR level (A1, A2, B1, B2, C1, C2).
      2. feedback: A short verification of grammar and vocabulary.
      3. tip: One actionable tip to improve.
      
      Do not use Markdown formatting (no \`\`\`json). Just raw JSON.
    `;

    const { text: aiText } = await generate({ parts: [{ text: systemPrompt }], timeoutMs: 18000, deadlineMs: 55000 });

    // Очистка от маркдауна, если AI вдруг его добавил
    const cleanJson = aiText.replace(/```json/g, '').replace(/```/g, '').trim();
    
    let result;
    try {
      result = JSON.parse(cleanJson);
    } catch (e) {
      // Если AI вернул просто текст, а не JSON
      result = { 
        level: "N/A", 
        feedback: aiText, 
        tip: "Could not parse detailed stats." 
      };
    }

    return NextResponse.json(result);

  } catch (error) {
    await logSite('error', `ai-check: ${error.message}`);
    return NextResponse.json(
      { error: "Failed to check text. " + error.message },
      { status: 500 }
    );
  }
}
