// src/store.js
import { normalizeBrandId } from "./merchant.js";

const STORAGE_KEY = "igeollo_store_v1_1";

// 하나카드 JADE Classic은 공식 상품설명서(2026.07 심의필) 약관 기준으로 반영
const DEFAULT_STORE = {
  userSettings: {
    mileage_value_krw: { korean_air: 15, asiana: 14, default: 15 },
    default_opportunity_cost_threshold_percent: 3.0,
    active_pay_methods: ["samsung_pay", "naver_pay", "toss_pay", "toss_facepay"],
    gps_auto_detect: true,
  },
  cardCatalogs: [
    {
      card_id: "hana_jade_classic",
      issuer: "하나카드",
      card_name: "JADE Classic",
      card_type: "credit",
      prev_month_tiers: [
        { tier_index: 0, min_spend: 0, total_monthly_limit: null },
        { tier_index: 1, min_spend: 500000, total_monthly_limit: null },
      ],
      benefits: [
        {
          benefit_id: "b_jade_base",
          title: "국내외 전 가맹점 기본 적립 1%",
          match_brands: null,
          match_categories: ["all"],
          reward_type: "points",
          rate_percent: 1.0,
          monthly_limit_krw: null,
          required_tier_index: 0,
          stackable_with_pay_promo: true,
          exclusions: ["국세·지방세·공과금·아파트관리비·4대보험·상품권·선불충전·무이자할부 제외"],
        },
        {
          benefit_id: "b_jade_special_15",
          title: "특별 적립 1.5% (해외·항공·면세·여행·온라인몰)",
          match_brands: [
            "koreanair", "asianaair", "jinair", "jejuair",
            "shilladutyfree", "lottedutyfree", "shinsegaedutyfree",
            "hanatour", "agoda", "expedia", "hotelscom",
            "coupang", "kurly", "ssgcom", "lotteon", "thehyundai",
          ],
          match_categories: ["overseas", "travel", "online_mall"],
          reward_type: "points",
          rate_percent: 1.5,
          monthly_limit_krw: 100000,
          required_tier_index: 1,
          exclusions: ["공식 앱·홈페이지 결제 한정(오픈마켓·경유 결제 제외, 특별적립 월 통합 10만 한도)"],
        },
        {
          benefit_id: "b_jade_special_12",
          title: "특별 적립 1.2% (백화점·아울렛·마트·주유)",
          match_brands: [
            "lotte_department", "shinsegae_department", "hyundai_department",
            "shinsegae_simon", "hyundai_premium_outlet", "lotte_premium_outlet",
            "emart", "traders", "homeplus", "lottemart",
            "sk_energy", "gscaltex", "soil", "hd_oilbank", "altteul_oil",
          ],
          match_categories: ["department_store", "hypermarket", "gas"],
          reward_type: "points",
          rate_percent: 1.2,
          monthly_limit_krw: 100000,
          required_tier_index: 1,
          exclusions: ["오프라인 결제 한정, 임대·상설매장 및 롯데마트맥스 제외(특별적립 월 통합 10만 한도)"],
        },
        {
          benefit_id: "b_jade_starbucks",
          title: "스타벅스 50% 하나머니 적립",
          match_brands: ["starbucks"],
          match_categories: ["cafe"],
          reward_type: "points",
          rate_percent: 50.0,
          monthly_limit_krw: 5000,
          required_tier_index: 1,
          exclusions: ["오프라인·공식앱 한정, 배달앱·백화점·마트·역사 등 대형시설물 입점매장 제외"],
        },
        {
          benefit_id: "b_jade_taxi",
          title: "택시(카카오T·UT) 50% 하나머니 적립",
          match_brands: ["taxi", "kakaot", "ut"],
          match_categories: ["transit"],
          reward_type: "points",
          rate_percent: 50.0,
          monthly_limit_krw: 5000,
          required_tier_index: 1,
          exclusions: ["공식 앱·홈페이지 택시 결제 한정(대리·퀵·주차·기차 제외)"],
        },
        {
          benefit_id: "b_jade_ott",
          title: "디지털 컨텐츠 자동납부 50% 적립",
          match_brands: ["netflix", "disneyplus", "youtube", "wavve", "tving", "melon", "genie", "flo", "spotify"],
          match_categories: ["ott"],
          reward_type: "points",
          rate_percent: 50.0,
          monthly_limit_krw: 10000,
          required_tier_index: 1,
          exclusions: ["자동납부 한정(인앱결제·간편결제·개별결제·충전 제외)"],
        },
      ],
      vouchers: [
        {
          voucher_id: "v_hotel",
          title: "호텔 다이닝 10만원 현장할인 (5택1)",
          match_brands: ["shilla_hotel"],
          match_categories: ["hotel"],
          value_krw: 100000,
          min_tx_amount: 100000,
          annual_count_limit: 1,
        },
      ],
      brand_labels: {},
      review_flags: [
        "특별적립(1.5%/1.2%)은 월 통합 10만 하나머니 한도 합산 적용",
        "공항 라운지(THE LOUNGE)는 본인·가족·동반자 통합 연 3회·일 3회 제공",
        "신세계상품권·SK주유권·배민상품권 바우처 선택 시 기프티콘 탭에 등록하여 관리 권장",
      ],
    },
  ],
  userCardStates: [
    {
      card_id: "hana_jade_classic",
      owner_type: "primary",
      shared_limit_group_id: "grp_jade",
      limit_sharing_mode: "pooled",
      achieved_tier_index: 1,
      used_total_discount_krw: 0,
      used_by_benefit: {},
      used_vouchers: { v_hotel: { used_count: 0, expires_at: "2027-02-28" } },
      spend_goal_boost: {
        is_active: false,
        goal_label: "2차년도 바우처 600만원 실적",
        remaining_spend_krw: 100000,
        reward_value_krw: 100000,
        deadline: "2027-02-28",
      },
      last_synced_at: new Date().toISOString(),
    },
  ],
  userGifticons: [],
  userLocalCurrencies: [
    {
      currency_id: "suncheon_love",
      name: "순천사랑상품권",
      region_code: "46150",
      pre_discount_rate: 10.0,
      payback_event_rate: 0.0,
      payback_event_end_date: null,
      estimated_balance_krw: 250000,
      always_exhaust_monthly: false,
      opportunity_cost_threshold_percent: 3.0,
      excluded_categories: ["hypermarket", "department_store", "online_mall"],
      excluded_brands: ["emart", "homeplus", "lottemart", "coupang"],
    },
  ],
  userPayPromos: [
    {
      promo_id: "promo_toss_facepay",
      pay_method: "toss_facepay",
      title: "토스 페이스페이 20% 적립",
      is_active: true,
      rate_percent: 20.0,
      flat_discount_krw: 0,
      min_tx_amount: 0,
      max_discount_per_tx: 2000,
      daily_limit_krw: 2000,
      monthly_limit_krw: 60000,
      used_today_krw: 0,
      used_month_krw: 0,
      expires_at: "2026-12-31",
      excluded_categories: ["online_mall"],
      linked_card_id: "hana_jade_classic",
      stackable_with_card: true,
    },
  ],
};

export function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : structuredClone(DEFAULT_STORE);
  } catch {
    return structuredClone(DEFAULT_STORE);
  }
}

export function saveStore(store) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

export function resetStore() {
  const fresh = structuredClone(DEFAULT_STORE);
  saveStore(fresh);
  return fresh;
}

export function addGifticon(store, gf) {
  const newItem = {
    gifticon_id: `gf_${Date.now()}`,
    brand_id: normalizeBrandId(gf.brand_id || "custom") || "custom",
    brand_name: gf.brand_name || "기타 브랜드",
    item_name: gf.item_name || "모바일 교환권",
    coupon_type: gf.coupon_type === "amount_voucher" ? "amount_voucher" : "item_exchange",
    face_value_krw: gf.face_value_krw ? Number(gf.face_value_krw) : null,
    remaining_balance_krw: gf.face_value_krw ? Number(gf.face_value_krw) : null,
    expires_at: gf.expires_at || null,
    barcode: gf.barcode || null,
    status: "active",
  };
  store.userGifticons.unshift(newItem);
  saveStore(store);
  return newItem;
}

export function deleteGifticon(store, gifticonId) {
  store.userGifticons = store.userGifticons.filter((g) => g.gifticon_id !== gifticonId);
  saveStore(store);
}

export function markGifticonUsed(store, gifticonId) {
  const target = store.userGifticons.find((g) => g.gifticon_id === gifticonId);
  if (target) {
    target.status = "used";
    target.remaining_balance_krw = 0;
  }
  saveStore(store);
}

function normalizeParsedBrandLabels(rawLabels) {
  const map = {};
  if (Array.isArray(rawLabels)) {
    for (const item of rawLabels) {
      if (item?.brand_id && item?.label) {
        map[normalizeBrandId(item.brand_id)] = String(item.label).trim();
      }
    }
  } else if (rawLabels && typeof rawLabels === "object") {
    for (const [k, v] of Object.entries(rawLabels)) {
      if (v) map[normalizeBrandId(k)] = String(v).trim();
    }
  }
  return map;
}

export function addParsedCard(store, parsedCard, { replaceCardId = null } = {}) {
  const cardId = replaceCardId || `card_${Date.now()}`;
  const tiers =
    Array.isArray(parsedCard.prev_month_tiers) && parsedCard.prev_month_tiers.length
      ? parsedCard.prev_month_tiers
      : [{ tier_index: 0, min_spend: 0, total_monthly_limit: null }];

  const benefits = (Array.isArray(parsedCard.benefits) ? parsedCard.benefits : []).map((b, idx) => ({
    ...b,
    benefit_id: b.benefit_id || `b_${Date.now()}_${idx}`,
    match_brands: Array.isArray(b.match_brands)
      ? b.match_brands.map((id) => normalizeBrandId(id)).filter(Boolean)
      : null,
    exclusions: Array.isArray(b.exclusions) ? b.exclusions : [],
  }));

  const vouchers = (Array.isArray(parsedCard.vouchers) ? parsedCard.vouchers : []).map((v, idx) => ({
    ...v,
    voucher_id: v.voucher_id || `v_${Date.now()}_${idx}`,
    match_brands: Array.isArray(v.match_brands)
      ? v.match_brands.map((id) => normalizeBrandId(id)).filter(Boolean)
      : null,
  }));

  const catalog = {
    card_id: cardId,
    issuer: parsedCard.issuer || "카드사",
    card_name: parsedCard.card_name || "신규 카드",
    card_type: parsedCard.card_type || "credit",
    prev_month_tiers: tiers,
    benefits,
    vouchers,
    brand_labels: normalizeParsedBrandLabels(parsedCard.brand_labels),
    review_flags: Array.isArray(parsedCard.review_flags) ? parsedCard.review_flags : [],
    raw_parsed_at: new Date().toISOString(),
  };

  const defaultTier = tiers.some((t) => t.tier_index === 1) ? 1 : tiers[0].tier_index;

  if (replaceCardId) {
    const catIdx = store.cardCatalogs.findIndex((c) => c.card_id === replaceCardId);
    if (catIdx >= 0) store.cardCatalogs[catIdx] = catalog;
    else store.cardCatalogs.unshift(catalog);

    const st = store.userCardStates.find((s) => s.card_id === replaceCardId);
    if (st) {
      st.achieved_tier_index = defaultTier;
      st.last_synced_at = new Date().toISOString();
    } else {
      store.userCardStates.unshift({
        card_id: cardId,
        owner_type: "primary",
        achieved_tier_index: defaultTier,
        used_total_discount_krw: 0,
        used_by_benefit: {},
        used_vouchers: {},
        spend_goal_boost: {
          is_active: false,
          goal_label: "실적 채우기 목표",
          remaining_spend_krw: 100000,
          reward_value_krw: 10000,
          deadline: "2027-12-31",
        },
        last_synced_at: new Date().toISOString(),
      });
    }
  } else {
    store.cardCatalogs.unshift(catalog);
    store.userCardStates.unshift({
      card_id: cardId,
      owner_type: "primary",
      achieved_tier_index: defaultTier,
      used_total_discount_krw: 0,
      used_by_benefit: {},
      used_vouchers: {},
      spend_goal_boost: {
        is_active: false,
        goal_label: "실적 채우기 목표",
        remaining_spend_krw: 100000,
        reward_value_krw: 10000,
        deadline: "2027-12-31",
      },
      last_synced_at: new Date().toISOString(),
    });
  }

  saveStore(store);
  return catalog;
}

export function updateCardCatalog(store, cardId, updater) {
  const cat = store.cardCatalogs.find((c) => c.card_id === cardId);
  if (!cat) return null;
  updater(cat);
  saveStore(store);
  return cat;
}

export function updateCardState(store, cardId, updater) {
  const st = store.userCardStates.find((s) => s.card_id === cardId);
  if (!st) return null;
  updater(st);
  st.last_synced_at = new Date().toISOString();
  saveStore(store);
  return st;
}

export function deleteCard(store, cardId) {
  store.cardCatalogs = store.cardCatalogs.filter((c) => c.card_id !== cardId);
  store.userCardStates = store.userCardStates.filter((s) => s.card_id !== cardId);
  saveStore(store);
}

export function recordPaymentComplete(store, option, amountKrw) {
  if (!amountKrw || amountKrw <= 0) return;

  if (option.type === "card") {
    const state = store.userCardStates.find((s) => s.card_id === option.id);
    if (!state) return;
    state.used_total_discount_krw = (state.used_total_discount_krw || 0) + (option.directSavingsKrw || 0);
    if (option.matchedBenefitId) {
      if (!state.used_by_benefit) state.used_by_benefit = {};
      if (!state.used_by_benefit[option.matchedBenefitId]) {
        state.used_by_benefit[option.matchedBenefitId] = { used_krw: 0, used_count: 0 };
      }
      state.used_by_benefit[option.matchedBenefitId].used_krw += option.directSavingsKrw || 0;
      state.used_by_benefit[option.matchedBenefitId].used_count += 1;
    }
    if (state.spend_goal_boost?.is_active) {
      state.spend_goal_boost.remaining_spend_krw = Math.max(
        0,
        state.spend_goal_boost.remaining_spend_krw - amountKrw
      );
      if (state.spend_goal_boost.remaining_spend_krw === 0) {
        state.spend_goal_boost.is_active = false;
      }
    }
    state.last_synced_at = new Date().toISOString();
  } else if (option.type === "local_currency") {
    const lc = store.userLocalCurrencies.find((c) => c.currency_id === option.id);
    if (lc && lc.estimated_balance_krw != null) {
      lc.estimated_balance_krw = Math.max(0, lc.estimated_balance_krw - amountKrw);
    }
  } else if (option.type === "pay_promo") {
    const p = store.userPayPromos.find((x) => x.promo_id === option.id);
    if (p) {
      const used = Math.min(amountKrw * (p.rate_percent / 100), p.max_discount_per_tx ?? Infinity);
      p.used_today_krw = (p.used_today_krw || 0) + Math.round(used);
      p.used_month_krw = (p.used_month_krw || 0) + Math.round(used);
    }
  }
  saveStore(store);
}
