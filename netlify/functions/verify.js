/**
 * Netlify Function: /.netlify/functions/verify
 *
 * Server-side Gemini proxy so GEMINI_API_KEY is never exposed in client JS.
 * Accepts POST { prompt: string } and forwards to Gemini 2.5 Flash.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type':                 'application/json',
}

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash']
const MAX_PROMPT_LENGTH = 16_000

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' }
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Method Not Allowed. Use POST.' }),
    }
  }

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'GEMINI_API_KEY not configured on server' }),
    }
  }

  let body
  try {
    body = JSON.parse(event.body || '{}')
  } catch {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Invalid JSON request body' }),
    }
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Missing or empty "prompt" string' }),
    }
  }

  const cleanPrompt = prompt.slice(0, MAX_PROMPT_LENGTH)

  const groundedPayload = JSON.stringify({
    contents: [{ parts: [{ text: cleanPrompt }] }],
    tools: [{ google_search: {} }],
    generationConfig: {
      temperature:     0.1,
      topP:            0.8,
      maxOutputTokens: 1024,
    },
  })

  const fallbackPayload = JSON.stringify({
    contents: [{ parts: [{ text: cleanPrompt }] }],
    generationConfig: {
      temperature:      0.1,
      topP:             0.8,
      maxOutputTokens:  1024,
      responseMimeType: 'application/json',
    },
  })

  let lastStatus = 502
  let lastBody   = JSON.stringify({ error: 'Upstream Gemini request failed' })

  for (const model of GEMINI_MODELS) {
    const endpoint = `${GEMINI_BASE}/${model}:generateContent?key=${apiKey}`
    try {
      let res = await fetch(endpoint, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    groundedPayload,
      })

      let text = await res.text()

      // If google_search tools are rejected (400/403), retry without tools
      if (res.status === 400 || res.status === 403) {
        console.warn(`[verify] ${model} grounded request returned HTTP ${res.status} — retrying without google_search`)
        res = await fetch(endpoint, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    fallbackPayload,
        })
        text = await res.text()
      }

      if (res.status === 200) {
        return {
          statusCode: 200,
          headers:    { ...CORS_HEADERS, 'X-FactLens-Model': model },
          body:       text,
        }
      }

      lastStatus = res.status
      lastBody   = text

      if (res.status === 503 || res.status === 429) {
        console.warn(`[verify] ${model} returned HTTP ${res.status} — trying next model`)
        continue
      }

      return {
        statusCode: res.status,
        headers:    CORS_HEADERS,
        body:       text,
      }
    } catch (err) {
      lastStatus = 502
      lastBody   = JSON.stringify({ error: err instanceof Error ? err.message : 'Upstream Gemini request failed' })
      console.warn(`[verify] ${model} network error — trying next model:`, lastBody)
    }
  }

  return {
    statusCode: lastStatus,
    headers:    CORS_HEADERS,
    body:       lastBody,
  }
}
