import { error } from './http.ts';
import type { Env, OrgSettingsRow } from './types.ts';

/** Workers AI, AI Search and external chat-completions payloads; only the fields read below are relied on. */
type AiJson = any;

/** What one LLM call produced: a reply, an upstream error, or AI switched off for the organization. */
export interface LlmOutcome {
  disabled?: boolean;
  text?: string;
  provider?: string;
  error?: string;
}

const AI_UNCONFIGURED_MESSAGE =
  'AIバックエンドが未設定です。Cloudflare Workers にデプロイして Workers AI ([ai] binding = "AI") を有効化するか、「組織設定 > AIアシスタント設定」から外部LLM APIキーを設定してください。';

/** What the AI features read. Workers AI is bound only where Void can reach Cloudflare, so local runs and tests have none. */
type AiEnv = Pick<Env, 'WORKERS_AI_MODEL' | 'AI_SEARCH'> & { AI?: Env['AI'] };

export async function callCloudflareOrExternalLLM(
  env: AiEnv,
  org: OrgSettingsRow | null,
  systemPrompt: string,
  userPrompt: string
): Promise<LlmOutcome | null> {
  if (org && org.ai_enabled === 0) {
    return { disabled: true };
  }

  // 1. Native Cloudflare Workers AI (`[ai] binding = "AI"`) + optional AI Search (`env.AI_SEARCH`)
  if (env.AI && (!org?.ai_provider || org.ai_provider === 'builtin' || org.ai_provider === 'cloudflare')) {
    const model = env.WORKERS_AI_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    let ragSnippets = '';
    if (env.AI_SEARCH) {
      try {
        const searchRes = await env.AI_SEARCH.search({
          messages: [{ role: 'user', content: userPrompt.slice(0, 500) }],
        });
        const chunks = searchRes?.chunks || searchRes?.data || [];
        if (chunks.length > 0) {
          ragSnippets =
            '\n\n[Cloudflare AI Search 関連ナレッジ]\n' +
            chunks
              .slice(0, 3)
              .map((c: AiJson) => c.text || c.content || '')
              .join('\n---\n');
        }
      } catch (err) {
        console.error('AI Search query failed:', err);
      }
    }

    const aiRes: AiJson = await env.AI.run(
      model as keyof AiModels,
      {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt + ragSnippets },
        ],
      } as AiJson
    );
    const text = aiRes?.response || aiRes?.choices?.[0]?.message?.content;
    if (text) return { text: String(text).trim(), provider: 'cloudflare-workers-ai' };
    return { error: 'Cloudflare Workers AI から有効な応答を取得できませんでした。' };
  }

  // 2. External OpenAI / Gemini / Cloudflare AI Gateway endpoint configured in Org Settings
  if (!org?.ai_api_key) return null;

  const baseUrl = (org.ai_api_url || 'https://api.openai.com/v1/chat/completions').trim();
  const model = org.ai_model || 'gpt-4o-mini';
  const res = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${org.ai_api_key}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    return { error: `外部AI APIエラー (${res.status}): ${errText.slice(0, 200)}` };
  }

  const data: AiJson = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) return { error: '外部AI APIから空の応答が返されました。' };
  return { text: String(content).trim(), provider: org.ai_provider || 'external' };
}

export function handleLlmFailure(llm: LlmOutcome | null): Response | null {
  if (!llm) return error(AI_UNCONFIGURED_MESSAGE, 503, 'AI_NOT_CONFIGURED');
  if (llm.disabled) return error('組織設定でAI機能が無効化されています。', 403, 'AI_DISABLED');
  if (llm.error) return error(llm.error, 502, 'AI_UPSTREAM_ERROR');
  return null;
}
