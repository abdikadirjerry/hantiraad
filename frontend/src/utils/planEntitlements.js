export const GLOBAL_MAX_PROPERTY_IMAGES = 10;
export const FALLBACK_PROPERTY_IMAGE_LIMIT = 5;

export function getPropertyImageLimit(account) {
  const configuredLimit = account?.limits?.imagesPerProperty;
  if (!Number.isInteger(configuredLimit) || configuredLimit < 1) {
    return FALLBACK_PROPERTY_IMAGE_LIMIT;
  }
  return Math.min(configuredLimit, GLOBAL_MAX_PROPERTY_IMAGES);
}
