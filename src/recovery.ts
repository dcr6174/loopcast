import { chunkBackend, deleteRecording, finalizeRecording, screenKey, type Meta } from './db';
import { assembleChunks, estimateRecoveredDuration } from './lib/chunkstore';
import { makeThumb } from './media';

/** Turns an interrupted recording's saved chunks into a normal library entry. */
export async function recoverRecording(meta: Meta): Promise<Meta | undefined> {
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
  return finalizeRecording(meta.id, blob, {
    duration, thumb, chunks: asm.used, hasCamera: !!primary.used && meta.hasCamera, title: `${meta.title} (recovered)`,
  }, alternate);
}
