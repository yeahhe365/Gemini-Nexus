import { describe, expect, it } from 'vitest';
import { parseToolCommand, splitToolCallFromText } from './tool_call_text.js';

const adjacentToolCalls = `{
  "tool": "fill",
  "args": {
    "uid": "1_43",
    "value": "168168\\n518518"
  }
}
\`\`\`\`\`\`json
{
  "tool": "click",
  "args": {
    "uid": "1_44"
  }
}
\`\`\`\`\`\`json
{
  "tool": "take_snapshot",
  "args": {}
}
\`\`\`\`\`\`json
{
  "tool": "fill",
  "args": {
    "uid": "1_43",
    "value": "808168\\n606168"
  }
}
\`\`\`对于六位纯数字的 .xyz 域名，价格通常很便宜。`;

describe('tool call text utilities', () => {
    it('strips adjacent malformed fenced tool calls before final prose', () => {
        expect(splitToolCallFromText(adjacentToolCalls)).toEqual({
            displayText: '对于六位纯数字的 .xyz 域名，价格通常很便宜。',
            toolCallText:
                '{\n  "tool": "fill",\n  "args": {\n    "uid": "1_43",\n    "value": "808168\\n606168"\n  }\n}',
            hasToolCall: true,
        });
    });

    it('strips a trailing sequence of tool calls without visible prose', () => {
        const text = `I will use the page.
\`\`\`json
{"tool":"click","args":{"uid":"1_1"}}
\`\`\`
\`\`\`\`\`\`json
{"tool":"take_snapshot","args":{}}
\`\`\``;

        expect(splitToolCallFromText(text)).toEqual({
            displayText: 'I will use the page.',
            toolCallText: '{"tool":"take_snapshot","args":{}}',
            hasToolCall: true,
        });
    });

    it('keeps ordinary JSON examples visible', () => {
        const text = 'Example:\n```json\n{"name":"demo","args":{}}\n```';

        expect(splitToolCallFromText(text)).toEqual({
            displayText: text,
            toolCallText: '',
            hasToolCall: false,
        });
    });

    it('hides streaming tool-call prefixes before they become complete JSON', () => {
        expect(splitToolCallFromText('```json', { allowPartial: true })).toEqual({
            displayText: '',
            toolCallText: '```json',
            hasToolCall: true,
        });

        expect(splitToolCallFromText('```json\n{', { allowPartial: true })).toEqual({
            displayText: '',
            toolCallText: '{',
            hasToolCall: true,
        });

        expect(
            splitToolCallFromText('```json\n{\n  "tool": "fill"', { allowPartial: true })
        ).toEqual({
            displayText: '',
            toolCallText: '{\n  "tool": "fill"',
            hasToolCall: true,
        });
    });

    it('reveals partial JSON once it no longer looks like a tool call', () => {
        const text = '```json\n{\n  "name": "demo"';

        expect(splitToolCallFromText(text, { allowPartial: true })).toEqual({
            displayText: text,
            toolCallText: '',
            hasToolCall: false,
        });
    });

    it('releases long uncertain code blocks instead of waiting for generation to finish', () => {
        const longJsonPrefix = `\`\`\`json\n{\n${' '.repeat(180)}`;

        expect(splitToolCallFromText(longJsonPrefix, { allowPartial: true })).toEqual({
            displayText: longJsonPrefix,
            toolCallText: '',
            hasToolCall: false,
        });
    });

    it('continues hiding confirmed partial tool calls beyond the uncertain prefix budget', () => {
        const partialToolCall = `\`\`\`json\n{\n  "tool": "fill",\n  "args": {\n    "value": "${'1'.repeat(180)}"`;

        expect(splitToolCallFromText(partialToolCall, { allowPartial: true })).toEqual({
            displayText: '',
            toolCallText:
                '{\n  "tool": "fill",\n  "args": {\n    "value": "' + '1'.repeat(180) + '"',
            hasToolCall: true,
        });
    });

    it('preserves prose while hiding a trailing streaming tool-call prefix', () => {
        expect(
            splitToolCallFromText('I will click now.\n```json\n{', { allowPartial: true })
        ).toEqual({
            displayText: 'I will click now.',
            toolCallText: '{',
            hasToolCall: true,
        });
    });

    it('preserves prose before a trailing partial fenced tool call', () => {
        expect(
            splitToolCallFromText(
                '好的，我先检查一下配置状态。\n```json\n{"tool":"get_config_info","args":{}}',
                { allowPartial: true }
            )
        ).toEqual({
            displayText: '好的，我先检查一下配置状态。',
            toolCallText: '{"tool":"get_config_info","args":{}}',
            hasToolCall: true,
        });
    });

    it('parses fenced tool commands without swallowing adjacent blocks', () => {
        expect(parseToolCommand(adjacentToolCalls)).toEqual({
            name: 'click',
            args: { uid: '1_44' },
        });
    });

    it('keeps the surrounding prose when a fenced call appears between paragraphs', () => {
        const call = JSON.stringify({ tool: 'lookup', args: { query: 'a } ] "b"' } });
        const text = 'Before.\n```json\n' + call + '\n```\nAfter.';
        expect(splitToolCallFromText(text)).toEqual({
            displayText: 'Before. After.',
            toolCallText: call,
            hasToolCall: true,
        });
        expect(parseToolCommand(text)).toEqual({ name: 'lookup', args: { query: 'a } ] "b"' } });
    });

    it('keeps partial streamed calls out of command execution', () => {
        const partial = '{"tool":"lookup","args":{"query":"pending';
        const text = 'Before.\n```json\n' + partial;
        expect(splitToolCallFromText(text, { allowPartial: true })).toEqual({
            displayText: 'Before.',
            toolCallText: partial,
            hasToolCall: true,
        });
        expect(parseToolCommand(text)).toBeNull();
    });

    it('groups adjacent trailing calls even when separated by blank lines', () => {
        const first = '{"tool":"lookup","args":{}}';
        const last = '{"tool":"summarize","args":{}}';
        const text = ['Results', '', first, '', last, '  '].join('\n');
        expect(splitToolCallFromText(text)).toEqual({
            displayText: 'Results',
            toolCallText: last,
            hasToolCall: true,
        });
    });

    const steps = [
        { tool: 'fill', args: { uid: '2_3', value: 'search "term" with {brackets} [ok]' } },
        { tool: 'press_key', args: { key: 'Enter' } },
    ];
    const batch = JSON.stringify({ tool: 'run_steps', args: { steps } }, null, 2);
    const lastStepEnd = batch.lastIndexOf(']');
    const truncated = batch.slice(0, lastStepEnd).trimEnd();

    it.each([
        ['bare', batch, ''],
        ['fenced', `\`\`\`json\n${batch}\n\`\`\``, ''],
        ['after prose', `开始填写。\n${batch}`, '开始填写。'],
        ['inline', `开始填写。 ${batch}`, '开始填写。'],
        ['after an array', `选项 [1, 2]\n${batch}`, '选项 [1, 2]'],
    ])('keeps a %s run_steps command intact in the executor and UI', (_, text, displayText) => {
        expect(parseToolCommand(text)).toEqual({ name: 'run_steps', args: { steps } });
        expect(splitToolCallFromText(text)).toEqual({
            displayText,
            toolCallText: batch,
            hasToolCall: true,
        });
    });

    it.each([
        ['truncated', truncated],
        ['truncated after prose', `开始填写。\n${truncated}`],
        ['truncated inside a fence', `\`\`\`json\n${truncated}\n\`\`\``],
        ['array', JSON.stringify(steps)],
        ['truncated array', `[\n${JSON.stringify(steps[0])}`],
        ['unrelated wrapper', JSON.stringify({ sample: steps[0] })],
        ['truncated wrapper', `{"sample":\n${JSON.stringify(steps[0])}`],
        ['malformed wrapper', `{"tool":"run_steps","args":[${JSON.stringify(steps[0])}]} `],
    ])('does not execute or hide a nested step from a %s response', (_, text) => {
        expect(parseToolCommand(text)).toBeNull();
        expect(splitToolCallFromText(text)).toEqual({
            displayText: text,
            toolCallText: '',
            hasToolCall: false,
        });
    });

    it('keeps the batch root when args precede tool and the values contain unmatched braces', () => {
        const args = { steps: [{ tool: 'type_text', args: { text: 'a } ] { \\"' } }] };
        const text = JSON.stringify({ args, tool: 'run_steps' });
        expect(parseToolCommand(text)).toEqual({ name: 'run_steps', args });
        expect(splitToolCallFromText(text).toolCallText).toBe(text);
    });
});
