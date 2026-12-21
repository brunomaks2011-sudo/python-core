import { describe, expect, it } from 'vitest';
import { imageInputOf, mapMediaInput, nearestRatio, type JSONSchema } from '../src';

const image = { mime: 'image/png', data: 'QUJD' };

describe('schema-driven media input', () => {
  // the shape Cog publishes: enums behind allOf/$ref
  const root = {
    components: {
      schemas: {
        aspect_ratio: { type: 'string', enum: ['1:1', '16:9', '9:16', '4:3'] },
        output_format: { type: 'string', enum: ['webp', 'jpg', 'png'] },
        Input: {
          type: 'object',
          required: ['prompt'],
          properties: {
            prompt: { type: 'string' },
            aspect_ratio: { allOf: [{ $ref: '#/components/schemas/aspect_ratio' }], default: '1:1' },
            output_format: { allOf: [{ $ref: '#/components/schemas/output_format' }], default: 'webp' },
            num_outputs: { type: 'integer', minimum: 1, maximum: 4, default: 1 },
            seed: { type: 'integer' },
            image_prompt: { type: 'string', format: 'uri' },
          },
        } satisfies JSONSchema,
      },
    },
  };
  const input = root.components.schemas.Input as JSONSchema;

  it('fills the fields a Replicate image model has', () => {
    const r = mapMediaInput(input, root, { kind: 'image', model: 'm', prompt: 'a fox', width: 1920, height: 1080, count: 9, seed: 3, transparent: true, images: [{ ...image, role: 'reference' }] });
    expect(r.input).toEqual({ prompt: 'a fox', aspect_ratio: '16:9', num_outputs: 4, seed: 3, output_format: 'png', image_prompt: 'data:image/png;base64,QUJD' });
    expect(r.notes).toEqual(['This model cannot make transparent backgrounds.']);
  });

  it('says so when the format is only approximate', () => {
    const r = mapMediaInput(input, root, { kind: 'image', model: 'm', prompt: 'x', width: 2560, height: 1080 });
    expect(r.input.aspect_ratio).toBe('16:9');
    expect(r.notes.join()).toContain('Closest format');
  });

  it('maps Runway video fields: pixel ratios, clamped prompt, first and last frame', () => {
    const schema: JSONSchema = {
      type: 'object',
      required: ['promptText', 'ratio', 'duration', 'promptImage'],
      properties: {
        promptText: { type: 'string', maxLength: 10 },
        ratio: { type: 'string', enum: ['1280:720', '720:1280', '1920:1080'] },
        duration: { type: 'integer', enum: [4, 6, 8] },
        promptImage: { anyOf: [{ type: 'string' }, { type: 'array', maxItems: 2, items: { type: 'object', properties: { uri: { type: 'string' }, position: { type: 'string', enum: ['first', 'last'] } } } }] },
      },
    };
    const r = mapMediaInput(schema, schema, { kind: 'video', model: 'm', prompt: 'a very long prompt', width: 1080, height: 1920, duration: 5.2, images: [{ ...image, role: 'start' }, { ...image, role: 'end' }] });
    expect(r.input).toMatchObject({ promptText: 'a very lon', ratio: '720:1280', duration: 6 });
    expect(r.input.promptImage).toEqual([{ uri: expect.stringContaining('data:'), position: 'first' }, { uri: expect.stringContaining('data:'), position: 'last' }]);
    expect(r.notes).toHaveLength(2);
    // a single start frame is sent as a plain string
    expect(mapMediaInput(schema, schema, { kind: 'video', model: 'm', prompt: 'x', width: 1920, height: 1080, duration: 4, images: [{ ...image, role: 'start' }] }).input).toMatchObject({ ratio: '1920:1080', promptImage: 'data:image/png;base64,QUJD' });
    expect(imageInputOf(schema, schema)).toBe('required');
    expect(() => mapMediaInput(schema, schema, { kind: 'video', model: 'm', prompt: 'x', width: 1, height: 1, duration: 4 })).toThrow(/needs an input image/);
  });

  it('uses frames and pixel sizes when a model has no duration or ratio', () => {
    const schema: JSONSchema = {
      type: 'object',
      properties: { prompt: { type: 'string' }, width: { type: 'integer', maximum: 1024 }, height: { type: 'integer', maximum: 1024 }, num_frames: { type: 'integer', maximum: 81 }, fps: { type: 'integer', default: 16 } },
    };
    const r = mapMediaInput(schema, schema, { kind: 'video', model: 'm', prompt: 'x', width: 1000, height: 562, duration: 3 });
    expect(r.input).toEqual({ prompt: 'x', width: 1000, height: 560, num_frames: 48 });
  });

  it('refuses models with inputs it cannot supply', () => {
    const schema: JSONSchema = { type: 'object', required: ['audio_file'], properties: { prompt: { type: 'string' }, audio_file: { type: 'string' } } };
    expect(() => mapMediaInput(schema, schema, { kind: 'video', model: 'm', prompt: 'x' })).toThrow(/audio_file/);
  });

  it('picks ratios by shape', () => {
    expect(nearestRatio(1920, 1080, ['1:1', '16:9', '21:9'])).toBe('16:9');
    expect(nearestRatio(1080, 1350, ['1:1', '4:5', '9:16'])).toBe('4:5');
    expect(nearestRatio(1280, 720, ['1920:1080', '1280:720'])).toBe('1280:720');
  });
});
