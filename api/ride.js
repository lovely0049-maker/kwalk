/**
 * Vercel Serverless Function: TMAP 보행자 경로 안내 API 프록시
 * 엔드포인트: POST /api/ride (브라우저 GET 테스트도 지원)
 *
 * 환경 변수 설정 (Vercel 대시보드 Environment Variables):
 * - TMAP_APP_KEY: SK Open API에서 발급받은 실제 TMAP 인증키 (코드 내 직접 입력 금지)
 */

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, appKey, Authorization");
}

function parseRequestBody(rawBody) {
  if (!rawBody) return {};
  if (typeof rawBody === "object") return rawBody;
  try {
    return JSON.parse(rawBody);
  } catch {
    return {};
  }
}

export default async function handler(req, res) {
  setCorsHeaders(res);

  // 브라우저 CORS 사전 요청(Preflight) 처리
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  // POST 및 GET 요청 허용
  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({
      error: "METHOD_NOT_ALLOWED",
      message: "POST 또는 GET 요청만 지원합니다."
    });
  }

  // Vercel 환경변수에서 실제 TMAP 인증키 로드 (앞뒤 공백 자동 제거)
  const appKey = (process.env.TMAP_APP_KEY || "").trim();
  if (!appKey) {
    return res.status(500).json({
      error: "MISSING_API_KEY",
      message: "Vercel 환경변수(TMAP_APP_KEY)가 설정되지 않았습니다."
    });
  }

  const body = req.method === "POST" ? parseRequestBody(req.body) : (req.query || {});

  // 좌표 미전달 시 강원대 원주캠퍼스 생활관(기숙사) -> w6 기본 좌표 사용
  const startX = String(body.startX ?? "127.92145");
  const startY = String(body.startY ?? "37.30562");
  const endX = String(body.endX ?? "127.92512");
  const endY = String(body.endY ?? "37.30515");
  const startName = encodeURIComponent(body.startName || "생활관(기숙사)");
  const endName = encodeURIComponent(body.endName || "강원대 원주캠퍼스 w6");

  const tmapPayload = {
    startX,
    startY,
    endX,
    endY,
    reqCoordType: "WGS84GEO",
    resCoordType: "WGS84GEO",
    startName,
    endName
  };

  if (body.passList) {
    tmapPayload.passList = String(body.passList);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const tmapResponse = await fetch(
      "https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1&format=json",
      {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json",
          "appKey": appKey
        },
        body: JSON.stringify(tmapPayload),
        signal: controller.signal
      }
    );

    clearTimeout(timeoutId);

    if (!tmapResponse.ok) {
      let detail = "";
      try {
        detail = await tmapResponse.text();
      } catch {}

      return res.status(tmapResponse.status).json({
        error: "TMAP_API_ERROR",
        status: tmapResponse.status,
        message: `TMAP 보행자 경로 API 호출 실패 (HTTP ${tmapResponse.status})`,
        detail
      });
    }

    const geoJsonData = await tmapResponse.json();
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    return res.status(200).json(geoJsonData);
  } catch (error) {
    clearTimeout(timeoutId);

    const isTimeout = error && error.name === "AbortError";
    return res.status(isTimeout ? 504 : 500).json({
      error: isTimeout ? "UPSTREAM_TIMEOUT" : "INTERNAL_SERVER_ERROR",
      message: isTimeout
        ? "TMAP API 서버 응답 시간이 초과되었습니다."
        : "경로 데이터를 불러오는 중 서버 오류가 발생했습니다."
    });
  }
}
