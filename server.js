import express from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '2mb' }));
app.use(express.static(join(__dirname, 'public')));

const anthropic = new Anthropic();

app.post('/api/recommend', async (req, res) => {
  try {
    const { loved, hated, watched, seen, excluded } = req.body;

    if (!loved || loved.length === 0) {
      return res.status(400).json({ error: 'No taste data provided. Rate some films on Letterboxd first.' });
    }

    const prompt = buildPrompt(loved, hated, watched, seen, excluded);

    const message = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1024,
      messages: [{ role: 'user', content: prompt }],
    });

    const text = message.content[0].text.trim();

    let json;
    try {
      json = JSON.parse(text);
    } catch {
      const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
      if (match) {
        json = JSON.parse(match[1].trim());
      } else {
        throw new Error('Invalid response format from AI');
      }
    }

    res.json(json);
  } catch (err) {
    console.error('Recommendation error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to generate recommendation' });
  }
});

function buildPrompt(loved, hated, watched, seen, excluded) {
  const allExcluded = [...new Set([
    ...(watched || []),
    ...(seen || []),
    ...(excluded || []),
  ])];

  const excludedList = allExcluded.length > 0
    ? allExcluded.slice(0, 3000).join(', ')
    : 'None specified';

  return `You are a cinephile recommendation engine with encyclopedic knowledge of world cinema — especially independent, arthouse, international, and festival films from around the globe.

Given the user's taste profile below, recommend ONE film they haven't seen.

## Films they LOVED (rated 4-5 stars):
${loved.join(', ')}

## Films they DISLIKED (rated 1-2 stars):
${hated.length > 0 ? hated.join(', ') : 'None specified'}

## ALL films they have watched or been recommended — NEVER recommend any of these:
${excludedList}

## Rules:
1. The film MUST have been released 1990 or later
2. MUST NOT be any film from the watched/excluded list above
3. Dig deep — prioritize hidden gems, festival darlings, underseen indie/arthouse/international films
4. Avoid obvious mainstream blockbusters unless uniquely perfect for this person's taste
5. Films from any country and language are strongly encouraged
6. The recommendation should feel like a genuine discovery, not an obvious pick
7. All information must be as accurate as possible — do not fabricate ratings or credits
8. For the letterboxdSlug, use the film's URL path on Letterboxd (e.g. "parasite-2019" for letterboxd.com/film/parasite-2019/)

Respond with ONLY valid JSON (no markdown fences, no extra text):
{
  "title": "Film Title",
  "year": 2020,
  "director": "Director Name",
  "country": "Country",
  "imdbRating": "7.4/10",
  "letterboxdRating": "3.8/5",
  "rtRating": "92%",
  "synopsis": "One to two sentence synopsis.",
  "starring": "Actor 1, Actor 2, Actor 3",
  "reason": "One to two sentence explanation of why this matches their taste.",
  "letterboxdSlug": "film-slug-on-letterboxd"
}`;
}

app.listen(PORT, () => {
  console.log(`\n  wtflick.io running at http://localhost:${PORT}\n`);
  if (!process.env.ANTHROPIC_API_KEY) {
    console.log('  WARNING: ANTHROPIC_API_KEY not set.');
    console.log('  Set it with: export ANTHROPIC_API_KEY=your-key-here\n');
  }
});
