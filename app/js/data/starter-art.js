// Pictures that ship with the starter worlds: one cover, a portrait and a cut-out sprite (the same
// picture without its background, for the visual novel stage) for every character and a picture of
// every place, so a starter opens fully illustrated with no model and no key.
// Files live in app/assets/starters/<starter id>/ and are named from the entry's name.
// tests/starter-art.test.js checks that every file listed here exists and nothing is missing.

export const STARTER_ART_BASE = 'assets/starters';

/** File-name part for a character or place name: lower case, runs of other characters become "-". */
export function artSlug(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * The picture files of a starter world, relative to the app root.
 * @param {{ id: string, cast?: { name: string }[], places?: { name: string }[] }} starter
 * @returns {{ cover: string|null, cast: Record<string, string>, sprites: Record<string, string>, places: Record<string, string> }}
 */
export function starterArt(starter) {
  // A starter that ships no pictures (`art: false`) opens with the letter placeholders.
  if (starter && starter.art === false) return { cover: null, cast: {}, sprites: {}, places: {} };
  const dir = `${STARTER_ART_BASE}/${starter.id}`;
  const cast = {};
  const places = {};
  const sprites = {};
  for (const c of starter.cast || []) {
    cast[c.name] = `${dir}/cast-${artSlug(c.name)}.webp`;
    sprites[c.name] = `${dir}/sprite-${artSlug(c.name)}.webp`;
  }
  for (const p of starter.places || []) places[p.name] = `${dir}/place-${artSlug(p.name)}.webp`;
  return { cover: `${dir}/cover-cover.webp`, cast, sprites, places };
}
