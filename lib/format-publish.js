export function panelUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  const dot = url.hostname.indexOf(".");
  if (dot <= 0) return undefined;
  const label = url.hostname.slice(0, dot);
  if (label.includes("--") || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) return undefined;
  url.hostname = `${label}--panel${url.hostname.slice(dot)}`;
  return url.origin;
}

export function formatKeepResult(result) {
  const panel = panelUrl(result.url);
  const lines = [
    `Kept up ${result.url}`,
    ...(panel ? [`Panel: ${panel}`] : []),
    `Open until: ${result.expiresAt}`,
    ...(result.endsAt ? [`Ends for good: ${result.endsAt}`] : []),
  ];
  for (const note of result.notes || []) lines.push(`Note: ${note}`);
  lines.push("", JSON.stringify(result, null, 2));
  return `${lines.join("\n")}\n`;
}

export function formatPublishResult(result) {
  const verb = result.outcome === "created" ? "Created" : "Replaced";
  const panel = panelUrl(result.url);
  const lines = [
    `${verb} ${result.url}`,
    ...(panel ? [`Panel: ${panel}`] : []),
    `Open until: ${result.expiresAt}`,
    ...(result.endsAt ? [`Ends for good: ${result.endsAt}`] : []),
    `Outcome: ${result.outcome}`,
  ];
  if (result.notice) lines.push(`Notice: ${result.notice}`);
  for (const note of result.notes || []) lines.push(`Note: ${note}`);
  lines.push("", JSON.stringify(result, null, 2));
  return `${lines.join("\n")}\n`;
}
