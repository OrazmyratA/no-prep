import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasWebTtsProvider, saidAsWritten, synthesizeSpeechWeb } from './audio-voice-web-bridge';
import { SpeechError } from './speech-error';

const KEYS_STORAGE_KEY = 'aiTopicWebKeys';

function saveKey(provider: string, apiKey: string) {
  const keys = JSON.parse(localStorage.getItem(KEYS_STORAGE_KEY) || '{}');
  keys[provider] = apiKey;
  localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(keys));
}

/** ChatGPT's spoken answer (gpt-audio-1.5): base64 sound and what it said. */
function spoken(transcript: string, data = 'AQIDBA=='): Response {
  return new Response(JSON.stringify({ choices: [{ message: { audio: { data, transcript } } }] }), { status: 200 });
}

describe('audio-voice-web-bridge', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('reports no provider available when nothing is linked', async () => {
    expect(hasWebTtsProvider()).toBe(false);
    await expect(synthesizeSpeechWeb('hello', 'en-US')).rejects.toBeInstanceOf(SpeechError);
  });

  it('reports a provider available once a key is linked', () => {
    saveKey('gemini', 'gem-key');
    expect(hasWebTtsProvider()).toBe(true);
  });

  it('reads with ChatGPT through gpt-audio-1.5 (the speech models shut down 2027-01-06)', async () => {
    saveKey('openai', 'oa-key');
    const fetchMock = vi.fn(async (_url: string, _init: any) => spoken('Hello there!'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await synthesizeSpeechWeb('Hello there', 'en-US');

    expect(result?.mimeType).toBe('audio/mpeg');
    expect(result?.blob.size).toBe(4);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers['Authorization']).toBe('Bearer oa-key');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('gpt-audio-1.5');
    expect(body.modalities).toEqual(['text', 'audio']);
    expect(body.messages[1].content).toBe('Hello there');
  });

  it('tries once more when ChatGPT answers instead of reading, then refuses', async () => {
    saveKey('openai', 'oa-key');
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(spoken('My name is Alloy.'))
      .mockResolvedValueOnce(spoken('What is your name?')));
    expect((await synthesizeSpeechWeb('What is your name?', 'en-US', 'openai')).provider).toBe('openai');

    vi.stubGlobal('fetch', vi.fn(async () => spoken('Sure, here you go!')));
    await expect(synthesizeSpeechWeb('Open your books.', 'en-US', 'openai')).rejects.toMatchObject({ code: 'MISREAD' });
  });

  it('said as written: punctuation, numbers and Chinese are fine; answers are not', () => {
    expect(saidAsWritten('I have 3 apples.', 'I have three apples.')).toBe(true);
    expect(saidAsWritten('我喜欢苹果。', '我喜欢苹果')).toBe(true);
    expect(saidAsWritten('What is your name?', 'My name is Alloy, nice to meet you.')).toBe(false);
  });

  it('falls back to Gemini when OpenAI is not linked, wrapping its raw PCM into a WAV blob', async () => {
    saveKey('gemini', 'gem-key');
    const pcm = new Uint8Array([10, 20, 30, 40]);
    let binary = '';
    pcm.forEach(b => (binary += String.fromCharCode(b)));
    const base64 = btoa(binary);

    const fetchMock = vi.fn(async (_url: string, _init: any) => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { data: base64, mimeType: 'audio/L16;rate=24000' } }] } }]
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await synthesizeSpeechWeb('Hello there', 'en-US');

    // encodeWavBlob() (audio-wav.ts, already relied on by the pitch/speed renderer) owns the WAV
    // header correctness; this just confirms the raw 16-bit PCM was handed to it losslessly — a
    // 44-byte header plus the same byte count back out, since 16-bit-in equals 16-bit-out here.
    expect(result?.mimeType).toBe('audio/wav');
    expect(result?.blob.type).toBe('audio/wav');
    expect(result?.blob.size).toBe(44 + pcm.length);
    const [url] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toContain('generativelanguage.googleapis.com');
  });

  it('uses only the voice the teacher chose', async () => {
    saveKey('openai', 'oa-key');
    saveKey('gemini', 'gem-key');
    const fetchMock = vi.fn(async (_url: string, _init: any) => new Response('limit', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(synthesizeSpeechWeb('Hi', 'en-US', 'gemini')).rejects.toMatchObject({ code: 'KEY_REJECTED' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('generativelanguage.googleapis.com');
  });

  it('says a chosen voice is not linked, and that Windows voices are desktop only', async () => {
    saveKey('openai', 'oa-key');
    await expect(synthesizeSpeechWeb('Hi', 'en-US', 'gemini')).rejects.toMatchObject({ code: 'NOT_LINKED' });
    await expect(synthesizeSpeechWeb('Hi', 'en-US', 'windows')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('prefers OpenAI over Gemini when both are linked', async () => {
    saveKey('openai', 'oa-key');
    saveKey('gemini', 'gem-key');
    const fetchMock = vi.fn(async (_url: string, _init: any) => spoken('Hi'));
    vi.stubGlobal('fetch', fetchMock);

    await synthesizeSpeechWeb('Hi', 'en-US');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('says why it failed: rejected key, no credit, plan limit', async () => {
    saveKey('openai', 'oa-key');
    const answer = (status: number, body: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
    answer(401, 'bad key');
    await expect(synthesizeSpeechWeb('a', 'en-US')).rejects.toMatchObject({ code: 'KEY_REJECTED' });
    answer(429, JSON.stringify({ error: { code: 'insufficient_quota' } }));
    await expect(synthesizeSpeechWeb('a', 'en-US')).rejects.toMatchObject({ code: 'NO_CREDIT' });
    answer(429, 'Quota exceeded for GenerateRequestsPerDay');
    await expect(synthesizeSpeechWeb('a', 'en-US')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('waits as the provider asks after a rate limit, then succeeds', async () => {
    saveKey('openai', 'oa-key');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('Rate limit reached. Please try again in 0.01s', { status: 429 }))
      .mockResolvedValueOnce(spoken('a'));
    vi.stubGlobal('fetch', fetchMock);
    const result = await synthesizeSpeechWeb('a', 'en-US');
    expect(result.provider).toBe('openai');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends one request at a time', async () => {
    saveKey('openai', 'oa-key');
    let inFlight = 0;
    let maxInFlight = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(resolve => setTimeout(resolve, 5));
      inFlight--;
      return spoken('');
    }));
    await Promise.all(['a', 'b', 'c'].map(text => synthesizeSpeechWeb(text, 'en-US').catch(() => undefined)));
    expect(maxInFlight).toBe(1);
  });
});
