import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Camera, X, Trash2, Copy, Loader2, Sparkles, Volume2, CheckCircle2, Square } from 'lucide-react';
import { InterviewConfig } from '../App';
import { LLMMessage, streamLLM, buildInterviewSystemPrompt } from '../api/llm';
import { DeepgramStreamer } from '../api/deepgram';
import { captureScreenshot, analyzeScreenshot } from '../api/screenshot';

function cn(...c: (string | false | undefined)[]) { return c.filter(Boolean).join(' '); }
async function ipc<T>(ch: string, ...a: unknown[]): Promise<T> {
  return window.electron!.ipcRendererProxy.invoke(ch as any, ...a) as Promise<T>;
}

interface Tx { id: number; sp: 'You' | 'System' | 'interim'; txt: string; tm: string; }
interface Ans { id: number; q: string; a: string; loading: boolean; }

export function ActiveSessionScreen({ config, onEnd }: { config: InterviewConfig; onEnd: () => void }) {
  const [txs, setTxs] = useState<Tx[]>([]);
  const [ans, setAns] = useState<Ans[]>([]);
  const [listen, setListen] = useState(false);
  const [dgOk, setDgOk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showAi, setShowAi] = useState(true);
  const [vision, setVision] = useState<string | null>(null);
  const [vLoading, setVLoading] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [dgDebug, setDgDebug] = useState<string[]>([]);

  const strm = useRef<DeepgramStreamer | null>(null);
  const txId = useRef(0); const ansId = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const txRef = useRef<HTMLDivElement>(null); const aiRef = useRef<HTMLDivElement>(null);
  const lastProcessedTxCount = useRef(0);
  const aiDebounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sTx = useCallback(() => { if (txRef.current) txRef.current.scrollTop = txRef.current.scrollHeight; }, []);
  const sAi = useCallback(() => { if (aiRef.current) aiRef.current.scrollTop = aiRef.current.scrollHeight; }, []);
  useEffect(() => { sTx(); }, [txs, sTx]); useEffect(() => { sAi(); }, [ans, sAi]);

  const start = async () => {
    setErr(null); const k = await ipc<string>('renderer/get-api-key', 'deepgram');
    if (!k) { setErr('Deepgram API key missing. Add it in Settings.'); return; }
    setDgDebug([]);
    strm.current = new DeepgramStreamer(
      (t, f) => {
        const tm = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        if (f) {
          // Final result: add as permanent entry
          const id = ++txId.current;
          setTxs(p => {
            // Remove any existing interim entry and add final
            const filtered = p.filter(x => x.sp !== 'interim');
            return [...filtered, { id, sp: 'You', txt: t, tm }];
          });
        } else {
          // Interim result: show as temporary updating entry
          setTxs(p => {
            const filtered = p.filter(x => x.sp !== 'interim');
            return [...filtered, { id: -1, sp: 'interim', txt: `${t} …`, tm }];
          });
        }
      },
      e => setErr(e),
      c => setDgOk(c),
      info => setDgDebug(prev => [...prev.slice(-19), `${new Date().toLocaleTimeString()}: ${info}`])
    );
    try {
      await strm.current.start(k);
      setListen(true);
    } catch (e: any) {
      setErr(e.message || 'Failed to start transcription');
    }
  };

  const stop = () => {
    strm.current?.stop();
    strm.current = null;
    setListen(false);
    setDgOk(false);
  };

  useEffect(() => {
    if (!config.autoGen || !config.llmConfig.apiKey) return;
    const finalTxs = txs.filter(t => t.sp === 'You');
    if (finalTxs.length === 0 || finalTxs.length <= lastProcessedTxCount.current) return;

    // Fast debounce: 800ms after last final transcript
    if (aiDebounceTimer.current) clearTimeout(aiDebounceTimer.current);
    aiDebounceTimer.current = setTimeout(() => {
      const currentFinalTxs = txs.filter(t => t.sp === 'You');
      if (currentFinalTxs.length <= lastProcessedTxCount.current) return;
      lastProcessedTxCount.current = currentFinalTxs.length;

      // Last 5 sentences only — keeps prompt small = faster response
      const recentTxs = currentFinalTxs.slice(-5);

      const id = ++ansId.current;
      const shortQ = currentFinalTxs[currentFinalTxs.length - 1].txt.slice(0, 60);
      setAns(p => [...p, { id, q: shortQ, a: '', loading: true }]);

      const sys = buildInterviewSystemPrompt(config.jobDesc, config.resume, config.extra) + (config.simpleLang ? '\nBe brief.' : '');
      const msgs: LLMMessage[] = [
        { role: 'system', content: sys },
        { role: 'user', content: `Transcript:\n${recentTxs.map(t => t.txt).join('\n')}\n\nRespond concisely. If a question, answer it. If a statement, give a helpful insight.` },
      ];

      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      // Use lower maxTokens for speed
      const fastConfig = { ...config.llmConfig, maxTokens: 512 };
      (async () => {
        let full = '';
        try {
          for await (const c of streamLLM(fastConfig, msgs, ctrl.signal)) {
            full += c;
            setAns(p => p.map(a => a.id === id ? { ...a, a: full } : a));
          }
        } catch (e: any) {
          if (e.name !== 'AbortError') full += '\n[Error]';
        } finally {
          setAns(p => p.map(a => a.id === id ? { ...a, a: full, loading: false } : a));
        }
      })();
    }, 800);

    return () => {
      if (aiDebounceTimer.current) clearTimeout(aiDebounceTimer.current);
    };
  }, [txs, config]);

  const snap = async () => {
    setVLoading(true); setVision(null);
    try {
      const b64 = await captureScreenshot();
      if (!b64) { setVision('Screenshot capture failed'); return; }
      const ctx = txs.slice(-10).map(t => `${t.sp}: ${t.txt}`).join('\n');
      let full = '';
      for await (const c of analyzeScreenshot(config.llmConfig, b64, ctx)) {
        full += c;
        setVision(full);
      }
    } catch (e: any) { setVision(`Error: ${e.message}`); }
    finally { setVLoading(false); }
  };

  const copy = (id: number, t: string) => {
    navigator.clipboard.writeText(t);
    setCopied(id);
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className="h-full w-full flex flex-col">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-white/[0.06]">
        <div className="flex items-center gap-2">
          <button
            onClick={listen ? stop : start}
            className={cn(
              'flex items-center gap-2 px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-all',
              listen
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                : 'bg-white/[0.04] border-white/[0.08] text-white/50 hover:bg-white/[0.06] hover:text-white/70'
            )}
          >
            {listen ? <Mic size={12} /> : <MicOff size={12} />}
            {listen ? (dgOk ? 'Live' : 'Connecting...') : 'Start Transcription'}
            {listen && dgOk && <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse ml-0.5" />}
          </button>

          <button
            onClick={() => setShowAi(!showAi)}
            className={cn(
              'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium border transition-all',
              showAi
                ? 'bg-blue-500/10 border-blue-500/20 text-blue-400'
                : 'bg-white/[0.04] border-white/[0.08] text-white/40 hover:bg-white/[0.06]'
            )}
          >
            <Sparkles size={11} />
            AI
          </button>

          <button
            onClick={snap}
            disabled={vLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium border bg-white/[0.04] border-white/[0.08] text-white/40 hover:bg-white/[0.06] hover:text-white/70 transition-all disabled:opacity-40"
          >
            <Camera size={11} />
            {vLoading ? 'Capturing...' : 'Screen'}
          </button>
        </div>

        <button
          onClick={onEnd}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium border bg-red-500/[0.06] border-red-500/10 text-red-400/60 hover:bg-red-500/10 hover:text-red-400 transition-all"
        >
          <Square size={10} />
          End
        </button>
      </div>

      {/* Error Banner */}
      {err && (
        <div className="mx-5 mt-3 mb-1 flex items-center gap-2 bg-red-500/[0.06] border border-red-500/10 rounded-lg p-2.5">
          <Volume2 size={11} className="text-red-400 flex-shrink-0" />
          <p className="text-[11px] text-red-400/90 leading-relaxed flex-1">{err}</p>
          <button onClick={() => setErr(null)} className="text-red-400/40 hover:text-red-400 p-0.5 flex-shrink-0">
            <X size={12} />
          </button>
        </div>
      )}

      {/* Vision Panel */}
      {vision && (
        <div className="mx-5 mt-3 mb-1 bg-white/[0.03] border border-white/[0.08] rounded-xl p-3 overflow-y-auto max-h-28">
          <div className="flex justify-between items-center mb-1.5">
            <span className="text-[10px] text-white/40 flex items-center gap-1.5 font-medium">
              <Camera size={9} /> Screen Analysis
            </span>
            <button onClick={() => setVision(null)} className="text-white/20 hover:text-white/60 p-0.5 transition-all">
              <X size={10} />
            </button>
          </div>
          <p className="text-[11px] text-white/75 whitespace-pre-wrap leading-relaxed">{vision}</p>
        </div>
      )}

      {/* Main Content - Stacked: Transcript on top, AI below */}
      <div className="flex flex-col flex-1 overflow-hidden px-5 py-3 gap-3">
        {/* Live Transcript Panel (compact, top) */}
        <div className="flex flex-col shrink-0" style={{ maxHeight: '35%' }}>
          <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl flex flex-col overflow-hidden h-full">
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/[0.06]">
              <span className="text-[11px] font-semibold text-white/50 flex items-center gap-1.5">
                <Volume2 size={10} className="text-emerald-400/70" />
                Live Transcript
                {listen && dgOk && <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse ml-1" />}
              </span>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-white/20 font-medium">{txs.filter(t => t.sp === 'You').length} lines</span>
                <button onClick={() => { setTxs([]); lastProcessedTxCount.current = 0; }} className="text-white/15 hover:text-red-400 p-1 rounded transition-all" title="Clear">
                  <Trash2 size={11} />
                </button>
              </div>
            </div>
            <div ref={txRef} className="flex-1 px-3 py-2 overflow-y-auto flex flex-col gap-1.5">
              {txs.length === 0 ? (
                <div className="flex items-center justify-center h-full text-white/10 gap-2 py-3">
                  <Mic size={14} className="opacity-40" />
                  <p className="text-[11px]">Click Start to begin transcription</p>
                </div>
              ) : (
                txs.map(t => (
                  <div key={t.sp === 'interim' ? 'interim' : t.id} className={cn(
                    'px-2.5 py-1.5 rounded-lg text-[11px] leading-relaxed',
                    t.sp === 'interim'
                      ? 'bg-white/[0.02] text-white/40 italic animate-pulse border border-white/[0.04]'
                      : 'bg-emerald-500/[0.05] text-emerald-100/80 border border-emerald-500/[0.06]'
                  )}>
                    {t.txt}
                    {t.sp !== 'interim' && <span className="text-[8px] text-white/15 ml-2">{t.tm}</span>}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* AI Answers Panel (main area, below) */}
        <div className="flex-1 flex flex-col min-h-0">
          <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl flex flex-col overflow-hidden h-full">
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/[0.06]">
              <span className="text-[11px] font-semibold text-white/50 flex items-center gap-1.5">
                <Sparkles size={10} className="text-blue-400/70" />
                AI Answers
                {ans.some(a => a.loading) && <Loader2 size={10} className="animate-spin text-blue-400/50 ml-1" />}
              </span>
              <button onClick={() => { setAns([]); lastProcessedTxCount.current = txs.filter(t => t.sp === 'You').length; }} className="text-white/15 hover:text-red-400 p-1 rounded transition-all" title="Clear">
                <Trash2 size={11} />
              </button>
            </div>
            <div ref={aiRef} className="flex-1 p-3 overflow-y-auto">
              {ans.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-white/10 gap-2">
                  <Sparkles size={16} className="opacity-30" />
                  <p className="text-[11px] text-center leading-relaxed">AI answers will appear here as you speak.<br />Continuously analyzing your transcript.</p>
                </div>
              ) : (
                ans.map(a => (
                  <div key={a.id} className="mb-3 last:mb-0 border-b border-white/[0.04] last:border-0 pb-3 last:pb-0">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <p className="text-[10px] text-white/25 leading-relaxed flex-1 line-clamp-1">
                        &ldquo;{a.q}&rdquo;
                      </p>
                      <button
                        onClick={() => copy(a.id, a.a)}
                        className="text-white/15 hover:text-emerald-400 flex-shrink-0 p-0.5 rounded transition-all"
                        title="Copy answer"
                      >
                        {copied === a.id ? <CheckCircle2 size={11} className="text-emerald-400" /> : <Copy size={11} />}
                      </button>
                    </div>
                    {a.loading && !a.a ? (
                      <div className="flex items-center gap-2 text-white/20 text-[11px] py-2">
                        <Loader2 size={12} className="animate-spin" />
                        <span>Thinking...</span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-white/80 whitespace-pre-wrap leading-relaxed bg-white/[0.02] rounded-lg p-2.5 border border-white/[0.04]">
                        {a.a || '...'}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
