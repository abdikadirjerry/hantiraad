export function parseAgentDashboardData(properties, inquiryResponse) {
  if (!Array.isArray(properties) || !Array.isArray(inquiryResponse?.inquiries)) {
    return null;
  }

  return {
    properties,
    inquiries: inquiryResponse.inquiries,
  };
}
