 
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
// ANJI GLOBAL NEWS FEEDS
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
// ========================================

// Add only verified previous-year questions here.
// Do not add AI-generated questions as PYQs.

const PYQ_BANK = [];

// Example format for adding verified questions later:
//
// {
//   id: "SSC-2024-001",
//   exam: "SSC CGL",
//   examCode: "ssc-cgl",
//   year: 2024,
//   subject: "General Knowledge",
//   question: "Your verified question here",
//   options: {
//     A: "Option A",
//     B: "Option B",
//     C: "Option C",
//     D: "Option D"
//   },
//   answer: "A",
//   explanation: "Verified explanation",
//   source: "Official question paper"
// }

// ========================================
// GEMINI AI FUNCTIONS
// ========================================

async function askGemini(prompt) {
  if (!ai) {
    throw new Error(
      "Gemini API key is not configured in Render."
    );
  }

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: prompt
  });

  return response.text || "No answer generated.";
}

async function askGeminiWithImage(prompt, imageData) {
  if (!ai) {
    throw new Error(
      "Gemini API key is not configured in Render."
    );
  }

  const match = imageData.match(
    /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/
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

      if (seen.has(key)) {
        return false;
      }

      seen.add(key);
      return true;
    })
    .sort(
      (a, b) =>
        new Date(b.publishedAt || 0) -
        new Date(a.publishedAt || 0)
    )
    .slice(0, 120);

  newsCacheTime = Date.now();

  return newsCache;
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

    newsCategories: feeds.map(
      (feed) => feed.category
    ),

    endpoints: [
      "/api/news",
      "/api/study",
      "/api/teacher",
      "/api/solve-image",
      "/api/mock-test",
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
// IN-APP PREVIOUS YEAR QUESTIONS API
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
      (exam === "all" ||
        String(q.examCode || "").toLowerCase() === exam) &&

      (year === "all" ||
        String(q.year) === year) &&

      (subject === "all" ||
        String(q.subject || "").toLowerCase() === subject) &&

      (!search ||
        `${q.question} ${q.subject} ${q.exam} ${q.explanation || ""}`
          .toLowerCase()
          .includes(search))
    );
  });

  res.json({
    success: true,
    type: "verified-pyq",
    count: questions.length,
    questions,

    availableExams: [
      ...new Set(
        PYQ_BANK.map((q) => q.examCode)
      )
    ],

    availableYears: [
      ...new Set(
        PYQ_BANK.map((q) => String(q.year))
      )
    ].sort().reverse(),

    message: questions.length
      ? "Verified previous-year questions."
      : "No verified PYQs are loaded for these filters yet. Use the separate practice-test option for AI-generated practice questions."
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
    } = req.body;

    if (!title) {
      return res.status(400).json({
        success: false,
        error: "News title is required."
      });
    }

    const prompt = `
You are ANJI, an expert Indian competitive-exam teacher.

Prepare a detailed, accurate, exam-oriented study lesson.

NEWS TITLE: ${title}
SUMMARY: ${summary || description || ""}
SOURCE: ${source || ""}
DATE: ${publishedAt || ""}
URL: ${url || ""}

Use these exact sections:

1. NEWS OVERVIEW
Explain in simple English.

2. తెలుగు వివరణ
Explain in natural Telugu script.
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
Each must have options A, B, C and D.
Give the correct answer and explanation.

8. QUICK REVISION
Give short revision notes.

9. IMPORTANT KEYWORDS
List important terms and meanings.

Keep the lesson detailed and factual.
Use SSC, UPSC, RRB and state exam standards.
Clearly distinguish verified facts from uncertainty.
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
      error: error.message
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
    } = req.body;

    if (!question) {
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
      error: error.message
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
    } = req.body;

    if (!image) {
      return res.status(400).json({
        success: false,
        error: "Please upload an image."
      });
    }

    const answer = await askGeminiWithImage(
      `
Solve or explain the question in this image.

${question || ""}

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
      error: error.message
    });
  }
});

// ========================================
// AI MOCK TEST API
// ========================================

app.post("/api/mock-test", async (req, res) => {
  try {
    const {
      topic,
      subject,
      count,
      difficulty
    } = req.body;

    const numberOfQuestions = Math.min(
      100,
      Math.max(1, Number(count) || 10)
    );

    const prompt = `
Create exactly ${numberOfQuestions}
original AI-generated practice MCQs.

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
      "explanation": "Short explanation"
    }
  ]
}

Rules:
- Exactly ${numberOfQuestions} questions.
- Four options per question.
- One correct answer.
- Accurate explanations.
- These are AI-generated practice questions.
- They are NOT verified previous-year questions.
`;

    const raw = await askGemini(prompt);

    const cleaned = raw
      .replace(/```json|```/g, "")
      .trim();

    const parsed = JSON.parse(cleaned);

    if (!Array.isArray(parsed.questions)) {
      throw new Error(
        "Invalid mock test response."
      );
    }

    const questions = parsed.questions
      .slice(0, numberOfQuestions)
      .filter((q) =>
        q.question &&
        q.options &&
        ["A", "B", "C", "D"].includes(q.answer)
      );

    res.json({
      success: true,

      title:
        parsed.title ||
        "ANJI Practice Mock Test",

      questions,

      type:
        "AI-generated practice questions — not verified PYQs"
    });

  } catch (error) {
    console.error("Mock test error:", error);

    res.status(500).json({
      success: false,
      error: error.message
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
