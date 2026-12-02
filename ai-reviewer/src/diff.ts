// Prepares the PR diff for the model: drops files that cost tokens without telling the
// reviewer anything (lockfiles, generated or archived docs) and caps the size, so one big PR
// cannot turn into an expensive call.

export const MAX_DIFF_CHARS = 120_000;

// Paths whose diff is skipped. context/ holds plans and research (every change carries them),
// lockfiles are generated, and the reviewer has no use for either.
const SKIPPED_PATHS = [/^context\//, /(^|\/)package-lock\.json$/, /(^|\/)dist\//];

export interface PreparedDiff {
  text: string;
  skippedFiles: string[];
  truncated: boolean;
}

// Splits a unified git diff into per-file chunks at each "diff --git a/<path> b/<path>" line.
function splitByFile(diff: string): { path: string; chunk: string }[] {
  const chunks: { path: string; chunk: string }[] = [];
  const starts = [...diff.matchAll(/^diff --git a\/(\S+) b\/\S+$/gm)];
  starts.forEach((match, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index : diff.length;
    chunks.push({ path: match[1], chunk: diff.slice(match.index, end) });
  });
  return chunks;
}

export function prepareDiff(diff: string, maxChars = MAX_DIFF_CHARS): PreparedDiff {
  const skippedFiles: string[] = [];
  const kept: string[] = [];
  for (const { path, chunk } of splitByFile(diff)) {
    if (SKIPPED_PATHS.some((re) => re.test(path))) skippedFiles.push(path);
    else kept.push(chunk);
  }
  let text = kept.join('');
  const truncated = text.length > maxChars;
  if (truncated) {
    text = `${text.slice(0, maxChars)}\n[diff obcięty do ${maxChars} znaków]\n`;
  }
  return { text, skippedFiles, truncated };
}
