import { parentPort } from 'worker_threads';
// Assuming parakeetai-native.node will be built and copied to the correct release folder
// or we load it relatively. For now we will mock the native import to ensure build succeeds,
// or we use the real import if webpack is configured for .node files.
const native = require('../../parakeetai-native/parakeetai-native.node'); // Adjust based on build output

const activeProcesses = new Map<string, any>();

function makeKey(p: any) {
  return `${p.bundleId}:${p.pid}:${p.deviceUid}`;
}

function poll() {
  let current;
  try {
    current = native.getActiveAudioInputProcesses();
  } catch (err) {
    // Falback if native module fails to load or run
    current = [];
  }

  const currentMap = new Map(current.map((p: any) => [makeKey(p), p]));

  const newlyDetected = [...currentMap.entries()]
    .filter(([key]) => !activeProcesses.has(key))
    .map(([, p]) => p);

  const noLongerDetected = [...activeProcesses.entries()]
    .filter(([key]) => !currentMap.has(key))
    .map(([, p]) => p);

  if (newlyDetected.length > 0 || noLongerDetected.length > 0) {
    parentPort?.postMessage({
      type: 'mic-update',
      processes: current,
      newlyDetectedProcesses: newlyDetected,
      noLongerDetectedProcesses: noLongerDetected,
    });
  }

  activeProcesses.clear();
  current.forEach((p: any) => activeProcesses.set(makeKey(p), p));
}

// Start polling
poll();
const timer = setInterval(poll, 1000);

// Handle stop signal from main process
parentPort?.on('message', (msg) => {
  if (msg === 'stop') {
    clearInterval(timer);
    process.exit(0);
  }
});
