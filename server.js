 
const express = require("express");
const cors = require("cors");
const Parser = require("rss-parser");
const { GoogleGenAI } = require("@google/genai");

const app = express();
const PORT = process.env.PORT || 10000;

app.use(cors());
app.use(express.json({ limit: "8mb" }));

const parser = new Parser({
  timeout: 15000,
  headers: { "User-Agent": "ANJI Smart Learning Platform/1.0" }
});

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";

const ai = GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: GEMINI_API_KEY })
  : null;

const cache = new Map();

function cleanText(value = "") {
  return String(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function getCache(key, minutes) {
  const item = cache.get(key);
  if (!item) return null;

  if (Date.now() - item.time > minutes * 60 * 1000) {
    cache.delete(key);
    return null;
  }

  return item.value;
}

function setCache(key, value) {
  cache.set(key, { value, time: Date.now() });
}

async function askGemini(prompt) {
  if (!ai) {
    throw new Error("Gemini API key is missing. Add GEMINI_API_KEY in Render Environment.");
  }

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: prompt
  });

  return response.text || "Sorry, ANJI could not generate an answer.";
}

async function askGeminiWithImage(prompt, mimeType, imageBase64) {
  if (!ai) {
    throw new Error("Gemini API key is missing. Check Render Environment.");
  }

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [
      {
        role: "user",
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType,
              data: imageBase64
            }
          }
        ]
      }
    ]
  });

  return response.text || "Sorry, I could not read this image.";
}

// --------------------------------------------------
// NEWS SOURCES
// --------------------------------------------------

const FEEDS = [
  {
    category: "India",
    url: "https://news.google.com/rss/search?q=India+government+national+news&hl=en-IN&gl=IN&ceid=IN:en"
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
    url: "https://news.google.com/rss/search?q=India+sports+cricket+Olympics&hl=en-IN&gl=IN&ceid=IN:en"
  },
  {
    category: "Government & Schemes",
    url: "https://news.google.com/rss/search?q=India+government+schemes+policies+ministries&hl=en-IN&gl=IN&ceid=IN:en"
  }
];

async function getNews() {
  const cached = getCache("anji-news-v2", 5);
  if (cached) return cached;

  const results = await Promise.allSettled(
    FEEDS.map(async (feed) => {
      const data = await parser.parseURL(feed.url);

      return (data.items || []).slice(0, 15).map((item) => {
        const description = cleanText(
          item.contentSnippet || item.content || item.summary || ""
        );

        return {
          title: cleanText(item.title || "News update"),
          description,
          summary: description,
          link: item.link || "",
          url: item.link || "",
          publishedAt: item.isoDate || item.pubDate || "",
          category: feed.category,
          source: data.title || "Google News"
        };
      });
    })
  );

  const news = results
    .filter((result) => result.status === "fulfilled")
    .flatMap((result) => result.value)
    .sort((a, b) => {
      return new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0);
    });

  const uniqueNews = [];
  const seen = new Set();

  for (const item of news) {
    const key = item.title.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      uniqueNews.push(item);
    }
  }

  setCache("anji-news-v2", uniqueNews);
  return uniqueNews;
}

// --------------------------------------------------
// HEALTH CHECK
// --------------------------------------------------

app.get("/", (req, res) => {
  res.json({
    service: "ANJI Smart Learning Platform API",
    status: "running"
  });
});

app.get("/health", (req, res) => {
  res.json({
    service: "ANJI News API",
    status: "running",
    geminiConfigured: Boolean(GEMINI_API_KEY),
    endpoints: [
      "/api/news",
      "/api/study",
      "/api/teacher",
      "/api/solve-image",
      "/api/mock-test"
    ]
  });
});

// --------------------------------------------------
// NEWS API
// --------------------------------------------------

app.get("/api/news", async (req, res) => {
  try {
    const news = await getNews();

    res.json({
      success: true,
      count: news.length,
      news
    });
  } catch (error) {
    console.error("News error:", error.message);

    res.status(500).json({
      success: false,
      error: "Unable to load news right now. Please try again."
    });
  }
});

// --------------------------------------------------
// NEWS STUDY + TELUGU EXPLANATION + 5 MCQs
// --------------------------------------------------

app.post("/api/study", async (req, res) => {
  try {
    const {
      title = "",
      description = "",
      summary = "",
      category = "Current Affairs",
      publishedAt = "",
      source = ""
    } = req.body || {};

    const newsText = cleanText(description || summary);

    if (!title.trim()) {
      return res.status(400).json({
        success: false,
        error: "News title is required."
      });
    }

    const cacheKey = "study-v4-" + Buffer
      .from(title + newsText)
      .toString("base64")
      .slice(0, 100);

    const cached = getCache(cacheKey, 1440);
    if (cached) return res.json(cached);

    const prompt = `
You are ANJI, an expert Indian competitive-exam teacher.

Prepare a detailed, accurate, exam-oriented study lesson from this news.

NEWS TITLE: ${title}
NEWS DETAILS: ${newsText}
CATEGORY: ${category}
DATE: ${publishedAt}
SOURCE: ${source}

IMPORTANT RULES:
- Explain in simple English.
- Telugu explanation must be written ONLY in Telugu script.
- Do not write Telugu using English letters.
- Do not invent facts, statistics, dates, names or exam questions.
- If a fact is uncertain, clearly say it needs verification.
- Separate verified previous-year questions from newly created practice questions.
- Do not claim an AI-created question is a real PYQ.

Use these exact numbered headings:

1. NEWS OVERVIEW
Explain what happened in simple English.

2. TELUGU EXPLANATION
Explain the same topic clearly in Telugu script.

3. IMPORTANT EXAM POINTS
Give 10 to 15 useful exam points.

4. EXAM SPECIAL FACTS
Include relevant full forms, headquarters, establishment years, ministries, locations and organisations. Include only relevant facts. Do not guess.

5. WHY THIS NEWS MATTERS
Explain its importance for India and competitive exams.

6. PREVIOUS EXAM CONNECTION
Mention a previous exam question only if you can confidently identify it as a genuine PYQ. Give exam name and year. Otherwise clearly write:
"No verified previous-year question is available in this lesson."

7. FIVE INTERACTIVE QUIZ QUESTIONS
Create exactly five MCQs based on this news.
Use this exact format:

Q1: Question text?
A) Option one
B) Option two
C) Option three
D) Option four
Answer: A
Explanation: Short explanation.

Continue through Q5. Each question must have four options and one correct answer.

8. QUICK REVISION
Give short revision points.

9. IMPORTANT KEYWORDS
List important terms and their meanings.

Keep the lesson useful for SSC, UPSC, Railway, Banking and Telangana government exams.
`;

    const answer = await askGemini(prompt);

    const result = {
      success: true,
      title,
      answer,
      text: answer,
      study: answer
    };

    setCache(cacheKey, result);
    res.json(result);

  } catch (error) {
    console.error("Study error:", error.message);

    res.status(500).json({
      success: false,
      error: error.message || "Unable to generate study material."
    });
  }
});

// --------------------------------------------------
// AI PERSONAL TEACHER
// --------------------------------------------------

app.post("/api/teacher", async (req, res) => {
  try {
    const {
      question = "",
      message = "",
      topic = "",
      context = ""
    } = req.body || {};

    const userQuestion = cleanText(question || message || topic);

    if (!userQuestion) {
      return res.status(400).json({
        success: false,
        error: "Please enter your question."
      });
    }

    const prompt = `
You are ANJI AI Personal Teacher for Indian competitive-exam students.

Student question:
${userQuestion}

Additional context:
${cleanText(context)}

Teach from basic to advanced in simple English.
When useful, include a separate Telugu explanation written ONLY in Telugu script.
Use examples, important facts, memory tricks and exam tips.
Explain step by step. Do not invent facts.
If the question is about current affairs, mention when information may need updating.

End with three short practice questions.
`;

    const answer = await askGemini(prompt);

    res.json({
      success: true,
      answer,
      text: answer,
      result: answer
    });

  } catch (error) {
    console.error("Teacher error:", error.message);

    res.status(500).json({
      success: false,
      error: error.message || "AI Teacher is temporarily unavailable."
    });
  }
});

// --------------------------------------------------
// SOLVE QUESTION FROM PHOTO
// --------------------------------------------------

app.post("/api/solve-image", async (req, res) => {
  try {
    const { image, imageData, question = "" } = req.body || {};
    const rawImage = image || imageData;

    if (!rawImage || typeof rawImage !== "string") {
      return res.status(400).json({
        success: false,
        error: "Please upload an image first."
      });
    }

    const match = rawImage.match(
      /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/
    );

    if (!match) {
      return res.status(400).json({
        success: false,
        error: "Please upload a JPG, PNG or WEBP image."
      });
    }

    const mimeType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
    const base64Data = match[2];

    if (base64Data.length > 7 * 1024 * 1024) {
      return res.status(413).json({
        success: false,
        error: "Image is too large. Please choose a smaller image."
      });
    }

    const prompt = `
You are ANJI AI study assistant.
Read the uploaded educational image carefully.

${cleanText(question)}

Explain the question in simple English.
Show the solution step by step.
Give the final answer clearly.
If the image is unclear, say which part cannot be read.
Do not guess missing text or numbers.
For relevant topics, add a short Telugu explanation in Telugu script.
`;

    const answer = await askGeminiWithImage(
      prompt,
      mimeType,
      base64Data
    );

    res.json({
      success: true,
      answer,
      text: answer,
      result: answer
    });

  } catch (error) {
    console.error("Image solver error:", error.message);

    res.status(500).json({
      success: false,
      error: error.message || "Unable to solve this image."
    });
  }
});

// --------------------------------------------------
// MOCK TEST GENERATOR
// --------------------------------------------------

app.post("/api/mock-test", async (req, res) => {
  try {
    const {
      topic = "General Knowledge",
      subject = "",
      count = 10,
      difficulty = "Mixed",
      exam = "General Competitive Exams"
    } = req.body || {};

    const testTopic = cleanText(subject || topic);
    const questionCount = Math.max(
      1,
      Math.min(Number(count) || 10, 100)
    );

    const prompt = `
Create ${questionCount} original practice MCQs for ANJI.

Exam: ${cleanText(exam)}
Topic: ${testTopic}
Difficulty: ${cleanText(difficulty)}

Return ONLY valid JSON. No markdown fences.

Use this exact structure:
{
  "title": "Practice Test",
  "questions": [
    {
      "question": "Question text",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "answer": 0,
      "explanation": "Short explanation"
    }
  ]
}

Rules:
- Exactly ${questionCount} questions.
- Four options per question.
- answer must be a number: 0, 1, 2 or 3.
- Provide accurate answers and explanations.
- Questions must be original practice questions, NOT falsely labelled as previous-year questions.
- Avoid duplicate questions.
`;

    const raw = await askGemini(prompt);

    let parsed;
    try {
      const cleaned = raw
        .replace(/```json/gi, "")
        .replace(/```/g, "")
        .trim();

      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");

      if (start === -1 || end === -1) {
        throw new Error("No JSON object found.");
      }

      parsed = JSON.parse(cleaned.slice(start, end + 1));
    } catch (parseError) {
      return res.status(500).json({
        success: false,
        error: "The test could not be formatted. Please try again."
      });
    }

    if (!Array.isArray(parsed.questions)) {
      return res.status(500).json({
        success: false,
        error: "The AI response did not contain valid questions."
      });
    }

    const questions = parsed.questions
      .filter((q) =>
        q &&
        typeof q.question === "string" &&
        Array.isArray(q.options) &&
        q.options.length === 4 &&
        Number.isInteger(q.answer) &&
        q.answer >= 0 &&
        q.answer <= 3
      )
      .slice(0, questionCount);

    if (questions.length === 0) {
      return res.status(500).json({
        success: false,
        error: "No valid questions were generated. Please try again."
      });
    }

    res.json({
      success: true,
      title: parsed.title || `${testTopic} Practice Test`,
      topic: testTopic,
      count: questions.length,
      questions,
      text: JSON.stringify(questions)
    });

  } catch (error) {
    console.error("Mock test error:", error.message);

    res.status(500).json({
      success: false,
      error: error.message || "Unable to generate mock test."
    });
  }
});

// --------------------------------------------------
// SERVER START
// --------------------------------------------------

app.listen(PORT, () => {
  console.log(`ANJI API running on port ${PORT}`);
  console.log(`Gemini configured: ${Boolean(GEMINI_API_KEY)}`);
  console.log(`Gemini model: ${MODEL}`);
});
