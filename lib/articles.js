// Hornet Alert UK — APHA Science Blog bee-health feed.
//
// Shared by /api/check-sources (the Updates tab) and
// /api/check-new-articles (the monitor's article alerts), so
// the feed parsing can never drift between them.
//
// The feed is Atom, but the parser also accepts RSS <item>
// entries (finding #27), so a feed-format change does not
// silently return nothing. Articles that mention hornets only
// in their body — not the title — are kept and labelled as
// such, instead of being dropped.

const FEED_URL =
  "https://aphascience.blog.gov.uk/category/bee-health/feed/";

const HORNET_TERMS = [
  "yellow-legged hornet",
  "yellow legged hornet",
  "asian hornet",
  "vespa velutina"
];

function decode(text = "") {
  return text
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#8211;|&#x2013;/g, "–")
    .replace(/&#8217;|&#x2019;/g, "'")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// One feed entry, Atom <entry> or RSS <item>.
function parseEntry(entry) {
  const titleRaw =
    entry.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";

  // Atom: <link href="...">. RSS: <link>url</link>.
  const link =
    entry.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] ||
    entry.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ||
    "";

  const published =
    entry.match(/<published>([\s\S]*?)<\/published>/i)?.[1] ||
    entry.match(/<updated>([\s\S]*?)<\/updated>/i)?.[1] ||
    entry.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ||
    "";

  const contentRaw =
    entry.match(/<content[^>]*>([\s\S]*?)<\/content>/i)?.[1] ||
    entry.match(/<content:encoded>([\s\S]*?)<\/content:encoded>/i)?.[1] ||
    entry.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i)?.[1] ||
    entry.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ||
    "";

  const title = decode(titleRaw);
  const content = decode(contentRaw);
  const url = decode(link);

  const titleLower = title.toLowerCase();
  const contentLower = content.toLowerCase();

  const titleHornetTerms = HORNET_TERMS.filter(term =>
    titleLower.includes(term)
  );

  const contentHornetTerms = HORNET_TERMS.filter(term =>
    contentLower.includes(term)
  );

  if (
    titleHornetTerms.length === 0 &&
    contentHornetTerms.length === 0
  ) {
    return null;
  }

  const matchedIn =
    titleHornetTerms.length > 0 ? "title" : "content";

  let type = "information";
  let priority = "low";

  const combined = `${titleLower} ${contentLower}`;

  if (
    combined.includes("nest found") ||
    combined.includes("nest located") ||
    combined.includes("nest destroyed") ||
    combined.includes("nest removed")
  ) {
    type = "nest";
    priority = "high";
  } else if (
    combined.includes("confirmed sighting") ||
    combined.includes("confirmed sightings") ||
    combined.includes("confirmed report") ||
    combined.includes("confirmed presence")
  ) {
    type = "confirmed-sighting";
    priority = "high";
  } else if (
    combined.includes("sighting") ||
    combined.includes("sightings") ||
    combined.includes("report")
  ) {
    type = "sighting-information";
    priority = "medium";
  }

  return {
    // Stable ID: the article URL. Falls back to the title when
    // an entry has no link.
    id: url || title,
    title,
    published,
    url,
    type,
    priority,
    matchedIn,
    hornetInTitle: titleHornetTerms.length > 0,
    matchedKeywords: [
      ...new Set([...titleHornetTerms, ...contentHornetTerms])
    ]
  };
}

export async function fetchArticles() {
  const checkedAt = new Date().toISOString();

  const response = await fetch(FEED_URL, {
    headers: { "User-Agent": "Hornet Alert UK/1.0" }
  });

  if (!response.ok) {
    throw new Error(`Source returned HTTP ${response.status}`);
  }

  const xml = await response.text();

  const entries = [
    ...(xml.match(/<entry[\s\S]*?<\/entry>/gi) || []),
    ...(xml.match(/<item[\s\S]*?<\/item>/gi) || [])
  ];

  const articles = entries
    .map(parseEntry)
    .filter(Boolean);

  return {
    checkedAt,
    articlesChecked: entries.length,
    articles,
    highPriority: articles.filter(
      article => article.priority === "high"
    )
  };
}

export const APHA_SOURCE = {
  name: "APHA Science Blog - Bee Health",
  organisation: "Animal and Plant Health Agency",
  url: "https://aphascience.blog.gov.uk/category/bee-health/",
  feed: FEED_URL
};
