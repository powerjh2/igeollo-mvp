// src/app.js
import { recommendPayment } from "./recommender.js";
import { BRAND_DICTIONARY, CORE_CATEGORIES, normalizeMerchant, searchBrands } from "./merchant.js";
import { loadStore, saveStore, resetStore, markGifticonUsed, recordPaymentComplete } from "./store.js";

let store = loadStore();
let activeMerchant = null;

const $ = (id) => document.getElementById(id);

async function fetchNearbyPlaces() {
  $("gps-status").textContent = "위치 확인 중...";
  const fallbackPlaces = [
    { placeName: "스타벅스 순천신대점", addressName: "전남 순천시 해룡면", kakaoCategoryCode: "CE7" },
    { placeName: "이마트 순천점", addressName: "전남 순천시", kakaoCategoryCode: "MT1" },
    { placeName: "신대지구 동네식당", addressName: "전남 순천시 해룡면", kakaoCategoryCode: "FD6" },
  ];

  const renderPlaces = (places, label) => {
    $("gps-status").textContent = label;
    $("nearby-list").innerHTML = places
      .slice(0, 3)
      .map(
        (p, idx) => `
        <button data-nearby-idx="${idx}" class="px-3 py-2 rounded-xl bg-blue-50 text-blue-900 text-xs font-bold border border-blue-100 active:scale-95">
          ${p.placeName}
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
    renderPlaces(fallbackPlaces, "테스트 위치 모드");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    async ({ coords }) => {
      try {
        const res = await fetch(
          `/.netlify/functions/nearby?lat=${coords.latitude}&lng=${coords.longitude}`
        );
        if (!res.ok) throw new Error("proxy_unavailable");
        const data = await res.json();
        renderPlaces(data.places?.length ? data.places : fallbackPlaces, "반경 100m 자동 인식");
      } catch {
        renderPlaces(fallbackPlaces, "로컬 테스트 후보");
      }
    },
    () => renderPlaces(fallbackPlaces, "위치 권한 미허용 · 테스트 후보"),
    { timeout: 3500 }
  );
}

function renderHome() {
  const brandIds = new Set();
  store.userGifticons
    .filter((g) => g.status === "active")
    .forEach((g) => brandIds.add(g.brand_id));
  store.cardCatalogs.forEach((c) => {
    (c.benefits || []).forEach((b) => (b.match_brands || []).forEach((id) => brandIds.add(id)));
    (c.vouchers || []).forEach((v) => (v.match_brands || []).forEach((id) => brandIds.add(id)));
  });

  const myBrands = BRAND_DICTIONARY.filter((b) => brandIds.has(b.brandId));
  $("my-brands-grid").innerHTML = myBrands
    .map((b) => {
      const hasGifticon = store.userGifticons.some((g) => g.status === "active" && g.brand_id === b.brandId);
      return `
        <button data-brand-id="${b.brandId}" class="px-3.5 py-2 rounded-xl bg-white border border-slate-200 shadow-sm text-xs font-bold flex items-center gap-1.5 active:scale-95">
          <span>${b.name}</span>
          ${hasGifticon ? '<span class="px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800">쿠폰</span>' : ""}
        </button>`;
    })
    .join("");

  $("my-brands-grid").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const b = BRAND_DICTIONARY.find((x) => x.brandId === btn.dataset.brandId);
      if (b) openRecommendation({ displayName: b.name, brandId: b.brandId, category: b.category, isShopInShop: false });
    });
  });

  $("category-grid").innerHTML = CORE_CATEGORIES.map(
    (c) => `
      <button data-cat-id="${c.id}" class="py-3 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 active:scale-95">
        ${c.label}
      </button>`
  ).join("");

  $("category-grid").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const c = CORE_CATEGORIES.find((x) => x.id === btn.dataset.catId);
      openRecommendation({ displayName: `${c.label} 일반 가맹점`, brandId: `cat_${c.id}`, category: c.id, isShopInShop: false });
    });
  });
}

function openRecommendation(merchant) {
  activeMerchant = merchant;
  $("res-merchant-title").textContent = merchant.displayName;
  $("res-category-badge").textContent = merchant.category.toUpperCase();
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

  // Tier 1: 소멸 임박 기프티콘 / 바우처
  if (result.tier1Alerts.length > 0) {
    html += result.tier1Alerts
      .map(
        (item) => `
        <div class="p-4 rounded-2xl bg-amber-50 border-2 border-amber-400 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-amber-800">소멸 임박 최우선 · D-${item.daysLeft}</span>
            ${item.type === "gifticon" ? `<button data-use-gf="${item.id}" class="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-bold">사용 완료</button>` : ""}
          </div>
          <div class="text-base font-extrabold text-slate-900">${item.name}</div>
          ${item.barcode ? `<div class="p-2 rounded-lg bg-white text-center font-mono text-sm tracking-widest border border-amber-200">${item.barcode}</div>` : ""}
          <p class="text-xs text-amber-900">${item.reason}</p>
        </div>`
      )
      .join("");
  }

  // Tier 2: 여유 있는 보유 기프티콘 안내 배지
  if (result.tier2Badges.length > 0) {
    html += result.tier2Badges
      .map(
        (item) => `
        <div class="p-3 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-between gap-2">
          <div>
            <div class="text-xs font-extrabold text-slate-800">보유 쿠폰: ${item.name}</div>
            <div class="text-[11px] text-slate-500">유효기간 여유 (D-${item.daysLeft})</div>
          </div>
          <button data-use-gf="${item.id}" class="px-2.5 py-1 rounded-lg bg-slate-700 text-white text-xs font-bold shrink-0">사용 완료</button>
        </div>`
      )
      .join("");
  }

  if (result.mode === "amount_brackets") {
    html += `
      <div class="space-y-2">
        <div class="text-xs font-bold text-slate-500">금액 구간별 1순위 추천 (금액 입력 시 정확한 원화 비교)</div>
        ${result.brackets
          .map(
            (b) => `
            <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
              <span class="text-xs font-bold text-slate-600 shrink-0">${b.rangeLabel}</span>
              <div class="text-right">
                <div class="text-sm font-extrabold text-blue-700">${b.topRecommendation?.name || "추천 수단 없음"}</div>
                <div class="text-[11px] text-slate-500">${b.topRecommendation?.reason || ""}</div>
              </div>
            </div>`
          )
          .join("")}
      </div>`;
  } else {
    html += result.recommendations
      .map(
        (opt, idx) => `
        <div class="p-4 rounded-2xl border ${idx === 0 ? "bg-blue-50/70 border-blue-500 border-2" : "bg-white border-slate-200"} space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold ${idx === 0 ? "text-blue-700" : "text-slate-500"}">${idx + 1}순위 추천</span>
            <span class="text-sm font-extrabold text-emerald-700">약 ${opt.totalValueKrw.toLocaleString()}원 이득 (${opt.effectiveRatePercent}%)</span>
          </div>
          <div class="text-base font-extrabold text-slate-900">${opt.name}</div>
          <p class="text-xs text-slate-600">${opt.reason}</p>
          ${
            opt.warnings?.length
              ? `<div class="text-[11px] text-rose-600 bg-rose-50 px-2.5 py-1.5 rounded-lg">${opt.warnings.join(" · ")}</div>`
              : ""
          }
          <button data-complete-idx="${idx}" class="w-full mt-1 py-2 rounded-xl text-xs font-bold ${idx === 0 ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}">
            이 수단으로 ${amountKrw.toLocaleString()}원 결제 완료 기록
          </button>
        </div>`
      )
      .join("");
  }

  $("res-body").innerHTML = html;

  $("res-body").querySelectorAll("[data-use-gf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      markGifticonUsed(store, btn.dataset.useGf);
      renderHome();
      renderRecommendationResult();
    });
  });

  $("res-body").querySelectorAll("[data-complete-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const opt = result.recommendations[Number(btn.dataset.completeIdx)];
      recordPaymentComplete(store, opt, amountKrw);
      renderWallet();
      $("result-sheet").classList.add("hidden");
    });
  });
}

function renderSliderControl({ id, label, value, min, max, step, unit, presets }) {
  return `
    <div class="space-y-1.5">
      <div class="flex items-center justify-between text-xs font-bold">
        <span class="text-slate-700">${label}</span>
        <span class="text-blue-700">${value}${unit}</span>
      </div>
      <div class="flex items-center gap-2">
        <button data-step="${id}:${-step}" class="w-7 h-7 rounded-lg bg-slate-100 font-bold text-slate-700">-</button>
        <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" class="flex-1 accent-blue-600" />
        <button data-step="${id}:${step}" class="w-7 h-7 rounded-lg bg-slate-100 font-bold text-slate-700">+</button>
      </div>
      <div class="flex gap-1.5">
        ${presets
          .map(
            (p) => `<button data-preset="${id}:${p}" class="px-2.5 py-1 rounded-md text-[11px] font-bold ${Number(value) === p ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"}">${p}${unit}</button>`
          )
          .join("")}
      </div>
    </div>`;
}

function renderWallet() {
  const lc = store.userLocalCurrencies[0];
  $("local-currency-section").innerHTML = `
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-extrabold">${lc.name}</h2>
      <span class="text-xs text-slate-500">추정 잔액 ${(lc.estimated_balance_krw || 0).toLocaleString()}원</span>
    </div>
    ${renderSliderControl({ id: "sl-pre", label: "선할인율", value: lc.pre_discount_rate, min: 0, max: 15, step: 1, unit: "%", presets: [5, 7, 10, 15] })}
    ${renderSliderControl({ id: "sl-payback", label: "추가 페이백 이벤트", value: lc.payback_event_rate, min: 0, max: 15, step: 1, unit: "%", presets: [0, 5, 10] })}
    <label class="flex items-center justify-between pt-2 border-t border-slate-100 text-xs font-bold">
      <span>매달 한도 전액 소진 모드 (카드 3% 이상 시 보존)</span>
      <input id="chk-exhaust" type="checkbox" ${lc.always_exhaust_monthly ? "checked" : ""} class="w-5 h-5 accent-blue-600" />
    </label>`;

  const promo = store.userPayPromos[0];
  $("pay-promo-section").innerHTML = `
    <div class="flex items-center justify-between">
      <div>
        <div class="text-sm font-extrabold">${promo.title}</div>
        <div class="text-[11px] text-slate-500">오늘 적립 ${promo.used_today_krw.toLocaleString()} / ${promo.daily_limit_krw.toLocaleString()}원</div>
      </div>
      <input id="chk-promo" type="checkbox" ${promo.is_active ? "checked" : ""} class="w-5 h-5 accent-blue-600" />
    </div>`;

  const jade = store.userCardStates[0];
  $("cards-section").innerHTML = `
    <h2 class="text-sm font-extrabold">보유 카드 · 실적 채우기 부스트</h2>
    <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
      <div class="flex items-center justify-between">
        <div>
          <div class="text-xs font-extrabold">하나카드 JADE Classic</div>
          <div class="text-[11px] text-slate-500">잔여 목표 ${jade.spend_goal_boost.remaining_spend_krw.toLocaleString()}원 / 보상 ${jade.spend_goal_boost.reward_value_krw.toLocaleString()}원</div>
        </div>
        <input id="chk-boost" type="checkbox" ${jade.spend_goal_boost.is_active ? "checked" : ""} class="w-5 h-5 accent-blue-600" />
      </div>
    </div>`;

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

  bindWalletEvents();
}

function bindWalletEvents() {
  const lc = store.userLocalCurrencies[0];
  const updateValue = (id, val) => {
    const num = Number(val);
    if (id === "sl-pre") lc.pre_discount_rate = Math.min(15, Math.max(0, num));
    if (id === "sl-payback") lc.payback_event_rate = Math.min(15, Math.max(0, num));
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

  $("chk-exhaust").addEventListener("change", (e) => {
    lc.always_exhaust_monthly = e.target.checked;
    saveStore(store);
  });
  $("chk-promo").addEventListener("change", (e) => {
    store.userPayPromos[0].is_active = e.target.checked;
    saveStore(store);
  });
  $("chk-boost").addEventListener("change", (e) => {
    store.userCardStates[0].spend_goal_boost.is_active = e.target.checked;
    saveStore(store);
  });
}

function init() {
  renderHome();
  renderWallet();
  fetchNearbyPlaces();

  $("btn-gps-refresh").addEventListener("click", fetchNearbyPlaces);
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
    const matches = searchBrands(e.target.value);
    const box = $("search-results");
    if (!matches.length) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    box.innerHTML = matches
      .map(
        (b) => `<button data-s-id="${b.brandId}" class="w-full text-left px-4 py-3 text-sm font-semibold hover:bg-slate-50 border-b border-slate-100 last:border-0">${b.name}</button>`
      )
      .join("");
    box.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        const b = BRAND_DICTIONARY.find((x) => x.brandId === btn.dataset.sId);
        box.classList.add("hidden");
        $("search-input").value = "";
        openRecommendation({ displayName: b.name, brandId: b.brandId, category: b.category, isShopInShop: false });
      });
    });
  });

  $("tab-home").addEventListener("click", () => {
    $("view-home").classList.remove("hidden");
    $("view-wallet").classList.add("hidden");
    $("tab-home").className = "py-3.5 text-sm font-bold text-blue-600 border-t-2 border-blue-600";
    $("tab-wallet").className = "py-3.5 text-sm font-bold text-slate-400 border-t-2 border-transparent";
  });

  $("tab-wallet").addEventListener("click", () => {
    $("view-home").classList.add("hidden");
    $("view-wallet").classList.remove("hidden");
    $("tab-wallet").className = "py-3.5 text-sm font-bold text-blue-600 border-t-2 border-blue-600";
    $("tab-home").className = "py-3.5 text-sm font-bold text-slate-400 border-t-2 border-transparent";
  });

  $("btn-reset-demo").addEventListener("click", () => {
    store = resetStore();
    renderHome();
    renderWallet();
  });
}

init();
