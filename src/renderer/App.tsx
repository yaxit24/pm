import React, { useState } from 'react';
import { MemoryRouter as Router, Routes, Route } from 'react-router-dom';
import { Sparkles, Settings, Minus, X } from 'lucide-react';
import './App.css';
import { SetupScreen } from './components/SetupScreen';
import { ConfigScreen } from './components/ConfigScreen';
import { ActiveSessionScreen } from './components/ActiveSession';
import { LLMConfig } from './api/llm';

export interface InterviewConfig {
  jobDesc: string;
  resume: string;
  extra: string;
  llmConfig: LLMConfig;
  autoGen: boolean;
  simpleLang: boolean;
}

function TitleBar({ onSettings, onMinimize, onQuit }: {
  onSettings: () => void;
  onMinimize: () => void;
  onQuit: () => void;
}) {
  return (
    <div className="flex items-center justify-between px-4 py-2.5 select-none w-full border-b border-white/[0.06]">
      <div className="flex items-center gap-2.5 text-white/90 font-semibold text-[13px] drag-region">
        <div className="w-6 h-6 rounded-md bg-emerald-500/15 flex items-center justify-center">
          <Sparkles size={13} className="text-emerald-400" />
        </div>
        <span>ParakeetAI</span>
        <span className="text-[10px] text-white/30 font-medium ml-1 bg-white/[0.05] px-1.5 py-0.5 rounded-md border border-white/[0.06]">v3.2.28</span>
      </div>
      <div className="flex items-center gap-1 no-drag-region">
        <button
          onClick={onSettings}
          className="w-7 h-7 flex items-center justify-center rounded-md text-white/40 hover:text-white hover:bg-white/[0.08] transition-all"
          title="Settings"
        >
          <Settings size={13} />
        </button>
        <button
          onClick={onMinimize}
          className="w-7 h-7 flex items-center justify-center rounded-md text-white/40 hover:text-white hover:bg-white/[0.08] transition-all"
          title="Minimize"
        >
          <Minus size={13} />
        </button>
        <button
          onClick={onQuit}
          className="w-7 h-7 flex items-center justify-center rounded-md text-red-400/60 hover:text-red-400 hover:bg-red-500/10 transition-all"
          title="Quit"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}

function AppLayout() {
  const [step, setStep] = useState(0);
  const [config, setConfig] = useState<InterviewConfig | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const quitApp = () => {
    window.electron?.ipcRendererProxy?.invoke('renderer/quit-app');
  };

  const minimizeApp = () => {
    window.electron?.ipcRendererProxy?.invoke('renderer/minimize-window');
  };

  return (
    <div className="h-screen w-screen flex font-sans">
      <div className="w-full h-full bg-black/80 backdrop-blur-2xl border border-white/[0.06] shadow-[0_8px_32px_rgba(0,0,0,0.4)] rounded-2xl flex flex-col relative overflow-hidden">
        <TitleBar
          onSettings={() => setShowSettings(true)}
          onMinimize={minimizeApp}
          onQuit={quitApp}
        />

        <div className="flex-1 overflow-hidden">
          {step === 0 && (
            <SetupScreen onDone={() => setStep(1)} />
          )}

          {step === 1 && (
            <ConfigScreen
              onStart={(cfg: InterviewConfig) => { setConfig(cfg); setStep(2); }}
              onBack={() => setStep(0)}
            />
          )}

          {step === 2 && config && (
            <ActiveSessionScreen
              config={config}
              onEnd={() => setStep(1)}
            />
          )}
        </div>

        {showSettings && (
          <div className="absolute inset-0 bg-black/90 backdrop-blur-xl z-50 flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
              <span className="text-sm font-semibold text-white">Settings</span>
              <button
                onClick={() => setShowSettings(false)}
                className="w-7 h-7 flex items-center justify-center rounded-md text-white/40 hover:text-white hover:bg-white/[0.08] transition-all"
              >
                <X size={14} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <SetupScreen onDone={() => setShowSettings(false)} inline />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Router>
      <Routes>
        <Route path="/" element={<AppLayout />} />
      </Routes>
    </Router>
  );
}
