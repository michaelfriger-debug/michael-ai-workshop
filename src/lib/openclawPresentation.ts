export function splitThinking(content: string, streaming = false) {
  let answer = "";
  let reasoning = "";
  let active = false;
  let cursor = 0;
  // Code examples are literal text, not reasoning delimiters.
  const tokens = /```[\s\S]*?(?:```|$)|`[^`\n]*`|<\/?think>/gi;
  const append = (text: string) => { if (active) reasoning += text; else answer += text; };
  for (const match of content.matchAll(tokens)) {
    append(content.slice(cursor, match.index));
    const token = match[0];
    if (token.toLowerCase() === "<think>" && !active) active = true;
    else if (token.toLowerCase() === "</think>" && active) { active = false; reasoning += "\n"; }
    else append(token);
    cursor = match.index + token.length;
  }
  append(content.slice(cursor));
  if (streaming) {
    answer = answer.replace(/<(?:t(?:h(?:i(?:n(?:k)?)?)?)?)?$/i, "");
    if (active) reasoning = reasoning.replace(/<\/(?:t(?:h(?:i(?:n(?:k)?)?)?)?)?$/i, "");
  }
  return { answer: answer.trim(), reasoning: reasoning.trim(), active: streaming && active };
}

export type DiscoverableModel = {
  id: string;
  name: string;
  reasoning?: boolean | undefined;
  tools?: boolean | undefined;
  image?: boolean | undefined;
};

export function openClawOptions<T extends DiscoverableModel>(catalog: T[], serverIds: Set<string>) {
  return catalog.filter((m) => !m.image && (m.reasoning || m.tools || /codex|coder/i.test(m.id)))
    .map((m) => {
      const id = `openclaw:openrouter/${m.id}`;
      return { ...m, id, name: `OpenClaw · ${m.name}`, available: serverIds.has(id) };
    });
}

export function underlyingModelId(id: string) {
  return id.replace(/^openclaw:openrouter\//, "");
}