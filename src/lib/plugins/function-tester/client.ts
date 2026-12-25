import type { ClientAnimoRankAPI } from '$lib/api/client';
import { ClientPlugin } from '$lib/plugin/clientPlugin';
import type { SolveWindowContext } from '../../../routes/problem/[problem_id]/[session_id]/context.svelte';
import type { SolveWindowRegistry } from '../../../routes/problem/[problem_id]/[session_id]/windowRegistry';
import { FunctionTesterWindow } from './FunctionTester.window';

/** The key this plugin's view is registered under, in the plugin's own namespace. */
const WINDOW = 'tester';

export default class FunctionTesterClientPlugin extends ClientPlugin {
  private windowKey = WINDOW;

  public async init(api: ClientAnimoRankAPI): Promise<void> {
    const registrar = await api.clientRegistryProviderRegistrar.getRegistrarById<SolveWindowRegistry>('window.solve');
    this.windowKey = `${registrar.id}:${WINDOW}`;
    registrar.register(WINDOW, FunctionTesterWindow);
  }

  public async onSolvePageLoad(context: SolveWindowContext): Promise<void> {
    const { functions } = await context.problem.functionData();
    if (Object.keys(functions).length === 0) return;
    context.openWindow(this.windowKey, [
      { direction: 'within', referencePanel: 'custom_code' },
      { direction: 'below', referencePanel: 'code_editor' }
    ]);
  }
}
