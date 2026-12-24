 
const express = require("express");
const cors = require("cors");
const Parser = require("rss-parser");
const { GoogleGenAI } = require("@google/genai");

const app = express();
const parser = new Parser();

app.use(cors());
app.use(express.json({ limit: "12mb" }));

const PORT = process.env.PORT || 10000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";

const ai = GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: GEMINI_API_KEY })
  : null;

const NEWS_CACHE_MS = 5 * 60 * 1000;
const STUDY_CACHE_MS = 24 * 60 * 60 * 1000;
const studyCache = new Map();

let newsCache = { time: 0, data: [] };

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

function requireAI(res) {
  if (!ai) {
    res.status(503).json({
      success: false,
      message: "Gemini API key is not configured on the server."
    });
    return false;
  }
  return true;
}

async function generateText(prompt, maxOutputTokens = 5000) {
  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    config: {
      temperature: 0.3,
      maxOutputTokens
    }
  });

  const text = response.text;
  if (!text || !text.trim()) {
    throw new Error("AI returned an empty response.");
  }
  return text;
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
        description: cleanText(
          item.contentSnippet || item.content || ""
        ),
        summary: cleanText(
          item.contentSnippet || item.content || ""
        ),
        link: item.link || "",
        publishedAt: item.isoDate || item.pubDate || "",
        category: feed.category,
        source: parsed.title || "News"
      }));
    })
  );

  const articles = results
    .filter((r) => r.status === "fulfilled")
    .flatMap((r) => r.value)
    .filter((item) => item.title && item.link);

  const unique = [];
  const seen = new Set();

  for (const item of articles) {
    const key = item.title.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }

  unique.sort((a, b) =>
    new Date(b.publishedAt || 0) -
    new Date(a.publishedAt || 0)
  );

  newsCache = { time: Date.now(), data: unique };
  return unique;
}

app.get("/", (req, res) => {
  res.send("ANJI Smart Learning Platform API is running.");
});

app.get("/health", (req, res) => {
  res.json({
    service: "ANJI News API",
    status: "running",
    endpoints: [
      "/api/news",
      "/api/study",
      "/api/teacher",
      "/api/mock-test",
      "/api/solve-image",
      "/health"
    ]
  });
});

app.get("/api/news", async (req, res) => {
  try {
    const news = await getNews();
    res.json({
      success: true,
      count: news.length,
      updatedAt: new Date().toISOString(),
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

/* CURRENT AFFAIRS STUDY */
app.post("/api/study", async (req, res) => {
  try {
    if (!requireAI(res)) return;

    const body = req.body || {};
    const title = typeof body.title === "string"
      ? body.title.slice(0, 500) : "";

    const description = typeof body.description === "string"
      ? body.description.slice(0, 5000)
      : typeof body.summary === "string"
        ? body.summary.slice(0, 5000) : "";

    const category = typeof body.category === "string"
      ? body.category.slice(0, 100) : "General";

    const publishedAt = typeof body.publishedAt === "string"
      ? body.publishedAt.slice(0, 100) : "";

    if (!title) {
      return res.status(400).json({
        success: false,
        message: "News title is required."
      });
    }

    const cacheKey = [
      "anji-study-v4",
      title,
      description,
      category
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
You are ANJI, an expert Indian competitive exam teacher.

NEWS: ${title}
DETAILS: ${description}
CATEGORY: ${category}
DATE: ${publishedAt}

Use simple English and Telugu script.
Never write Telugu using English letters.
Do not invent facts, dates, statistics, PYQs or names.
Mark uncertain facts "Needs verification".
Clearly separate verified previous-year questions from practice questions.

Create these sections with the exact headings:

1. NEWS OVERVIEW
Explain what happened, who was involved, where, when and why.

2. TELUGU EXPLANATION
Explain in easy Telugu script only.

3. IMPORTANT EXAM POINTS
Give 10 to 15 useful, non-repeated facts.
Include relevant dates, locations, organisations, ministries,
objectives, people, figures and key details.

4. EXAM SPECIAL FACTS
Relevant full forms, headquarters, establishment years,
ministries, important places and related static GK.
Only include relevant and reliable facts.

5. WHY THIS NEWS MATTERS
Explain national, state or international importance
and competitive-exam relevance.

6. PREVIOUS EXAM CONNECTION
Give a real previous-year question only if the exam and year
are reliably known. Otherwise say:
"No verified PYQ supplied. Use the practice questions below."
Never invent a PYQ.

7. FIVE INTERACTIVE QUIZ QUESTIONS

Create exactly five MCQs. Use this exact format:

Q1: Question text?
A) Option one
B) Option two
C) Option three
D) Option four
Answer: B
Explanation: Explain why this is correct.

Repeat the same format for Q2, Q3, Q4 and Q5.
Exactly four options and one correct answer per question.
Do not put the answer in the question or options.

8. QUICK REVISION
Give 5 to 8 short revision facts.

9. IMPORTANT KEYWORDS
Give key terms and their simple meanings.

Be detailed, exam-focused and accurate.
`;

    const study = await generateText(prompt, 5000);

    studyCache.set(cacheKey, {
      time: Date.now(),
      data: study
    });

    res.json({ success: true, study, cached: false });

  } catch (error) {
    console.error("Study error:", error);
    res.status(500).json({
      success: false,
      message: "Unable to generate study material. Please try again."
    });
  }
});

/* AI PERSONAL TEACHER */
app.post("/api/teacher", async (req, res) => {
  try {
    if (!requireAI(res)) return;

    const question = String(req.body?.question || "").slice(0, 5000);
    const subject = String(req.body?.subject || "General").slice(0, 100);

    if (!question.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please enter your question."
      });
    }

    const prompt = `
You are ANJI Personal Teacher for Indian students.

Subject: ${subject}
Student question: ${question}

Teach from basic to advanced in simple English.
Add a Telugu explanation using Telugu script only.
Use examples, steps and a short recap.
If it is a maths/science problem, show the working clearly.
Never use Roman Telugu.
Do not invent facts.
End with three short practice questions and their answers.
`;

    const answer = await generateText(prompt, 3500);
    res.json({ success: true, answer });

  } catch (error) {
    console.error("Teacher error:", error);
    res.status(500).json({
      success: false,
      message: "Teacher is temporarily unavailable."
    });
  }
});

/* MOCK TEST GENERATOR */
app.post("/api/mock-test", async (req, res) => {
  try {
    if (!requireAI(res)) return;

    const subject = String(req.body?.subject || "General Knowledge")
      .slice(0, 100);

    const count = Math.max(
      5,
      Math.min(100, Number(req.body?.count) || 20)
    );

    const prompt = `
Create ${count} original practice MCQs for an Indian competitive exam.
Subject: ${subject}

Return ONLY valid JSON in this structure:
{
  "questions": [
    {
      "question": "Question text",
      "options": ["A option", "B option", "C option", "D option"],
      "answer": 0,
      "explanation": "Short explanation"
    }
  ]
}

The answer is a zero-based option index: 0, 1, 2 or 3.
Exactly four options per question.
Do not claim these are previous-year questions.
Do not repeat questions.
Use accurate facts. If uncertain, choose another question.
`;

    const raw = await generateText(prompt, 8000);
    const cleaned = raw.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(cleaned);

    if (!Array.isArray(parsed.questions) ||
        parsed.questions.length < 5) {
      throw new Error("Invalid mock test returned by AI.");
    }

    const questions = parsed.questions
      .slice(0, count)
      .filter(q =>
        typeof q.question === "string" &&
        Array.isArray(q.options) &&
        q.options.length === 4 &&
        Number.isInteger(q.answer) &&
        q.answer >= 0 &&
        q.answer <= 3
      );

    res.json({ success: true, subject, questions });

  } catch (error) {
    console.error("Mock test error:", error);
    res.status(500).json({
      success: false,
      message: "Could not create the mock test. Please try again."
    });
  }
});

/* PHOTO QUESTION SOLVER */
app.post("/api/solve-image", async (req, res) => {
  try {
    if (!requireAI(res)) return;

    const question = String(req.body?.question || "").slice(0, 2000);
    const imageData = String(req.body?.image || "");

    const match = imageData.match(
      /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/
    );

    if (!match) {
      return res.status(400).json({
        success: false,
        message: "Please upload a PNG, JPG or WEBP image."
      });
    }

    const mimeType = match[1];
    const base64Data = match[2];

    if (base64Data.length > 8 * 1024 * 1024) {
      return res.status(413).json({
        success: false,
        message: "Image is too large. Please choose a smaller image."
      });
    }

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: [
        {
          inlineData: {
            mimeType,
            data: base64Data
          }
        },
        {
          text: `
You are ANJI AI Teacher.
Read the educational question in this image.
${question ? "Student's extra instruction: " + question : ""}
Explain the answer step by step in simple English.
Then give a Telugu explanation in Telugu script only.
If the image is unclear, say so instead of guessing.
Never use Roman Telugu.
`
        }
      ],
      config: {
        temperature: 0.2,
        maxOutputTokens: 3500
      }
    });

    res.json({
      success: true,
      answer: response.text || "No answer was generated."
    });

  } catch (error) {
    console.error("Image solve error:", error);
    res.status(500).json({
      success: false,
      message: "Could not read this image. Please try another image."
    });
  }
});

app.listen(PORT, () => {
  console.log("ANJI API running on port " + PORT);
});
