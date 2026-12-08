/// <reference lib="webworker" />
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import { planChunks, SAMPLE_RATE } from './lib/whisperChunks';
import type { Segment } from './lib/subtitles';
import { wordCues } from './lib/timedWords';
import { koyalModel, type CaptionLanguage, type WorkerRequest, type WorkerResponse } from './models';

declare const self: DedicatedWorkerGlobalScope;
env.wasm.numThreads = 1;
env.wasm.wasmPaths = { wasm: new URL('../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', import.meta.url).href };
const frontend = 'https://huggingface.co/spaces/adalat-ai/Koyal-browser-demo/resolve/97f97533caf93612622a5e2e4ad715f24c3e69e6/nemo80.onnx';
const post = (message: WorkerResponse) => self.postMessage(message);

let downloadBytes = 0;
let received = 0;
let reportedAt = 0;

async function modelFile(url: string): Promise<Blob> {
  const cache = await self.caches?.open('loopcast-koyal-v1').catch(() => undefined);
  const saved = await cache?.match(url);
  if (saved) {
    const blob = await saved.blob();
    received += blob.size;
    return blob;
  }
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Could not download the speech model (HTTP ${response.status}). Check your connection and try again.`);
  const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(bytes, controller) {
      received += bytes.length;
      if (performance.now() - reportedAt > 150 || received >= downloadBytes) {
        reportedAt = performance.now();
        post({ type: 'download', loaded: received, total: downloadBytes, file: url });
      }
      controller.enqueue(bytes);
    },
  }));
  const blob = await new Response(stream).blob();
  await cache?.put(url, new Response(blob)).catch(() => undefined);
  return blob;
}

async function session(url: string) {
  return InferenceSession.create(await (await modelFile(url)).arrayBuffer(), { executionProviders: ['wasm'] });
}

function best(scores: Float32Array, start: number, end: number): number {
  let winner = start;
  for (let i = start + 1; i < end; i++) if (scores[i] > scores[winner]) winner = i;
  return winner;
}

// Koyal's encoder advances every 40 ms. Its joint decoder predicts a subword and
// a duration of 0–4 encoder frames. See the model specification linked in the README.
async function decode(
  decoder: InferenceSession, encoded: Tensor, frames: number, vocabulary: string[], duration: number,
): Promise<Segment[]> {
  const [, channels, stride] = encoded.dims;
  const data = encoded.data as Float32Array;
  const blank = vocabulary.length - 1;
  const state = () => new Tensor('float32', new Float32Array(640), [1, 1, 640]);
  let hidden: Tensor = state(), memory: Tensor = state();
  const samples = new Float32Array(channels);
  const input = new Tensor('float32', samples, [1, channels, 1]);
  const label = Int32Array.of(blank);
  const target = new Tensor('int32', label, [1, 1]);
  const length = new Tensor('int32', Int32Array.of(1), [1]);
  let index = 0, emitted = 0;
  const words: Segment[] = [];
  while (index < frames) {
    for (let c = 0; c < channels; c++) samples[c] = data[c * stride + index];
    const step = await decoder.run({ encoder_outputs: input, targets: target, target_length: length, input_states_1: hidden, input_states_2: memory });
    const scores = step.outputs.data as Float32Array;
    const token = best(scores, 0, vocabulary.length);
    let advance = best(scores, vocabulary.length, scores.length) - vocabulary.length;
    if (token !== blank) {
      label[0] = token;
      hidden.dispose(); memory.dispose();
      hidden = step.output_states_1; memory = step.output_states_2;
      emitted++;
      const piece = vocabulary[token];
      if (piece && piece !== '<unk>') {
        const text = piece.replaceAll('▁', ' ').trim();
        const start = Math.min(duration, index * .04);
        const end = Math.min(duration, (index + Math.max(advance, 1)) * .04);
        if (piece.startsWith('▁') || !words.length) words.push({ text, start, end });
        else { const last = words[words.length - 1]; last.text += text; last.end = end; }
      }
    } else {
      step.output_states_1.dispose(); step.output_states_2.dispose();
    }
    step.outputs.dispose();
    if (token === blank || emitted >= 10) advance = Math.max(1, advance);
    if (advance) { index += advance; emitted = 0; }
  }
  hidden.dispose(); memory.dispose();
  return words.filter(word => word.text);
}

async function recognize(audio: Float32Array, language: CaptionLanguage) {
  const model = koyalModel(language);
  if (!model) throw new Error('Choose a supported Koyal language.');
  const base = `https://huggingface.co/${model.id}/resolve/${model.revision}/`;
  downloadBytes = model.bytes;
  post({ type: 'status', message: `Loading Koyal ${model.name} on this device (about 201 MB on first use)…` });
  const vocabText = await (await modelFile(base + 'vocab.txt')).text();
  const vocabulary: string[] = [];
  for (const line of vocabText.trim().split(/\r?\n/)) {
    const separator = line.lastIndexOf(' ');
    vocabulary[Number(line.slice(separator + 1))] = line.slice(0, separator);
  }
  const pre = await session(frontend);
  const encoder = await session(base + 'encoder-model.int8.onnx');
  const decoder = await session(base + 'decoder_joint-model.int8.onnx');
  post({ type: 'ready', device: 'wasm' });
  const chunks = planChunks(audio.length, SAMPLE_RATE, 26, 3);
  const words: Segment[] = [];
  for (const [i, chunk] of chunks.entries()) {
    const pcm = audio.subarray(chunk.start, chunk.end);
    const front = await pre.run({ waveforms: new Tensor('float32', pcm, [1, pcm.length]),
      waveforms_lens: new Tensor('int64', BigInt64Array.of(BigInt(pcm.length)), [1]) });
    const enc = await encoder.run({ audio_signal: front.features, length: front.features_lens });
    const decoded = await decode(decoder, enc.outputs, Number(enc.encoded_lengths.data[0]), vocabulary, pcm.length / SAMPLE_RATE);
    for (const word of decoded) {
      const middle = chunk.start + (word.start + word.end) * SAMPLE_RATE / 2;
      if (middle < chunk.keepStart || middle >= chunk.keepEnd) continue;
      words.push({ text: word.text, start: word.start + chunk.start / SAMPLE_RATE, end: word.end + chunk.start / SAMPLE_RATE });
    }
    for (const tensor of [...Object.values(front), ...Object.values(enc)]) tensor.dispose();
    post({ type: 'chunk', done: i + 1, total: chunks.length, segments: wordCues(words) });
  }
  post({ type: 'done', segments: wordCues(words) });
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void recognize(event.data.audio, event.data.language).catch(err => post({ type: 'error', message: err instanceof Error ? err.message : String(err) }));
};
