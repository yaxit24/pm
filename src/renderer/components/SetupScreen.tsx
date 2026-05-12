import React, { useState, useEffect } from 'react';
import { Volume2, Brain, CheckCircle2, AlertCircle, Loader2, X, KeyRound } from 'lucide-react';
import {
  LLMProvider, validateApiKey,
  PROVIDER_LABELS, PROVIDER_MODELS, PROVIDER_KEYS
} from '../api/llm';

async function ipcInvoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  if (!window.electron?.ipcRendererProxy) throw new Error('Electron IPC unavailable');
  return window.electron.ipcRendererProxy.invoke(channel as any, ...args) as Promise<T>;
}

function cn(...classes: (string | false | undefined)[]) {
  return classes.filter(Boolean).join(' ');
}

interface SetupScreenProps {
  onDone: () => void;
  inline?: boolean;
}

export function SetupScreen({ onDone, inline }: SetupScreenProps) {
  const [deepgramKey, setDeepgramKey] = useState('');
  const [llmProvider, setLlmProvider] = useState<LLMProvider>('groq');
  const [llmKey, setLlmKey] = useState('');
  const [llmModel, setLlmModel] = useState('');
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [validating, setValidating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const s = new Set<string>();
      if (await ipcInvoke<boolean>('renderer/has-api-key', 'deepgram')) s.add('deepgram');
      for (const p of PROVIDER_KEYS) {
        if (await ipcInvoke<boolean>('renderer/has-api-key', p)) s.add(p);
      }
      setSaved(s);
    })();
  }, []);

  const saveDeepgram = async () => {
    setError(null);
    if (!deepgramKey.trim()) { setError('Enter a Deepgram API key'); return; }
    setValidating('deepgram');
    try {
      const res = await fetch('https://api.deepgram.com/v1/auth/token', {
        headers: { Authorization: `Token ${deepgramKey.trim()}` },
      });
      if (!res.ok) throw new Error('Invalid Deepgram key');
      await ipcInvoke('renderer/set-api-key', 'deepgram', deepgramKey.trim());
      setSaved(prev => new Set(prev).add('deepgram'));
      setDeepgramKey('');
    } catch (e: any) {
      setError(e.message || 'Failed to validate Deepgram key');
    } finally {
      setValidating(null);
    }
  };

  const saveLLM = async () => {
    setError(null);
    if (!llmKey.trim()) { setError(`Enter a ${PROVIDER_LABELS[llmProvider]} API key`); return; }
    setValidating('llm');
    try {
      const ok = await validateApiKey(llmProvider, llmKey.trim());
      if (!ok) throw new Error(`Invalid ${PROVIDER_LABELS[llmProvider]} key`);
      await ipcInvoke('renderer/set-api-key', llmProvider, llmKey.trim());
      if (llmModel) await ipcInvoke('renderer/set-api-key', `${llmProvider}_model`, llmModel);
      setSaved(prev => new Set(prev).add(llmProvider));
      setLlmKey('');
    } catch (e: any) {
      setError(e.message || 'Failed to validate API key');
    } finally {
      setValidating(null);
    }
  };

  const clearKey = async (provider: string) => {
    await ipcInvoke('renderer/set-api-key', provider, '');
    setSaved(prev => {
      const n = new Set(prev);
      n.delete(provider);
      return n;
    });
  };

  const ready = saved.has('deepgram') && Array.from(saved).some(p => PROVIDER_KEYS.includes(p as LLMProvider));

  return (
    <div className={cn('flex-1 flex flex-col p-6 overflow-y-auto', inline && 'p-5')}>
      {!inline && (
        <div className="mb-6">
          <h2 className="text-[15px] font-bold text-white tracking-tight">API Setup</h2>
          <p className="text-[12px] text-white/40 mt-1">Configure your keys. All stored encrypted locally.</p>
        </div>
      )}

      {error && (
        <div className="mb-4 flex items-start gap-2 bg-red-500/[0.08] border border-red-500/15 rounded-lg p-3">
          <AlertCircle size={14} className="text-red-400 mt-0.5 flex-shrink-0" />
          <p className="text-[11px] text-red-400 leading-relaxed">{error}</p>
        </div>
      )}

      {/* Deepgram */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2.5">
          <div className="w-5 h-5 rounded bg-emerald-500/10 flex items-center justify-center">
            <Volume2 size={11} className="text-emerald-400" />
          </div>
          <span className="text-[12px] font-semibold text-white/90">Deepgram API Key</span>
          {saved.has('deepgram') && (
            <div className="ml-auto flex items-center gap-1.5">
              <CheckCircle2 size={12} className="text-emerald-400" />
              <button onClick={() => clearKey('deepgram')} className="text-white/20 hover:text-red-400 transition-colors p-0.5">
                <X size={11} />
              </button>
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <input
            type="password"
            value={deepgramKey}
            onChange={e => setDeepgramKey(e.target.value)}
            placeholder={saved.has('deepgram') ? 'Key saved — enter new to replace' : 'dg_...'}
            className="flex-1 bg-white/[0.04] border border-white/[0.08] hover:border-white/15 focus:border-emerald-500/40 rounded-lg px-3 py-2 text-[12px] text-white placeholder-white/25 outline-none transition-all"
          />
          <button
            onClick={saveDeepgram}
            disabled={validating === 'deepgram'}
            className="bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 text-emerald-400 px-3 py-2 rounded-lg text-[11px] font-semibold transition-all disabled:opacity-40 flex items-center gap-1.5"
          >
            {validating === 'deepgram' ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />}
            Save
          </button>
        </div>
        <p className="text-[10px] text-white/25 mt-1.5 ml-0.5">Required for live transcription. Get one at deepgram.com</p>
      </div>

      {/* LLM Provider */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2.5">
          <div className="w-5 h-5 rounded bg-blue-500/10 flex items-center justify-center">
            <Brain size={11} className="text-blue-400" />
          </div>
          <span className="text-[12px] font-semibold text-white/90">AI Provider</span>
        </div>
        <div className="grid grid-cols-2 gap-2 mb-3">
          {PROVIDER_KEYS.map(p => (
            <button
              key={p}
              onClick={() => { setLlmProvider(p); setLlmModel(''); }}
              className={cn(
                'relative px-3 py-2.5 rounded-lg text-[11px] font-medium border transition-all text-left',
                llmProvider === p
                  ? 'bg-blue-500/[0.1] border-blue-500/25 text-blue-400'
                  : 'bg-white/[0.03] border-white/[0.06] text-white/50 hover:bg-white/[0.06] hover:border-white/10'
              )}
            >
              {saved.has(p) && (
                <CheckCircle2 size={10} className="absolute top-1.5 right-1.5 text-emerald-400" />
              )}
              {PROVIDER_LABELS[p]}
            </button>
          ))}
        </div>
      </div>

      <div className="flex gap-2 mb-2">
        <input
          type="password"
          value={llmKey}
          onChange={e => setLlmKey(e.target.value)}
          placeholder={saved.has(llmProvider) ? 'Key saved' : `${PROVIDER_LABELS[llmProvider]} API key...`}
          className="flex-1 bg-white/[0.04] border border-white/[0.08] hover:border-white/15 focus:border-blue-500/40 rounded-lg px-3 py-2 text-[12px] text-white placeholder-white/25 outline-none transition-all"
        />
        <select
          value={llmModel}
          onChange={e => setLlmModel(e.target.value)}
          className="bg-white/[0.04] border border-white/[0.08] hover:border-white/15 rounded-lg px-2.5 py-2 text-[11px] text-white/70 outline-none cursor-pointer transition-all"
        >
          <option value="">Default</option>
          {PROVIDER_MODELS[llmProvider].map(m => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
        <button
          onClick={saveLLM}
          disabled={validating === 'llm'}
          className="bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/20 text-blue-400 px-3 py-2 rounded-lg text-[11px] font-semibold transition-all disabled:opacity-40 flex items-center gap-1.5"
        >
          {validating === 'llm' ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />}
          Save
        </button>
      </div>

      {ready && !inline && (
        <button
          onClick={onDone}
          className="mt-auto w-full bg-emerald-500 hover:bg-emerald-400 text-black font-semibold py-2.5 rounded-xl transition-all text-[13px] flex items-center justify-center gap-2"
        >
          Continue
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
        </button>
      )}

      {inline && ready && (
        <button
          onClick={onDone}
          className="mt-4 w-full bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 text-emerald-400 font-semibold py-2 rounded-xl transition-all text-[12px]"
        >
          Done
        </button>
      )}
    </div>
  );
}
