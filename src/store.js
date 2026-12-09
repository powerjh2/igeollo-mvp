// src/store.js
const STORAGE_KEY = "igeollo_store_v1_1";

// [검증 필요] 초기 카드 혜택 수치는 MVP 동작 검증용 예시값입니다.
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
      prev_month_tiers: [
        { tier_index: 0, min_spend: 0, total_monthly_limit: null },
        { tier_index: 1, min_spend: 500000, total_monthly_limit: 100000 },
      ],
      benefits: [
        {
          benefit_id: "b_base",
          title: "기본 적립(예시 1%)",
          match_brands: null,
          match_categories: ["all"],
          reward_type: "points",
          rate_percent: 1.0,
          required_tier_index: 0,
          stackable_with_pay_promo: true,
          exclusions: ["세금·공과금·상품권 제외"],
        },
        {
          benefit_id: "b_sbux",
          title: "스타벅스 특화 할인(예시 20%)",
          match_brands: ["starbucks"],
          match_categories: ["cafe"],
          reward_type: "discount",
          rate_percent: 20.0,
          min_tx_amount: 10000,
          monthly_limit_krw: 5000,
          required_tier_index: 1,
          exclusions: ["백화점·마트·역사 입점 매장 제외"],
        },
      ],
      vouchers: [
        {
          voucher_id: "v_hotel",
          title: "호텔 다이닝 10만 원 현장할인",
          match_brands: ["shilla_hotel"],
          match_categories: ["hotel"],
          value_krw: 100000,
          min_tx_amount: 100000,
          annual_count_limit: 1,
        },
      ],
    },
    {
      card_id: "card_daily_cafe",
      issuer: "생활카드",
      card_name: "데일리 5% 카드(예시)",
      prev_month_tiers: [{ tier_index: 0, min_spend: 0, total_monthly_limit: 20000 }],
      benefits: [
        {
          benefit_id: "b_cafe_5",
          title: "카페 업종 5% 할인(예시)",
          match_brands: null,
          match_categories: ["cafe"],
          reward_type: "discount",
          rate_percent: 5.0,
          monthly_limit_krw: 10000,
          required_tier_index: 0,
          exclusions: ["백화점·대형마트 입점 매장 제외"],
        },
      ],
      vouchers: [],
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
        goal_label: "2차년도 바우처 600만 원 실적",
        remaining_spend_krw: 100000,
        reward_value_krw: 100000,
        deadline: "2027-02-28",
      },
      last_synced_at: new Date().toISOString(),
    },
    {
      card_id: "card_daily_cafe",
      owner_type: "primary",
      achieved_tier_index: 0,
      used_total_discount_krw: 0,
      used_by_benefit: {},
      spend_goal_boost: { is_active: false },
      last_synced_at: new Date().toISOString(),
    },
  ],
  userGifticons: [
    {
      gifticon_id: "gf_sbux_01",
      brand_id: "starbucks",
      brand_name: "스타벅스",
      item_name: "아이스 아메리카노 T",
      coupon_type: "item_exchange",
      remaining_balance_krw: 4500,
      expires_at: "2026-12-20",
      barcode: "9000-1111-2222",
      status: "active",
    },
  ],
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
      excluded_brands: ["emart", "homeplus", "lotte_mart", "coupang"],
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
    brand_id: (gf.brand_id || "custom").toLowerCase().trim(),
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

export function addParsedCard(store, parsedCard) {
  const cardId = `card_${Date.now()}`;
  const tiers = Array.isArray(parsedCard.prev_month_tiers) && parsedCard.prev_month_tiers.length
    ? parsedCard.prev_month_tiers
    : [{ tier_index: 0, min_spend: 0, total_monthly_limit: null }];

  const catalog = {
    card_id: cardId,
    issuer: parsedCard.issuer || "카드사",
    card_name: parsedCard.card_name || "신규 카드",
    card_type: parsedCard.card_type || "credit",
    prev_month_tiers: tiers,
    benefits: Array.isArray(parsedCard.benefits) ? parsedCard.benefits : [],
    vouchers: Array.isArray(parsedCard.vouchers) ? parsedCard.vouchers : [],
  };

  // 신규 등록 카드는 즉시 혜택 확인이 가능하도록 기본 달성 구간을 1구간(없으면 0구간)으로 설정
  const defaultTier = tiers.some((t) => t.tier_index === 1) ? 1 : tiers[0].tier_index;

  const state = {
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
  };

  store.cardCatalogs.unshift(catalog);
  store.userCardStates.unshift(state);
  saveStore(store);
  return catalog;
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
