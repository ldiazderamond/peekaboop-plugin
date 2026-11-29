export function formatPublishResult(result) {
  const verb = result.outcome === "created" ? "Created" : "Replaced";
  const lines = [
    `${verb} ${result.url}`,
    `Expires: ${result.expiresAt}`,
    `Outcome: ${result.outcome}`,
  ];
  if (result.notice) lines.push(`Notice: ${result.notice}`);
  for (const note of result.notes || []) lines.push(`Note: ${note}`);
  lines.push("", JSON.stringify(result, null, 2));
  return `${lines.join("\n")}\n`;
}
