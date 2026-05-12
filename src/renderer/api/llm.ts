export type LLMProvider = 'groq' | 'openai' | 'anthropic' | 'gemini';

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMConfig {
  provider: LLMProvider;
  apiKey: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

const DEFAULT_MODELS: Record<LLMProvider, string> = {
  groq: 'llama-3.3-70b-versatile',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-sonnet-20241022',
  gemini: 'gemini-2.0-flash',
};

export async function* streamLLM(
  config: LLMConfig,
  messages: LLMMessage[],
  signal?: AbortSignal
): AsyncGenerator<string, void, unknown> {
  const { provider, apiKey, model, temperature = 0.7, maxTokens = 4096 } = config;
  const chosenModel = model || DEFAULT_MODELS[provider];

  if (provider === 'groq') {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: chosenModel,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Groq error: ${res.status}`);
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
  } else if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: chosenModel,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
      }),
      signal,
    });
    if (!res.ok) throw new Error(`OpenAI error: ${res.status}`);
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
  } else if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: chosenModel,
        max_tokens: maxTokens,
        temperature,
        messages: messages.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: m.content })),
        system: messages.find(m => m.role === 'system')?.content,
        stream: true,
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Anthropic error: ${res.status}`);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      for (const line of chunk.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === 'data: [done]') continue;
        if (trimmed.startsWith('data: ')) {
          try {
            const json = JSON.parse(trimmed.slice(6));
            if (json.type === 'content_block_delta') {
              const text = json.delta?.text;
              if (text) yield text;
            }
          } catch {}
        }
      }
    }
  } else if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${chosenModel}:streamGenerateContent?alt=sse&key=${apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: messages.map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        generationConfig: { temperature, maxOutputTokens: maxTokens },
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Gemini error: ${res.status}`);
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
  }
}

export function buildInterviewSystemPrompt(jobDesc: string, resume: string, extra: string): string {
  let prompt = `You are a real-time interview assistant. Give concise, accurate answers (under 100 words). Be direct and confident.`;
  if (jobDesc) prompt += `\nJob: ${jobDesc.slice(0, 500)}`;
  if (resume) prompt += `\nResume: ${resume.slice(0, 500)}`;
  if (extra) prompt += `\n${extra.slice(0, 200)}`;
  return prompt;
}

export function buildVisionPrompt(transcriptContext: string): string {
  return `You are reviewing a screenshot from a live technical interview (coding screen, shared document, or video call). Based on the recent conversation context, analyze what is shown and provide relevant help, code suggestions, or explanations.

Recent conversation:\n${transcriptContext}\n\nDescribe what you see and provide actionable assistance. Keep it concise and relevant.`;
}

export function extractQuestion(transcript: string): string | null {
  const last = transcript.trim().split('\n').pop() || '';
  if (last.length > 10 && (last.includes('?') || /^(what|how|why|when|where|who|can|could|would|will|do|does|is|are|explain|tell|describe)/i.test(last))) {
    return last;
  }
  return null;
}

export const PROVIDER_LABELS: Record<LLMProvider, string> = {
  groq: 'Groq (Fast)',
  openai: 'OpenAI',
  anthropic: 'Anthropic (Claude)',
  gemini: 'Google Gemini',
};

export const PROVIDER_MODELS: Record<LLMProvider, string[]> = {
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'mixtral-8x7b-32768', 'gemma2-9b-it'],
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4-turbo', 'gpt-3.5-turbo'],
  anthropic: ['claude-3-5-sonnet-20241022', 'claude-3-5-haiku-20241022', 'claude-3-opus-20240229'],
  gemini: ['gemini-2.0-flash', 'gemini-1.5-pro', 'gemini-1.5-flash'],
};

export const PROVIDER_KEYS: LLMProvider[] = ['groq', 'openai', 'anthropic', 'gemini'];

export async function validateApiKey(provider: LLMProvider, apiKey: string): Promise<boolean> {
  try {
    if (provider === 'groq') {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      return res.ok;
    }
    if (provider === 'openai') {
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      return res.ok;
    }
    if (provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/models', {
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      });
      return res.ok;
    }
    if (provider === 'gemini') {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
      return res.ok;
    }
  } catch {
    return false;
  }
  return false;
}
