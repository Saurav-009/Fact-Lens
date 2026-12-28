/**
 * Netlify Function: /.netlify/functions/factCheck
 *
 * Server-side proxy for Google Fact Check Tools API so FACT_CHECK_API_KEY
 * is never exposed in client-side JS.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type':                 'application/json',
}

const FACT_CHECK_URL = 'https://factchecktools.googleapis.com/v1alpha1/claims:search'

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' }
  }

  if (event.httpMethod !== 'GET') {
    return {
      statusCode: 405,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Method Not Allowed. Use GET.', claims: [] }),
    }
  }

  const apiKey = process.env.FACT_CHECK_KEY || process.env.FACT_CHECK_API_KEY || process.env.VITE_FACT_CHECK_KEY
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'FACT_CHECK_API_KEY not configured on server', claims: [] }),
    }
  }

  const qs = event.queryStringParameters || {}
  const query = typeof qs.query === 'string' ? qs.query.trim().slice(0, 200) : ''
  if (!query) {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Missing query parameter', claims: [] }),
    }
  }

  const params = new URLSearchParams({
    query,
    key: apiKey,
  })
  if (qs.languageCode) params.set('languageCode', String(qs.languageCode).slice(0, 10))
  if (qs.pageSize)     params.set('pageSize', String(Math.min(50, Math.max(1, Number(qs.pageSize) || 10))))
  if (qs.maxAgeDays)   params.set('maxAgeDays', String(Math.max(1, Number(qs.maxAgeDays) || 365)))

  try {
    const res = await fetch(`${FACT_CHECK_URL}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    })

    const text = await res.text()
    if (!res.ok) {
      return {
        statusCode: res.status,
        headers: CORS_HEADERS,
        body: text,
      }
    }

    const data = JSON.parse(text)
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ claims: Array.isArray(data.claims) ? data.claims : [] }),
    }
  } catch (err) {
    return {
      statusCode: 502,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: err instanceof Error ? err.message : 'Fact Check API request failed', claims: [] }),
    }
  }
}
