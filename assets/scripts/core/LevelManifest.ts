import { LevelManifest } from './LevelTypes';

export function validateManifest(input: unknown): LevelManifest {
  if (typeof input !== 'object' || input === null) throw new Error('manifest must be an object');
  const manifest = input as LevelManifest;
  if (manifest.schemaVersion !== 1) throw new Error('manifest.schemaVersion must be 1');
  if (manifest.grid?.width !== 20 || manifest.grid?.height !== 12) {
    throw new Error('manifest grid must be 20×12');
  }
  if (!Array.isArray(manifest.formalSlots)) throw new Error('formalSlots must be an array');
  const formal = manifest.formalSlots.filter((slot) => slot.world !== 'preview');
  const previews = manifest.formalSlots.filter((slot) => slot.world === 'preview');
  if (formal.length !== 20) throw new Error(`formalSlots must contain 20 formal levels, got ${formal.length}`);
  if (previews.length > 1) throw new Error('only one magnet preview slot is expected in v0.5');
  const ids = new Set<string>();
  for (const slot of manifest.formalSlots) {
    if (!slot.id || ids.has(slot.id)) throw new Error(`invalid/duplicate manifest id: ${slot.id}`);
    if (slot.world !== 'preview' && slot.levelId && ids.has(slot.levelId)) {
      throw new Error(`duplicate formal levelId: ${slot.levelId}`);
    }
    ids.add(slot.id);
    if (slot.world !== 'preview' && slot.levelId) ids.add(slot.levelId);
    if (!['waiting-for-level-data', 'sample-ready', 'ready'].includes(slot.status)) {
      throw new Error(`invalid manifest status for ${slot.id}`);
    }
  }
  return manifest;
}
