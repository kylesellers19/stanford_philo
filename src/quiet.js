// node:sqlite prints an ExperimentalWarning on load; keep stderr clean for CLI and MCP use.
const orig = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  const text = typeof warning === "string" ? warning : warning?.message || "";
  const type = typeof rest[0] === "string" ? rest[0] : rest[0]?.type;
  if (type === "ExperimentalWarning" && /SQLite/i.test(text)) return;
  return orig.call(process, warning, ...rest);
};
