// netlify/functions/nearby.mjs
const KAKAO_ENDPOINT = "https://dapi.kakao.com/v2/local/search/category.json";
const TARGET_CATEGORIES = ["CE7", "FD6", "CS2", "MT1", "OL7"]; // 카페, 음식점, 편의점, 대형마트, 주유소

export default async (req) => {
  const headers = { "Content-Type": "application/json; charset=utf-8" };

  try {
    const apiKey =
      globalThis.Netlify?.env?.get("KAKAO_REST_API_KEY") ||
      process.env.KAKAO_REST_API_KEY;

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "KAKAO_REST_API_KEY 환경 변수가 설정되지 않았습니다." }),
        { status: 500, headers }
      );
    }

    const url = new URL(req.url);
    const lat = url.searchParams.get("lat");
    const lng = url.searchParams.get("lng");
    const radius = url.searchParams.get("radius") || "150";

    if (!lat || !lng || Number.isNaN(Number(lat)) || Number.isNaN(Number(lng))) {
      return new Response(
        JSON.stringify({ error: "올바른 위도(lat), 경도(lng) 파라미터가 필요합니다." }),
        { status: 400, headers }
      );
    }

    // 카카오 API는 x=경도(lng), y=위도(lat) 순서로 전달해야 함
    const requests = TARGET_CATEGORIES.map(async (code) => {
      const qs = new URLSearchParams({
        category_group_code: code,
        x: String(lng),
        y: String(lat),
        radius: String(radius),
        sort: "distance",
        size: "5",
      });

      const res = await fetch(`${KAKAO_ENDPOINT}?${qs.toString()}`, {
        headers: { Authorization: `KakaoAK ${apiKey}` },
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Kakao API ${res.status}: ${errText}`);
      }
      const data = await res.json();
      return data.documents || [];
    });

    const results = await Promise.all(requests);
    const mergedMap = new Map();

    for (const docs of results) {
      for (const d of docs) {
        if (!mergedMap.has(d.id)) {
          mergedMap.set(d.id, {
            id: d.id,
            placeName: d.place_name,
            addressName: d.road_address_name || d.address_name || "",
            kakaoCategoryCode: d.category_group_code || "",
            distance: Number(d.distance || 9999),
          });
        }
      }
    }

    const places = Array.from(mergedMap.values())
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 5);

    return new Response(JSON.stringify({ places }), { status: 200, headers });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: "주변 매장 조회 실패", detail: err.message }),
      { status: 500, headers }
    );
  }
};
