/**
 * Computes the canonical lane name for a Strudel hap's value object.
 * Shared between the frontend timeline UI and the standalone offline renderer
 * so `--solo`, `--mute`, and `--stems` always match timeline lane names.
 */
export function laneNameForValue(value: Record<string, unknown>): string {
  const s =
    typeof value.s === 'string' && value.s.trim() ? value.s.trim() : null;
  const bank =
    typeof value.bank === 'string' && value.bank.trim()
      ? value.bank.trim()
      : null;
  if (bank && s) return `${bank}:${s}`;
  if (s) return s;
  if (value.note !== undefined || value.freq !== undefined) return 'synth';
  if (value.n !== undefined) return 'pattern';
  return 'event';
}
