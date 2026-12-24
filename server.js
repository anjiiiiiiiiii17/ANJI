 
const express = require("express");
const cors = require("cors");
const Parser = require("rss-parser");
const { GoogleGenAI } = require("@google/genai");

const app = express();
const parser = new Parser();

app.use(cors());
app.use(express.json({ limit: "2mb" }));

const PORT = process.env.PORT || 10000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";

const ai = GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: GEMINI_API_KEY })
  : null;

const NEWS_CACHE_MS = 5 * 60 * 1000;
const STUDY_CACHE_MS = 24 * 60 * 60 * 1000;

let newsCache = {
  time: 0,
  data: []
};

const studyCache = new Map();

const FEEDS = [
  {
    category: "India",
    url: "https://news.google.com/rss/search?q=India+latest+news&hl=en-IN&gl=IN&ceid=IN:en"
  },
  {
    category: "Telangana",
    url: "https://news.google.com/rss/search?q=Telangana+government+news&hl=en-IN&gl=IN&ceid=IN:en"
  },
  {
    category: "Science & Technology",
    url: "https://news.google.com/rss/search?q=ISRO+NASA+science+technology+India&hl=en-IN&gl=IN&ceid=IN:en"
  },
  {
    category: "Sports",
    url: "https://news.google.com/rss/search?q=India+sports+latest&hl=en-IN&gl=IN&ceid=IN:en"
  },
  {
    category: "Government & Schemes",
    url: "https://news.google.com/rss/search?q=India+government+schemes+policies&hl=en-IN&gl=IN&ceid=IN:en"
  }
];

function cleanText(value = "") {
  return String(value)
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .trim();
}

async function getNews() {
  if (
    newsCache.data.length &&
    Date.now() - newsCache.time < NEWS_CACHE_MS
  ) {
    return newsCache.data;
  }

  const results = await Promise.allSettled(
    FEEDS.map(async (feed) => {
      const parsed = await parser.parseURL(feed.url);

      return (parsed.items || []).map((item) => ({
        title: cleanText(item.title || ""),
        description: cleanText(item.contentSnippet || item.content || ""),
        link: item.link || "",
        publishedAt: item.isoDate || item.pubDate || "",
        category: feed.category,
        source: parsed.title || "News"
      }));
    })
  );

  const articles = results
    .filter((result) => result.status === "fulfilled")
    .flatMap((result) => result.value)
    .filter((item) => item.title && item.link);

  const unique = [];
  const seen = new Set();

  for (const article of articles) {
    const key = article.title.toLowerCase();

    if (!seen.has(key)) {
      seen.add(key);
      unique.push(article);
    }
  }

  unique.sort((a, b) => {
    return new Date(b.publishedAt || 0) -
      new Date(a.publishedAt || 0);
  });

  newsCache = {
    time: Date.now(),
    data: unique
  };

  return unique;
}

app.get("/", (req, res) => {
  res.send("ANJI Smart Learning Platform API is running.");
});

app.get("/health", (req, res) => {
  res.json({
    service: "ANJI News API",
    status: "running",
    endpoints: ["/api/news", "/api/study", "/health"]
  });
});

app.get("/api/news", async (req, res) => {
  try {
    const news = await getNews();

    res.json({
      success: true,
      count: news.length,
      news
    });
  } catch (error) {
    console.error("News error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to load news. Please try again."
    });
  }
});

app.post("/api/study", async (req, res) => {
  try {
    if (!ai) {
      return res.status(500).json({
        success: false,
        message: "Gemini API key is not configured on the server."
      });
    }

    const { title, description, category, publishedAt } = req.body || {};

    if (!title || typeof title !== "string") {
      return res.status(400).json({
        success: false,
        message: "News title is required."
      });
    }

    const safeTitle = title.slice(0, 500);
    const safeDescription =
      typeof description === "string"
        ? description.slice(0, 5000)
        : "";

    const safeCategory =
      typeof category === "string" ? category.slice(0, 100) : "General";

    const safeDate =
      typeof publishedAt === "string" ? publishedAt.slice(0, 100) : "";

    const cacheKey = [
      "news-study-quiz-v3",
      safeTitle,
      safeDescription,
      safeCategory
    ].join("|");

    const cached = studyCache.get(cacheKey);

    if (cached && Date.now() - cached.time < STUDY_CACHE_MS) {
      return res.json({
        success: true,
        study: cached.data,
        cached: true
      });
    }

    const prompt = `
You are ANJI, an expert Indian competitive-exam teacher.

Prepare a detailed, accurate and exam-oriented study lesson
using the following news.

NEWS TITLE: ${safeTitle}
NEWS DESCRIPTION: ${safeDescription}
CATEGORY: ${safeCategory}
PUBLISHED DATE: ${safeDate}

IMPORTANT LANGUAGE RULE:
- Write explanations in simple English.
- Write the Telugu explanation ONLY in Telugu script.
- NEVER write Telugu using English letters.
- Do not invent facts, dates, statistics or names.
- If a fact cannot be verified from the supplied news or reliable
  knowledge, clearly mark it as "Needs verification".
- Separate verified previous-year questions from practice questions.
- Never falsely claim that an AI-generated question appeared in
  a previous exam.

Follow this exact structure:

# 1. NEWS OVERVIEW
Explain what happened in simple English.
Include the main event, who, what, where and why.

# 2. TELUGU EXPLANATION
Explain the same news in easy Telugu script.
Do not use Roman Telugu.

# 3. IMPORTANT EXAM POINTS
Give 10 to 15 meaningful exam-oriented points.
Include relevant dates, years, locations, organisations,
ministries, objectives, people and important facts.
Avoid repeating the same information.
Do not invent information.

# 4. EXAM SPECIAL FACTS
Give useful static GK connected to this news:
- Full forms
- Headquarters
- Establishment years
- Related ministries
- Important locations
- Related organisations
Only include facts relevant to this topic.

# 5. WHY THIS NEWS MATTERS
Explain its importance for India, Telangana or the world.
Explain its possible impact and competitive-exam relevance.

# 6. PREVIOUS EXAM CONNECTION
Mention relevant concepts that may connect to previous exams.
Only give an actual previous-year question if its exam and year
can be reliably identified.
Otherwise write: "No verified PYQ supplied."
Do not fabricate PYQs.

# 7. FIVE INTERACTIVE QUIZ QUESTIONS
Create EXACTLY 5 MCQs based on this news and its exam facts.
Each question must have:
- One clear question
- Four options labelled A, B, C and D
- Exactly one correct answer
- Correct answer
- A simple explanation

Questions should test different facts, not repeat one another.
Do not put the answer inside the question or options.

# 8. QUICK REVISION
Give 5 to 8 short revision points.

# 9. IMPORTANT KEYWORDS
List important terms with simple meanings.

Make the lesson detailed, accurate, useful for Indian
government and competitive examinations.
`;

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        temperature: 0.3,
        maxOutputTokens: 5000
      }
    });

    const study = response.text;

    if (!study || !study.trim()) {
      throw new Error("Gemini returned an empty study response.");
    }

    studyCache.set(cacheKey, {
      time: Date.now(),
      data: study
    });

    res.json({
      success: true,
      study,
      cached: false
    });

  } catch (error) {
    console.error("Study generation error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to generate study material. Please try again."
    });
  }
});

app.listen(PORT, () => {
  console.log(`ANJI API running on port ${PORT}`);
});
