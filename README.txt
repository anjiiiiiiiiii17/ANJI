# ANJI News API starter

This backend provides a current-news feed for the ANJI static website.

## Deploy on Render

1. Add `package.json` and `server.js` to the root of the same GitHub repository that contains `index.html`.
2. In Render choose **New + → Web Service** and connect the ANJI GitHub repository.
3. Use these settings:
   - Runtime: Node
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Root Directory: leave blank
4. Deploy. Render will provide a URL such as `https://your-service.onrender.com`.
5. Test `https://your-service.onrender.com/api/news`.

## Important
- This starter reads Google News RSS search feeds for India, Telangana, science/technology, sports, and government topics.
- News headlines and links belong to their original publishers. Open the source link to read the full report.
- This API does not generate AI explanations or verify the accuracy of each story. Add a trusted summarization/verification layer before presenting generated exam notes.
- Keep any API keys on the server, never inside `index.html`.
