// Keeps the podcast page's "Latest Episodes" Spotify embeds current, without the
// Spotify Web API. Run: node scripts/update-latest-episodes.mjs [--dry-run]
//
// Spotify's public show player page names the show's newest episode. If that
// episode isn't on the page yet, it goes to the top and the oldest drops off.
// Apple's free podcast lookup is used as a cross-check that the page then shows
// the true newest three (it catches a run that missed an episode).
//
// Exit codes: 0 = up to date or updated, 2 = needs a person to look, 1 = error.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const SPOTIFY_SHOW_ID = '16K0dkbk35q0mTslKJJ7z0';
const APPLE_PODCAST_ID = '1823942833';
const COUNT = 3;
const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'podcast.html');
const dryRun = process.argv.includes('--dry-run');

const escapeAttr = (s) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescapeAttr = (s) =>
  s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// Compare episodes by the part of the title before " | " or " — ", letters/digits only.
const key = (title) =>
  title.replace(/^Spotify:\s*/, '').split(/\s[|—]\s/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');

async function newestOnSpotify() {
  const res = await fetch(`https://open.spotify.com/embed/show/${SPOTIFY_SHOW_ID}`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`Spotify player page returned ${res.status}`);
  const html = await res.text();
  const json = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!json) throw new Error('Spotify player page changed: no __NEXT_DATA__ found');
  const ep = JSON.parse(json[1])?.props?.pageProps?.state?.data?.entity;
  if (ep?.type !== 'episode' || !/^[A-Za-z0-9]{22}$/.test(ep.id || '')) {
    throw new Error('Spotify player page changed: newest episode not found');
  }
  return { id: ep.id, name: ep.name };
}

async function newestOnApple() {
  const res = await fetch(
    `https://itunes.apple.com/lookup?id=${APPLE_PODCAST_ID}&entity=podcastEpisode&limit=${COUNT}`
  );
  if (!res.ok) throw new Error(`Apple lookup returned ${res.status}`);
  const data = await res.json();
  return data.results.filter((r) => r.wrapperType === 'podcastEpisode').map((r) => r.trackName);
}

const html = fs.readFileSync(PAGE, 'utf8');
const listMatch = html.match(/(<div class="episodes__list">)([\s\S]*?)(\n\s*<\/div>)/);
if (!listMatch) throw new Error('Could not find .episodes__list in podcast.html');

const frames = [...listMatch[2].matchAll(/<iframe title="([^"]*)" src="https:\/\/open\.spotify\.com\/embed\/episode\/([A-Za-z0-9]{22})[^"]*"[^>]*><\/iframe>/g)]
  .map((m) => ({ id: m[2], name: unescapeAttr(m[1]).replace(/^Spotify:\s*/, '') }));
if (!frames.length) throw new Error('No Spotify episode embeds found in podcast.html');

let exitCode = 0;
let episodes = frames;
const newest = await newestOnSpotify();

if (frames.some((f) => f.id === newest.id)) {
  console.log(`UP TO DATE: newest episode is already on the page (${newest.name})`);
} else {
  episodes = [newest, ...frames].slice(0, COUNT);
  if (!dryRun) {
    const indent = listMatch[2].match(/\n(\s*)<iframe/)?.[1] ?? '        ';
    const body = episodes
      .map((ep) =>
        `\n${indent}<iframe title="Spotify: ${escapeAttr(ep.name)}" src="https://open.spotify.com/embed/episode/${ep.id}?utm_source=generator" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" decoding="async"></iframe>`
      )
      .join('');
    fs.writeFileSync(PAGE, html.replace(listMatch[0], listMatch[1] + body + listMatch[3]));
  }
  console.log(`${dryRun ? 'WOULD ADD' : 'UPDATED'}: added "${newest.name}" at the top`);
}

// Cross-check against Apple: the page should show the newest three, in order.
// Apple's lookup can lag Spotify by a day or two, so the page may start with
// up to MAX_APPLE_LAG episodes Apple doesn't list yet; after those, the two
// lists must line up. Apple's newest missing from the page means a gap.
const MAX_APPLE_LAG = 2;
const apple = await newestOnApple();
const offset = episodes.findIndex((e) => key(e.name) === key(apple[0] ?? ''));
const mismatch =
  offset < 0 ||
  offset > MAX_APPLE_LAG ||
  episodes.slice(offset).some((e, i) => apple[i] !== undefined && key(e.name) !== key(apple[i]));
if (!mismatch && offset > 0) {
  console.log(`NOTE: Apple Podcasts doesn't list the newest ${offset} episode(s) yet; the rest match.`);
}
if (mismatch) {
  exitCode = 2;
  console.log('NEEDS ATTENTION: page does not match Apple Podcasts\' newest episodes.');
  console.log('  Apple newest:', apple.join(' / '));
  console.log('  Page:        ', episodes.map((e) => e.name).join(' / '));
} else {
  console.log('CHECK OK: matches Apple Podcasts\' newest three.');
}
episodes.forEach((e, i) => console.log(`  ${i + 1}. ${e.name}  (${e.id})`));
process.exit(exitCode);
