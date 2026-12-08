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

export const BRAND_DICTIONARY = [
  { brandId: "starbucks", name: "스타벅스", category: "cafe", keywords: ["스타벅스", "starbucks", "스벅"] },
  { brandId: "twosome", name: "투썸플레이스", category: "cafe", keywords: ["투썸", "twosome"] },
  { brandId: "mega_coffee", name: "메가커피", category: "cafe", keywords: ["메가커피", "메가엠지씨"] },
  { brandId: "emart", name: "이마트", category: "hypermarket", keywords: ["이마트", "emart"] },
  { brandId: "gs25", name: "GS25", category: "convenience", keywords: ["gs25", "지에스25"] },
  { brandId: "cu", name: "CU", category: "convenience", keywords: ["cu", "씨유"] },
  { brandId: "coupang", name: "쿠팡", category: "online_mall", keywords: ["쿠팡", "coupang"] },
  { brandId: "baemin", name: "배달의민족", category: "delivery", keywords: ["배달의민족", "배민"] },
  { brandId: "shilla_hotel", name: "신라호텔", category: "hotel", keywords: ["신라호텔", "더파크뷰"] },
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
