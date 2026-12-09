// src/app.js
import { recommendPayment } from "./recommender.js";
import { BRAND_DICTIONARY, CORE_CATEGORIES, normalizeMerchant, searchBrands } from "./merchant.js";
import {
  loadStore,
  saveStore,
  resetStore,
  addGifticon,
  deleteGifticon,
  markGifticonUsed,
  addParsedCard,
  deleteCard,
  recordPaymentComplete,
} from "./store.js";

let store = loadStore();
let activeMerchant = null;
let uploadMode = "gifticon"; // "gifticon" | "card"
let pendingParsed = null;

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

        // 150m 내 매장이 없으면 500m로 자동 확장 재조회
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

/** 2. 홈 화면: 내 카드·기프티콘 기반 1탭 브랜드 + 업종 */
function renderHome() {
  const brandMap = new Map();

  for (const g of store.userGifticons.filter((x) => x.status === "active")) {
    const dict = BRAND_DICTIONARY.find((b) => b.brandId === g.brand_id);
    brandMap.set(g.brand_id, {
      brandId: g.brand_id,
      name: dict ? dict.name : g.brand_name,
      category: dict ? dict.category : "all",
      hasGifticon: true,
    });
  }

  for (const c of store.cardCatalogs) {
    const allIds = [
      ...(c.benefits || []).flatMap((b) => b.match_brands || []),
      ...(c.vouchers || []).flatMap((v) => v.match_brands || []),
    ];
    for (const id of allIds) {
      if (brandMap.has(id)) continue;
      const dict = BRAND_DICTIONARY.find((b) => b.brandId === id);
      brandMap.set(id, {
        brandId: id,
        name: dict ? dict.name : id,
        category: dict ? dict.category : "all",
        hasGifticon: false,
      });
    }
  }

  const myBrands = Array.from(brandMap.values());
  $("my-brands-grid").innerHTML = myBrands.length
    ? myBrands
        .map(
          (b) => `
        <button data-brand-id="${esc(b.brandId)}" class="px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200/80 shadow-xs text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5 active:scale-95 transition">
          <span>${esc(b.name)}</span>
          ${b.hasGifticon ? '<span class="px-1.5 py-0.5 text-[10px] font-extrabold rounded-md bg-[#FF5A36]/12 text-[#FF5A36]">쿠폰</span>' : ""}
        </button>`
        )
        .join("")
    : `<span class="text-xs text-slate-400">등록된 특화 브랜드가 없습니다. 우측 상단 '+ AI 등록'으로 추가해 보세요.</span>`;

  $("my-brands-grid").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const b = brandMap.get(btn.dataset.brandId);
      if (b) openRecommendation({ displayName: b.name, brandId: b.brandId, category: b.category, isShopInShop: false });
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

  // Tier 1: 소멸 임박 최우선 알림 (선명한 코랄 강조)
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

  // Tier 2: 유효기간 여유 기프티콘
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

  // 2) 보유 카드 & 실적 채우기 부스트
  const catalogMap = new Map(store.cardCatalogs.map((c) => [c.card_id, c]));
  $("cards-section").innerHTML = `
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-extrabold">보유 카드 (${store.userCardStates.length})</h2>
      <button id="btn-add-card-quick" class="text-xs font-extrabold text-[#1B56FD]">+ PDF·캡처 등록</button>
    </div>
    <div class="space-y-2.5">
      ${store.userCardStates
        .map((st, idx) => {
          const cat = catalogMap.get(st.card_id);
          if (!cat) return "";
          const boost = st.spend_goal_boost || { is_active: false, remaining_spend_krw: 100000, reward_value_krw: 10000 };
          return `
          <div class="p-3.5 rounded-2xl bg-[#F4F6FA] space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="text-xs font-extrabold text-[#0F172A]">${esc(cat.issuer)} ${esc(cat.card_name)}</div>
                <div class="text-[11px] text-slate-500 mt-0.5">등록 혜택 ${cat.benefits?.length || 0}건 · 바우처 ${cat.vouchers?.length || 0}건</div>
              </div>
              <button data-del-card="${esc(st.card_id)}" class="text-[11px] font-bold text-slate-400 px-1.5">삭제</button>
            </div>
            <label class="flex items-center justify-between pt-2 border-t border-slate-200/70 text-[11px] font-bold text-slate-700">
              <span>실적 채우기 부스트 (잔여 ${(boost.remaining_spend_krw || 0).toLocaleString()}원 / 보상 ${(boost.reward_value_krw || 0).toLocaleString()}원)</span>
              <input data-boost-idx="${idx}" type="checkbox" ${boost.is_active ? "checked" : ""} class="w-4 h-4 accent-[#1B56FD]" />
            </label>
          </div>`;
        })
        .join("")}
    </div>`;

  // 3) 지역사랑상품권
  const lc = store.userLocalCurrencies[0];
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

  // 4) 간편결제 프로모션
  const promo = store.userPayPromos[0];
  $("pay-promo-section").innerHTML = `
    <div class="flex items-center justify-between">
      <div>
        <div class="text-sm font-extrabold">${esc(promo.title)}</div>
        <div class="text-[11px] text-slate-500 mt-0.5 tabular-nums">오늘 적립 ${promo.used_today_krw.toLocaleString()} / ${promo.daily_limit_krw.toLocaleString()}원</div>
      </div>
      <input id="chk-promo" type="checkbox" ${promo.is_active ? "checked" : ""} class="w-5 h-5 accent-[#1B56FD]" />
    </div>`;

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
      const st = store.userCardStates[Number(chk.dataset.boostIdx)];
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
    });
  });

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
}

/** 5. 제미나이 AI 등록 모달 및 이미지 자동 압축 */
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

/** 스마트폰 고화질 사진(5~10MB)을 1280px 이하 JPEG로 자동 압축 */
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
    const encoded = file.type === "application/pdf"
      ? await readPdfToDataUrl(file)
      : await compressImageToDataUrl(file);

    const res = await fetch("/.netlify/functions/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: uploadMode,
        mimeType: encoded.mimeType,
        base64Data: encoded.base64Data,
      }),
    });

    const data = await res.json();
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
      <div class="p-3.5 rounded-2xl bg-[#F4F6FA] space-y-1.5">
        <div class="text-xs font-extrabold text-[#1B56FD]">추출된 혜택 ${benefits.length}건 · 바우처 ${p.vouchers?.length || 0}건</div>
        <ul class="text-[11px] text-slate-600 space-y-1 max-h-28 overflow-y-auto">
          ${benefits.map((b) => `<li>• ${esc(b.title)} ${b.rate_percent ? `(${b.rate_percent}%)` : ""}</li>`).join("") || "<li>추출된 혜택 없음</li>"}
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
      addParsedCard(store, {
        ...p,
        issuer: $("p-card-issuer").value.trim() || p.issuer,
        card_name: $("p-card-name").value.trim() || p.card_name,
      });
      showToast("카드가 지갑에 등록되었습니다.");
    }
    $("upload-modal").classList.add("hidden");
    renderHome();
    renderWallet();
  });
}

/** 6. 초기 이벤트 연결 */
function init() {
  renderHome();
  renderWallet();
  fetchNearbyPlaces();

  $("btn-gps-refresh").addEventListener("click", fetchNearbyPlaces);
  $("btn-open-upload").addEventListener("click", () => openUploadModal("gifticon"));
  $("btn-close-upload").addEventListener("click", () => $("upload-modal").classList.add("hidden"));
  $("tab-upload-gifticon").addEventListener("click", () => setUploadMode("gifticon"));
  $("tab-upload-card").addEventListener("click", () => setUploadMode("card"));
  $("upload-file-input").addEventListener("change", (e) => handleFileUpload(e.target.files?.[0]));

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
            `<button data-s-id="${b.brandId}" class="w-full text-left px-4 py-3.5 text-sm font-bold hover:bg-slate-50 border-b border-slate-100">${esc(b.name)}</button>`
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
    showToast("테스트 데이터로 초기화되었습니다.");
  });
}

init();
