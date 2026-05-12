import { LLMConfig, LLMMessage, streamLLM, buildVisionPrompt } from './llm';

export async function captureScreenshot(): Promise<string | null> {
  try {
    const base64 = (await window.electron.ipcRendererProxy.invoke(
      'renderer/capture-screenshot'
    )) as string | null;
    return base64;
  } catch (err) {
    console.error('Screenshot error:', err);
    return null;
  }
}

export async function* analyzeScreenshot(
  config: LLMConfig,
  imageBase64: string,
  transcriptContext: string,
  signal?: AbortSignal
): AsyncGenerator<string, void, unknown> {
  const { provider, apiKey, model, temperature = 0.7, maxTokens = 4096 } = config;

  const messages: LLMMessage[] = [
    {
      role: 'system',
      content:
        'You are an expert technical interview assistant analyzing a screenshot from a live interview. Provide concise, actionable help based on what you see.',
    },
    {
      role: 'user',
      content: buildVisionPrompt(transcriptContext),
    },
  ];

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: messages[0].content },
          {
            role: 'user',
            content: [
              { type: 'text', text: messages[1].content },
              {
                type: 'image_url',
                image_url: {
                  url: `data:image/png;base64,${imageBase64}`,
                  detail: 'low',
                },
              },
            ],
          },
        ],
        temperature,
        max_tokens: maxTokens,
        stream: true,
      }),
      signal,
    });
    if (!res.ok) throw new Error(`OpenAI vision error: ${res.status}`);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      for (const line of chunk.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === 'data: [DONE]') continue;
        if (trimmed.startsWith('data: ')) {
          try {
            const json = JSON.parse(trimmed.slice(6));
            const text = json.choices?.[0]?.delta?.content;
            if (text) yield text;
          } catch {}
        }
      }
    }
  } else if (provider === 'gemini') {
    const chosenModel = model || 'gemini-2.0-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${chosenModel}:streamGenerateContent?alt=sse&key=${apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: messages[0].content + '\n\n' + messages[1].content },
              {
                inlineData: {
                  mimeType: 'image/png',
                  data: imageBase64,
                },
              },
            ],
          },
        ],
        generationConfig: { temperature, maxOutputTokens: maxTokens },
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Gemini vision error: ${res.status}`);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      for (const line of chunk.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith('data: ')) {
          try {
            const json = JSON.parse(trimmed.slice(6));
            const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
            if (text) yield text;
          } catch {}
        }
      }
    }
  } else {
    // Fallback for Groq/Anthropic (no vision) — just describe the image
    yield '[Screen analysis requires OpenAI or Gemini for vision models. Using text-only context...]';
    for await (const chunk of streamLLM(config, messages, signal)) {
      yield chunk;
    }
  }
}
