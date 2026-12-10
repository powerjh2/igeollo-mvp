// src/recommender.js (ES Module · Zero Dependencies)
import { normalizeBrandId } from "./merchant.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const TIE_THRESHOLD_KRW = 100;

function getDaysUntil(dateStr, now) {
  if (!dateStr) return Infinity;
  const target = new Date(`${dateStr}T23:59:59+09:00`);
  return Math.floor((target.getTime() - now.getTime()) / MS_PER_DAY);
}

function isWithinSchedule(benefit, now) {
  if (Array.isArray(benefit.active_days) && benefit.active_days.length > 0) {
    if (!benefit.active_days.includes(now.getDay())) return false;
  }
  if (benefit.active_time_range?.start && benefit.active_time_range?.end) {
    const pad = (n) => String(n).padStart(2, "0");
    const currentHHMM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    if (
      currentHHMM < benefit.active_time_range.start ||
      currentHHMM > benefit.active_time_range.end
    ) {
      return false;
    }
  }
  return true;
}

function hasBrand(list, targetBrandId) {
  if (!Array.isArray(list) || list.length === 0) return false;
  const normTarget = normalizeBrandId(targetBrandId);
  return list.some((id) => normalizeBrandId(id) === normTarget);
}

function matchesMerchant(rule, brandId, category) {
  if (hasBrand(rule.excluded_brands, brandId)) {
    return false;
  }
  if (Array.isArray(rule.excluded_categories) && rule.excluded_categories.includes(category)) {
    return false;
  }
  if (Array.isArray(rule.match_brands) && rule.match_brands.length > 0) {
    return hasBrand(rule.match_brands, brandId);
  }
  if (Array.isArray(rule.match_categories) && rule.match_categories.length > 0) {
    return (
      rule.match_categories.includes("all") ||
      rule.match_categories.includes(category)
    );
  }
  return true;
}

export function buildPooledUsageMap(userCardStates = []) {
  const pooled = {};
  for (const state of userCardStates) {
    if (state.limit_sharing_mode !== "pooled" || !state.shared_limit_group_id) continue;
    const gid = state.shared_limit_group_id;
    if (!pooled[gid]) {
      pooled[gid] = { usedTotal: 0, usedByBenefit: {} };
    }
    pooled[gid].usedTotal += state.used_total_discount_krw || 0;
    for (const [bId, usage] of Object.entries(state.used_by_benefit || {})) {
      if (!pooled[gid].usedByBenefit[bId]) {
        pooled[gid].usedByBenefit[bId] = { used_krw: 0, used_count: 0 };
      }
      pooled[gid].usedByBenefit[bId].used_krw += usage.used_krw || 0;
      pooled[gid].usedByBenefit[bId].used_count += usage.used_count || 0;
    }
  }
  return pooled;
}

/** 홈 화면 배지 · 카드 상세 팝업 · 추천 엔진이 공통 사용하는 혜택 상태 계산기 */
export function getBenefitStatus(catalog, state, benefit, pooledMap = {}) {
  const achievedTier = state?.achieved_tier_index ?? 0;
  const requiredTier = benefit?.required_tier_index ?? 0;
  const isTierMet = achievedTier >= requiredTier;

  const activeTier =
    (catalog?.prev_month_tiers || []).find((t) => t.tier_index === achievedTier) || {
      tier_index: 0,
      total_monthly_limit: null,
    };

  const groupUsage =
    state?.limit_sharing_mode === "pooled" && state?.shared_limit_group_id
      ? pooledMap[state.shared_limit_group_id]
      : null;

  const usedTotal = groupUsage
    ? groupUsage.usedTotal
    : state?.used_total_discount_krw || 0;

  const remTotalLimit =
    activeTier.total_monthly_limit != null
      ? Math.max(0, activeTier.total_monthly_limit - usedTotal)
      : Infinity;

  const benefitUsage = groupUsage
    ? groupUsage.usedByBenefit[benefit.benefit_id] || { used_krw: 0, used_count: 0 }
    : (state?.used_by_benefit || {})[benefit.benefit_id] || { used_krw: 0, used_count: 0 };

  const usedKrw = benefitUsage.used_krw || 0;
  const usedCount = benefitUsage.used_count || 0;

  const remBenefitLimit =
    benefit.monthly_limit_krw != null
      ? Math.max(0, benefit.monthly_limit_krw - usedKrw)
      : Infinity;

  const effectiveRemLimit = Math.min(remBenefitLimit, remTotalLimit);
  const isCountExhausted =
    benefit.monthly_count_limit != null && usedCount >= benefit.monthly_count_limit;
  const isExhausted = effectiveRemLimit <= 0 || isCountExhausted;

  return {
    isTierMet,
    usedTotal,
    usedKrw,
    usedCount,
    remTotalLimit,
    remBenefitLimit,
    effectiveRemLimit,
    isCountExhausted,
    isExhausted,
  };
}

function isBaseAllMerchantBenefit(b) {
  const noBrands = !Array.isArray(b.match_brands) || b.match_brands.length === 0;
  const hasAll = Array.isArray(b.match_categories) && b.match_categories.includes("all");
  return noBrands && hasAll && !b.additive_with_base;
}

function computeBenefitDirectKrw(b, amountKrw, effectiveRemLimit, userSettings) {
  let rawKrw = 0;
  if (b.reward_type === "mileage" && b.mileage_per_krw_unit?.unit_krw) {
    const miles =
      Math.floor(amountKrw / b.mileage_per_krw_unit.unit_krw) *
      b.mileage_per_krw_unit.miles;
    const mileVal =
      userSettings.mileage_value_krw?.[b.mileage_program] ??
      userSettings.mileage_value_krw?.default ??
      15;
    rawKrw = miles * mileVal;
  } else {
    const pctPart = b.rate_percent ? amountKrw * (b.rate_percent / 100) : 0;
    const flatPart = b.flat_discount_krw || 0;
    rawKrw = (pctPart + flatPart) * (b.point_value_krw ?? 1.0);
  }
  const perTxCap = b.max_discount_per_tx ?? Infinity;
  return Math.round(Math.min(rawKrw, perTxCap, effectiveRemLimit));
}

function evaluateCard(catalog, state, context, pooledMap, userSettings, options = {}) {
  const { brandId, category, amountKrw, now, isShopInShop = false } = context;
  const { requireStackableWithPromo = false } = options;

  const activeTier =
    (catalog.prev_month_tiers || []).find(
      (t) => t.tier_index === (state.achieved_tier_index ?? 0)
    ) || { tier_index: 0, total_monthly_limit: null };

  const groupUsage =
    state.limit_sharing_mode === "pooled" && state.shared_limit_group_id
      ? pooledMap[state.shared_limit_group_id]
      : null;

  const usedTotal = groupUsage
    ? groupUsage.usedTotal
    : state.used_total_discount_krw || 0;

  const remTotalLimit =
    activeTier.total_monthly_limit != null
      ? Math.max(0, activeTier.total_monthly_limit - usedTotal)
      : Infinity;

  // 1단계: 적용 가능한 모든 후보 혜택과 기본 적립(전 가맹점) 후보를 각각 평가
  const candidates = [];
  let bestBase = null;

  for (const b of catalog.benefits || []) {
    if (requireStackableWithPromo && b.stackable_with_pay_promo === false) continue;
    const status = getBenefitStatus(catalog, state, b, pooledMap);
    if (!status.isTierMet) continue;
    if (!matchesMerchant(b, brandId, category)) continue;
    if (!isWithinSchedule(b, now)) continue;
    if (b.min_tx_amount != null && amountKrw < b.min_tx_amount) continue;
    if (status.isCountExhausted) continue;

    let payMethodLabel = null;
    if (Array.isArray(b.required_pay_method) && b.required_pay_method.length > 0) {
      const userMethods = userSettings.active_pay_methods || [];
      const available = b.required_pay_method.find((m) => userMethods.includes(m));
      if (!available) continue;
      payMethodLabel = available;
    }

    const directKrw = computeBenefitDirectKrw(b, amountKrw, status.effectiveRemLimit, userSettings);
    const cand = {
      benefit: b,
      directKrw,
      effectiveRemLimit: status.effectiveRemLimit,
      payMethodLabel,
    };
    candidates.push(cand);

    if (isBaseAllMerchantBenefit(b) && directKrw > 0) {
      if (!bestBase || directKrw > bestBase.directKrw) {
        bestBase = cand;
      }
    }
  }

  // 2단계: 일반 혜택(단독) vs 추가 적립형(기본 적립과 합산) 중 최고 혜택 선택
  let bestDirectKrw = 0;
  let bestBenefitUsedKrw = 0;
  let bestBenefit = null;
  let bestStackedBase = null;
  let bestRemLimit = remTotalLimit;
  let matchedPayMethod = null;

  for (const cand of candidates) {
    const b = cand.benefit;
    let totalCandKrw = cand.directKrw;
    let stackedBase = null;

    if (
      b.additive_with_base === true &&
      bestBase &&
      bestBase.benefit.benefit_id !== b.benefit_id &&
      cand.directKrw > 0
    ) {
      totalCandKrw = Math.round(Math.min(cand.directKrw + bestBase.directKrw, remTotalLimit));
      stackedBase = bestBase;
    }

    if (totalCandKrw > bestDirectKrw) {
      bestDirectKrw = totalCandKrw;
      bestBenefitUsedKrw = cand.directKrw; // 추가 적립 혜택 한도에서는 추가분만 차감
      bestBenefit = b;
      bestStackedBase = stackedBase;
      bestRemLimit = cand.effectiveRemLimit;
      matchedPayMethod = cand.payMethodLabel;
    }
  }

  let appliedVoucher = null;
  for (const v of catalog.vouchers || []) {
    if (!matchesMerchant(v, brandId, category)) continue;
    const vState = (state.used_vouchers || {})[v.voucher_id] || { used_count: 0 };
    if (v.annual_count_limit != null && vState.used_count >= v.annual_count_limit) continue;
    if (vState.expires_at && getDaysUntil(vState.expires_at, now) < 0) continue;
    if (v.min_tx_amount != null && amountKrw < v.min_tx_amount) continue;

    if (v.value_krw > bestDirectKrw) {
      bestDirectKrw = v.value_krw;
      bestBenefitUsedKrw = 0;
      appliedVoucher = v;
      bestBenefit = null;
      bestStackedBase = null;
      bestRemLimit = v.value_krw;
    }
  }

  let boostValueKrw = 0;
  let boostReason = null;
  const boost = state.spend_goal_boost;
  if (
    boost?.is_active &&
    boost.remaining_spend_krw > 0 &&
    boost.reward_value_krw > 0 &&
    (!boost.deadline || getDaysUntil(boost.deadline, now) >= 0)
  ) {
    const marginalRate = boost.reward_value_krw / boost.remaining_spend_krw;
    const effectiveSpend = Math.min(amountKrw, boost.remaining_spend_krw);
    boostValueKrw = Math.round(effectiveSpend * marginalRate);
    const ratePct = (marginalRate * 100).toFixed(1);
    boostReason = `${boost.goal_label || "실적 목표"} 잔여 ${boost.remaining_spend_krw.toLocaleString()}원 (한계효율 +${ratePct}%)`;
  }

  const totalValueKrw = bestDirectKrw + boostValueKrw;
  const warnings = [...(bestBenefit?.exclusions || [])];
  if (isShopInShop) {
    warnings.unshift("백화점·마트·역사 등 입점 매장 감지: 카드 할인 제외 대상일 수 있습니다.");
  }

  const matchedTitle = appliedVoucher
    ? `[바우처] ${appliedVoucher.title}`
    : bestStackedBase
      ? `${bestBenefit.title} + ${bestStackedBase.benefit.title}`
      : bestBenefit?.title || "기본/혜택 없음";

  const baseReason = appliedVoucher
    ? `${appliedVoucher.title} 즉시 적용`
    : bestStackedBase
      ? `${bestBenefit.title} (${bestBenefitUsedKrw.toLocaleString()}원) + ${bestStackedBase.benefit.title} (${bestStackedBase.directKrw.toLocaleString()}원)`
      : bestBenefit?.title || "매칭 혜택 없음";

  return {
    type: "card",
    id: state.card_id,
    matchedBenefitId: bestBenefit?.benefit_id || null,
    benefitUsedKrw: bestBenefitUsedKrw,
    name: `${catalog.issuer} ${catalog.card_name}${state.owner_type === "family" ? " (가족)" : ""}`,
    directSavingsKrw: bestDirectKrw,
    boostValueKrw,
    totalValueKrw,
    effectiveRatePercent: amountKrw > 0 ? Number(((totalValueKrw / amountKrw) * 100).toFixed(2)) : 0,
    remainingLimitKrw: bestRemLimit,
    requiredPayMethod: matchedPayMethod,
    matchedTitle,
    reason: boostReason ? `${baseReason} + ${boostReason}` : baseReason,
    warnings,
    lastSyncedAt: state.last_synced_at || null,
  };
}

export function recommendForAmount(context, store) {
  const { brandId, category, amountKrw, now = new Date() } = context;
  const normBrandId = normalizeBrandId(brandId);
  const {
    cardCatalogs = [],
    userCardStates = [],
    userGifticons = [],
    userLocalCurrencies = [],
    userPayPromos = [],
    userSettings = {},
  } = store;

  const catalogMap = new Map(cardCatalogs.map((c) => [c.card_id, c]));
  const pooledMap = buildPooledUsageMap(userCardStates);

  const tier1Alerts = [];
  const tier2Badges = [];

  for (const gf of userGifticons) {
    if (gf.status !== "active" || normalizeBrandId(gf.brand_id) !== normBrandId) continue;
    const daysLeft = getDaysUntil(gf.expires_at, now);
    if (daysLeft < 0) continue;

    const item = {
      type: "gifticon",
      id: gf.gifticon_id,
      name: `${gf.brand_name} ${gf.item_name}`,
      couponType: gf.coupon_type,
      remainingBalanceKrw: gf.remaining_balance_krw,
      expiresAt: gf.expires_at,
      daysLeft,
      barcode: gf.barcode,
      reason: daysLeft <= 30 ? `만료 D-${daysLeft} 소멸 임박 최우선 사용` : `보유 기프티콘 (D-${daysLeft})`,
    };
    if (daysLeft <= 30) tier1Alerts.push(item);
    else tier2Badges.push(item);
  }

  for (const state of userCardStates) {
    const catalog = catalogMap.get(state.card_id);
    if (!catalog) continue;
    for (const v of catalog.vouchers || []) {
      if (!matchesMerchant(v, normBrandId, category)) continue;
      const vState = (state.used_vouchers || {})[v.voucher_id] || { used_count: 0 };
      if (v.annual_count_limit != null && vState.used_count >= v.annual_count_limit) continue;
      const daysLeft = getDaysUntil(vState.expires_at, now);
      if (daysLeft >= 0 && daysLeft <= 30) {
        tier1Alerts.push({
          type: "card_voucher",
          id: `${state.card_id}:${v.voucher_id}`,
          name: `${catalog.card_name} - ${v.title}`,
          valueKrw: v.value_krw,
          minTxAmount: v.min_tx_amount || 0,
          daysLeft,
          reason: `연간 바우처 만료 D-${daysLeft} (${(v.min_tx_amount || 0).toLocaleString()}원 이상 결제 시)`,
        });
      }
    }
  }

  tier1Alerts.sort((a, b) => a.daysLeft - b.daysLeft);
  tier2Badges.sort((a, b) => a.daysLeft - b.daysLeft);

  const cardResults = [];
  for (const state of userCardStates) {
    const catalog = catalogMap.get(state.card_id);
    if (!catalog) continue;
    cardResults.push(evaluateCard(catalog, state, { ...context, brandId: normBrandId, now }, pooledMap, userSettings));
  }

  const promoResults = [];
  for (const p of userPayPromos) {
    if (!p.is_active) continue;
    if (getDaysUntil(p.expires_at, now) < 0) continue;
    if (!matchesMerchant(p, normBrandId, category)) continue;
    if (p.min_tx_amount != null && amountKrw < p.min_tx_amount) continue;

    const remDaily =
      p.daily_limit_krw != null ? Math.max(0, p.daily_limit_krw - (p.used_today_krw || 0)) : Infinity;
    const remMonthly =
      p.monthly_limit_krw != null ? Math.max(0, p.monthly_limit_krw - (p.used_month_krw || 0)) : Infinity;
    const remLimit = Math.min(remDaily, remMonthly);

    const rawPromo =
      (p.rate_percent ? amountKrw * (p.rate_percent / 100) : 0) + (p.flat_discount_krw || 0);
    const promoSavings = Math.round(Math.min(rawPromo, p.max_discount_per_tx ?? Infinity, remLimit));

    let stackedCardValue = 0;
    let stackedCardName = null;
    let stackedWarnings = [];
    if (p.stackable_with_card && p.linked_card_id) {
      const linkedState = userCardStates.find((s) => s.card_id === p.linked_card_id);
      const linkedCatalog = catalogMap.get(p.linked_card_id);
      if (linkedState && linkedCatalog) {
        const stackedCard = evaluateCard(
          linkedCatalog,
          linkedState,
          { ...context, brandId: normBrandId, now },
          pooledMap,
          userSettings,
          { requireStackableWithPromo: true }
        );
        stackedCardValue = stackedCard.totalValueKrw;
        stackedCardName = stackedCard.name;
        stackedWarnings = stackedCard.warnings;
      }
    }

    const totalValueKrw = promoSavings + stackedCardValue;
    if (totalValueKrw > 0) {
      promoResults.push({
        type: "pay_promo",
        id: p.promo_id,
        name: stackedCardName ? `${p.title} + ${stackedCardName}` : p.title,
        directSavingsKrw: promoSavings + stackedCardValue,
        boostValueKrw: 0,
        totalValueKrw,
        effectiveRatePercent: Number(((totalValueKrw / amountKrw) * 100).toFixed(2)),
        remainingLimitKrw: remLimit,
        requiredPayMethod: p.pay_method,
        reason: stackedCardName
          ? `프로모션 ${promoSavings.toLocaleString()}원 + 연결카드 ${stackedCardValue.toLocaleString()}원 합산`
          : `간편결제 프로모션 ${promoSavings.toLocaleString()}원`,
        warnings: stackedWarnings,
      });
    }
  }

  const nonLocalOptions = [...cardResults, ...promoResults];
  const bestNonLocalRate = nonLocalOptions.reduce(
    (max, item) => Math.max(max, item.effectiveRatePercent),
    0
  );

  const localResults = [];
  for (const lc of userLocalCurrencies) {
    if (!matchesMerchant(lc, normBrandId, category)) continue;

    const paybackActive =
      lc.payback_event_rate > 0 &&
      (!lc.payback_event_end_date || getDaysUntil(lc.payback_event_end_date, now) >= 0);

    const effectiveRate =
      (lc.pre_discount_rate || 0) + (paybackActive ? lc.payback_event_rate : 0);
    const totalValueKrw = Math.round(amountKrw * (effectiveRate / 100));

    const threshold =
      lc.opportunity_cost_threshold_percent ??
      userSettings.default_opportunity_cost_threshold_percent ??
      3.0;
    const isDemotedByExhaustToggle =
      Boolean(lc.always_exhaust_monthly) && bestNonLocalRate >= threshold;

    const warnings = [];
    if (lc.estimated_balance_krw != null && lc.estimated_balance_krw < amountKrw) {
      warnings.push(
        `예상 잔액(${lc.estimated_balance_krw.toLocaleString()}원) 부족: 충전 또는 분할 결제가 필요할 수 있습니다.`
      );
    }

    localResults.push({
      type: "local_currency",
      id: lc.currency_id,
      name: lc.name,
      directSavingsKrw: totalValueKrw,
      boostValueKrw: 0,
      totalValueKrw,
      effectiveRatePercent: Number(effectiveRate.toFixed(2)),
      remainingLimitKrw: lc.estimated_balance_krw ?? Infinity,
      demotedByExhaustToggle: isDemotedByExhaustToggle,
      reason: isDemotedByExhaustToggle
        ? `실질 ${effectiveRate}% 혜택이나, 타 수단(${bestNonLocalRate}%)이 기준치(${threshold}%) 이상이므로 일반 가맹점용 보존 추천`
        : `선할인 ${lc.pre_discount_rate}%${paybackActive ? ` + 페이백 ${lc.payback_event_rate}%` : ""}`,
      warnings,
    });
  }

  const rankedPaymentOptions = [...nonLocalOptions, ...localResults].sort((a, b) => {
    const aDemoted = Boolean(a.demotedByExhaustToggle);
    const bDemoted = Boolean(b.demotedByExhaustToggle);
    if (aDemoted !== bDemoted) return aDemoted ? 1 : -1;

    const diff = b.totalValueKrw - a.totalValueKrw;
    if (Math.abs(diff) >= TIE_THRESHOLD_KRW) return diff;

    if (b.remainingLimitKrw !== a.remainingLimitKrw) {
      return b.remainingLimitKrw - a.remainingLimitKrw;
    }
    return (a.warnings?.length || 0) - (b.warnings?.length || 0);
  });

  return {
    mode: "exact_amount",
    amountKrw,
    tier1Alerts,
    tier2Badges,
    recommendations: rankedPaymentOptions.slice(0, 3),
    allOptions: rankedPaymentOptions,
  };
}

export function recommendPayment(context, store) {
  if (context.amountKrw != null && context.amountKrw > 0) {
    return recommendForAmount(context, store);
  }

  const { brandId, category, now = new Date() } = context;
  const normBrandId = normalizeBrandId(brandId);
  const breakpoints = new Set([0]);

  for (const catalog of store.cardCatalogs || []) {
    for (const b of catalog.benefits || []) {
      if (matchesMerchant(b, normBrandId, category) && b.min_tx_amount > 0) {
        breakpoints.add(b.min_tx_amount);
      }
    }
    for (const v of catalog.vouchers || []) {
      if (matchesMerchant(v, normBrandId, category) && v.min_tx_amount > 0) {
        breakpoints.add(v.min_tx_amount);
      }
    }
  }
  for (const p of store.userPayPromos || []) {
    if (p.is_active && matchesMerchant(p, normBrandId, category) && p.min_tx_amount > 0) {
      breakpoints.add(p.min_tx_amount);
    }
  }

  const sortedPoints = Array.from(breakpoints).sort((a, b) => a - b);
  const rawBrackets = sortedPoints.map((minAmt, idx) => {
    const nextAmt = sortedPoints[idx + 1] ?? null;
    const sampleAmount = nextAmt ? Math.max(minAmt, Math.floor((minAmt + nextAmt) / 2)) : Math.max(minAmt, 10000);
    const res = recommendForAmount({ ...context, brandId: normBrandId, amountKrw: sampleAmount, now }, store);
    return {
      minAmountKrw: minAmt,
      maxAmountKrw: nextAmt ? nextAmt - 1 : null,
      topRecommendation: res.recommendations[0] || null,
      tier1Alerts: res.tier1Alerts,
      tier2Badges: res.tier2Badges,
    };
  });

  const mergedBrackets = [];
  for (const b of rawBrackets) {
    const prev = mergedBrackets[mergedBrackets.length - 1];
    if (
      prev &&
      prev.topRecommendation?.id === b.topRecommendation?.id &&
      prev.topRecommendation?.type === b.topRecommendation?.type
    ) {
      prev.maxAmountKrw = b.maxAmountKrw;
    } else {
      mergedBrackets.push({ ...b });
    }
  }

  return {
    mode: "amount_brackets",
    tier1Alerts: rawBrackets[0]?.tier1Alerts || [],
    tier2Badges: rawBrackets[0]?.tier2Badges || [],
    brackets: mergedBrackets.map((b) => ({
      rangeLabel: b.maxAmountKrw
        ? `${b.minAmountKrw.toLocaleString()}원 ~ ${b.maxAmountKrw.toLocaleString()}원`
        : `${b.minAmountKrw.toLocaleString()}원 이상`,
      topRecommendation: b.topRecommendation,
    })),
  };
}
