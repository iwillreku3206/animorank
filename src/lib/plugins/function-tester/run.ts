import type { CodeExecutor } from '$lib/executor';
import type { Problem } from '$lib/problem';
import { GlobalRegistryProvider } from '$lib/registry/global';
import { LanguageRegistry } from '$lib/language/languageRegistry';
import { Comparison } from '$lib/testCase/builtin/functionTestCase/comparison.svelte';
import {
  FunctionTestCase,
  type FunctionTestCaseData
} from '$lib/testCase/builtin/functionTestCase/functionTestCase.svelte';
import { ServerFunctionTestCase } from '$lib/testCase/builtin/functionTestCase/functionTestCase.server';
import { Operator } from '$lib/testCase/builtin/functionTestCase/operator.svelte';
import { TypeValue } from '$lib/testCase/builtin/functionTestCase/typeValue.svelte';
import { canCompareReturn, type Symbol } from '$lib/testCase/builtin/functionTestCase/types';
import { loadExtensionData } from '$lib/testCase/builtin/functionTestCase/types.server';
import type { ProblemTestCase } from '$lib/zenstack/models';
import type { FunctionTesterInput, FunctionTesterOutput, FunctionTesterResponse, SerializedTypeValue } from './types';

/** A request that cannot be carried out as given (bad function id, inputs, or types). */
export class FunctionTestRequestError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'FunctionTestRequestError';
  }
}

/**
 * A comparison operator that always passes: the plugin only needs the harness
 * to print each out/inout parameter and the return value after the call, never
 * a pass/fail verdict.
 */
class OutputProbeOperator extends Operator<null> {
  public constructor() {
    super(null);
  }

  public get displayName(): string {
    return '';
  }

  public override async compare(): Promise<boolean> {
    return true;
  }
}

export async function runCustomFunctionTest(options: {
  problem: Problem;
  state: { sections: Record<string, string> };
  functionId: string;
  inputs: FunctionTesterInput[];
  executor: CodeExecutor;
}): Promise<FunctionTesterResponse> {
  const { functions } = await loadExtensionData(options.problem);
  const fn = functions[options.functionId];
  if (!fn) {
    throw new FunctionTestRequestError('Function not found');
  }

  const name = fn.name || options.functionId;
  const returnType = fn.returnType[0];
  if (!returnType) {
    throw new FunctionTestRequestError(`Function "${name}" has no return type`);
  }
  if (fn.parameters.some((parameter) => parameter.type === null)) {
    throw new FunctionTestRequestError(`Function "${name}" has an untyped parameter`);
  }

  const parameterLabel = (index: number): string => fn.parameters[index].name || `param${index}`;

  const supplied = new Map<number, FunctionTesterInput>();
  for (const input of options.inputs) {
    const { index } = input;
    if (!Number.isInteger(index) || index < 0 || index >= fn.parameters.length) {
      throw new FunctionTestRequestError(`Invalid parameter index: ${index}`);
    }
    if (supplied.has(index)) {
      throw new FunctionTestRequestError(`Duplicate value for parameter "${parameterLabel(index)}"`);
    }
    const parameter = fn.parameters[index];
    if (parameter.direction === 'out') {
      throw new FunctionTestRequestError(
        `Parameter "${parameterLabel(index)}" is an output parameter and cannot be provided`
      );
    }
    supplied.set(index, input);
  }

  for (const [index, parameter] of fn.parameters.entries()) {
    if (parameter.direction !== 'in' && parameter.direction !== 'inout') continue;
    if (!supplied.has(index)) {
      throw new FunctionTestRequestError(`Missing value for parameter "${parameterLabel(index)}"`);
    }
  }

  const values = new Map<number, TypeValue>();
  for (const [index, input] of supplied) {
    const parameter = fn.parameters[index];
    try {
      values.set(index, await TypeValue.create(parameter.type!, input.data));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new FunctionTestRequestError(`Invalid value for parameter "${parameterLabel(index)}": ${message}`);
    }
  }

  const parameters = fn.parameters.map((parameter, index) => ({
    id: parameter.id,
    name: parameterLabel(index),
    value: parameter.direction === 'out' ? parameter.type!.defaultValue() : values.get(index)!
  }));

  // One pass/fail probe per out/inout parameter, in definition order, then the
  // return value when the function returns one. The harness prints every
  // parameter and the return value after the call; only probed symbols make it
  // into runInfo, which is what keeps `in` parameters out of the response.
  const comparisons: Comparison[] = fn.parameters
    .map((parameter, index) => ({ parameter, index }))
    .filter(({ parameter }) => parameter.direction === 'out' || parameter.direction === 'inout')
    .map(({ parameter, index }) =>
      Comparison.from({
        symbol: `param${index}` as Symbol,
        operator: new OutputProbeOperator(),
        value: parameter.type!.defaultValue()
      })
    );
  if (canCompareReturn(fn)) {
    comparisons.push(
      Comparison.from({
        symbol: 'return',
        operator: new OutputProbeOperator(),
        value: returnType.defaultValue()
      })
    );
  }

  const data: FunctionTestCaseData = {
    function: options.functionId,
    parameters,
    comparisons
  };

  // An in-memory test case: nothing is persisted. `public: true` keeps the
  // harness's runInfo (the printed actual values) in the result.
  const model = {
    id: 'function-tester',
    type: 'function',
    public: true,
    problem_id: options.problem.id,
    data: {}
  } as unknown as ProblemTestCase;

  const testCase = new FunctionTestCase(model, options.problem, data);
  const serverTestCase = new ServerFunctionTestCase(model, options.problem, testCase);

  const language = await GlobalRegistryProvider.instance()
    .getRegistry(LanguageRegistry)
    .getInstance(options.problem.model.language.toLowerCase());
  const result = await serverTestCase.run(language, options.executor, options.state);

  if ('failureReason' in result && result.failureReason) {
    return {
      success: false,
      error: result.failureReason,
      ...(result.compilerOutput ? { compilerOutput: result.compilerOutput } : {})
    };
  }

  if ('runInfo' in result) {
    if ('failure' in result.runInfo) {
      return {
        success: false,
        failure: result.runInfo.failure,
        ...(result.runInfo.exitCode !== undefined ? { exitCode: result.runInfo.exitCode } : {}),
        ...(result.runInfo.stderr !== undefined ? { stderr: result.runInfo.stderr } : {}),
        ...(result.compilerOutput !== undefined ? { compilerOutput: result.compilerOutput } : {})
      };
    }

    const outputs: FunctionTesterOutput[] = [];
    for (const comparison of result.runInfo.comparisons) {
      if (comparison.symbol === 'return') {
        outputs.push({
          index: -1,
          name: 'Return value',
          direction: 'return',
          value: comparison.actual.toJSON() as SerializedTypeValue
        });
        continue;
      }
      const match = /^param(\d+)$/.exec(comparison.symbol);
      if (!match) continue;
      const index = Number.parseInt(match[1], 10);
      const parameter = fn.parameters[index];
      if (!parameter || (parameter.direction !== 'out' && parameter.direction !== 'inout')) continue;
      outputs.push({
        index,
        name: parameterLabel(index),
        direction: parameter.direction,
        value: comparison.actual.toJSON() as SerializedTypeValue
      });
    }
    return { success: true, outputs };
  }

  return { success: false, error: 'Function test returned no result' };
}
