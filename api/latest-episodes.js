// Returns the show's newest Spotify episodes as JSON, for the podcast page's
// "Latest Episodes" section. Needs SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET
// (from a Spotify developer app) set in Vercel's environment variables.
const SHOW_ID = '16K0dkbk35q0mTslKJJ7z0';
const COUNT = 3;

let cachedToken = null; // { value, expiresAt } — reused while the function stays warm

async function getToken() {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;

  const auth = Buffer.from(
    `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`
  ).toString('base64');

  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!response.ok) throw new Error(`Spotify token request failed (${response.status})`);

  const data = await response.json();
  cachedToken = {
    value: data.access_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  };
  return cachedToken.value;
}

module.exports = async function handler(req, res) {
  if (!process.env.SPOTIFY_CLIENT_ID || !process.env.SPOTIFY_CLIENT_SECRET) {
    res.status(500).json({ error: 'SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET not set' });
    return;
  }

  try {
    const token = await getToken();
    // market is required with app-only tokens, otherwise episodes come back empty.
    const response = await fetch(
      `https://api.spotify.com/v1/shows/${SHOW_ID}/episodes?market=US&limit=${COUNT}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Spotify episodes request failed (${response.status}): ${detail.slice(0, 300)}`);
    }

    const data = await response.json();
    const episodes = (data.items || [])
      .filter(Boolean)
      .map((ep) => ({ id: ep.id, name: ep.name, release_date: ep.release_date }));

    // Vercel's CDN serves this for an hour, then refreshes it in the background.
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json({ episodes });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
};
