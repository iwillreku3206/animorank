import type { JsonValue } from '@zenstackhq/orm';

/** A type value serialized for the wire (type id, options, and data). */
export type SerializedTypeValue = { type: string; options: JsonValue; data: JsonValue };

/** One supplied input value for a function parameter, by parameter index. */
export type FunctionTesterInput = { index: number; data: JsonValue };

/** One output value produced by running the student's function. Return values use index -1. */
export type FunctionTesterOutput = {
  index: number;
  name: string;
  direction: 'out' | 'inout' | 'return';
  value: SerializedTypeValue;
};

/** The response of `/plugin-api/function-tester/run`. */
export type FunctionTesterResponse =
  | { success: true; outputs: FunctionTesterOutput[] }
  | {
      success: false;
      failure?: 'compile_error' | 'output_not_generated' | 'run_error' | 'timeout';
      error?: string;
      compilerOutput?: string;
      exitCode?: number;
      stderr?: string;
    };
