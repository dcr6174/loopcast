import { chunkBackend, deleteRecording, finalizeRecording, type Meta } from './db';
import { assembleChunks, estimateRecoveredDuration } from './lib/chunkstore';
import { makeThumb } from './media';

/** Turns an interrupted recording's saved chunks into a normal library entry. */
export async function recoverRecording(meta: Meta): Promise<Meta | undefined> {
  const rows = await chunkBackend.getChunks(meta.id);
  const asm = assembleChunks(rows);
  if (asm.used === 0) {
    await deleteRecording(meta.id);
    return undefined;
  }
  const blob = new Blob(asm.blobs, { type: meta.mime });
  const duration = estimateRecoveredDuration({ savedDuration: meta.duration, chunks: asm.used, startedAt: meta.createdAt, updatedAt: meta.updatedAt, chunkSeconds: 1 });
  const thumb = meta.thumb ?? (await makeThumb(blob, meta.mime));
  return finalizeRecording(meta.id, blob, { duration, thumb, chunks: asm.used, title: `${meta.title} (recovered)` });
}
