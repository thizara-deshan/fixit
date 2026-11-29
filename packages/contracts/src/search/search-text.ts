/** BR-03 haystack stored in ProviderProfile.searchText (ARCH §7.6). Null/blank parts are skipped. */
export function providerSearchText(p: {
  businessName: string | null;
  categoryName: string | null;
  serviceNames: readonly string[];
}): string {
  return [p.businessName, p.categoryName, ...p.serviceNames]
    .filter((s): s is string => s !== null && s.trim() !== '')
    .map((s) => s.trim())
    .join(' ')
    .toLowerCase();
}
