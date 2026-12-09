// src/merchant.js

const CHOSUNG_LIST = [
  "ㄱ","ㄲ","ㄴ","ㄷ","ㄸ","ㄹ","ㅁ","ㅂ","ㅃ","ㅅ",
  "ㅆ","ㅇ","ㅈ","ㅉ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"
];

export function toChosung(text = "") {
  let result = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code >= 0 && code <= 11171) {
      result += CHOSUNG_LIST[Math.floor(code / 588)];
    } else {
      result += ch.toLowerCase();
    }
  }
  return result;
}

export const CATEGORY_LABELS = {
  all: "전체 가맹점",
  cafe: "카페",
  restaurant: "식당",
  convenience: "편의점",
  mart: "동네마트",
  hypermarket: "대형마트",
  department_store: "백화점·아울렛",
  gas: "주유·충전",
  transit: "택시·교통",
  online_mall: "온라인쇼핑",
  delivery: "배달",
  hospital: "병원",
  pharmacy: "약국",
  academy: "학원·교육",
  travel: "항공·면세·여행",
  hotel: "호텔·다이닝",
  airport_lounge: "공항 라운지",
  overseas: "해외 결제",
  telecom: "통신",
  ott: "구독·디지털",
  utility: "공과금",
};

export function getCategoryLabel(catId) {
  return CATEGORY_LABELS[catId] || catId || "기타";
}

// 하이픈·공백·언더바 및 흔한 AI 파싱 오타를 표준 ID로 통합
const BRAND_ALIASES = {
  shinssegaedutyfree: "shinsegaedutyfree",
  shinsegae_dutyfree: "shinsegaedutyfree",
  shilla_dutyfree: "shilladutyfree",
  lotte_dutyfree: "lottedutyfree",
  korean_air: "koreanair",
  asiana: "asianaair",
  asiana_air: "asianaair",
  asianair: "asianaair",
  jin_air: "jinair",
  jeju_air: "jejuair",
  hana_tour: "hanatour",
  hotels_com: "hotelscom",
  ssg: "ssgcom",
  ssg_com: "ssgcom",
  lotte_on: "lotteon",
  the_hyundai: "thehyundai",
  thehyundai_com: "thehyundai",
  lotte_department: "lotte_department",
  lottedepartment: "lotte_department",
  shinsegae_department: "shinsegae_department",
  shinsegaedepartment: "shinsegae_department",
  hyundai_department: "hyundai_department",
  hyundaidepartment: "hyundai_department",
  shinsegae_simon: "shinsegae_simon",
  shinsegaesimon: "shinsegae_simon",
  hyundai_premium_outlet: "hyundai_premium_outlet",
  hyundaipremiumoutlet: "hyundai_premium_outlet",
  lotte_premium_outlet: "lotte_premium_outlet",
  lottepremiumoutlet: "lotte_premium_outlet",
  emart_traders: "traders",
  lotte_mart: "lottemart",
  sk_energy: "sk_energy",
  skenergy: "sk_energy",
  gs_caltex: "gscaltex",
  s_oil: "soil",
  hd_oilbank: "hd_oilbank",
  hdoilbank: "hd_oilbank",
  hyundai_oilbank: "hd_oilbank",
  altteul_gas: "altteul_oil",
  disney_plus: "disneyplus",
  youtube_premium: "youtube",
  kakao_t: "kakaot",
  kakaotaxi: "kakaot",
  uber_taxi: "ut",
  baedal_minjok: "baemin",
  baedalminjok: "baemin",
  mega_coffee: "mega_coffee",
  megacoffee: "mega_coffee",
  twosome_place: "twosome",
  olive_young: "oliveyoung",
  seven_eleven: "seveneleven",
  emart_24: "emart24",
  market_kurly: "kurly",
};

export function normalizeBrandId(rawId = "") {
  const cleaned = String(rawId || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!cleaned) return "";
  if (BRAND_ALIASES[cleaned]) return BRAND_ALIASES[cleaned];
  const compact = cleaned.replace(/_/g, "");
  if (BRAND_ALIASES[compact]) return BRAND_ALIASES[compact];
  return cleaned;
}

// priority: 홈 화면 기본 노출 우선순위 (높을수록 오프라인/고빈도 생활 제휴처)
export const BRAND_DICTIONARY = [
  // 카페
  { brandId: "starbucks", name: "스타벅스", category: "cafe", priority: 100, keywords: ["스타벅스", "starbucks", "스벅"] },
  { brandId: "twosome", name: "투썸플레이스", category: "cafe", priority: 85, keywords: ["투썸", "twosome"] },
  { brandId: "mega_coffee", name: "메가커피", category: "cafe", priority: 85, keywords: ["메가커피", "메가엠지씨"] },
  { brandId: "ediya", name: "이디야커피", category: "cafe", priority: 80, keywords: ["이디야", "ediya"] },
  { brandId: "compose", name: "컴포즈커피", category: "cafe", priority: 80, keywords: ["컴포즈", "compose"] },
  { brandId: "paulbassett", name: "폴바셋", category: "cafe", priority: 75, keywords: ["폴바셋", "paulbassett"] },
  { brandId: "parisbaguette", name: "파리바게뜨", category: "cafe", priority: 80, keywords: ["파리바게뜨", "파바"] },
  { brandId: "touslesjours", name: "뚜레쥬르", category: "cafe", priority: 75, keywords: ["뚜레쥬르"] },

  // 편의점·드럭스토어
  { brandId: "gs25", name: "GS25", category: "convenience", priority: 95, keywords: ["gs25", "지에스25"] },
  { brandId: "cu", name: "CU", category: "convenience", priority: 95, keywords: ["cu", "씨유"] },
  { brandId: "seveneleven", name: "세븐일레븐", category: "convenience", priority: 85, keywords: ["세븐일레븐", "7-eleven"] },
  { brandId: "emart24", name: "이마트24", category: "convenience", priority: 80, keywords: ["이마트24", "emart24"] },
  { brandId: "oliveyoung", name: "올리브영", category: "mart", priority: 85, keywords: ["올리브영", "oliveyoung"] },
  { brandId: "daiso", name: "다이소", category: "mart", priority: 85, keywords: ["다이소", "daiso"] },

  // 대형마트·창고형
  { brandId: "emart", name: "이마트", category: "hypermarket", priority: 94, keywords: ["이마트", "emart"] },
  { brandId: "traders", name: "트레이더스", category: "hypermarket", priority: 82, keywords: ["트레이더스", "traders"] },
  { brandId: "homeplus", name: "홈플러스", category: "hypermarket", priority: 84, keywords: ["홈플러스", "homeplus"] },
  { brandId: "lottemart", name: "롯데마트", category: "hypermarket", priority: 84, keywords: ["롯데마트", "lottemart"] },
  { brandId: "costco", name: "코스트코", category: "hypermarket", priority: 82, keywords: ["코스트코", "costco"] },

  // 주유
  { brandId: "sk_energy", name: "SK에너지", category: "gas", priority: 88, keywords: ["sk에너지", "sk주유소", "sk-energy"] },
  { brandId: "gscaltex", name: "GS칼텍스", category: "gas", priority: 88, keywords: ["gs칼텍스", "gscaltex"] },
  { brandId: "soil", name: "S-Oil", category: "gas", priority: 86, keywords: ["s-oil", "에쓰오일", "soil"] },
  { brandId: "hd_oilbank", name: "HD현대오일뱅크", category: "gas", priority: 86, keywords: ["현대오일뱅크", "오일뱅크", "hd-oilbank"] },
  { brandId: "altteul_oil", name: "알뜰주유소", category: "gas", priority: 82, keywords: ["알뜰주유소"] },

  // 택시·교통
  { brandId: "kakaot", name: "카카오T", category: "transit", priority: 92, keywords: ["카카오t", "카카오택시", "kakaot"] },
  { brandId: "ut", name: "우버택시(UT)", category: "transit", priority: 85, keywords: ["우티", "우버택시", "ut"] },
  { brandId: "taxi", name: "일반 택시", category: "transit", priority: 86, keywords: ["택시", "taxi"] },

  // 온라인쇼핑·배달
  { brandId: "coupang", name: "쿠팡", category: "online_mall", priority: 90, keywords: ["쿠팡", "coupang"] },
  { brandId: "baemin", name: "배달의민족", category: "delivery", priority: 88, keywords: ["배달의민족", "배민", "baemin"] },
  { brandId: "yogiyo", name: "요기요", category: "delivery", priority: 78, keywords: ["요기요", "yogiyo"] },
  { brandId: "coupangeats", name: "쿠팡이츠", category: "delivery", priority: 80, keywords: ["쿠팡이츠", "coupangeats"] },
  { brandId: "kurly", name: "컬리", category: "online_mall", priority: 76, keywords: ["컬리", "마켓컬리", "kurly"] },
  { brandId: "ssgcom", name: "SSG.COM", category: "online_mall", priority: 76, keywords: ["쓱닷컴", "ssg", "ssgcom"] },
  { brandId: "lotteon", name: "롯데ON", category: "online_mall", priority: 72, keywords: ["롯데온", "lotteon"] },
  { brandId: "thehyundai", name: "더현대닷컴", category: "online_mall", priority: 70, keywords: ["더현대닷컴", "더현대하이", "thehyundai"] },
  { brandId: "naver_shopping", name: "네이버쇼핑", category: "online_mall", priority: 84, keywords: ["네이버쇼핑", "스마트스토어"] },
  { brandId: "gmarket", name: "G마켓", category: "online_mall", priority: 74, keywords: ["지마켓", "gmarket"] },
  { brandId: "11st", name: "11번가", category: "online_mall", priority: 72, keywords: ["11번가", "십일번가"] },

  // 백화점·아울렛
  { brandId: "lotte_department", name: "롯데백화점", category: "department_store", priority: 74, keywords: ["롯데백화점"] },
  { brandId: "shinsegae_department", name: "신세계백화점", category: "department_store", priority: 74, keywords: ["신세계백화점"] },
  { brandId: "hyundai_department", name: "현대백화점", category: "department_store", priority: 74, keywords: ["현대백화점", "더현대"] },
  { brandId: "shinsegae_simon", name: "신세계아울렛", category: "department_store", priority: 64, keywords: ["신세계사이먼", "신세계아울렛"] },
  { brandId: "hyundai_premium_outlet", name: "현대프리미엄아울렛", category: "department_store", priority: 64, keywords: ["현대프리미엄", "현대아울렛"] },
  { brandId: "lotte_premium_outlet", name: "롯데프리미엄아울렛", category: "department_store", priority: 64, keywords: ["롯데프리미엄", "롯데아울렛"] },

  // 항공·면세·여행·호텔
  { brandId: "koreanair", name: "대한항공", category: "travel", priority: 55, keywords: ["대한항공", "koreanair"] },
  { brandId: "asianaair", name: "아시아나항공", category: "travel", priority: 54, keywords: ["아시아나", "asiana"] },
  { brandId: "jinair", name: "진에어", category: "travel", priority: 52, keywords: ["진에어", "jinair"] },
  { brandId: "jejuair", name: "제주항공", category: "travel", priority: 52, keywords: ["제주항공", "jejuair"] },
  { brandId: "shilladutyfree", name: "신라면세점", category: "travel", priority: 50, keywords: ["신라면세점"] },
  { brandId: "lottedutyfree", name: "롯데면세점", category: "travel", priority: 50, keywords: ["롯데면세점"] },
  { brandId: "shinsegaedutyfree", name: "신세계면세점", category: "travel", priority: 50, keywords: ["신세계면세점"] },
  { brandId: "hanatour", name: "하나투어", category: "travel", priority: 48, keywords: ["하나투어", "hanatour"] },
  { brandId: "agoda", name: "아고다", category: "travel", priority: 48, keywords: ["아고다", "agoda"] },
  { brandId: "expedia", name: "익스피디아", category: "travel", priority: 46, keywords: ["익스피디아", "expedia"] },
  { brandId: "hotelscom", name: "호텔스닷컴", category: "travel", priority: 46, keywords: ["호텔스닷컴", "hotelscom"] },
  { brandId: "shilla_hotel", name: "제휴 호텔 다이닝", category: "hotel", priority: 45, keywords: ["신라호텔", "호텔다이닝", "더파크뷰"] },

  // OTT·음원 (자동납부 전용이므로 홈 기본 노출 후순위)
  { brandId: "netflix", name: "넷플릭스", category: "ott", priority: 20, keywords: ["넷플릭스", "netflix"] },
  { brandId: "disneyplus", name: "디즈니+", category: "ott", priority: 20, keywords: ["디즈니플러스", "디즈니+", "disneyplus"] },
  { brandId: "youtube", name: "유튜브 프리미엄", category: "ott", priority: 20, keywords: ["유튜브", "youtube"] },
  { brandId: "wavve", name: "웨이브", category: "ott", priority: 18, keywords: ["웨이브", "wavve"] },
  { brandId: "tving", name: "티빙", category: "ott", priority: 18, keywords: ["티빙", "tving"] },
  { brandId: "melon", name: "멜론", category: "ott", priority: 15, keywords: ["멜론", "melon"] },
  { brandId: "genie", name: "지니뮤직", category: "ott", priority: 15, keywords: ["지니", "genie"] },
  { brandId: "flo", name: "FLO", category: "ott", priority: 15, keywords: ["플로", "flo"] },
  { brandId: "spotify", name: "스포티파이", category: "ott", priority: 15, keywords: ["스포티파이", "spotify"] },
];

export const CORE_CATEGORIES = [
  { id: "cafe", label: "카페" },
  { id: "restaurant", label: "식당" },
  { id: "convenience", label: "편의점" },
  { id: "mart", label: "동네마트" },
  { id: "hypermarket", label: "대형마트" },
  { id: "gas", label: "주유" },
  { id: "online_mall", label: "온라인" },
  { id: "delivery", label: "배달" },
];

const KAKAO_CODE_TO_CATEGORY = {
  CE7: "cafe",
  FD6: "restaurant",
  CS2: "convenience",
  MT1: "hypermarket",
  OL7: "gas",
  HP8: "hospital",
  PM9: "pharmacy",
};

const SHOP_IN_SHOP_KEYWORDS = ["백화점", "이마트", "홈플러스", "롯데마트", "아울렛", "역사", "휴게소", "공항"];

/** 브랜드 ID를 한글 표시명·카테고리·우선순위로 해석 */
export function resolveBrandInfo(rawBrandId, customLabelMap = {}, fallbackCategory = "all") {
  const normId = normalizeBrandId(rawBrandId);
  const dict = BRAND_DICTIONARY.find((b) => b.brandId === normId);
  if (dict) {
    return {
      brandId: dict.brandId,
      name: customLabelMap[normId] || customLabelMap[rawBrandId] || dict.name,
      category: dict.category,
      priority: dict.priority ?? 50,
    };
  }
  const label = customLabelMap[normId] || customLabelMap[rawBrandId] || rawBrandId;
  return {
    brandId: normId || rawBrandId,
    name: label,
    category: fallbackCategory || "all",
    priority: fallbackCategory === "ott" ? 15 : 40,
  };
}

export function normalizeMerchant({ placeName, addressName = "", kakaoCategoryCode = "", fallbackCategory = "all" }) {
  const lower = (placeName || "").toLowerCase();
  const matched = BRAND_DICTIONARY.find((b) =>
    b.keywords.some((kw) => lower.includes(kw.toLowerCase()))
  );

  const combinedText = `${placeName} ${addressName}`;
  const isShopInShop = SHOP_IN_SHOP_KEYWORDS.some((kw) => combinedText.includes(kw));

  return {
    displayName: placeName,
    brandId: matched ? matched.brandId : `custom_${lower.replace(/\s+/g, "_")}`,
    category: matched
      ? matched.category
      : KAKAO_CODE_TO_CATEGORY[kakaoCategoryCode] || fallbackCategory,
    isShopInShop,
  };
}

export function searchBrands(query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return [];
  const qChosung = toChosung(q);

  return BRAND_DICTIONARY.filter((b) => {
    const nameLower = b.name.toLowerCase();
    const nameChosung = toChosung(b.name);
    return (
      nameLower.includes(q) ||
      nameChosung.includes(qChosung) ||
      b.keywords.some((kw) => kw.toLowerCase().includes(q))
    );
  });
}
