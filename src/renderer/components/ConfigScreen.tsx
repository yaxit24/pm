import React, { useState, useEffect } from 'react';
import { Briefcase, FileText, Sparkles, ChevronLeft, Play, Brain, Sliders } from 'lucide-react';
import { InterviewConfig } from '../App';
import {
  LLMProvider,
  PROVIDER_LABELS, PROVIDER_MODELS, PROVIDER_KEYS
} from '../api/llm';

async function ipcInvoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  if (!window.electron?.ipcRendererProxy) throw new Error('Electron IPC unavailable');
  return window.electron.ipcRendererProxy.invoke(channel as any, ...args) as Promise<T>;
}

function cn(...classes: (string | false | undefined)[]) {
  return classes.filter(Boolean).join(' ');
}

interface ConfigScreenProps {
  onStart: (config: InterviewConfig) => void;
  onBack: () => void;
}

export function ConfigScreen({ onStart, onBack }: ConfigScreenProps) {
  const [jobDesc, setJobDesc] = useState('');
  const [resume, setResume] = useState('');
  const [extra, setExtra] = useState('');
  const [llmProvider, setLlmProvider] = useState<LLMProvider>('groq');
  const [llmModel, setLlmModel] = useState('');
  const [temperature, setTemperature] = useState(0.7);
  const [autoGen, setAutoGen] = useState(true);
  const [simpleLang, setSimpleLang] = useState(true);
  const [savedProviders, setSavedProviders] = useState<Set<string>>(new Set());

  useEffect(() => {
    (async () => {
      const s = new Set<string>();
      for (const p of PROVIDER_KEYS) {
        if (await ipcInvoke<boolean>('renderer/has-api-key', p)) s.add(p);
      }
      setSavedProviders(s);
      for (const p of PROVIDER_KEYS) {
        if (s.has(p)) {
          setLlmProvider(p);
          const m = await ipcInvoke<string>('renderer/get-api-key', `${p}_model`);
          if (m) setLlmModel(m);
          break;
        }
      }
    })();
  }, []);

  const handleStart = async () => {
    const apiKey = await ipcInvoke<string>('renderer/get-api-key', llmProvider);
    onStart({
      jobDesc,
      resume,
      extra,
      llmConfig: { provider: llmProvider, apiKey, model: llmModel || undefined, temperature },
      autoGen,
      simpleLang,
    });
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      <div className="mb-5">
        <h2 className="text-[15px] font-bold text-white tracking-tight flex items-center gap-2">
          <div className="w-5 h-5 rounded bg-emerald-500/10 flex items-center justify-center">
            <Briefcase size={11} className="text-emerald-400" />
          </div>
          Interview Setup
        </h2>
        <p className="text-[12px] text-white/40 mt-1">Configure your session before going live.</p>
      </div>

      <div className="space-y-4 mb-5">
        <div>
          <label className="text-[11px] font-semibold text-white/70 mb-1.5 block flex items-center gap-1.5">
            <FileText size={10} /> Job Description
          </label>
          <textarea
            value={jobDesc}
            onChange={e => setJobDesc(e.target.value)}
            placeholder="Paste the job description or requirements..."
            className="w-full bg-white/[0.04] border border-white/[0.08] hover:border-white/15 focus:border-emerald-500/40 rounded-lg px-3 py-2.5 text-[12px] text-white placeholder-white/25 outline-none transition-all h-24 resize-none leading-relaxed"
          />
        </div>
        <div>
          <label className="text-[11px] font-semibold text-white/70 mb-1.5 block">Your Resume / Skills</label>
          <textarea
            value={resume}
            onChange={e => setResume(e.target.value)}
            placeholder="Paste your resume, key skills, or experience summary..."
            className="w-full bg-white/[0.04] border border-white/[0.08] hover:border-white/15 focus:border-emerald-500/40 rounded-lg px-3 py-2.5 text-[12px] text-white placeholder-white/25 outline-none transition-all h-24 resize-none leading-relaxed"
          />
        </div>
        <div>
          <label className="text-[11px] font-semibold text-white/70 mb-1.5 block">Extra Instructions</label>
          <textarea
            value={extra}
            onChange={e => setExtra(e.target.value)}
            placeholder="Be more technical, use casual tone, focus on leadership examples, etc..."
            className="w-full bg-white/[0.04] border border-white/[0.08] hover:border-white/15 focus:border-emerald-500/40 rounded-lg px-3 py-2.5 text-[12px] text-white placeholder-white/25 outline-none transition-all h-16 resize-none leading-relaxed"
          />
        </div>
      </div>

      <div className="border-t border-white/[0.06] pt-4 mb-5">
        <h3 className="text-[11px] font-semibold text-white/70 mb-3 flex items-center gap-1.5">
          <div className="w-4 h-4 rounded bg-blue-500/10 flex items-center justify-center">
            <Sparkles size={9} className="text-blue-400" />
          </div>
          AI Configuration
        </h3>

        <div className="mb-3">
          <label className="text-[10px] text-white/30 uppercase tracking-wider mb-1.5 block font-medium">Provider</label>
          <div className="flex gap-2 flex-wrap">
            {PROVIDER_KEYS.map(p => (
              <button
                key={p}
                onClick={() => { if (savedProviders.has(p)) { setLlmProvider(p); setLlmModel(''); } }}
                disabled={!savedProviders.has(p)}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-[11px] font-medium border transition-all',
                  llmProvider === p
                    ? 'bg-blue-500/[0.1] border-blue-500/25 text-blue-400'
                    : 'bg-white/[0.03] border-white/[0.06] text-white/50 hover:bg-white/[0.05]',
                  !savedProviders.has(p) && 'opacity-30 cursor-not-allowed hover:bg-white/[0.03]'
                )}
              >
                {PROVIDER_LABELS[p]}
              </button>
            ))}
          </div>
          {!savedProviders.has(llmProvider) && (
            <p className="text-[10px] text-red-400/80 mt-1.5">No API key saved for this provider. Open Settings to add one.</p>
          )}
        </div>

        <div className="flex gap-3 mb-3">
          <div className="flex-1">
            <label className="text-[10px] text-white/30 uppercase tracking-wider mb-1.5 block font-medium">Model</label>
            <select
              value={llmModel}
              onChange={e => setLlmModel(e.target.value)}
              className="w-full bg-white/[0.04] border border-white/[0.08] hover:border-white/15 rounded-lg px-2.5 py-2 text-[11px] text-white/80 outline-none cursor-pointer transition-all"
            >
              <option value="">Default ({PROVIDER_MODELS[llmProvider][0]})</option>
              {PROVIDER_MODELS[llmProvider].map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className="w-32">
            <label className="text-[10px] text-white/30 uppercase tracking-wider mb-1.5 block font-medium">Creativity: {temperature}</label>
            <input
              type="range" min="0" max="1" step="0.1"
              value={temperature}
              onChange={e => setTemperature(parseFloat(e.target.value))}
              className="w-full accent-emerald-500 mt-1 h-1 bg-white/10 rounded-full appearance-none cursor-pointer"
            />
          </div>
        </div>

        <div className="flex items-center justify-between mb-2 py-1">
          <div className="flex items-center gap-1.5">
            <Brain size={10} className="text-white/30" />
            <span className="text-[11px] text-white/60">Auto-generate answers</span>
          </div>
          <button
            onClick={() => setAutoGen(!autoGen)}
            className={cn(
              'w-8 h-[18px] rounded-full transition-all relative',
              autoGen ? 'bg-emerald-500' : 'bg-white/10'
            )}
          >
            <span className={cn(
              'absolute top-[1px] left-[1px] w-4 h-4 bg-white rounded-full shadow-sm transition-transform',
              autoGen && 'translate-x-3.5'
            )} />
          </button>
        </div>
        <div className="flex items-center justify-between py-1">
          <div className="flex items-center gap-1.5">
            <Sliders size={10} className="text-white/30" />
            <span className="text-[11px] text-white/60">Simple language mode</span>
          </div>
          <button
            onClick={() => setSimpleLang(!simpleLang)}
            className={cn(
              'w-8 h-[18px] rounded-full transition-all relative',
              simpleLang ? 'bg-emerald-500' : 'bg-white/10'
            )}
          >
            <span className={cn(
              'absolute top-[1px] left-[1px] w-4 h-4 bg-white rounded-full shadow-sm transition-transform',
              simpleLang && 'translate-x-3.5'
            )} />
          </button>
        </div>
      </div>

      <div className="mt-auto flex gap-2.5">
        <button
          onClick={onBack}
          className="flex-1 py-2.5 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-xl font-medium text-white/60 text-[12px] transition-all flex items-center justify-center gap-1.5"
        >
          <ChevronLeft size={13} /> Back
        </button>
        <button
          onClick={handleStart}
          disabled={!savedProviders.has(llmProvider)}
          className="flex-[2] py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-30 disabled:hover:bg-emerald-500 text-black font-semibold rounded-xl transition-all text-[12px] flex items-center justify-center gap-2"
        >
          <Play size={12} /> Start Live Interview
        </button>
      </div>
    </div>
  );
}
