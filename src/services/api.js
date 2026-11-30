const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL;
const apiBaseUrl = (configuredApiBaseUrl || (
  typeof window !== "undefined" && window.location.hostname === "careerpath-olxt.onrender.com"
    ? "https://careerpath-ywon.onrender.com/api"
    : "/api"
)).replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  let body = options.body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...options,
      headers,
      body,
      credentials: "include",
    });
  } catch {
    throw new ApiError("Could not reach the API. Confirm that the Express server is running.", 0, "NETWORK_ERROR");
  }
  if (response.status === 204) {
    return {};
  }
  const responseText = await response.text();
  let result;
  try {
    result = JSON.parse(responseText);
  } catch {
    const contentType = response.headers.get("content-type") || "";
    const looksLikeHtml = contentType.includes("text/html") || /^\s*</.test(responseText);
    const isProxyFailure = response.status >= 500
      && (!responseText.trim() || !contentType.includes("application/json"));
    if (isProxyFailure) {
      throw new ApiError(
        "The backend API is not reachable. Confirm the Express server is running and environment variables are configured.",
        response.status,
        "API_UNAVAILABLE",
      );
    }
    if (looksLikeHtml) {
      throw new ApiError(
        `API request to ${path} returned an HTML page instead of JSON (HTTP ${response.status}). Verify VITE_API_BASE_URL and API routing.`,
        response.status,
        "INVALID_HTML_RESPONSE",
      );
    }
    throw new ApiError(`The API returned a non-JSON response (HTTP ${response.status}).`, response.status, "INVALID_RESPONSE");
  }
  if (!response.ok || result.success === false) {
    if (response.status === 401 && !path.startsWith("/auth/")) {
      window.dispatchEvent(new CustomEvent("careerpath:session-expired"));
    }
    throw new ApiError(
      result.error?.message || "The request could not be completed.",
      response.status,
      result.error?.code || "REQUEST_FAILED",
      result.error?.details,
    );
  }
  return result.data;
}

export { apiBaseUrl };
