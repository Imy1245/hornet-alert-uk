// Hornet Alert UK — scan the APHA bee-health feed.
//
// Read-only. Returns hornet-related articles from the APHA
// Science Blog bee-health feed, with title, date, link, type
// and priority. Articles that mention hornets only in their
// body are kept and labelled matchedIn: "content" (finding #27).

import { fetchArticles, APHA_SOURCE } from "../lib/articles.js";

export default async function handler(req, res) {
  const checkedAt = new Date().toISOString();

  try {
    const result = await fetchArticles();

    return res.status(200).json({
      ok: true,
      service: "Hornet Alert UK",
      checkedAt: result.checkedAt,
      source: {
        name: APHA_SOURCE.name,
        organisation: APHA_SOURCE.organisation,
        url: APHA_SOURCE.url,
        reachable: true
      },
      articlesChecked: result.articlesChecked,
      relevantHornetArticles: result.articles.length,
      highPriorityItems: result.highPriority.length,
      articles: result.articles
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      service: "Hornet Alert UK",
      checkedAt,
      source: APHA_SOURCE,
      error: error.message
    });
  }
}
