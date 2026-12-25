<script lang="ts">
  import type { Component } from 'svelte';
  import Button from '$lib/components/ui/buttons/Button.svelte';
  import Select from '$lib/components/ui/selects/Select.svelte';
  import { GlobalRegistryProvider } from '$lib/registry/global';
  import ValueField from '$lib/testCase/builtin/shared/ValueField.svelte';
  import ValueEditorMount from '$lib/testCase/builtin/functionTestCase/ValueEditorMount.svelte';
  import { TypeRegistry } from '$lib/testCase/builtin/functionTestCase/typeRegistry';
  import { TypeValue } from '$lib/testCase/builtin/functionTestCase/typeValue.svelte';
  import type { FunctionTestCaseProblemData } from '$lib/testCase/builtin/functionTestCase/types';
  import type { SolveWindowContext } from '../../../routes/problem/[problem_id]/[session_id]/context.svelte';
  import type { FunctionTesterOutput, FunctionTesterResponse, SerializedTypeValue } from './types';

  let { context }: { context: SolveWindowContext } = $props();

  type InputEntry = {
    index: number;
    name: string;
    direction: 'in' | 'inout';
    value: TypeValue;
  };

  type OutputEntry = Omit<FunctionTesterOutput, 'value'> & { value: TypeValue };

  type FailureState = {
    failure?: 'compile_error' | 'output_not_generated' | 'run_error' | 'timeout';
    compilerOutput?: string;
    stderr?: string;
    exitCode?: number;
  };

  let problemData = $state<FunctionTestCaseProblemData>({ functions: {} });
  let loaded = $state(false);

  $effect(() => {
    void context.problem.functionData().then((data) => {
      problemData = data;
      loaded = true;
    });
  });

  let selectedFunctionId = $state('');
  let outputs = $state<OutputEntry[]>([]);
  let failure = $state<FailureState | null>(null);
  let error = $state<string | null>(null);
  let running = $state(false);
  let hasResult = $state(false);

  const selectedFunction = $derived(problemData.functions[selectedFunctionId]);
  const inputs = $derived.by<InputEntry[]>(() => {
    const fn = selectedFunction;
    if (!fn) return [];
    return fn.parameters
      .map((parameter, index) => ({ parameter, index }))
      .filter(
        ({ parameter }) => (parameter.direction === 'in' || parameter.direction === 'inout') && parameter.type !== null
      )
      .map(({ parameter, index }) => ({
        index,
        name: parameter.name || `param${index}`,
        direction: parameter.direction as 'in' | 'inout',
        value: parameter.type!.defaultValue()
      }));
  });

  // Clear any prior result whenever the selected function changes, including
  // back to no selection. The inputs themselves are derived from the selection.
  $effect(() => {
    void selectedFunctionId;
    outputs = [];
    failure = null;
    error = null;
    hasResult = false;
  });

  const runnableReason = $derived.by(() => {
    const fn = selectedFunction;
    if (!fn) return null;
    if (fn.returnType.length === 0 || fn.returnType[0] === null) {
      return 'This function has no return type and cannot be run.';
    }
    if (fn.parameters.some((parameter) => parameter.type === null)) {
      return 'This function has an untyped parameter and cannot be run.';
    }
    return null;
  });

  const failureLabels: Record<string, string> = {
    compile_error: 'Compilation failed',
    output_not_generated: 'Output not generated',
    run_error: 'Runtime error',
    timeout: 'Timed out'
  };

  function displayFor(value: TypeValue): Component {
    return value.type.valueDisplay as unknown as Component;
  }

  async function run() {
    running = true;
    outputs = [];
    failure = null;
    error = null;
    hasResult = false;
    try {
      if (!(await context.forceSave())) {
        error =
          'Your latest changes could not be saved, so the function test was not run. Check your connection and try again.';
        return;
      }

      const response = await fetch('/plugin-api/function-tester/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: context.practiceSession.id,
          functionId: selectedFunctionId,
          inputs: inputs.map((input) => ({
            index: input.index,
            data: (input.value.toJSON() as SerializedTypeValue).data
          }))
        })
      });

      if (!response.ok) {
        let message: string | undefined;
        try {
          const body = (await response.json()) as { error?: string };
          message = body.error;
        } catch {
          // Fall through to the generic error.
        }
        error = message ?? 'Could not run the function test.';
        return;
      }

      const data = (await response.json()) as FunctionTesterResponse;
      if (data.success) {
        const typeRegistry = GlobalRegistryProvider.instance().getRegistry(TypeRegistry);
        outputs = await Promise.all(
          data.outputs.map(async (output): Promise<OutputEntry> => {
            const type = await typeRegistry.from({
              type: output.value.type,
              options: output.value.options
            });
            const value = await TypeValue.create(type, output.value.data);
            return {
              index: output.index,
              name: output.name,
              direction: output.direction,
              value
            };
          })
        );
        hasResult = true;
      } else {
        failure = {
          failure: data.failure,
          compilerOutput: data.compilerOutput,
          stderr: data.stderr,
          exitCode: data.exitCode
        };
        error = data.error ?? null;
      }
    } catch (err) {
      error = err instanceof Error ? err.message : 'Could not run the function test.';
    } finally {
      running = false;
    }
  }
</script>

<div class="flex h-full flex-col gap-3 overflow-y-auto p-3">
  {#if !loaded}
    <p class="text-sm text-base-content/70">Loading functions…</p>
  {:else if Object.keys(problemData.functions).length === 0}
    <p class="text-sm text-base-content/70">No functions are defined for this problem.</p>
  {:else}
    <div class="flex flex-row items-center gap-2">
      <label
        for="function-tester-function"
        class="whitespace-nowrap text-sm font-medium">Function:</label
      >
      <Select
        id="function-tester-function"
        class="select-xs select-bordered flex-1"
        bind:value={selectedFunctionId}
        disabled={running}
      >
        <option value="">Select a function</option>
        {#each Object.entries(problemData.functions) as [id, fn] (id)}
          <option value={id}>{fn.name || 'Unnamed function'}</option>
        {/each}
      </Select>
    </div>

    {#if selectedFunction}
      {#if runnableReason}
        <p class="text-sm text-warning">{runnableReason}</p>
      {/if}

      <section class="flex flex-col gap-2">
        <h3 class="text-sm font-medium">Inputs</h3>
        {#if inputs.length === 0}
          <p class="text-sm text-base-content/70">This function has no input parameters.</p>
        {:else}
          {#each inputs as input (input.index)}
            <div class="flex flex-row items-center gap-2 rounded bg-base-200 p-2">
              <div class="flex min-w-32 flex-row items-center gap-2">
                <span class="whitespace-nowrap font-mono text-sm">{input.name || `param${input.index}`}</span>
                <span class="badge badge-xs">{input.direction}</span>
              </div>
              <div class="flex-1">
                <ValueEditorMount
                  value={input.value}
                  onchange={() => {}}
                />
              </div>
            </div>
          {/each}
        {/if}
      </section>
    {/if}

    <Button
      class="btn-sm btn-primary self-start"
      onclick={run}
      disabled={!selectedFunctionId || running || runnableReason !== null}
    >
      {running ? 'Running…' : 'Run Function'}
    </Button>

    {#if error}
      <p class="text-sm text-error">{error}</p>
    {/if}

    {#if failure}
      <div class="flex flex-col gap-2">
        {#if failure.failure}
          <ValueField
            label="Result"
            value={failureLabels[failure.failure] ?? failure.failure}
            tone="error"
          />
        {/if}
        {#if failure.compilerOutput}
          <ValueField
            label="Compiler output"
            value={failure.compilerOutput}
            tone="error"
          />
        {/if}
        {#if failure.stderr}
          <ValueField
            label="Stderr"
            value={failure.stderr}
            tone="error"
          />
        {/if}
        {#if failure.exitCode !== undefined}
          <ValueField
            label="Exit code"
            value={String(failure.exitCode)}
          />
        {/if}
      </div>
    {/if}

    {#if hasResult}
      <section class="flex flex-col gap-2">
        <h3 class="text-sm font-medium">Outputs</h3>
        {#if outputs.length === 0}
          <p class="text-sm text-base-content/70">This function has no output.</p>
        {:else}
          {#each outputs as output (output.index)}
            {@const Display = displayFor(output.value)}
            <div class="flex flex-col gap-1 overflow-x-auto rounded-lg bg-base-100 px-3 py-2">
              <div class="flex flex-row items-center gap-1">
                <span class="text-xs font-medium tracking-wide text-base-content/50"
                  >{output.name || `param${output.index}`}</span
                >
                <span class="badge badge-xs">{output.direction}</span>
              </div>
              <div class="flex flex-row items-center gap-1 font-mono text-xs leading-relaxed text-base-content">
                <Display value={output.value} />
              </div>
            </div>
          {/each}
        {/if}
      </section>
    {/if}
  {/if}
</div>
