// Writes a hook's JSON output and exits 0 once it is flushed. Exiting straight after a write to a
// pipe drops whatever is still buffered past 64 KB, and the host then reads no decision at all.
export function finish (output          )       {
  if (output == null) process.exit(0)
  process.stdout.write(JSON.stringify(output), () => process.exit(0))
}
