import { describe, expect, it } from 'vitest';
import { CodeExecutor } from '$lib/executor';
import type { ExecutionRequest, ExecutionResult } from '$lib/executor/types';
import { Problem } from '$lib/problem';
import type { Problem as ProblemModel } from '$lib/zenstack/models';
import { FunctionTestRequestError, runCustomFunctionTest } from './run';

const int32 = { type: 'int', options: { size: 32, signed: null } };

function makeProblem(functions: Record<string, unknown>): Problem {
  return new Problem({
    id: 'problem-function-tester',
    name: 'Function tester',
    description: '',
    starter_code: '',
    visible: false,
    uses_slots: false,
    language: 'c',
    difficulty_id: null,
    subject_id: null,
    extension_data: { builtin_testCase_function: { functions } }
  } as unknown as ProblemModel);
}

const calcFunction = {
  name: 'calc',
  parameters: [
    { id: 'p-a', name: 'a', type: int32, direction: 'in' },
    { id: 'p-b', name: 'b', type: int32, direction: 'inout' },
    { id: 'p-c', name: 'c', type: int32, direction: 'out' }
  ],
  returnType: [{ type: 'void', options: {} }]
};

const calcProblem = () => makeProblem({ calc: calcFunction });

class CapturingExecutor extends CodeExecutor {
  public request: ExecutionRequest | undefined;

  public constructor(private readonly result: ExecutionResult) {
    super();
  }

  public async execute(request: ExecutionRequest): Promise<ExecutionResult> {
    this.request = request;
    return this.result;
  }
}

function successExecutor(): CapturingExecutor {
  return new CapturingExecutor({
    processOutputs: [{ exitCode: 0 }, { exitCode: 0 }],
    fileOutputs: [
      { path: '__ar_test_param0', content: Buffer.from('3') },
      { path: '__ar_test_param1', content: Buffer.from('6') },
      { path: '__ar_test_param2', content: Buffer.from('9') }
    ]
  });
}

const validInputs = () => [
  { index: 0, data: { value: '3' } },
  { index: 1, data: { value: '5' } }
];

const validRun = (executor: CodeExecutor, inputs = validInputs()) =>
  runCustomFunctionTest({
    problem: calcProblem(),
    state: { sections: { body: 'void calc(int a, int b, int c) {}' } },
    functionId: 'calc',
    inputs,
    executor
  });

describe('runCustomFunctionTest', () => {
  it('returns only the inout and out parameters with their post-call values', async () => {
    const executor = successExecutor();
    const result = await validRun(executor);

    expect(result).toEqual({
      success: true,
      outputs: [
        {
          index: 1,
          name: 'b',
          direction: 'inout',
          value: { type: 'int', options: { size: 32, signed: null }, data: { value: '6' } }
        },
        {
          index: 2,
          name: 'c',
          direction: 'out',
          value: { type: 'int', options: { size: 32, signed: null }, data: { value: '9' } }
        }
      ]
    });
    if (!result.success) throw new Error('expected a successful run');
    expect(result.outputs.map((output) => output.name)).not.toContain('a');
  });

  it('defaults unnamed parameter names to param{index} in outputs', async () => {
    const problem = makeProblem({
      calc: {
        ...calcFunction,
        parameters: calcFunction.parameters.map((parameter) => ({ ...parameter, name: '' }))
      }
    });

    const result = await runCustomFunctionTest({
      problem,
      state: { sections: { body: 'void calc(int a, int b, int c) {}' } },
      functionId: 'calc',
      inputs: validInputs(),
      executor: successExecutor()
    });

    expect(result.success).toBe(true);
    if (!result.success) throw new Error('expected a successful run');
    expect(result.outputs.map((output) => output.name)).toEqual(['param1', 'param2']);
  });

  it('includes the return value alongside out and inout parameters', async () => {
    const problem = makeProblem({
      calc: {
        ...calcFunction,
        returnType: [int32]
      }
    });
    const executor = new CapturingExecutor({
      processOutputs: [{ exitCode: 0 }, { exitCode: 0 }],
      fileOutputs: [
        { path: '__ar_test_param0', content: Buffer.from('3') },
        { path: '__ar_test_param1', content: Buffer.from('6') },
        { path: '__ar_test_param2', content: Buffer.from('9') },
        { path: '__ar_test_return', content: Buffer.from('42') }
      ]
    });

    const result = await runCustomFunctionTest({
      problem,
      state: { sections: { body: 'int calc(int a, int b, int c) { return 42; }' } },
      functionId: 'calc',
      inputs: validInputs(),
      executor
    });

    expect(result).toEqual({
      success: true,
      outputs: [
        {
          index: 1,
          name: 'b',
          direction: 'inout',
          value: { type: 'int', options: { size: 32, signed: null }, data: { value: '6' } }
        },
        {
          index: 2,
          name: 'c',
          direction: 'out',
          value: { type: 'int', options: { size: 32, signed: null }, data: { value: '9' } }
        },
        {
          index: -1,
          name: 'Return value',
          direction: 'return',
          value: { type: 'int', options: { size: 32, signed: null }, data: { value: '42' } }
        }
      ]
    });

    const main = executor.request?.files.find((file) => file.path === 'main.c')?.content.toString('utf8');
    expect(main).toContain('fopen("__ar_test_return", "w");');
    expect(executor.request?.exportFiles).toContain('__ar_test_return');
  });

  it('builds the C harness with every parameter, supplying inputs and defaulting out values', async () => {
    const executor = successExecutor();
    await validRun(executor);

    const main = executor.request?.files.find((file) => file.path === 'main.c')?.content.toString('utf8');
    expect(main).toBeDefined();
    expect(main).toContain('void calc(int, int, int);');
    expect(main).toContain('int sym_0;');
    expect(main).toContain('sym_0 = 3;');
    expect(main).toContain('int sym_1;');
    expect(main).toContain('sym_1 = 5;');
    expect(main).toContain('int sym_2;');
    expect(main).toContain('sym_2 = 0;');
    expect(main).toContain('calc(sym_0, sym_1, sym_2);');
    expect(main).toContain('fopen("__ar_test_param0", "w");');
    expect(main).toContain('fopen("__ar_test_param1", "w");');
    expect(main).toContain('fopen("__ar_test_param2", "w");');
    expect(main).not.toContain('__ar_test_return');
  });

  it('succeeds with an empty outputs array when the function has no out or inout parameters', async () => {
    const problem = makeProblem({
      onlyIn: {
        name: 'onlyIn',
        parameters: [{ id: 'p-x', name: 'x', type: int32, direction: 'in' }],
        returnType: [{ type: 'void', options: {} }]
      }
    });
    const executor = new CapturingExecutor({
      processOutputs: [{ exitCode: 0 }, { exitCode: 0 }],
      fileOutputs: [{ path: '__ar_test_param0', content: Buffer.from('1') }]
    });

    const result = await runCustomFunctionTest({
      problem,
      state: { sections: { body: 'void onlyIn(int x) {}' } },
      functionId: 'onlyIn',
      inputs: [{ index: 0, data: { value: '1' } }],
      executor
    });

    expect(result).toEqual({ success: true, outputs: [] });
  });

  it('rejects a missing value for an in parameter', async () => {
    await expect(validRun(successExecutor(), [{ index: 1, data: { value: '5' } }])).rejects.toBeInstanceOf(
      FunctionTestRequestError
    );
  });

  it('rejects a missing value for an inout parameter', async () => {
    await expect(validRun(successExecutor(), [{ index: 0, data: { value: '3' } }])).rejects.toBeInstanceOf(
      FunctionTestRequestError
    );
  });

  it('rejects a supplied value for an out parameter', async () => {
    await expect(
      validRun(successExecutor(), [
        { index: 0, data: { value: '3' } },
        { index: 1, data: { value: '5' } },
        { index: 2, data: { value: '7' } }
      ])
    ).rejects.toBeInstanceOf(FunctionTestRequestError);
  });

  it('rejects duplicate and out-of-range parameter indexes', async () => {
    await expect(
      validRun(successExecutor(), [
        { index: 0, data: { value: '3' } },
        { index: 0, data: { value: '4' } },
        { index: 1, data: { value: '5' } }
      ])
    ).rejects.toBeInstanceOf(FunctionTestRequestError);

    await expect(
      validRun(successExecutor(), [
        { index: 0, data: { value: '3' } },
        { index: 1, data: { value: '5' } },
        { index: 3, data: { value: '7' } }
      ])
    ).rejects.toBeInstanceOf(FunctionTestRequestError);
  });

  it('rejects an unknown function id', async () => {
    await expect(
      runCustomFunctionTest({
        problem: calcProblem(),
        state: { sections: { body: '' } },
        functionId: 'missing',
        inputs: [],
        executor: successExecutor()
      })
    ).rejects.toBeInstanceOf(FunctionTestRequestError);
  });

  it('rejects a function with an untyped parameter', async () => {
    const problem = makeProblem({
      untyped: {
        name: 'untyped',
        parameters: [{ id: 'p-x', name: 'x', type: null, direction: 'in' }],
        returnType: [{ type: 'void', options: {} }]
      }
    });

    await expect(
      runCustomFunctionTest({
        problem,
        state: { sections: { body: '' } },
        functionId: 'untyped',
        inputs: [],
        executor: successExecutor()
      })
    ).rejects.toBeInstanceOf(FunctionTestRequestError);
  });

  it('rejects a function with no return type', async () => {
    const emptyReturn = makeProblem({
      noReturn: {
        name: 'noReturn',
        parameters: [],
        returnType: []
      }
    });
    const nullReturn = makeProblem({
      noReturn: {
        name: 'noReturn',
        parameters: [],
        returnType: [null]
      }
    });

    for (const problem of [emptyReturn, nullReturn]) {
      await expect(
        runCustomFunctionTest({
          problem,
          state: { sections: { body: '' } },
          functionId: 'noReturn',
          inputs: [],
          executor: successExecutor()
        })
      ).rejects.toBeInstanceOf(FunctionTestRequestError);
    }
  });

  it('rejects invalid input data for a typed parameter', async () => {
    await expect(
      validRun(successExecutor(), [
        { index: 0, data: { value: 'not-a-number' } },
        { index: 1, data: { value: '5' } }
      ])
    ).rejects.toMatchObject({
      name: 'FunctionTestRequestError',
      message: expect.stringContaining('Invalid value for parameter "a"')
    });
  });

  it('maps a compile failure to the failure response shape', async () => {
    const executor = new CapturingExecutor({
      processOutputs: [{ exitCode: 1, stderr: Buffer.from('compile error') }, { exitCode: undefined }],
      fileOutputs: []
    });

    const result = await validRun(executor);

    expect(result).toEqual({
      success: false,
      failure: 'compile_error',
      compilerOutput: 'compile error'
    });
  });
});
