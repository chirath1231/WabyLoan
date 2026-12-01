/** Every Figma icon, keyed by name, as a bundled URL (Vite resolves the glob at build time). */
const files = import.meta.glob('../assets/icons/*.svg', { eager: true, query: '?url', import: 'default' });
const images = import.meta.glob('../assets/images/*.jpg', { eager: true, query: '?url', import: 'default' });

const byName = (map) => Object.fromEntries(Object.entries(map).map(([p, url]) => [p.split('/').pop().replace(/\.\w+$/, ''), url]));

export const ICONS = byName(files);
export const IMAGES = byName(images);
