import type { User } from '@auth/sveltekit';
import type { JsonValue } from '@zenstackhq/orm';
import { ServerAnimoRankAPI } from '$lib/api/server';
import { CodeExecutor } from '$lib/executor';
import { ServerPlugin } from '$lib/plugin/serverPlugin';
import { ProblemService } from '$lib/problem/problemService';
import { PracticeSessionService } from '$lib/practiceSession/practiceSessionService';
import { ServerRegistryProvider } from '$lib/registry/server';
import { ServerAPIRegistry } from '$lib/server/registry';
import { ServerAPI } from '$lib/server/serverAPI';
import { db } from '$lib/zenstack';
import type { FastifyPluginCallback } from 'fastify';
import z from 'zod';
import { FunctionTestRequestError, runCustomFunctionTest } from './run';

const SESSION_COOKIE = 'authjs.session-token';
const SECURE_SESSION_COOKIE = `__Secure-${SESSION_COOKIE}`;

/**
 * Read the Auth.js database-session token from a Cookie header. The secure
 * cookie wins when both are present; a malformed cookie is ignored.
 */
export function readSessionToken(cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader) return undefined;

  const cookies = new Map<string, string>();
  for (const entry of cookieHeader.split(';')) {
    const separator = entry.indexOf('=');
    if (separator === -1) continue;
    const name = entry.slice(0, separator).trim();
    if (!name) continue;
    const raw = entry.slice(separator + 1).trim();
    let value = raw;
    try {
      value = decodeURIComponent(raw);
    } catch {
      // Keep the raw value: malformed percent-encoding is still a cookie value.
    }
    cookies.set(name, value);
  }

  return cookies.get(SECURE_SESSION_COOKIE) || cookies.get(SESSION_COOKIE) || undefined;
}

const runBodySchema = z.object({
  sessionId: z.string().uuid(),
  functionId: z.string().min(1),
  inputs: z.array(z.object({ index: z.number().int().nonnegative(), data: z.unknown() }))
});

class FunctionTesterAPI extends ServerAPI {
  public async fastifyPlugin(): Promise<FastifyPluginCallback> {
    return (app) => {
      app.post('/run', async (request, reply) => {
        try {
          const token = readSessionToken(request.headers.cookie);
          if (!token) return reply.code(403).send({ error: 'Unauthorized' });

          const session = await db.session.findUnique({
            where: { sessionToken: token },
            select: { userId: true, expires: true }
          });
          if (!session || session.expires.getTime() <= Date.now()) {
            return reply.code(403).send({ error: 'Unauthorized' });
          }

          const parsed = runBodySchema.safeParse(request.body);
          if (!parsed.success) {
            return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid request' });
          }
          const body = parsed.data;

          // The services only read `user.id`; the full Auth.js user is loaded
          // by the app's own auth handler, not this plugin.
          const user = { id: session.userId } as User;
          const registryProvider = ServerRegistryProvider.instance();
          const practiceSessionService = await registryProvider.getService(PracticeSessionService);
          const problemService = await registryProvider.getService(ProblemService);

          const practiceSession = await practiceSessionService.findById({ id: body.sessionId, user });
          if (!practiceSession) return reply.code(404).send({ error: 'Practice session not found' });
          if (practiceSession.studentId !== session.userId) return reply.code(403).send({ error: 'Unauthorized' });

          const problem = await problemService.findById({ id: practiceSession.problemId, user });
          if (!problem) return reply.code(404).send({ error: 'Problem not found' });

          const executor = await registryProvider.getService(CodeExecutor);
          const previousCode = practiceSession.previousCode;
          const state = {
            sections: Object.fromEntries(previousCode.sections.map((section) => [section.slot.label, section.code]))
          };

          const result = await runCustomFunctionTest({
            problem,
            state,
            functionId: body.functionId,
            inputs: body.inputs.map((input) => ({ index: input.index, data: input.data as JsonValue })),
            executor
          });
          return reply.send(result);
        } catch (error) {
          if (error instanceof FunctionTestRequestError) {
            return reply.code(400).send({ error: error.message });
          }
          return reply
            .code(500)
            .send({ error: error instanceof Error ? error.message : 'Could not run function test' });
        }
      });
    };
  }
}

export default class FunctionTesterServerPlugin extends ServerPlugin {
  public async init(api: ServerAnimoRankAPI): Promise<void> {
    api.serverRegistryProviderRegistrar.getRegistrar(ServerAPIRegistry).register('tester', FunctionTesterAPI);
  }
}
