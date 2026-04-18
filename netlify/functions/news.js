/**
 * Netlify Serverless Function: /.netlify/functions/news
 *
 * Proxies NewsAPI requests server-side to bypass CORS restrictions.
 * The frontend receives 426 errors because NewsAPI blocks browser requests.
 * Running on Netlify's server has no such restriction.
 *
 * Environment variable needed in Netlify dashboard:
 *   NEWS_API_KEY = <your newsapi.org key>
 *
 * Usage:
 *   fetch('/.netlify/functions/news?q=Modi+India')
 */

const https = require('https')

/**
 * Make a simple HTTPS GET request and return the response body as a string.
 */
function httpsGet(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, (res) => {
      let body = ''
      res.on('data', chunk => { body += chunk })
      res.on('end', () => resolve({ statusCode: res.statusCode, body }))
    })
    req.on('error', reject)
    req.setTimeout(10000, () => { req.destroy(); reject(new Error('timeout')) })
  })
}

exports.handler = async (event) => {
  const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Content-Type': 'application/json',
  }

  // Handle preflight
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' }
  }

  const query = event.queryStringParameters?.q || ''
  const mode  = event.queryStringParameters?.mode || 'search' // 'search' or 'headlines'

  const NEWS_API_KEY = process.env.NEWS_API_KEY
  if (!NEWS_API_KEY) {
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ articles: [], error: 'NEWS_API_KEY not configured on server' }),
    }
  }

  try {
    let apiUrl

    if (mode === 'headlines') {
      // Top headlines for India
      const category = event.queryStringParameters?.category || 'general'
      apiUrl = `https://newsapi.org/v2/top-headlines?country=in&category=${encodeURIComponent(category)}&pageSize=15&apiKey=${NEWS_API_KEY}`
    } else {
      // Search endpoint
      if (!query.trim()) {
        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify({ articles: [] }),
        }
      }
      // Last 7 days
      const from = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)
      apiUrl = `https://newsapi.org/v2/everything?q=${encodeURIComponent(query)}&from=${from}&sortBy=publishedAt&pageSize=15&language=en&apiKey=${NEWS_API_KEY}`
    }

    const { statusCode, body } = await httpsGet(apiUrl)

    if (statusCode !== 200) {
      console.warn(`[news.js] NewsAPI returned ${statusCode}`)
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({ articles: [], error: `NewsAPI status ${statusCode}` }),
      }
    }

    const data = JSON.parse(body)

    // Normalize and sanitize articles
    const articles = (data.articles || [])
      .filter(a => a.title && a.title !== '[Removed]' && a.url)
      .map(a => ({
        title:       (a.title || '').slice(0, 300),
        description: a.description ? a.description.slice(0, 400) : null,
        url:         a.url,
        source:      { name: (a.source?.name || 'NewsAPI') },
        publishedAt: a.publishedAt || new Date().toISOString(),
        urlToImage:  a.urlToImage || null,
      }))

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ articles }),
    }
  } catch (err) {
    console.error('[news.js] Error:', err.message)
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ articles: [], error: err.message }),
    }
  }
}
