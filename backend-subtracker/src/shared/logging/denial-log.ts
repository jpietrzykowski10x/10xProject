import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { RequestFailureMonitor } from '../alerts/request-failure-monitor.js';
import { FixedWindowLimiter } from '../rate-limit/fixed-window-limiter.js';
import { cleanDenialCode, type Denial, formatDenial } from './denial.js';
import {
  describeRequest,
  type RequestWithContext,
  requestParts,
} from './request-context.js';

// At most this many denial lines per code and route in a window; the rest are counted and reported
// in one line when the window ends.
export const DENIAL_LOG_LIMIT = 10;
export const DENIAL_LOG_WINDOW_MS = 60_000;

interface SummaryTimer {
  timer: NodeJS.Timeout;
  windowEndsAt: number;
}

// The one place that writes denial lines: one `warn` in the `Denials` context per refusal, at most
// DENIAL_LOG_LIMIT per code and route a minute. When a window with refused lines ends, a timer
// writes `<code> <METHOD> <route> suppressed N in the last window`. Every denial also counts
// towards the operator alert (RequestFailureMonitor).
@Injectable()
export class DenialLog implements OnApplicationShutdown {
  private readonly logger = new Logger('Denials');
  private readonly limiter = new FixedWindowLimiter({
    limit: DENIAL_LOG_LIMIT,
    windowMs: DENIAL_LOG_WINDOW_MS,
  });
  // One timer per key while its window has refused lines.
  private readonly timers = new Map<string, SummaryTimer>();

  constructor(private readonly monitor: RequestFailureMonitor) {}

  record(
    denial: Denial,
    request: RequestWithContext | undefined,
    status: number,
  ): void {
    this.monitor.denial(denial.code);
    const key = denialKey(denial, request);
    const { allowed, windowEndsAt } = this.limiter.take(key, Date.now());
    if (!allowed) {
      this.scheduleSummary(key, windowEndsAt);
      return;
    }
    this.logger.warn(formatDenial(denial, status, describeRequest(request)));
  }

  onApplicationShutdown(): void {
    for (const { timer } of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  private scheduleSummary(key: string, windowEndsAt: number): void {
    const scheduled = this.timers.get(key);
    if (scheduled?.windowEndsAt === windowEndsAt) {
      return;
    }
    // A timer of an earlier window that has not fired yet: the drain of this one reports its
    // count too (the limiter carries it).
    if (scheduled !== undefined) {
      clearTimeout(scheduled.timer);
    }
    const timer = setTimeout(
      () => {
        this.timers.delete(key);
        // A timer can fire a moment before the wall clock reaches the end of the window.
        const suppressed = this.limiter.drain(
          key,
          Math.max(Date.now(), windowEndsAt),
        );
        if (suppressed > 0) {
          this.logger.warn(
            `${key} suppressed ${suppressed} in the last window`,
          );
        }
      },
      Math.max(0, windowEndsAt - Date.now()),
    );
    timer.unref();
    this.timers.set(key, { timer, windowEndsAt });
  }
}

// `<code> <METHOD> <route template|(unrouted)>`: a closed set, so the limiter's keys stay bounded.
function denialKey(
  denial: Denial,
  request: RequestWithContext | undefined,
): string {
  const code = cleanDenialCode(denial.code);
  if (request === undefined) {
    return `${code} (no http request)`;
  }
  const { method, route } = requestParts(request);
  return `${code} ${method} ${route}`;
}
