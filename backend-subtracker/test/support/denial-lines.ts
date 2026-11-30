import { Logger } from '@nestjs/common';
import type { Response } from 'supertest';

export interface DenialSpy {
  // The lines written in the Denials context since the spy was set.
  lines: () => string[];
  // Everything written at `warn` since the spy was set, to check that no address, token, cookie
  // or query got in.
  allWarnings: () => string;
}

// A spy on Logger.prototype.warn that keeps the output quiet; vi.restoreAllMocks() removes it.
export function spyOnDenials(): DenialSpy {
  const warned = vi
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);
  return {
    lines: () =>
      warned.mock.calls
        .filter((_call: unknown[], index: number) => {
          const logger = warned.mock.contexts[index] as { context?: string };
          return logger.context === 'Denials';
        })
        .map((call: unknown[]) => String(call[0])),
    allWarnings: () => JSON.stringify(warned.mock.calls),
  };
}

// The X-Request-Id of the response, which a Denials line names as `req=`.
export function requestIdOf(response: Response): string {
  return String(response.headers['x-request-id']);
}
