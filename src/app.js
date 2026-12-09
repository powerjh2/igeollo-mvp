// src/app.js
import { recommendPayment } from "./recommender.js";
import {
  BRAND_DICTIONARY,
  CORE_CATEGORIES,
  CATEGORY_LABELS,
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
  deleteGifticon,
  markGifticonUsed,
  addParsedCard,
  updateCardCatalog,
  updateCardState,
  deleteCard,
  recordPaymentComplete,
} from "./store.js";

let store = loadStore();
let activeMerchant = null;
let uploadMode = "gifticon"; // "gifticon" | "card"
let pendingParsed = null;
let isBrandsExpanded = false;
let activeDetailCardId = null;
let editingBenefitId = null;

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2400);
}

/** 모든 보유 카드의 brand_labels를 하나로 병합 */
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

/** 2. 홈 화면: 한글화된 내 브랜드 6개 압축 + 카테고리별 전체 펼침 */
function renderHome() {
  const customLabels = getMergedBrandLabels();
  const brandMap = new Map();

  for (const g of store.userGifticons.filter((x) => x.status === "active")) {
    const info = resolveBrandInfo(g.brand_id, customLabels, "all");
    brandMap.set(info.brandId, {
      brandId: info.brandId,
      name: g.brand_name || info.name,
      category: info.category,
      priority: 999,
      hasGifticon: true,
      maxRate: 0,
    });
  }

  for (const c of store.cardCatalogs) {
    for (const b of c.benefits || []) {
      const fallbackCat = Array.isArray(b.match_categories) ? b.match_categories[0] : "all";
      const rate = Number(b.rate_percent) || 0;
      for (const rawId of b.match_brands || []) {
        const info = resolveBrandInfo(rawId, customLabels, fallbackCat);
        const existing = brandMap.get(info.brandId);
        if (existing) {
          existing.maxRate = Math.max(existing.maxRate || 0, rate);
          continue;
        }
        brandMap.set(info.brandId, {
          brandId: info.brandId,
          name: info.name,
          category: info.category === "all" ? fallbackCat : info.category,
          priority: info.priority,
          hasGifticon: false,
          maxRate: rate,
        });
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
        });
      }
    }
  }

  // 정렬: 보유 쿠폰 최우선 → 오프라인/생활 고빈도 우선순위 → 혜택률 높은 순 (자동납부 OTT는 기본 6개에서 후순위)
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

  const renderChip = (b) => `
    <button data-brand-id="${esc(b.brandId)}" class="px-3.5 py-2 rounded-2xl bg-white border border-slate-200/80 shadow-xs text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5 active:scale-95 transition">
      <span>${esc(b.name)}</span>
      ${b.hasGifticon ? '<span class="px-1.5 py-0.5 text-[10px] font-extrabold rounded-md bg-[#FF5A36]/12 text-[#FF5A36]">쿠폰</span>' : ""}
      ${!b.hasGifticon && b.maxRate >= 10 ? `<span class="text-[10px] font-extrabold text-[#1B56FD]">${b.maxRate}%</span>` : ""}
    </button>`;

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
    // 펼침 상태: 카테고리별 깔끔하게 분류 표시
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
}

/** 3. 추천 결과 바텀시트 */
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

  let html = "";

  if (result.tier1Alerts.length > 0) {
    html += result.tier1Alerts
      .map(
        (item) => `
        <div class="p-4 rounded-3xl bg-[#FF5A36] text-white shadow-lg shadow-orange-500/25 space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-white/20">소멸 임박 최우선 · D-${item.daysLeft}</span>
            ${item.type === "gifticon" ? `<button data-use-gf="${esc(item.id)}" class="px-3 py-1 rounded-full bg-white text-[#FF5A36] text-xs font-extrabold active:scale-95">사용 완료</button>` : ""}
          </div>
          <div class="text-lg font-extrabold">${esc(item.name)}</div>
          ${item.barcode ? `<div class="p-2.5 rounded-xl bg-white text-[#0F172A] text-center font-mono text-sm font-bold tracking-widest">${esc(item.barcode)}</div>` : ""}
          <p class="text-xs text-white/90">${esc(item.reason)}</p>
        </div>`
      )
      .join("");
  }

  if (result.tier2Badges.length > 0) {
    html += result.tier2Badges
      .map(
        (item) => `
        <div class="p-3.5 rounded-2xl bg-white border border-slate-200 flex items-center justify-between gap-2">
          <div>
            <div class="text-xs font-extrabold text-[#0F172A]">보유 쿠폰 · ${esc(item.name)}</div>
            <div class="text-[11px] text-slate-500">유효기간 여유 (D-${item.daysLeft})</div>
          </div>
          <button data-use-gf="${esc(item.id)}" class="px-3 py-1.5 rounded-full bg-slate-900 text-white text-[11px] font-bold shrink-0">사용 완료</button>
        </div>`
      )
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
          <button data-complete-idx="${idx}" class="w-full mt-1 py-3 rounded-2xl text-xs font-extrabold active:scale-[0.98] transition ${
            isFirst ? "bg-[#00C896] text-[#0F172A]" : "bg-[#F4F6FA] text-slate-700"
          }">
            이 수단으로 ${amountKrw.toLocaleString()}원 결제 완료 기록
          </button>
        </div>`;
      })
      .join("");
  }

  $("res-body").innerHTML = html;

  $("res-body").querySelectorAll("[data-use-gf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      markGifticonUsed(store, btn.dataset.useGf);
      renderHome();
      renderWallet();
      renderRecommendationResult();
      showToast("기프티콘을 사용 완료 처리했습니다.");
    });
  });

  $("res-body").querySelectorAll("[data-complete-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const opt = result.recommendations[Number(btn.dataset.completeIdx)];
      recordPaymentComplete(store, opt, amountKrw);
      renderWallet();
      $("result-sheet").classList.add("hidden");
      showToast(`${opt.name} 결제 기록이 반영되었습니다.`);
    });
  });
}

/** 4. 내 지갑 & 슬라이더 설정 화면 */
function renderSliderControl({ id, label, value, min, max, step, unit, presets }) {
  return `
    <div class="space-y-2">
      <div class="flex items-center justify-between text-xs font-bold">
        <span class="text-slate-600">${label}</span>
        <span class="text-sm font-extrabold text-[#1B56FD] tabular-nums">${value}${unit}</span>
      </div>
      <div class="flex items-center gap-2.5">
        <button data-step="${id}:${-step}" class="w-8 h-8 rounded-xl bg-[#F4F6FA] font-extrabold text-slate-700 active:scale-95">-</button>
        <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" class="flex-1" />
        <button data-step="${id}:${step}" class="w-8 h-8 rounded-xl bg-[#F4F6FA] font-extrabold text-slate-700 active:scale-95">+</button>
      </div>
      <div class="flex gap-1.5">
        ${presets
          .map(
            (p) =>
              `<button data-preset="${id}:${p}" class="px-3 py-1 rounded-full text-[11px] font-bold tabular-nums transition ${
                Number(value) === p ? "bg-[#0F172A] text-white" : "bg-[#F4F6FA] text-slate-500"
              }">${p}${unit}</button>`
          )
          .join("")}
      </div>
    </div>`;
}

function calcBoostRateText(rem, reward) {
  if (!rem || rem <= 0 || !reward || reward <= 0) return "0.0%";
  return `+${((reward / rem) * 100).toFixed(1)}%`;
}

function renderWallet() {
  // 1) 기프티콘 목록
  const activeGifticons = store.userGifticons.filter((g) => g.status === "active");
  $("gifticon-wallet-section").innerHTML = `
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-extrabold">보유 기프티콘 (${activeGifticons.length})</h2>
      <button id="btn-add-gf-quick" class="text-xs font-extrabold text-[#1B56FD]">+ 사진 등록</button>
    </div>
    ${
      activeGifticons.length
        ? activeGifticons
            .map(
              (g) => `
          <div class="p-3.5 rounded-2xl bg-[#F4F6FA] flex items-center justify-between gap-2">
            <div>
              <div class="text-xs font-extrabold text-[#0F172A]">${esc(g.brand_name)} · ${esc(g.item_name)}</div>
              <div class="text-[11px] text-slate-500 mt-0.5">만료 ${esc(g.expires_at || "미지정")} ${g.barcode ? `· ${esc(g.barcode)}` : ""}</div>
            </div>
            <button data-del-gf="${esc(g.gifticon_id)}" class="text-[11px] font-bold text-slate-400 px-2 py-1">삭제</button>
          </div>`
            )
            .join("")
        : `<p class="text-xs text-slate-400">사용 가능한 기프티콘이 없습니다.</p>`
    }`;

  // 2) 보유 카드 & 실적 채우기 부스트 (카드 터치 시 상세·수정 팝업 + 부스트 인라인 수정)
  const catalogMap = new Map(store.cardCatalogs.map((c) => [c.card_id, c]));
  $("cards-section").innerHTML = `
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-extrabold">보유 카드 (${store.userCardStates.length})</h2>
      <button id="btn-add-card-quick" class="text-xs font-extrabold text-[#1B56FD]">+ PDF·캡처 등록</button>
    </div>
    <p class="text-[11px] text-slate-400">카드를 누르면 추출된 혜택 요약 확인 및 직접 수정이 가능합니다.</p>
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
          const tierLabel = tierObj ? `실적 ${((tierObj.min_spend || 0) / 10000).toLocaleString()}만원 구간` : "기본 구간";

          return `
          <div class="p-3.5 rounded-2xl bg-[#F4F6FA] space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <button data-open-card="${esc(st.card_id)}" class="flex-1 text-left active:opacity-70">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs font-extrabold text-[#0F172A]">${esc(cat.issuer)} ${esc(cat.card_name)}</span>
                  <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white text-[#1B56FD]">상세·수정 &gt;</span>
                </div>
                <div class="text-[11px] text-slate-500 mt-0.5">
                  혜택 ${cat.benefits?.length || 0}건 · 바우처 ${cat.vouchers?.length || 0}건 · ${tierLabel}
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

  // 3) 지역사랑상품권
  const lc = store.userLocalCurrencies?.[0];
  if (lc) {
    $("local-currency-section").innerHTML = `
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-extrabold">${esc(lc.name)}</h2>
        <span class="text-xs font-bold text-slate-500 tabular-nums">잔액 약 ${(lc.estimated_balance_krw || 0).toLocaleString()}원</span>
      </div>
      ${renderSliderControl({ id: "sl-pre", label: "선할인율", value: lc.pre_discount_rate, min: 0, max: 15, step: 1, unit: "%", presets: [5, 7, 10, 15] })}
      ${renderSliderControl({ id: "sl-payback", label: "추가 페이백 이벤트", value: lc.payback_event_rate, min: 0, max: 15, step: 1, unit: "%", presets: [0, 5, 10] })}
      <label class="flex items-center justify-between pt-2.5 border-t border-slate-100 text-xs font-bold text-slate-700">
        <span>매달 한도 전액 소진 모드 (카드 3%↑ 시 보존)</span>
        <input id="chk-exhaust" type="checkbox" ${lc.always_exhaust_monthly ? "checked" : ""} class="w-5 h-5 accent-[#1B56FD]" />
      </label>`;
  }

  // 4) 간편결제 프로모션
  const promo = store.userPayPromos?.[0];
  if (promo) {
    $("pay-promo-section").innerHTML = `
      <div class="flex items-center justify-between">
        <div>
          <div class="text-sm font-extrabold">${esc(promo.title)}</div>
          <div class="text-[11px] text-slate-500 mt-0.5 tabular-nums">오늘 적립 ${promo.used_today_krw.toLocaleString()} / ${promo.daily_limit_krw.toLocaleString()}원</div>
        </div>
        <input id="chk-promo" type="checkbox" ${promo.is_active ? "checked" : ""} class="w-5 h-5 accent-[#1B56FD]" />
      </div>`;
  }

  // 5) 마일리지 가치
  $("mileage-section").innerHTML = renderSliderControl({
    id: "sl-mile",
    label: "대한항공 마일리지 원화 환산 가치",
    value: store.userSettings.mileage_value_krw.korean_air,
    min: 10,
    max: 35,
    step: 1,
    unit: "원",
    presets: [12, 15, 20, 25],
  });

  // 6) 추천 우선순위 가이드 (개발자 노트)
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
          • <strong>카드 + 간편결제 프로모션 중복 합산</strong> vs <strong>지역사랑상품권(선할인+페이백)</strong>의 실제 절감액(원)을 계산합니다.<br/>
          • 절감액 차이가 <strong>100원 미만 동점</strong>이면 ① 잔여 한도가 넉넉한 수단 → ② 제외 조건이 적은 수단 순으로 정렬합니다.
        </div>
        <div class="p-2.5 rounded-xl bg-slate-50 space-y-1">
          <div><strong>• 지역상품권 보존 모드:</strong> [한도 전액 소진] ON 시, 카드·프로모션 혜택이 <strong>3% 이상</strong>이면 상품권은 일반 가맹점용으로 아끼도록 후순위로 내립니다.</div>
          <div><strong>• 실적 채우기 부스트:</strong> <code class="bg-white px-1 rounded">min(결제액, 잔여실적) × (보상가치 ÷ 잔여실적)</code>의 한계효율을 직접 할인액에 더해 추천합니다.</div>
        </div>
      </div>
    </details>`;

  bindWalletEvents();
}

function bindWalletEvents() {
  $("btn-add-gf-quick")?.addEventListener("click", () => openUploadModal("gifticon"));
  $("btn-add-card-quick")?.addEventListener("click", () => openUploadModal("card"));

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

  // 실적 채우기 부스트 ON/OFF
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

  // 실적 부스트 잔여·보상 실시간 수정 (전체 재렌더링 없이 포커스 유지)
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
  const updateValue = (id, val) => {
    const num = Number(val);
    if (id === "sl-pre" && lc) lc.pre_discount_rate = Math.min(15, Math.max(0, num));
    if (id === "sl-payback" && lc) lc.payback_event_rate = Math.min(15, Math.max(0, num));
    if (id === "sl-mile") store.userSettings.mileage_value_krw.korean_air = Math.min(35, Math.max(10, num));
    saveStore(store);
    renderWallet();
  };

  ["sl-pre", "sl-payback", "sl-mile"].forEach((id) => {
    $(id)?.addEventListener("input", (e) => updateValue(id, e.target.value));
  });
  document.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [id, delta] = btn.dataset.step.split(":");
      updateValue(id, Number($(id).value) + Number(delta));
    });
  });
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [id, val] = btn.dataset.preset.split(":");
      updateValue(id, val);
    });
  });

  $("chk-exhaust")?.addEventListener("change", (e) => {
    if (!lc) return;
    lc.always_exhaust_monthly = e.target.checked;
    saveStore(store);
  });
  $("chk-promo")?.addEventListener("change", (e) => {
    if (!store.userPayPromos?.[0]) return;
    store.userPayPromos[0].is_active = e.target.checked;
    saveStore(store);
  });
}

/** 5. 보유카드 상세 요약 및 직접 수정 팝업 */
function openCardDetailModal(cardId) {
  activeDetailCardId = cardId;
  editingBenefitId = null;
  $("card-detail-modal").classList.remove("hidden");
  renderCardDetailModal();
}

function renderCardDetailModal() {
  const cat = store.cardCatalogs.find((c) => c.card_id === activeDetailCardId);
  const st = store.userCardStates.find((s) => s.card_id === activeDetailCardId);
  if (!cat || !st) {
    $("card-detail-modal").classList.add("hidden");
    return;
  }

  const customLabels = cat.brand_labels || {};
  $("card-detail-title").textContent = `${cat.issuer} ${cat.card_name}`;

  const tiers = cat.prev_month_tiers?.length
    ? cat.prev_month_tiers
    : [{ tier_index: 0, min_spend: 0, total_monthly_limit: null }];

  const benefitsHtml = (cat.benefits || [])
    .map((b) => {
      const isEditing = editingBenefitId === b.benefit_id;
      const brandNames = Array.isArray(b.match_brands) && b.match_brands.length
        ? b.match_brands.map((id) => resolveBrandInfo(id, customLabels).name)
        : [];
      const catNames = (b.match_categories || []).map(getCategoryLabel);

      if (isEditing) {
        return `
        <div class="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200 space-y-2.5 text-xs">
          <div class="font-extrabold text-[#1B56FD]">혜택 직접 수정</div>
          <label class="block space-y-1">
            <span class="text-[11px] font-bold text-slate-500">혜택명</span>
            <input id="ed-b-title" type="text" value="${esc(b.title || "")}" class="w-full px-3 py-2 rounded-xl bg-white font-bold" />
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
            <span class="text-[11px] font-bold text-slate-500">대상 브랜드 (쉼표 구분, 비우면 업종 전체)</span>
            <input id="ed-b-brands" type="text" value="${esc((b.match_brands || []).join(", "))}" class="w-full px-3 py-2 rounded-xl bg-white font-semibold" />
          </label>
          <label class="block space-y-1">
            <span class="text-[11px] font-bold text-slate-500">제외 조건 (줄바꿈 구분)</span>
            <textarea id="ed-b-excl" rows="2" class="w-full px-3 py-2 rounded-xl bg-white font-medium">${esc((b.exclusions || []).join("\n"))}</textarea>
          </label>
          <div class="flex gap-2 pt-1">
            <button id="btn-cancel-edit-b" class="px-3.5 py-2 rounded-xl bg-white text-slate-600 font-bold">취소</button>
            <button id="btn-save-edit-b" data-bid="${esc(b.benefit_id)}" class="flex-1 py-2 rounded-xl bg-[#1B56FD] text-white font-extrabold">수정 저장</button>
          </div>
        </div>`;
      }

      const rateLabel = b.rate_percent
        ? `${b.rate_percent}%`
        : b.flat_discount_krw
          ? `${b.flat_discount_krw.toLocaleString()}원`
          : "조건부";
      const limitLabel = b.monthly_limit_krw != null ? `월 ${b.monthly_limit_krw.toLocaleString()}원 한도` : "한도 제한 없음";
      const minLabel = b.min_tx_amount ? `건당 ${b.min_tx_amount.toLocaleString()}원↑` : null;

      return `
      <div class="p-3.5 rounded-2xl bg-white border border-slate-200/80 space-y-2">
        <div class="flex items-start justify-between gap-2">
          <div class="space-y-0.5">
            <div class="text-xs font-extrabold text-[#0F172A]">${esc(b.title)}</div>
            <div class="flex flex-wrap gap-1.5 text-[11px] font-bold">
              <span class="text-[#1B56FD]">${rateLabel}</span>
              <span class="text-slate-400">·</span>
              <span class="text-slate-600">${limitLabel}</span>
              ${minLabel ? `<span class="text-slate-400">·</span><span class="text-slate-600">${minLabel}</span>` : ""}
            </div>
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

  $("card-detail-body").innerHTML = `
    <!-- 기본 정보 & 전월 실적 구간 -->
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
      <button id="btn-save-card-meta" class="w-full py-2.5 rounded-xl bg-[#0F172A] text-white text-xs font-extrabold active:scale-[0.99]">
        카드명 변경 저장
      </button>
    </div>

    ${flagsHtml}

    <!-- 혜택 목록 -->
    <div class="space-y-2.5">
      <div class="flex items-center justify-between px-1">
        <h3 class="text-xs font-extrabold text-slate-600">등록된 혜택 (${cat.benefits?.length || 0}건)</h3>
        <button id="btn-add-benefit" class="text-xs font-extrabold text-[#1B56FD]">+ 혜택 수동 추가</button>
      </div>
      <div class="space-y-2">${benefitsHtml || `<p class="text-xs text-slate-400 px-1">등록된 혜택이 없습니다.</p>`}</div>
    </div>

    <!-- 바우처 목록 -->
    <div class="space-y-2">
      <h3 class="text-xs font-extrabold text-slate-600 px-1">카드 연동 바우처 (${cat.vouchers?.length || 0}건)</h3>
      <div class="space-y-2">${vouchersHtml}</div>
    </div>

    <!-- API 파싱 JSON 원문 비교용 -->
    <details class="p-3.5 rounded-2xl bg-white border border-slate-200/80">
      <summary class="text-xs font-extrabold text-slate-600 cursor-pointer">추출 데이터(JSON) 원문 보기 · 비교용</summary>
      <div class="mt-2.5 space-y-2">
        <button id="btn-copy-card-json" class="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold">JSON 전체 복사</button>
        <pre class="p-3 rounded-xl bg-slate-950 text-emerald-300 text-[10px] overflow-x-auto max-h-60 select-text">${esc(JSON.stringify(cat, null, 2))}</pre>
      </div>
    </details>`;

  bindCardDetailEvents(cat);
}

function bindCardDetailEvents(cat) {
  $("btn-save-card-meta")?.addEventListener("click", () => {
    updateCardCatalog(store, cat.card_id, (c) => {
      c.issuer = $("cd-issuer").value.trim() || c.issuer;
      c.card_name = $("cd-name").value.trim() || c.card_name;
    });
    renderWallet();
    renderCardDetailModal();
    showToast("카드 기본 정보를 저장했습니다.");
  });

  document.querySelectorAll("[data-select-tier]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.selectTier);
      updateCardState(store, cat.card_id, (s) => {
        s.achieved_tier_index = idx;
      });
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

  $("btn-cancel-edit-b")?.addEventListener("click", () => {
    editingBenefitId = null;
    renderCardDetailModal();
  });

  $("btn-save-edit-b")?.addEventListener("click", (e) => {
    const bid = e.currentTarget.dataset.bid;
    updateCardCatalog(store, cat.card_id, (c) => {
      const target = (c.benefits || []).find((b) => b.benefit_id === bid);
      if (!target) return;
      target.title = $("ed-b-title").value.trim() || target.title;
      target.rate_percent = $("ed-b-rate").value !== "" ? Number($("ed-b-rate").value) : null;
      target.flat_discount_krw = $("ed-b-flat").value !== "" ? Number($("ed-b-flat").value) : null;
      target.monthly_limit_krw = $("ed-b-limit").value !== "" ? Number($("ed-b-limit").value) : null;
      target.min_tx_amount = $("ed-b-min").value !== "" ? Number($("ed-b-min").value) : null;

      const rawBrands = $("ed-b-brands").value
        .split(",")
        .map((s) => normalizeBrandId(s))
        .filter(Boolean);
      target.match_brands = rawBrands.length ? rawBrands : null;

      target.exclusions = $("ed-b-excl").value
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    });
    editingBenefitId = null;
    renderHome();
    renderWallet();
    renderCardDetailModal();
    showToast("혜택이 수정되었습니다.");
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

  $("btn-add-benefit")?.addEventListener("click", () => {
    const newId = `b_manual_${Date.now()}`;
    updateCardCatalog(store, cat.card_id, (c) => {
      if (!Array.isArray(c.benefits)) c.benefits = [];
      c.benefits.unshift({
        benefit_id: newId,
        title: "신규 혜택",
        match_brands: null,
        match_categories: ["all"],
        reward_type: "discount",
        rate_percent: 5,
        flat_discount_krw: null,
        min_tx_amount: null,
        monthly_limit_krw: 10000,
        required_tier_index: 0,
        exclusions: [],
      });
    });
    editingBenefitId = newId;
    renderCardDetailModal();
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
      await navigator.clipboard.writeText(JSON.stringify(cat, null, 2));
      showToast("카드 JSON을 클립보드에 복사했습니다.");
    } catch {
      showToast("복사 권한이 없습니다. 아래 텍스트를 직접 선택해 주세요.");
    }
  });
}

/** 6. 제미나이 AI 등록 모달 및 이미지 자동 압축 */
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
  $("upload-guide-title").textContent = isGf ? "기프티콘 이미지 선택" : "카드 상품설명서 PDF 또는 혜택 캡처";
  $("upload-guide-sub").textContent = isGf
    ? "고화질 사진은 자동으로 압축되어 전송됩니다"
    : "PDF는 4.2MB 이하, 캡처 이미지는 자동 압축됩니다";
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

async function handleFileUpload(file) {
  if (!file) return;
  $("upload-error").classList.add("hidden");
  $("upload-preview-form").classList.add("hidden");
  $("upload-dropzone").classList.add("hidden");
  $("upload-loading").classList.remove("hidden");

  try {
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    const encoded = isPdf ? await readPdfToDataUrl(file) : await compressImageToDataUrl(file);

    const res = await fetch("/.netlify/functions/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: uploadMode,
        mimeType: encoded.mimeType,
        base64Data: encoded.base64Data,
      }),
    });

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

    pendingParsed = { mode: uploadMode, parsed: data.parsed };
    renderParsedPreview(uploadMode, data.parsed);
  } catch (err) {
    $("upload-error").textContent = `분석 실패: ${err.message}`;
    $("upload-error").classList.remove("hidden");
    $("upload-dropzone").classList.remove("hidden");
  } finally {
    $("upload-loading").classList.add("hidden");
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

function renderParsedPreview(mode, p) {
  const form = $("upload-preview-form");
  form.classList.remove("hidden");

  if (mode === "gifticon") {
    form.innerHTML = `
      ${p.needs_user_check ? `<div class="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-900">유효기간 또는 바코드 인식이 불확실합니다. 아래 값을 확인해 주세요.</div>` : ""}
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
          ${benefits.map((b) => `<li>• ${esc(b.title)} ${b.rate_percent ? `(${b.rate_percent}%)` : ""} ${b.monthly_limit_krw ? `· 월 ${b.monthly_limit_krw.toLocaleString()}원` : ""}</li>`).join("") || "<li>추출된 혜택 없음</li>"}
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
      });
      showToast("기프티콘이 지갑에 등록되었습니다.");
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
      // 저장 직후 상세 팝업을 열어 추출 결과를 바로 검수·수정할 수 있게 유도
      openCardDetailModal(saved.card_id);
      return;
    }
    $("upload-modal").classList.add("hidden");
    renderHome();
    renderWallet();
  });
}

/** 7. 초기 이벤트 연결 */
function init() {
  renderHome();
  renderWallet();
  fetchNearbyPlaces();

  $("btn-gps-refresh").addEventListener("click", fetchNearbyPlaces);
  $("btn-open-upload").addEventListener("click", () => openUploadModal("gifticon"));
  $("btn-close-upload").addEventListener("click", () => $("upload-modal").classList.add("hidden"));
  $("btn-close-card-detail").addEventListener("click", () => $("card-detail-modal").classList.add("hidden"));
  $("tab-upload-gifticon").addEventListener("click", () => setUploadMode("gifticon"));
  $("tab-upload-card").addEventListener("click", () => setUploadMode("card"));
  $("upload-file-input").addEventListener("change", (e) => handleFileUpload(e.target.files?.[0]));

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

  // 초성 검색 + 미등록 상호 자유 조회 지원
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

  $("tab-home").addEventListener("click", () => {
    $("view-home").classList.remove("hidden");
    $("view-wallet").classList.add("hidden");
    $("tab-home").className = "py-2.5 rounded-2xl text-xs font-extrabold bg-[#1B56FD] text-white transition";
    $("tab-wallet").className = "py-2.5 rounded-2xl text-xs font-bold text-slate-500 hover:bg-slate-100 transition";
  });

  $("tab-wallet").addEventListener("click", () => {
    $("view-home").classList.add("hidden");
    $("view-wallet").classList.remove("hidden");
    $("tab-wallet").className = "py-2.5 rounded-2xl text-xs font-extrabold bg-[#1B56FD] text-white transition";
    $("tab-home").className = "py-2.5 rounded-2xl text-xs font-bold text-slate-500 hover:bg-slate-100 transition";
  });

  $("btn-reset-demo").addEventListener("click", () => {
    store = resetStore();
    renderHome();
    renderWallet();
    showToast("제이드클래식 공식 약관 기본 데이터로 초기화되었습니다.");
  });
}

init();
