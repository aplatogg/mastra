import { MockLanguageModelV1 } from '@internal/ai-sdk-v4/test';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NodeRelationship, ObjectType, TextNode } from '../schema';
import { TitleExtractor } from './title';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

describe('TitleExtractor', () => {
  let model: any;

  beforeAll(() => {
    model = new MockLanguageModelV1({
      doGenerate: async () => ({
        rawCall: { rawPrompt: null, rawSettings: {} },
        finishReason: 'stop',
        usage: { promptTokens: 10, completionTokens: 20 },
        text: 'Mocked Document Title',
      }),
      doStream: async () => {
        throw new Error('Streaming not implemented for mock');
      },
    });
  });

  it.each([
    ['can use a custom model from the test suite', 'A title test using a custom model.'],
    ['extracts title', 'This is a test document.'],
  ] as const)('%s', async (_title, text) => {
    const extractor = new TitleExtractor({ llm: model });
    const node = new TextNode({ text });
    const titles = await extractor.extract([node]);
    expect(Array.isArray(titles)).toBe(true);
    expect(titles[0]).toHaveProperty('documentTitle');
    expect(typeof titles[0].documentTitle).toBe('string');
    expect(titles[0].documentTitle.length).toBeGreaterThan(0);
  });

  it('handles empty input gracefully', async () => {
    const extractor = new TitleExtractor({ llm: model });
    const node = new TextNode({ text: '' });
    const titles = await extractor.extract([node]);
    expect(titles[0].documentTitle).toBe('');
  });

  it('supports prompt customization', async () => {
    const extractor = new TitleExtractor({ llm: model, nodeTemplate: 'Title for: {context}' });
    const node = new TextNode({ text: 'Test document for prompt customization.' });
    const titles = await extractor.extract([node]);
    expect(titles[0]).toHaveProperty('documentTitle');
    expect(typeof titles[0].documentTitle).toBe('string');
    expect(titles[0].documentTitle.length).toBeGreaterThan(0);
  });

  it('handles very long input', { retry: 2 }, async () => {
    const extractor = new TitleExtractor({ llm: model });
    const longText = 'A'.repeat(1000);
    const node = new TextNode({ text: longText });
    const titles = await extractor.extract([node]);
    expect(titles[0]).toHaveProperty('documentTitle');
    expect(typeof titles[0].documentTitle).toBe('string');
    expect(titles[0].documentTitle.length).toBeGreaterThan(0);
  });

  it('handles whitespace only input', async () => {
    const extractor = new TitleExtractor({ llm: model });
    const node = new TextNode({ text: '    ' });
    const titles = await extractor.extract([node]);
    expect(titles[0].documentTitle).toBe('');
  });

  it.each([
    ['handles special characters and emojis', '🚀✨🔥'],
    ['handles numbers only', '1234567890'],
    ['handles HTML tags', '<h1>Test</h1>'],
    ['handles non-English text', '这是一个测试文档。'],
    ['handles duplicate/repeated text', 'repeat repeat repeat'],
    ['handles only punctuation', '!!!???...'],
  ] as const)('%s', async (_title, text) => {
    const extractor = new TitleExtractor({ llm: model });
    const node = new TextNode({ text });
    const titles = await extractor.extract([node]);
    expect(titles[0]).toHaveProperty('documentTitle');
    expect(typeof titles[0].documentTitle).toBe('string');
    expect(titles[0].documentTitle.length).toBeGreaterThan(0);
  });

  it('respects the nodes option when extracting title candidates', async () => {
    const doGenerate = vi.fn(async () => ({
      rawCall: { rawPrompt: null, rawSettings: {} },
      finishReason: 'stop' as const,
      usage: { promptTokens: 10, completionTokens: 20 },
      text: 'Mocked Document Title',
    }));
    const countingModel = new MockLanguageModelV1({
      doGenerate,
      doStream: async () => {
        throw new Error('Streaming not implemented for mock');
      },
    });

    const nodes = Array.from({ length: 6 }, (_, i) =>
      new TextNode({
        text: `Chunk ${i + 1}`,
        relationships: {
          [NodeRelationship.SOURCE]: {
            nodeId: 'doc-1',
            nodeType: ObjectType.DOCUMENT,
            metadata: {},
          },
        },
      }),
    );

    const extractor = new TitleExtractor({ llm: countingModel, nodes: 2 });
    const titles = await extractor.extract(nodes);

    // 2 candidate calls + 1 combine call
    expect(doGenerate).toHaveBeenCalledTimes(3);
    expect(titles).toHaveLength(6);
    for (const entry of titles) {
      expect(entry.documentTitle).toBe('Mocked Document Title');
    }
  });

  it('defaults to 5 nodes per document when nodes option is omitted', async () => {
    const doGenerate = vi.fn(async () => ({
      rawCall: { rawPrompt: null, rawSettings: {} },
      finishReason: 'stop' as const,
      usage: { promptTokens: 10, completionTokens: 20 },
      text: 'Default Limit Title',
    }));
    const countingModel = new MockLanguageModelV1({
      doGenerate,
      doStream: async () => {
        throw new Error('Streaming not implemented for mock');
      },
    });

    const nodes = Array.from({ length: 8 }, (_, i) =>
      new TextNode({
        text: `Chunk ${i + 1}`,
        relationships: {
          [NodeRelationship.SOURCE]: {
            nodeId: 'doc-default',
            nodeType: ObjectType.DOCUMENT,
            metadata: {},
          },
        },
      }),
    );

    const extractor = new TitleExtractor({ llm: countingModel });
    const titles = await extractor.extract(nodes);

    // 5 default candidate calls + 1 combine call
    expect(doGenerate).toHaveBeenCalledTimes(6);
    expect(titles).toHaveLength(8);
    for (const entry of titles) {
      expect(entry.documentTitle).toBe('Default Limit Title');
    }
  });

  it('applies the nodes limit independently per document group', async () => {
    const doGenerate = vi.fn(async () => ({
      rawCall: { rawPrompt: null, rawSettings: {} },
      finishReason: 'stop' as const,
      usage: { promptTokens: 10, completionTokens: 20 },
      text: 'Grouped Title',
    }));
    const countingModel = new MockLanguageModelV1({
      doGenerate,
      doStream: async () => {
        throw new Error('Streaming not implemented for mock');
      },
    });

    const makeDocNodes = (docId: string, count: number) =>
      Array.from({ length: count }, (_, i) =>
        new TextNode({
          text: `${docId} chunk ${i + 1}`,
          relationships: {
            [NodeRelationship.SOURCE]: {
              nodeId: docId,
              nodeType: ObjectType.DOCUMENT,
              metadata: {},
            },
          },
        }),
      );

    const nodes = [...makeDocNodes('doc-a', 4), ...makeDocNodes('doc-b', 3)];
    const extractor = new TitleExtractor({ llm: countingModel, nodes: 2 });
    const titles = await extractor.extract(nodes);

    // (2 candidate + 1 combine) * 2 documents = 6 calls
    expect(doGenerate).toHaveBeenCalledTimes(6);
    expect(titles).toHaveLength(7);
    for (const entry of titles) {
      expect(entry.documentTitle).toBe('Grouped Title');
    }
  });

  it('skips model calls when nodes is 0 or negative', async () => {
    const doGenerate = vi.fn(async () => ({
      rawCall: { rawPrompt: null, rawSettings: {} },
      finishReason: 'stop' as const,
      usage: { promptTokens: 10, completionTokens: 20 },
      text: 'Should Not Run',
    }));
    const countingModel = new MockLanguageModelV1({
      doGenerate,
      doStream: async () => {
        throw new Error('Streaming not implemented for mock');
      },
    });

    const nodes = [new TextNode({ text: 'Chunk 1' })];
    const extractor = new TitleExtractor({ llm: countingModel, nodes: 0 });
    const titles = await extractor.extract(nodes);

    expect(doGenerate).not.toHaveBeenCalled();
    expect(titles).toEqual([{ documentTitle: '' }]);
  });
});
