const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24}$/;

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function tokenFromValue(value) {
  if (typeof value !== "string") return "";
  const decoded = safeDecode(value.trim());
  if (TOKEN_PATTERN.test(decoded)) return decoded;

  const pathMatch = decoded.match(
    /(?:^|\/)invite\/([A-Za-z0-9_-]{24})(?:[/?#]|$)/,
  );
  if (pathMatch) return pathMatch[1];

  const queryMatch = decoded.match(
    /(?:^|[?&#])invite=([A-Za-z0-9_-]{24})(?:[&#]|$)/,
  );
  if (queryMatch) return queryMatch[1];

  const sceneMatch = decoded.match(
    /(?:^|[?&#])scene=invite=([A-Za-z0-9_-]{24})(?:[&#]|$)/,
  );
  return sceneMatch ? sceneMatch[1] : "";
}

function tokenFromLaunchOptions(options = {}) {
  return (
    tokenFromValue(options.invite) ||
    tokenFromValue(options.scene) ||
    tokenFromValue(options.q)
  );
}

module.exports = {
  TOKEN_PATTERN,
  tokenFromLaunchOptions,
  tokenFromValue,
};
