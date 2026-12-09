// src/image-slicer.js (긴 스크롤 캡처 자동 분할 · 메모리 전용 · 전송 후 즉시 폐기)

const MAX_BASE64_BYTES = 4.6 * 1024 * 1024; // Netlify 6MB 요청 한도 안전선
const MAX_SLICES = 12; // 768x1690 기준 약 20,000px 높이까지 커버
const SLICE_ASPECT = 2.2; // 조각 세로/가로 비율 (768px 기준 약 1690px)
const OVERLAP_RATIO = 0.12; // 경계선 텍스트 절단 방지 겹침 (약 92px)

// 가로 768px 이하 유지로 AI 비전 타일링 부하 및 응답 시간 최소화
const QUALITY_PRESETS = [
  { maxWidth: 768, quality: 0.72 },
  { maxWidth: 700, quality: 0.6 },
  { maxWidth: 640, quality: 0.5 },
];

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`이미지를 읽지 못했습니다: ${file.name}`));
    };
    img.src = url;
  });
}

function sliceImageElement(img, { maxWidth, quality }) {
  const targetW = Math.min(img.width, maxWidth);
  const scale = targetW / img.width;
  const scaledH = Math.max(1, Math.round(img.height * scale));

  const sliceH = Math.round(targetW * SLICE_ASPECT);
  const overlapH = Math.round(targetW * OVERLAP_RATIO);
  const stepH = Math.max(200, sliceH - overlapH);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const slices = [];

  if (scaledH <= Math.round(sliceH * 1.08)) {
    canvas.width = targetW;
    canvas.height = scaledH;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, targetW, scaledH);
    ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, targetW, scaledH);
    slices.push({
      mimeType: "image/jpeg",
      base64Data: canvas.toDataURL("image/jpeg", quality),
    });
    canvas.width = 0;
    canvas.height = 0;
    return { slices, wasSliced: false };
  }

  let y = 0;
  while (y < scaledH) {
    const h = Math.min(sliceH, scaledH - y);
    const srcY = y / scale;
    const srcH = h / scale;

    canvas.width = targetW;
    canvas.height = h;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, targetW, h);
    ctx.drawImage(img, 0, srcY, img.width, srcH, 0, 0, targetW, h);

    slices.push({
      mimeType: "image/jpeg",
      base64Data: canvas.toDataURL("image/jpeg", quality),
    });

    if (y + h >= scaledH) break;
    y += stepH;

    if (slices.length >= MAX_SLICES) break;
  }

  canvas.width = 0;
  canvas.height = 0;

  return { slices, wasSliced: slices.length > 1 };
}

/**
 * 카드 캡처 1장(긴 스크롤 포함) 또는 여러 장을 AI 인식용 조각 배열로 변환
 * 반환된 배열은 fetch 전송 후 저장하지 않고 즉시 폐기하는 용도입니다.
 */
export async function prepareCardImageSlices(fileList) {
  const imageFiles = Array.from(fileList).filter((f) => f && f.type.startsWith("image/"));
  if (imageFiles.length === 0) {
    throw new Error("분석할 이미지 파일이 없습니다.");
  }

  const loadedImages = [];
  for (const file of imageFiles) {
    loadedImages.push(await loadImageFromFile(file));
  }

  const estTotalSlices = loadedImages.reduce((sum, img) => {
    const targetW = Math.min(img.width, QUALITY_PRESETS[0].maxWidth);
    const scaledH = Math.round(img.height * (targetW / img.width));
    const sliceH = Math.round(targetW * SLICE_ASPECT);
    const overlapH = Math.round(targetW * OVERLAP_RATIO);
    const stepH = Math.max(200, sliceH - overlapH);
    if (scaledH <= Math.round(sliceH * 1.08)) return sum + 1;
    return sum + Math.ceil((scaledH - overlapH) / stepH);
  }, 0);

  if (estTotalSlices > MAX_SLICES) {
    throw new Error(
      `이미지가 너무 깁니다(약 ${estTotalSlices}조각). 하단 법정 고지를 제외하고 핵심 혜택 표만 캡처해 올려주세요. (최대 ${MAX_SLICES}조각)`
    );
  }

  for (const preset of QUALITY_PRESETS) {
    const allSlices = [];
    let anySliced = false;

    for (const img of loadedImages) {
      const { slices, wasSliced } = sliceImageElement(img, preset);
      if (wasSliced) anySliced = true;
      allSlices.push(...slices);
    }

    const totalBase64Bytes = allSlices.reduce((sum, s) => sum + s.base64Data.length, 0);
    if (totalBase64Bytes <= MAX_BASE64_BYTES) {
      const totalKB = Math.round((totalBase64Bytes * 3) / 4 / 1024);
      return {
        files: allSlices,
        sliceCount: allSlices.length,
        totalKB,
        wasSliced: anySliced,
      };
    }
  }

  throw new Error(
    "분할 압축 후에도 전송 용량(4.6MB)을 초과했습니다. 핵심 혜택 영역만 잘라서 올려주세요."
  );
}
