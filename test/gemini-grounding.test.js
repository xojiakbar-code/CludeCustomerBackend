// Gemini Grounding with Google Search: node --test test/gemini-grounding.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { callProvider, parseGrounding } = require('../services/aiProviders');

const groundedJson = {
  candidates: [{
    content: { role: 'model', parts: [{ text: "Buloqboshi tumani hokimi — Furqatbek Bo'taxonov [1]." }] },
    finishReason: 'STOP',
    groundingMetadata: {
      webSearchQueries: ['Buloqboshi tumani hokimi'],
      groundingChunks: [
        { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc', title: 'kun.uz' } },
        { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/def', title: 'gov.uz' } },
        { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc', title: 'kun.uz' } }
      ],
      groundingSupports: [
        { segment: { startIndex: 0, endIndex: 40, text: "Buloqboshi tumani hokimi — Furqatbek Bo'taxonov" }, groundingChunkIndices: [0, 1] }
      ]
    }
  }]
};

test('parseGrounding: manbalar Manbalar formatida, dublikat yo\'q', () => {
  const { sources, queries } = parseGrounding(groundedJson.candidates[0]);
  assert.equal(sources.length, 2);
  assert.deepEqual(sources[0], {
    n: 1, title: 'kun.uz',
    url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc',
    domain: 'kun.uz',
    snippet: "Buloqboshi tumani hokimi — Furqatbek Bo'taxonov",
    source: 'Google Search'
  });
  assert.equal(sources[1].domain, 'gov.uz');
  assert.deepEqual(queries, ['Buloqboshi tumani hokimi']);
  assert.deepEqual(parseGrounding(null), { sources: [], queries: [] });
  assert.deepEqual(parseGrounding({}), { sources: [], queries: [] });
});

test('callGemini googleSearch: faqat {google_search:{}} yuboriladi, function tool aralashmaydi', async () => {
  let sentBody = null;
  const fetchImpl = async (url, opts) => {
    sentBody = JSON.parse(opts.body);
    return { status: 200, headers: new Map(), text: async () => JSON.stringify(groundedJson) };
  };
  const r = await callProvider({
    provider: 'gemini', model: 'gemini-3.5-flash-lite', key: 'test-key',
    system: 'Sen Luna', messages: [{ role: 'user', content: 'Buloqboshi tumani hokimi kim' }],
    tools: [{ name: 'web_search', description: 'qidir', schema: { type: 'object', properties: {} } }],
    googleSearch: true, fetchImpl
  });
  assert.deepEqual(sentBody.tools, [{ google_search: {} }]);
  assert.equal(r.sources.length, 2);
  assert.match(r.text, /Bo'taxonov/);
  assert.deepEqual(r.searchQueries, ['Buloqboshi tumani hokimi']);
});

test('callGemini grounding siz: functionDeclarations qoladi, sources bo\'sh', async () => {
  let sentBody = null;
  const fetchImpl = async (url, opts) => {
    sentBody = JSON.parse(opts.body);
    return { status: 200, headers: new Map(), text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Salom' }] }, finishReason: 'STOP' }] }) };
  };
  const r = await callProvider({
    provider: 'gemini', model: 'gemini-3.5-flash-lite', key: 'test-key',
    system: 'Sen Luna', messages: [{ role: 'user', content: 'Salom' }],
    tools: [{ name: 'web_search', description: 'qidir', schema: { type: 'object', properties: {} } }],
    fetchImpl
  });
  assert.equal(sentBody.tools[0].functionDeclarations[0].name, 'web_search');
  assert.deepEqual(r.sources, []);
});

test('groundingModels: lite tanlansa ham Hydrogen -> 3.8 Flash', () => {
  const { groundingModels, groundingErrorUz } = require('../services/aiProviders');
  assert.deepEqual(groundingModels('gemini-3.5-flash-lite'), ['gemini-4-hydrogen', 'gemini-3.8-flash']);
  assert.deepEqual(groundingModels('gemini-3.8-flash'), ['gemini-3.8-flash', 'gemini-4-hydrogen']);
  assert.match(groundingErrorUz({ timeout: true, timeoutMs: 12000 }, 'gemini-4-hydrogen'), /12 soniyada.*vaqt tugadi/);
  assert.match(groundingErrorUz({ status: 503 }, 'gemini-3.8-flash'), /band \(503\)/);
});
