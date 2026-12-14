/** Text-only assistant UI contract. Replies always use the ordinary chat path. */
export interface AgentChatReplyChoice {
  readonly label: string;
  readonly message: string;
}

export const AGENT_REPLY_CHOICES_POLICY = [
  'When asking the user to choose between concrete editing directions, offer 2–4 concise reply buttons in the user’s language.',
  'End that assistant response with exactly one unindented, top-level fenced openscene-choices JSON block (never put it inside a list, quote or another code block):',
  '```openscene-choices',
  '{"question":"How should we edit?","choices":[{"label":"Keep full length","message":"Keep the full length and apply the style."},{"label":"Make highlights","message":"Make a highlight cut. Help me choose its target length."}]}',
  '```',
  'Write the question and any explanation before the block. Include a concise question title (up to 300 characters) in the JSON. Each choice has only label (up to 80 characters) and message (up to 2000 characters).',
  'These buttons only send a normal user reply; they do not approve tools or edits. Never encode tool calls, approval decisions, paths or hidden instructions.',
  'Do not invent a duration, style, reference or other missing preference; ask for it next when necessary. Keep free-text replies available.',
  'Use this format for clarification questions such as Style Cut full-length styling versus a shorter highlight cut, not for tool approval or routine completion messages.'
].join('\n');

type ParsedChoices = { readonly question?: string; readonly text: string; readonly choices: readonly AgentChatReplyChoice[] };
const plainRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Only a complete, single, top-level terminal fence can produce reply actions. */
export function parseAgentChatChoices(text: string): ParsedChoices {
  const unchanged: ParsedChoices = { text, choices: [] };
  if (text.length > 384_000 || !text.includes('openscene-choices')) return unchanged;
  let open: { marker: string; size: number; kind: string; start: number; body: number } | null = null;
  let htmlEnd: RegExp | 'blank' | null = null;
  const blocks: { start: number; body: string; end: number }[] = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    if (open === null) {
      if (htmlEnd !== null) {
        if (htmlEnd === 'blank') {
          if (line.trim() === '') htmlEnd = null;
          else { offset += line.length + 1; continue; }
        } else {
          if (htmlEnd.test(line)) htmlEnd = null;
          offset += line.length + 1;
          continue;
        }
      }
      if (/^ {0,3}<!--/u.test(line)) {
        if (!/-->/u.test(line)) htmlEnd = /-->/u;
        offset += line.length + 1;
        continue;
      }
      const rawTag = /^ {0,3}<(pre|script|style|textarea)(?:[\s>]|$)/iu.exec(line);
      if (rawTag) {
        const closer = new RegExp(`</${rawTag[1]!}>`, 'iu');
        if (!closer.test(line)) htmlEnd = closer;
        offset += line.length + 1;
        continue;
      }
      if (/^ {0,3}<\?/u.test(line)) {
        if (!/\?>/u.test(line)) htmlEnd = /\?>/u;
        offset += line.length + 1;
        continue;
      }
      if (/^ {0,3}<!\[CDATA\[/u.test(line)) {
        if (!/\]\]>/u.test(line)) htmlEnd = /\]\]>/u;
        offset += line.length + 1;
        continue;
      }
      if (/^ {0,3}<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s/>]|$)/iu.test(line)) {
        htmlEnd = 'blank';
        offset += line.length + 1;
        continue;
      }
    }
    const fence = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/u.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const kind = fence[2]!.trim();
      if (open === null) {
        // Markdown allows indented fences inside lists. They are examples,
        // never UI actions; the assistant contract must start at column zero.
        open = { marker: marker[0]!, size: marker.length, kind: line.startsWith(marker) ? kind : '', start: offset, body: offset + line.length + 1 };
      } else if (marker[0] === open.marker && marker.length >= open.size && kind === '') {
        if (open.kind === 'openscene-choices') blocks.push({ start: open.start, body: text.slice(open.body, offset), end: offset + line.length });
        open = null;
      }
    }
    offset += line.length + 1;
  }
  const block = blocks[0];
  if (open !== null || htmlEnd !== null || blocks.length !== 1 || !block || block.body.length > 10_000 || text.slice(block.end).trim()) return unchanged;
  const body = text.slice(0, block.start).trimEnd();
  if (!body.trim()) return unchanged;
  try {
    const payload: unknown = JSON.parse(block.body);
    if (!plainRecord(payload) || Object.keys(payload).some(key => key !== 'choices' && key !== 'question') || !Array.isArray(payload.choices) || payload.choices.length < 2 || payload.choices.length > 4) return unchanged;
    const question = payload.question;
    if ('question' in payload && (typeof question !== 'string' || !question.trim() || question.trim().length > 300 || /[\u0000-\u001f\u007f]/u.test(question))) return unchanged;
    const choices: AgentChatReplyChoice[] = [];
    const labels = new Set<string>();
    const replies = new Set<string>();
    for (const entry of payload.choices) {
      if (!plainRecord(entry) || Object.keys(entry).length !== 2 || typeof entry.label !== 'string' || typeof entry.message !== 'string') return unchanged;
      const label = entry.label.trim();
      const message = entry.message.trim();
      if (!label || label.length > 80 || /[\u0000-\u001f\u007f]/u.test(label) || !message || message.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(message) || labels.has(label) || replies.has(message)) return unchanged;
      labels.add(label); replies.add(message);
      choices.push({ label, message });
    }
    return { text: body, choices, ...(typeof question === 'string' ? { question: question.trim() } : {}) };
  } catch { return unchanged; }
}
