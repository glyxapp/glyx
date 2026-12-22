// News feeds behind the `source` option: Vietnamese papers, then sites from elsewhere (SITES,
// WORLD). Keys match the enum values in manifest.json, every host here is listed in its net
// permission, and every paper's and site's feed is also one of the `feeds` option's choices
// (test/sdk/plugins.test.mjs). Feeds were checked for fresh items in
// October 2026; papers whose feeds stopped updating (Người Lao Động, Lao Động, Tiền Phong) are left out.

const PAPERS = {
  vnexpress: { name: "VnExpress", home: "https://vnexpress.net/rss/tin-moi-nhat.rss", digest: true },
  tuoitre: { name: "Tuổi Trẻ", home: "https://tuoitre.vn/rss/tin-moi-nhat.rss", digest: true },
  thanhnien: { name: "Thanh Niên", home: "https://thanhnien.vn/rss/home.rss", digest: true },
  dantri: { name: "Dân Trí", home: "https://dantri.com.vn/rss/home.rss", digest: true },
  // No front-page feed, and each section feed is ~1 MB, so it stays out of the digest.
  vietnamnet: { name: "VietNamNet", home: "https://vietnamnet.vn/rss/thoi-su.rss" },
  vtv: { name: "VTV", home: "https://vtv.vn/rss/home.rss", digest: true },
  sggp: { name: "SGGP", home: "https://www.sggp.org.vn/rss/home.rss", digest: true },
  baochinhphu: { name: "Báo Chính phủ", home: "https://baochinhphu.vn/rss" },
  "24h": { name: "24h", home: "https://cdn.24h.com.vn/upload/rss/tintuctrongngay.rss" },
  kenh14: { name: "Kênh 14", home: "https://kenh14.vn/rss/home.rss" },
  cafef: { name: "CafeF", home: "https://cafef.vn/home.rss" },
  vneconomy: { name: "VnEconomy", home: "https://vneconomy.vn/tin-moi.rss" },
  cafebiz: { name: "CafeBiz", home: "https://cafebiz.vn/rss/home.rss" },
  vietstock: { name: "Vietstock", home: "https://vietstock.vn/830/chung-khoan/co-phieu.rss" },
  genk: { name: "Genk", home: "https://genk.vn/rss/home.rss" },
  tinhte: { name: "Tinh tế", home: "https://tinhte.vn/rss" },
  viblo: { name: "Viblo", home: "https://viblo.asia/rss" },
  thethao247: { name: "Thể Thao 247", home: "https://thethao247.vn/trang-chu.rss" },
  bongda24h: { name: "Bóng đá 24h", home: "https://bongda24h.vn/RSS/1.rss" },
  "vnexpress-intl": { name: "VnExpress International", home: "https://e.vnexpress.net/rss/news.rss" },
  // Its feed moved: tuoitrenews.vn/rss answers with a redirect to this address.
  tuoitrenews: { name: "Tuoi Tre News", home: "https://news.tuoitre.vn/rss" },
};

// Sections most papers have, as [paper, feed URL].
const CATEGORIES = {
  "thoi-su": [
    ["vnexpress", "https://vnexpress.net/rss/thoi-su.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/thoi-su.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/thoi-su.rss"],
    ["dantri", "https://dantri.com.vn/rss/thoi-su.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/thoi-su.rss"],
    ["vtv", "https://vtv.vn/rss/xa-hoi.rss"],
    ["baochinhphu", "https://baochinhphu.vn/rss"],
  ],
  "the-gioi": [
    ["vnexpress", "https://vnexpress.net/rss/the-gioi.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/the-gioi.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/the-gioi.rss"],
    ["dantri", "https://dantri.com.vn/rss/the-gioi.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/the-gioi.rss"],
    ["vtv", "https://vtv.vn/rss/the-gioi.rss"],
  ],
  "kinh-doanh": [
    ["vnexpress", "https://vnexpress.net/rss/kinh-doanh.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/kinh-doanh.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/kinh-te.rss"],
    ["dantri", "https://dantri.com.vn/rss/kinh-doanh.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/kinh-doanh.rss"],
    ["vtv", "https://vtv.vn/rss/kinh-te.rss"],
    ["cafef", "https://cafef.vn/home.rss"],
    ["vneconomy", "https://vneconomy.vn/tin-moi.rss"],
    ["cafebiz", "https://cafebiz.vn/rss/home.rss"],
  ],
  "cong-nghe": [
    ["vnexpress", "https://vnexpress.net/rss/so-hoa.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/cong-nghe.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/cong-nghe.rss"],
    ["dantri", "https://dantri.com.vn/rss/cong-nghe.rss"],
    ["vtv", "https://vtv.vn/rss/cong-nghe.rss"],
    ["genk", "https://genk.vn/rss/home.rss"],
    ["tinhte", "https://tinhte.vn/rss"],
  ],
  "the-thao": [
    ["vnexpress", "https://vnexpress.net/rss/the-thao.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/the-thao.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/the-thao.rss"],
    ["dantri", "https://dantri.com.vn/rss/the-thao.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/the-thao.rss"],
    ["vtv", "https://vtv.vn/rss/the-thao.rss"],
    ["24h", "https://cdn.24h.com.vn/upload/rss/thethao.rss"],
    ["thethao247", "https://thethao247.vn/trang-chu.rss"],
  ],
  "giai-tri": [
    ["vnexpress", "https://vnexpress.net/rss/giai-tri.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/giai-tri.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/giai-tri.rss"],
    ["dantri", "https://dantri.com.vn/rss/giai-tri.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/giai-tri.rss"],
    ["kenh14", "https://kenh14.vn/rss/home.rss"],
  ],
  "suc-khoe": [
    ["vnexpress", "https://vnexpress.net/rss/suc-khoe.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/suc-khoe.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/suc-khoe.rss"],
    ["dantri", "https://dantri.com.vn/rss/suc-khoe.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/suc-khoe.rss"],
  ],
  "giao-duc": [
    ["vnexpress", "https://vnexpress.net/rss/giao-duc.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/giao-duc.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/giao-duc.rss"],
    ["dantri", "https://dantri.com.vn/rss/giao-duc.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/giao-duc.rss"],
  ],
  "phap-luat": [
    ["vnexpress", "https://vnexpress.net/rss/phap-luat.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/phap-luat.rss"],
    ["dantri", "https://dantri.com.vn/rss/phap-luat.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/phap-luat.rss"],
  ],
  "du-lich": [
    ["vnexpress", "https://vnexpress.net/rss/du-lich.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/du-lich.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/du-lich.rss"],
    ["dantri", "https://dantri.com.vn/rss/du-lich.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/du-lich.rss"],
  ],
  xe: [
    ["vnexpress", "https://vnexpress.net/rss/oto-xe-may.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/xe.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/xe.rss"],
    ["dantri", "https://dantri.com.vn/rss/o-to-xe-may.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/oto-xe-may.rss"],
  ],
  "doi-song": [
    ["vnexpress", "https://vnexpress.net/rss/doi-song.rss"],
    ["tuoitre", "https://tuoitre.vn/rss/nhip-song-tre.rss"],
    ["thanhnien", "https://thanhnien.vn/rss/doi-song.rss"],
  ],
};

// Narrower subjects, often from specialist sites, as [paper, feed URL].
const TOPICS = {
  "chung-khoan": [
    ["cafef", "https://cafef.vn/thi-truong-chung-khoan.rss"],
    ["vneconomy", "https://vneconomy.vn/chung-khoan.rss"],
    ["vietstock", "https://vietstock.vn/830/chung-khoan/co-phieu.rss"],
  ],
  "tai-chinh": [
    ["cafef", "https://cafef.vn/tai-chinh-ngan-hang.rss"],
    ["vneconomy", "https://vneconomy.vn/tai-chinh.rss"],
    ["cafef", "https://cafef.vn/tai-chinh-quoc-te.rss"],
  ],
  "bat-dong-san": [
    ["vnexpress", "https://vnexpress.net/rss/bat-dong-san.rss"],
    ["dantri", "https://dantri.com.vn/rss/bat-dong-san.rss"],
    ["vietnamnet", "https://vietnamnet.vn/rss/bat-dong-san.rss"],
    ["cafef", "https://cafef.vn/bat-dong-san.rss"],
  ],
  "dau-tu": [
    ["cafef", "https://cafef.vn/vi-mo-dau-tu.rss"],
    ["vneconomy", "https://vneconomy.vn/dau-tu.rss"],
  ],
  "doanh-nghiep": [
    ["cafef", "https://cafef.vn/doanh-nghiep.rss"],
    ["cafebiz", "https://cafebiz.vn/rss/home.rss"],
  ],
  "bong-da": [
    ["24h", "https://cdn.24h.com.vn/upload/rss/bongda.rss"],
    ["bongda24h", "https://bongda24h.vn/RSS/1.rss"],
    ["thethao247", "https://thethao247.vn/bong-da-viet-nam-c1.rss"],
  ],
  ai: [["genk", "https://genk.vn/rss/ai.rss"]],
  "thiet-bi": [
    ["genk", "https://genk.vn/rss/mobile.rss"],
    ["tinhte", "https://tinhte.vn/rss"],
  ],
  "lap-trinh": [["viblo", "https://viblo.asia/rss"]],
  english: [
    ["vnexpress-intl", "https://e.vnexpress.net/rss/news.rss"],
    ["tuoitrenews", "https://news.tuoitre.vn/rss"],
  ],
};

// Sites in English from elsewhere, behind the `world` and `site` sources, so a reader who does not
// know a feed's address still has the well-known ones. Checked for fresh items in December 2026;
// none of them redirects to another host, which the net permission would refuse.
const SITES = {
  hackernews: { name: "Hacker News", home: "https://hnrss.org/frontpage" },
  theverge: { name: "The Verge", home: "https://www.theverge.com/rss/index.xml" },
  arstechnica: { name: "Ars Technica", home: "https://feeds.arstechnica.com/arstechnica/index" },
  techcrunch: { name: "TechCrunch", home: "https://techcrunch.com/feed/" },
  wired: { name: "Wired", home: "https://www.wired.com/feed/rss" },
  bbc: { name: "BBC News", home: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  guardian: { name: "The Guardian", home: "https://www.theguardian.com/world/rss" },
  aljazeera: { name: "Al Jazeera", home: "https://www.aljazeera.com/xml/rss/all.xml" },
  npr: { name: "NPR", home: "https://feeds.npr.org/1004/rss.xml" },
  dw: { name: "DW", home: "https://rss.dw.com/rdf/rss-en-all" },
  france24: { name: "France 24", home: "https://www.france24.com/en/rss" },
  cnbc: { name: "CNBC", home: "https://www.cnbc.com/id/100003114/device/rss/rss.html" },
  nasa: { name: "NASA", home: "https://www.nasa.gov/news-release/feed/" },
  sciencedaily: { name: "ScienceDaily", home: "https://www.sciencedaily.com/rss/top/science.xml" },
  quanta: { name: "Quanta", home: "https://www.quantamagazine.org/feed/" },
  newscientist: { name: "New Scientist", home: "https://www.newscientist.com/feed/" },
  techreview: { name: "MIT Technology Review", home: "https://www.technologyreview.com/feed/" },
  huggingface: { name: "Hugging Face", home: "https://huggingface.co/blog/feed.xml" },
  github: { name: "GitHub Blog", home: "https://blog.github.com/feed/" },
  lobsters: { name: "Lobsters", home: "https://lobste.rs/rss" },
  devto: { name: "DEV", home: "https://dev.to/feed" },
  stackoverflow: { name: "Stack Overflow Blog", home: "https://stackoverflow.blog/feed/" },
  espn: { name: "ESPN", home: "https://www.espn.com/espn/rss/news" },
  ign: { name: "IGN", home: "https://feeds.feedburner.com/ign/all" },
};

// Subjects across those sites, as [site, feed URL].
const WORLD = {
  tech: [
    ["theverge", "https://www.theverge.com/rss/index.xml"],
    ["arstechnica", "https://feeds.arstechnica.com/arstechnica/index"],
    ["techcrunch", "https://techcrunch.com/feed/"],
    ["wired", "https://www.wired.com/feed/rss"],
    ["bbc", "https://feeds.bbci.co.uk/news/technology/rss.xml"],
    ["guardian", "https://www.theguardian.com/technology/rss"],
  ],
  news: [
    ["bbc", "https://feeds.bbci.co.uk/news/world/rss.xml"],
    ["guardian", "https://www.theguardian.com/world/rss"],
    ["aljazeera", "https://www.aljazeera.com/xml/rss/all.xml"],
    ["npr", "https://feeds.npr.org/1004/rss.xml"],
    ["dw", "https://rss.dw.com/rdf/rss-en-all"],
    ["france24", "https://www.france24.com/en/rss"],
  ],
  business: [
    ["bbc", "https://feeds.bbci.co.uk/news/business/rss.xml"],
    ["guardian", "https://www.theguardian.com/business/rss"],
    ["cnbc", "https://www.cnbc.com/id/100003114/device/rss/rss.html"],
  ],
  science: [
    ["nasa", "https://www.nasa.gov/news-release/feed/"],
    ["sciencedaily", "https://www.sciencedaily.com/rss/top/science.xml"],
    ["quanta", "https://www.quantamagazine.org/feed/"],
    ["newscientist", "https://www.newscientist.com/feed/"],
    ["bbc", "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml"],
    ["guardian", "https://www.theguardian.com/science/rss"],
  ],
  ai: [
    ["theverge", "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml"],
    ["techreview", "https://www.technologyreview.com/feed/"],
    ["huggingface", "https://huggingface.co/blog/feed.xml"],
  ],
  dev: [
    ["hackernews", "https://hnrss.org/frontpage"],
    ["github", "https://blog.github.com/feed/"],
    ["lobsters", "https://lobste.rs/rss"],
    ["devto", "https://dev.to/feed"],
    ["stackoverflow", "https://stackoverflow.blog/feed/"],
  ],
  sports: [
    ["bbc", "https://feeds.bbci.co.uk/sport/rss.xml"],
    ["espn", "https://www.espn.com/espn/rss/news"],
    ["guardian", "https://www.theguardian.com/football/rss"],
  ],
  games: [["ign", "https://feeds.feedburner.com/ign/all"]],
};

/** The feeds a widget reads, as { url, name } with `name` shown on each item. */
function resolveFeeds(cfg) {
  const hostName = (url) => new URL(url).hostname.replace(/^www\./, "");
  const named = ([paper, url]) => ({ url, name: PAPERS[paper]?.name || SITES[paper]?.name || hostName(url) });
  const only = new Set(cfg.papers || []);
  const pick = (list) => list.filter(([paper]) => !only.size || only.has(paper)).map(named);
  const homes = (keep) => Object.entries(PAPERS).filter(keep).map(([id, p]) => [id, p.home]);
  switch (cfg.source) {
    case "all":
      return pick(homes(([id, p]) => p.digest || only.has(id)));
    case "category":
      return pick(CATEGORIES[cfg.category] || []);
    case "topic":
      return pick(TOPICS[cfg.topic] || []);
    case "paper":
      return PAPERS[cfg.paper] ? [named([cfg.paper, PAPERS[cfg.paper].home])] : [];
    case "world":
      return (WORLD[cfg.world] || []).map(named);
    case "site":
      return SITES[cfg.site] ? [named([cfg.site, SITES[cfg.site].home])] : [];
    default:
      return (cfg.feeds || []).filter(Boolean).map((url) => ({ url, name: hostName(url) }));
  }
}
