// Camera and microphone access helpers.
export interface DeviceOption {
  id: string;
  label: string;
}

export async function listDevices(kind: 'audioinput' | 'videoinput'): Promise<DeviceOption[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const out = all.filter((d) => d.kind === kind && d.deviceId);
    return out.map((d, i) => ({ id: d.deviceId, label: d.label || `${kind === 'audioinput' ? 'Microphone' : 'Camera'} ${i + 1}` }));
  } catch {
    return [];
  }
}

export function describeMediaError(err: unknown, what: 'microphone' | 'camera'): string {
  const name = (err as DOMException)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return `Loopcast is not allowed to use your ${what}. Allow the ${what} in your browser’s site settings, then switch it on again. You can also continue with it off.`;
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return `No ${what} was found. Plug one in or pick another device, then try again.`;
  }
  if (name === 'NotReadableError') return `Your ${what} is busy in another app. Close that app, then switch it on again.`;
  return `The ${what} could not be started (${(err as Error)?.message || name || 'unknown error'}).`;
}

export async function getMic(deviceId?: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { deviceId: deviceId ? { ideal: deviceId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
}

export async function getCamera(deviceId?: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    video: { deviceId: deviceId ? { ideal: deviceId } : undefined, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
  });
}

export function stopStream(s?: MediaStream): void {
  s?.getTracks().forEach((t) => t.stop());
}

// The setup sheet owns each preview until it transfers it to a recording.
// A permission prompt can resolve after the user switches inputs or closes setup.
export class DevicePreview {
  private generation = 0;
  stream?: MediaStream;
  pending = false;

  async enable(request: () => Promise<MediaStream>): Promise<MediaStream | undefined> {
    this.stop();
    const generation = this.generation;
    this.pending = true;
    try {
      const stream = await request();
      if (this.generation !== generation) {
        stopStream(stream);
        return;
      }
      this.stream = stream;
      return stream;
    } catch (error) {
      if (this.generation === generation) throw error;
    } finally {
      if (this.generation === generation) this.pending = false;
    }
  }

  take(): MediaStream | undefined {
    this.generation++;
    this.pending = false;
    const stream = this.stream;
    this.stream = undefined;
    return stream;
  }

  stop(): void {
    stopStream(this.take());
  }
}
