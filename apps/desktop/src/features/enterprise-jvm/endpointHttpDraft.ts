import type {
  EnterpriseEndpointItem,
  HttpRequestHeader,
  HttpRequestMethod,
} from "@ide/contracts";
import type { HttpRequestDraft } from "../http-client/HttpClientPanel";

const SUPPORTED_METHODS: ReadonlySet<string> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

function normalizeHttpMethod(raw: string): HttpRequestMethod {
  const upper = raw.trim().toUpperCase();
  return SUPPORTED_METHODS.has(upper) ? (upper as HttpRequestMethod) : "GET";
}

function sampleValueForType(name: string, declaredType: string): string {
  const lowerType = declaredType.trim().toLowerCase();
  if (
    lowerType === "long" ||
    lowerType === "int" ||
    lowerType === "integer" ||
    lowerType === "short" ||
    lowerType === "biginteger" ||
    lowerType === "number"
  ) {
    return "1";
  }
  if (lowerType === "double" || lowerType === "float" || lowerType === "bigdecimal") {
    return "1.0";
  }
  if (lowerType === "boolean" || lowerType === "bool") {
    return "true";
  }
  if (lowerType.includes("uuid")) {
    return "00000000-0000-0000-0000-000000000001";
  }
  return encodeURIComponent(`sample-${name || "id"}`);
}

function joinUrlPaths(contextPath: string, endpointPath: string): string {
  const cleanCtx =
    !contextPath.trim() || contextPath.trim() === "/"
      ? ""
      : `/${contextPath.trim().replace(/^\/+|\/+$/g, "")}`;
  const cleanEp = endpointPath.trim().startsWith("/")
    ? endpointPath.trim()
    : `/${endpointPath.trim()}`;
  return `${cleanCtx}${cleanEp}`.replace(/\/{2,}/g, "/");
}

/**
 * Synthesizes an editable HTTP Client request draft from a discovered Spring Web,
 * Jakarta JAX-RS, or Micronaut endpoint without auto-sending any network traffic.
 */
export function buildEndpointHttpRequestDraft(
  endpoint: EnterpriseEndpointItem,
  serverPort: number,
  contextPath: string,
): HttpRequestDraft {
  const method = normalizeHttpMethod(endpoint.httpMethod);
  const port = Number.isInteger(serverPort) && serverPort > 0 && serverPort <= 65535 ? serverPort : 8080;
  const paramByName = new Map(
    endpoint.parameters.map((param) => [param.name, param] as const),
  );

  const rawJoinedPath = joinUrlPaths(contextPath, endpoint.fullPath || "/");
  const substitutedPath = rawJoinedPath.replace(/\{([^}:]+)(?::[^}]*)?\}/g, (_match, rawName: string) => {
    const cleanName = rawName.trim();
    const declared = paramByName.get(cleanName)?.declaredType ?? "String";
    return sampleValueForType(cleanName, declared);
  });

  const queryParams = endpoint.parameters.filter(
    (param) => param.kind.toUpperCase() === "QUERY" && param.required,
  );
  const querySuffix =
    queryParams.length > 0
      ? `?${queryParams
          .map(
            (param) =>
              `${encodeURIComponent(param.name)}=${sampleValueForType(param.name, param.declaredType)}`,
          )
          .join("&")}`
      : "";

  const headers: HttpRequestHeader[] = [];
  const acceptMedia = endpoint.produces[0]?.trim() || "application/json";
  headers.push({ name: "Accept", value: acceptMedia });

  const bodyAllowed =
    method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
  const shouldIncludeBody = bodyAllowed && endpoint.hasRequestBody;
  const contentTypeMedia = endpoint.consumes[0]?.trim() || "application/json";
  if (shouldIncludeBody) {
    headers.push({ name: "Content-Type", value: contentTypeMedia });
  }

  for (const headerParam of endpoint.parameters) {
    if (headerParam.kind.toUpperCase() !== "HEADER") continue;
    const lowerName = headerParam.name.toLowerCase();
    if (lowerName === "accept" || lowerName === "content-type") continue;
    headers.push({
      name: headerParam.name,
      value: decodeURIComponent(sampleValueForType(headerParam.name, headerParam.declaredType)),
    });
  }

  const body =
    shouldIncludeBody && contentTypeMedia.toLowerCase().includes("json")
      ? "{\n  \n}"
      : "";

  return {
    method,
    url: `http://localhost:${port}${substitutedPath}${querySuffix}`,
    headers,
    body,
  };
}
