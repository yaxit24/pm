export type TranscriptCallback = (text: string, isFinal: boolean) => void;
export type DebugCallback = (info: string) => void;

// Helper to call IPC
function ipc<T>(channel: string, ...args: unknown[]): Promise<T> {
  return window.electron!.ipcRendererProxy.invoke(channel as any, ...args) as Promise<T>;
}

// Helper to listen to IPC events from main process
function ipcOn(channel: string, fn: (...args: unknown[]) => void): () => void {
  return window.electron!.ipcRendererProxy.on(channel as any, fn);
}

/**
 * DeepgramStreamer — uses Electron main process for the WebSocket connection.
 *
 * Why: Browser WebSockets cannot set custom HTTP headers. Deepgram requires
 * `Authorization: Token <key>` header. The main process uses Node.js `ws`
 * library which supports custom headers, solving the auth problem.
 *
 * Flow:
 *   Renderer: captures microphone → sends audio chunks via IPC
 *   Main:     WebSocket to Deepgram with Authorization header
 *   Main→Renderer: transcript events via IPC
 */
export class DeepgramStreamer {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private onTranscript: TranscriptCallback;
  private onError: (err: string) => void;
  private onConnectionChange: (connected: boolean) => void;
  private onDebug: DebugCallback;
  private isConnected = false;
  private cleanups: (() => void)[] = [];
  private audioChunksSent = 0;
  private msgsReceived = 0;

  constructor(
    onTranscript: TranscriptCallback,
    onError: (err: string) => void,
    onConnectionChange: (connected: boolean) => void,
    onDebug?: DebugCallback
  ) {
    this.onTranscript = onTranscript;
    this.onError = onError;
    this.onConnectionChange = onConnectionChange;
    this.onDebug = onDebug || (() => {});
  }

  async start(apiKey: string) {
    try {
      // 1. Get microphone access first
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: 48000, channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });

      // 2. Set up IPC listeners for events from main process
      this.cleanups.push(
        ipcOn('deepgram-transcript', (text: unknown, isFinal: unknown) => {
          this.msgsReceived++;
          console.log('[DG] transcript:', text, 'final:', isFinal);
          this.onDebug(`Transcript #${this.msgsReceived} final=${isFinal}: "${(text as string).slice(0, 40)}"`);
          this.onTranscript(text as string, isFinal as boolean);
        })
      );
      this.cleanups.push(
        ipcOn('deepgram-connection', (connected: unknown) => {
          console.log('[DG] connection:', connected);
          this.isConnected = connected as boolean;
          this.onConnectionChange(this.isConnected);
          this.onDebug(`Connection: ${connected}`);
        })
      );
      this.cleanups.push(
        ipcOn('deepgram-error', (msg: unknown) => {
          console.error('[DG] error:', msg);
          this.onError(msg as string);
        })
      );
      this.cleanups.push(
        ipcOn('deepgram-log', (msg: unknown) => {
          console.log('[DG main]', msg);
          this.onDebug(`[main] ${msg}`);
        })
      );

      // 3. Start WebSocket in main process (with proper Authorization header)
      const result = await ipc<{ ok: boolean; error?: string }>('deepgram-start', apiKey);
      if (!result.ok) {
        this.onError(result.error || 'Failed to connect to Deepgram');
        this.cleanup();
        return;
      }

      this.isConnected = true;
      this.onConnectionChange(true);

      // 4. Start recording and send audio chunks to main process via IPC
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : undefined;

      this.mediaRecorder = mimeType
        ? new MediaRecorder(this.stream, { mimeType })
        : new MediaRecorder(this.stream);

      console.log('[DG] MediaRecorder using mimeType:', this.mediaRecorder.mimeType);
      this.onDebug(`MediaRecorder: ${this.mediaRecorder.mimeType}`);

      this.mediaRecorder.ondataavailable = async (event) => {
        if (event.data.size > 0 && this.isConnected) {
          const buffer = await event.data.arrayBuffer();
          // Send as Uint8Array - more reliable IPC serialization than raw ArrayBuffer
          const bytes = new Uint8Array(buffer);
          ipc('deepgram-audio', bytes);
          this.audioChunksSent++;
          if (this.audioChunksSent <= 3 || this.audioChunksSent % 20 === 0) {
            console.log(`[DG] Sent audio chunk #${this.audioChunksSent} size=${bytes.length}`);
            this.onDebug(`Audio #${this.audioChunksSent} size=${bytes.length}`);
          }
        }
      };

      this.mediaRecorder.onstop = () => {
        ipc('deepgram-stop');
      };

      this.mediaRecorder.start(250);
    } catch (err: any) {
      if (err.name === 'NotAllowedError') {
        this.onError('Microphone access denied. Check System Settings > Privacy & Security > Microphone.');
      } else {
        this.onError(err.message || 'Failed to start microphone');
      }
      this.cleanup();
    }
  }

  private cleanup() {
    this.cleanups.forEach(fn => fn());
    this.cleanups = [];
  }

  stop() {
    try { this.mediaRecorder?.stop(); } catch {}
    try { this.stream?.getTracks().forEach((t) => t.stop()); } catch {}
    ipc('deepgram-stop').catch(() => {});
    this.cleanup();
    this.isConnected = false;
    this.onConnectionChange(false);
  }

  get connected() {
    return this.isConnected;
  }
}
