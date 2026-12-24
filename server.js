 
const express = require("express");
const cors = require("cors");
const Parser = require("rss-parser");
const { GoogleGenAI } = require("@google/genai");

const app = express();
const parser = new Parser({ timeout: 10000 });
const PORT = process.env.PORT || 10000;

app.use(cors());
app.use(express.json({ limit: "1mb" }));

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null;

const feeds = [
  { category: "India", url: "https://news.google.com/rss/search?q=India+when:2d&hl=en-IN&gl=IN&ceid=IN:en" },
  { category: "Telangana", url: "https://news.google.com/rss/search?q=Telangana+when:3d&hl=en-IN&gl=IN&ceid=IN:en" },
  { category: "Science & Technology", url: "https://news.google.com/rss/search?q=ISRO+OR+NASA+OR+science+technology+India+when:7d&hl=en-IN&gl=IN&ceid=IN:en" },
  { category: "Sports", url: "https://news.google.com/rss/search?q=India+sports+when:2d&hl=en-IN&gl=IN&ceid=IN:en" },
  { category: "Government & Schemes", url: "https://news.google.com/rss/search?q=India+government+scheme+OR+policy+when:7d&hl=en-IN&gl=IN&ceid=IN:en" }
];

let newsCache = null;
let newsUpdatedAt = 0;
let newsRefreshPromise = null;

const NEWS_CACHE_MS = 5 * 60 * 1000;
const STUDY_CACHE_MS = 24 * 60 * 60 * 1000;
const AI_TIMEOUT_MS = 12000;

const studyCache = new Map();
const studyInProgress = new Map();

app.get("/", (_req, res) => {
  res.json({
    service: "ANJI News API",
    status: "running",
    endpoints: ["/api/news", "/api/study", "/health"]
  });
});

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    newsCached: Boolean(newsCache),
    geminiConfigured: Boolean(ai)
  });
});

async function refreshNews() {
  if (newsRefreshPromise) return newsRefreshPromise;

  newsRefreshPromise = (async () => {
    const results = await Promise.allSettled(
      feeds.map(async (feed) => {
        const data = await parser.parseURL(feed.url);

        return (data.items || []).slice(0, 12).map((item) => ({
          title: item.title || "Untitled news",
          link: item.link || "",
          publishedAt: item.isoDate || item.pubDate || "",
          category: feed.category,
          source: item.creator || data.title || "News source",
          summary: (item.contentSnippet || item.content || "")
            .replace(/<[^>]*>/g, "")
            .slice(0, 500)
        }));
      })
    );

    const items = results
      .filter((result) => result.status === "fulfilled")
      .flatMap((result) => result.value);

    const seen = new Set();
    const unique = items.filter((item) => {
      const key = item.link || item.title;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    unique.sort(
      (a, b) =>
        new Date(b.publishedAt || 0) -
        new Date(a.publishedAt || 0)
    );

    if (unique.length) {
      newsCache = {
        updatedAt: new Date().toISOString(),
        count: unique.length,
        news: unique.slice(0, 40)
      };
      newsUpdatedAt = Date.now();
    }

    return newsCache;
  })();

  try {
    return await newsRefreshPromise;
  } finally {
    newsRefreshPromise = null;
  }
}

app.get("/api/news", async (_req, res) => {
  try {
    if (newsCache && Date.now() - newsUpdatedAt < NEWS_CACHE_MS) {
      res.set("Cache-Control", "public, max-age=60");
      return res.json(newsCache);
    }

    const result = await refreshNews();

    if (result) {
      res.set("Cache-Control", "public, max-age=60");
      return res.json(result);
    }

    return res.status(502).json({
      error: "News sources are temporarily unavailable."
    });
  } catch (error) {
    console.error("News fetch failed:", error.message);

    if (newsCache) return res.json(newsCache);

    return res.status(502).json({
      error: "News sources are temporarily unavailable."
    });
  }
});

function withTimeout(promise, ms) {
  let timer;

  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("AI_TIMEOUT")),
      ms
    );
  });

  return Promise.race([promise, timeout])
    .finally(() => clearTimeout(timer));
}

app.post("/api/study", async (req, res) => {
  if (!ai) {
    return res.status(503).json({
      success: false,
      error: "Gemini API key is not configured on the server."
    });
  }

  const { title, summary, source, publishedAt } = req.body || {};

  if (
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 500 ||
    (summary && (typeof summary !== "string" || summary.length > 2500)) ||
    (source && (typeof source !== "string" || source.length > 200)) ||
    (publishedAt && typeof publishedAt !== "string")
  ) {
    return res.status(400).json({
      success: false,
      error: "Please provide valid news details."
    });
  }

  const cleanTitle = title.trim();
  const cleanSummary =
    typeof summary === "string"
      ? summary.trim().slice(0, 2500)
      : "";
  const cleanSource =
    typeof source === "string" ? source.trim() : "";
  const cleanDate =
    typeof publishedAt === "string"
      ? publishedAt.trim().slice(0, 100)
      : "";

  // New cache version avoids reusing older study formats.
  const key =
    `bilingual-v2|${cleanTitle}|${cleanSummary}`.toLowerCase();

  const cached = studyCache.get(key);

  if (cached && Date.now() - cached.time < STUDY_CACHE_MS) {
    return res.json({
      success: true,
      title: cleanTitle,
      study: cached.study,
      cached: true
    });
  }

  try {
    let generation = studyInProgress.get(key);

    if (!generation) {
      const prompt = `
You are ANJI, an accurate and helpful current-affairs teacher for Indian government and competitive-exam students.

Use ONLY the supplied news headline, summary, source and date. Do not invent facts, figures, dates, people, locations, quotes or outcomes. If details are missing, clearly say "Not specified in the supplied news". Distinguish confirmed facts from claims or proposals.

Write in simple, student-friendly language.

Return these sections in this exact order:

1. ENGLISH EXPLANATION
Explain what happened in clear, simple English. Give enough context for a beginner.

2. TELUGU EXPLANATION
Explain the same news naturally in Telugu script (తెలుగు లిపి). Use simple Telugu.
IMPORTANT: Do not write Telugu using English letters.
Do not include Telugu transliteration or a Telugu-in-English-letters section.

3. IMPORTANT EXAM POINTS
Give 5 to 7 concise numbered points useful for competitive exams. Use only supported facts.

4. WHY THIS NEWS MATTERS
Explain its significance where supported by the supplied information. Label reasonable implications clearly.

5. FIVE PRACTICE MCQs
Create exactly 5 objective questions based only on the supplied news.
Each question must have exactly four options labelled A, B, C and D.
Only one option must be correct.

After each question include:
Answer: [correct option and answer]
Explanation: [short reason]

Do not invent facts to create questions. If information is insufficient, ask careful comprehension questions based on the headline and summary.

6. QUICK REVISION
Give a short 2 to 3 line recap in simple English.

7. IMPORTANT KEYWORDS
List up to 5 important terms with short, accurate meanings.

Formatting rules:
- Use the exact section headings above.
- Keep English and Telugu explanations separate.
- Telugu explanation must be in Telugu script only.
- Never include Romanized Telugu.
- Keep content exam-oriented, clear and concise.
- Never guess missing details.

NEWS HEADLINE: ${cleanTitle}
NEWS SUMMARY: ${cleanSummary || "Not provided"}
SOURCE: ${cleanSource || "Not provided"}
DATE: ${cleanDate || "Not provided"}
`;

      generation = ai.models.generateContent({
        model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
        contents: prompt,
        config: {
          temperature: 0.2,
          maxOutputTokens: 3000
        }
      })
      .then((result) => {
        const study =
          result.text ||
          "No study notes were generated. Please try again.";

        studyCache.set(key, {
          study,
          time: Date.now()
        });

        if (studyCache.size > 300) {
          studyCache.delete(studyCache.keys().next().value);
        }

        return study;
      })
      .finally(() => {
        studyInProgress.delete(key);
      });

      studyInProgress.set(key, generation);
    }

    const study = await withTimeout(
      generation,
      AI_TIMEOUT_MS
    );

    return res.json({
      success: true,
      title: cleanTitle,
      study,
      cached: false
    });

  } catch (error) {
    if (error.message === "AI_TIMEOUT") {
      return res.status(504).json({
        success: false,
        error: "ANJI AI is taking longer than 12 seconds. Please try again."
      });
    }

    console.error("Gemini study error:", error.message);

    return res.status(502).json({
      success: false,
      error: "Unable to generate study notes right now. Please try again."
    });
  }
});

// Warm the news cache after startup.
refreshNews().catch((error) =>
  console.error("Initial news refresh failed:", error.message)
);

setInterval(() => {
  refreshNews().catch((error) =>
    console.error("Scheduled news refresh failed:", error.message)
  );
}, NEWS_CACHE_MS);

app.listen(PORT, () => {
  console.log(`ANJI News API listening on ${PORT}`);
});
