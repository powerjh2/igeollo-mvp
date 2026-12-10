// src/app.js
import { recommendPayment, buildPooledUsageMap, getBenefitStatus } from "./recommender.js";
import {
  BRAND_DICTIONARY,
  CORE_CATEGORIES,
  getCategoryLabel,
  normalizeBrandId,
  resolveBrandInfo,
  normalizeMerchant,
  searchBrands,
} from "./merchant.js";
import {
  loadStore,
  saveStore,
  resetStore,
  addGifticon,
  updateGifticon,
  deleteGifticon,
  markGifticonUsed,
  addParsedCard,
  updateCardCatalog,
  updateCardState,
  resetCardMonthlyUsage,
  deleteCard,
  recordPaymentComplete,
  deletePaymentHistory,
} from "./store.js";
import { prepareCardImageSlices } from "./image-slicer.js";

let store = loadStore();
let activeMerchant = null;
let uploadMode = "gifticon"; // "gifticon" | "card"
let pendingParsed = null;
let isBrandsExpanded = false;
let activeDetailCardId = null;
let editingBenefitId = null; // null | "__NEW__" | benefit_id
let activeDetailGifticonId = null;
let activeTabIndex = 0; // 0: 결제 추천, 1: 결제 이력, 2: 설정

// 결제 이력 필터 상태
let historyYearMonth = getCurrentYearMonth();
let historyFilterType = "all"; // "all" | "card" | "local_currency" | "gifticon"

// PWA 뒤로가기 2회 종료 관리
let lastBackPressAt = 0;
let backGuardTimer = null;
let backGuardArmed = false;
let impactRafId = null;

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg, duration = 2300) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), duration);
}

function isAdSamplesEnabled() {
  return store.userSettings?.show_ad_samples !== false;
}

function getCurrentYearMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function shiftYearMonth(ym, deltaMonths) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatYearMonthKorean(ym) {
  const [y, m] = ym.split("-").map(Number);
  return `${y}년 ${m}월`;
}

function getMergedBrandLabels() {
  const merged = {};
  for (const c of store.cardCatalogs || []) {
    if (c.brand_labels && typeof c.brand_labels === "object") {
      for (const [k, v] of Object.entries(c.brand_labels)) {
        if (v) merged[normalizeBrandId(k)] = v;
      }
    }
  }
  return merged;
}

function getMonthTransactions(ym = getCurrentYearMonth()) {
  return (store.paymentHistory || []).filter((t) => (t.timestamp || "").startsWith(ym));
}

function getThisMonthStats() {
  const list = getMonthTransactions(getCurrentYearMonth());
  const totalSpend = list.reduce((sum, t) => sum + (t.amountKrw || 0), 0);
  const totalSaved = list.reduce((sum, t) => sum + (t.totalValueKrw || 0), 0);
  return { count: list.length, totalSpend, totalSaved };
}

/** 공통 샘플 광고·제휴 블록 렌더러 */
function renderSampleBannerHtml({ slotId, tag, title, sub, dark = false }) {
  if (!isAdSamplesEnabled()) return "";
  return `
    <button data-sample-ad="${esc(slotId)}" class="w-full text-left px-3.5 py-2.5 rounded-2xl border transition active:scale-[0.99] flex items-center justify-between gap-2.5 ${
      dark
        ? "bg-white/10 border-white/15 text-white"
        : "bg-slate-100/90 border-slate-200/90 text-slate-700"
    }">
      <div class="flex items-center gap-2.5 min-w-0">
        <span class="px-1.5 py-0.5 rounded text-[9px] font-extrabold shrink-0 ${
          dark ? "bg-white/20 text-white" : "bg-slate-300/80 text-slate-600"
        }">${esc(tag)}</span>
        <div class="min-w-0">
          <div class="text-[11px] font-extrabold truncate ${dark ? "text-white" : "text-slate-800"}">${esc(title)}</div>
          <div class="text-[10px] truncate ${dark ? "text-slate-300" : "text-slate-500"}">${esc(sub)}</div>
        </div>
      </div>
      <span class="text-[11px] font-extrabold shrink-0 ${dark ? "text-[#00C896]" : "text-[#1B56FD]"}">보기 &gt;</span>
    </button>`;
}

function bindSampleAdClicks(root = document) {
  root.querySelectorAll("[data-sample-ad]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.sampleAd;
      const messages = {
        home_banner: "[샘플 #1] 홈 최하단 저피로 띠배너 영역입니다. (실제 운영 시 AdMob/네이티브 배너)",
        coupon_cps: "[샘플 #2] 결제 직전 할인 기프티콘 구매 제휴(CPS) 영역입니다.",
        card_cpa: "[샘플 #3] 소비 패턴 기반 맞춤 카드 발급 제휴(CPA) 영역입니다.",
        impact_banner: "[샘플 #4A] 결제 완료 팝업 하단 스폰서 배너 영역입니다.",
        wallet_banner: "[샘플 #4B] 설정 탭 최하단 저피로 배너 영역입니다.",
      };
      showToast(messages[id] || "샘플 광고 미리보기 영역입니다.", 2600);
    });
  });
}

/** 0. 3탭 전환 + 부드러운 좌우 스와이프 제스처 */
function switchTab(index) {
  activeTabIndex = Math.max(0, Math.min(2, index));
  const track = $("tab-track");
  track.style.transition = "transform 0.3s cubic-bezier(0.22, 1, 0.36, 1)";
  track.style.transform = `translateX(${-activeTabIndex * 100}%)`;

  const btns = [$("tab-home"), $("tab-history"), $("tab-wallet")];
  btns.forEach((btn, i) => {
    btn.className =
      i === activeTabIndex
        ? "py-2.5 rounded-2xl text-xs font-extrabold bg-[#1B56FD] text-white transition"
        : "py-2.5 rounded-2xl text-xs font-bold text-slate-500 hover:bg-slate-100 transition";
  });

  if (activeTabIndex === 1) renderHistory();
}

function isAnyModalOpen() {
  return [
    "image-lightbox",
    "gifticon-detail-modal",
    "card-detail-modal",
    "upload-modal",
    "result-sheet",
    "pay-impact-overlay",
  ].some((id) => !$(id)?.classList.contains("hidden"));
}

function initSwipeNavigation() {
  const viewport = $("tab-viewport");
  const track = $("tab-track");
  let startX = 0;
  let startY = 0;
  let currentDx = 0;
  let lockedAxis = null; // null | "x" | "y"
  let tracking = false;

  viewport.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1 || isAnyModalOpen()) return;
      if (e.target.closest('input[type="range"], input, textarea, select, .no-scrollbar, pre')) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      currentDx = 0;
      lockedAxis = null;
      tracking = true;
    },
    { passive: true }
  );

  viewport.addEventListener(
    "touchmove",
    (e) => {
      if (!tracking) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      if (!lockedAxis) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        lockedAxis = Math.abs(dx) > Math.abs(dy) * 1.15 ? "x" : "y";
      }

      if (lockedAxis === "x") {
        currentDx = dx;
        const isEdge = (activeTabIndex === 0 && dx > 0) || (activeTabIndex === 2 && dx < 0);
        const visualDx = isEdge ? dx * 0.25 : dx;
        track.style.transition = "none";
        track.style.transform = `translateX(calc(${-activeTabIndex * 100}% + ${visualDx}px))`;
      }
    },
    { passive: true }
  );

  const finishSwipe = () => {
    if (!tracking) return;
    tracking = false;
    if (lockedAxis === "x") {
      if (currentDx < -52 && activeTabIndex < 2) {
        switchTab(activeTabIndex + 1);
      } else if (currentDx > 52 && activeTabIndex > 0) {
        switchTab(activeTabIndex - 1);
      } else {
        switchTab(activeTabIndex);
      }
    }
    lockedAxis = null;
  };

  viewport.addEventListener("touchend", finishSwipe, { passive: true });
  viewport.addEventListener("touchcancel", finishSwipe, { passive: true });
}

/** PWA 뒤로가기 2회 종료 가드 */
function armBackGuard() {
  if (backGuardArmed) return;
  try {
    history.pushState({ igeolloGuard: true }, "");
    backGuardArmed = true;
  } catch {
    // noop
  }
}

function initBackButtonGuard() {
  try {
    history.replaceState({ igeolloRoot: true }, "");
  } catch {
    // noop
  }

  window.addEventListener(
    "pointerdown",
    () => {
      if (!backGuardArmed) {
        clearTimeout(backGuardTimer);
        lastBackPressAt = 0;
        armBackGuard();
      }
    },
    { passive: true }
  );

  window.addEventListener("popstate", () => {
    backGuardArmed = false;

    const closeOrder = [
      "pay-impact-overlay",
      "image-lightbox",
      "gifticon-detail-modal",
      "card-detail-modal",
      "upload-modal",
      "result-sheet",
    ];
    for (const id of closeOrder) {
      const el = $(id);
      if (el && !el.classList.contains("hidden")) {
        el.classList.add("hidden");
        if (id === "pay-impact-overlay" && impactRafId) cancelAnimationFrame(impactRafId);
        armBackGuard();
        return;
      }
    }

    if (activeTabIndex !== 0) {
      switchTab(0);
      armBackGuard();
      return;
    }

    lastBackPressAt = Date.now();
    showToast("한 번 더 누르면 앱이 종료됩니다.", 2000);
    clearTimeout(backGuardTimer);
    backGuardTimer = setTimeout(() => {
      lastBackPressAt = 0;
      armBackGuard();
    }, 2100);
  });
}

/** 1. GPS 주변 매장 불러오기 (150m → 0건 시 500m 자동 확장) */
async function fetchNearbyPlaces() {
  $("gps-status").textContent = "위치 확인 중...";
  const demoPlaces = [
    { placeName: "스타벅스 순천신대점", addressName: "전남 순천시 해룡면", kakaoCategoryCode: "CE7" },
    { placeName: "이마트 순천점", addressName: "전남 순천시", kakaoCategoryCode: "MT1" },
    { placeName: "신대지구 동네식당", addressName: "전남 순천시 해룡면", kakaoCategoryCode: "FD6" },
  ];

  const renderPlaces = (places, label, isEmpty = false) => {
    $("gps-status").textContent = label;
    if (isEmpty) {
      $("nearby-list").innerHTML = `
        <div class="w-full flex items-center justify-between gap-2 text-xs text-slate-300">
          <span>근처에 등록된 결제 매장이 없습니다.</span>
          <button id="btn-show-demo-places" class="px-3 py-1.5 rounded-full bg-white/15 text-white font-bold shrink-0 active:scale-95">
            예시 매장
          </button>
        </div>`;
      $("btn-show-demo-places")?.addEventListener("click", () =>
        renderPlaces(demoPlaces, "예시 매장 모드")
      );
      return;
    }

    $("nearby-list").innerHTML = places
      .slice(0, 4)
      .map(
        (p, idx) => `
        <button data-nearby-idx="${idx}" class="px-3.5 py-2 rounded-full bg-white/12 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 active:scale-95 transition">
          <span>${esc(p.placeName)}</span>
          ${p.distance ? `<span class="text-[10px] text-[#00C896] tabular-nums">${p.distance}m</span>` : ""}
        </button>`
      )
      .join("");

    $("nearby-list").querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        const place = places[Number(btn.dataset.nearbyIdx)];
        openRecommendation(normalizeMerchant(place));
      });
    });
  };

  if (!navigator.geolocation) {
    renderPlaces(demoPlaces, "위치 미지원 · 예시 모드");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    async ({ coords }) => {
      try {
        const queryNearby = async (radius) => {
          const res = await fetch(
            `/.netlify/functions/nearby?lat=${coords.latitude}&lng=${coords.longitude}&radius=${radius}`
          );
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        };

        let data = await queryNearby(150);
        if (data.places?.length) {
          renderPlaces(data.places, "반경 150m 인식");
          return;
        }

        data = await queryNearby(500);
        if (data.places?.length) {
          renderPlaces(data.places, "반경 500m 확장 인식");
        } else {
          renderPlaces([], "반경 500m 내 매장 없음", true);
        }
      } catch {
        renderPlaces(demoPlaces, "서버 연결 대기 · 예시 모드");
      }
    },
    () => renderPlaces(demoPlaces, "위치 권한 필요 · 예시 모드"),
    { timeout: 4000 }
  );
}

/** 2. 홈 화면: 실적 구간·잔여 한도가 연동된 내 브랜드 바로가기 */
function renderHome() {
  const customLabels = getMergedBrandLabels();
  const brandMap = new Map();
  const catalogMap = new Map((store.cardCatalogs || []).map((c) => [c.card_id, c]));
  const pooledMap = buildPooledUsageMap(store.userCardStates || []);

  for (const g of store.userGifticons.filter((x) => x.status === "active")) {
    const info = resolveBrandInfo(g.brand_id, customLabels, "all");
    brandMap.set(info.brandId, {
      brandId: info.brandId,
      name: g.brand_name || info.name,
      category: info.category,
      priority: 999,
      hasGifticon: true,
      maxRate: 0,
      hasExhaustedBenefit: false,
    });
  }

  for (const st of store.userCardStates || []) {
    const c = catalogMap.get(st.card_id);
    if (!c) continue;

    // 기본 적립률 계산 (추가 적립 합산 표시용)
    let activeBaseRate = 0;
    for (const b of c.benefits || []) {
      const noBrands = !Array.isArray(b.match_brands) || b.match_brands.length === 0;
      const isBase = noBrands && Array.isArray(b.match_categories) && b.match_categories.includes("all") && !b.additive_with_base;
      if (!isBase) continue;
      const stInfo = getBenefitStatus(c, st, b, pooledMap);
      if (stInfo.isTierMet && !stInfo.isExhausted) {
        activeBaseRate = Math.max(activeBaseRate, Number(b.rate_percent) || 0);
      }
    }

    for (const b of c.benefits || []) {
      const fallbackCat = Array.isArray(b.match_categories) ? b.match_categories[0] : "all";
      const stInfo = getBenefitStatus(c, st, b, pooledMap);
      const rawRate = Number(b.rate_percent) || 0;
      const effectiveRate = b.additive_with_base ? rawRate + activeBaseRate : rawRate;
      const isAvailableNow = stInfo.isTierMet && !stInfo.isExhausted;

      for (const rawId of b.match_brands || []) {
        const info = resolveBrandInfo(rawId, customLabels, fallbackCat);
        let entry = brandMap.get(info.brandId);
        if (!entry) {
          entry = {
            brandId: info.brandId,
            name: info.name,
            category: info.category === "all" ? fallbackCat : info.category,
            priority: info.priority,
            hasGifticon: false,
            maxRate: 0,
            hasExhaustedBenefit: false,
          };
          brandMap.set(info.brandId, entry);
        }
        if (isAvailableNow) {
          entry.maxRate = Math.max(entry.maxRate, effectiveRate);
        } else if (stInfo.isTierMet && stInfo.isExhausted && effectiveRate >= 5) {
          entry.hasExhaustedBenefit = true;
        }
      }
    }

    for (const v of c.vouchers || []) {
      const fallbackCat = Array.isArray(v.match_categories) ? v.match_categories[0] : "hotel";
      for (const rawId of v.match_brands || []) {
        const info = resolveBrandInfo(rawId, customLabels, fallbackCat);
        if (brandMap.has(info.brandId)) continue;
        brandMap.set(info.brandId, {
          brandId: info.brandId,
          name: info.name,
          category: info.category === "all" ? fallbackCat : info.category,
          priority: info.priority,
          hasGifticon: false,
          maxRate: 0,
          hasExhaustedBenefit: false,
        });
      }
    }
  }

  const myBrands = Array.from(brandMap.values()).sort((a, b) => {
    if (a.hasGifticon !== b.hasGifticon) return a.hasGifticon ? -1 : 1;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return (b.maxRate || 0) - (a.maxRate || 0);
  });

  const DEFAULT_VISIBLE = 6;
  const toggleBtn = $("my-brands-toggle");
  if (myBrands.length > DEFAULT_VISIBLE) {
    toggleBtn.classList.remove("hidden");
    toggleBtn.textContent = isBrandsExpanded ? "접기" : `+ 전체 보기 (${myBrands.length})`;
  } else {
    toggleBtn.classList.add("hidden");
  }

  const renderChip = (b) => {
    const rateDisplay = Number((b.maxRate || 0).toFixed(1));
    let badge = "";
    if (b.hasGifticon) {
      badge = '<span class="px-1.5 py-0.5 text-[10px] font-extrabold rounded-md bg-[#FF5A36]/12 text-[#FF5A36]">쿠폰</span>';
    } else if (rateDisplay >= 10) {
      badge = `<span class="text-[10px] font-extrabold text-[#1B56FD]">${rateDisplay}%</span>`;
    } else if (rateDisplay === 0 && b.hasExhaustedBenefit) {
      badge = '<span class="px-1.5 py-0.5 text-[9px] font-extrabold rounded-md bg-slate-100 text-slate-400">한도소진</span>';
    }
    return `
      <button data-brand-id="${esc(b.brandId)}" class="px-3.5 py-2 rounded-2xl bg-white border border-slate-200/80 shadow-xs text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5 active:scale-95 transition">
        <span>${esc(b.name)}</span>
        ${badge}
      </button>`;
  };

  if (myBrands.length === 0) {
    $("my-brands-grid").innerHTML = `<span class="text-xs text-slate-400">등록된 특화 브랜드가 없습니다. 우측 상단 '+ AI 등록'으로 추가해 보세요.</span>`;
  } else if (!isBrandsExpanded) {
    const visible = myBrands.slice(0, DEFAULT_VISIBLE);
    const remainCount = myBrands.length - visible.length;
    $("my-brands-grid").innerHTML = `
      <div class="flex flex-wrap gap-2">
        ${visible.map(renderChip).join("")}
        ${
          remainCount > 0
            ? `<button id="btn-inline-expand-brands" class="px-3.5 py-2 rounded-2xl bg-blue-50 border border-blue-200/70 text-xs font-extrabold text-[#1B56FD] active:scale-95 transition">+${remainCount} 더보기</button>`
            : ""
        }
      </div>`;
    $("btn-inline-expand-brands")?.addEventListener("click", () => {
      isBrandsExpanded = true;
      renderHome();
    });
  } else {
    const groups = new Map();
    for (const b of myBrands) {
      const groupKey = b.hasGifticon ? "보유 쿠폰" : getCategoryLabel(b.category);
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(b);
    }
    $("my-brands-grid").innerHTML = Array.from(groups.entries())
      .map(
        ([label, items]) => `
        <div class="bg-white/70 rounded-2xl p-3 border border-slate-200/60 space-y-2">
          <div class="text-[11px] font-extrabold text-slate-500">${esc(label)} (${items.length})</div>
          <div class="flex flex-wrap gap-1.5">${items.map(renderChip).join("")}</div>
        </div>`
      )
      .join("");
  }

  $("my-brands-grid").querySelectorAll("[data-brand-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const b = brandMap.get(btn.dataset.brandId);
      if (b) {
        openRecommendation({
          displayName: b.name,
          brandId: b.brandId,
          category: b.category,
          isShopInShop: false,
        });
      }
    });
  });

  $("category-grid").innerHTML = CORE_CATEGORIES.map(
    (c) => `
      <button data-cat-id="${c.id}" class="py-3.5 rounded-2xl bg-white border border-slate-200/70 shadow-xs text-xs font-extrabold text-slate-700 active:bg-[#1B56FD] active:text-white active:scale-95 transition">
        ${c.label}
      </button>`
  ).join("");

  $("category-grid").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const c = CORE_CATEGORIES.find((x) => x.id === btn.dataset.catId);
      openRecommendation({
        displayName: `${c.label} 일반 가맹점`,
        brandId: `cat_${c.id}`,
        category: c.id,
        isShopInShop: false,
      });
    });
  });

  const homeAd = $("home-ad-slot");
  homeAd.innerHTML = renderSampleBannerHtml({
    slotId: "home_banner",
    tag: "AD · #1",
    title: "신규 발급 시 연회비 100% 캐시백 이벤트 (샘플 배너)",
    sub: "홈 최하단 저피로 띠배너 위치 테스트 · 5초 추천 비침범",
  });
  bindSampleAdClicks(homeAd);
}

/** 3. 결제 이력 탭 렌더링 */
function formatKoreanDateHeader(isoStr) {
  const d = new Date(isoStr);
  const days = ["일", "월", "화", "수", "목", "금", "토"];
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${days[d.getDay()]})`;
}

function formatTimeHHMM(isoStr) {
  const d = new Date(isoStr);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function renderHistory() {
  const monthList = getMonthTransactions(historyYearMonth);
  const isCurrentMonth = historyYearMonth >= getCurrentYearMonth();

  const byType = {
    card: { count: 0, saved: 0 },
    local_currency: { count: 0, saved: 0 },
    gifticon: { count: 0, saved: 0 },
  };
  let monthSpend = 0;
  for (const tx of monthList) {
    monthSpend += tx.amountKrw || 0;
    const key = byType[tx.methodType] ? tx.methodType : "card";
    byType[key].count += 1;
    byType[key].saved += tx.totalValueKrw || 0;
  }

  const filteredList =
    historyFilterType === "all"
      ? monthList
      : monthList.filter((t) => t.methodType === historyFilterType);

  const filteredSpend = filteredList.reduce((s, t) => s + (t.amountKrw || 0), 0);
  const filteredSaved = filteredList.reduce((s, t) => s + (t.totalValueKrw || 0), 0);

  $("history-summary").innerHTML = `
    <div class="bg-[#0F172A] text-white rounded-3xl p-5 shadow-lg shadow-slate-900/10 space-y-3.5">
      <div class="flex items-center justify-between">
        <button id="btn-hist-prev" class="w-8 h-8 rounded-full bg-white/10 text-white text-xs font-extrabold active:scale-90 transition">&lt;</button>
        <div class="text-center">
          <div class="text-sm font-extrabold tracking-tight">${formatYearMonthKorean(historyYearMonth)}</div>
          <div class="text-[10px] text-slate-400 tabular-nums">총 ${monthList.length}건 기록</div>
        </div>
        <button id="btn-hist-next" ${isCurrentMonth ? "disabled" : ""} class="w-8 h-8 rounded-full text-xs font-extrabold transition ${
          isCurrentMonth ? "bg-white/5 text-slate-600 cursor-not-allowed" : "bg-white/10 text-white active:scale-90"
        }">&gt;</button>
      </div>

      <div>
        <div class="text-[11px] font-bold text-[#00C896]">${historyFilterType === "all" ? "월 누적 절감 혜택" : "선택 수단 절감 혜택"}</div>
        <div class="text-3xl font-black tracking-tight tabular-nums text-white mt-0.5">+${filteredSaved.toLocaleString()}원</div>
      </div>

      <div class="grid grid-cols-3 gap-2 pt-2.5 border-t border-white/10 text-center">
        <div class="rounded-xl bg-white/5 py-2 px-1">
          <div class="text-[10px] text-slate-400">카드</div>
          <div class="text-xs font-extrabold text-white tabular-nums mt-0.5">+${byType.card.saved.toLocaleString()}</div>
        </div>
        <div class="rounded-xl bg-white/5 py-2 px-1">
          <div class="text-[10px] text-slate-400">지역상품권</div>
          <div class="text-xs font-extrabold text-[#00C896] tabular-nums mt-0.5">+${byType.local_currency.saved.toLocaleString()}</div>
        </div>
        <div class="rounded-xl bg-white/5 py-2 px-1">
          <div class="text-[10px] text-slate-400">기프티콘</div>
          <div class="text-xs font-extrabold text-amber-300 tabular-nums mt-0.5">${byType.gifticon.count}건</div>
        </div>
      </div>

      <div class="flex items-center justify-between text-[11px] text-slate-300 pt-1">
        <span>${historyFilterType === "all" ? "월 기록 결제액" : "선택 수단 결제액"}</span>
        <span class="font-extrabold tabular-nums text-white">${filteredSpend.toLocaleString()}원</span>
      </div>
    </div>`;

  const filterDefs = [
    { id: "all", label: `전체 (${monthList.length})` },
    { id: "card", label: `카드 (${byType.card.count})` },
    { id: "local_currency", label: `지역상품권 (${byType.local_currency.count})` },
    { id: "gifticon", label: `기프티콘 (${byType.gifticon.count})` },
  ];
  $("history-filter").innerHTML = `
    <div class="flex gap-1.5 overflow-x-auto no-scrollbar">
      ${filterDefs
        .map(
          (f) => `
          <button data-hist-filter="${f.id}" class="px-3.5 py-2 rounded-full text-xs font-extrabold shrink-0 transition active:scale-95 ${
            historyFilterType === f.id
              ? "bg-[#1B56FD] text-white shadow-sm shadow-blue-500/25"
              : "bg-white text-slate-600 border border-slate-200/80"
          }">${f.label}</button>`
        )
        .join("")}
    </div>`;

  const histAd = $("history-ad-slot");
  if (isAdSamplesEnabled()) {
    const estExtra = monthSpend > 0 ? Math.max(5000, Math.round((monthSpend * 0.035) / 100) * 100) : 18000;
    histAd.innerHTML = `
      <button data-sample-ad="card_cpa" class="w-full text-left p-4 rounded-3xl bg-gradient-to-r from-[#1B56FD]/10 to-[#00C896]/10 border border-[#1B56FD]/20 space-y-1.5 active:scale-[0.99] transition">
        <div class="flex items-center justify-between">
          <span class="px-2 py-0.5 rounded-md bg-[#1B56FD] text-white text-[9px] font-extrabold">AD · 맞춤 카드 제휴 #3</span>
          <span class="text-[11px] font-extrabold text-[#1B56FD]">혜택 비교 &gt;</span>
        </div>
        <div class="text-xs font-extrabold text-[#0F172A]">
          ${monthSpend > 0 ? `${formatYearMonthKorean(historyYearMonth)} 소비 기준, 월 +${estExtra.toLocaleString()}원 추가 절감 가능` : "내 소비 패턴에 맞는 2번째 카드 찾기 (샘플 CPA)"}
        </div>
        <div class="text-[11px] text-slate-500">생활·마트·카페 집중 할인 카드 추가 시 예상 절감액 분석</div>
      </button>`;
    bindSampleAdClicks(histAd);
  } else {
    histAd.innerHTML = "";
  }

  $("btn-hist-prev")?.addEventListener("click", () => {
    historyYearMonth = shiftYearMonth(historyYearMonth, -1);
    renderHistory();
  });
  $("btn-hist-next")?.addEventListener("click", () => {
    if (!isCurrentMonth) {
      historyYearMonth = shiftYearMonth(historyYearMonth, 1);
      renderHistory();
    }
  });
  $("history-filter").querySelectorAll("[data-hist-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      historyFilterType = btn.dataset.histFilter;
      renderHistory();
    });
  });

  if (filteredList.length === 0) {
    $("history-list").innerHTML = `
      <div class="bg-white rounded-3xl p-8 text-center border border-slate-100 space-y-2">
        <div class="text-sm font-extrabold text-slate-700">${formatYearMonthKorean(historyYearMonth)} 해당 내역이 없습니다</div>
        <p class="text-xs text-slate-400">결제 추천 화면에서 금액을 입력하고<br/>'이걸로 결제할게요'를 누르면 자동으로 쌓입니다.</p>
      </div>`;
    return;
  }

  const grouped = new Map();
  for (const tx of filteredList) {
    const key = (tx.timestamp || "").slice(0, 10) || "기타";
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(tx);
  }

  $("history-list").innerHTML = Array.from(grouped.entries())
    .map(
      ([dateKey, items]) => `
      <div class="space-y-2">
        <div class="text-[11px] font-extrabold text-slate-400 px-1">${dateKey !== "기타" ? formatKoreanDateHeader(items[0].timestamp) : "날짜 미상"}</div>
        <div class="bg-white rounded-3xl p-3.5 shadow-sm border border-slate-100 divide-y divide-slate-100">
          ${items
            .map(
              (tx) => `
            <div class="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs font-extrabold text-[#0F172A] truncate">${esc(tx.merchantName)}</span>
                  <span class="text-[10px] text-slate-400 shrink-0 tabular-nums">${tx.timestamp ? formatTimeHHMM(tx.timestamp) : ""}</span>
                </div>
                <div class="text-[11px] text-slate-500 mt-0.5 truncate">${esc(tx.methodName)}</div>
              </div>
              <div class="flex items-center gap-2.5 shrink-0">
                <div class="text-right tabular-nums">
                  ${tx.amountKrw > 0 ? `<div class="text-xs font-extrabold text-[#0F172A]">${tx.amountKrw.toLocaleString()}원</div>` : ""}
                  <div class="text-[11px] font-extrabold ${tx.totalValueKrw > 0 ? "text-[#00C896]" : "text-slate-400"}">
                    ${tx.totalValueKrw > 0 ? `+${tx.totalValueKrw.toLocaleString()}원 절감` : "혜택 0원"}
                  </div>
                </div>
                <button data-del-tx="${esc(tx.tx_id)}" class="px-2 py-1 rounded-lg bg-slate-100 text-[10px] font-bold text-slate-500 active:scale-95">취소</button>
              </div>
            </div>`
            )
            .join("")}
        </div>
      </div>`
    )
    .join("");

  $("history-list").querySelectorAll("[data-del-tx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      deletePaymentHistory(store, btn.dataset.delTx);
      renderHome();
      renderHistory();
      renderWallet();
      showToast("결제 기록을 취소하고 한도를 복원했습니다.");
    });
  });
}

/** 4. 결제 완료 임팩트 오버레이 (바깥 영역 터치 시 수동 닫기) */
function playCheckoutImpact({ opt, amountKrw }) {
  try {
    navigator.vibrate?.([18, 35, 65]);
  } catch {
    // noop
  }

  const overlay = $("pay-impact-overlay");
  const card = $("impact-card");
  const amtEl = $("impact-amount");
  const titleEl = $("impact-title");
  const subEl = $("impact-sub");
  const monthBadge = $("impact-month-badge");
  const impactAd = $("impact-ad-slot");

  const saved = opt.totalValueKrw || 0;
  let headline = "결제 기록 완료!";
  if (saved >= 10000) headline = "대박 세이브! 만원 이상 아꼈어요";
  else if (saved >= 3000) headline = "완벽한 선택! 커피 한 잔 값 벌었어요";
  else if (saved > 0) headline = "나이스 컷! 알뜰하게 챙겼어요";
  else headline = "깔끔하게 결제 이력에 남겼어요";

  titleEl.textContent = headline;
  subEl.textContent = `${opt.name} · ${amountKrw.toLocaleString()}원`;

  const { totalSaved } = getThisMonthStats();
  monthBadge.textContent = `이번 달 누적 절감 +${totalSaved.toLocaleString()}원`;

  impactAd.innerHTML = renderSampleBannerHtml({
    slotId: "impact_banner",
    tag: "AD · #4A",
    title: "오늘 아낀 돈으로 커피 기프티콘 10% 특가 (샘플)",
    sub: "결제 완료 팝업 하단 배너 거슬림 여부 테스트",
    dark: true,
  });
  bindSampleAdClicks(impactAd);

  overlay.classList.remove("hidden");
  card.classList.remove("animate-pop-bounce");
  void card.offsetWidth;
  card.classList.add("animate-pop-bounce");

  const start = performance.now();
  const duration = 520;
  const tickCount = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const val = Math.round(saved * eased);
    amtEl.textContent = saved > 0 ? `+${val.toLocaleString()}원` : "기록 완료";
    if (progress < 1) requestAnimationFrame(tickCount);
  };
  requestAnimationFrame(tickCount);

  const canvas = $("impact-canvas");
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx.scale(dpr, dpr);

  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  const colors = ["#00C896", "#1B56FD", "#FACC15", "#FF5A36", "#38BDF8", "#FFFFFF"];
  const particles = Array.from({ length: 48 }, () => {
    const angle = Math.random() * Math.PI * 2;
    const speed = 4 + Math.random() * 9;
    return {
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 3,
      size: 4 + Math.random() * 5,
      color: colors[Math.floor(Math.random() * colors.length)],
      alpha: 1,
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.25,
    };
  });

  if (impactRafId) cancelAnimationFrame(impactRafId);
  const drawParticles = () => {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    let alive = false;
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.26;
      p.vx *= 0.985;
      p.rot += p.vrot;
      p.alpha -= 0.018;
      if (p.alpha > 0) {
        alive = true;
        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
        ctx.restore();
      }
    }
    if (alive && !overlay.classList.contains("hidden")) {
      impactRafId = requestAnimationFrame(drawParticles);
    } else {
      impactRafId = null;
    }
  };
  impactRafId = requestAnimationFrame(drawParticles);

  card.onclick = (e) => e.stopPropagation();
  overlay.onclick = (e) => {
    if (e.target === overlay) {
      overlay.classList.add("hidden");
      if (impactRafId) {
        cancelAnimationFrame(impactRafId);
        impactRafId = null;
      }
    }
  };
}

/** 5. 추천 결과 바텀시트 */
function openLightbox(src) {
  if (!src) return;
  $("lightbox-img").src = src;
  $("image-lightbox").classList.remove("hidden");
}

function openRecommendation(merchant) {
  activeMerchant = merchant;
  $("res-merchant-title").textContent = merchant.displayName;
  $("res-category-badge").textContent = getCategoryLabel(merchant.category);
  $("res-amount-input").value = "";
  $("result-sheet").classList.remove("hidden");
  renderRecommendationResult();
}

function renderRecommendationResult() {
  if (!activeMerchant) return;
  const rawAmt = Number($("res-amount-input").value);
  const amountKrw = rawAmt > 0 ? rawAmt : null;

  const result = recommendPayment(
    {
      brandId: activeMerchant.brandId,
      category: activeMerchant.category,
      amountKrw,
      isShopInShop: activeMerchant.isShopInShop,
      now: new Date(),
    },
    store
  );

  const gfMap = new Map(store.userGifticons.map((g) => [g.gifticon_id, g]));
  let html = "";

  if (result.tier1Alerts.length > 0) {
    html += result.tier1Alerts
      .map((item) => {
        const gfObj = item.type === "gifticon" ? gfMap.get(item.id) : null;
        return `
        <div class="p-4 rounded-3xl bg-[#FF5A36] text-white shadow-lg shadow-orange-500/25 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-white/20">소멸 임박 최우선 · D-${item.daysLeft}</span>
            <div class="flex gap-1.5">
              ${gfObj?.image_data_url ? `<button data-view-gf-img="${esc(item.id)}" class="px-2.5 py-1 rounded-full bg-white/20 text-white text-[11px] font-extrabold active:scale-95">사진 보기</button>` : ""}
              ${item.type === "gifticon" ? `<button data-use-gf="${esc(item.id)}" class="px-3 py-1 rounded-full bg-white text-[#FF5A36] text-xs font-extrabold active:scale-95">사용 완료</button>` : ""}
            </div>
          </div>
          <div class="text-lg font-extrabold">${esc(item.name)}</div>
          ${item.barcode ? `<div class="p-2.5 rounded-xl bg-white text-[#0F172A] text-center font-mono text-sm font-bold tracking-widest">${esc(item.barcode)}</div>` : ""}
          <p class="text-xs text-white/90">${esc(item.reason)}</p>
        </div>`;
      })
      .join("");
  }

  if (result.tier2Badges.length > 0) {
    html += result.tier2Badges
      .map((item) => {
        const gfObj = gfMap.get(item.id);
        return `
        <div class="p-3.5 rounded-2xl bg-white border border-slate-200 flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="text-xs font-extrabold text-[#0F172A] truncate">보유 쿠폰 · ${esc(item.name)}</div>
            <div class="text-[11px] text-slate-500">유효기간 여유 (D-${item.daysLeft})</div>
          </div>
          <div class="flex gap-1.5 shrink-0">
            ${gfObj?.image_data_url ? `<button data-view-gf-img="${esc(item.id)}" class="px-2.5 py-1.5 rounded-full bg-blue-50 text-[#1B56FD] text-[11px] font-extrabold">사진</button>` : ""}
            <button data-use-gf="${esc(item.id)}" class="px-3 py-1.5 rounded-full bg-slate-900 text-white text-[11px] font-bold">사용 완료</button>
          </div>
        </div>`;
      })
      .join("");
  }

  if (result.mode === "amount_brackets") {
    html += `
      <div class="space-y-2.5">
        <div class="text-[11px] font-bold text-slate-500 px-1">금액별 최적 결제 수단 (금액 입력 시 원화 절감액 표시)</div>
        ${result.brackets
          .map(
            (b, i) => `
            <div class="p-4 rounded-3xl ${i === 0 ? "bg-[#0F172A] text-white shadow-lg" : "bg-white border border-slate-200/80 text-[#0F172A]"} flex items-center justify-between gap-3">
              <span class="text-xs font-bold ${i === 0 ? "text-[#00C896]" : "text-slate-500"} shrink-0 tabular-nums">${esc(b.rangeLabel)}</span>
              <div class="text-right">
                <div class="text-sm font-extrabold">${esc(b.topRecommendation?.name || "추천 수단 없음")}</div>
                <div class="text-[11px] ${i === 0 ? "text-slate-300" : "text-slate-500"} mt-0.5">${esc(b.topRecommendation?.reason || "")}</div>
              </div>
            </div>`
          )
          .join("")}
      </div>`;
  } else {
    html += result.recommendations
      .map((opt, idx) => {
        const isFirst = idx === 0;
        return `
        <div class="p-5 rounded-3xl ${
          isFirst
            ? "bg-[#0F172A] text-white shadow-xl shadow-slate-900/15"
            : "bg-white text-[#0F172A] border border-slate-200/80"
        } space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-extrabold px-2.5 py-1 rounded-full ${
              isFirst ? "bg-[#1B56FD] text-white" : "bg-slate-100 text-slate-500"
            }">${isFirst ? "이걸로 결제하세요 · 1순위" : `${idx + 1}순위 대안`}</span>
            <span class="text-sm font-extrabold tabular-nums ${
              isFirst ? "text-[#00C896]" : "text-[#1B56FD]"
            }">+${opt.totalValueKrw.toLocaleString()}원 (${opt.effectiveRatePercent}%)</span>
          </div>
          <div class="text-lg font-extrabold tracking-tight">${esc(opt.name)}</div>
          <p class="text-xs ${isFirst ? "text-slate-300" : "text-slate-500"}">${esc(opt.reason)}</p>
          ${
            opt.warnings?.length
              ? `<div class="text-[11px] font-medium px-3 py-2 rounded-xl ${
                  isFirst ? "bg-rose-500/20 text-rose-200" : "bg-rose-50 text-rose-600"
                }">${esc(opt.warnings.join(" · "))}</div>`
              : ""
          }
          <button data-complete-idx="${idx}" class="w-full mt-1 py-3.5 rounded-2xl text-xs font-extrabold active:scale-[0.97] transition ${
            isFirst ? "bg-[#00C896] text-[#0F172A] shadow-md shadow-emerald-500/25" : "bg-[#F4F6FA] text-slate-700"
          }">
            이걸로 결제할게요
          </button>
        </div>`;
      })
      .join("");
  }

  if (isAdSamplesEnabled()) {
    html += `
      <div class="pt-1">
        <button data-sample-ad="coupon_cps" class="w-full text-left p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200/90 flex items-center justify-between gap-2.5 active:scale-[0.99] transition">
          <div class="min-w-0 space-y-0.5">
            <div class="flex items-center gap-1.5">
              <span class="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-extrabold">AD · 쿠폰 제휴 #2</span>
              <span class="text-[11px] font-extrabold text-amber-950 truncate">${esc(activeMerchant.displayName)} 할인 쿠폰 찾기</span>
            </div>
            <div class="text-[10px] text-amber-800/80">보유 카드 혜택이 낮을 때 모바일 금액권 즉시 구매 (샘플 CPS)</div>
          </div>
          <span class="text-xs font-extrabold text-amber-700 shrink-0">특가 &gt;</span>
        </button>
      </div>`;
  }

  $("res-body").innerHTML = html;
  bindSampleAdClicks($("res-body"));

  $("res-body").querySelectorAll("[data-view-gf-img]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gf = gfMap.get(btn.dataset.viewGfImg);
      if (gf?.image_data_url) openLightbox(gf.image_data_url);
    });
  });

  $("res-body").querySelectorAll("[data-use-gf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      markGifticonUsed(store, btn.dataset.useGf);
      renderHome();
      renderHistory();
      renderWallet();
      renderRecommendationResult();
      showToast("기프티콘을 사용 완료 처리했습니다.");
    });
  });

  $("res-body").querySelectorAll("[data-complete-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const opt = result.recommendations[Number(btn.dataset.completeIdx)];
      recordPaymentComplete(store, opt, amountKrw, activeMerchant);
      historyYearMonth = getCurrentYearMonth();
      renderHome();
      renderHistory();
      renderWallet();
      $("result-sheet").classList.add("hidden");
      playCheckoutImpact({ opt, amountKrw });
    });
  });
}

/** 6. 설정 (내 지갑 · 설정) 화면 */
function renderSliderControl({ id, label, sublabel = "", value, min, max, step, unit, presets, defaultVal = null }) {
  return `
    <div class="space-y-2.5">
      <div class="flex items-start justify-between gap-2 text-xs font-bold">
        <div>
          <span class="text-slate-700">${label}</span>
          ${defaultVal != null ? `<span class="ml-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-blue-50 text-[#1B56FD]">기본 ${defaultVal}${unit}</span>` : ""}
          ${sublabel ? `<div class="text-[10px] font-medium text-slate-400 mt-0.5">${sublabel}</div>` : ""}
        </div>
        <span id="${id}-val" class="text-sm font-extrabold text-[#1B56FD] tabular-nums shrink-0">${value}${unit}</span>
      </div>
      <div class="flex items-center gap-2.5">
        <button data-step="${id}:${-step}" class="w-8 h-8 rounded-xl bg-[#F4F6FA] font-extrabold text-slate-700 active:scale-95 shrink-0">-</button>
        <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-unit="${unit}" class="flex-1" />
        <button data-step="${id}:${step}" class="w-8 h-8 rounded-xl bg-[#F4F6FA] font-extrabold text-slate-700 active:scale-95 shrink-0">+</button>
      </div>
      <div class="flex flex-wrap gap-1.5">
        ${presets
          .map(
            (p) =>
              `<button data-preset-group="${id}" data-preset-val="${p}" class="px-3 py-1 rounded-full text-[11px] font-bold tabular-nums transition ${
                Number(value) === p ? "bg-[#0F172A] text-white" : "bg-[#F4F6FA] text-slate-500"
              }">${p}${unit}${defaultVal === p ? " (기본)" : ""}</button>`
          )
          .join("")}
      </div>
    </div>`;
}

function syncSliderUI(id, num, unit) {
  const input = $(id);
  if (input) input.value = num;
  const valEl = $(`${id}-val`);
  if (valEl) valEl.textContent = `${num}${unit}`;

  document.querySelectorAll(`[data-preset-group="${id}"]`).forEach((btn) => {
    const isMatch = Number(btn.dataset.presetVal) === Number(num);
    btn.className = `px-3 py-1 rounded-full text-[11px] font-bold tabular-nums transition ${
      isMatch ? "bg-[#0F172A] text-white" : "bg-[#F4F6FA] text-slate-500"
    }`;
  });
}

function calcBoostRateText(rem, reward) {
  if (!rem || rem <= 0 || !reward || reward <= 0) return "0.0%";
  return `+${((reward / rem) * 100).toFixed(1)}%`;
}

function renderWallet() {
  const activeGifticons = store.userGifticons.filter((g) => g.status === "active");
  $("gifticon-wallet-section").innerHTML = `
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-extrabold">보유 기프티콘 (${activeGifticons.length})</h2>
      <button id="btn-add-gf-quick" class="text-xs font-extrabold text-[#1B56FD]">+ 사진 등록</button>
    </div>
    ${
      activeGifticons.length
        ? `<p class="text-[11px] text-slate-400">쿠폰을 누르면 저장된 사진 확대 및 바코드·만료일 수정이 가능합니다.</p>
          <div class="space-y-2">
          ${activeGifticons
            .map(
              (g) => `
          <div class="p-3 rounded-2xl bg-[#F4F6FA] flex items-center justify-between gap-2.5">
            <button data-open-gf="${esc(g.gifticon_id)}" class="flex-1 flex items-center gap-2.5 text-left min-w-0 active:opacity-70">
              ${
                g.image_data_url
                  ? `<img src="${g.image_data_url}" alt="" class="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0" />`
                  : `<div class="w-11 h-11 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-[10px] font-extrabold text-slate-400 shrink-0">쿠폰</div>`
              }
              <div class="min-w-0">
                <div class="text-xs font-extrabold text-[#0F172A] truncate">${esc(g.brand_name)} · ${esc(g.item_name)}</div>
                <div class="text-[11px] text-slate-500 mt-0.5 truncate">만료 ${esc(g.expires_at || "미지정")} ${g.barcode ? `· ${esc(g.barcode)}` : ""}</div>
              </div>
            </button>
            <button data-del-gf="${esc(g.gifticon_id)}" class="text-[11px] font-bold text-slate-400 px-2 py-1 shrink-0">삭제</button>
          </div>`
            )
            .join("")}
          </div>`
        : `<p class="text-xs text-slate-400">사용 가능한 기프티콘이 없습니다.</p>`
    }`;

  const catalogMap = new Map(store.cardCatalogs.map((c) => [c.card_id, c]));
  $("cards-section").innerHTML = `
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-extrabold">보유 카드 (${store.userCardStates.length})</h2>
      <button id="btn-add-card-quick" class="text-xs font-extrabold text-[#1B56FD]">+ PDF·캡처 등록</button>
    </div>
    <p class="text-[11px] text-slate-400">카드를 누르면 혜택 요약·잔여 한도 확인 및 직접 수정이 가능합니다.</p>
    <div class="space-y-3">
      ${store.userCardStates
        .map((st, idx) => {
          const cat = catalogMap.get(st.card_id);
          if (!cat) return "";
          const boost = st.spend_goal_boost || {
            is_active: false,
            goal_label: "실적 채우기 목표",
            remaining_spend_krw: 100000,
            reward_value_krw: 10000,
            deadline: "2027-12-31",
          };
          const rateTxt = calcBoostRateText(boost.remaining_spend_krw, boost.reward_value_krw);
          const tierObj = (cat.prev_month_tiers || []).find((t) => t.tier_index === (st.achieved_tier_index ?? 0));
          const tierLabel = tierObj && tierObj.min_spend > 0
            ? `실적 ${(tierObj.min_spend / 10000).toLocaleString()}만원↑`
            : "실적 무관";
          const usedMonth = st.used_total_discount_krw || 0;

          return `
          <div class="p-3.5 rounded-2xl bg-[#F4F6FA] space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <button data-open-card="${esc(st.card_id)}" class="flex-1 text-left active:opacity-70">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs font-extrabold text-[#0F172A]">${esc(cat.issuer)} ${esc(cat.card_name)}</span>
                  <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white text-[#1B56FD]">상세·수정 &gt;</span>
                </div>
                <div class="text-[11px] text-slate-500 mt-0.5">
                  혜택 ${cat.benefits?.length || 0}건 · ${tierLabel} ${usedMonth > 0 ? `· 월 혜택 ${usedMonth.toLocaleString()}원 사용` : ""}
                </div>
              </button>
              <button data-del-card="${esc(st.card_id)}" class="text-[11px] font-bold text-slate-400 px-1.5 py-1">삭제</button>
            </div>

            <div class="pt-2 border-t border-slate-200/70 space-y-2">
              <label class="flex items-center justify-between text-[11px] font-bold text-slate-700">
                <span>
                  실적 채우기 부스트
                  <span id="boost-rate-badge-${idx}" class="ml-1 text-[#1B56FD] tabular-nums">(${rateTxt})</span>
                </span>
                <input data-boost-idx="${idx}" type="checkbox" ${boost.is_active ? "checked" : ""} class="w-4 h-4 accent-[#1B56FD]" />
              </label>

              <div class="${boost.is_active ? "" : "hidden"} grid grid-cols-2 gap-2 pt-1" id="boost-editor-${idx}">
                <label class="block space-y-1">
                  <span class="text-[10px] font-bold text-slate-500">잔여 실적 (원)</span>
                  <input data-boost-field="remaining_spend_krw" data-boost-owner="${idx}" type="number" inputmode="numeric" value="${boost.remaining_spend_krw ?? 100000}"
                    class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1B56FD]" />
                </label>
                <label class="block space-y-1">
                  <span class="text-[10px] font-bold text-slate-500">달성 보상 가치 (원)</span>
                  <input data-boost-field="reward_value_krw" data-boost-owner="${idx}" type="number" inputmode="numeric" value="${boost.reward_value_krw ?? 10000}"
                    class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1B56FD]" />
                </label>
                <label class="col-span-2 block space-y-1">
                  <span class="text-[10px] font-bold text-slate-500">목표 메모 (선택)</span>
                  <input data-boost-field="goal_label" data-boost-owner="${idx}" type="text" value="${esc(boost.goal_label || "실적 채우기 목표")}"
                    class="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#1B56FD]" />
                </label>
              </div>
            </div>
          </div>`;
        })
        .join("")}
    </div>`;

  const lc = store.userLocalCurrencies?.[0];
  if (lc) {
    $("local-currency-section").innerHTML = `
      <div class="space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <input id="lc-name-input" type="text" value="${esc(lc.name || "지역상품권")}"
            class="text-sm font-extrabold text-[#0F172A] bg-transparent border-b border-dashed border-slate-300 focus:border-[#1B56FD] focus:outline-none w-36 pb-0.5" />
          <span class="text-[10px] font-bold text-slate-400">이름·잔액 직접 수정</span>
        </div>

        <div class="p-3 rounded-2xl bg-[#F4F6FA] space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-slate-600 shrink-0">보유 잔액</span>
            <div class="flex items-center gap-1.5">
              <input id="lc-balance-input" type="number" inputmode="numeric" value="${lc.estimated_balance_krw ?? 0}"
                class="w-28 text-right px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-extrabold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1B56FD]" />
              <span class="text-xs font-bold text-slate-600">원</span>
            </div>
          </div>
          <div class="flex gap-1.5 justify-end">
            <button data-lc-add="50000" class="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600 active:scale-95">+5만</button>
            <button data-lc-add="100000" class="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600 active:scale-95">+10만</button>
            <button data-lc-add="300000" class="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600 active:scale-95">+30만</button>
            <button data-lc-set="0" class="px-2.5 py-1 rounded-full bg-slate-200/80 text-[10px] font-extrabold text-slate-500 active:scale-95">0원</button>
          </div>
        </div>
      </div>

      ${renderSliderControl({ id: "sl-pre", label: "선할인율", value: lc.pre_discount_rate, min: 0, max: 15, step: 1, unit: "%", presets: [5, 7, 10, 15] })}
      ${renderSliderControl({ id: "sl-payback", label: "추가 페이백 이벤트", value: lc.payback_event_rate, min: 0, max: 15, step: 1, unit: "%", presets: [0, 5, 10] })}

      <label class="flex items-start justify-between gap-3 pt-3 border-t border-slate-100 cursor-pointer">
        <div>
          <div class="text-xs font-extrabold text-slate-700">지역상품권 아껴 쓰기 (일반 매장 우선)</div>
          <div class="text-[11px] text-slate-400 mt-0.5 leading-snug">카드 혜택이 3% 이상인 곳에선 카드를 먼저 쓰고, 상품권은 일반 식당·동네 가게용으로 남겨둡니다.</div>
        </div>
        <input id="chk-exhaust" type="checkbox" ${lc.always_exhaust_monthly ? "checked" : ""} class="w-5 h-5 mt-0.5 accent-[#1B56FD] shrink-0" />
      </label>`;
  }

  $("mileage-section").innerHTML = renderSliderControl({
    id: "sl-mile",
    label: "대한항공 마일리지 원화 가치",
    sublabel: "일반 평균 15원 · 비즈니스 발권 20~25원 · 복합결제 10~13원",
    value: store.userSettings.mileage_value_krw.korean_air,
    min: 10,
    max: 35,
    step: 1,
    unit: "원",
    presets: [12, 15, 20, 25],
    defaultVal: 15,
  });

  $("guide-section").innerHTML = `
    <details class="group">
      <summary class="flex items-center justify-between cursor-pointer list-none">
        <div>
          <div class="text-xs font-extrabold text-[#0F172A]">추천 우선순위 가이드 (개발자 노트)</div>
          <div class="text-[11px] text-slate-400 mt-0.5">이걸로가 결제 수단 순위를 계산하는 기준</div>
        </div>
        <span class="text-xs font-extrabold text-[#1B56FD] group-open:rotate-180 transition-transform">▼</span>
      </summary>
      <div class="mt-3.5 pt-3 border-t border-slate-100 space-y-2.5 text-[11px] text-slate-600 leading-relaxed">
        <div class="p-2.5 rounded-xl bg-orange-50/80 text-orange-950">
          <span class="font-extrabold text-[#FF5A36]">1단계 · Tier 1 최우선 알림</span><br/>
          유효기간 <strong>D-30 이내</strong> 소멸 임박 기프티콘 및 카드 연동 바우처(예: 호텔 다이닝 현장할인)를 최상단에 경고합니다.
        </div>
        <div class="p-2.5 rounded-xl bg-slate-50">
          <span class="font-extrabold text-[#0F172A]">2단계 · Tier 2 보유 쿠폰 배지</span><br/>
          유효기간 D-31 이상 여유 기프티콘은 카드 추천 상단에 배지로 표시해 잊지 않도록 안내합니다.
        </div>
        <div class="p-2.5 rounded-xl bg-blue-50/60">
          <span class="font-extrabold text-[#1B56FD]">3단계 · 정량 가치(원화 환산) 1~3순위 비교</span><br/>
          • <strong>보유 카드 혜택(기본+추가 합산형 포함)</strong> vs <strong>지역상품권(선할인+페이백)</strong>의 실제 원화 절감액을 계산해 높은 순으로 추천합니다.<br/>
          • 절감액 차이가 <strong>100원 미만 동점</strong>이면 ① 잔여 한도가 넉넉한 수단 → ② 제외 조건이 적은 수단 순으로 정렬합니다.
        </div>
        <div class="p-2.5 rounded-xl bg-slate-50 space-y-1">
          <div><strong>• 월별 한도 자동 초기화:</strong> 매월 1일이 되면 카드별 월간 사용 한도가 자동 리셋됩니다.</div>
          <div><strong>• 지역상품권 아껴 쓰기:</strong> ON 시, 카드 혜택이 <strong>3% 이상</strong>이면 상품권은 일반 가맹점용으로 남기도록 후순위로 내립니다.</div>
          <div><strong>• 실적 채우기 부스트:</strong> <code class="bg-white px-1 rounded">min(결제액, 잔여실적) × (보상가치 ÷ 잔여실적)</code>의 한계효율을 직접 할인액에 더해 추천합니다.</div>
        </div>
      </div>
    </details>

    <label class="flex items-center justify-between gap-3 pt-3 border-t border-slate-100 cursor-pointer">
      <div>
        <div class="text-xs font-extrabold text-slate-700">광고·제휴 샘플 위치 미리보기</div>
        <div class="text-[11px] text-slate-400 mt-0.5">홈(#1)·추천시트(#2)·이력(#3)·완료/설정(#4) 배치 확인용</div>
      </div>
      <input id="chk-ad-samples" type="checkbox" ${isAdSamplesEnabled() ? "checked" : ""} class="w-5 h-5 accent-[#1B56FD] shrink-0" />
    </label>`;

  const walletAd = $("wallet-ad-slot");
  walletAd.innerHTML = renderSampleBannerHtml({
    slotId: "wallet_banner",
    tag: "AD · #4B",
    title: "카드사별 무이자 할부·청구할인 혜택 모음 (샘플 배너)",
    sub: "설정 탭 최하단 저피로 띠배너 위치 테스트",
  });
  bindSampleAdClicks(walletAd);

  bindWalletEvents();
}

function bindWalletEvents() {
  $("btn-add-gf-quick")?.addEventListener("click", () => openUploadModal("gifticon"));
  $("btn-add-card-quick")?.addEventListener("click", () => openUploadModal("card"));

  document.querySelectorAll("[data-open-gf]").forEach((btn) => {
    btn.addEventListener("click", () => openGifticonDetailModal(btn.dataset.openGf));
  });

  document.querySelectorAll("[data-del-gf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      deleteGifticon(store, btn.dataset.delGf);
      renderHome();
      renderWallet();
      showToast("기프티콘을 삭제했습니다.");
    });
  });

  document.querySelectorAll("[data-open-card]").forEach((btn) => {
    btn.addEventListener("click", () => openCardDetailModal(btn.dataset.openCard));
  });

  document.querySelectorAll("[data-del-card]").forEach((btn) => {
    btn.addEventListener("click", () => {
      deleteCard(store, btn.dataset.delCard);
      renderHome();
      renderWallet();
      showToast("카드를 삭제했습니다.");
    });
  });

  document.querySelectorAll("[data-boost-idx]").forEach((chk) => {
    chk.addEventListener("change", (e) => {
      const idx = Number(chk.dataset.boostIdx);
      const st = store.userCardStates[idx];
      if (!st.spend_goal_boost) {
        st.spend_goal_boost = {
          is_active: false,
          goal_label: "실적 채우기 목표",
          remaining_spend_krw: 100000,
          reward_value_krw: 10000,
          deadline: "2027-12-31",
        };
      }
      st.spend_goal_boost.is_active = e.target.checked;
      saveStore(store);
      $(`boost-editor-${idx}`)?.classList.toggle("hidden", !e.target.checked);
    });
  });

  document.querySelectorAll("[data-boost-field]").forEach((input) => {
    input.addEventListener("input", (e) => {
      const idx = Number(input.dataset.boostOwner);
      const field = input.dataset.boostField;
      const st = store.userCardStates[idx];
      if (!st) return;
      if (!st.spend_goal_boost) st.spend_goal_boost = { is_active: true };
      st.spend_goal_boost[field] =
        field === "goal_label" ? e.target.value : Math.max(0, Number(e.target.value) || 0);
      saveStore(store);

      const badge = $(`boost-rate-badge-${idx}`);
      if (badge) {
        badge.textContent = `(${calcBoostRateText(
          st.spend_goal_boost.remaining_spend_krw,
          st.spend_goal_boost.reward_value_krw
        )})`;
      }
    });
  });

  const lc = store.userLocalCurrencies?.[0];
  $("lc-name-input")?.addEventListener("input", (e) => {
    if (!lc) return;
    lc.name = e.target.value.trim() || "지역상품권";
    saveStore(store);
  });
  $("lc-balance-input")?.addEventListener("input", (e) => {
    if (!lc) return;
    lc.estimated_balance_krw = Math.max(0, Number(e.target.value) || 0);
    saveStore(store);
  });
  document.querySelectorAll("[data-lc-add]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!lc) return;
      lc.estimated_balance_krw = (lc.estimated_balance_krw || 0) + Number(btn.dataset.lcAdd);
      if ($("lc-balance-input")) $("lc-balance-input").value = lc.estimated_balance_krw;
      saveStore(store);
    });
  });
  document.querySelectorAll("[data-lc-set]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!lc) return;
      lc.estimated_balance_krw = Number(btn.dataset.lcSet);
      if ($("lc-balance-input")) $("lc-balance-input").value = lc.estimated_balance_krw;
      saveStore(store);
    });
  });

  const applySliderValue = (id, rawVal) => {
    let clamped = Number(rawVal);
    let unit = "%";
    if (id === "sl-pre" && lc) {
      clamped = Math.min(15, Math.max(0, clamped));
      lc.pre_discount_rate = clamped;
      unit = "%";
    } else if (id === "sl-payback" && lc) {
      clamped = Math.min(15, Math.max(0, clamped));
      lc.payback_event_rate = clamped;
      unit = "%";
    } else if (id === "sl-mile") {
      clamped = Math.min(35, Math.max(10, clamped));
      store.userSettings.mileage_value_krw.korean_air = clamped;
      unit = "원";
    }
    syncSliderUI(id, clamped, unit);
    saveStore(store);
  };

  ["sl-pre", "sl-payback", "sl-mile"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("input", (e) => applySliderValue(id, e.target.value));
    el.addEventListener("change", (e) => applySliderValue(id, e.target.value));
  });

  document.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [id, delta] = btn.dataset.step.split(":");
      const cur = Number($(id)?.value || 0);
      applySliderValue(id, cur + Number(delta));
    });
  });

  document.querySelectorAll("[data-preset-group]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applySliderValue(btn.dataset.presetGroup, btn.dataset.presetVal);
    });
  });

  $("chk-exhaust")?.addEventListener("change", (e) => {
    if (!lc) return;
    lc.always_exhaust_monthly = e.target.checked;
    saveStore(store);
  });

  $("chk-ad-samples")?.addEventListener("change", (e) => {
    store.userSettings.show_ad_samples = e.target.checked;
    saveStore(store);
    renderHome();
    renderHistory();
    renderWallet();
    showToast(e.target.checked ? "샘플 광고 미리보기를 켰습니다." : "샘플 광고 미리보기를 숨겼습니다.");
  });
}

/** 7. 보유 기프티콘 상세 · 사진 확인 및 수정 모달 */
function openGifticonDetailModal(gifticonId) {
  activeDetailGifticonId = gifticonId;
  $("gifticon-detail-modal").classList.remove("hidden");
  renderGifticonDetailModal();
}

function renderGifticonDetailModal() {
  const gf = store.userGifticons.find((g) => g.gifticon_id === activeDetailGifticonId);
  if (!gf) {
    $("gifticon-detail-modal").classList.add("hidden");
    return;
  }

  $("gifticon-detail-title").textContent = `${gf.brand_name} · ${gf.item_name}`;
  $("gifticon-detail-body").innerHTML = `
    <div class="bg-white rounded-2xl p-3.5 border border-slate-200/80 space-y-2.5 text-center">
      ${
        gf.image_data_url
          ? `<button id="btn-gf-zoom-img" class="block w-full active:opacity-80">
              <img src="${gf.image_data_url}" alt="기프티콘 이미지" class="max-h-56 mx-auto rounded-xl object-contain border border-slate-100" />
              <div class="text-[11px] font-extrabold text-[#1B56FD] mt-2">사진을 누르면 전체 화면으로 확대됩니다</div>
            </button>`
          : `<div class="py-6 text-xs text-slate-400">저장된 기프티콘 이미지가 없습니다.</div>`
      }
      <label class="inline-block px-3.5 py-2 rounded-xl bg-[#F4F6FA] text-[11px] font-bold text-slate-600 cursor-pointer active:scale-95">
        <input id="gf-replace-photo" type="file" accept="image/*" class="hidden" />
        ${gf.image_data_url ? "사진 교체하기" : "+ 쿠폰 사진 추가하기"}
      </label>
    </div>

    <div class="bg-white rounded-2xl p-4 border border-slate-200/80 space-y-2.5 text-xs">
      <label class="block space-y-1">
        <span class="text-[11px] font-bold text-slate-500">브랜드명</span>
        <input id="ed-gf-brand" type="text" value="${esc(gf.brand_name || "")}" class="w-full px-3 py-2.5 rounded-xl bg-[#F4F6FA] font-bold" />
      </label>
      <label class="block space-y-1">
        <span class="text-[11px] font-bold text-slate-500">상품명</span>
        <input id="ed-gf-item" type="text" value="${esc(gf.item_name || "")}" class="w-full px-3 py-2.5 rounded-xl bg-[#F4F6FA] font-bold" />
      </label>
      <div class="grid grid-cols-2 gap-2">
        <label class="block space-y-1">
          <span class="text-[11px] font-bold text-slate-500">유효기간</span>
          <input id="ed-gf-exp" type="date" value="${esc(gf.expires_at || "")}" class="w-full px-3 py-2.5 rounded-xl bg-[#F4F6FA] font-bold" />
        </label>
        <label class="block space-y-1">
          <span class="text-[11px] font-bold text-slate-500">금액권 금액 (원)</span>
          <input id="ed-gf-val" type="number" inputmode="numeric" value="${gf.face_value_krw ?? ""}" placeholder="선택" class="w-full px-3 py-2.5 rounded-xl bg-[#F4F6FA] font-bold tabular-nums" />
        </label>
      </div>
      <label class="block space-y-1">
        <span class="text-[11px] font-bold text-slate-500">바코드 번호</span>
        <input id="ed-gf-bar" type="text" value="${esc(gf.barcode || "")}" class="w-full px-3 py-2.5 rounded-xl bg-[#F4F6FA] font-mono font-bold" />
      </label>
    </div>

    <div class="flex gap-2">
      <button id="btn-gf-mark-used" class="px-4 py-3.5 rounded-2xl bg-slate-900 text-white text-xs font-extrabold active:scale-95">사용 완료</button>
      <button id="btn-gf-save-edit" class="flex-1 py-3.5 rounded-2xl bg-[#1B56FD] text-white text-xs font-extrabold shadow-md shadow-blue-500/25 active:scale-95">수정 저장</button>
    </div>`;

  $("btn-gf-zoom-img")?.addEventListener("click", () => openLightbox(gf.image_data_url));

  $("gf-replace-photo")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const thumb = await compressImageToDataUrl(file, 640, 0.62);
      updateGifticon(store, gf.gifticon_id, (item) => {
        item.image_data_url = thumb.base64Data;
      });
      renderWallet();
      renderGifticonDetailModal();
      showToast("기프티콘 사진을 저장했습니다.");
    } catch {
      showToast("사진을 불러오지 못했습니다.");
    }
  });

  $("btn-gf-save-edit")?.addEventListener("click", () => {
    updateGifticon(store, gf.gifticon_id, (item) => {
      item.brand_name = $("ed-gf-brand").value.trim() || item.brand_name;
      item.item_name = $("ed-gf-item").value.trim() || item.item_name;
      item.expires_at = $("ed-gf-exp").value || null;
      item.face_value_krw = $("ed-gf-val").value !== "" ? Number($("ed-gf-val").value) : null;
      item.remaining_balance_krw = item.face_value_krw;
      item.barcode = $("ed-gf-bar").value.trim() || null;
    });
    renderHome();
    renderWallet();
    $("gifticon-detail-modal").classList.add("hidden");
    showToast("기프티콘 정보를 수정했습니다.");
  });

  $("btn-gf-mark-used")?.addEventListener("click", () => {
    markGifticonUsed(store, gf.gifticon_id);
    renderHome();
    renderHistory();
    renderWallet();
    $("gifticon-detail-modal").classList.add("hidden");
    showToast("기프티콘을 사용 완료 처리했습니다.");
  });
}

/** 8. 보유카드 상세 요약 · 잔여 한도 확인 · 직접 수정 팝업 */
function openCardDetailModal(cardId) {
  activeDetailCardId = cardId;
  editingBenefitId = null;
  $("card-detail-modal").classList.remove("hidden");
  renderCardDetailModal();
}

function renderBenefitEditForm(b, tiers, isNew = false) {
  const tierOptions = tiers
    .map(
      (t) =>
        `<option value="${t.tier_index}" ${(b.required_tier_index ?? 0) === t.tier_index ? "selected" : ""}>${
          t.min_spend ? `${(t.min_spend / 10000).toLocaleString()}만원↑ 구간` : "실적 무관"
        }</option>`
    )
    .join("");

  return `
    <div class="p-3.5 rounded-2xl bg-blue-50/80 border border-blue-200 space-y-2.5 text-xs">
      <div class="font-extrabold text-[#1B56FD]">${isNew ? "신규 혜택 직접 추가" : "혜택 직접 수정"}</div>
      <label class="block space-y-1">
        <span class="text-[11px] font-bold text-slate-500">혜택명</span>
        <input id="ed-b-title" type="text" placeholder="예: 카페 10% 할인" value="${esc(b.title || "")}" class="w-full px-3 py-2 rounded-xl bg-white font-bold" />
      </label>
      <div class="grid grid-cols-2 gap-2">
        <label class="block space-y-1">
          <span class="text-[11px] font-bold text-slate-500">혜택률 (%)</span>
          <input id="ed-b-rate" type="number" step="0.1" value="${b.rate_percent ?? ""}" class="w-full px-3 py-2 rounded-xl bg-white font-bold tabular-nums" />
        </label>
        <label class="block space-y-1">
          <span class="text-[11px] font-bold text-slate-500">정액 할인 (원)</span>
          <input id="ed-b-flat" type="number" value="${b.flat_discount_krw ?? ""}" class="w-full px-3 py-2 rounded-xl bg-white font-bold tabular-nums" />
        </label>
        <label class="block space-y-1">
          <span class="text-[11px] font-bold text-slate-500">월 한도 (원, 빈칸=무제한)</span>
          <input id="ed-b-limit" type="number" value="${b.monthly_limit_krw ?? ""}" class="w-full px-3 py-2 rounded-xl bg-white font-bold tabular-nums" />
        </label>
        <label class="block space-y-1">
          <span class="text-[11px] font-bold text-slate-500">최소 결제액 (원)</span>
          <input id="ed-b-min" type="number" value="${b.min_tx_amount ?? ""}" class="w-full px-3 py-2 rounded-xl bg-white font-bold tabular-nums" />
        </label>
      </div>
      <label class="block space-y-1">
        <span class="text-[11px] font-bold text-slate-500">필요 전월 실적 구간</span>
        <select id="ed-b-tier" class="w-full px-3 py-2 rounded-xl bg-white font-bold">${tierOptions}</select>
      </label>
      <label class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white cursor-pointer">
        <span class="text-[11px] font-bold text-slate-700">기본 적립과 합산 (추가 적립형)</span>
        <input id="ed-b-additive" type="checkbox" ${b.additive_with_base ? "checked" : ""} class="w-4 h-4 accent-[#1B56FD]" />
      </label>
      <label class="block space-y-1">
        <span class="text-[11px] font-bold text-slate-500">대상 브랜드 (쉼표 구분, 비우면 업종 전체)</span>
        <input id="ed-b-brands" type="text" placeholder="예: taxi, kakaot, ut" value="${esc((b.match_brands || []).join(", "))}" class="w-full px-3 py-2 rounded-xl bg-white font-semibold" />
      </label>
      <label class="block space-y-1">
        <span class="text-[11px] font-bold text-slate-500">제외 조건 (줄바꿈 구분)</span>
        <textarea id="ed-b-excl" rows="2" class="w-full px-3 py-2 rounded-xl bg-white font-medium">${esc((b.exclusions || []).join("\n"))}</textarea>
      </label>
      <div class="flex gap-2 pt-1">
        <button id="btn-cancel-edit-b" class="px-3.5 py-2 rounded-xl bg-white text-slate-600 font-bold">취소</button>
        <button id="btn-save-edit-b" data-bid="${isNew ? "__NEW__" : esc(b.benefit_id)}" class="flex-1 py-2 rounded-xl bg-[#1B56FD] text-white font-extrabold">${isNew ? "혜택 추가 저장" : "수정 저장"}</button>
      </div>
    </div>`;
}

function renderCardDetailModal() {
  const cat = store.cardCatalogs.find((c) => c.card_id === activeDetailCardId);
  const st = store.userCardStates.find((s) => s.card_id === activeDetailCardId);
  if (!cat || !st) {
    $("card-detail-modal").classList.add("hidden");
    return;
  }

  const customLabels = cat.brand_labels || {};
  const pooledMap = buildPooledUsageMap(store.userCardStates || []);
  $("card-detail-title").textContent = `${cat.issuer} ${cat.card_name}`;

  const tiers = cat.prev_month_tiers?.length
    ? cat.prev_month_tiers
    : [{ tier_index: 0, min_spend: 0, total_monthly_limit: null }];

  const newDraftHtml =
    editingBenefitId === "__NEW__"
      ? renderBenefitEditForm(
          {
            title: "",
            rate_percent: 5,
            flat_discount_krw: null,
            monthly_limit_krw: 10000,
            min_tx_amount: null,
            required_tier_index: st.achieved_tier_index ?? 0,
            additive_with_base: false,
            match_brands: [],
            exclusions: [],
          },
          tiers,
          true
        )
      : "";

  const benefitsHtml = (cat.benefits || [])
    .map((b) => {
      if (editingBenefitId === b.benefit_id) {
        return renderBenefitEditForm(b, tiers, false);
      }

      const stInfo = getBenefitStatus(cat, st, b, pooledMap);
      const brandNames =
        Array.isArray(b.match_brands) && b.match_brands.length
          ? b.match_brands.map((id) => resolveBrandInfo(id, customLabels).name)
          : [];
      const catNames = (b.match_categories || []).map(getCategoryLabel);
      const rateLabel = b.rate_percent
        ? `${b.rate_percent}%`
        : b.flat_discount_krw
          ? `${b.flat_discount_krw.toLocaleString()}원`
          : "조건부";
      const limitLabel = b.monthly_limit_krw != null ? `월 ${b.monthly_limit_krw.toLocaleString()}원 한도` : "한도 제한 없음";
      const minLabel = b.min_tx_amount ? `건당 ${b.min_tx_amount.toLocaleString()}원↑` : null;

      let remBadge = "";
      if (!stInfo.isTierMet) {
        remBadge = `<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-extrabold">실적 미달(비활성)</span>`;
      } else if (b.monthly_limit_krw != null) {
        const rem = Math.max(0, b.monthly_limit_krw - stInfo.usedKrw);
        remBadge =
          rem <= 0
            ? `<span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-600 text-[10px] font-extrabold tabular-nums">한도 소진 (0 / ${b.monthly_limit_krw.toLocaleString()}원)</span>`
            : `<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-extrabold tabular-nums">잔여 ${rem.toLocaleString()} / ${b.monthly_limit_krw.toLocaleString()}원</span>`;
      }

      return `
      <div class="p-3.5 rounded-2xl bg-white border ${!stInfo.isTierMet ? "border-amber-200 opacity-80" : "border-slate-200/80"} space-y-2">
        <div class="flex items-start justify-between gap-2">
          <div class="space-y-1">
            <div class="text-xs font-extrabold text-[#0F172A]">${esc(b.title)}</div>
            <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              <span class="text-[#1B56FD]">${rateLabel}</span>
              ${b.additive_with_base ? `<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">+기본적립 합산</span>` : ""}
              <span class="text-slate-400">·</span>
              <span class="text-slate-600">${limitLabel}</span>
              ${minLabel ? `<span class="text-slate-400">·</span><span class="text-slate-600">${minLabel}</span>` : ""}
            </div>
            ${remBadge ? `<div>${remBadge}</div>` : ""}
          </div>
          <div class="flex gap-1 shrink-0">
            <button data-edit-b="${esc(b.benefit_id)}" class="px-2.5 py-1 rounded-lg bg-[#F4F6FA] text-[11px] font-bold text-[#1B56FD]">수정</button>
            <button data-del-b="${esc(b.benefit_id)}" class="px-2 py-1 rounded-lg bg-rose-50 text-[11px] font-bold text-rose-500">삭제</button>
          </div>
        </div>
        <div class="flex flex-wrap gap-1">
          ${
            brandNames.length
              ? brandNames.map((n) => `<span class="px-2 py-0.5 rounded-md bg-slate-100 text-[10px] font-bold text-slate-700">${esc(n)}</span>`).join("")
              : catNames.map((n) => `<span class="px-2 py-0.5 rounded-md bg-blue-50 text-[10px] font-bold text-[#1B56FD]">업종: ${esc(n)}</span>`).join("")
          }
        </div>
        ${
          b.exclusions?.length
            ? `<div class="text-[10px] text-rose-600 bg-rose-50/70 px-2.5 py-1.5 rounded-xl">제외: ${esc(b.exclusions.join(" / "))}</div>`
            : ""
        }
      </div>`;
    })
    .join("");

  const vouchersHtml = (cat.vouchers || []).length
    ? cat.vouchers
        .map(
          (v) => `
          <div class="p-3 rounded-2xl bg-white border border-slate-200/80 flex items-center justify-between gap-2">
            <div>
              <div class="text-xs font-extrabold text-[#0F172A]">${esc(v.title)}</div>
              <div class="text-[11px] text-slate-500 mt-0.5">가치 ${(v.value_krw || 0).toLocaleString()}원 ${v.min_tx_amount ? `· ${v.min_tx_amount.toLocaleString()}원↑ 결제 시` : ""}</div>
            </div>
            <button data-del-v="${esc(v.voucher_id)}" class="px-2 py-1 rounded-lg bg-rose-50 text-[11px] font-bold text-rose-500 shrink-0">삭제</button>
          </div>`
        )
        .join("")
    : `<p class="text-[11px] text-slate-400">등록된 카드 연동 바우처가 없습니다.</p>`;

  const flagsHtml = (cat.review_flags || []).length
    ? `
      <div class="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-1 text-[11px] text-amber-900">
        <div class="font-extrabold">AI 파싱 검수 참고사항</div>
        ${cat.review_flags.map((f) => `<div>• ${esc(f)}</div>`).join("")}
      </div>`
    : "";

  const totalUsedMonth = st.used_total_discount_krw || 0;
  const benefitUsageCount = Object.values(st.used_by_benefit || {}).reduce((s, u) => s + (u.used_krw || 0), 0);

  $("card-detail-body").innerHTML = `
    <div class="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3 text-xs">
      <div class="grid grid-cols-2 gap-2">
        <label class="block space-y-1">
          <span class="text-[11px] font-bold text-slate-500">카드사</span>
          <input id="cd-issuer" type="text" value="${esc(cat.issuer)}" class="w-full px-3 py-2 rounded-xl bg-[#F4F6FA] font-bold" />
        </label>
        <label class="block space-y-1">
          <span class="text-[11px] font-bold text-slate-500">카드명</span>
          <input id="cd-name" type="text" value="${esc(cat.card_name)}" class="w-full px-3 py-2 rounded-xl bg-[#F4F6FA] font-bold" />
        </label>
      </div>
      <div class="space-y-1.5">
        <span class="text-[11px] font-bold text-slate-500">현재 적용할 전월 실적 구간</span>
        <div class="flex flex-wrap gap-1.5">
          ${tiers
            .map(
              (t) => `
              <button data-select-tier="${t.tier_index}" class="px-3 py-1.5 rounded-xl text-[11px] font-extrabold transition ${
                (st.achieved_tier_index ?? 0) === t.tier_index
                  ? "bg-[#1B56FD] text-white"
                  : "bg-[#F4F6FA] text-slate-600"
              }">
                ${t.min_spend ? `${(t.min_spend / 10000).toLocaleString()}만원↑` : "실적 무관"}
                ${t.total_monthly_limit ? ` (통합 ${(t.total_monthly_limit / 10000).toLocaleString()}만)` : ""}
              </button>`
            )
            .join("")}
        </div>
      </div>

      <!-- 이번 달 사용 한도 현황 & 수동 초기화 -->
      <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F4F6FA]">
        <div>
          <div class="text-[10px] font-bold text-slate-500">이번 달 누적 사용 혜택 (${esc(st.usage_month || getCurrentYearMonth())})</div>
          <div class="text-xs font-extrabold text-[#0F172A] tabular-nums">${Math.max(totalUsedMonth, benefitUsageCount).toLocaleString()}원 사용됨</div>
        </div>
        <button id="btn-reset-card-usage" class="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-[11px] font-extrabold text-slate-700 active:scale-95">
          사용 한도 초기화
        </button>
      </div>

      <button id="btn-save-card-meta" class="w-full py-2.5 rounded-xl bg-[#0F172A] text-white text-xs font-extrabold active:scale-[0.99]">
        카드명 변경 저장
      </button>
    </div>

    ${flagsHtml}

    <div class="space-y-2.5">
      <div class="flex items-center justify-between px-1">
        <h3 class="text-xs font-extrabold text-slate-600">등록된 혜택 (${cat.benefits?.length || 0}건)</h3>
        <button id="btn-add-benefit" class="text-xs font-extrabold text-[#1B56FD]">+ 혜택 수동 추가</button>
      </div>
      <div class="space-y-2">
        ${newDraftHtml}
        ${benefitsHtml || (!newDraftHtml ? `<p class="text-xs text-slate-400 px-1">등록된 혜택이 없습니다.</p>` : "")}
      </div>
    </div>

    <div class="space-y-2">
      <h3 class="text-xs font-extrabold text-slate-600 px-1">카드 연동 바우처 (${cat.vouchers?.length || 0}건)</h3>
      <div class="space-y-2">${vouchersHtml}</div>
    </div>

    <details class="p-3.5 rounded-2xl bg-white border border-slate-200/80">
      <summary class="text-xs font-extrabold text-slate-600 cursor-pointer">추출 데이터 + 한도 상태(JSON) 원문 보기</summary>
      <div class="mt-2.5 space-y-2">
        <button id="btn-copy-card-json" class="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold">JSON 전체 복사</button>
        <pre class="p-3 rounded-xl bg-slate-950 text-emerald-300 text-[10px] overflow-x-auto max-h-60 select-text">${esc(JSON.stringify({ catalog: cat, state: st }, null, 2))}</pre>
      </div>
    </details>`;

  bindCardDetailEvents(cat, st);
}

function bindCardDetailEvents(cat, st) {
  $("btn-save-card-meta")?.addEventListener("click", () => {
    updateCardCatalog(store, cat.card_id, (c) => {
      c.issuer = $("cd-issuer").value.trim() || c.issuer;
      c.card_name = $("cd-name").value.trim() || c.card_name;
    });
    renderWallet();
    renderCardDetailModal();
    showToast("카드 기본 정보를 저장했습니다.");
  });

  $("btn-reset-card-usage")?.addEventListener("click", () => {
    resetCardMonthlyUsage(store, cat.card_id);
    renderHome();
    renderWallet();
    renderCardDetailModal();
    showToast("이번 달 카드 사용 한도를 초기화했습니다.");
  });

  document.querySelectorAll("[data-select-tier]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.selectTier);
      updateCardState(store, cat.card_id, (s) => {
        s.achieved_tier_index = idx;
      });
      renderHome();
      renderWallet();
      renderCardDetailModal();
      showToast("전월 실적 구간을 변경했습니다.");
    });
  });

  document.querySelectorAll("[data-edit-b]").forEach((btn) => {
    btn.addEventListener("click", () => {
      editingBenefitId = btn.dataset.editB;
      renderCardDetailModal();
    });
  });

  $("btn-add-benefit")?.addEventListener("click", () => {
    editingBenefitId = "__NEW__";
    renderCardDetailModal();
  });

  $("btn-cancel-edit-b")?.addEventListener("click", () => {
    editingBenefitId = null;
    renderCardDetailModal();
  });

  $("btn-save-edit-b")?.addEventListener("click", (e) => {
    const bid = e.currentTarget.dataset.bid;
    const rawBrands = $("ed-b-brands").value
      .split(",")
      .map((s) => normalizeBrandId(s))
      .filter(Boolean);
    const exclusions = $("ed-b-excl").value
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    const fields = {
      title: $("ed-b-title").value.trim() || "신규 혜택",
      rate_percent: $("ed-b-rate").value !== "" ? Number($("ed-b-rate").value) : null,
      flat_discount_krw: $("ed-b-flat").value !== "" ? Number($("ed-b-flat").value) : null,
      monthly_limit_krw: $("ed-b-limit").value !== "" ? Number($("ed-b-limit").value) : null,
      min_tx_amount: $("ed-b-min").value !== "" ? Number($("ed-b-min").value) : null,
      required_tier_index: Number($("ed-b-tier")?.value || 0),
      additive_with_base: Boolean($("ed-b-additive")?.checked),
      match_brands: rawBrands.length ? rawBrands : null,
      exclusions,
    };

    updateCardCatalog(store, cat.card_id, (c) => {
      if (!Array.isArray(c.benefits)) c.benefits = [];
      if (bid === "__NEW__") {
        c.benefits.unshift({
          benefit_id: `b_manual_${Date.now()}`,
          match_categories: ["all"],
          reward_type: "discount",
          ...fields,
        });
      } else {
        const target = c.benefits.find((b) => b.benefit_id === bid);
        if (target) Object.assign(target, fields);
      }
    });

    editingBenefitId = null;
    renderHome();
    renderWallet();
    renderCardDetailModal();
    showToast(bid === "__NEW__" ? "신규 혜택을 추가했습니다." : "혜택을 수정했습니다.");
  });

  document.querySelectorAll("[data-del-b]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const bid = btn.dataset.delB;
      updateCardCatalog(store, cat.card_id, (c) => {
        c.benefits = (c.benefits || []).filter((b) => b.benefit_id !== bid);
      });
      renderHome();
      renderWallet();
      renderCardDetailModal();
      showToast("혜택을 삭제했습니다.");
    });
  });

  document.querySelectorAll("[data-del-v]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const vid = btn.dataset.delV;
      updateCardCatalog(store, cat.card_id, (c) => {
        c.vouchers = (c.vouchers || []).filter((v) => v.voucher_id !== vid);
      });
      renderHome();
      renderWallet();
      renderCardDetailModal();
      showToast("바우처를 삭제했습니다.");
    });
  });

  $("btn-copy-card-json")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ catalog: cat, state: st }, null, 2));
      showToast("카드 데이터 및 상태 JSON을 복사했습니다.");
    } catch {
      showToast("복사 권한이 없습니다. 아래 텍스트를 직접 선택해 주세요.");
    }
  });
}

/** 9. 제미나이 AI 등록 모달 및 이미지 자동 압축 · 스크롤 캡처 분할 */
function openUploadModal(mode = "gifticon") {
  setUploadMode(mode);
  $("upload-modal").classList.remove("hidden");
}

function setUploadMode(mode) {
  uploadMode = mode;
  pendingParsed = null;
  $("upload-file-input").value = "";
  $("upload-error").classList.add("hidden");
  $("upload-loading").classList.add("hidden");
  $("upload-preview-form").classList.add("hidden");
  $("upload-dropzone").classList.remove("hidden");

  const isGf = mode === "gifticon";
  $("tab-upload-gifticon").className = isGf
    ? "py-2.5 text-xs font-extrabold rounded-xl bg-white text-[#1B56FD] shadow-sm transition"
    : "py-2.5 text-xs font-bold rounded-xl text-slate-500 transition";
  $("tab-upload-card").className = !isGf
    ? "py-2.5 text-xs font-extrabold rounded-xl bg-white text-[#1B56FD] shadow-sm transition"
    : "py-2.5 text-xs font-bold rounded-xl text-slate-500 transition";

  $("upload-file-input").accept = isGf ? "image/*" : "application/pdf,image/*";
  $("upload-file-input").multiple = !isGf;
  $("upload-guide-title").textContent = isGf ? "기프티콘 이미지 선택" : "카드 설명서 PDF · 스크롤 캡처";
  $("upload-guide-sub").textContent = isGf
    ? "고화질 사진은 자동 압축되며, 팝업 확인용 사진도 함께 저장됩니다"
    : "긴 스크롤 캡처는 자동 분할 분석 후 원본을 저장하지 않고 폐기합니다 (여러 장 선택 가능)";
}

function compressImageToDataUrl(file, maxDim = 1280, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("이미지를 읽지 못했습니다."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("지원하지 않는 이미지 형식입니다."));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve({ mimeType: "image/jpeg", base64Data: canvas.toDataURL("image/jpeg", quality) });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function readPdfToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (file.size > 4.2 * 1024 * 1024) {
      reject(new Error("PDF 용량이 4.2MB를 초과합니다. 주요 혜택 페이지만 캡처해 올려주세요."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("PDF 파일을 읽지 못했습니다."));
    reader.onload = () => resolve({ mimeType: "application/pdf", base64Data: reader.result });
    reader.readAsDataURL(file);
  });
}

async function handleFileUpload(fileList) {
  if (!fileList || fileList.length === 0) return;
  const loadingTextEl = $("upload-loading")?.querySelector("p");

  $("upload-error").classList.add("hidden");
  $("upload-preview-form").classList.add("hidden");
  $("upload-dropzone").classList.add("hidden");
  $("upload-loading").classList.remove("hidden");

  try {
    let filesToSend = [];
    let savedThumbUrl = null;

    if (uploadMode === "gifticon") {
      const file = fileList[0];
      if (loadingTextEl) loadingTextEl.textContent = "기프티콘 이미지를 분석하고 있습니다...";
      const encoded = await compressImageToDataUrl(file, 1280, 0.82);
      const thumb = await compressImageToDataUrl(file, 640, 0.62);
      savedThumbUrl = thumb.base64Data;
      filesToSend = [encoded];
    } else {
      const firstFile = fileList[0];
      const isPdf =
        firstFile.type === "application/pdf" ||
        firstFile.name.toLowerCase().endsWith(".pdf");

      if (isPdf) {
        if (loadingTextEl) loadingTextEl.textContent = "카드 PDF를 분석하고 있습니다... (약 10~20초)";
        const encoded = await readPdfToDataUrl(firstFile);
        filesToSend = [encoded];
      } else {
        if (loadingTextEl) loadingTextEl.textContent = "캡처 해상도 확인 및 자동 분할 준비 중...";
        const sliced = await prepareCardImageSlices(fileList);
        filesToSend = sliced.files;
        if (loadingTextEl) {
          loadingTextEl.textContent = sliced.wasSliced
            ? `긴 스크롤 이미지 → ${sliced.sliceCount}조각 자동 분할 완료 (${sliced.totalKB}KB) · AI 분석 중...`
            : `캡처 ${sliced.sliceCount}장 압축 완료 (${sliced.totalKB}KB) · AI 분석 중...`;
        }
      }
    }

    const res = await fetch("/.netlify/functions/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: uploadMode,
        files: filesToSend,
      }),
    });

    filesToSend = [];

    const rawText = await res.text();
    let data = null;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error(`서버 응답 시간 초과 또는 비정상 응답 (HTTP ${res.status})`);
    }

    if (!res.ok || !data.ok) {
      throw new Error(data.error || data.detail?.message || `서버 오류 (${res.status})`);
    }

    pendingParsed = { mode: uploadMode, parsed: data.parsed, imageDataUrl: savedThumbUrl };
    renderParsedPreview(uploadMode, data.parsed, savedThumbUrl);
  } catch (err) {
    $("upload-error").textContent = `분석 실패: ${err.message}`;
    $("upload-error").classList.remove("hidden");
    $("upload-dropzone").classList.remove("hidden");
  } finally {
    $("upload-loading").classList.add("hidden");
    if (loadingTextEl) loadingTextEl.textContent = "AI가 내용을 분석하고 있습니다... (약 10~20초 소요)";
  }
}

function findMatchingExistingCard(parsed) {
  const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, "");
  const targetName = norm(parsed.card_name);
  if (!targetName) return null;
  return store.cardCatalogs.find((c) => {
    const cur = norm(c.card_name);
    return cur === targetName || cur.includes(targetName) || targetName.includes(cur);
  });
}

function renderParsedPreview(mode, p, imageDataUrl = null) {
  const form = $("upload-preview-form");
  form.classList.remove("hidden");

  if (mode === "gifticon") {
    form.innerHTML = `
      ${p.needs_user_check ? `<div class="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-900">유효기간 또는 바코드 인식이 불확실합니다. 아래 값을 확인해 주세요.</div>` : ""}
      ${imageDataUrl ? `<img src="${imageDataUrl}" alt="" class="max-h-36 mx-auto rounded-2xl border border-slate-200 object-contain" />` : ""}
      <div class="space-y-2.5 text-xs">
        <label class="block space-y-1">
          <span class="font-bold text-slate-500">브랜드명</span>
          <input id="p-gf-brand" type="text" value="${esc(p.brand_name || "")}" class="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F6FA] font-bold" />
        </label>
        <label class="block space-y-1">
          <span class="font-bold text-slate-500">상품명</span>
          <input id="p-gf-item" type="text" value="${esc(p.item_name || "")}" class="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F6FA] font-bold" />
        </label>
        <div class="grid grid-cols-2 gap-2">
          <label class="block space-y-1">
            <span class="font-bold text-slate-500">유효기간 (YYYY-MM-DD)</span>
            <input id="p-gf-exp" type="date" value="${esc(p.expires_at || "")}" class="w-full px-3 py-2.5 rounded-xl bg-[#F4F6FA] font-bold" />
          </label>
          <label class="block space-y-1">
            <span class="font-bold text-slate-500">금액권 금액 (선택)</span>
            <input id="p-gf-val" type="number" value="${p.face_value_krw ?? ""}" placeholder="원" class="w-full px-3 py-2.5 rounded-xl bg-[#F4F6FA] font-bold" />
          </label>
        </div>
        <label class="block space-y-1">
          <span class="font-bold text-slate-500">바코드 번호</span>
          <input id="p-gf-bar" type="text" value="${esc(p.barcode || "")}" class="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F6FA] font-mono font-bold" />
        </label>
      </div>
      <div class="flex gap-2 pt-2">
        <button id="btn-retry-upload" class="px-4 py-3.5 rounded-2xl bg-slate-100 text-xs font-bold text-slate-600">다시 올리기</button>
        <button id="btn-save-parsed" class="flex-1 py-3.5 rounded-2xl bg-[#1B56FD] text-white text-xs font-extrabold shadow-md shadow-blue-500/25">내 지갑에 저장</button>
      </div>`;
  } else {
    const flags = Array.isArray(p.review_flags) ? p.review_flags : [];
    const benefits = Array.isArray(p.benefits) ? p.benefits : [];
    const matchedCard = findMatchingExistingCard(p);

    form.innerHTML = `
      <div class="grid grid-cols-2 gap-2 text-xs">
        <label class="block space-y-1">
          <span class="font-bold text-slate-500">카드사</span>
          <input id="p-card-issuer" type="text" value="${esc(p.issuer || "")}" class="w-full px-3 py-2.5 rounded-xl bg-[#F4F6FA] font-bold" />
        </label>
        <label class="block space-y-1">
          <span class="font-bold text-slate-500">카드명</span>
          <input id="p-card-name" type="text" value="${esc(p.card_name || "")}" class="w-full px-3 py-2.5 rounded-xl bg-[#F4F6FA] font-bold" />
        </label>
      </div>
      ${
        matchedCard
          ? `<label class="flex items-center justify-between gap-2 p-3 rounded-2xl bg-blue-50 border border-blue-200 text-[11px] font-bold text-[#1B56FD]">
              <span>기존 "${esc(matchedCard.issuer)} ${esc(matchedCard.card_name)}" 덮어쓰기 (중복 방지)</span>
              <input id="chk-replace-card" type="checkbox" checked class="w-4 h-4 accent-[#1B56FD] shrink-0" />
            </label>`
          : ""
      }
      <div class="p-3.5 rounded-2xl bg-[#F4F6FA] space-y-1.5">
        <div class="text-xs font-extrabold text-[#1B56FD]">추출된 혜택 ${benefits.length}건 · 바우처 ${p.vouchers?.length || 0}건</div>
        <ul class="text-[11px] text-slate-600 space-y-1 max-h-32 overflow-y-auto">
          ${benefits.map((b) => `<li>• ${esc(b.title)} ${b.rate_percent ? `(${b.rate_percent}%${b.additive_with_base ? " +기본합산" : ""})` : ""} ${b.monthly_limit_krw ? `· 월 ${b.monthly_limit_krw.toLocaleString()}원` : ""}</li>`).join("") || "<li>추출된 혜택 없음</li>"}
        </ul>
      </div>
      ${
        flags.length
          ? `<div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-1">
              <div class="font-extrabold">AI 검수 참고 사항</div>
              ${flags.map((f) => `<div>• ${esc(f)}</div>`).join("")}
            </div>`
          : ""
      }
      <div class="flex gap-2 pt-2">
        <button id="btn-retry-upload" class="px-4 py-3.5 rounded-2xl bg-slate-100 text-xs font-bold text-slate-600">다시 올리기</button>
        <button id="btn-save-parsed" class="flex-1 py-3.5 rounded-2xl bg-[#1B56FD] text-white text-xs font-extrabold shadow-md shadow-blue-500/25">내 카드로 저장</button>
      </div>`;
  }

  $("btn-retry-upload").addEventListener("click", () => setUploadMode(mode));
  $("btn-save-parsed").addEventListener("click", () => {
    if (mode === "gifticon") {
      addGifticon(store, {
        ...p,
        brand_name: $("p-gf-brand").value.trim() || p.brand_name,
        item_name: $("p-gf-item").value.trim() || p.item_name,
        expires_at: $("p-gf-exp").value || null,
        face_value_krw: $("p-gf-val").value ? Number($("p-gf-val").value) : null,
        barcode: $("p-gf-bar").value.trim() || null,
        image_data_url: imageDataUrl,
      });
      showToast("기프티콘과 사진을 지갑에 등록했습니다.");
    } else {
      const matchedCard = findMatchingExistingCard(p);
      const shouldReplace = Boolean(matchedCard && $("chk-replace-card")?.checked);
      const saved = addParsedCard(
        store,
        {
          ...p,
          issuer: $("p-card-issuer").value.trim() || p.issuer,
          card_name: $("p-card-name").value.trim() || p.card_name,
        },
        { replaceCardId: shouldReplace ? matchedCard.card_id : null }
      );
      showToast(shouldReplace ? "기존 카드 혜택을 최신 정보로 교체했습니다." : "카드가 지갑에 등록되었습니다.");
      $("upload-modal").classList.add("hidden");
      renderHome();
      renderWallet();
      openCardDetailModal(saved.card_id);
      return;
    }
    $("upload-modal").classList.add("hidden");
    renderHome();
    renderWallet();
  });
}

/** 10. 초기 이벤트 연결 */
function init() {
  renderHome();
  renderHistory();
  renderWallet();
  fetchNearbyPlaces();
  initSwipeNavigation();
  initBackButtonGuard();

  $("btn-gps-refresh").addEventListener("click", fetchNearbyPlaces);
  $("btn-open-upload").addEventListener("click", () => openUploadModal("gifticon"));
  $("btn-close-upload").addEventListener("click", () => $("upload-modal").classList.add("hidden"));
  $("btn-close-card-detail").addEventListener("click", () => $("card-detail-modal").classList.add("hidden"));
  $("btn-close-gifticon-detail").addEventListener("click", () => $("gifticon-detail-modal").classList.add("hidden"));
  $("btn-close-lightbox").addEventListener("click", () => $("image-lightbox").classList.add("hidden"));
  $("image-lightbox").addEventListener("click", (e) => {
    if (e.target.id === "image-lightbox") $("image-lightbox").classList.add("hidden");
  });

  $("tab-upload-gifticon").addEventListener("click", () => setUploadMode("gifticon"));
  $("tab-upload-card").addEventListener("click", () => setUploadMode("card"));
  $("upload-file-input").addEventListener("change", (e) => handleFileUpload(e.target.files));

  $("my-brands-toggle").addEventListener("click", () => {
    isBrandsExpanded = !isBrandsExpanded;
    renderHome();
  });

  $("btn-close-sheet").addEventListener("click", () => $("result-sheet").classList.add("hidden"));
  $("res-amount-input").addEventListener("input", renderRecommendationResult);
  $("btn-clear-amount").addEventListener("click", () => {
    $("res-amount-input").value = "";
    renderRecommendationResult();
  });
  document.querySelectorAll(".amt-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      $("res-amount-input").value = chip.dataset.chip;
      renderRecommendationResult();
    });
  });

  $("search-input").addEventListener("input", (e) => {
    const q = e.target.value.trim();
    const box = $("search-results");
    if (!q) {
      box.classList.add("hidden");
      return;
    }
    const matches = searchBrands(q);
    box.classList.remove("hidden");
    box.innerHTML =
      matches
        .map(
          (b) =>
            `<button data-s-id="${b.brandId}" class="w-full text-left px-4 py-3.5 text-sm font-bold hover:bg-slate-50 border-b border-slate-100 flex items-center justify-between">
              <span>${esc(b.name)}</span>
              <span class="text-[11px] font-semibold text-slate-400">${esc(getCategoryLabel(b.category))}</span>
            </button>`
        )
        .join("") +
      `<button id="btn-custom-search" class="w-full text-left px-4 py-3.5 text-xs font-bold text-[#1B56FD] bg-blue-50/40">"${esc(q)}" 일반 가맹점으로 바로 조회 →</button>`;

    box.querySelectorAll("[data-s-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const b = BRAND_DICTIONARY.find((x) => x.brandId === btn.dataset.sId);
        box.classList.add("hidden");
        $("search-input").value = "";
        openRecommendation({ displayName: b.name, brandId: b.brandId, category: b.category, isShopInShop: false });
      });
    });

    $("btn-custom-search")?.addEventListener("click", () => {
      box.classList.add("hidden");
      $("search-input").value = "";
      openRecommendation(normalizeMerchant({ placeName: q }));
    });
  });

  $("tab-home").addEventListener("click", () => switchTab(0));
  $("tab-history").addEventListener("click", () => switchTab(1));
  $("tab-wallet").addEventListener("click", () => switchTab(2));

  $("btn-reset-demo").addEventListener("click", () => {
    store = resetStore();
    historyYearMonth = getCurrentYearMonth();
    historyFilterType = "all";
    renderHome();
    renderHistory();
    renderWallet();
    showToast("제이드클래식 공식 약관 기본 데이터로 초기화되었습니다.");
  });
}

init();
