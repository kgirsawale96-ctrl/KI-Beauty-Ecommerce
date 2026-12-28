function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getBaseUrl(req) {
  if (process.env.SITE_URL) {
    return process.env.SITE_URL.replace(/\/+$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000')
    .split(',')[0]
    .trim();
  return `${proto}://${host}`;
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);
}

function buildMetaTags({
  title,
  description,
  keywords,
  canonicalUrl,
  imageUrl,
  ogType = 'website',
  robots = 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
  jsonLd = null,
}) {
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description);
  const safeKeywords = escapeHtml(keywords);
  const safeCanon = escapeHtml(canonicalUrl);
  const safeImg = escapeHtml(imageUrl);
  const googleVerify = process.env.GOOGLE_SITE_VERIFICATION;
  const bingVerify = process.env.BING_SITE_VERIFICATION;

  const lines = [
    `<title>${safeTitle}</title>`,
    `<meta name="description" content="${safeDesc}">`,
    keywords ? `<meta name="keywords" content="${safeKeywords}">` : '',
    `<meta name="robots" content="${escapeHtml(robots)}">`,
    `<meta name="author" content="KI Beauty &amp; Personal Care">`,
    `<link rel="canonical" href="${safeCanon}">`,
    googleVerify
      ? `<meta name="google-site-verification" content="${escapeHtml(googleVerify)}">`
      : '<!-- Add GOOGLE_SITE_VERIFICATION env var in Render to verify Google Search Console -->',
    bingVerify
      ? `<meta name="msvalidate.01" content="${escapeHtml(bingVerify)}">`
      : '<!-- Add BING_SITE_VERIFICATION env var in Render to verify Bing Webmaster Tools -->',
    `<meta property="og:site_name" content="KI Beauty &amp; Personal Care">`,
    `<meta property="og:type" content="${escapeHtml(ogType)}">`,
    `<meta property="og:title" content="${safeTitle}">`,
    `<meta property="og:description" content="${safeDesc}">`,
    `<meta property="og:url" content="${safeCanon}">`,
    safeImg ? `<meta property="og:image" content="${safeImg}">` : '',
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${safeTitle}">`,
    `<meta name="twitter:description" content="${safeDesc}">`,
    safeImg ? `<meta name="twitter:image" content="${safeImg}">` : '',
  ];

  if (jsonLd) {
    const blocks = Array.isArray(jsonLd) ? jsonLd : [jsonLd];
    for (const block of blocks) {
      lines.push(
        `<script type="application/ld+json">${JSON.stringify(block).replace(/</g, '\\u003c')}</script>`
      );
    }
  }

  return lines.filter(Boolean).join('\n  ');
}

function injectSeo(htmlTemplate, metaHtml, extraReplacements = {}) {
  let out = htmlTemplate.replace('<!--SEO_META-->', metaHtml);
  for (const [token, value] of Object.entries(extraReplacements)) {
    out = out.replace(token, value);
  }
  return out;
}

module.exports = {
  escapeHtml,
  getBaseUrl,
  slugify,
  buildMetaTags,
  injectSeo,
};
