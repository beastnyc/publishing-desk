import { InputError } from './errors.js';

// Ask Margot from the Desk: the server relays to Margot (OpenClaw strategist) on the Mini's
// loopback gateway. Her text is only a suggestion: it goes into the window, labelled, and
// Bianca's Approve is still the only thing that lets a post go out.
const LIMITS = { threads: 500, bluesky: 300, instagram: 2200, tiktok: 4000 };
const NAMES = { threads: 'Threads', bluesky: 'Bluesky', instagram: 'Instagram', tiktok: 'TikTok', substack: 'Substack', github: 'GitHub' };
const TASKS = {
  draft: 'Draft one post from this idea, in Bianca\'s voice, for the channel named. Plain text only, no hashtags unless the channel needs them.',
  shorten: 'Tighten this post so it fits the channel\'s limit, keeping Bianca\'s words and meaning. Return only the new post.',
  hooks: 'Give three different opening lines for this post, one per line, no numbering. Keep Bianca\'s voice.',
};
const SYSTEM = 'You are Margot, helping Bianca in Publishing Desk. You suggest; Bianca decides. Never invent facts, quotes, numbers or links. Never copy other people\'s posts. Answer with the text only.';

export function margotFromEnv(env = process.env) {
  return {
    token: env.MARGOT_GATEWAY_TOKEN ?? '',
    url: env.MARGOT_CHAT_URL || 'http://127.0.0.1:18789/v1/chat/completions',
    agent: env.MARGOT_AGENT || 'strategist',
  };
}

export async function askMargot({ token, url = 'http://127.0.0.1:18789/v1/chat/completions', agent = 'strategist', fetchImpl = fetch }, { task, text = '', channel = null, idea = null }) {
  if (!TASKS[task]) throw new InputError(400, 'task must be draft, shorten or hooks');
  const body = task === 'draft' ? (idea?.text ?? text) : text;
  if (!String(body ?? '').trim()) throw new InputError(400, task === 'draft' ? 'Pick an idea or write a few words first' : 'Write the post first');
  if (!token) throw new InputError(503, 'Margot isn\'t connected on this server yet (MARGOT_GATEWAY_TOKEN is not set)');
  const where = channel ? `Channel: ${NAMES[channel] ?? channel}${LIMITS[channel] ? ` (limit ${LIMITS[channel]} characters)` : ''}.` : 'Channel: not picked.';
  const from = idea?.source?.label ? `\nIdea source: ${idea.source.label}.` : '';
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        model: `openclaw/${agent}`, user: 'publishing-desk',
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: `${TASKS[task]}\n${where}${from}\n\n${body}` }],
      }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch { throw new InputError(502, 'Margot didn\'t answer (the gateway on the Mini couldn\'t be reached)'); }
  if (!res.ok) throw new InputError(502, `Margot didn't answer (gateway said ${res.status})`);
  const json = await res.json().catch(() => ({}));
  const out = String(json?.choices?.[0]?.message?.content ?? '').trim();
  if (!out) throw new InputError(502, 'Margot didn\'t answer (empty reply)');
  return { text: out.slice(0, 5000), by: 'margot' };
}
