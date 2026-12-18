import type { BookElement } from './book.model';

/**
 * A game icon can hold several topics, a PPT icon several presentations. The first one stays in
 * the fields an icon always used (data.topicId..., data.presentationId...), so old books open as
 * before and an older No-Prep opens the first one; the others are kept in data.moreLinks, each
 * with those same fields.
 */
export type IconLink = Record<string, unknown>;

export const MORE_LINKS_KEY = 'moreLinks';

/** The most an icon holds: the reader's menu stays one short list. */
export const MAX_ICON_LINKS = 8;

const GAME_KEYS = ['topicId', 'topicName', 'bookTopicPath'] as const;
const PPT_KEYS = ['presentationKind', 'presentationId', 'presentationTitle', 'presentationUrl', 'startSlide'] as const;

const EMPTY_GAME: IconLink = { topicId: null, topicName: '', bookTopicPath: '' };
const EMPTY_PPT: IconLink = { presentationKind: 'file', presentationId: null, presentationTitle: '', presentationUrl: '', startSlide: 1 };

function keysOf(element: BookElement): readonly string[] {
  return element.type === 'presentation' ? PPT_KEYS : GAME_KEYS;
}

/** The id that marks a link as set: a topic id, or a presentation id. */
export function iconLinkId(element: BookElement, link: IconLink): string {
  if (element.type === 'presentation') return String(link['presentationId'] || '');
  const id = Number(link['topicId']);
  return Number.isFinite(id) && id > 0 ? String(id) : '';
}

/** The name shown for a link. */
export function iconLinkName(element: BookElement, link: IconLink): string {
  return String((element.type === 'presentation' ? link['presentationTitle'] : link['topicName']) || '');
}

function pick(element: BookElement, source: Record<string, unknown>): IconLink {
  const link: IconLink = {};
  // Fields not given are left out, so an update never wipes them.
  for (const key of keysOf(element)) if (source[key] !== undefined) link[key] = source[key];
  return link;
}

/** Everything the icon is linked to, first one first. Unset entries are skipped. */
export function iconLinks(element: BookElement): IconLink[] {
  if (element.type !== 'game' && element.type !== 'presentation') return [];
  const data = element.data ?? {};
  const more = Array.isArray(data[MORE_LINKS_KEY]) ? data[MORE_LINKS_KEY] as unknown[] : [];
  const all = [pick(element, data), ...more.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .map(entry => pick(element, entry))];
  const seen = new Set<string>();
  return all.filter(link => {
    const id = iconLinkId(element, link);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function iconLinkCount(element: BookElement): number {
  return iconLinks(element).length;
}

/** Writes the list back: the first into the icon's own fields (and label), the rest to moreLinks. */
export function setIconLinks(element: BookElement, links: IconLink[]): void {
  const isPpt = element.type === 'presentation';
  const [first, ...rest] = links.slice(0, MAX_ICON_LINKS);
  const base = first ?? (isPpt ? EMPTY_PPT : EMPTY_GAME);
  for (const key of keysOf(element)) element.data[key] = base[key] ?? (isPpt ? EMPTY_PPT : EMPTY_GAME)[key];
  element.data['label'] = first ? iconLinkName(element, first) || (isPpt ? 'PowerPoint' : 'Game') : (isPpt ? 'PowerPoint' : 'Game');
  if (rest.length) element.data[MORE_LINKS_KEY] = rest.map(link => pick(element, link));
  else delete element.data[MORE_LINKS_KEY];
}

/**
 * Adds a link, or updates it in place when the icon already has it (same topic or presentation).
 * Returns its index, or -1 when the icon is full.
 */
export function upsertIconLink(element: BookElement, link: IconLink): number {
  const links = iconLinks(element);
  const id = iconLinkId(element, link);
  if (!id) return -1;
  const index = links.findIndex(entry => iconLinkId(element, entry) === id);
  if (index >= 0) {
    links[index] = { ...links[index], ...pick(element, link) };
    setIconLinks(element, links);
    return index;
  }
  if (links.length >= MAX_ICON_LINKS) return -1;
  links.push(pick(element, link));
  setIconLinks(element, links);
  return links.length - 1;
}

/** Changes the link at index (e.g. its start slide, or a topic remade on this computer). */
export function updateIconLink(element: BookElement, index: number, changes: IconLink): void {
  const links = iconLinks(element);
  if (!links[index]) return;
  links[index] = { ...links[index], ...changes };
  setIconLinks(element, links);
}

export function removeIconLink(element: BookElement, index: number): void {
  const links = iconLinks(element);
  if (!links[index]) return;
  links.splice(index, 1);
  setIconLinks(element, links);
}

/** Moves a link up (-1) or down (+1); the first one is what an older No-Prep opens. */
export function moveIconLink(element: BookElement, index: number, delta: number): void {
  const links = iconLinks(element);
  const to = index + delta;
  if (!links[index] || to < 0 || to >= links.length) return;
  [links[index], links[to]] = [links[to], links[index]];
  setIconLinks(element, links);
}
