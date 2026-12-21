/** Defense in depth for QQ replies; never fetch secrets from disk. */
export function redactPuffSecrets(text, secrets = []) {
  let value = String(text)
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length < 8) continue
    for (const variant of new Set([secret, encodeURIComponent(secret)])) {
      value = value.split(variant).join('[口令已隐藏]')
    }
  }
  return value.replace(/\b(?:sk-or-v1-|sk-)[A-Za-z0-9_-]{16,}\b/g, '[密钥已隐藏]')
}
