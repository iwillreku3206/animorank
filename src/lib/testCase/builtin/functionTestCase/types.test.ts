import { describe, expect, it } from 'vitest';
import { Problem } from '$lib/problem';
import type { Problem as ProblemModel } from '$lib/zenstack/models';
import { canCompareReturn, parseExtensionData, parseSymbol, serializeExtensionData, type Function } from './types';
import { VoidType } from './types/void';
import { Integer } from './types/int';

describe('canCompareReturn', () => {
  const fn = (returnType: Function['returnType']) =>
    ({ name: 'f', symbol: '', parameters: [], returnType }) as Function;

  it('is false when there is no value to compare', () => {
    expect(canCompareReturn(fn([VoidType.create()]))).toBe(false);
    expect(canCompareReturn(fn([null]))).toBe(false);
    expect(canCompareReturn(fn([]))).toBe(false);
    expect(canCompareReturn(undefined)).toBe(false);
  });

  it('is true for a value-returning function', () => {
    expect(canCompareReturn(fn([Integer.create()]))).toBe(true);
  });
});

describe('parseSymbol', () => {
  it('accepts valid symbols', () => {
    expect(parseSymbol('return')).toBe('return');
    expect(parseSymbol('return0')).toBe('return0');
    expect(parseSymbol('return12')).toBe('return12');
    expect(parseSymbol('param2')).toBe('param2');
  });

  it('rejects invalid symbols', () => {
    expect(() => parseSymbol('1')).toThrow('Invalid symbol');
    expect(() => parseSymbol('garbage')).toThrow('Invalid symbol');
  });
});

describe('extension data', () => {
  // Legacy data uses generated ids as keys; the system now keys by function name.
  const makeProblem = (key: string) =>
    new Problem({
      id: 'problem-1',
      name: 'Test problem',
      description: '',
      starter_code: '',
      visible: false,
      uses_slots: false,
      language: 'c',
      difficulty_id: null,
      subject_id: null,
      extension_data: {
        builtin_testCase_function: {
          functions: {
            [key]: {
              name: 'add',
              parameters: [{ name: 'a', type: { type: 'int', options: { size: 32, signed: null } } }],
              returnType: [{ type: 'int', options: { size: 32, signed: null } }]
            }
          }
        }
      }
    } as unknown as ProblemModel);

  it('preserves stored keys when parsing', async () => {
    const data = await parseExtensionData(makeProblem('legacy-id'));
    expect(Object.keys(data.functions)).toEqual(['legacy-id']);
    expect(data.functions['legacy-id'].name).toBe('add');
    expect(data.functions['legacy-id'].parameters[0].type!.id).toBe('int');
  });

  it('preserves keys when serializing', async () => {
    const serialized = serializeExtensionData(await parseExtensionData(makeProblem('legacy-id')));
    expect(Object.keys(serialized.functions as Record<string, unknown>)).toEqual(['legacy-id']);
    expect((serialized.functions as Record<string, { name: string }>)['legacy-id'].name).toBe('add');
  });

  it('defaults missing parameter directions to in and round-trips directions', async () => {
    const intType = { type: 'int', options: { size: 32, signed: null } };
    const make = (extensionData: unknown) =>
      new Problem({
        id: 'problem-1',
        name: 'Test problem',
        description: '',
        starter_code: '',
        visible: false,
        uses_slots: false,
        language: 'c',
        difficulty_id: null,
        subject_id: null,
        extension_data: extensionData
      } as unknown as ProblemModel);

    const stored = {
      builtin_testCase_function: {
        functions: {
          add: {
            name: 'add',
            parameters: [
              { name: 'a', type: intType },
              { name: 'b', type: intType, direction: 'out' },
              { name: 'c', type: intType, direction: 'inout' }
            ],
            returnType: [intType]
          }
        }
      }
    };

    const parsed = await parseExtensionData(make(stored));
    expect(parsed.functions.add.parameters.map((p) => p.direction)).toEqual(['in', 'out', 'inout']);

    const serialized = serializeExtensionData(parsed);
    const serializedFunctions = serialized.functions as Record<string, { parameters: { direction: string }[] }>;
    expect(serializedFunctions.add.parameters.map((p) => p.direction)).toEqual(['in', 'out', 'inout']);

    const reparsed = await parseExtensionData(make({ builtin_testCase_function: serialized }));
    expect(reparsed.functions.add.parameters.map((p) => p.direction)).toEqual(['in', 'out', 'inout']);
  });

  it('defaults unnamed parameters to param{index}', async () => {
    const intType = { type: 'int', options: { size: 32, signed: null } };
    const problem = new Problem({
      id: 'problem-1',
      name: 'Test problem',
      description: '',
      starter_code: '',
      visible: false,
      uses_slots: false,
      language: 'c',
      difficulty_id: null,
      subject_id: null,
      extension_data: {
        builtin_testCase_function: {
          functions: {
            f: {
              name: 'f',
              parameters: [{ type: intType }, { name: '', type: intType }, { name: 'keep', type: intType }],
              returnType: [intType]
            }
          }
        }
      }
    } as unknown as ProblemModel);

    const parsed = await parseExtensionData(problem);
    expect(parsed.functions.f.parameters.map((p) => p.name)).toEqual(['param0', 'param1', 'keep']);
  });
});
