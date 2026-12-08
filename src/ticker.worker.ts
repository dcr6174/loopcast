/// <reference lib="webworker" />
// Timer that keeps ticking when the tab is in the background (page timers get throttled there).
let id: number | undefined;
self.onmessage = (e: MessageEvent<{ start?: number; stop?: boolean }>) => {
  if (id !== undefined) clearInterval(id);
  id = undefined;
  if (e.data.start) id = self.setInterval(() => self.postMessage(0), e.data.start);
};
