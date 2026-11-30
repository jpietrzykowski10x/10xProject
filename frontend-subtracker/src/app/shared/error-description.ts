import { HttpErrorResponse } from '@angular/common/http';

// A one-line description of an error, fit for the browser console and the SSR log alike: no
// response body, no query string and no fragment (they can carry an e-mail address, e.g. the
// `q` of the admin search), no control characters (a forged text could fake a new log line) and
// at most 200 characters. Kept apart from src/server-log.ts on purpose: that file belongs to the
// SSR server and must stay out of the browser bundle.

const MAX_LENGTH = 200;
const ELLIPSIS = '…';
const CONTROL_CHARACTERS = /[\x00-\x1f\x7f]/g;
// Any base will do: it only lets a relative URL be parsed, and only the path is kept.
const URL_BASE = 'http://localhost';

function oneLine(text: string): string {
  const clean = text.replace(CONTROL_CHARACTERS, '?');
  return clean.length > MAX_LENGTH
    ? `${clean.slice(0, MAX_LENGTH - ELLIPSIS.length)}${ELLIPSIS}`
    : clean;
}

// The path of a request URL without its query and fragment; `-` when the response has no URL.
function pathOf(url: string | null): string {
  if (url === null || url === '') {
    return '-';
  }
  try {
    return new URL(url, URL_BASE).pathname;
  } catch {
    return url.split(/[?#]/, 1)[0] ?? '-';
  }
}

const REQUEST_ID_HEADER = 'X-Request-Id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The only shape of a cause shown for "HTTP 0": a name or a code such as ECONNREFUSED or
// TypeError, never free text that could carry an address.
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

function identifierOf(value: unknown): string | undefined {
  return typeof value === 'string' && IDENTIFIER.test(value) ? value : undefined;
}

function propertyOf(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

// Why a request got no answer at all (status 0): the code of the underlying error (on the server
// Node's fetch gives TypeError "fetch failed" with the code in its `cause`), else its name, else
// the type of a browser ProgressEvent ("error"). Undefined when none has the shape of an identifier.
function noAnswerCause(cause: unknown): string | undefined {
  return (
    identifierOf(propertyOf(cause, 'code')) ??
    identifierOf(propertyOf(propertyOf(cause, 'cause'), 'code')) ??
    identifierOf(propertyOf(cause, 'name')) ??
    identifierOf(propertyOf(cause, 'type'))
  );
}

// The id the API gave the request (X-Request-Id, exposed by its CORS setup), so a report links to
// the API's own line; only when it has the shape of a UUID.
function requestIdOf(error: HttpErrorResponse): string | undefined {
  const id = error.headers?.get(REQUEST_ID_HEADER) ?? undefined;
  return id !== undefined && UUID.test(id) ? id : undefined;
}

function describeHttpError(error: HttpErrorResponse): string {
  let text = `HTTP ${error.status} ${pathOf(error.url)}`;
  if (error.status === 0) {
    const cause = noAnswerCause(error.error);
    if (cause !== undefined) {
      text += ` (${cause})`;
    }
  }
  const requestId = requestIdOf(error);
  if (requestId !== undefined) {
    text += ` req=${requestId}`;
  }
  return oneLine(text);
}

export function describeError(error: unknown): string {
  // Checked first: an HttpErrorResponse is not an Error, and its `message` carries the full URL.
  if (error instanceof HttpErrorResponse) {
    return describeHttpError(error);
  }
  if (error instanceof Error) {
    return oneLine(`${error.name}: ${error.message}`);
  }
  return `Unknown error (${typeof error})`;
}
