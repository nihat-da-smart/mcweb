// World icons (LevelStorageAccess.getIconFile, FaviconTexture.forWorld): a 64 by 64 picture of each world, taken the first
// time enough of it has been drawn (GameRenderer.tryTakeScreenshotIfNeeded), kept with the browser's data for the world list.
const key = (id: string) => 'mcweb.icon.' + id;
const cache = new Map<string, HTMLImageElement | null>();
export const worldIcons = {
  has(id: string): boolean { try { return localStorage.getItem(key(id)) !== null; } catch { return false; } },
  set(id: string, url: string) { try { localStorage.setItem(key(id), url); } catch { /* no room: the world keeps no picture */ } cache.delete(id); },
  remove(id: string) { try { localStorage.removeItem(key(id)); } catch { /* nothing kept */ } cache.delete(id); },
  /** the picture of a world (null while it loads, and for one with none) */
  image(id: string): HTMLImageElement | null {
    if (!cache.has(id)) {
      let url: string | null = null;
      try { url = localStorage.getItem(key(id)); } catch { url = null; }
      if (!url) cache.set(id, null);
      else { const im = new Image(); im.src = url; cache.set(id, im); }
    }
    const im = cache.get(id);
    return im && im.complete && im.naturalWidth ? im : null;
  },
};
