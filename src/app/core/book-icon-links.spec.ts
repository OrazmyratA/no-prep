import { BookElement } from './book.model';
import {
  MAX_ICON_LINKS, iconLinkCount, iconLinks, moveIconLink, removeIconLink, updateIconLink, upsertIconLink
} from './book-icon-links';

function game(data: Record<string, unknown> = {}): BookElement {
  return { id: 'g1', type: 'game', x: 0, y: 0, data: { label: 'Game', topicId: null, gameId: 'anagram', ...data } } as BookElement;
}

function ppt(data: Record<string, unknown> = {}): BookElement {
  return { id: 'p1', type: 'presentation', x: 0, y: 0, data: { label: 'PowerPoint', presentationId: null, ...data } } as BookElement;
}

describe('book icon links', () => {
  it('reads an old one-topic icon as one link', () => {
    const element = game({ topicId: 4, topicName: 'Animals', bookTopicPath: 'assets/games/g1/Animals.json' });
    expect(iconLinks(element)).toEqual([{ topicId: 4, topicName: 'Animals', bookTopicPath: 'assets/games/g1/Animals.json' }]);
    expect(iconLinkCount(game())).toBe(0);
  });

  it('keeps the first topic in the old fields so older books and versions still work', () => {
    const element = game();
    upsertIconLink(element, { topicId: 4, topicName: 'Animals', bookTopicPath: 'a.json' });
    upsertIconLink(element, { topicId: 7, topicName: 'Food', bookTopicPath: 'f.json' });
    expect(element.data['topicId']).toBe(4);
    expect(element.data['label']).toBe('Animals');
    expect(element.data['moreLinks']).toEqual([{ topicId: 7, topicName: 'Food', bookTopicPath: 'f.json' }]);
    expect(element.data['gameId']).toBe('anagram');
  });

  it('updates a topic it already has instead of adding it twice', () => {
    const element = game({ topicId: 4, topicName: 'Animals' });
    upsertIconLink(element, { topicId: 7, topicName: 'Food' });
    expect(upsertIconLink(element, { topicId: 7, topicName: 'Food and drink', bookTopicPath: 'new.json' })).toBe(1);
    expect(iconLinks(element).map(link => link['topicName'])).toEqual(['Animals', 'Food and drink']);
  });

  it('moves and removes links; removing the first moves the next one up', () => {
    const element = game({ topicId: 1, topicName: 'A' });
    upsertIconLink(element, { topicId: 2, topicName: 'B' });
    upsertIconLink(element, { topicId: 3, topicName: 'C' });
    moveIconLink(element, 2, -1);
    expect(iconLinks(element).map(link => link['topicId'])).toEqual([1, 3, 2]);
    removeIconLink(element, 0);
    expect(element.data['topicId']).toBe(3);
    expect(element.data['label']).toBe('C');
    removeIconLink(element, 0);
    removeIconLink(element, 0);
    expect(element.data['topicId']).toBeNull();
    expect(element.data['label']).toBe('Game');
    expect('moreLinks' in element.data).toBe(false);
  });

  it('stops at the most an icon holds', () => {
    const element = game();
    for (let id = 1; id <= MAX_ICON_LINKS; id++) expect(upsertIconLink(element, { topicId: id, topicName: `T${id}` })).toBe(id - 1);
    expect(upsertIconLink(element, { topicId: 99, topicName: 'Too many' })).toBe(-1);
  });

  it('keeps each presentation with its own start slide', () => {
    const element = ppt({ presentationKind: 'file', presentationId: 'deck-1', presentationTitle: 'Unit 1', startSlide: 3 });
    upsertIconLink(element, { presentationKind: 'link', presentationId: 'canva-1', presentationTitle: 'Song', presentationUrl: 'https://www.canva.com/x', startSlide: 1 });
    updateIconLink(element, 1, { startSlide: 2 });
    const links = iconLinks(element);
    expect(links.map(link => link['startSlide'])).toEqual([3, 2]);
    expect(links[1]['presentationUrl']).toBe('https://www.canva.com/x');
    expect(element.data['presentationId']).toBe('deck-1');
  });

  it('skips broken extra entries', () => {
    const element = game({ topicId: 1, topicName: 'A', moreLinks: [null, 'x', { topicId: 0 }, { topicId: 1 }, { topicId: 5, topicName: 'E' }] });
    expect(iconLinks(element).map(link => link['topicId'])).toEqual([1, 5]);
  });
});
