 const express = require("express");
const cors = require("cors");
const Parser = require("rss-parser");
const { GoogleGenAI } = require("@google/genai");

const app = express();
const parser = new Parser();

app.use(cors());
app.use(express.json({ limit: "8mb" }));

const PORT = process.env.PORT || 10000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";

const ai = GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: GEMINI_API_KEY })
  : null;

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
    category: "Science & Technology",
    url: "https://news.google.com/rss/search?q=ISRO+NASA+science+technology+India&hl=en-IN&gl=IN&ceid=IN:en"
  },
  {
    category: "Sports",
    url: "https://news.google.com/rss/search?q=India+sports+news&hl=en-IN&gl=IN&ceid=IN:en"
  },
  {
    category: "Government & Schemes",
    url: "https://news.google.com/rss/search?q=India+government+schemes+policies&hl=en-IN&gl=IN&ceid=IN:en"
  }
];

let newsCache = [];
let newsCacheTime = 0;

async function askGemini(prompt) {
  if (!ai) throw new Error("Gemini API key is not configured.");

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: prompt
  });

  return response.text || "No answer generated.";
}

async function askGeminiWithImage(prompt, imageData) {
  if (!ai) throw new Error("Gemini API key is not configured.");

  const match = imageData.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!match) throw new Error("Please upload a JPG, PNG or WEBP image.");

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

async function getNews() {
  if (newsCache.length && Date.now() - newsCacheTime < 5 * 60 * 1000) {
    return newsCache;
  }

  const results = await Promise.all(
    feeds.map(async (feed) => {
      try {
        const parsed = await parser.parseURL(feed.url);

        return (parsed.items || []).slice(0, 15).map((item) => ({
          title: item.title || "Untitled news",
          description: item.contentSnippet || item.content || "",
          summary: item.contentSnippet || item.content || "",
          link: item.link || "",
          url: item.link || "",
          publishedAt: item.isoDate || item.pubDate || "",
          category: feed.category,
          source: parsed.title || "News source"
        }));
      } catch (error) {
        console.error("RSS error:", feed.category, error.message);
        return [];
      }
    })
  );

  newsCache = results
    .flat()
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));

  newsCacheTime = Date.now();
  return newsCache;
}

app.get("/", (req, res) => {
  res.send("ANJI Smart Learning Platform API is running.");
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

app.get("/api/news", async (req, res) => {
  try {
    const news = await getNews();
    res.json({ success: true, count: news.length, news });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: "Unable to load news."
    });
  }
});

app.post("/api/study", async (req, res) => {
  try {
    const { title, summary, description, source, publishedAt, url } = req.body;

    if (!title) {
      return res.status(400).json({ success: false, error: "News title is required." });
    }

    const prompt = `
You are ANJI, an expert Indian competitive-exam teacher.

Prepare a detailed, accurate, exam-oriented study lesson for this news.

NEWS TITLE: ${title}
SUMMARY: ${summary || description || ""}
SOURCE: ${source || ""}
DATE: ${publishedAt || ""}
URL: ${url || ""}

Use these exact sections:

1. NEWS OVERVIEW
Explain in simple English.

2. తెలుగు వివరణ
Explain clearly in natural Telugu script. Do NOT use Roman Telugu.

3. IMPORTANT EXAM POINTS
Give 10-15 useful factual points.

4. EXAM SPECIAL FACTS
Include relevant full forms, headquarters, establishment years, ministries, locations and organisations. Do not invent facts.

5. WHY THIS NEWS MATTERS
Explain its importance for Indian competitive exams.

6. PREVIOUS EXAM CONNECTION
Only include genuine PYQs when you can confidently identify the exam and year. Otherwise clearly say "No verified PYQ available for this news."

7. INTERACTIVE QUIZ QUESTIONS
Create exactly 5 MCQs. Each must have four options A), B), C), D).
Write the correct answer as "Answer: A".
Add a short explanation after each answer.

8. QUICK REVISION
Give short revision notes.

9. IMPORTANT KEYWORDS
List important terms and meanings.

Keep the lesson detailed, factual and useful for SSC, UPSC, RRB and state government exams.
Clearly distinguish verified facts from uncertain information.
`;

    const study = await askGemini(prompt);
    res.json({ success: true, title, study });
  } catch (error) {
    console.error("Study error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/teacher", async (req, res) => {
  try {
    const { question, subject, level } = req.body;

    if (!question) {
      return res.status(400).json({ success: false, error: "Please enter a question." });
    }

    const prompt = `
You are ANJI AI Personal Teacher for Indian students preparing for competitive exams.

Subject: ${subject || "General"}
Student level: ${level || "Beginner"}

Student question: ${question}

Teach step by step:
1. Simple English explanation.
2. Telugu explanation in Telugu script.
3. Important concepts and examples.
4. Exam-oriented points.
5. One practice question with answer.

Be patient, accurate and easy to understand. Never invent facts.
`;

    const answer = await askGemini(prompt);
    res.json({ success: true, answer });
  } catch (error) {
    console.error("Teacher error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/solve-image", async (req, res) => {
  try {
    const { image, question } = req.body;

    if (!image) {
      return res.status(400).json({ success: false, error: "Please upload an image." });
    }

    const answer = await askGeminiWithImage(
      `Solve or explain the question in this image. ${question || ""}
Give:
1. What the question asks.
2. Step-by-step solution.
3. Final answer.
4. Simple Telugu explanation in Telugu script.
If the image is unclear, say so instead of guessing.`,
      image
    );

    res.json({ success: true, answer });
  } catch (error) {
    console.error("Image solve error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/mock-test", async (req, res) => {
  try {
    const { topic, subject, count } = req.body;
    const numberOfQuestions = Math.min(
      100,
      Math.max(1, Number(count) || 10)
    );

    const prompt = `
Create ${numberOfQuestions} original practice MCQs for Indian competitive exam preparation.

Topic: ${topic || "General Knowledge"}
Subject: ${subject || "General Studies"}

Return ONLY valid JSON in this exact structure:
{
  "title": "Practice Mock Test",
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
- These are AI-generated practice questions, NOT verified previous-year questions.
`;

    const raw = await askGemini(prompt);
    const cleaned = raw.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(cleaned);

    if (!Array.isArray(parsed.questions)) {
      throw new Error("Invalid mock test response.");
    }

    res.json({
      success: true,
      title: parsed.title || "ANJI Practice Mock Test",
      questions: parsed.questions.slice(0, numberOfQuestions),
      type: "AI-generated practice questions"
    });
  } catch (error) {
    console.error("Mock test error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`ANJI API running on port ${PORT}`);
});
