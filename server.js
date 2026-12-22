const express = require("express");
const cors = require("cors");
const Parser = require("rss-parser");

const app = express();
const parser = new Parser({ timeout: 12000 });
const PORT = process.env.PORT || 10000;

app.use(cors());
app.use(express.json());

const feeds = [
  { category: "India", url: "https://news.google.com/rss/search?q=India+when:2d&hl=en-IN&gl=IN&ceid=IN:en" },
  { category: "Telangana", url: "https://news.google.com/rss/search?q=Telangana+when:3d&hl=en-IN&gl=IN&ceid=IN:en" },
  { category: "Science & Technology", url: "https://news.google.com/rss/search?q=ISRO+OR+NASA+OR+science+technology+India+when:7d&hl=en-IN&gl=IN&ceid=IN:en" },
  { category: "Sports", url: "https://news.google.com/rss/search?q=India+sports+when:2d&hl=en-IN&gl=IN&ceid=IN:en" },
  { category: "Government & Schemes", url: "https://news.google.com/rss/search?q=India+government+scheme+OR+policy+when:7d&hl=en-IN&gl=IN&ceid=IN:en" }
];

app.get("/", (_req, res) => {
  res.json({ service: "ANJI News API", status: "running", endpoint: "/api/news" });
});

app.get("/api/news", async (_req, res) => {
  try {
    const results = await Promise.allSettled(
      feeds.map(async (feed) => {
        const data = await parser.parseURL(feed.url);
        return (data.items || []).slice(0, 12).map((item) => ({
          title: item.title || "Untitled news",
          link: item.link || "",
          publishedAt: item.isoDate || item.pubDate || "",
          category: feed.category,
          source: item.creator || data.title || "News source",
          summary: (item.contentSnippet || item.content || "").replace(/<[^>]*>/g, "").slice(0, 500)
        }));
      })
    );

    const items = results
      .filter((r) => r.status === "fulfilled")
      .flatMap((r) => r.value);

    const seen = new Set();
    const unique = items.filter((item) => {
      const key = item.link || item.title;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    unique.sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));
    res.set("Cache-Control", "public, max-age=300");
    res.json({
      updatedAt: new Date().toISOString(),
      count: unique.length,
      news: unique.slice(0, 40)
    });
  } catch (error) {
    console.error("News fetch failed:", error.message);
    res.status(502).json({ error: "News sources are temporarily unavailable. Please try again later." });
  }
});

app.listen(PORT, () => console.log(`ANJI News API listening on ${PORT}`));
