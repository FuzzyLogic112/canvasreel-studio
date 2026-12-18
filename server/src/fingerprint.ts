import type * as schema from "./schema";
type NodeRow = typeof schema.nodes.$inferSelect;
type EdgeRole = typeof schema.edgeRoles[number];

export function parseSettings(s: string): Record<string, string> {
  try {
    const v = JSON.parse(s) as unknown;
    if (v && typeof v === "object") {
      const out: Record<string, string> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (typeof val === "string" || typeof val === "number") out[k] = String(val);
      }
      return out;
    }
  } catch { /* ignore */ }
  return {};
}

const FINGERPRINT_SETTING_KEYS = ["aspect", "duration", "style", "camera", "negative", "seed", "seedLocked", "bypass", "kind"];
export function inputFingerprint(
  node: Pick<NodeRow, "type" | "prompt" | "settings">,
  upstream: { role: EdgeRole; node: Pick<NodeRow, "id" | "type" | "content" | "prompt" | "settings" | "blobKey"> }[],
): string {
  const pick = (raw: string) => {
    const st = parseSettings(raw);
    return FINGERPRINT_SETTING_KEYS.map((k) => `${k}=${st[k] ?? ""}`).join("|");
  };
  const payload = [
    node.type, node.prompt.trim(), pick(node.settings),
    ...upstream
      .slice()
      .sort((a, b) => `${a.role}:${a.node.id}`.localeCompare(`${b.role}:${b.node.id}`))
      .map(({ role, node: up }) => [
        role, up.type, up.content.trim(), up.prompt.trim(), up.blobKey ?? "",
        parseSettings(up.settings).activeTakeId ?? "", pick(up.settings),
      ].join(":")),
  ].join("\n");
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fp-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
