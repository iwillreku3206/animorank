import { Window } from '$lib/window';
import type { SolveWindowContext } from '../../../routes/problem/[problem_id]/[session_id]/context.svelte';
import FunctionTester from './FunctionTester.window.svelte';

export class FunctionTesterWindow extends Window<SolveWindowContext> {
  static title = 'Function Tester';
  static closeable = false;
  constructor(context: SolveWindowContext) {
    super(
      {
        title: FunctionTesterWindow.title,
        closable: FunctionTesterWindow.closeable,
        context
      },
      FunctionTester
    );
  }
}
