// netlify/functions/parse.mjs
const CARD_TARGETS = [
  { model: "gemini-3.6-flash", thinkingLevel: "MINIMAL" },
  { model: "gemini-3.5-flash-lite", thinkingLevel: "MINIMAL" },
  { model: "gemini-3.1-flash-lite", thinkingLevel: "MINIMAL" },
  { model: "gemini-4-hydrogen", thinkingLevel: "LOW" },
  { model: "gemini-2.5-flash-lite", thinkingLevel: null },
];

const GIFTICON_TARGETS = [
  { model: "gemini-3.5-flash-lite", thinkingLevel: "MINIMAL" },
  { model: "gemini-3.1-flash-lite", thinkingLevel: "MINIMAL" },
  { model: "gemini-3.6-flash", thinkingLevel: "MINIMAL" },
  { model: "gemini-2.5-flash-lite", thinkingLevel: null },
];

const CARD_SYSTEM_PROMPT = `당신은 대한민국 신용·체크카드 상품설명서(PDF 또는 이미지)를 정형 JSON으로 변환하는 금융 데이터 파서입니다.
[규칙]
1. 문서에 없는 숫자(할인율, 한도, 최소금액, 실적구간)는 추측하지 말고 null로 출력하십시오.
2. prev_month_tiers의 tier_index는 반드시 0부터 시작(0=실적 무관/최저 구간, 1=첫 번째 유실적 구간, 2=다음 구간...)하며, 각 혜택의 required_tier_index도 이 0 기반 번호를 참조하십시오.
3. 기본 적립처럼 한도가 무제한인 혜택과 별도 월 한도(예: 특별적립 10만)가 공존하면, prev_month_tiers의 total_monthly_limit는 반드시 null로 두고 개별 혜택의 monthly_limit_krw에만 한도를 기입하십시오.
4. 브랜드 제한 없이 업종 전체에 적용되는 혜택(예: 해외 전 가맹점, 국내외 전 가맹점)은 특정 브랜드 한정 혜택(항공·면세·여행 등)과 반드시 별도 항목으로 분리하여 match_brands를 null로 두십시오. 택시 업종+앱(카카오T·UT) 통합 혜택은 match_brands에 "taxi", "kakaot", "ut"를 모두 포함하십시오.
5. 백화점·마트·역사 입점 제외, 상품권 제외, 자동납부 한정 등 예외 조항은 exclusions 배열에 간결한 한국어로 요약하십시오.
6. match_brands는 소문자 영문 ID(starbucks, emart, traders, homeplus, lottemart, gs25, cu, coupang, kurly, ssgcom, lotteon, thehyundai, lotte_department, shinsegae_department, hyundai_department, sk_energy, gscaltex, soil, hd_oilbank, altteul_oil, koreanair, asianaair, jinair, jejuair, shilladutyfree, lottedutyfree, shinsegaedutyfree, kakaot, ut, taxi 등)로 정규화하십시오.
7. match_categories는 ["all","cafe","restaurant","convenience","mart","hypermarket","department_store","gas","transit","online_mall","delivery","hospital","pharmacy","academy","travel","hotel","airport_lounge","overseas","telecom","ott","utility"] 목록에서만 선택하십시오.
8. 바우처(vouchers)는 카드 결제 연동형(예: 호텔 다이닝 현장할인)만 포함하십시오. 호텔 다이닝 바우처의 match_categories에는 일반 식당 오작동 방지를 위해 "restaurant"를 절대 넣지 말고 "hotel"만 지정하십시오. 모바일 교환권·상품권형(신세계상품권, SK주유권, 배민상품권 등)과 포인트 전환형은 vouchers·benefits에 넣지 말고 review_flags에만 한 줄로 안내하십시오.
9. brand_labels에는 일반 유명 브랜드 외에 영문 ID만으로 한글명을 추론하기 어려운 특이 가맹점만 선택 기록하십시오.
10. 공항 라운지 횟수, 최초 등록 익월 말 실적 유예, 특별적립 통합한도 공유 등 검수 참고사항은 review_flags에 한국어로 간결히 기록하십시오.`;

const GIFTICON_SYSTEM_PROMPT = `당신은 대한민국 모바일 교환권(기프티콘·상품권) 이미지를 분석하는 파서입니다.
[규칙]
1. brand_name은 한글 상호명 원문, brand_id는 소문자 영문 표준 ID(starbucks, emart 등)로 추출하십시오.
2. 특정 메뉴/상품은 coupon_type을 "item_exchange", 잔액 관리형 금액권은 "amount_voucher"로 구분하십시오.
3. expires_at은 YYYY-MM-DD 형식으로 변환하고, 흐릿하거나 불확실하면 null 및 needs_user_check를 true로 설정하십시오.
4. barcode는 하이픈·공백을 제거한 순수 숫자 문자열로 추출하고, 불확실하면 null 및 needs_user_check를 true로 설정하십시오.
5. 이미지에 인쇄된 권면 금액이 없으면 face_value_krw를 추측하지 말고 null로 두십시오.`;

const CARD_SCHEMA = {
  type: "OBJECT",
  required: ["issuer", "card_name", "card_type", "prev_month_tiers", "benefits", "vouchers", "review_flags"],
  properties: {
    issuer: { type: "STRING" },
    card_name: { type: "STRING" },
    card_type: { type: "STRING", enum: ["credit", "check"] },
    prev_month_tiers: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["tier_index", "min_spend"],
        properties: {
          tier_index: { type: "INTEGER" },
          min_spend: { type: "INTEGER" },
          total_monthly_limit: { type: "INTEGER", nullable: true },
        },
      },
    },
    benefits: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["benefit_id", "title", "match_categories", "reward_type", "exclusions"],
        properties: {
          benefit_id: { type: "STRING" },
          title: { type: "STRING" },
          match_brands: { type: "ARRAY", items: { type: "STRING" }, nullable: true },
          match_categories: { type: "ARRAY", items: { type: "STRING" } },
          reward_type: { type: "STRING", enum: ["discount", "cashback", "points", "mileage"] },
          mileage_program: { type: "STRING", nullable: true },
          rate_percent: { type: "NUMBER", nullable: true },
          flat_discount_krw: { type: "INTEGER", nullable: true },
          min_tx_amount: { type: "INTEGER", nullable: true },
          max_discount_per_tx: { type: "INTEGER", nullable: true },
          monthly_limit_krw: { type: "INTEGER", nullable: true },
          monthly_count_limit: { type: "INTEGER", nullable: true },
          required_tier_index: { type: "INTEGER", nullable: true },
          active_days: { type: "ARRAY", items: { type: "INTEGER" }, nullable: true },
          required_pay_method: { type: "ARRAY", items: { type: "STRING" }, nullable: true },
          exclusions: { type: "ARRAY", items: { type: "STRING" } },
        },
      },
    },
    vouchers: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["voucher_id", "title", "value_krw"],
        properties: {
          voucher_id: { type: "STRING" },
          title: { type: "STRING" },
          match_brands: { type: "ARRAY", items: { type: "STRING" }, nullable: true },
          match_categories: { type: "ARRAY", items: { type: "STRING" }, nullable: true },
          value_krw: { type: "INTEGER" },
          min_tx_amount: { type: "INTEGER", nullable: true },
          annual_count_limit: { type: "INTEGER", nullable: true },
        },
      },
    },
    brand_labels: {
      type: "ARRAY",
      nullable: true,
      items: {
        type: "OBJECT",
        required: ["brand_id", "label"],
        properties: {
          brand_id: { type: "STRING" },
          label: { type: "STRING" },
        },
      },
    },
    review_flags: { type: "ARRAY", items: { type: "STRING" } },
  },
};

const GIFTICON_SCHEMA = {
  type: "OBJECT",
  required: ["brand_id", "brand_name", "item_name", "coupon_type", "needs_user_check"],
  properties: {
    brand_id: { type: "STRING" },
    brand_name: { type: "STRING" },
    item_name: { type: "STRING" },
    coupon_type: { type: "STRING", enum: ["item_exchange", "amount_voucher"] },
    face_value_krw: { type: "INTEGER", nullable: true },
    expires_at: { type: "STRING", nullable: true },
    barcode: { type: "STRING", nullable: true },
    needs_user_check: { type: "BOOLEAN" },
  },
};

function resolveMimeType(rawMimeType, cleanBase64) {
  if (cleanBase64.startsWith("JVBERi0")) return "application/pdf";
  if (cleanBase64.startsWith("/9j/")) return "image/jpeg";
  if (cleanBase64.startsWith("iVBORw0KGgo")) return "image/png";
  if (cleanBase64.startsWith("UklGR")) return "image/webp";
  return rawMimeType;
}

function buildPayload({ isCard, mimeType, cleanBase64, thinkingLevel }) {
  const generationConfig = {
    responseMimeType: "application/json",
    responseSchema: isCard ? CARD_SCHEMA : GIFTICON_SCHEMA,
  };

  if (thinkingLevel) {
    generationConfig.thinkingConfig = { thinkingLevel };
  }

  return {
    systemInstruction: {
      parts: [{ text: isCard ? CARD_SYSTEM_PROMPT : GIFTICON_SYSTEM_PROMPT }],
    },
    contents: [
      {
        parts: [
          { inlineData: { mimeType, data: cleanBase64 } },
          {
            text: isCard
              ? "첨부된 카드 상품설명서에서 혜택, 0 기반 실적 구간, 예외 조항을 간결한 JSON으로 추출하십시오."
              : "첨부된 기프티콘 이미지에서 브랜드, 상품명, 유효기간, 바코드를 JSON으로 추출하십시오.",
          },
        ],
      },
    ],
    generationConfig,
  };
}

async function callGemini({ apiKey, model, payload, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
    const rawBody = await res.text();
    let data = null;
    try {
      data = JSON.parse(rawBody);
    } catch {
      return {
        ok: false,
        status: res.status || 502,
        elapsedSec,
        retryable: true,
        message: `비정상 응답 [HTTP ${res.status}]`,
      };
    }

    if (!res.ok) {
      const msg = (data?.error?.message || rawBody).slice(0, 100);
      const retryable = [400, 404, 429, 500, 502, 503, 504].includes(res.status);
      return { ok: false, status: res.status, elapsedSec, retryable, message: msg };
    }

    const candidate = data.candidates?.[0];
    const rawText = candidate?.content?.parts?.[0]?.text;
    if (!rawText) {
      const reason = candidate?.finishReason || data.promptFeedback?.blockReason || "EMPTY";
      return {
        ok: false,
        status: 502,
        elapsedSec,
        retryable: true,
        message: `응답 본문 비어 있음 (${reason})`,
      };
    }

    return { ok: true, parsed: JSON.parse(rawText), model };
  } catch (err) {
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
    const isTimeout = err.name === "AbortError";
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      elapsedSec,
      retryable: true,
      message: isTimeout ? `${Math.round(timeoutMs / 1000)}초 초과` : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async (req) => {
  const headers = { "Content-Type": "application/json; charset=utf-8" };

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "POST 요청만 허용됩니다." }), {
      status: 405,
      headers,
    });
  }

  try {
    const apiKey =
      globalThis.Netlify?.env?.get("GEMINI_API_KEY") ||
      process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "GEMINI_API_KEY 환경 변수가 설정되지 않았습니다." }),
        { status: 500, headers }
      );
    }

    const { mode, mimeType, base64Data } = await req.json();

    if (!["card", "gifticon"].includes(mode) || !base64Data) {
      return new Response(
        JSON.stringify({ error: "mode('card'|'gifticon')와 base64Data가 필요합니다." }),
        { status: 400, headers }
      );
    }

    const cleanBase64 = (base64Data.includes(",") ? base64Data.split(",")[1] : base64Data)
      .replace(/\s+/g, "");
    const safeMimeType = resolveMimeType(mimeType, cleanBase64);
    const sizeKB = Math.round((cleanBase64.length * 3) / 4 / 1024);

    if (!safeMimeType) {
      return new Response(
        JSON.stringify({ error: "지원하지 않는 파일 형식(mimeType 누락)입니다." }),
        { status: 400, headers }
      );
    }

    const isCard = mode === "card";
    const targets = isCard ? CARD_TARGETS : GIFTICON_TARGETS;
    const startedAt = Date.now();
    const MAX_TOTAL_MS = 26000;
    const errors = [];

    for (let i = 0; i < targets.length; i++) {
      const { model, thinkingLevel } = targets[i];
      const remaining = MAX_TOTAL_MS - (Date.now() - startedAt);
      if (remaining < 4000) break;

      const timeoutMs = Math.min(18000, remaining);
      const result = await callGemini({
        apiKey,
        model,
        payload: buildPayload({
          isCard,
          mimeType: safeMimeType,
          cleanBase64,
          thinkingLevel,
        }),
        timeoutMs,
      });

      if (result.ok) {
        return new Response(
          JSON.stringify({ ok: true, mode, model: result.model, parsed: result.parsed }),
          { status: 200, headers }
        );
      }

      console.error(`[parse.mjs] ${model} failed (${result.status}, ${result.elapsedSec}s): ${result.message}`);
      errors.push(`${model}(${result.status}, ${result.elapsedSec}s: ${result.message})`);

      if (!result.retryable) break;
    }

    return new Response(
      JSON.stringify({
        error: `[${safeMimeType}, ${sizeKB}KB] ${errors.join(" → ")}`,
      }),
      { status: 503, headers }
    );
  } catch (err) {
    console.error("[parse.mjs] Unexpected error:", err);
    return new Response(
      JSON.stringify({ error: `파싱 처리 중 오류 발생: ${err.message}` }),
      { status: 500, headers }
    );
  }
};
