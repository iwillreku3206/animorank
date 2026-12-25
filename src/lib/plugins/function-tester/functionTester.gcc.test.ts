// Integration test that compiles and runs the generated C harness with a real
// gcc, covering the custom function test end to end. Skipped when gcc is not
// available on the test machine.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CodeExecutor } from '$lib/executor';
import type { ExecutionRequest, ExecutionResult } from '$lib/executor/types';
import { Problem } from '$lib/problem';
import type { Problem as ProblemModel } from '$lib/zenstack/models';
import { runCustomFunctionTest } from './run';

const gccProbe = spawnSync('gcc', ['--version']);
const gccAvailable = gccProbe.status === 0;

/** Emulates the judge0 contract locally: compile with gcc, run the binary,
 * and return the exported files the harness wrote. */
class GccExecutor extends CodeExecutor {
  public async execute(req: ExecutionRequest): Promise<ExecutionResult> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-function-tester-gcc-'));
    try {
      for (const f of req.files) fs.writeFileSync(path.join(dir, f.path), f.content);
      const cc = spawnSync('gcc', req.processes[0].args, { cwd: dir, encoding: 'utf8' });
      const compile = { exitCode: cc.status ?? undefined, stderr: Buffer.from(cc.stderr ?? '') };
      if (cc.status !== 0) {
        return { processOutputs: [compile, { exitCode: undefined }], fileOutputs: [] };
      }
      const run = spawnSync(path.join(dir, '__ar_test_main'), [], { cwd: dir });
      const fileOutputs = (req.exportFiles ?? []).map((name) => ({
        path: name,
        content: fs.readFileSync(path.join(dir, name))
      }));
      return { processOutputs: [compile, { exitCode: run.status ?? undefined, stderr: run.stderr }], fileOutputs };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

const gcc = new GccExecutor();

const int32 = { type: 'int', options: { size: 32, signed: null } };
const intPointer = { type: 'pointer', options: { target: 'int' } };

const computeFunction = {
  compute: {
    name: 'compute',
    parameters: [
      { id: 'a', name: 'a', type: int32, direction: 'in' },
      { id: 'b', name: 'b', type: intPointer, direction: 'inout' },
      { id: 'c', name: 'c', type: intPointer, direction: 'out' }
    ],
    returnType: [{ type: 'void', options: {} }]
  }
};

function makeProblem(functions: Record<string, unknown>): Problem {
  return new Problem({
    id: 'problem-function-tester-gcc',
    name: 'function tester gcc',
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

const STUDENT_CODE = 'void compute(int a, int* b, int* c) { *c = a + *b; *b = *b * 2; }';

describe.skipIf(!gccAvailable)('custom function tester (real gcc)', () => {
  it('runs the student function and reports the updated inout and out parameters', async () => {
    const result = await runCustomFunctionTest({
      problem: makeProblem(computeFunction),
      state: { sections: { body: STUDENT_CODE } },
      functionId: 'compute',
      inputs: [
        { index: 0, data: { value: '3' } },
        { index: 1, data: { value: '5' } }
      ],
      executor: gcc
    });

    expect(result).toEqual({
      success: true,
      outputs: [
        {
          index: 1,
          name: 'b',
          direction: 'inout',
          value: {
            type: 'pointer',
            options: { target: { type: 'int', options: { size: 32, signed: null } } },
            data: { value: '10' }
          }
        },
        {
          index: 2,
          name: 'c',
          direction: 'out',
          value: {
            type: 'pointer',
            options: { target: { type: 'int', options: { size: 32, signed: null } } },
            data: { value: '8' }
          }
        }
      ]
    });
    if (!result.success) throw new Error('expected a successful run');
    expect(result.outputs.some((output) => output.index === 0)).toBe(false);
  });

  it('reports the return value', async () => {
    const squareFunction = {
      square: {
        name: 'square',
        parameters: [{ id: 'x', name: 'x', type: int32, direction: 'in' }],
        returnType: [int32]
      }
    };

    const result = await runCustomFunctionTest({
      problem: makeProblem(squareFunction),
      state: { sections: { body: 'int square(int x) { return x * x; }' } },
      functionId: 'square',
      inputs: [{ index: 0, data: { value: '3' } }],
      executor: gcc
    });

    expect(result).toEqual({
      success: true,
      outputs: [
        {
          index: -1,
          name: 'Return value',
          direction: 'return',
          value: { type: 'int', options: { size: 32, signed: null }, data: { value: '9' } }
        }
      ]
    });
  });
});
