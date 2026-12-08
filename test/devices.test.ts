import { describe, expect, it, vi } from 'vitest';
import { DevicePreview } from '../src/devices';

function media() {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  return { stream, stop };
}

function permission() {
  let grant!: (s: MediaStream) => void;
  let deny!: (e: Error) => void;
  const result = new Promise<MediaStream>((resolve, reject) => {
    grant = resolve;
    deny = reject;
  });
  return { request: () => result, grant, deny };
}

describe('device setup permissions', () => {
  it('releases a late grant after setup closes', async () => {
    const input = new DevicePreview();
    const prompt = permission();
    const track = media();
    const result = input.enable(prompt.request);
    expect(input.pending).toBe(true);
    input.stop();
    prompt.grant(track.stream);
    expect(await result).toBeUndefined();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(input.pending).toBe(false);
  });

  it('keeps the replacement request pending when an obsolete prompt is denied', async () => {
    const input = new DevicePreview();
    const first = permission();
    const second = permission();
    const old = input.enable(first.request);
    const current = input.enable(second.request);
    first.deny(new Error('denied'));
    expect(await old).toBeUndefined();
    expect(input.pending).toBe(true);
    const track = media();
    second.grant(track.stream);
    expect(await current).toBe(track.stream);
    expect(input.take()).toBe(track.stream);
    input.stop();
    expect(track.stop).not.toHaveBeenCalled();
  });

  it('releases an active stream when switching and exposes the current permission error', async () => {
    const input = new DevicePreview();
    const track = media();
    await input.enable(async () => track.stream);
    await expect(input.enable(async () => { throw new Error('blocked'); })).rejects.toThrow('blocked');
    expect(track.stop).toHaveBeenCalledOnce();
    expect(input.pending).toBe(false);
    expect(input.stream).toBeUndefined();
  });
});
