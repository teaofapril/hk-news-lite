// 홍콩 중심 고급 뉴스 수집기 Lite (+ Reuters China 스크래핑)
// npm i express node-cron axios cheerio rss-parser cors dotenv

const express = require('express');
const cron = require('node-cron');
const axios = require('axios');
const cheerio = require('cheerio');
const Parser = require('rss-parser');
const cors = require('cors');
require('dotenv').config();

const app = express();
const parser = new Parser();
let newsDatabase = [];

/* -----------------------------------------------------------
 * 소스 정의 (안정 URL 위주로 갱신)
 * ---------------------------------------------------------*/
// 홍콩 전문 RSS (SCMP + HKEX)
const HK_SPECIALIZED_FEEDS = [
  { url: 'https://www.scmp.com/rss/4/feed', category: 'hk-general', name: 'SCMP 전체', priority: 'high' },
  { url: 'https://www.scmp.com/rss/2/feed', category: 'hk-local',  name: 'SCMP 홍콩', priority: 'high' },
  { url: 'https://www.scmp.com/rss/91/feed', category: 'china-mainland', name: 'SCMP 중국', priority: 'high' },

  // HKEX 공식 RSS (News Releases / Market Communications)
  { url: 'https://www.hkex.com.hk/Services/RSS-Feeds/News-Releases?sc_lang=en', category: 'hk-finance', name: 'HKEX News Releases', priority: 'high' },
  { url: 'https://www.hkex.com.hk/Services/RSS-Feeds/market-communications?sc_lang=en', category: 'hk-finance', name: 'HKEX Market Communications', priority: 'high' }
];

// Reuters China — RSS가 막혀서 HTML 스크래핑으로 수집
const REUTERS_CHINA_URL = 'https://www.reuters.com/world/china/';

// 한국 뉴스 (연합뉴스 TLS 이슈 회피: 영문·대체 소스)
const KOREA_NEWS_SOURCES = [
  { name: 'Yonhap (EN)',     rss: 'https://en.yna.co.kr/RSS/news.xml',           category: 'korea-economy' },
  { name: 'KED Global',      rss: 'https://kedglobal.com/newsRss',               category: 'korea-economy' },
  { name: 'BusinessKorea',   rss: 'https://www.businesskorea.co.kr/rss/allEnglish.xml', category: 'korea-economy' },
  { name: '매일경제',           rss: 'https://www.mk.co.kr/rss/30300001/',          category: 'korea-economy' },
  { name: '한국경제',           rss: 'https://www.hankyung.com/feed/economy',       category: 'korea-economy' }
];

// 세계경제 (WSJ + Nikkei)
const GLOBAL_ECONOMY_SOURCES = [
  { name: 'Wall Street Journal', rss: 'https://feeds.a.dj.com/rss/WSJcomUSBusiness.xml', category: 'global-business' },
  { name: 'Nikkei Asia',         rss: 'https://asia.nikkei.com/rss/feed/nar',             category: 'asia-economy' }
];

// 중국 본토 확장 (CGTN은 자주 바뀌므로 기본 제외)
const CHINA_COMPREHENSIVE_SOURCES = [
  { name: 'Global Times', rss: 'https://www.globaltimes.cn/rss/outbrain.xml',           category: 'china-politics' },
  { name: 'China Daily',  rss: 'http://www.chinadaily.com.cn/rss/china_rss.xml',        category: 'china-economy' }
  // { name: 'CGTN', rss: '<<최신 섹션 RSS 붙여넣기>>', category: 'china-international' }
];

/* -----------------------------------------------------------
 * 키워드/분류 유틸
 * ---------------------------------------------------------*/
const keywordCategories = {
  'hk-economy': ['hong kong economy','hk gdp','hong kong growth','hk inflation','hong kong employment','hang seng','hsi','hong kong dollar','hkd','hk property','hong kong real estate','hk retail','hong kong tourism','hk exports','hong kong imports'],
  'hk-finance': ['hong kong banking','hk financial','hkex','hong kong exchange','hk fintech','hong kong insurance','hk investment','hong kong funds','hong kong securities','hong kong ipo','hk listing','hong kong capital market'],
  'hk-politics': ['hong kong government','hk policy','legco','legislative council','hong kong law','hk politics','hong kong society','hong kong social','hong kong education','hk healthcare','hong kong housing','one country two systems'],
  'hk-trade': ['hong kong trade','hk logistics','hong kong port','hk shipping','hong kong customs','re-export','entrepot','trade hub','hong kong wto','free trade agreement'],
  'korea-hk': ['korea hong kong','korean companies hong kong','samsung hong kong','lg hong kong','sk hong kong','korean investment hong kong','korea hk trade','korean tourists hong kong','korea china trade','korean wave hong kong','k-pop hong kong'],
  'china-economy': ['china economy hong kong','mainland china hk','greater bay area','guangdong hong kong','shenzhen hong kong','china hong kong trade','rmb hkd','belt road hong kong','china financial hub','shanghai hong kong connect'],
  'global-economy': ['asia economy','asian financial crisis','asia trade','asian markets','us china trade war','asia pacific economy','asean economy','asian currencies','asian central banks','asia inflation','regional comprehensive economic partnership'],
  'global-trade': ['international trade','supply chain','global logistics','trade war','tariffs','world trade organization','free trade','trade agreements','global economic forum','trade disputes']
};

const calculateRelevanceScore = (text='') => {
  const t = text.toLowerCase();
  let score = 0;
  if (t.includes('hong kong') || t.includes('hk ')) score += 10;
  if (t.includes('hang seng') || t.includes('hkd')) score += 8;
  if (t.includes('economy') || t.includes('economic')) score += 5;
  if (t.includes('trade') || t.includes('finance')) score += 5;
  if (t.includes('korea') || t.includes('korean')) score += 7;
  if (t.includes('global') || t.includes('international')) score += 3;
  return score;
};

const getDetailedCategory = (text='') => {
  const t = text.toLowerCase();
  if (t.includes('hong kong') || t.includes('hk ')) {
    if (t.includes('economy') || t.includes('gdp') || t.includes('growth')) return 'hk-economy';
    if (t.includes('trade') || t.includes('export') || t.includes('import')) return 'hk-trade';
    if (t.includes('finance') || t.includes('bank') || t.includes('hkex')) return 'hk-finance';
    if (t.includes('property') || t.includes('real estate') || t.includes('housing')) return 'hk-property';
    if (t.includes('politics') || t.includes('government') || t.includes('policy')) return 'hk-politics';
    if (t.includes('society') || t.includes('social') || t.includes('education')) return 'hk-society';
    return 'hk-general';
  }
  if (t.includes('korea') || t.includes('korean')) {
    if (t.includes('hong kong') || t.includes('china')) return 'korea-hk-china';
    return 'korea-economy';
  }
  if (t.includes('china') || t.includes('chinese')) {
    if (t.includes('economy') || t.includes('economic')) return 'china-economy';
    if (t.includes('trade') || t.includes('tariff'))   return 'china-trade';
    if (t.includes('politics') || t.includes('policy')) return 'china-politics';
    return 'china-general';
  }
  if (t.includes('global') || t.includes('international')) {
    if (t.includes('economy') || t.includes('trade')) return 'global-economy';
    if (t.includes('politics') || t.includes('policy')) return 'global-politics';
    return 'global-general';
  }
  return 'general';
};

const determineRegion = (text='') => {
  const t = text.toLowerCase();
  if (t.includes('hong kong') || t.includes('hk ')) return 'hong-kong';
  if (t.includes('korea') || t.includes('korean'))   return 'korea';
  if (t.includes('china') || t.includes('chinese'))   return 'china';
  if (t.includes('asia') || t.includes('asian'))      return 'global';
  if (t.includes('global') || t.includes('international')) return 'global';
  return 'general';
};

const hasHKChinaConnection = (text='') =>
  ['hong kong','hk ','china','chinese','mainland','beijing','shanghai','guangdong','shenzhen','greater bay area','one belt one road']
    .some(k => text.toLowerCase().includes(k));

const hasAsiaRelevance = (text='') =>
  ['asia','asian','hong kong','china','korea','japan','singapore','taiwan','asean','asia pacific','far east']
    .some(k => text.toLowerCase().includes(k));

const getConnectionType = (text='') => {
  const t = text.toLowerCase();
  if (t.includes('trade') || t.includes('export') || t.includes('import')) return 'trade';
  if (t.includes('investment') || t.includes('fund') || t.includes('finance')) return 'investment';
  if (t.includes('technology') || t.includes('tech') || t.includes('innovation')) return 'technology';
  if (t.includes('culture') || t.includes('tourism') || t.includes('education')) return 'cultural';
  return 'economic';
};

const assessGlobalImpact = (text='') =>
  ['trade war','global recession','financial crisis','central bank','interest rate','inflation','supply chain','pandemic']
    .some(k => text.toLowerCase().includes(k)) ? 'high' : 'medium';

const findMatchingKeywords = (text='') => {
  const t = text.toLowerCase();
  const matched = [];
  for (const arr of Object.values(keywordCategories)) {
    for (const kw of arr) if (t.includes(kw.toLowerCase())) matched.push(kw);
  }
  return [...new Set(matched)];
};

const resolveUrl = (link, baseUrl) => {
  if (!link) return baseUrl;
  if (link.startsWith('http')) return link;
  try { return new URL(link, baseUrl).href; } catch { return baseUrl; }
};

const deduplicateAndSort = (articles) => {
  const unique = articles.filter((a, i, self) => i === self.findIndex(x => x.url === a.url));
  const priorityScore = { high: 3, medium: 2, low: 1 };
  return unique.sort((a, b) => {
    const ap = priorityScore[a.priority] || 1;
    const bp = priorityScore[b.priority] || 1;
    if (ap !== bp) return bp - ap;
    const ar = a.relevanceScore || 0;
    const br = b.relevanceScore || 0;
    if (ar !== br) return br - ar;
    return (new Date(b.publishedAt).getTime() || 0) - (new Date(a.publishedAt).getTime() || 0);
  });
};

const logCategoryDistribution = (articles) => {
  const map = {};
  articles.forEach(a => { map[a.category] = (map[a.category] || 0) + 1; });
  Object.entries(map).forEach(([k,v]) => console.log(`   ${k}: ${v}개`));
};

/* -----------------------------------------------------------
 * 수집기: RSS
 * ---------------------------------------------------------*/
async function collectHKSpecializedFeeds() {
  const articles = [];
  console.log('🇭🇰 홍콩 전문 RSS 피드 수집 중...');
  for (const feed of HK_SPECIALIZED_FEEDS) {
    try {
      console.log(`🔍 ${feed.name} 처리 중...`);
      const feedData = await parser.parseURL(feed.url);
      feedData.items.forEach(item => {
        const title = item.title || '';
        const content = item.contentSnippet || item.content || '';
        const full = `${title} ${content}`;
        const relevanceScore = calculateRelevanceScore(full);
        const cat = getDetailedCategory(full);
        articles.push({
          title,
          description: content.substring(0, 350) + (content.length > 350 ? '...' : ''),
          url: item.link || '',
          source: feed.name,
          publishedAt: new Date(item.pubDate || new Date()),
          category: cat,
          mainCategory: feed.category,
          priority: feed.priority,
          relevanceScore,
          keywords: findMatchingKeywords(full),
          region: determineRegion(full)
        });
      });
      console.log(`✅ ${feed.name}에서 ${feedData.items.length}개 항목 처리 완료`);
    } catch (e) {
      console.error(`❌ ${feed.name} 수집 오류:`, e.message);
    }
  }
  return articles;
}

async function collectKoreanNews() {
  const articles = [];
  console.log('🇰🇷 한국 뉴스 수집 중 (홍콩/중국 연결점 위주)...');
  for (const src of KOREA_NEWS_SOURCES) {
    try {
      console.log(`🔍 ${src.name} 처리 중...`);
      const feed = await parser.parseURL(src.rss);
      feed.items.forEach(item => {
        const title = item.title || '';
        const content = item.contentSnippet || item.content || '';
        const full = `${title} ${content}`;
        if (hasHKChinaConnection(full)) {
          const cat = getDetailedCategory(full);
          articles.push({
            title,
            description: content.substring(0, 300) + (content.length > 300 ? '...' : ''),
            url: item.link || '',
            source: src.name,
            publishedAt: new Date(item.pubDate || new Date()),
            category: cat,
            mainCategory: src.category,
            priority: 'medium',
            keywords: findMatchingKeywords(full),
            region: 'korea',
            connectionType: getConnectionType(full)
          });
        }
      });
      console.log(`✅ ${src.name}에서 ${feed.items.length}개 항목 처리 완료`);
    } catch (e) {
      console.error(`❌ ${src.name} 수집 오류:`, e.message);
    }
  }
  return articles;
}

async function collectGlobalEconomyNews() {
  const articles = [];
  console.log('🌍 세계경제 뉴스 수집 중...');
  for (const src of GLOBAL_ECONOMY_SOURCES) {
    try {
      console.log(`🔍 ${src.name} 처리 중...`);
      const feed = await parser.parseURL(src.rss);
      feed.items.forEach(item => {
        const title = item.title || '';
        const content = item.contentSnippet || item.content || '';
        const full = `${title} ${content}`;
        if (hasAsiaRelevance(full)) {
          const cat = getDetailedCategory(full);
          articles.push({
            title,
            description: content.substring(0, 300) + (content.length > 300 ? '...' : ''),
            url: item.link || '',
            source: src.name,
            publishedAt: new Date(item.pubDate || new Date()),
            category: cat,
            mainCategory: src.category,
            priority: 'high',
            keywords: findMatchingKeywords(full),
            region: 'global',
            globalImpact: assessGlobalImpact(full)
          });
        }
      });
      console.log(`✅ ${src.name}에서 ${feed.items.length}개 항목 처리 완료`);
    } catch (e) {
      console.error(`❌ ${src.name} 수집 오류:`, e.message);
    }
  }
  return articles;
}

async function collectChinaComprehensiveNews() {
  const articles = [];
  console.log('🇨🇳 중국 종합 뉴스 수집 중...');
  for (const src of CHINA_COMPREHENSIVE_SOURCES) {
    try {
      console.log(`🔍 ${src.name} 처리 중...`);
      const feed = await parser.parseURL(src.rss);
      feed.items.forEach(item => {
        const title = item.title || '';
        const content = item.contentSnippet || item.content || '';
        const full = `${title} ${content}`;
        const cat = getDetailedCategory(full);
        const relevanceScore = calculateRelevanceScore(full);
        articles.push({
          title,
          description: content.substring(0, 300) + (content.length > 300 ? '...' : ''),
          url: item.link || '',
          source: src.name,
          publishedAt: new Date(item.pubDate || new Date()),
          category: cat,
          mainCategory: src.category,
          priority: 'medium',
          relevanceScore,
          keywords: findMatchingKeywords(full),
          region: 'china'
        });
      });
      console.log(`✅ ${src.name}에서 ${feed.items.length}개 항목 처리 완료`);
    } catch (e) {
      console.error(`❌ ${src.name} 수집 오류:`, e.message);
    }
  }
  return articles;
}

/* -----------------------------------------------------------
 * 수집기: Reuters China HTML 스크래핑
 * ---------------------------------------------------------*/
async function collectReutersChinaScrape() {
  console.log('📰 Reuters China 스크래핑 수집 중...');
  const articles = [];

  try {
    const resp = await axios.get(REUTERS_CHINA_URL, {
      timeout: 15000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });

    const $ = cheerio.load(resp.data);

    // 1) 스토리 카드(일반)
    $('a[href^="/world/china/"]').each((i, el) => {
      const $a = $(el);
      const href = $a.attr('href');
      const title = $a.text().trim();

      if (!title || title.length < 8) return; // 잡음 제거
      const url = resolveUrl(href, REUTERS_CHINA_URL);

      // 설명/발행일 후보: 가까운 부모·형제의 <p>, <time>
      const parent = $a.closest('article, div');
      const desc = parent.find('p').first().text().trim() || '';
      const timeText = parent.find('time').first().attr('datetime') || parent.find('time').first().text().trim();
      const publishedAt = timeText ? new Date(timeText) : new Date();

      const full = `${title} ${desc}`;
      const cat = getDetailedCategory(full);
      const relevanceScore = calculateRelevanceScore(full);

      articles.push({
        title,
        description: desc.substring(0, 300) + (desc.length > 300 ? '...' : ''),
        url,
        source: 'Reuters China (scrape)',
        publishedAt,
        category: cat,
        mainCategory: 'china-news',
        priority: 'medium',
        relevanceScore,
        keywords: findMatchingKeywords(full),
        region: 'china'
      });
    });

    // 2) 백업 선택자: data-testid 헤딩(디자인 변경 대비)
    $('[data-testid="Heading"]').each((i, el) => {
      const $h = $(el);
      const title = $h.text().trim();
      const linkEl = $h.closest('a');
      const href = linkEl.attr('href');

      if (!href || !title || !href.startsWith('/world/china/')) return;
      const url = resolveUrl(href, REUTERS_CHINA_URL);

      const parent = $h.closest('article, div');
      const desc = parent.find('p').first().text().trim() || '';
      const timeText = parent.find('time').first().attr('datetime') || parent.find('time').first().text().trim();
      const publishedAt = timeText ? new Date(timeText) : new Date();

      const full = `${title} ${desc}`;
      const cat = getDetailedCategory(full);
      const relevanceScore = calculateRelevanceScore(full);

      articles.push({
        title,
        description: desc.substring(0, 300) + (desc.length > 300 ? '...' : ''),
        url,
        source: 'Reuters China (scrape)',
        publishedAt,
        category: cat,
        mainCategory: 'china-news',
        priority: 'medium',
        relevanceScore,
        keywords: findMatchingKeywords(full),
        region: 'china'
      });
    });

    console.log(`✅ Reuters China 스크래핑으로 ${articles.length}개 항목 수집`);
  } catch (e) {
    console.error('❌ Reuters China 스크래핑 오류:', e.message);
  }

  return articles;
}

/* -----------------------------------------------------------
 * 메인 수집
 * ---------------------------------------------------------*/
async function collectAllNews() {
  console.log('🚀 고급 뉴스 수집 시작...', new Date().toLocaleString());
  const all = [];
  try {
    // 1) 홍콩 전문
    all.push(...await collectHKSpecializedFeeds());

    // 2) Reuters China 스크래핑
    all.push(...await collectReutersChinaScrape());

    // 3) 한국
    all.push(...await collectKoreanNews());

    // 4) 세계경제
    all.push(...await collectGlobalEconomyNews());

    // 5) 중국 종합
    all.push(...await collectChinaComprehensiveNews());

    // 정리
    const finalArticles = deduplicateAndSort(all);
    newsDatabase = finalArticles.slice(0, 300);

    console.log(`✅ 총 ${finalArticles.length}개 기사 수집 완료 (우선순위 정렬)`);
    console.log('📊 카테고리별 분포:');
    logCategoryDistribution(finalArticles);
    console.log('='.repeat(60));
    return finalArticles;
  } catch (e) {
    console.error('❌ 뉴스 수집 중 오류:', e.message);
    return [];
  }
}

/* -----------------------------------------------------------
 * 트렌드
 * ---------------------------------------------------------*/
function getRecentTrends() {
  const last24h = new Date(Date.now() - 24*60*60*1000);
  const recent = newsDatabase.filter(a => new Date(a.publishedAt) > last24h);
  const freq = {};
  recent.forEach(a => (a.keywords||[]).forEach(k => { freq[k] = (freq[k]||0)+1; }));
  return Object.entries(freq).sort(([,a],[,b])=>b-a).slice(0,10).map(([keyword,count])=>({keyword,count}));
}

/* -----------------------------------------------------------
 * Express
 * ---------------------------------------------------------*/
app.use(cors({ origin: ['http://localhost:3000','http://127.0.0.1:3000'], credentials: true }));
app.use(express.static('public'));
app.use(express.json());

app.get('/api/news', (req, res) => {
  const { keywords, source, category, region, priority, connectionType } = req.query;
  let list = [...newsDatabase];
  if (keywords) {
    const arr = keywords.split(',').map(s => s.trim().toLowerCase());
    list = list.filter(a =>
      arr.some(k =>
        (a.title||'').toLowerCase().includes(k) ||
        (a.description||'').toLowerCase().includes(k) ||
        ((a.keywords||[]).some(x => x.toLowerCase().includes(k)))
      )
    );
  }
  if (source)        list = list.filter(a => (a.source||'').toLowerCase().includes(source.toLowerCase()));
  if (category)      list = list.filter(a => a.category === category);
  if (region)        list = list.filter(a => a.region === region);
  if (priority)      list = list.filter(a => a.priority === priority);
  if (connectionType)list = list.filter(a => a.connectionType === connectionType);

  res.json({ success:true, articles:list, lastUpdated:new Date().toISOString(), totalCount:list.length,
    filters:{ keywords, source, category, region, priority, connectionType } });
});

app.get('/api/categories', (req, res) => {
  const stats = { categories:{}, regions:{}, priorities:{}, connectionTypes:{}, sources:{} };
  newsDatabase.forEach(a => {
    stats.categories[a.category] = (stats.categories[a.category]||0)+1;
    if (a.region)         stats.regions[a.region] = (stats.regions[a.region]||0)+1;
    if (a.priority)       stats.priorities[a.priority] = (stats.priorities[a.priority]||0)+1;
    if (a.connectionType) stats.connectionTypes[a.connectionType] = (stats.connectionTypes[a.connectionType]||0)+1;
    if (a.source)         stats.sources[a.source] = (stats.sources[a.source]||0)+1;
  });
  res.json({ success:true, stats, total:newsDatabase.length });
});

app.get('/api/korea-hk', (req, res) => {
  const list = newsDatabase.filter(a =>
    a.region === 'korea' ||
    a.category === 'korea-hk-china' ||
    a.connectionType === 'trade' ||
    ((a.keywords||[]).some(k => k.toLowerCase().includes('korea')))
  );
  res.json({
    success:true,
    articles:list,
    totalCount:list.length,
    connectionTypes:{
      trade:list.filter(a => a.connectionType==='trade').length,
      investment:list.filter(a => a.connectionType==='investment').length,
      technology:list.filter(a => a.connectionType==='technology').length,
      cultural:list.filter(a => a.connectionType==='cultural').length
    }
  });
});

app.get('/api/hk-economy', (req, res) => {
  const list = newsDatabase.filter(a => (a.category||'').startsWith('hk-') || a.region === 'hong-kong');
  const breakdown = {};
  list.forEach(a => { breakdown[a.category]=(breakdown[a.category]||0)+1; });
  res.json({ success:true, articles:list, totalCount:list.length, categoryBreakdown:breakdown });
});

app.get('/api/global-impact', (req, res) => {
  const list = newsDatabase.filter(a =>
    a.region === 'global' ||
    ((a.mainCategory||'').includes('global')) ||
    a.globalImpact === 'high'
  );
  res.json({
    success:true,
    articles:list,
    totalCount:list.length,
    impactLevels:{
      high:list.filter(a => a.globalImpact==='high').length,
      medium:list.filter(a => a.globalImpact==='medium').length,
      low:list.filter(a => a.globalImpact==='low').length
    }
  });
});

app.get('/api/dashboard', (req, res) => {
  const summary = {
    totalArticles: newsDatabase.length,
    lastUpdate: new Date().toISOString(),
    topCategories: {}
  };
  const regions = {
    hongKong: newsDatabase.filter(a => a.region==='hong-kong').length,
    korea:    newsDatabase.filter(a => a.region==='korea').length,
    china:    newsDatabase.filter(a => a.region==='china').length,
    global:   newsDatabase.filter(a => a.region==='global').length
  };
  const priorities = {
    high:   newsDatabase.filter(a => a.priority==='high').length,
    medium: newsDatabase.filter(a => a.priority==='medium').length,
    low:    newsDatabase.filter(a => a.priority==='low').length
  };
  const catCount = {};
  newsDatabase.forEach(a => { catCount[a.category]=(catCount[a.category]||0)+1; });
  summary.topCategories = Object.entries(catCount).sort(([,a],[,b])=>b-a).slice(0,5)
    .reduce((o,[k,v]) => (o[k]=v,o), {});

  res.json({ success:true, dashboard:{ summary, regions, priorities, recentTrends:getRecentTrends() } });
});

app.post('/api/refresh', async (req, res) => {
  try {
    console.log('🔄 수동 새로고침 요청 받음');
    await collectAllNews();
    res.json({ success:true, message:'뉴스 업데이트 완료', articleCount:newsDatabase.length, timestamp:new Date().toISOString() });
  } catch (e) {
    console.error('❌ 수동 새로고침 오류:', e.message);
    res.status(500).json({ success:false, error:e.message });
  }
});

app.get('/api/test', (req, res) => {
  res.json({
    success:true,
    message:'고급 뉴스 수집기 API 연결 성공!',
    timestamp:new Date().toISOString(),
    totalArticles:newsDatabase.length,
    features:[
      '홍콩 중심 경제/정치/사회/무역 분석',
      '한국-홍콩 연결점 추적',
      '세계경제 영향도 분석',
      '우선순위 기반 정렬',
      '실시간 트렌드 분석',
      'Reuters China HTML 스크래핑'
    ]
  });
});

app.get('/', (req, res) => {
  res.send(`
    <h1>🗞️ 홍콩 중심 고급 뉴스 수집기 (Lite + Reuters Scrape)</h1>
    <ul>
      <li><a href="/api/news">/api/news</a></li>
      <li><a href="/api/korea-hk">/api/korea-hk</a></li>
      <li><a href="/api/hk-economy">/api/hk-economy</a></li>
      <li><a href="/api/global-impact">/api/global-impact</a></li>
      <li><a href="/api/dashboard">/api/dashboard</a></li>
      <li><a href="/api/categories">/api/categories</a></li>
      <li><a href="/api/test">/api/test</a></li>
    </ul>
    <button onclick="fetch('/api/refresh',{method:'POST'}).then(r=>r.json()).then(d=>alert(JSON.stringify(d,null,2)))">🔄 수동 새로고침</button>
  `);
});

/* -----------------------------------------------------------
 * 서버 시작
 * ---------------------------------------------------------*/
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

app.listen(PORT, HOST, async () => {
  console.log('='.repeat(70));
  console.log(`🌐 뉴스 수집기(Lite + Reuters Scrape) 시작 http://${HOST}:${PORT}`);
  console.log('='.repeat(70));
  await collectAllNews();
  cron.schedule('*/20 * * * *', async () => {
    console.log('⏰ 정기 뉴스 수집 시작...', new Date().toLocaleString());
    await collectAllNews();
  });
});
