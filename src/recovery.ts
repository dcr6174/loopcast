import { chunkBackend, deleteRecording, finalizeRecording, screenKey, getMeta, type Meta } from './db';
import { withOwnership } from './ownership';
import { assembleChunks, estimateRecoveredDuration } from './lib/chunkstore';
import { makeThumb, prepareRecordedAudio } from './media';

/** Turns an interrupted recording's saved chunks into a normal library entry. */
export async function recoverRecording(meta: Meta): Promise<Meta | undefined> {
  return withOwnership(async () => {
    const current = await getMeta(meta.id);
    if (!current || current.status !== 'recording') throw new Error('This recording is no longer unfinished. Refresh the library.');
    return recoverUnfinished(current);
  });
}

export async function discardRecording(id: string): Promise<void> {
  return withOwnership(async () => {
    const current = await getMeta(id);
    if (!current || current.status !== 'recording') throw new Error('This recording is no longer unfinished. Refresh the library.');
    await deleteRecording(id);
  });
}

async function recoverUnfinished(meta: Meta): Promise<Meta | undefined> {
  const [primary, screen] = await Promise.all([
    chunkBackend.getChunks(meta.id).then(assembleChunks),
    meta.hasCamera ? chunkBackend.getChunks(screenKey(meta.id)).then(assembleChunks) : undefined,
  ]);
  const asm = primary.used ? primary : screen;
  if (!asm?.used) {
    await deleteRecording(meta.id);
    return undefined;
  }
  const blob = new Blob(asm.blobs, { type: meta.mime });
  const duration = estimateRecoveredDuration({ savedDuration: meta.duration, chunks: asm.used, startedAt: meta.createdAt, updatedAt: meta.updatedAt, chunkSeconds: 1 });
  const thumb = (primary.used && meta.thumb) || await makeThumb(blob, meta.mime);
  const alternate = primary.used && screen?.used ? new Blob(screen.blobs, { type: meta.mime }) : undefined;
  const saved = await prepareRecordedAudio(blob, alternate, duration, meta.hasAudio);
  return finalizeRecording(meta.id, saved.blob, {
    duration: saved.duration, mime: saved.blob.type, timingRepaired: saved.timingRepaired, thumb, chunks: asm.used, hasCamera: !!primary.used && meta.hasCamera, title: `${meta.title} (recovered)`,
  }, saved.screen);
}
