 
const express = require("express");
const cors = require("cors");
const Parser = require("rss-parser");
const { GoogleGenAI } = require("@google/genai");

const app = express();

const parser = new Parser({
  timeout: 15000,
  headers: {
    "User-Agent": "ANJI-Learning-Platform/1.0"
  }
});

app.use(cors());
app.use(express.json({ limit: "8mb" }));

const PORT = process.env.PORT || 10000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";

const ai = GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: GEMINI_API_KEY })
  : null;

// ========================================
// GLOBAL CURRENT AFFAIRS NEWS FEEDS
// ========================================

const feeds = [
  {
    category: "India",
    url: "https://news.google.com/rss/search?q=India+national+news&hl=en-IN&gl=IN&ceid=IN:en"
  },
  {
    category: "Telangana",
    url: "https://news.google.com/rss/search?q=Telangana+government+news&hl=en-IN&gl=IN&ceid=IN:en"
  },
  {
    category: "World",
    url: "https://news.google.com/rss/search?q=world+international+news&hl=en&gl=US&ceid=US:en"
  },
  {
    category: "International Politics",
    url: "https://news.google.com/rss/search?q=international+politics+diplomacy+UN&hl=en&gl=US&ceid=US:en"
  },
  {
    category: "World Economy",
    url: "https://news.google.com/rss/search?q=global+economy+markets+trade+news&hl=en&gl=US&ceid=US:en"
  },
  {
    category: "Science & Technology",
    url: "https://news.google.com/rss/search?q=ISRO+NASA+global+science+technology+news&hl=en&gl=US&ceid=US:en"
  },
  {
    category: "Space",
    url: "https://news.google.com/rss/search?q=NASA+ISRO+space+exploration+mission&hl=en&gl=US&ceid=US:en"
  },
  {
    category: "Sports",
    url: "https://news.google.com/rss/search?q=international+world+sports+news&hl=en&gl=US&ceid=US:en"
  },
  {
    category: "Government & Schemes",
    url: "https://news.google.com/rss/search?q=India+government+schemes+policies&hl=en-IN&gl=IN&ceid=IN:en"
  }
];

let newsCache = [];
let newsCacheTime = 0;

// ========================================
// VERIFIED PYQ QUESTION BANK
// Add only questions verified from real papers.
// ========================================

const PYQ_BANK = [];

// Example format:
//
// {
//   id: "SSC-2024-001",
//   exam: "SSC CGL",
//   examCode: "ssc-cgl",
//   year: 2024,
//   subject: "General Knowledge",
//   question: "Verified question here",
//   options: {
//     A: "Option A",
//     B: "Option B",
//     C: "Option C",
//     D: "Option D"
//   },
//   answer: "A",
//   explanation: "Explanation",
//   source: "Official question paper"
// }

// ========================================
// GEMINI AI HELPERS
// ========================================

async function askGemini(prompt) {
  if (!ai) {
    throw new Error(
      "Gemini API key is not configured in Render Environment Variables."
    );
  }

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: prompt
  });

  return response.text || "";
}

async function askGeminiWithImage(prompt, imageData) {
  if (!ai) {
    throw new Error(
      "Gemini API key is not configured in Render."
    );
  }

  if (typeof imageData !== "string") {
    throw new Error("Please upload an image.");
  }

  const match = imageData.match(
    /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/
  );

  if (!match) {
    throw new Error(
      "Please upload a JPG, PNG or WEBP image."
    );
  }

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [
      { text: prompt },
      {
        inlineData: {
          mimeType: match[1],
          data: match[2]
        }
      }
    ]
  });

  return response.text || "No solution generated.";
}

// ========================================
// JSON RESPONSE PARSER
// ========================================

function parseJsonResponse(raw) {
  if (!raw) {
    throw new Error("The AI returned an empty response.");
  }

  let cleaned = String(raw)
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");

    if (first < 0 || last <= first) {
      throw new Error(
        "AI response was not valid JSON. Please try again."
      );
    }

    return JSON.parse(
      cleaned.slice(first, last + 1)
    );
  }
}

// ========================================
// NORMALISE MCQ QUESTIONS
// ========================================

function normaliseQuestions(input, requiredCount) {
  if (!Array.isArray(input)) {
    throw new Error("AI response has no question list.");
  }

  const questions = input.map((q) => {
    const options = Array.isArray(q.options)
      ? q.options
      : ["A", "B", "C", "D"].map(
          key => q.options && q.options[key]
        );

    const answer = typeof q.answer === "number"
      ? "ABCD"[q.answer]
      : String(q.answer || "")
          .trim()
          .toUpperCase();

    if (
      !q.question ||
      options.length !== 4 ||
      options.some(
        option =>
          typeof option !== "string" ||
          !option.trim()
      ) ||
      !["A", "B", "C", "D"].includes(answer)
    ) {
      return null;
    }

    return {
      question: String(q.question).trim(),
      options: {
        A: String(options[0]).trim(),
        B: String(options[1]).trim(),
        C: String(options[2]).trim(),
        D: String(options[3]).trim()
      },
      answer,
      explanation: String(
        q.explanation || ""
      ).trim()
    };
  }).filter(Boolean);

  if (questions.length !== requiredCount) {
    throw new Error(
      `AI returned ${questions.length} valid questions; ${requiredCount} required. Please try again.`
    );
  }

  return questions;
}

// ========================================
// AI PRACTICE QUESTION GENERATOR
// ========================================

async function generatePracticeQuestions({
  topic,
  subject,
  count,
  difficulty
}) {
  const prompt = `
You are ANJI, an accurate teacher for Indian competitive exams.

Create exactly ${count} original AI-generated practice MCQs.

Topic: ${topic || "General Knowledge"}
Subject: ${subject || "General Studies"}
Difficulty: ${difficulty || "Mixed"}

Return ONLY valid JSON:

{
  "title": "ANJI Practice Test",
  "questions": [
    {
      "question": "Question text",
      "options": {
        "A": "Option A",
        "B": "Option B",
        "C": "Option C",
        "D": "Option D"
      },
      "answer": "A",
      "explanation": "Short factual explanation"
    }
  ]
}

Rules:
- Exactly ${count} different questions.
- Four options per question.
- Exactly one correct answer.
- Answer must be A, B, C or D.
- Avoid duplicate questions.
- Keep facts accurate.
- Do not invent dates or statistics.
- These are AI-generated practice questions.
- They are NOT verified previous-year questions.
`;

  const raw = await askGemini(prompt);
  const parsed = parseJsonResponse(raw);

  return {
    title: parsed.title || "ANJI Practice Test",
    questions: normaliseQuestions(
      parsed.questions,
      count
    )
  };
}

// ========================================
// NEWS FETCHING SYSTEM
// ========================================

async function getNews() {
  if (
    newsCache.length &&
    Date.now() - newsCacheTime < 5 * 60 * 1000
  ) {
    return newsCache;
  }

  const results = await Promise.all(
    feeds.map(async (feed) => {
      try {
        const parsed = await parser.parseURL(feed.url);

        return (parsed.items || [])
          .slice(0, 14)
          .map((item) => ({
            title: item.title || "Untitled news",

            description:
              item.contentSnippet ||
              item.content ||
              "",

            summary:
              item.contentSnippet ||
              item.content ||
              "",

            link: item.link || "",
            url: item.link || "",

            publishedAt:
              item.isoDate ||
              item.pubDate ||
              "",

            category: feed.category,

            source:
              parsed.title ||
              "News source"
          }));

      } catch (error) {
        console.error(
          "RSS error:",
          feed.category,
          error.message
        );

        return [];
      }
    })
  );

  const seen = new Set();

  newsCache = results
    .flat()
    .filter((item) => {
      const key = item.link || item.title;

      if (seen.has(key)) return false;

      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      const da =
        Date.parse(a.publishedAt || "") || 0;

      const db =
        Date.parse(b.publishedAt || "") || 0;

      return db - da;
    })
    .slice(0, 120);

  newsCacheTime = Date.now();

  return newsCache;
}

// ========================================
// DAILY 100 QUESTION QUIZ
// ========================================

let dailyQuizDate = "";
let dailyQuizCache = null;
let dailyQuizPromise = null;

function indiaDateKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

async function getDailyQuiz() {
  const today = indiaDateKey();

  if (
    dailyQuizDate === today &&
    dailyQuizCache
  ) {
    return dailyQuizCache;
  }

  if (dailyQuizPromise) {
    return dailyQuizPromise;
  }

  dailyQuizPromise = (async () => {
    const all = [];

    const topics = [
      "Indian Polity, Constitution and Governance",
      "Indian History, Geography and Telangana GK",
      "Science, Environment, Space and Technology",
      "Economy, Government Schemes, International Affairs and Sports"
    ];

    for (let i = 0; i < 4; i++) {
      const batch = await generatePracticeQuestions({
        topic:
          `Daily mixed competitive exam practice: ${topics[i]}`,
        subject: "General Studies and Current Affairs",
        count: 25,
        difficulty: "Mixed"
      });

      all.push(...batch.questions);
    }

    if (all.length !== 100) {
      throw new Error(
        "Could not prepare all 100 daily questions."
      );
    }

    dailyQuizDate = today;

    dailyQuizCache = {
      title: `ANJI Daily Challenge — ${today}`,
      questions: all,
      type: "AI-generated practice — not verified PYQs",
      date: today
    };

    return dailyQuizCache;
  })();

  try {
    return await dailyQuizPromise;
  } finally {
    dailyQuizPromise = null;
  }
}

// ========================================
// HOME API
// ========================================

app.get("/", (req, res) => {
  res.send(
    "ANJI Smart Learning Platform API is running."
  );
});

// ========================================
// HEALTH CHECK
// ========================================

app.get("/health", (req, res) => {
  res.json({
    service: "ANJI News API",
    status: "running",
    geminiConfigured: Boolean(GEMINI_API_KEY),
    model: MODEL,

    newsCategories: feeds.map(
      feed => feed.category
    ),

    endpoints: [
      "/api/news",
      "/api/study",
      "/api/teacher",
      "/api/solve-image",
      "/api/mock-test",
      "/api/daily-quiz",
      "/api/pyqs"
    ]
  });
});

// ========================================
// NEWS API
// ========================================

app.get("/api/news", async (req, res) => {
  try {
    const news = await getNews();

    res.json({
      success: true,
      count: news.length,
      news,
      updatedAt: new Date(
        newsCacheTime
      ).toISOString()
    });

  } catch (error) {
    console.error("News error:", error);

    res.status(500).json({
      success: false,
      error: "Unable to load news."
    });
  }
});

// ========================================
// VERIFIED PYQ API
// ========================================

app.get("/api/pyqs", (req, res) => {
  const exam = String(
    req.query.exam || "all"
  ).toLowerCase();

  const year = String(
    req.query.year || "all"
  );

  const subject = String(
    req.query.subject || "all"
  ).toLowerCase();

  const search = String(
    req.query.search || ""
  ).toLowerCase();

  const questions = PYQ_BANK.filter((q) => {
    return (
      (
        exam === "all" ||
        String(q.examCode || "").toLowerCase() === exam
      ) &&

      (
        year === "all" ||
        String(q.year) === year
      ) &&

      (
        subject === "all" ||
        String(q.subject || "").toLowerCase() === subject
      ) &&

      (
        !search ||
        `${q.question} ${q.subject} ${q.exam} ${q.explanation || ""}`
          .toLowerCase()
          .includes(search)
      )
    );
  });

  res.json({
    success: true,
    type: "verified-pyq",
    count: questions.length,
    questions,

    availableExams: [
      ...new Set(
        PYQ_BANK
          .map(q => q.examCode)
          .filter(Boolean)
      )
    ],

    availableYears: [
      ...new Set(
        PYQ_BANK.map(q => String(q.year))
      )
    ].sort().reverse(),

    message: questions.length
      ? "Verified previous-year questions."
      : "No verified PYQs are loaded yet. Use AI practice tests separately."
  });
});

// ========================================
// NEWS STUDY API
// ========================================

app.post("/api/study", async (req, res) => {
  try {
    const {
      title,
      summary,
      description,
      source,
      publishedAt,
      url
    } = req.body || {};

    if (!title || typeof title !== "string") {
      return res.status(400).json({
        success: false,
        error: "News title is required."
      });
    }

    const prompt = `
You are ANJI, an expert Indian competitive-exam teacher.

Prepare a detailed, accurate, exam-oriented lesson.

NEWS TITLE: ${title}
RSS SUMMARY: ${summary || description || ""}
SOURCE: ${source || ""}
DATE: ${publishedAt || ""}
ARTICLE URL: ${url || ""}

Use these exact sections:

1. NEWS OVERVIEW
Explain in simple English.

2. తెలుగు వివరణ
Explain naturally in Telugu script.
Do NOT use Roman Telugu.

3. IMPORTANT EXAM POINTS
Give 10-15 useful factual points.

4. EXAM SPECIAL FACTS
Include relevant full forms, headquarters,
establishment years, ministries, locations
and organisations. Do not invent facts.

5. WHY THIS NEWS MATTERS
Explain its importance for Indian exams.

6. PREVIOUS EXAM CONNECTION
Include genuine PYQs only when exam and
year are confidently identifiable.
Otherwise say:
"No verified PYQ available for this news."

7. INTERACTIVE QUIZ QUESTIONS
Create exactly 5 MCQs.
Each must have A, B, C and D options.
Give the correct answer and explanation.

8. QUICK REVISION
Give short revision notes.

9. IMPORTANT KEYWORDS
List important terms and meanings.

Keep the lesson detailed and factual.
Use SSC, UPSC, RRB and state exam standards.
Clearly distinguish facts from uncertainty.
Do not claim to have read the full article
if only an RSS summary was supplied.
`;

    const study = await askGemini(prompt);

    res.json({
      success: true,
      title,
      study
    });

  } catch (error) {
    console.error("Study error:", error);

    res.status(500).json({
      success: false,
      error: error.message || "Study generation failed."
    });
  }
});

// ========================================
// AI PERSONAL TEACHER
// ========================================

app.post("/api/teacher", async (req, res) => {
  try {
    const {
      question,
      subject,
      level
    } = req.body || {};

    if (!question || typeof question !== "string") {
      return res.status(400).json({
        success: false,
        error: "Please enter a question."
      });
    }

    const prompt = `
You are ANJI AI Personal Teacher.

Subject: ${subject || "General"}
Student level: ${level || "Beginner"}

Student question:
${question}

Teach step by step:

1. Simple English explanation.
2. Telugu explanation in Telugu script.
3. Important concepts and examples.
4. Exam-oriented points.
5. One practice question with answer.

Be patient, accurate and easy to understand.
Never invent facts.
`;

    const answer = await askGemini(prompt);

    res.json({
      success: true,
      answer
    });

  } catch (error) {
    console.error("Teacher error:", error);

    res.status(500).json({
      success: false,
      error: error.message || "Teacher request failed."
    });
  }
});

// ========================================
// IMAGE QUESTION SOLVER
// ========================================

app.post("/api/solve-image", async (req, res) => {
  try {
    const {
      image,
      question
    } = req.body || {};

    if (!image) {
      return res.status(400).json({
        success: false,
        error: "Please upload an image."
      });
    }

    const answer = await askGeminiWithImage(
      `
Solve or explain the question in this image.

Additional question:
${question || "None"}

Give:

1. What the question asks.
2. Step-by-step solution.
3. Final answer.
4. Simple Telugu explanation in Telugu script.

If the image is unclear, say so instead of guessing.
`,
      image
    );

    res.json({
      success: true,
      answer
    });

  } catch (error) {
    console.error("Image solve error:", error);

    res.status(500).json({
      success: false,
      error: error.message || "Image solving failed."
    });
  }
});

// ========================================
// AI MOCK TEST API
// Supports 1 to 100 questions
// ========================================

app.post("/api/mock-test", async (req, res) => {
  try {
    const {
      topic,
      subject,
      count,
      difficulty
    } = req.body || {};

    const requested = Number(count);

    const numberOfQuestions = Math.min(
      100,
      Math.max(
        1,
        Number.isFinite(requested)
          ? Math.floor(requested)
          : 10
      )
    );

    const test = await generatePracticeQuestions({
      topic: topic || "General Knowledge",
      subject: subject || "General Studies",
      count: numberOfQuestions,
      difficulty: difficulty || "Mixed"
    });

    res.json({
      success: true,
      title: test.title,
      questions: test.questions,
      type: "AI-generated practice questions — not verified PYQs"
    });

  } catch (error) {
    console.error("Mock test error:", error);

    res.status(500).json({
      success: false,
      error: error.message || "Mock test generation failed."
    });
  }
});

// ========================================
// DAILY 100 QUESTION QUIZ API
// ========================================

app.post("/api/daily-quiz", async (req, res) => {
  try {
    const quiz = await getDailyQuiz();

    res.json({
      success: true,
      ...quiz
    });

  } catch (error) {
    console.error("Daily quiz error:", error);

    res.status(500).json({
      success: false,
      error: error.message || "Daily quiz generation failed."
    });
  }
});

// ========================================
// START ANJI SERVER
// ========================================

app.listen(PORT, () => {
  console.log(
    `ANJI API running on port ${PORT}`
  );
});
